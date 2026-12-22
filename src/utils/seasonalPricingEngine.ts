// ==============================================================================
// SMART JOURNEY — SEASONAL PRICING & DATE-BASED AVAILABILITY ENGINE
// Shared pure-logic module across Backend API, Admin Dashboard, and Customer UI.
//
// Core Guarantees:
// 1. All departure dates strictly operate in Asia/Jakarta (UTC+7) calendar days.
// 2. Strict 4-level pricing priority (NEVER stacks two price increases):
//      Priority 1: Custom Date Price (Date-specific override or custom_date rule)
//      Priority 2: Peak Season rule
//      Priority 3: High Season rule
//      Priority 4: Normal Product Price
// 3. Preserves WNI and WNA categories independently (never falls back WNA -> WNI).
// 4. Nataru 2026/2027 preset is strictly opt-in per chosen product, never auto-applied.
// ==============================================================================

export const JAKARTA_TIMEZONE = 'Asia/Jakarta';
export const TEMPORARY_HOLD_MINUTES = 15;
export const TEMPORARY_HOLD_MS = TEMPORARY_HOLD_MINUTES * 60 * 1000;

export type InventoryProductType = 'private_tour' | 'share_tour';
export type QuotaUnit = 'per_booking' | 'per_participant';
export type SeasonType = 'high_season' | 'peak_season' | 'custom_date';
export type PriceAdjustmentMode = 'fixed_price' | 'percentage_increase';
export type AvailabilityStatus = 'available' | 'limited' | 'sold_out' | 'closed';

export interface ProductInventoryConfig {
  id: string; // `${productType}::${productId}`
  productId: string;
  productType: InventoryProductType;
  productName: string;
  quotaUnit: QuotaUnit;
  defaultCapacity: number | null; // null => no date-specific cap unless a date record sets capacity
  limitedThreshold: number; // remaining <= limitedThreshold && remaining > 0 => 'limited'
  normalPriceWNI?: number | null;
  normalPriceWNA?: number | null;
  seasonalPricingEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SeasonalPricingRule {
  id: string;
  productId: string;
  productType: InventoryProductType;
  name: string;
  seasonType: SeasonType;
  startDate: string; // YYYY-MM-DD (Asia/Jakarta)
  endDate: string;   // YYYY-MM-DD (Asia/Jakarta)
  adjustmentMode: PriceAdjustmentMode;
  fixedPriceWNI?: number | null;
  fixedPriceWNA?: number | null;
  percentageIncrease?: number | null;
  isActive: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DateInventoryRecord {
  id: string; // `${productType}::${productId}::${departureDate}`
  productId: string;
  productType: InventoryProductType;
  departureDate: string; // YYYY-MM-DD (Asia/Jakarta)
  capacity: number;
  bookedQuantity: number;
  heldQuantity: number;
  quotaUnit: QuotaUnit;
  isClosed: boolean;
  availabilityStatus: AvailabilityStatus;
  customPriceWNI?: number | null;
  customPriceWNA?: number | null;
  customPriceNote?: string;
  effectiveRuleId?: string | null;
  effectiveSeasonType?: SeasonType | 'normal';
  effectivePriceWNI?: number | null;
  effectivePriceWNA?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryHoldRecord {
  id: string; // `hold::${bookingId}`
  bookingId: string;
  bookingCode: string;
  productId: string;
  productType: InventoryProductType;
  departureDate: string; // YYYY-MM-DD (Asia/Jakarta)
  quantity: number;
  quotaUnit: QuotaUnit;
  status: 'active' | 'confirmed' | 'released' | 'expired';
  expiresAt: string; // ISO UTC timestamp
  confirmedAt?: string;
  releasedAt?: string;
  releaseReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EffectiveSeasonalPriceResult {
  departureDate: string;
  seasonType: SeasonType | 'normal';
  seasonLabel: string;
  priorityLevel: 1 | 2 | 3 | 4;
  appliedRuleId: string | null;
  appliedRuleName: string | null;
  adjustmentMode: PriceAdjustmentMode | 'normal';
  percentageIncrease: number | null;
  normalPriceWNI: number;
  normalPriceWNA: number;
  effectivePriceWNI: number;
  effectivePriceWNA: number;
  wniRatio: number;
  wnaRatio: number;
  isSeasonalOverride: boolean;
  capturedAt: string;
}

export interface PublicDateAvailabilityItem {
  date: string;
  status: AvailabilityStatus;
  capacity: number | null;
  usedQuantity: number;
  remainingSlots: number | null;
  quotaUnit: QuotaUnit;
  isClosed: boolean;
  isPast: boolean;
  selectable: boolean;
  normalPriceWNI: number;
  normalPriceWNA: number;
  effectivePriceWNI: number;
  effectivePriceWNA: number;
  seasonType: SeasonType | 'normal';
  seasonLabel: string;
  appliedRuleId: string | null;
  batchId?: string | null;
}

export interface AdminDateCalendarItem extends PublicDateAvailabilityItem {
  bookedQuantity: number;
  heldQuantity: number;
  customPriceWNI: number | null;
  customPriceWNA: number | null;
  customPriceNote: string;
  hasCustomInventory: boolean;
  bookingCount: number;
  activeHoldCount: number;
  appliedRuleName: string | null;
  adjustmentMode: PriceAdjustmentMode | 'normal';
}

// ==============================================================================
// ASIA/JAKARTA TIMEZONE DATE UTILITIES (ZERO UTC SHIFT)
// ==============================================================================

/**
 * Returns today's calendar date (YYYY-MM-DD) strictly in Asia/Jakarta (UTC+7).
 */
export function getTodayJakartaISO(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: JAKARTA_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback using fixed UTC+7 offset (Asia/Jakarta has no DST)
  }
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Validates and normalizes an input date string into strict YYYY-MM-DD format
 * in Asia/Jakarta (UTC+7):
 * - Date-only strings ("YYYY-MM-DD") are preserved verbatim without timezone shift.
 * - Full ISO timestamps with an explicit timezone (e.g. "...Z" or "...+07:00") are
 *   converted to the exact Asia/Jakarta calendar day so UTC evening times (e.g.
 *   2026-12-30T17:30:00Z) accurately resolve to 2026-12-31 WIB.
 */
export function normalizeJakartaDate(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();

  // If input is a full ISO timestamp carrying explicit timezone (Z or ±HH:MM), resolve in Asia/Jakarta
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      const jakartaDate = getTodayJakartaISO(parsed);
      const y = Number(jakartaDate.slice(0, 4));
      if (y >= 2000 && y <= 2100) return jakartaDate;
    }
    return null;
  }

  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  // Verify calendar validity using UTC pure calendar check (e.g. rejects Feb 30)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Enumerates all YYYY-MM-DD dates inclusively from startDate to endDate (max 366 days).
 */
export function listDatesInRange(startDate: string, endDate: string, maxDays = 366): string[] {
  const start = normalizeJakartaDate(startDate);
  const end = normalizeJakartaDate(endDate);
  if (!start || !end || start > end) return [];

  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  const cursor = new Date(Date.UTC(sy, sm - 1, sd));
  const last = new Date(Date.UTC(ey, em - 1, ed));

  const dates: string[] = [];
  while (cursor.getTime() <= last.getTime() && dates.length < maxDays) {
    const y = cursor.getUTCFullYear();
    const m = String(cursor.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cursor.getUTCDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${d}`);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/**
 * Returns the startDate, endDate, and full YYYY-MM-DD list for a given (year, 1-based month).
 */
export function getMonthDatesJakarta(year: number, month1Based: number): {
  year: number;
  month: number;
  startDate: string;
  endDate: string;
  dates: string[];
} {
  const safeYear = Math.max(2020, Math.min(2100, Math.floor(Number(year) || 2026)));
  const safeMonth = Math.max(1, Math.min(12, Math.floor(Number(month1Based) || 1)));
  const daysInMonth = new Date(Date.UTC(safeYear, safeMonth, 0)).getUTCDate();
  const startDate = `${safeYear}-${String(safeMonth).padStart(2, '0')}-01`;
  const endDate = `${safeYear}-${String(safeMonth).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
  return {
    year: safeYear,
    month: safeMonth,
    startDate,
    endDate,
    dates: listDatesInRange(startDate, endDate),
  };
}

/**
 * Normalizes service/product type aliases into canonical InventoryProductType.
 */
export function normalizeInventoryProductType(raw: unknown): InventoryProductType {
  const clean = String(raw || '').trim().toLowerCase();
  if (
    clean === 'share_tour' ||
    clean === 'share-tour' ||
    clean === 'sharetour' ||
    clean === 'shared' ||
    clean === 'open_trip' ||
    clean === 'open-trip' ||
    clean === 'opentrip'
  ) {
    return 'share_tour';
  }
  return 'private_tour';
}

export function getDefaultQuotaUnit(productType: InventoryProductType): QuotaUnit {
  return productType === 'share_tour' ? 'per_participant' : 'per_booking';
}

// ==============================================================================
// AVAILABILITY STATUS COMPUTATION
// ==============================================================================

export function computeAvailabilityStatus(params: {
  capacity: number | null;
  bookedQuantity: number;
  heldQuantity: number;
  isClosed: boolean;
  limitedThreshold?: number;
}): {
  status: AvailabilityStatus;
  usedQuantity: number;
  remainingSlots: number | null;
} {
  const booked = Math.max(0, Math.floor(Number(params.bookedQuantity) || 0));
  const held = Math.max(0, Math.floor(Number(params.heldQuantity) || 0));
  const usedQuantity = booked + held;
  const threshold = Math.max(1, Math.floor(Number(params.limitedThreshold) || 2));

  if (params.isClosed) {
    const rem =
      params.capacity !== null && params.capacity !== undefined
        ? Math.max(0, Math.floor(Number(params.capacity)) - usedQuantity)
        : 0;
    return { status: 'closed', usedQuantity, remainingSlots: rem };
  }

  if (params.capacity === null || params.capacity === undefined) {
    return { status: 'available', usedQuantity, remainingSlots: null };
  }

  const cap = Math.max(0, Math.floor(Number(params.capacity) || 0));
  const remainingSlots = Math.max(0, cap - usedQuantity);

  if (cap === 0 || remainingSlots <= 0) {
    return { status: 'sold_out', usedQuantity, remainingSlots: 0 };
  }

  if (remainingSlots <= threshold || (cap >= 4 && remainingSlots <= Math.ceil(cap * 0.25))) {
    return { status: 'limited', usedQuantity, remainingSlots };
  }

  return { status: 'available', usedQuantity, remainingSlots };
}

// ==============================================================================
// NATARU 2026/2027 OPT-IN PRESET TEMPLATE (ADMIN-EDITABLE)
// ==============================================================================

export const NATARU_2026_REFERENCE_NORMAL_WNI = 2580000;
export const NATARU_2026_HIGH_SEASON_WNI = 2970000;
export const NATARU_2026_PEAK_SEASON_WNI = 3100000;

export function buildNataru2026PresetRules(params: {
  productId: string;
  productType: InventoryProductType;
  normalPriceWNI?: number | null;
  normalPriceWNA?: number | null;
}): Array<Omit<SeasonalPricingRule, 'id' | 'createdAt' | 'updatedAt'>> {
  const baseWNI =
    params.normalPriceWNI && params.normalPriceWNI > 0
      ? Math.round(params.normalPriceWNI)
      : NATARU_2026_REFERENCE_NORMAL_WNI;
  const baseWNA =
    params.normalPriceWNA && params.normalPriceWNA > 0 ? Math.round(params.normalPriceWNA) : 0;

  const highRatio = NATARU_2026_HIGH_SEASON_WNI / NATARU_2026_REFERENCE_NORMAL_WNI;
  const peakRatio = NATARU_2026_PEAK_SEASON_WNI / NATARU_2026_REFERENCE_NORMAL_WNI;

  const roundTo1000 = (val: number) => Math.round(val / 1000) * 1000;

  // Keep exact recommended prices when using reference Rp2.580.000; scale WNA proportionally when WNA exists
  const highPriceWNI =
    baseWNI === NATARU_2026_REFERENCE_NORMAL_WNI
      ? NATARU_2026_HIGH_SEASON_WNI
      : NATARU_2026_HIGH_SEASON_WNI;
  const peakPriceWNI =
    baseWNI === NATARU_2026_REFERENCE_NORMAL_WNI
      ? NATARU_2026_PEAK_SEASON_WNI
      : NATARU_2026_PEAK_SEASON_WNI;

  const highPriceWNA = baseWNA > 0 ? roundTo1000(baseWNA * highRatio) : null;
  const peakPriceWNA = baseWNA > 0 ? roundTo1000(baseWNA * peakRatio) : null;

  return [
    {
      productId: params.productId,
      productType: params.productType,
      name: 'High Season Nataru (22–30 Des 2026)',
      seasonType: 'high_season',
      startDate: '2026-12-22',
      endDate: '2026-12-30',
      adjustmentMode: 'fixed_price',
      fixedPriceWNI: highPriceWNI,
      fixedPriceWNA: highPriceWNA,
      percentageIncrease: null,
      isActive: true,
      notes: 'Periode High Season Natal & Tahun Baru (Gelombang 1). Dapat diedit Admin.',
    },
    {
      productId: params.productId,
      productType: params.productType,
      name: 'Peak Season Tahun Baru (31 Des 2026–1 Jan 2027)',
      seasonType: 'peak_season',
      startDate: '2026-12-31',
      endDate: '2027-01-01',
      adjustmentMode: 'fixed_price',
      fixedPriceWNI: peakPriceWNI,
      fixedPriceWNA: peakPriceWNA,
      percentageIncrease: null,
      isActive: true,
      notes: 'Puncak libur pergantian tahun (Peak Season). Dapat diedit Admin.',
    },
    {
      productId: params.productId,
      productType: params.productType,
      name: 'High Season Nataru (2–5 Jan 2027)',
      seasonType: 'high_season',
      startDate: '2027-01-02',
      endDate: '2027-01-05',
      adjustmentMode: 'fixed_price',
      fixedPriceWNI: highPriceWNI,
      fixedPriceWNA: highPriceWNA,
      percentageIncrease: null,
      isActive: true,
      notes: 'Periode High Season Natal & Tahun Baru (Gelombang 2). Dapat diedit Admin.',
    },
  ];
}

// ==============================================================================
// STRICT 4-LEVEL PRIORITY PRICE RESOLVER (ZERO DOUBLE MARKUP)
// ==============================================================================

function computeRulePrices(
  rule: SeasonalPricingRule,
  normalPriceWNI: number,
  normalPriceWNA: number
): { effectiveWNI: number; effectiveWNA: number } {
  if (rule.adjustmentMode === 'percentage_increase') {
    const pct = Math.max(0, Number(rule.percentageIncrease) || 0);
    const mult = 1 + pct / 100;
    const effectiveWNI = normalPriceWNI > 0 ? Math.round(normalPriceWNI * mult) : 0;
    const effectiveWNA = normalPriceWNA > 0 ? Math.round(normalPriceWNA * mult) : 0;
    return { effectiveWNI, effectiveWNA };
  }

  // Fixed price mode: preserve WNI & WNA categories independently (never fallback WNA -> WNI)
  const fixedWNI = Number(rule.fixedPriceWNI) || 0;
  const fixedWNA = Number(rule.fixedPriceWNA) || 0;

  const effectiveWNI = fixedWNI > 0 ? Math.round(fixedWNI) : normalPriceWNI;
  let effectiveWNA = normalPriceWNA;
  if (fixedWNA > 0) {
    effectiveWNA = Math.round(fixedWNA);
  } else if (normalPriceWNA > 0 && normalPriceWNI > 0 && fixedWNI > 0) {
    // Consistently scale WNA by the exact WNI seasonal ratio when Admin only entered fixed WNI price
    const ratio = fixedWNI / normalPriceWNI;
    effectiveWNA = Math.round(normalPriceWNA * ratio);
  }

  return { effectiveWNI, effectiveWNA };
}

/**
 * Resolves the single authoritative price for a (product, departureDate).
 * Priority:
 *   1. Custom date price (DateInventoryRecord.customPriceWNI/WNA OR active custom_date rule)
 *   2. Peak Season rule (active peak_season rule covering departureDate)
 *   3. High Season rule (active high_season rule covering departureDate)
 *   4. Normal product price
 *
 * NEVER applies two price increases at once.
 */
export function resolveEffectiveSeasonalPrice(params: {
  departureDate: string;
  normalPriceWNI: number;
  normalPriceWNA: number;
  seasonalPricingEnabled: boolean;
  rules: SeasonalPricingRule[];
  dateInventory?: Pick<DateInventoryRecord, 'customPriceWNI' | 'customPriceWNA' | 'customPriceNote'> | null;
}): EffectiveSeasonalPriceResult {
  const date = normalizeJakartaDate(params.departureDate) || params.departureDate;
  const normalWNI = Math.max(0, Math.round(Number(params.normalPriceWNI) || 0));
  const normalWNA = Math.max(0, Math.round(Number(params.normalPriceWNA) || 0));
  const nowIso = new Date().toISOString();

  const buildResult = (
    seasonType: SeasonType | 'normal',
    seasonLabel: string,
    priorityLevel: 1 | 2 | 3 | 4,
    appliedRuleId: string | null,
    appliedRuleName: string | null,
    adjustmentMode: PriceAdjustmentMode | 'normal',
    percentageIncrease: number | null,
    effectiveWNI: number,
    effectiveWNA: number,
    isSeasonalOverride: boolean
  ): EffectiveSeasonalPriceResult => ({
    departureDate: date,
    seasonType,
    seasonLabel,
    priorityLevel,
    appliedRuleId,
    appliedRuleName,
    adjustmentMode,
    percentageIncrease,
    normalPriceWNI: normalWNI,
    normalPriceWNA: normalWNA,
    effectivePriceWNI: effectiveWNI,
    effectivePriceWNA: effectiveWNA,
    wniRatio: normalWNI > 0 && effectiveWNI > 0 ? effectiveWNI / normalWNI : 1,
    wnaRatio: normalWNA > 0 && effectiveWNA > 0 ? effectiveWNA / normalWNA : 1,
    isSeasonalOverride,
    capturedAt: nowIso,
  });

  // Priority 1A: Explicit date-inventory custom price override (always wins)
  const customWNI = Number(params.dateInventory?.customPriceWNI) || 0;
  const customWNA = Number(params.dateInventory?.customPriceWNA) || 0;
  if (customWNI > 0 || customWNA > 0) {
    const effWNI = customWNI > 0 ? Math.round(customWNI) : normalWNI;
    let effWNA = normalWNA;
    if (customWNA > 0) {
      effWNA = Math.round(customWNA);
    } else if (normalWNA > 0 && normalWNI > 0 && customWNI > 0) {
      effWNA = Math.round(normalWNA * (customWNI / normalWNI));
    }
    const label = params.dateInventory?.customPriceNote?.trim() || 'Harga Khusus Tanggal';
    return buildResult(
      'custom_date',
      label,
      1,
      `date-override::${date}`,
      label,
      'fixed_price',
      null,
      effWNI,
      effWNA,
      true
    );
  }

  // Filter active matching rules ONLY if seasonalPricingEnabled is true
  const activeMatching = params.seasonalPricingEnabled
    ? (params.rules || [])
        .filter((r) => {
          if (!r || !r.isActive) return false;
          const s = normalizeJakartaDate(r.startDate);
          const e = normalizeJakartaDate(r.endDate);
          if (!s || !e || !date) return false;
          return date >= s && date <= e;
        })
        // Most recently updated rule wins within the same priority tier
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    : [];

  // Priority 1B: Active custom_date rule
  const customRule = activeMatching.find((r) => r.seasonType === 'custom_date');
  if (customRule) {
    const { effectiveWNI, effectiveWNA } = computeRulePrices(customRule, normalWNI, normalWNA);
    return buildResult(
      'custom_date',
      customRule.name || 'Harga Khusus Tanggal',
      1,
      customRule.id,
      customRule.name || 'Harga Khusus Tanggal',
      customRule.adjustmentMode,
      customRule.adjustmentMode === 'percentage_increase' ? Number(customRule.percentageIncrease) || 0 : null,
      effectiveWNI,
      effectiveWNA,
      true
    );
  }

  // Priority 2: Active Peak Season rule
  const peakRule = activeMatching.find((r) => r.seasonType === 'peak_season');
  if (peakRule) {
    const { effectiveWNI, effectiveWNA } = computeRulePrices(peakRule, normalWNI, normalWNA);
    return buildResult(
      'peak_season',
      peakRule.name || 'Peak Season',
      2,
      peakRule.id,
      peakRule.name || 'Peak Season',
      peakRule.adjustmentMode,
      peakRule.adjustmentMode === 'percentage_increase' ? Number(peakRule.percentageIncrease) || 0 : null,
      effectiveWNI,
      effectiveWNA,
      true
    );
  }

  // Priority 3: Active High Season rule
  const highRule = activeMatching.find((r) => r.seasonType === 'high_season');
  if (highRule) {
    const { effectiveWNI, effectiveWNA } = computeRulePrices(highRule, normalWNI, normalWNA);
    return buildResult(
      'high_season',
      highRule.name || 'High Season',
      3,
      highRule.id,
      highRule.name || 'High Season',
      highRule.adjustmentMode,
      highRule.adjustmentMode === 'percentage_increase' ? Number(highRule.percentageIncrease) || 0 : null,
      effectiveWNI,
      effectiveWNA,
      true
    );
  }

  // Priority 4: Normal price
  return buildResult(
    'normal',
    'Harga Normal',
    4,
    null,
    null,
    'normal',
    null,
    normalWNI,
    normalWNA,
    false
  );
}

/**
 * Applies a resolved seasonal price result onto a computed base mixed pricing result
 * (from calculateMixedPrivateTourPricing / calculateMixedShareTourPricing at multiplier=1.0).
 * Guarantees exact Rupiah fidelity for fixed prices and proportional consistency across pax counts.
 */
export function applySeasonalPriceToMixedQuote(params: {
  baseWniUnitIDR: number;
  baseWnaUnitIDR: number;
  baseWniSubtotalIDR: number;
  baseWnaSubtotalIDR: number;
  wniCount: number;
  wnaCount: number;
  seasonal: EffectiveSeasonalPriceResult;
}): {
  wniUnitPriceIDR: number;
  wnaUnitPriceIDR: number;
  wniSubtotalIDR: number;
  wnaSubtotalIDR: number;
  totalPriceIDR: number;
} {
  const { seasonal, wniCount, wnaCount } = params;

  if (!seasonal.isSeasonalOverride) {
    const wniSub = wniCount > 0 ? Math.round(params.baseWniSubtotalIDR) : 0;
    const wnaSub = wnaCount > 0 ? Math.round(params.baseWnaSubtotalIDR) : 0;
    return {
      wniUnitPriceIDR: Math.round(params.baseWniUnitIDR),
      wnaUnitPriceIDR: Math.round(params.baseWnaUnitIDR),
      wniSubtotalIDR: wniSub,
      wnaSubtotalIDR: wnaSub,
      totalPriceIDR: wniSub + wnaSub,
    };
  }

  // Percentage mode: scale cleanly by 1 + pct/100
  if (seasonal.adjustmentMode === 'percentage_increase') {
    const mult = 1 + Math.max(0, Number(seasonal.percentageIncrease) || 0) / 100;
    const wniUnit = params.baseWniUnitIDR > 0 ? Math.round(params.baseWniUnitIDR * mult) : 0;
    const wnaUnit = params.baseWnaUnitIDR > 0 ? Math.round(params.baseWnaUnitIDR * mult) : 0;
    const wniSub = wniCount > 0 ? Math.round(params.baseWniSubtotalIDR * mult) : 0;
    const wnaSub = wnaCount > 0 ? Math.round(params.baseWnaSubtotalIDR * mult) : 0;
    return {
      wniUnitPriceIDR: wniUnit,
      wnaUnitPriceIDR: wnaUnit,
      wniSubtotalIDR: wniSub,
      wnaSubtotalIDR: wnaSub,
      totalPriceIDR: wniSub + wnaSub,
    };
  }

  // Fixed price mode:
  // If base unit price equals normal reference (or 1 pax matches normal reference), use exact fixed price!
  // Otherwise apply the exact ratio so multi-pax tiered/automatic packages scale cleanly without losing exact 1-pax/group values.
  const applyFixedSide = (
    baseUnit: number,
    baseSub: number,
    count: number,
    normalRef: number,
    effectiveRef: number,
    ratio: number
  ): { unit: number; sub: number } => {
    if (effectiveRef <= 0 || baseUnit <= 0) return { unit: 0, sub: 0 };

    // Exact match on total (e.g., per-group or 1-pax package where baseSub == normalRef)
    if (count > 0 && normalRef > 0 && Math.abs(baseSub - normalRef) <= 1) {
      return {
        unit: Math.round(effectiveRef / count),
        sub: Math.round(effectiveRef),
      };
    }

    // Exact match on unit price (e.g., per-person price where baseUnit == normalRef)
    if (normalRef > 0 && Math.abs(baseUnit - normalRef) <= 1) {
      const u = Math.round(effectiveRef);
      return {
        unit: u,
        sub: count > 0 ? u * count : 0,
      };
    }

    // General multi-pax tiered/automatic package: preserve tier discount curve using exact seasonal ratio
    const scaledSub = count > 0 ? Math.round(baseSub * ratio) : 0;
    const scaledUnit = count > 0 ? Math.round(scaledSub / count) : Math.round(baseUnit * ratio);
    return { unit: scaledUnit, sub: scaledSub };
  };

  const wniOut = applyFixedSide(
    params.baseWniUnitIDR,
    params.baseWniSubtotalIDR,
    wniCount,
    seasonal.normalPriceWNI,
    seasonal.effectivePriceWNI,
    seasonal.wniRatio
  );
  const wnaOut = applyFixedSide(
    params.baseWnaUnitIDR,
    params.baseWnaSubtotalIDR,
    wnaCount,
    seasonal.normalPriceWNA,
    seasonal.effectivePriceWNA,
    seasonal.wnaRatio
  );

  return {
    wniUnitPriceIDR: wniOut.unit,
    wnaUnitPriceIDR: wnaOut.unit,
    wniSubtotalIDR: wniOut.sub,
    wnaSubtotalIDR: wnaOut.sub,
    totalPriceIDR: wniOut.sub + wnaOut.sub,
  };
}

/**
 * Validates a seasonal pricing rule payload before persisting.
 */
export function validateSeasonalPricingRule(input: Partial<SeasonalPricingRule>): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!input.name || !String(input.name).trim()) {
    errors.push('Nama aturan harga musiman wajib diisi.');
  }
  if (!input.seasonType || !['high_season', 'peak_season', 'custom_date'].includes(input.seasonType)) {
    errors.push('Jenis musim tidak valid. Pilih High Season, Peak Season, atau Harga Khusus Tanggal.');
  }
  const start = normalizeJakartaDate(input.startDate);
  const end = normalizeJakartaDate(input.endDate);
  if (!start) errors.push('Tanggal mulai tidak valid (format YYYY-MM-DD).');
  if (!end) errors.push('Tanggal akhir tidak valid (format YYYY-MM-DD).');
  if (start && end && start > end) {
    errors.push('Tanggal akhir harus sama dengan atau setelah tanggal mulai.');
  }

  if (
    !input.adjustmentMode ||
    !['fixed_price', 'percentage_increase'].includes(input.adjustmentMode)
  ) {
    errors.push('Mode harga tidak valid. Pilih Harga Tetap atau Persentase Kenaikan.');
  } else if (input.adjustmentMode === 'fixed_price') {
    const wni = Number(input.fixedPriceWNI || 0);
    const wna = Number(input.fixedPriceWNA || 0);
    if (wni <= 0 && wna <= 0) {
      errors.push('Harga tetap (WNI atau WNA) wajib lebih besar dari Rp 0.');
    }
    if (wni < 0 || wna < 0) {
      errors.push('Harga tetap tidak boleh bernilai negatif.');
    }
  } else if (input.adjustmentMode === 'percentage_increase') {
    const pct = Number(input.percentageIncrease);
    if (Number.isNaN(pct) || pct <= 0 || pct > 500) {
      errors.push('Persentase kenaikan harus antara 1% sampai 500%.');
    }
  }

  return { valid: errors.length === 0, errors };
}
