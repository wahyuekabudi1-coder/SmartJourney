// ==============================================================================
// SMART JOURNEY — SEASONAL PRICING & DATE-BASED AVAILABILITY REPOSITORY
// Native MongoDB implementation with atomic slot reservation & overbooking guard.
// ==============================================================================

import type { Collection, Db } from 'mongodb';
import { COLLECTIONS } from '../collections';
import { getDatabase, assertSafeString } from '../database';
import {
  TEMPORARY_HOLD_MS,
  buildNataru2026PresetRules,
  computeAvailabilityStatus,
  getDefaultQuotaUnit,
  getMonthDatesJakarta,
  getTodayJakartaISO,
  listDatesInRange,
  normalizeInventoryProductType,
  normalizeJakartaDate,
  resolveEffectiveSeasonalPrice,
  validateSeasonalPricingRule,
  type AdminDateCalendarItem,
  type AvailabilityStatus,
  type DateInventoryRecord,
  type EffectiveSeasonalPriceResult,
  type InventoryHoldRecord,
  type InventoryProductType,
  type PriceAdjustmentMode,
  type ProductInventoryConfig,
  type PublicDateAvailabilityItem,
  type QuotaUnit,
  type SeasonalPricingRule,
  type SeasonType,
} from '../../../src/utils/seasonalPricingEngine';

export interface AcquireHoldParams {
  bookingId: string;
  bookingCode: string;
  productType: InventoryProductType;
  productId: string;
  departureDate: string;
  participantsCount: number;
  fallbackBatchCapacity?: number | null;
  now?: Date;
}

export interface AcquireHoldResult {
  acquired: boolean;
  tracked: boolean;
  code?: 'DATE_CLOSED' | 'SLOT_UNAVAILABLE' | 'INVALID_DATE';
  message?: string;
  quantity: number;
  quotaUnit: QuotaUnit;
  capacity: number | null;
  bookedQuantity: number;
  heldQuantity: number;
  remainingSlots: number | null;
  hold?: InventoryHoldRecord;
  dateInventory?: DateInventoryRecord;
}

export interface SetDateInventoryParams {
  productType: InventoryProductType;
  productId: string;
  departureDate: string;
  capacity?: number;
  quotaUnit?: QuotaUnit;
  isClosed?: boolean;
  customPriceWNI?: number | null;
  customPriceWNA?: number | null;
  customPriceNote?: string;
  forceReduceBelowUsed?: boolean;
  now?: Date;
}

export interface SetDateInventoryResult {
  ok: boolean;
  code?: 'INVALID_DATE' | 'INVALID_CAPACITY' | 'QUOTA_BELOW_USED_SLOTS';
  message?: string;
  record?: DateInventoryRecord;
  bookedQuantity?: number;
  heldQuantity?: number;
  usedSlots?: number;
  requestedCapacity?: number;
}

export interface ReconcileDateResult {
  productType: InventoryProductType;
  productId: string;
  departureDate: string;
  hadRecord: boolean;
  drifted: boolean;
  before: { bookedQuantity: number; heldQuantity: number; availabilityStatus: AvailabilityStatus } | null;
  after: { bookedQuantity: number; heldQuantity: number; availabilityStatus: AvailabilityStatus; capacity: number } | null;
}

export interface DateBookingInspectorItem {
  id: string;
  bookingCode: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  participantsCount: number;
  status: string;
  paymentStatus: string;
  totalPrice: number;
  paymentAmount: number;
  departureDate: string;
  createdAt: string;
  holdStatus?: InventoryHoldRecord['status'] | null;
  holdExpiresAt?: string | null;
  holdQuantity?: number | null;
}

function makeConfigId(productType: InventoryProductType, productId: string): string {
  return `${productType}::${productId}`;
}

function makeDateInventoryId(
  productType: InventoryProductType,
  productId: string,
  departureDate: string
): string {
  return `${productType}::${productId}::${departureDate}`;
}

function makeHoldId(bookingId: string): string {
  return `hold::${bookingId}`;
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${rand}`;
}

export class PricingAvailabilityRepository {
  private readonly customDb?: Db;

  constructor(customDb?: Db) {
    this.customDb = customDb;
  }

  private async db(): Promise<Db> {
    if (this.customDb) return this.customDb;
    return getDatabase();
  }

  private async configsCol(): Promise<Collection<ProductInventoryConfig>> {
    const db = await this.db();
    return db.collection<ProductInventoryConfig>(COLLECTIONS.PRODUCT_INVENTORY_CONFIGS);
  }

  private async rulesCol(): Promise<Collection<SeasonalPricingRule>> {
    const db = await this.db();
    return db.collection<SeasonalPricingRule>(COLLECTIONS.SEASONAL_PRICING_RULES);
  }

  private async dateInventoryCol(): Promise<Collection<DateInventoryRecord>> {
    const db = await this.db();
    return db.collection<DateInventoryRecord>(COLLECTIONS.DATE_INVENTORY);
  }

  private async holdsCol(): Promise<Collection<InventoryHoldRecord>> {
    const db = await this.db();
    return db.collection<InventoryHoldRecord>(COLLECTIONS.INVENTORY_HOLDS);
  }

  private async bookingsCol(): Promise<Collection<any>> {
    const db = await this.db();
    return db.collection<any>(COLLECTIONS.BOOKINGS);
  }

  private async batchesCol(): Promise<Collection<any>> {
    const db = await this.db();
    return db.collection<any>(COLLECTIONS.BATCHES);
  }

  // ============================================================================
  // 1. PRODUCT INVENTORY CONFIGS
  // ============================================================================

  async getProductConfig(
    productType: InventoryProductType,
    productId: string
  ): Promise<ProductInventoryConfig | null> {
    const safeType = normalizeInventoryProductType(productType);
    const safeId = assertSafeString(productId, 'productId');
    if (!safeId) return null;
    const col = await this.configsCol();
    const doc = await col.findOne(
      { productType: safeType, productId: safeId },
      { projection: { _id: 0 } }
    );
    return doc ? (doc as unknown as ProductInventoryConfig) : null;
  }

  async listAllProductConfigs(): Promise<ProductInventoryConfig[]> {
    const col = await this.configsCol();
    const docs = await col.find({}, { projection: { _id: 0 } }).toArray();
    return docs as unknown as ProductInventoryConfig[];
  }

  async upsertProductConfig(params: {
    productType: InventoryProductType;
    productId: string;
    productName?: string;
    quotaUnit?: QuotaUnit;
    defaultCapacity?: number | null;
    limitedThreshold?: number;
    normalPriceWNI?: number | null;
    normalPriceWNA?: number | null;
    seasonalPricingEnabled?: boolean;
  }): Promise<ProductInventoryConfig> {
    const safeType = normalizeInventoryProductType(params.productType);
    const safeId = assertSafeString(params.productId, 'productId');
    if (!safeId) throw new Error('productId wajib diisi.');

    const col = await this.configsCol();
    const existing = await this.getProductConfig(safeType, safeId);
    const now = new Date().toISOString();

    const quotaUnit: QuotaUnit =
      params.quotaUnit === 'per_booking' || params.quotaUnit === 'per_participant'
        ? params.quotaUnit
        : existing?.quotaUnit || getDefaultQuotaUnit(safeType);

    let defaultCapacity: number | null = existing?.defaultCapacity ?? null;
    if (params.defaultCapacity !== undefined) {
      if (params.defaultCapacity === null || params.defaultCapacity === ('' as any)) {
        defaultCapacity = null;
      } else {
        const capNum = Math.floor(Number(params.defaultCapacity));
        if (Number.isNaN(capNum) || capNum < 0 || capNum > 10000) {
          throw new Error('Kuota default harus berupa angka 0 sampai 10.000.');
        }
        defaultCapacity = capNum;
      }
    }

    const limitedThreshold =
      params.limitedThreshold !== undefined
        ? Math.max(1, Math.min(100, Math.floor(Number(params.limitedThreshold) || 2)))
        : existing?.limitedThreshold || 2;

    const normalPriceWNI =
      params.normalPriceWNI !== undefined
        ? params.normalPriceWNI !== null && Number(params.normalPriceWNI) > 0
          ? Math.round(Number(params.normalPriceWNI))
          : null
        : existing?.normalPriceWNI ?? null;

    const normalPriceWNA =
      params.normalPriceWNA !== undefined
        ? params.normalPriceWNA !== null && Number(params.normalPriceWNA) > 0
          ? Math.round(Number(params.normalPriceWNA))
          : null
        : existing?.normalPriceWNA ?? null;

    const seasonalPricingEnabled =
      params.seasonalPricingEnabled !== undefined
        ? Boolean(params.seasonalPricingEnabled)
        : existing?.seasonalPricingEnabled ?? false;

    const doc: ProductInventoryConfig = {
      id: makeConfigId(safeType, safeId),
      productId: safeId,
      productType: safeType,
      productName:
        params.productName !== undefined
          ? String(params.productName).trim()
          : existing?.productName || safeId,
      quotaUnit,
      defaultCapacity,
      limitedThreshold,
      normalPriceWNI,
      normalPriceWNA,
      seasonalPricingEnabled,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    await col.updateOne(
      { productType: safeType, productId: safeId },
      { $set: doc },
      { upsert: true }
    );

    return doc;
  }

  // ============================================================================
  // 2. SEASONAL PRICING RULES CRUD + OPT-IN NATARU 2026/2027 PRESET
  // ============================================================================

  async getRulesForProduct(
    productType: InventoryProductType,
    productId: string,
    onlyActive = false
  ): Promise<SeasonalPricingRule[]> {
    const safeType = normalizeInventoryProductType(productType);
    const safeId = assertSafeString(productId, 'productId');
    if (!safeId) return [];
    const col = await this.rulesCol();
    const filter: Record<string, any> = { productType: safeType, productId: safeId };
    if (onlyActive) filter.isActive = true;
    const docs = await col
      .find(filter, { projection: { _id: 0 } })
      .sort({ startDate: 1, createdAt: 1 })
      .toArray();
    return docs as unknown as SeasonalPricingRule[];
  }

  async getRuleById(ruleId: string): Promise<SeasonalPricingRule | null> {
    const safeId = assertSafeString(ruleId, 'ruleId');
    if (!safeId) return null;
    const col = await this.rulesCol();
    const doc = await col.findOne({ id: safeId }, { projection: { _id: 0 } });
    return doc ? (doc as unknown as SeasonalPricingRule) : null;
  }

  async createRule(
    productType: InventoryProductType,
    productId: string,
    input: Partial<SeasonalPricingRule>
  ): Promise<SeasonalPricingRule> {
    const safeType = normalizeInventoryProductType(productType);
    const safeId = assertSafeString(productId, 'productId');
    if (!safeId) throw new Error('productId wajib diisi.');

    const validation = validateSeasonalPricingRule(input);
    if (!validation.valid) {
      throw new Error(validation.errors.join(' '));
    }

    const startDate = normalizeJakartaDate(input.startDate)!;
    const endDate = normalizeJakartaDate(input.endDate)!;
    const now = new Date().toISOString();

    const doc: SeasonalPricingRule = {
      id: assertSafeString(input.id, 'ruleId') || generateId('srule'),
      productId: safeId,
      productType: safeType,
      name: String(input.name || '').trim(),
      seasonType: input.seasonType as SeasonType,
      startDate,
      endDate,
      adjustmentMode: input.adjustmentMode as PriceAdjustmentMode,
      fixedPriceWNI:
        input.adjustmentMode === 'fixed_price' && Number(input.fixedPriceWNI) > 0
          ? Math.round(Number(input.fixedPriceWNI))
          : null,
      fixedPriceWNA:
        input.adjustmentMode === 'fixed_price' && Number(input.fixedPriceWNA) > 0
          ? Math.round(Number(input.fixedPriceWNA))
          : null,
      percentageIncrease:
        input.adjustmentMode === 'percentage_increase'
          ? Math.round(Number(input.percentageIncrease) * 100) / 100
          : null,
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
      notes: input.notes ? String(input.notes).trim() : '',
      createdAt: now,
      updatedAt: now,
    };

    const col = await this.rulesCol();
    await col.insertOne(doc as any);

    // Ensure product config exists and has seasonalPricingEnabled = true when an active rule is added
    const existingCfg = await this.getProductConfig(safeType, safeId);
    if (!existingCfg) {
      await this.upsertProductConfig({
        productType: safeType,
        productId: safeId,
        seasonalPricingEnabled: doc.isActive,
      });
    } else if (doc.isActive && !existingCfg.seasonalPricingEnabled) {
      await this.upsertProductConfig({
        productType: safeType,
        productId: safeId,
        seasonalPricingEnabled: true,
      });
    }

    return doc;
  }

  async updateRule(
    ruleId: string,
    patch: Partial<SeasonalPricingRule>
  ): Promise<SeasonalPricingRule | null> {
    const existing = await this.getRuleById(ruleId);
    if (!existing) return null;

    const merged: Partial<SeasonalPricingRule> = {
      ...existing,
      ...patch,
      id: existing.id,
      productId: existing.productId,
      productType: existing.productType,
    };

    const validation = validateSeasonalPricingRule(merged);
    if (!validation.valid) {
      throw new Error(validation.errors.join(' '));
    }

    const updated: SeasonalPricingRule = {
      ...existing,
      name: String(merged.name || '').trim(),
      seasonType: merged.seasonType as SeasonType,
      startDate: normalizeJakartaDate(merged.startDate)!,
      endDate: normalizeJakartaDate(merged.endDate)!,
      adjustmentMode: merged.adjustmentMode as PriceAdjustmentMode,
      fixedPriceWNI:
        merged.adjustmentMode === 'fixed_price' && Number(merged.fixedPriceWNI) > 0
          ? Math.round(Number(merged.fixedPriceWNI))
          : null,
      fixedPriceWNA:
        merged.adjustmentMode === 'fixed_price' && Number(merged.fixedPriceWNA) > 0
          ? Math.round(Number(merged.fixedPriceWNA))
          : null,
      percentageIncrease:
        merged.adjustmentMode === 'percentage_increase'
          ? Math.round(Number(merged.percentageIncrease) * 100) / 100
          : null,
      isActive: merged.isActive !== undefined ? Boolean(merged.isActive) : existing.isActive,
      notes: merged.notes !== undefined ? String(merged.notes).trim() : existing.notes || '',
      updatedAt: new Date().toISOString(),
    };

    const col = await this.rulesCol();
    await col.updateOne({ id: existing.id }, { $set: updated });
    return updated;
  }

  async deleteRule(ruleId: string): Promise<boolean> {
    const safeId = assertSafeString(ruleId, 'ruleId');
    if (!safeId) return false;
    const col = await this.rulesCol();
    const res = await col.deleteOne({ id: safeId });
    return res.deletedCount > 0;
  }

  /**
   * Opt-in Nataru 2026/2027 preset installer for a single Admin-selected product.
   * NEVER runs globally across unselected products.
   */
  async applyNataru2026Preset(params: {
    productType: InventoryProductType;
    productId: string;
    productName?: string;
    normalPriceWNI?: number | null;
    normalPriceWNA?: number | null;
    setReferenceNormalPrice?: boolean;
  }): Promise<{ config: ProductInventoryConfig; rules: SeasonalPricingRule[] }> {
    const safeType = normalizeInventoryProductType(params.productType);
    const safeId = assertSafeString(params.productId, 'productId');
    if (!safeId) throw new Error('productId wajib diisi.');

    const existingCfg = await this.getProductConfig(safeType, safeId);
    const targetNormalWNI = params.setReferenceNormalPrice
      ? 2580000
      : params.normalPriceWNI && params.normalPriceWNI > 0
        ? Math.round(params.normalPriceWNI)
        : existingCfg?.normalPriceWNI || 2580000;
    const targetNormalWNA =
      params.normalPriceWNA && params.normalPriceWNA > 0
        ? Math.round(params.normalPriceWNA)
        : existingCfg?.normalPriceWNA ?? null;

    const config = await this.upsertProductConfig({
      productType: safeType,
      productId: safeId,
      productName: params.productName || existingCfg?.productName || safeId,
      normalPriceWNI: targetNormalWNI,
      normalPriceWNA: targetNormalWNA,
      seasonalPricingEnabled: true,
    });

    const presetTemplates = buildNataru2026PresetRules({
      productId: safeId,
      productType: safeType,
      normalPriceWNI: targetNormalWNI,
      normalPriceWNA: targetNormalWNA,
    });

    const existingRules = await this.getRulesForProduct(safeType, safeId);
    const col = await this.rulesCol();
    const now = new Date().toISOString();

    for (const tpl of presetTemplates) {
      const match = existingRules.find(
        (r) =>
          r.seasonType === tpl.seasonType &&
          r.startDate === tpl.startDate &&
          r.endDate === tpl.endDate
      );
      if (match) {
        await col.updateOne(
          { id: match.id },
          {
            $set: {
              ...tpl,
              id: match.id,
              createdAt: match.createdAt,
              updatedAt: now,
            },
          }
        );
      } else {
        const newDoc: SeasonalPricingRule = {
          ...tpl,
          id: generateId('srule-nataru'),
          createdAt: now,
          updatedAt: now,
        };
        await col.insertOne(newDoc as any);
      }
    }

    const updatedRules = await this.getRulesForProduct(safeType, safeId);
    return { config, rules: updatedRules };
  }

  // ============================================================================
  // 3. DATE INVENTORY READS & ADMIN QUOTA MANAGEMENT (WITH SAFE LOWERING GUARD)
  // ============================================================================

  async getDateInventory(
    productType: InventoryProductType,
    productId: string,
    departureDate: string
  ): Promise<DateInventoryRecord | null> {
    const safeType = normalizeInventoryProductType(productType);
    const safeId = assertSafeString(productId, 'productId');
    const cleanDate = normalizeJakartaDate(departureDate);
    if (!safeId || !cleanDate) return null;
    const col = await this.dateInventoryCol();
    const doc = await col.findOne(
      { productType: safeType, productId: safeId, departureDate: cleanDate },
      { projection: { _id: 0 } }
    );
    return doc ? (doc as unknown as DateInventoryRecord) : null;
  }

  async getDateInventoryRange(
    productType: InventoryProductType,
    productId: string,
    startDate: string,
    endDate: string
  ): Promise<DateInventoryRecord[]> {
    const safeType = normalizeInventoryProductType(productType);
    const safeId = assertSafeString(productId, 'productId');
    const s = normalizeJakartaDate(startDate);
    const e = normalizeJakartaDate(endDate);
    if (!safeId || !s || !e) return [];
    const col = await this.dateInventoryCol();
    const docs = await col
      .find(
        {
          productType: safeType,
          productId: safeId,
          departureDate: { $gte: s, $lte: e },
        },
        { projection: { _id: 0 } }
      )
      .sort({ departureDate: 1 })
      .toArray();
    return docs as unknown as DateInventoryRecord[];
  }

  async setDateInventory(params: SetDateInventoryParams): Promise<SetDateInventoryResult> {
    const safeType = normalizeInventoryProductType(params.productType);
    const safeId = assertSafeString(params.productId, 'productId');
    const cleanDate = normalizeJakartaDate(params.departureDate);
    if (!safeId || !cleanDate) {
      return {
        ok: false,
        code: 'INVALID_DATE',
        message: 'Tanggal keberangkatan atau ID produk tidak valid.',
      };
    }

    const nowDate = params.now || new Date();
    const nowIso = nowDate.toISOString();

    // Release expired holds on this date first so usedSlots is strictly up-to-date
    await this.releaseExpiredHolds({
      productType: safeType,
      productId: safeId,
      departureDate: cleanDate,
      now: nowDate,
    });

    const config = await this.getProductConfig(safeType, safeId);
    const existing = await this.getDateInventory(safeType, safeId, cleanDate);

    const bookedQuantity = existing?.bookedQuantity || 0;
    const heldQuantity = existing?.heldQuantity || 0;
    const usedSlots = bookedQuantity + heldQuantity;

    const targetCapacity =
      params.capacity !== undefined
        ? Math.floor(Number(params.capacity))
        : existing?.capacity ?? (config?.defaultCapacity ?? 0);

    if (Number.isNaN(targetCapacity) || targetCapacity < 0 || targetCapacity > 10000) {
      return {
        ok: false,
        code: 'INVALID_CAPACITY',
        message: 'Kuota maksimum harus berupa angka bulat antara 0 hingga 10.000.',
      };
    }

    // Safety guard: Admin cannot lower quota below used slots without explicit confirmation
    if (
      params.capacity !== undefined &&
      targetCapacity < usedSlots &&
      !params.forceReduceBelowUsed
    ) {
      return {
        ok: false,
        code: 'QUOTA_BELOW_USED_SLOTS',
        message: `Kuota baru (${targetCapacity}) lebih kecil dari slot yang sedang terpakai (${usedSlots}: ${bookedQuantity} terbooking + ${heldQuantity} reservasi sementara). Konfirmasi tindakan secara eksplisit jika tetap ingin menurunkan kuota.`,
        bookedQuantity,
        heldQuantity,
        usedSlots,
        requestedCapacity: targetCapacity,
      };
    }

    const isClosed =
      params.isClosed !== undefined ? Boolean(params.isClosed) : existing?.isClosed ?? false;
    const quotaUnit: QuotaUnit =
      params.quotaUnit === 'per_booking' || params.quotaUnit === 'per_participant'
        ? params.quotaUnit
        : existing?.quotaUnit || config?.quotaUnit || getDefaultQuotaUnit(safeType);

    const customPriceWNI =
      params.customPriceWNI !== undefined
        ? params.customPriceWNI !== null && Number(params.customPriceWNI) > 0
          ? Math.round(Number(params.customPriceWNI))
          : null
        : existing?.customPriceWNI ?? null;

    const customPriceWNA =
      params.customPriceWNA !== undefined
        ? params.customPriceWNA !== null && Number(params.customPriceWNA) > 0
          ? Math.round(Number(params.customPriceWNA))
          : null
        : existing?.customPriceWNA ?? null;

    const customPriceNote =
      params.customPriceNote !== undefined
        ? String(params.customPriceNote || '').trim()
        : existing?.customPriceNote || '';

    const statusObj = computeAvailabilityStatus({
      capacity: targetCapacity,
      bookedQuantity,
      heldQuantity,
      isClosed,
      limitedThreshold: config?.limitedThreshold || 2,
    });

    const record: DateInventoryRecord = {
      id: makeDateInventoryId(safeType, safeId, cleanDate),
      productId: safeId,
      productType: safeType,
      departureDate: cleanDate,
      capacity: targetCapacity,
      bookedQuantity,
      heldQuantity,
      quotaUnit,
      isClosed,
      availabilityStatus: statusObj.status,
      customPriceWNI,
      customPriceWNA,
      customPriceNote,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const col = await this.dateInventoryCol();
    await col.updateOne(
      { productType: safeType, productId: safeId, departureDate: cleanDate },
      { $set: record },
      { upsert: true }
    );

    if (safeType === 'share_tour') {
      await this.syncShareTourBatchFromDateInventory(safeId, cleanDate, record);
    }

    return { ok: true, record };
  }

  async bulkUpdateDateInventory(params: {
    productType: InventoryProductType;
    productId: string;
    dates?: string[];
    startDate?: string;
    endDate?: string;
    capacity?: number;
    quotaUnit?: QuotaUnit;
    isClosed?: boolean;
    customPriceWNI?: number | null;
    customPriceWNA?: number | null;
    customPriceNote?: string;
    forceReduceBelowUsed?: boolean;
    now?: Date;
  }): Promise<{
    updated: DateInventoryRecord[];
    blocked: Array<{
      date: string;
      code: string;
      message: string;
      usedSlots?: number;
      bookedQuantity?: number;
      heldQuantity?: number;
    }>;
  }> {
    const rawDates =
      Array.isArray(params.dates) && params.dates.length > 0
        ? params.dates
        : params.startDate && params.endDate
          ? listDatesInRange(params.startDate, params.endDate, 120)
          : [];

    const uniqueDates = Array.from(
      new Set(rawDates.map((d) => normalizeJakartaDate(d)).filter((d): d is string => Boolean(d)))
    ).sort();

    const updated: DateInventoryRecord[] = [];
    const blocked: Array<{
      date: string;
      code: string;
      message: string;
      usedSlots?: number;
      bookedQuantity?: number;
      heldQuantity?: number;
    }> = [];

    for (const date of uniqueDates) {
      const res = await this.setDateInventory({
        productType: params.productType,
        productId: params.productId,
        departureDate: date,
        capacity: params.capacity,
        quotaUnit: params.quotaUnit,
        isClosed: params.isClosed,
        customPriceWNI: params.customPriceWNI,
        customPriceWNA: params.customPriceWNA,
        customPriceNote: params.customPriceNote,
        forceReduceBelowUsed: params.forceReduceBelowUsed,
        now: params.now,
      });
      if (res.ok && res.record) {
        updated.push(res.record);
      } else {
        blocked.push({
          date,
          code: res.code || 'UPDATE_FAILED',
          message: res.message || 'Gagal memperbarui tanggal.',
          usedSlots: res.usedSlots,
          bookedQuantity: res.bookedQuantity,
          heldQuantity: res.heldQuantity,
        });
      }
    }

    return { updated, blocked };
  }

  // ============================================================================
  // 4. ATOMIC OVERBOOKING PREVENTION & 15-MINUTE TEMPORARY HOLD ENGINE
  // ============================================================================

  private async refreshDateAvailabilityStatus(
    productType: InventoryProductType,
    productId: string,
    departureDate: string,
    nowIso: string
  ): Promise<DateInventoryRecord | null> {
    const col = await this.dateInventoryCol();
    const doc = await col.findOne(
      { productType, productId, departureDate },
      { projection: { _id: 0 } }
    );
    if (!doc) return null;

    const cfg = await this.getProductConfig(productType, productId);
    const booked = Math.max(0, Number(doc.bookedQuantity) || 0);
    const held = Math.max(0, Number(doc.heldQuantity) || 0);
    const statusObj = computeAvailabilityStatus({
      capacity: doc.capacity,
      bookedQuantity: booked,
      heldQuantity: held,
      isClosed: Boolean(doc.isClosed),
      limitedThreshold: cfg?.limitedThreshold || 2,
    });

    await col.updateOne(
      { productType, productId, departureDate },
      {
        $set: {
          bookedQuantity: booked,
          heldQuantity: held,
          availabilityStatus: statusObj.status,
          updatedAt: nowIso,
        },
      }
    );

    const updated: DateInventoryRecord = {
      ...(doc as unknown as DateInventoryRecord),
      bookedQuantity: booked,
      heldQuantity: held,
      availabilityStatus: statusObj.status,
      updatedAt: nowIso,
    };

    if (productType === 'share_tour') {
      await this.syncShareTourBatchFromDateInventory(productId, departureDate, updated);
    }

    return updated;
  }

  private async syncShareTourBatchFromDateInventory(
    tripId: string,
    departureDate: string,
    inv: DateInventoryRecord
  ): Promise<void> {
    try {
      const batchesCol = await this.batchesCol();
      const remaining = inv.isClosed
        ? 0
        : Math.max(0, inv.capacity - (inv.bookedQuantity + inv.heldQuantity));
      const newStatus = inv.isClosed || remaining <= 0 ? 'Closed' : 'open';
      await batchesCol.updateMany(
        { tripId, departureDate },
        {
          $set: {
            quota: inv.capacity,
            availableSeats: remaining,
            status: newStatus,
            updatedAt: inv.updatedAt,
          },
        }
      );
    } catch {
      // Non-fatal sync if batch collection not present in minimal test DB
    }
  }

  /**
   * Releases all expired 15-minute temporary holds atomically.
   * Safe under concurrent execution: each hold transitions via atomic findOneAndUpdate
   * checking status === 'active' AND expiresAt <= nowIso, so heldQuantity is NEVER double-decremented.
   */
  async releaseExpiredHolds(filter?: {
    productType?: InventoryProductType;
    productId?: string;
    departureDate?: string;
    now?: Date;
  }): Promise<{ releasedCount: number; releasedBookingIds: string[] }> {
    const nowDate = filter?.now || new Date();
    const nowIso = nowDate.toISOString();
    const holdsCol = await this.holdsCol();

    const query: Record<string, any> = {
      status: 'active',
      expiresAt: { $lte: nowIso },
    };
    if (filter?.productType) query.productType = normalizeInventoryProductType(filter.productType);
    if (filter?.productId) query.productId = assertSafeString(filter.productId, 'productId');
    if (filter?.departureDate) {
      const d = normalizeJakartaDate(filter.departureDate);
      if (d) query.departureDate = d;
    }

    const candidates = await holdsCol.find(query, { projection: { _id: 0 } }).toArray();
    if (candidates.length === 0) {
      return { releasedCount: 0, releasedBookingIds: [] };
    }

    const dateCol = await this.dateInventoryCol();
    const bookingsCol = await this.bookingsCol();
    const releasedBookingIds: string[] = [];

    for (const candidate of candidates) {
      // Atomic single-winner claim on expiring hold
      const claimed = await holdsCol.findOneAndUpdate(
        {
          id: candidate.id,
          status: 'active',
          expiresAt: { $lte: nowIso },
        },
        {
          $set: {
            status: 'expired',
            releasedAt: nowIso,
            releaseReason: 'HOLD_EXPIRED_15M',
            updatedAt: nowIso,
          },
        },
        { returnDocument: 'after' }
      );

      if (!claimed) continue;

      releasedBookingIds.push(candidate.bookingId);

      // Decrement heldQuantity safely
      await dateCol.updateOne(
        {
          productType: candidate.productType,
          productId: candidate.productId,
          departureDate: candidate.departureDate,
        },
        {
          $inc: { heldQuantity: -Math.max(1, Number(candidate.quantity) || 1) },
          $set: { updatedAt: nowIso },
        }
      );

      // Clamp negative edge case & update availabilityStatus
      await dateCol.updateOne(
        {
          productType: candidate.productType,
          productId: candidate.productId,
          departureDate: candidate.departureDate,
          heldQuantity: { $lt: 0 },
        },
        { $set: { heldQuantity: 0, updatedAt: nowIso } }
      );

      await this.refreshDateAvailabilityStatus(
        candidate.productType,
        candidate.productId,
        candidate.departureDate,
        nowIso
      );

      // Mark unpaid Pending Payment booking as Expired / Cancelled (never touch Paid/Confirmed)
      try {
        await bookingsCol.updateOne(
          {
            id: candidate.bookingId,
            paymentStatus: { $in: ['Pending Payment', 'Pending', 'pending', 'unpaid', ''] },
            status: { $nin: ['Confirmed', 'Completed', 'Pending Confirmation'] },
          },
          {
            $set: {
              paymentStatus: 'Expired',
              status: 'Cancelled',
              updatedAt: nowIso,
            },
          }
        );
      } catch {
        // Non-fatal in isolated tests without booking record
      }
    }

    return {
      releasedCount: releasedBookingIds.length,
      releasedBookingIds,
    };
  }

  /**
   * Acquires a 15-minute temporary hold using a SINGLE ATOMIC MongoDB findOneAndUpdate.
   * Guarantees zero overbooking even under simultaneous parallel requests for the last slot.
   */
  async acquireTemporaryHold(params: AcquireHoldParams): Promise<AcquireHoldResult> {
    const safeType = normalizeInventoryProductType(params.productType);
    const safeProductId = assertSafeString(params.productId, 'productId');
    const safeBookingId = assertSafeString(params.bookingId, 'bookingId');
    const safeBookingCode = assertSafeString(params.bookingCode, 'bookingCode') || safeBookingId;
    const cleanDate = normalizeJakartaDate(params.departureDate);

    if (!safeProductId || !safeBookingId || !cleanDate) {
      return {
        acquired: false,
        tracked: false,
        code: 'INVALID_DATE',
        message: 'Tanggal keberangkatan atau data produk tidak valid.',
        quantity: 0,
        quotaUnit: getDefaultQuotaUnit(safeType),
        capacity: null,
        bookedQuantity: 0,
        heldQuantity: 0,
        remainingSlots: null,
      };
    }

    const nowDate = params.now || new Date();
    const nowIso = nowDate.toISOString();
    const expiresAtIso = new Date(nowDate.getTime() + TEMPORARY_HOLD_MS).toISOString();

    // 1. Always release expired holds on this date before evaluating capacity
    await this.releaseExpiredHolds({
      productType: safeType,
      productId: safeProductId,
      departureDate: cleanDate,
      now: nowDate,
    });

    // 2. Determine product config, existing date record, quota unit, and effective capacity
    const config = await this.getProductConfig(safeType, safeProductId);
    let existing = await this.getDateInventory(safeType, safeProductId, cleanDate);

    const quotaUnit: QuotaUnit =
      existing?.quotaUnit || config?.quotaUnit || getDefaultQuotaUnit(safeType);
    const pax = Math.max(1, Math.floor(Number(params.participantsCount) || 1));
    const quantity = quotaUnit === 'per_participant' ? pax : 1;

    // Reject closed date immediately
    if (existing?.isClosed) {
      return {
        acquired: false,
        tracked: true,
        code: 'DATE_CLOSED',
        message: `Tanggal keberangkatan ${cleanDate} sedang ditutup (Closed) oleh Admin.`,
        quantity,
        quotaUnit,
        capacity: existing.capacity,
        bookedQuantity: existing.bookedQuantity,
        heldQuantity: existing.heldQuantity,
        remainingSlots: 0,
      };
    }

    const effectiveCapacity: number | null =
      existing !== null
        ? existing.capacity
        : config?.defaultCapacity !== null && config?.defaultCapacity !== undefined
          ? config.defaultCapacity
          : params.fallbackBatchCapacity !== null && params.fallbackBatchCapacity !== undefined
            ? Math.max(0, Math.floor(Number(params.fallbackBatchCapacity)))
            : null;

    // If product/date has no capacity limit configured and is not closed, allow legacy booking flow
    if (effectiveCapacity === null) {
      return {
        acquired: true,
        tracked: false,
        quantity,
        quotaUnit,
        capacity: null,
        bookedQuantity: 0,
        heldQuantity: 0,
        remainingSlots: null,
      };
    }

    // 3. Ensure date_inventory document exists (idempotent race-safe upsert)
    const dateCol = await this.dateInventoryCol();
    if (!existing) {
      const initialStatus = computeAvailabilityStatus({
        capacity: effectiveCapacity,
        bookedQuantity: 0,
        heldQuantity: 0,
        isClosed: false,
        limitedThreshold: config?.limitedThreshold || 2,
      }).status;

      const baseDoc: DateInventoryRecord = {
        id: makeDateInventoryId(safeType, safeProductId, cleanDate),
        productId: safeProductId,
        productType: safeType,
        departureDate: cleanDate,
        capacity: effectiveCapacity,
        bookedQuantity: 0,
        heldQuantity: 0,
        quotaUnit,
        isClosed: false,
        availabilityStatus: initialStatus,
        customPriceWNI: null,
        customPriceWNA: null,
        customPriceNote: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      try {
        await dateCol.updateOne(
          { productType: safeType, productId: safeProductId, departureDate: cleanDate },
          { $setOnInsert: baseDoc },
          { upsert: true }
        );
      } catch (err: any) {
        // Ignore duplicate key race (E11000) when two requests initialize the date simultaneously
        if (err?.code !== 11000) throw err;
      }
    }

    // 4. ATOMIC SLOT RESERVATION:
    // Single findOneAndUpdate checks isClosed != true AND (bookedQuantity + heldQuantity + quantity) <= capacity
    // and atomically increments heldQuantity in one MongoDB document write lock!
    const updatedDoc = await dateCol.findOneAndUpdate(
      {
        productType: safeType,
        productId: safeProductId,
        departureDate: cleanDate,
        isClosed: { $ne: true },
        $expr: {
          $lte: [{ $add: ['$bookedQuantity', '$heldQuantity', quantity] }, '$capacity'],
        },
      } as any,
      {
        $inc: { heldQuantity: quantity },
        $set: { updatedAt: nowIso },
      },
      { returnDocument: 'after' }
    );

    if (!updatedDoc) {
      const latest = await this.getDateInventory(safeType, safeProductId, cleanDate);
      const isClosed = Boolean(latest?.isClosed);
      const cap = latest?.capacity ?? effectiveCapacity;
      const booked = latest?.bookedQuantity ?? 0;
      const held = latest?.heldQuantity ?? 0;
      const remaining = isClosed ? 0 : Math.max(0, cap - (booked + held));
      const unitLabel = quotaUnit === 'per_participant' ? 'kursi' : 'slot booking';

      return {
        acquired: false,
        tracked: true,
        code: isClosed ? 'DATE_CLOSED' : 'SLOT_UNAVAILABLE',
        message: isClosed
          ? `Tanggal keberangkatan ${cleanDate} sedang ditutup oleh Admin.`
          : remaining <= 0
            ? `Kuota untuk tanggal ${cleanDate} sudah penuh (Sold Out). Silakan pilih tanggal lain.`
            : `Sisa kuota pada tanggal ${cleanDate} hanya tersisa ${remaining} ${unitLabel}, tidak mencukupi permintaan (${quantity} ${unitLabel}).`,
        quantity,
        quotaUnit,
        capacity: cap,
        bookedQuantity: booked,
        heldQuantity: held,
        remainingSlots: remaining,
      };
    }

    // 5. Persist 15-minute temporary hold record; rollback atomic increment if insert fails
    const holdDoc: InventoryHoldRecord = {
      id: makeHoldId(safeBookingId),
      bookingId: safeBookingId,
      bookingCode: safeBookingCode,
      productId: safeProductId,
      productType: safeType,
      departureDate: cleanDate,
      quantity,
      quotaUnit,
      status: 'active',
      expiresAt: expiresAtIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const holdsCol = await this.holdsCol();
    try {
      await holdsCol.updateOne(
        { bookingId: safeBookingId },
        { $set: holdDoc },
        { upsert: true }
      );
    } catch (insertErr) {
      // Rollback atomic hold increment
      await dateCol.updateOne(
        { productType: safeType, productId: safeProductId, departureDate: cleanDate },
        { $inc: { heldQuantity: -quantity }, $set: { updatedAt: new Date().toISOString() } }
      );
      await this.refreshDateAvailabilityStatus(safeType, safeProductId, cleanDate, nowIso);
      throw insertErr;
    }

    const refreshed =
      (await this.refreshDateAvailabilityStatus(safeType, safeProductId, cleanDate, nowIso)) ||
      (updatedDoc as unknown as DateInventoryRecord);

    const remainingSlots = Math.max(
      0,
      refreshed.capacity - (refreshed.bookedQuantity + refreshed.heldQuantity)
    );

    return {
      acquired: true,
      tracked: true,
      quantity,
      quotaUnit,
      capacity: refreshed.capacity,
      bookedQuantity: refreshed.bookedQuantity,
      heldQuantity: refreshed.heldQuantity,
      remainingSlots,
      hold: holdDoc,
      dateInventory: refreshed,
    };
  }

  /**
   * Ensures a booking has an active 15-minute hold right when customer enters ArtoPay checkout.
   * Refreshes TTL to 15 minutes from now if active; attempts atomic re-acquire if previously expired.
   */
  async ensureHoldForPayment(params: AcquireHoldParams): Promise<{
    ok: boolean;
    tracked: boolean;
    status: 'active' | 'confirmed' | 'untracked' | 'rejected';
    code?: 'DATE_CLOSED' | 'SLOT_UNAVAILABLE' | 'INVALID_DATE';
    message?: string;
    hold?: InventoryHoldRecord;
    remainingSlots?: number | null;
  }> {
    const safeBookingId = assertSafeString(params.bookingId, 'bookingId');
    const nowDate = params.now || new Date();
    const nowIso = nowDate.toISOString();
    const newExpiresAt = new Date(nowDate.getTime() + TEMPORARY_HOLD_MS).toISOString();

    const holdsCol = await this.holdsCol();
    const existingHold = await holdsCol.findOne(
      { bookingId: safeBookingId },
      { projection: { _id: 0 } }
    );

    if (existingHold) {
      if (existingHold.status === 'confirmed') {
        return {
          ok: true,
          tracked: true,
          status: 'confirmed',
          hold: existingHold as unknown as InventoryHoldRecord,
        };
      }

      if (existingHold.status === 'active' && existingHold.expiresAt > nowIso) {
        const refreshed = await holdsCol.findOneAndUpdate(
          { id: existingHold.id, status: 'active', expiresAt: { $gt: nowIso } },
          { $set: { expiresAt: newExpiresAt, updatedAt: nowIso } },
          { returnDocument: 'after' }
        );
        if (refreshed) {
          return {
            ok: true,
            tracked: true,
            status: 'active',
            hold: refreshed as unknown as InventoryHoldRecord,
          };
        }
      }
    }

    // Hold did not exist or already expired/released: attempt atomic acquire
    const acq = await this.acquireTemporaryHold(params);
    if (!acq.acquired) {
      return {
        ok: false,
        tracked: acq.tracked,
        status: 'rejected',
        code: acq.code,
        message: acq.message,
        remainingSlots: acq.remainingSlots,
      };
    }

    return {
      ok: true,
      tracked: acq.tracked,
      status: acq.tracked ? 'active' : 'untracked',
      hold: acq.hold,
      remainingSlots: acq.remainingSlots,
    };
  }

  /**
   * Converts an active temporary hold into a permanent booked slot on successful payment (Paid).
   * Note: Paid bookings with status 'Pending Confirmation' STILL count as bookedQuantity.
   */
  async confirmHoldOnPaymentSuccess(params: {
    bookingId: string;
    productType?: InventoryProductType;
    productId?: string;
    departureDate?: string;
    participantsCount?: number;
    now?: Date;
  }): Promise<{ confirmed: boolean; transitionedFrom: string | null }> {
    const safeBookingId = assertSafeString(params.bookingId, 'bookingId');
    if (!safeBookingId) return { confirmed: false, transitionedFrom: null };

    const nowDate = params.now || new Date();
    const nowIso = nowDate.toISOString();
    const holdsCol = await this.holdsCol();
    const dateCol = await this.dateInventoryCol();

    // Case 1: Atomically claim active -> confirmed
    const activeClaim = await holdsCol.findOneAndUpdate(
      { bookingId: safeBookingId, status: 'active' },
      {
        $set: {
          status: 'confirmed',
          confirmedAt: nowIso,
          updatedAt: nowIso,
        },
      },
      { returnDocument: 'after' }
    );

    if (activeClaim) {
      const qty = Math.max(1, Number(activeClaim.quantity) || 1);
      await dateCol.updateOne(
        {
          productType: activeClaim.productType,
          productId: activeClaim.productId,
          departureDate: activeClaim.departureDate,
        },
        {
          $inc: { heldQuantity: -qty, bookedQuantity: qty },
          $set: { updatedAt: nowIso },
        }
      );
      await dateCol.updateOne(
        {
          productType: activeClaim.productType,
          productId: activeClaim.productId,
          departureDate: activeClaim.departureDate,
          heldQuantity: { $lt: 0 },
        },
        { $set: { heldQuantity: 0, updatedAt: nowIso } }
      );
      await this.refreshDateAvailabilityStatus(
        activeClaim.productType,
        activeClaim.productId,
        activeClaim.departureDate,
        nowIso
      );
      return { confirmed: true, transitionedFrom: 'active' };
    }

    // Case 2: Already confirmed (idempotent webhook replay)
    const existing = await holdsCol.findOne({ bookingId: safeBookingId }, { projection: { _id: 0 } });
    if (existing?.status === 'confirmed') {
      return { confirmed: true, transitionedFrom: 'confirmed' };
    }

    // Case 3: Late payment webhook arrived after hold expired/released -> convert directly to booked
    if (existing && (existing.status === 'expired' || existing.status === 'released')) {
      const lateClaim = await holdsCol.findOneAndUpdate(
        { bookingId: safeBookingId, status: { $in: ['expired', 'released'] } },
        {
          $set: {
            status: 'confirmed',
            confirmedAt: nowIso,
            updatedAt: nowIso,
          },
        },
        { returnDocument: 'after' }
      );
      if (lateClaim) {
        const qty = Math.max(1, Number(lateClaim.quantity) || 1);
        await dateCol.updateOne(
          {
            productType: lateClaim.productType,
            productId: lateClaim.productId,
            departureDate: lateClaim.departureDate,
          },
          {
            $inc: { bookedQuantity: qty },
            $set: { updatedAt: nowIso },
          }
        );
        await this.refreshDateAvailabilityStatus(
          lateClaim.productType,
          lateClaim.productId,
          lateClaim.departureDate,
          nowIso
        );
        return { confirmed: true, transitionedFrom: existing.status };
      }
    }

    // Case 4: No hold record (legacy booking) -> reconcile if date inventory exists
    if (params.productType && params.productId && params.departureDate) {
      const cleanDate = normalizeJakartaDate(params.departureDate);
      if (cleanDate) {
        const inv = await this.getDateInventory(params.productType, params.productId, cleanDate);
        if (inv) {
          await this.reconcileDateInventory(params.productType, params.productId, cleanDate, nowDate);
          return { confirmed: true, transitionedFrom: 'reconciled' };
        }
      }
    }

    return { confirmed: false, transitionedFrom: null };
  }

  /**
   * Releases slot held or booked by a booking when payment expires/fails OR when Admin cancels booking.
   * Atomic transition guarantees slots are never double-released.
   */
  async releaseHoldOrBookingSlot(params: {
    bookingId: string;
    reason: string;
    markAsExpired?: boolean;
    productType?: InventoryProductType;
    productId?: string;
    departureDate?: string;
    now?: Date;
  }): Promise<{ released: boolean; previousStatus: string | null }> {
    const safeBookingId = assertSafeString(params.bookingId, 'bookingId');
    if (!safeBookingId) return { released: false, previousStatus: null };

    const nowDate = params.now || new Date();
    const nowIso = nowDate.toISOString();
    const holdsCol = await this.holdsCol();
    const dateCol = await this.dateInventoryCol();
    const nextStatus: InventoryHoldRecord['status'] = params.markAsExpired ? 'expired' : 'released';

    // 1. Try releasing an active hold (heldQuantity--)
    const activeClaim = await holdsCol.findOneAndUpdate(
      { bookingId: safeBookingId, status: 'active' },
      {
        $set: {
          status: nextStatus,
          releasedAt: nowIso,
          releaseReason: params.reason,
          updatedAt: nowIso,
        },
      },
      { returnDocument: 'after' }
    );

    if (activeClaim) {
      const qty = Math.max(1, Number(activeClaim.quantity) || 1);
      await dateCol.updateOne(
        {
          productType: activeClaim.productType,
          productId: activeClaim.productId,
          departureDate: activeClaim.departureDate,
        },
        {
          $inc: { heldQuantity: -qty },
          $set: { updatedAt: nowIso },
        }
      );
      await dateCol.updateOne(
        {
          productType: activeClaim.productType,
          productId: activeClaim.productId,
          departureDate: activeClaim.departureDate,
          heldQuantity: { $lt: 0 },
        },
        { $set: { heldQuantity: 0, updatedAt: nowIso } }
      );
      await this.refreshDateAvailabilityStatus(
        activeClaim.productType,
        activeClaim.productId,
        activeClaim.departureDate,
        nowIso
      );
      return { released: true, previousStatus: 'active' };
    }

    // 2. Try releasing a confirmed booking slot (bookedQuantity--) on Admin cancellation
    const confirmedClaim = await holdsCol.findOneAndUpdate(
      { bookingId: safeBookingId, status: 'confirmed' },
      {
        $set: {
          status: 'released',
          releasedAt: nowIso,
          releaseReason: params.reason,
          updatedAt: nowIso,
        },
      },
      { returnDocument: 'after' }
    );

    if (confirmedClaim) {
      const qty = Math.max(1, Number(confirmedClaim.quantity) || 1);
      await dateCol.updateOne(
        {
          productType: confirmedClaim.productType,
          productId: confirmedClaim.productId,
          departureDate: confirmedClaim.departureDate,
        },
        {
          $inc: { bookedQuantity: -qty },
          $set: { updatedAt: nowIso },
        }
      );
      await dateCol.updateOne(
        {
          productType: confirmedClaim.productType,
          productId: confirmedClaim.productId,
          departureDate: confirmedClaim.departureDate,
          bookedQuantity: { $lt: 0 },
        },
        { $set: { bookedQuantity: 0, updatedAt: nowIso } }
      );
      await this.refreshDateAvailabilityStatus(
        confirmedClaim.productType,
        confirmedClaim.productId,
        confirmedClaim.departureDate,
        nowIso
      );
      return { released: true, previousStatus: 'confirmed' };
    }

    // 3. Fallback reconciliation for legacy bookings without hold record
    if (params.productType && params.productId && params.departureDate) {
      const cleanDate = normalizeJakartaDate(params.departureDate);
      if (cleanDate) {
        const inv = await this.getDateInventory(params.productType, params.productId, cleanDate);
        if (inv) {
          await this.reconcileDateInventory(params.productType, params.productId, cleanDate, nowDate);
          return { released: true, previousStatus: 'reconciled' };
        }
      }
    }

    return { released: false, previousStatus: null };
  }

  /**
   * Reconciles a date_inventory document against authoritative bookings + active holds.
   * Ensures Paid/Pending Confirmation/Confirmed/Completed bookings are counted in bookedQuantity
   * and active non-expired holds are counted in heldQuantity.
   */
  async reconcileDateInventory(
    productType: InventoryProductType,
    productId: string,
    departureDate: string,
    now: Date = new Date()
  ): Promise<ReconcileDateResult> {
    const safeType = normalizeInventoryProductType(productType);
    const safeId = assertSafeString(productId, 'productId');
    const cleanDate = normalizeJakartaDate(departureDate);

    if (!safeId || !cleanDate) {
      return {
        productType: safeType,
        productId: safeId,
        departureDate: departureDate,
        hadRecord: false,
        drifted: false,
        before: null,
        after: null,
      };
    }

    const nowIso = now.toISOString();
    await this.releaseExpiredHolds({
      productType: safeType,
      productId: safeId,
      departureDate: cleanDate,
      now,
    });

    const existing = await this.getDateInventory(safeType, safeId, cleanDate);
    if (!existing) {
      return {
        productType: safeType,
        productId: safeId,
        departureDate: cleanDate,
        hadRecord: false,
        drifted: false,
        before: null,
        after: null,
      };
    }

    const before = {
      bookedQuantity: existing.bookedQuantity,
      heldQuantity: existing.heldQuantity,
      availabilityStatus: existing.availabilityStatus,
    };

    const config = await this.getProductConfig(safeType, safeId);
    const quotaUnit = existing.quotaUnit || config?.quotaUnit || getDefaultQuotaUnit(safeType);

    // Count active non-expired holds from inventory_holds
    const holdsCol = await this.holdsCol();
    const activeHolds = await holdsCol
      .find(
        {
          productType: safeType,
          productId: safeId,
          departureDate: cleanDate,
          status: 'active',
          expiresAt: { $gt: nowIso },
        },
        { projection: { _id: 0 } }
      )
      .toArray();
    const confirmedHolds = await holdsCol
      .find(
        {
          productType: safeType,
          productId: safeId,
          departureDate: cleanDate,
          status: 'confirmed',
        },
        { projection: { _id: 0 } }
      )
      .toArray();

    const activeHoldBookingIds = new Set(activeHolds.map((h) => h.bookingId));
    let recomputedHeld = activeHolds.reduce((sum, h) => sum + Math.max(1, Number(h.quantity) || 1), 0);

    // Cross-check bookings collection for authoritative Paid / Pending Confirmation / Confirmed / Completed bookings
    const bookingsCol = await this.bookingsCol();
    const bookingQuery: Record<string, any> = {
      $or: [
        { serviceId: safeId },
        { 'details.tripId': safeId },
        { 'details.productId': safeId },
      ],
      $and: [
        {
          $or: [
            { bookingDate: cleanDate },
            { 'details.departureDate': cleanDate },
            { 'details.date': cleanDate },
          ],
        },
      ],
    };

    const matchedBookings = await bookingsCol.find(bookingQuery, { projection: { _id: 0 } }).toArray();
    const cancelledSet = new Set(['cancelled', 'canceled', 'rejected', 'failed', 'expired']);
    const paidSet = new Set(['paid', 'dp paid', 'settled', 'completed']);
    const confirmedBookingStatuses = new Set(['pending confirmation', 'confirmed', 'completed']);

    let recomputedBooked = 0;
    const countedBookingIds = new Set<string>();

    for (const bk of matchedBookings) {
      const st = String(bk.status || '').trim().toLowerCase();
      const pay = String(bk.paymentStatus || '').trim().toLowerCase();
      if (cancelledSet.has(st) || pay === 'failed' || pay === 'expired' || pay === 'refunded') {
        continue;
      }

      const isBooked = paidSet.has(pay) || confirmedBookingStatuses.has(st);
      if (isBooked) {
        const qty =
          quotaUnit === 'per_participant'
            ? Math.max(1, Number(bk.participantsCount) || 1)
            : 1;
        recomputedBooked += qty;
        countedBookingIds.add(bk.id);
      }
    }

    // Also include confirmed holds whose booking wasn't matched by bookings query (e.g. unit test without booking row)
    for (const ch of confirmedHolds) {
      if (!countedBookingIds.has(ch.bookingId) && !activeHoldBookingIds.has(ch.bookingId)) {
        recomputedBooked += Math.max(1, Number(ch.quantity) || 1);
      }
    }

    const statusObj = computeAvailabilityStatus({
      capacity: existing.capacity,
      bookedQuantity: recomputedBooked,
      heldQuantity: recomputedHeld,
      isClosed: existing.isClosed,
      limitedThreshold: config?.limitedThreshold || 2,
    });

    const drifted =
      before.bookedQuantity !== recomputedBooked ||
      before.heldQuantity !== recomputedHeld ||
      before.availabilityStatus !== statusObj.status;

    const dateCol = await this.dateInventoryCol();
    await dateCol.updateOne(
      { productType: safeType, productId: safeId, departureDate: cleanDate },
      {
        $set: {
          bookedQuantity: recomputedBooked,
          heldQuantity: recomputedHeld,
          availabilityStatus: statusObj.status,
          updatedAt: nowIso,
        },
      }
    );

    if (safeType === 'share_tour') {
      await this.syncShareTourBatchFromDateInventory(safeId, cleanDate, {
        ...existing,
        bookedQuantity: recomputedBooked,
        heldQuantity: recomputedHeld,
        availabilityStatus: statusObj.status,
        updatedAt: nowIso,
      });
    }

    return {
      productType: safeType,
      productId: safeId,
      departureDate: cleanDate,
      hadRecord: true,
      drifted,
      before,
      after: {
        bookedQuantity: recomputedBooked,
        heldQuantity: recomputedHeld,
        availabilityStatus: statusObj.status,
        capacity: existing.capacity,
      },
    };
  }

  // ============================================================================
  // 5. PRICING RESOLUTION & MONTHLY CALENDAR DATA (PUBLIC + ADMIN)
  // ============================================================================

  async resolveProductDatePricing(params: {
    productType: InventoryProductType;
    productId: string;
    departureDate: string;
    fallbackNormalWNI: number;
    fallbackNormalWNA: number;
    now?: Date;
  }): Promise<{
    config: ProductInventoryConfig | null;
    dateInventory: DateInventoryRecord | null;
    seasonal: EffectiveSeasonalPriceResult;
    availability: {
      status: AvailabilityStatus;
      capacity: number | null;
      bookedQuantity: number;
      heldQuantity: number;
      usedQuantity: number;
      remainingSlots: number | null;
      quotaUnit: QuotaUnit;
      isClosed: boolean;
    };
  }> {
    const safeType = normalizeInventoryProductType(params.productType);
    const safeId = assertSafeString(params.productId, 'productId');
    const cleanDate = normalizeJakartaDate(params.departureDate) || params.departureDate;
    const nowDate = params.now || new Date();

    if (cleanDate) {
      await this.releaseExpiredHolds({
        productType: safeType,
        productId: safeId,
        departureDate: cleanDate,
        now: nowDate,
      });
    }

    const [config, rules, dateInventory] = await Promise.all([
      this.getProductConfig(safeType, safeId),
      this.getRulesForProduct(safeType, safeId, true),
      cleanDate ? this.getDateInventory(safeType, safeId, cleanDate) : Promise.resolve(null),
    ]);

    const normalWNI =
      config?.normalPriceWNI && config.normalPriceWNI > 0
        ? config.normalPriceWNI
        : Math.max(0, Math.round(Number(params.fallbackNormalWNI) || 0));
    const normalWNA =
      config?.normalPriceWNA && config.normalPriceWNA > 0
        ? config.normalPriceWNA
        : Math.max(0, Math.round(Number(params.fallbackNormalWNA) || 0));

    const seasonal = resolveEffectiveSeasonalPrice({
      departureDate: cleanDate,
      normalPriceWNI: normalWNI,
      normalPriceWNA: normalWNA,
      seasonalPricingEnabled: Boolean(config?.seasonalPricingEnabled),
      rules,
      dateInventory,
    });

    const quotaUnit = dateInventory?.quotaUnit || config?.quotaUnit || getDefaultQuotaUnit(safeType);
    const capacity =
      dateInventory !== null
        ? dateInventory.capacity
        : config?.defaultCapacity !== null && config?.defaultCapacity !== undefined
          ? config.defaultCapacity
          : null;
    const bookedQuantity = dateInventory?.bookedQuantity || 0;
    const heldQuantity = dateInventory?.heldQuantity || 0;
    const isClosed = Boolean(dateInventory?.isClosed);

    const statusObj = computeAvailabilityStatus({
      capacity,
      bookedQuantity,
      heldQuantity,
      isClosed,
      limitedThreshold: config?.limitedThreshold || 2,
    });

    return {
      config,
      dateInventory,
      seasonal,
      availability: {
        status: statusObj.status,
        capacity,
        bookedQuantity,
        heldQuantity,
        usedQuantity: statusObj.usedQuantity,
        remainingSlots: statusObj.remainingSlots,
        quotaUnit,
        isClosed,
      },
    };
  }

  async getMonthlyCalendarData(params: {
    productType: InventoryProductType;
    productId: string;
    year?: number;
    month?: number;
    startDate?: string;
    endDate?: string;
    fallbackNormalWNI: number;
    fallbackNormalWNA: number;
    includeAdminDetails?: boolean;
    batches?: Array<{
      id: string;
      departureDate: string;
      quota: number;
      availableSeats: number;
      price: number;
      wnaPriceIDR?: number;
      status: string;
    }>;
    now?: Date;
  }): Promise<{
    productType: InventoryProductType;
    productId: string;
    timezone: string;
    todayJakarta: string;
    startDate: string;
    endDate: string;
    quotaUnit: QuotaUnit;
    seasonalPricingEnabled: boolean;
    normalPriceWNI: number;
    normalPriceWNA: number;
    dates: Array<PublicDateAvailabilityItem | AdminDateCalendarItem>;
  }> {
    const safeType = normalizeInventoryProductType(params.productType);
    const safeId = assertSafeString(params.productId, 'productId');
    const nowDate = params.now || new Date();
    const todayJakarta = getTodayJakartaISO(nowDate);

    let startDate: string;
    let endDate: string;
    let dateList: string[];

    if (params.startDate && params.endDate) {
      const s = normalizeJakartaDate(params.startDate);
      const e = normalizeJakartaDate(params.endDate);
      if (s && e && s <= e) {
        startDate = s;
        endDate = e;
        dateList = listDatesInRange(s, e, 120);
      } else {
        const [ty, tm] = todayJakarta.split('-').map(Number);
        const m = getMonthDatesJakarta(ty, tm);
        startDate = m.startDate;
        endDate = m.endDate;
        dateList = m.dates;
      }
    } else {
      const [ty, tm] = todayJakarta.split('-').map(Number);
      const m = getMonthDatesJakarta(params.year || ty, params.month || tm);
      startDate = m.startDate;
      endDate = m.endDate;
      dateList = m.dates;
    }

    // Release expired holds for this product first so calendar counts are accurate
    await this.releaseExpiredHolds({
      productType: safeType,
      productId: safeId,
      now: nowDate,
    });

    const [config, rules, dateRecords] = await Promise.all([
      this.getProductConfig(safeType, safeId),
      this.getRulesForProduct(safeType, safeId, true),
      this.getDateInventoryRange(safeType, safeId, startDate, endDate),
    ]);

    const dateInvMap = new Map<string, DateInventoryRecord>();
    for (const r of dateRecords) {
      dateInvMap.set(r.departureDate, r);
    }

    const batchMap = new Map<
      string,
      {
        id: string;
        departureDate: string;
        quota: number;
        availableSeats: number;
        price: number;
        wnaPriceIDR?: number;
        status: string;
      }
    >();
    if (Array.isArray(params.batches)) {
      for (const b of params.batches) {
        const d = normalizeJakartaDate(b.departureDate);
        if (d) batchMap.set(d, b);
      }
    }

    const normalWNI =
      config?.normalPriceWNI && config.normalPriceWNI > 0
        ? config.normalPriceWNI
        : Math.max(0, Math.round(Number(params.fallbackNormalWNI) || 0));
    const normalWNA =
      config?.normalPriceWNA && config.normalPriceWNA > 0
        ? config.normalPriceWNA
        : Math.max(0, Math.round(Number(params.fallbackNormalWNA) || 0));
    const quotaUnit = config?.quotaUnit || getDefaultQuotaUnit(safeType);
    const limitedThreshold = config?.limitedThreshold || 2;
    const seasonalEnabled = Boolean(config?.seasonalPricingEnabled);

    // Optional Admin details: active hold count per date
    const holdCountMap = new Map<string, number>();
    const bookingCountMap = new Map<string, number>();
    if (params.includeAdminDetails) {
      const holdsCol = await this.holdsCol();
      const nowIso = nowDate.toISOString();
      const holds = await holdsCol
        .find(
          {
            productType: safeType,
            productId: safeId,
            departureDate: { $gte: startDate, $lte: endDate },
            status: { $in: ['active', 'confirmed'] },
          },
          { projection: { _id: 0, departureDate: 1, status: 1, expiresAt: 1 } }
        )
        .toArray();

      for (const h of holds) {
        if (h.status === 'active' && h.expiresAt > nowIso) {
          holdCountMap.set(h.departureDate, (holdCountMap.get(h.departureDate) || 0) + 1);
        } else if (h.status === 'confirmed') {
          bookingCountMap.set(h.departureDate, (bookingCountMap.get(h.departureDate) || 0) + 1);
        }
      }
    }

    const dates: Array<PublicDateAvailabilityItem | AdminDateCalendarItem> = dateList.map((date) => {
      const inv = dateInvMap.get(date) || null;
      const batch = batchMap.get(date) || null;
      const isPast = date < todayJakarta;

      const dayNormalWNI = batch && batch.price > 0 ? Math.round(batch.price) : normalWNI;
      const dayNormalWNA =
        batch && batch.wnaPriceIDR && batch.wnaPriceIDR > 0 ? Math.round(batch.wnaPriceIDR) : normalWNA;

      const seasonal = resolveEffectiveSeasonalPrice({
        departureDate: date,
        normalPriceWNI: dayNormalWNI,
        normalPriceWNA: dayNormalWNA,
        seasonalPricingEnabled: seasonalEnabled,
        rules,
        dateInventory: inv,
      });

      const capacity =
        inv !== null
          ? inv.capacity
          : batch !== null
            ? batch.quota
            : config?.defaultCapacity !== null && config?.defaultCapacity !== undefined
              ? config.defaultCapacity
              : null;

      const bookedQuantity =
        inv !== null
          ? inv.bookedQuantity
          : batch !== null
            ? Math.max(0, batch.quota - batch.availableSeats)
            : 0;
      const heldQuantity = inv !== null ? inv.heldQuantity : 0;
      const isClosed =
        inv !== null
          ? inv.isClosed
          : batch !== null
            ? String(batch.status || '').toLowerCase() !== 'open'
            : false;

      const statusObj = computeAvailabilityStatus({
        capacity,
        bookedQuantity,
        heldQuantity,
        isClosed,
        limitedThreshold,
      });

      const selectable =
        !isPast &&
        !isClosed &&
        statusObj.status !== 'sold_out' &&
        statusObj.status !== 'closed';

      const publicItem: PublicDateAvailabilityItem = {
        date,
        status: statusObj.status,
        capacity,
        usedQuantity: statusObj.usedQuantity,
        remainingSlots: statusObj.remainingSlots,
        quotaUnit: inv?.quotaUnit || quotaUnit,
        isClosed,
        isPast,
        selectable,
        normalPriceWNI: seasonal.normalPriceWNI,
        normalPriceWNA: seasonal.normalPriceWNA,
        effectivePriceWNI: seasonal.effectivePriceWNI,
        effectivePriceWNA: seasonal.effectivePriceWNA,
        seasonType: seasonal.seasonType,
        seasonLabel: seasonal.seasonLabel,
        appliedRuleId: seasonal.appliedRuleId,
        batchId: batch?.id || null,
      };

      if (!params.includeAdminDetails) {
        return publicItem;
      }

      const adminItem: AdminDateCalendarItem = {
        ...publicItem,
        bookedQuantity,
        heldQuantity,
        customPriceWNI: inv?.customPriceWNI ?? null,
        customPriceWNA: inv?.customPriceWNA ?? null,
        customPriceNote: inv?.customPriceNote || '',
        hasCustomInventory: inv !== null,
        bookingCount: bookingCountMap.get(date) || bookedQuantity,
        activeHoldCount: holdCountMap.get(date) || (heldQuantity > 0 ? 1 : 0),
        appliedRuleName: seasonal.appliedRuleName,
        adjustmentMode: seasonal.adjustmentMode,
      };
      return adminItem;
    });

    return {
      productType: safeType,
      productId: safeId,
      timezone: 'Asia/Jakarta',
      todayJakarta,
      startDate,
      endDate,
      quotaUnit,
      seasonalPricingEnabled: seasonalEnabled,
      normalPriceWNI: normalWNI,
      normalPriceWNA: normalWNA,
      dates,
    };
  }

  /**
   * Lists bookings & active holds on a specific (product, departureDate) for Admin Date Inspector.
   */
  async getDateBookingsAndHolds(
    productType: InventoryProductType,
    productId: string,
    departureDate: string,
    now: Date = new Date()
  ): Promise<{
    bookings: DateBookingInspectorItem[];
    holds: InventoryHoldRecord[];
  }> {
    const safeType = normalizeInventoryProductType(productType);
    const safeId = assertSafeString(productId, 'productId');
    const cleanDate = normalizeJakartaDate(departureDate);
    if (!safeId || !cleanDate) return { bookings: [], holds: [] };

    await this.releaseExpiredHolds({
      productType: safeType,
      productId: safeId,
      departureDate: cleanDate,
      now,
    });

    const [holdsCol, bookingsCol] = await Promise.all([this.holdsCol(), this.bookingsCol()]);

    const holds = (await holdsCol
      .find(
        { productType: safeType, productId: safeId, departureDate: cleanDate },
        { projection: { _id: 0 } }
      )
      .sort({ createdAt: -1 })
      .toArray()) as unknown as InventoryHoldRecord[];

    const holdByBookingId = new Map<string, InventoryHoldRecord>();
    const holdBookingIds: string[] = [];
    for (const h of holds) {
      holdByBookingId.set(h.bookingId, h);
      holdBookingIds.push(h.bookingId);
    }

    const orClauses: Record<string, any>[] = [
      {
        $and: [
          {
            $or: [
              { serviceId: safeId },
              { 'details.tripId': safeId },
              { 'details.productId': safeId },
            ],
          },
          {
            $or: [
              { bookingDate: cleanDate },
              { 'details.departureDate': cleanDate },
              { 'details.date': cleanDate },
            ],
          },
        ],
      },
    ];
    if (holdBookingIds.length > 0) {
      orClauses.push({ id: { $in: holdBookingIds } });
    }

    const rawBookings = await bookingsCol
      .find({ $or: orClauses }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .toArray();

    const bookings: DateBookingInspectorItem[] = rawBookings.map((b: any) => {
      const hold = holdByBookingId.get(b.id) || null;
      return {
        id: b.id,
        bookingCode: b.bookingCode || b.id,
        customerName: b.customerName || 'Tamu',
        customerEmail: b.customerEmail || '',
        customerPhone: b.customerPhone || '',
        participantsCount: Number(b.participantsCount) || 1,
        status: b.status || 'Pending Payment',
        paymentStatus: b.paymentStatus || 'Pending Payment',
        totalPrice: Number(b.totalPrice) || 0,
        paymentAmount: Number(b.paymentAmount || b.totalPrice) || 0,
        departureDate:
          normalizeJakartaDate(b.bookingDate || b.details?.departureDate || b.details?.date) ||
          cleanDate,
        createdAt: b.createdAt || '',
        holdStatus: hold?.status || null,
        holdExpiresAt: hold?.expiresAt || null,
        holdQuantity: hold?.quantity ?? null,
      };
    });

    return { bookings, holds };
  }
}

export const pricingAvailabilityRepo = new PricingAvailabilityRepository();
