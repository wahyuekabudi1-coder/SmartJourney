// ==============================================================================
// SMART JOURNEY PROMO CODES REPOSITORY
// Native MongoDB Atlas implementation for Promo Codes & Vouchers
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';
import type { PromoCodeEntity } from '../types';

export type { PromoCodeEntity };

export function normalizePromoCode(code: string): string {
  if (!code || typeof code !== 'string') return '';
  return code.trim().toUpperCase().replace(/\s+/g, '');
}

export function isPromoExpired(validUntil: string): boolean {
  if (!validUntil) return true;
  const trimmed = validUntil.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const endOfDay = new Date(`${trimmed}T23:59:59.999`);
    if (!Number.isNaN(endOfDay.getTime())) {
      return Date.now() > endOfDay.getTime();
    }
  }
  const dateObj = new Date(trimmed);
  if (Number.isNaN(dateObj.getTime())) return false;
  return Date.now() > dateObj.getTime();
}

export interface PromoValidationResult {
  valid: boolean;
  code?: string;
  discount: number;
  reason?: string;
  message: string;
  discountType?: 'percentage' | 'fixed';
  discountValue?: number;
  maxDiscount?: number | null;
  minSpendIDR?: number;
  description?: string;
}

export const INITIAL_CANONICAL_PROMOS: Array<Omit<PromoCodeEntity, 'createdAt' | 'updatedAt'>> = [
  {
    id: 'p1',
    code: 'SMARTBALI10',
    discountType: 'percentage',
    discountValue: 10,
    minSpendIDR: 500000,
    maxDiscount: 200000,
    validUntil: '2026-12-31',
    isActive: true,
    usageCount: 0,
    maxUsage: 100,
    description: 'Diskon 10% paket wisata Bali & Jawa Timur min. belanja Rp 500rb',
  },
  {
    id: 'p2',
    code: 'EARLYBIRD',
    discountType: 'percentage',
    discountValue: 15,
    minSpendIDR: 1000000,
    maxDiscount: 500000,
    validUntil: '2026-08-31',
    isActive: true,
    usageCount: 0,
    maxUsage: 50,
    description: 'Diskon pemesanan awal (Early Bird) min. belanja Rp 1 Jt',
  },
  {
    id: 'p3',
    code: 'WELCOME2026',
    discountType: 'fixed',
    discountValue: 50000,
    minSpendIDR: 300000,
    maxDiscount: null,
    validUntil: '2026-12-31',
    isActive: true,
    usageCount: 0,
    maxUsage: 200,
    description: 'Voucher potongan Rp 50.000 untuk pengguna baru',
  },
];

function docToPromo(doc: any): PromoCodeEntity {
  return {
    id: doc.id,
    code: normalizePromoCode(doc.code || ''),
    discountType:
      doc.discountType === 'percentage' || doc.discountType === 'Percentage' ? 'percentage' : 'fixed',
    discountValue: Number(doc.discountValue) || 0,
    minSpendIDR: Number(doc.minSpendIDR) || 0,
    maxDiscount: doc.maxDiscount != null ? Number(doc.maxDiscount) : null,
    validUntil: doc.validUntil || '',
    maxUsage: doc.maxUsage != null ? Number(doc.maxUsage) : null,
    usageCount: Number(doc.usageCount) || 0,
    isActive: Boolean(doc.isActive),
    description: doc.description || '',
    createdAt: doc.createdAt || undefined,
    updatedAt: doc.updatedAt || undefined,
  };
}

export class PromoCodesRepository {
  private async col() {
    return getCollection<PromoCodeEntity>(COLLECTIONS.PROMO_CODES);
  }

  async getAll(options?: { activeOnly?: boolean }): Promise<PromoCodeEntity[]> {
    const col = await this.col();
    const filter: Record<string, any> = {};
    if (options?.activeOnly) filter.isActive = true;
    const docs = await col.find(filter, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(docToPromo);
  }

  async getById(id: string): Promise<PromoCodeEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return null;
    const col = await this.col();
    const doc = await col.findOne({ id: cleanId }, { projection: { _id: 0 } });
    return doc ? docToPromo(doc) : null;
  }

  async getByCode(code: string): Promise<PromoCodeEntity | null> {
    const normalized = normalizePromoCode(code);
    if (!normalized) return null;
    const col = await this.col();
    const doc = await col.findOne({ code: normalized }, { projection: { _id: 0 } });
    return doc ? docToPromo(doc) : null;
  }

  async create(data: Partial<PromoCodeEntity>): Promise<PromoCodeEntity> {
    const normalizedCode = normalizePromoCode(data.code || '');
    if (!normalizedCode || normalizedCode.length < 3) {
      throw new Error('Kode promo minimal 3 karakter alfanumerik.');
    }

    const existing = await this.getByCode(normalizedCode);
    if (existing) {
      throw new Error(`Kode promo "${normalizedCode}" sudah terdaftar.`);
    }

    const id =
      assertSafeString(data.id, 'id') ||
      `promo-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const doc: PromoCodeEntity = {
      id,
      code: normalizedCode,
      discountType: data.discountType === 'percentage' ? 'percentage' : 'fixed',
      discountValue: Number(data.discountValue) || 0,
      minSpendIDR: Number(data.minSpendIDR) || 0,
      maxDiscount: data.maxDiscount != null ? Number(data.maxDiscount) : null,
      validUntil: data.validUntil || '2026-12-31',
      maxUsage: data.maxUsage != null ? Number(data.maxUsage) : null,
      usageCount: Number(data.usageCount) || 0,
      isActive: data.isActive !== false,
      description: data.description || '',
      createdAt: data.createdAt || now,
      updatedAt: data.updatedAt || now,
    };

    const col = await this.col();
    await col.insertOne(doc as any);
    const created = await this.getById(id);
    if (!created) {
      throw new Error('Gagal mengambil data promo code setelah pembuatan.');
    }
    return created;
  }

  async update(codeOrId: string, data: Partial<PromoCodeEntity>): Promise<PromoCodeEntity | null> {
    let existing = await this.getById(codeOrId);
    if (!existing) existing = await this.getByCode(codeOrId);
    if (!existing) return null;

    let targetCode = existing.code;
    if (data.code) {
      const normalizedNewCode = normalizePromoCode(data.code);
      if (normalizedNewCode !== existing.code) {
        const codeConflict = await this.getByCode(normalizedNewCode);
        if (codeConflict && codeConflict.id !== existing.id) {
          throw new Error(`Kode promo "${normalizedNewCode}" sudah digunakan.`);
        }
        targetCode = normalizedNewCode;
      }
    }

    const col = await this.col();
    await col.updateOne(
      { id: existing.id },
      {
        $set: {
          code: targetCode,
          discountType: data.discountType !== undefined ? data.discountType : existing.discountType,
          discountValue:
            data.discountValue !== undefined ? Number(data.discountValue) : existing.discountValue,
          minSpendIDR:
            data.minSpendIDR !== undefined ? Number(data.minSpendIDR) : existing.minSpendIDR,
          maxDiscount:
            data.maxDiscount !== undefined
              ? data.maxDiscount != null
                ? Number(data.maxDiscount)
                : null
              : existing.maxDiscount,
          validUntil: data.validUntil !== undefined ? data.validUntil : existing.validUntil,
          maxUsage:
            data.maxUsage !== undefined
              ? data.maxUsage != null
                ? Number(data.maxUsage)
                : null
              : existing.maxUsage,
          usageCount: data.usageCount !== undefined ? Number(data.usageCount) : existing.usageCount,
          isActive: data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive,
          description: data.description !== undefined ? data.description : existing.description,
          updatedAt: new Date().toISOString(),
        },
      }
    );

    return this.getById(existing.id);
  }

  async delete(codeOrId: string): Promise<boolean> {
    let existing = await this.getById(codeOrId);
    if (!existing) existing = await this.getByCode(codeOrId);
    if (!existing) return false;
    const col = await this.col();
    await col.deleteOne({ id: existing.id });
    return true;
  }

  async validatePromo(rawCode: string, amount: number): Promise<PromoValidationResult> {
    const normalized = normalizePromoCode(rawCode);
    const baseAmount = Number(amount) || 0;

    if (!normalized) {
      return {
        valid: false,
        discount: 0,
        reason: 'CODE_EMPTY',
        message: 'Harap masukkan kode promo.',
      };
    }

    if (baseAmount <= 0) {
      return {
        valid: false,
        code: normalized,
        discount: 0,
        reason: 'INVALID_AMOUNT',
        message: 'Nominal transaksi tidak valid untuk penerapan promo.',
      };
    }

    const promo = await this.getByCode(normalized);
    if (!promo) {
      return {
        valid: false,
        code: normalized,
        discount: 0,
        reason: 'CODE_NOT_FOUND',
        message: `Kode promo "${normalized}" tidak ditemukan.`,
      };
    }

    if (!promo.isActive) {
      return {
        valid: false,
        code: promo.code,
        discount: 0,
        reason: 'CODE_INACTIVE',
        message: `Voucher "${promo.code}" sedang tidak aktif atau dinonaktifkan oleh administrator.`,
      };
    }

    if (isPromoExpired(promo.validUntil)) {
      return {
        valid: false,
        code: promo.code,
        discount: 0,
        reason: 'CODE_EXPIRED',
        message: `Voucher "${promo.code}" telah kedaluwarsa pada ${promo.validUntil}.`,
      };
    }

    if (promo.maxUsage != null && promo.maxUsage > 0 && promo.usageCount >= promo.maxUsage) {
      return {
        valid: false,
        code: promo.code,
        discount: 0,
        reason: 'MAX_USAGE_EXCEEDED',
        message: `Batas kuota penggunaan voucher "${promo.code}" (${promo.maxUsage}x) telah habis.`,
      };
    }

    if (promo.minSpendIDR > 0 && baseAmount < promo.minSpendIDR) {
      return {
        valid: false,
        code: promo.code,
        discount: 0,
        reason: 'MIN_SPEND_NOT_MET',
        message: `Minimal transaksi untuk voucher ini adalah Rp ${promo.minSpendIDR.toLocaleString('id-ID')} (transaksi Anda: Rp ${baseAmount.toLocaleString('id-ID')}).`,
      };
    }

    let calculatedDiscount = 0;
    if (promo.discountType === 'percentage') {
      const pct = Math.max(0, Math.min(100, promo.discountValue));
      calculatedDiscount = Math.round((baseAmount * pct) / 100);
      if (promo.maxDiscount != null && promo.maxDiscount > 0 && calculatedDiscount > promo.maxDiscount) {
        calculatedDiscount = Math.round(promo.maxDiscount);
      }
    } else {
      calculatedDiscount = Math.round(Math.max(0, promo.discountValue));
    }

    if (calculatedDiscount > baseAmount) calculatedDiscount = baseAmount;
    if (calculatedDiscount < 0) calculatedDiscount = 0;

    return {
      valid: true,
      code: promo.code,
      discount: calculatedDiscount,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      maxDiscount: promo.maxDiscount,
      minSpendIDR: promo.minSpendIDR,
      description: promo.description || '',
      message: `Kode promo "${promo.code}" berhasil diterapkan. Hemat Rp ${calculatedDiscount.toLocaleString('id-ID')}!`,
    };
  }

  /**
   * Atomically validate and reserve (increment usageCount) for a promo code
   * using MongoDB conditional update to prevent concurrent over-redemption.
   */
  async reservePromoUsage(
    rawCode: string,
    amount: number
  ): Promise<{
    valid: boolean;
    promo?: PromoCodeEntity;
    discount: number;
    reason?: string;
    message: string;
  }> {
    const validation = await this.validatePromo(rawCode, amount);
    if (!validation.valid || !validation.code) {
      return {
        valid: false,
        discount: 0,
        reason: validation.reason,
        message: validation.message,
      };
    }

    const promo = await this.getByCode(validation.code);
    if (!promo) {
      return {
        valid: false,
        discount: 0,
        reason: 'CODE_NOT_FOUND',
        message: `Kode promo "${validation.code}" tidak ditemukan.`,
      };
    }

    const col = await this.col();
    const now = new Date().toISOString();
    const updateRes = await col.updateOne(
      {
        id: promo.id,
        isActive: true,
        $or: [
          { maxUsage: null },
          { maxUsage: { $lte: 0 } },
          { maxUsage: { $exists: false } },
          { $expr: { $lt: ['$usageCount', '$maxUsage'] } },
        ],
      },
      {
        $inc: { usageCount: 1 },
        $set: { updatedAt: now },
      }
    );

    if (updateRes.modifiedCount === 0) {
      return {
        valid: false,
        discount: 0,
        reason: 'MAX_USAGE_EXCEEDED',
        message: `Batas kuota penggunaan voucher "${promo.code}" (${promo.maxUsage}x) telah habis.`,
      };
    }

    const updated = await this.getById(promo.id);
    return {
      valid: true,
      promo: updated || promo,
      discount: validation.discount,
      message: validation.message,
    };
  }

  async decrementUsage(idOrCode: string): Promise<void> {
    const cleanVal = assertSafeString(idOrCode, 'promoIdOrCode');
    if (!cleanVal) return;
    const col = await this.col();
    const normalized = normalizePromoCode(cleanVal);
    await col.updateOne(
      { $or: [{ id: cleanVal }, { code: normalized }] },
      [
        {
          $set: {
            usageCount: {
              $cond: [{ $gt: ['$usageCount', 0] }, { $subtract: ['$usageCount', 1] }, 0],
            },
            updatedAt: new Date().toISOString(),
          },
        },
      ]
    );
  }

  async seedInitialPromos(): Promise<number> {
    let seededCount = 0;
    for (const promoData of INITIAL_CANONICAL_PROMOS) {
      const existing = await this.getByCode(promoData.code);
      if (!existing) {
        await this.create({
          ...promoData,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        seededCount++;
      }
    }
    return seededCount;
  }
}

export const promoCodesRepo = new PromoCodesRepository();
