/**
 * ==============================================================================
 * SMART JOURNEY — UNIFIED DYNAMIC COST & PRICING ENGINE
 * Single Source of Truth shared across Backend API, Admin Wizard/Preview, and
 * Customer Frontend calculations.
 * ==============================================================================
 */

export type PricingMethod = 'manual' | 'automatic' | 'tiered';

export type CostUnitType =
  | 'per_person'
  | 'per_group'
  | 'per_booking'
  | 'per_vehicle'
  | 'per_unit'
  | 'per_day'
  | 'per_hour'
  | 'per_km'
  | 'by_capacity';

export type ParticipantCategory = 'all' | 'WNI' | 'WNA';

export type MarginType = 'percentage' | 'fixed_per_booking' | 'fixed_per_person';

export type MarginCalculationBasis = 'markup_on_cost' | 'gross_margin_on_selling_price';

export interface CostComponent {
  id: string;
  name: string;
  amount: number; // IDR
  unitType: CostUnitType;
  capacity?: number; // Required when unitType is 'by_capacity' or optional for 'per_vehicle'/'per_unit'
  quantity: number; // Usage count (e.g., days, hours, km, or extra units), defaults to 1
  participantCategory: ParticipantCategory; // 'all' | 'WNI' | 'WNA'
  notes?: string;
}

export interface TieredPriceRule {
  id: string;
  minPax: number;
  maxPax: number;
  pricePerPaxWNI: number; // Selling price in IDR
  pricePerPaxWNA: number; // Selling price in IDR (0 => unavailable, NEVER falls back to WNI)
  pricingMode?: 'per_person' | 'per_group'; // Default 'per_person'
}

export interface VehicleCapacityRule {
  id: string;
  name: string;
  participantCategory: ParticipantCategory; // 'all' | 'WNI' | 'WNA'
  minPax: number;
  maxPax: number;
  costPerVehicleIDR: number;
  confirmed: boolean;
  notes?: string;
}

export interface HighSeasonSurchargeRule {
  id: string;
  label: string;
  startDate: string; // YYYY-MM-DD (Asia/Jakarta)
  endDate: string;   // YYYY-MM-DD (Asia/Jakarta)
  surchargePerPaxWNI: number;
  surchargePerPaxWNA: number;
  active: boolean;
}

export interface VehicleCapacityConflict {
  nationality: 'WNI' | 'WNA';
  ruleAId: string;
  ruleAName: string;
  ruleARange: string;
  ruleBId: string;
  ruleBName: string;
  ruleBRange: string;
  overlapStart: number;
  overlapEnd: number;
  isConfirmedAlternative?: boolean;
  message: string;
}

export interface VehicleOptionQuote {
  id: string;
  name: string;
  participantCategory: ParticipantCategory;
  minPax: number;
  maxPax: number;
  costPerVehicleIDR: number;
  totalModalIDR: number;
  totalSellingIDR: number;
  pricePerPersonIDR: number;
  profitIDR: number;
  highSeasonApplied?: boolean;
  highSeasonSurchargeTotalIDR?: number;
}

export interface PublicVehicleOption {
  id: string;
  name: string;
  minPax: number;
  maxPax: number;
  totalSellingIDR: number;
  pricePerPersonIDR: number;
}

export interface VehicleCapacityConflictReport {
  /** True ONLY when invalid rules or UNCONFIRMED overlapping rules exist. Confirmed alternative ranges do NOT set this true. */
  hasConflicts: boolean;
  hasUnconfirmed: boolean;
  /** True when two or more confirmed vehicle rules intentionally cover overlapping pax counts as selectable alternatives. */
  hasAlternatives: boolean;
  /** Unconfirmed overlapping rules that still require Admin confirmation. */
  conflicts: VehicleCapacityConflict[];
  /** Confirmed overlapping rules treated as valid, selectable alternative vehicle options (neutral info, never fatal error). */
  alternativeRanges: VehicleCapacityConflict[];
  unconfirmedRules: VehicleCapacityRule[];
  invalidRules: string[];
}

export interface TourPublishValidationCheck {
  key: string;
  label: string;
  passed: boolean;
  detail?: string;
}

export interface TourPublishValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  checks: TourPublishValidationCheck[];
}

export interface ServicePricingConfig {
  method: PricingMethod;
  // Manual Pricing
  manualPriceWNI: number;
  manualPriceWNA: number;
  manualPriceType?: 'per_person' | 'per_group';
  // Automatic Pricing
  costComponents: CostComponent[];
  /** Optional pax-based vehicle capacity rules (evaluated by nationality + pax range with overlap protection). */
  vehicleCapacityRules?: VehicleCapacityRule[];
  /** Optional per-participant High Season surcharge periods added AFTER markup (never double-marked-up). */
  highSeasonRules?: HighSeasonSurchargeRule[];
  marginType: MarginType;
  marginCalculationBasis?: MarginCalculationBasis; // Default 'markup_on_cost' for backward compatibility
  marginValue: number; // e.g. 30 for 30%
  roundingStep?: number; // 0 (exact), 1000, 5000, 10000
  // Tiered Pricing
  tiers: TieredPriceRule[];
  // General
  supportsWNA?: boolean;
  maxPax?: number;
  /** When true, pricing/cost components are stored as an Admin draft and NEVER projected as public selling prices. */
  isPricingDraft?: boolean;
}

/**
 * Sanitized public pricing projection sent to unauthenticated customer browsers.
 * NEVER includes internal cost components, supplier costs, profit margins,
 * rounding configuration, pricing method, tier tables, or 1-100 pax price tables.
 */
export interface PublicServicePricing {
  method?: PricingMethod;
  supportsWNA: boolean;
  maxPax: number;
  manualPriceWNI?: number;
  manualPriceWNA?: number;
  manualPriceType?: 'per_person' | 'per_group';
  tiers?: TieredPriceRule[];
  roundingStep?: number;
  paxPriceTable?: Record<number, {
    wniTotal: number;
    wnaTotal: number;
    wniPerPax: number;
    wnaPerPax: number;
    wniRawTotal?: number;
    wnaRawTotal?: number;
  }>;
  referencePriceWNI: number;
  referencePriceWNA: number;
  hasWNIPrice?: boolean;
  hasWNAPrice?: boolean;
  isPublished?: boolean;
  /** Public-facing active High Season period dates (labels & dates only — zero internal costs/margins). */
  highSeasonPeriods?: Array<{
    label: string;
    startDate: string;
    endDate: string;
  }>;
}

export interface ComponentBreakdownItem {
  id: string;
  name: string;
  unitType: CostUnitType;
  unitAmount: number;
  unitsUsed: number;
  capacity?: number;
  quantity: number;
  subtotal: number;
  participantCategory: ParticipantCategory;
}

export interface PricingCalculationResult {
  pax: number;
  nationality: 'WNI' | 'WNA';
  method: PricingMethod;
  totalModalIDR: number;
  markupAmountIDR?: number;
  baseSellingIDR?: number;
  profitIDR: number;
  profitPercentageActual: number;
  markupPercentageActual?: number;
  grossMarginPercentageActual?: number;
  marginCalculationBasis?: MarginCalculationBasis;
  roundingAdjustmentIDR?: number;
  highSeasonApplied?: boolean;
  highSeasonLabel?: string | null;
  highSeasonSurchargePerPaxIDR?: number;
  highSeasonSurchargeTotalIDR?: number;
  selectedVehicleRuleId?: string | null;
  selectedVehicleName?: string | null;
  selectedVehicleCostIDR?: number;
  isVehicleRangeConfirmed?: boolean;
  requiresVehicleSelection?: boolean;
  availableVehicleOptions?: VehicleOptionQuote[];
  vehicleConflict?: string | null;
  totalSellingIDR: number;
  pricePerPersonIDR: number;
  vehicleUnitsSummary: string;
  totalVehicleUnits: number;
  matchedTier?: TieredPriceRule | null;
  componentBreakdown: ComponentBreakdownItem[];
}

export interface PricingValidationResult {
  valid: boolean;
  errors: string[];
  warnings?: string[];
}

export const COST_UNIT_LABELS: Record<CostUnitType, string> = {
  per_person: 'Per Orang',
  by_capacity: 'Berdasarkan Kapasitas',
  per_vehicle: 'Per Kendaraan',
  per_group: 'Per Grup',
  per_booking: 'Per Booking',
  per_unit: 'Per Unit',
  per_day: 'Per Hari',
  per_hour: 'Per Jam',
  per_km: 'Per Kilometer'
};

export const SIMULATION_PAX_POINTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 30, 50, 100];

export function normalizeNationality(
  nationality?: string | null
): 'WNI' | 'WNA' {
  if (!nationality) return 'WNI';
  const upper = String(nationality).toUpperCase().trim();
  if (upper === 'WNI' || upper === 'DOMESTIC' || upper === 'ID') return 'WNI';
  return 'WNA';
}

export function createDefaultPricingConfig(
  wniPrice = 750000,
  wnaPrice = 950000
): ServicePricingConfig {
  return {
    method: 'manual',
    manualPriceWNI: Math.max(0, Number(wniPrice) || 0),
    manualPriceWNA: Math.max(0, Number(wnaPrice) || 0),
    manualPriceType: 'per_person',
    costComponents: [],
    marginType: 'percentage',
    marginValue: 30,
    roundingStep: 0,
    tiers: [
      { id: 'tier-1', minPax: 1, maxPax: 2, pricePerPaxWNI: Math.max(0, Number(wniPrice) || 750000), pricePerPaxWNA: Math.max(0, Number(wnaPrice) || 950000), pricingMode: 'per_person' },
      { id: 'tier-2', minPax: 3, maxPax: 5, pricePerPaxWNI: Math.max(0, Math.round((Number(wniPrice) || 750000) * 0.85)), pricePerPaxWNA: Math.max(0, Math.round((Number(wnaPrice) || 950000) * 0.85)), pricingMode: 'per_person' },
      { id: 'tier-3', minPax: 6, maxPax: 100, pricePerPaxWNI: Math.max(0, Math.round((Number(wniPrice) || 750000) * 0.75)), pricePerPaxWNA: Math.max(0, Math.round((Number(wnaPrice) || 950000) * 0.75)), pricingMode: 'per_person' }
    ],
    supportsWNA: true,
    maxPax: 100
  };
}

/**
 * Preset templates for fast admin setup (100% editable/removable by admin).
 */
export const COST_COMPONENT_TEMPLATES: Record<string, { label: string; description: string; components: Omit<CostComponent, 'id'>[] }> = {
  bromo: {
    label: 'Template Gunung Bromo',
    description: 'Jeep 4x4 (kapasitas 5 org), Tiket WNI/WNA, Kontribusi, Shuttle & Tol.',
    components: [
      { name: 'Sewa Jeep 4x4 Bromo', amount: 650000, unitType: 'by_capacity', capacity: 5, quantity: 1, participantCategory: 'all', notes: 'Maksimal 5 peserta per Jeep' },
      { name: 'Tiket Masuk TNBTS (WNI)', amount: 54000, unitType: 'per_person', quantity: 1, participantCategory: 'WNI', notes: 'Tarif wisatawan domestik' },
      { name: 'Tiket Masuk TNBTS (WNA)', amount: 255000, unitType: 'per_person', quantity: 1, participantCategory: 'WNA', notes: 'Tarif wisatawan mancanegara' },
      { name: 'Shuttle / Transportasi MPV', amount: 750000, unitType: 'per_vehicle', capacity: 6, quantity: 1, participantCategory: 'all', notes: 'Avanza / Innova maks 6 pax' },
      { name: 'Tol, Parkir & Kontribusi', amount: 150000, unitType: 'per_vehicle', capacity: 6, quantity: 1, participantCategory: 'all', notes: 'Biaya operasional per kendaraan' }
    ]
  },
  ijen: {
    label: 'Template Kawah Ijen',
    description: 'Transportasi, Tiket WNI/WNA, Guide Lokal & Perlengkapan Blue Fire.',
    components: [
      { name: 'Transportasi Privat & BBM', amount: 900000, unitType: 'per_vehicle', capacity: 6, quantity: 1, participantCategory: 'all', notes: 'Termasuk driver & BBM' },
      { name: 'Tiket Masuk Kawah Ijen (WNI)', amount: 25000, unitType: 'per_person', quantity: 1, participantCategory: 'WNI', notes: 'Tiket masuk domestik' },
      { name: 'Tiket Masuk Kawah Ijen (WNA)', amount: 150000, unitType: 'per_person', quantity: 1, participantCategory: 'WNA', notes: 'Tiket masuk internasional' },
      { name: 'Guide Lokal Berlisensi', amount: 250000, unitType: 'by_capacity', capacity: 5, quantity: 1, participantCategory: 'all', notes: '1 guide untuk maks 5 peserta' },
      { name: 'Perlengkapan Masker Gas & Senter', amount: 50000, unitType: 'per_person', quantity: 1, participantCategory: 'all', notes: 'Masker gas & headlamp' }
    ]
  },
  airport: {
    label: 'Template Airport Transfer',
    description: 'Armada kendaraan, jarak tempuh, BBM, tol & parkir bandara.',
    components: [
      { name: 'Sewa Armada & Driver', amount: 300000, unitType: 'per_vehicle', capacity: 5, quantity: 1, participantCategory: 'all', notes: 'Innova / Avanza kapasitas 5 org' },
      { name: 'Biaya Jarak / BBM', amount: 4500, unitType: 'per_km', quantity: 35, participantCategory: 'all', notes: 'Estimasi 35 km' },
      { name: 'Tol & Parkir Bandara', amount: 65000, unitType: 'per_booking', quantity: 1, participantCategory: 'all', notes: 'Akses tol & parkir terminal' }
    ]
  },
  rental: {
    label: 'Template Sewa Mobil / Rental',
    description: 'Sewa unit per hari, jasa supir harian & biaya operasional.',
    components: [
      { name: 'Unit Kendaraan Harian', amount: 450000, unitType: 'per_day', quantity: 1, participantCategory: 'all', notes: 'Tarif sewa per hari' },
      { name: 'Jasa Driver Profesional', amount: 200000, unitType: 'per_day', quantity: 1, participantCategory: 'all', notes: 'Uang makan & jasa driver' },
      { name: 'Operasional & Perawatan', amount: 50000, unitType: 'per_booking', quantity: 1, participantCategory: 'all', notes: 'Air mineral & pembersihan unit' }
    ]
  }
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates vehicle capacity rules separately by participant category (WNI vs WNA; 'all' applies to both).
 * - Structural errors (empty name, min < 1, max < min, negative cost) are ALWAYS hard errors (`invalidRules`).
 * - Overlapping ranges where BOTH rules are confirmed by Admin are returned as neutral `alternativeRanges`
 *   (valid selectable vehicle choices — NEVER treated as fatal errors).
 * - Overlapping ranges where at least one rule is NOT confirmed yet are returned in `conflicts` so Admin can confirm them.
 */
export function detectVehicleCapacityConflicts(
  rules?: VehicleCapacityRule[] | null
): VehicleCapacityConflictReport {
  const list = Array.isArray(rules) ? rules : [];
  const conflicts: VehicleCapacityConflict[] = [];
  const alternativeRanges: VehicleCapacityConflict[] = [];
  const unconfirmedRules: VehicleCapacityRule[] = [];
  const invalidRules: string[] = [];

  for (let idx = 0; idx < list.length; idx++) {
    const r = list[idx];
    const label = r?.name?.trim() || `Kendaraan #${idx + 1}`;
    const min = Math.floor(Number(r?.minPax));
    const max = Math.floor(Number(r?.maxPax));
    const cost = Number(r?.costPerVehicleIDR);

    if (!r?.name || !r.name.trim()) {
      invalidRules.push(`Nama kendaraan #${idx + 1} wajib diisi.`);
    }
    if (!Number.isFinite(min) || min < 1) {
      invalidRules.push(`Rentang kendaraan "${label}": batas minimal peserta harus >= 1.`);
    }
    if (!Number.isFinite(max) || max < 1 || (Number.isFinite(min) && max < min)) {
      invalidRules.push(`Rentang kendaraan "${label}": batas maksimal (${Number.isFinite(max) ? max : 'kosong'}) harus >= minimal (${Number.isFinite(min) ? min : 'kosong'}).`);
    }
    if (!Number.isFinite(cost) || cost < 0) {
      invalidRules.push(`Biaya kendaraan "${label}" tidak boleh bernilai negatif.`);
    }
    if (r && r.confirmed !== true) {
      unconfirmedRules.push(r);
    }
  }

  // Strictly compare WNI with WNI (+ 'all'), and WNA with WNA (+ 'all').
  // Never compare WNI-only rules against WNA-only rules.
  for (const nationality of ['WNI', 'WNA'] as const) {
    const applicable = list.filter((r) => {
      const cat = String(r.participantCategory || 'all').trim().toUpperCase();
      return cat === 'ALL' || cat === nationality;
    });

    for (let i = 0; i < applicable.length; i++) {
      for (let j = i + 1; j < applicable.length; j++) {
        const a = applicable[i];
        const b = applicable[j];
        const aMin = Math.floor(Number(a.minPax));
        const aMax = Math.floor(Number(a.maxPax));
        const bMin = Math.floor(Number(b.minPax));
        const bMax = Math.floor(Number(b.maxPax));
        if (
          !Number.isFinite(aMin) ||
          !Number.isFinite(aMax) ||
          !Number.isFinite(bMin) ||
          !Number.isFinite(bMax) ||
          aMin < 1 ||
          aMax < aMin ||
          bMin < 1 ||
          bMax < bMin
        ) {
          continue;
        }
        const overlapStart = Math.max(aMin, bMin);
        const overlapEnd = Math.min(aMax, bMax);
        if (overlapStart <= overlapEnd) {
          const ruleARange = `${aMin}–${aMax} pax`;
          const ruleBRange = `${bMin}–${bMax} pax`;
          const bothConfirmed = a.confirmed === true && b.confirmed === true;
          const paxRangeText = overlapStart === overlapEnd ? `${overlapStart}` : `${overlapStart}–${overlapEnd}`;

          if (bothConfirmed) {
            alternativeRanges.push({
              nationality,
              ruleAId: a.id,
              ruleAName: a.name,
              ruleARange,
              ruleBId: b.id,
              ruleBName: b.name,
              ruleBRange,
              overlapStart,
              overlapEnd,
              isConfirmedAlternative: true,
              message: `Pilihan kendaraan alternatif ${nationality} untuk ${paxRangeText} peserta: "${a.name}" (${ruleARange}) atau "${b.name}" (${ruleBRange}).`
            });
          } else {
            conflicts.push({
              nationality,
              ruleAId: a.id,
              ruleAName: a.name,
              ruleARange,
              ruleBId: b.id,
              ruleBName: b.name,
              ruleBRange,
              overlapStart,
              overlapEnd,
              isConfirmedAlternative: false,
              message: `Rentang kendaraan ${nationality} tumpang tindih pada ${paxRangeText} peserta: "${a.name}" (${ruleARange}) dan "${b.name}" (${ruleBRange}). Centang Terkonfirmasi pada kedua kendaraan jika disengaja sebagai pilihan alternatif.`
            });
          }
        }
      }
    }
  }

  return {
    hasConflicts: conflicts.length > 0 || invalidRules.length > 0,
    hasUnconfirmed: unconfirmedRules.length > 0,
    hasAlternatives: alternativeRanges.length > 0,
    conflicts,
    alternativeRanges,
    unconfirmedRules,
    invalidRules
  };
}

/**
 * Resolves the VehicleCapacityRule(s) for a given pax count and nationality.
 * - Single matching rule: resolved automatically.
 * - Multiple matching rules where ALL are confirmed:
 *   - If `selectedVehicleRuleId` matches one of them, resolves THAT exact chosen vehicle.
 *   - Otherwise returns `requiresVehicleSelection: true` + `availableVehicles` (NEVER silently guesses!).
 * - Multiple matching rules where any is unconfirmed: returns blocking `conflict`.
 */
export function resolveVehicleCapacityRule(
  rules: VehicleCapacityRule[] | undefined | null,
  pax: number,
  nationality: 'WNI' | 'WNA',
  selectedVehicleRuleId?: string | null
): {
  active: boolean;
  rule: VehicleCapacityRule | null;
  conflict: string | null;
  requiresVehicleSelection: boolean;
  availableVehicles: VehicleCapacityRule[];
} {
  if (!Array.isArray(rules) || rules.length === 0) {
    return {
      active: false,
      rule: null,
      conflict: null,
      requiresVehicleSelection: false,
      availableVehicles: []
    };
  }
  const safePax = Math.max(1, Math.floor(Number(pax) || 1));
  const applicable = rules.filter((r) => {
    const cat = String(r.participantCategory || 'all').trim().toUpperCase();
    const min = Math.floor(Number(r.minPax));
    const max = Math.floor(Number(r.maxPax));
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 1 || max < min) return false;
    return (cat === 'ALL' || cat === nationality) && safePax >= min && safePax <= max;
  });

  if (applicable.length === 0) {
    return {
      active: true,
      rule: null,
      conflict: `Belum ada rentang kendaraan ${nationality} yang mencakup ${safePax} peserta.`,
      requiresVehicleSelection: false,
      availableVehicles: []
    };
  }

  if (applicable.length === 1) {
    return {
      active: true,
      rule: applicable[0],
      conflict: null,
      requiresVehicleSelection: false,
      availableVehicles: applicable
    };
  }

  // Multiple vehicles cover this pax count for this nationality.
  const hasAnyUnconfirmed = applicable.some((r) => r.confirmed !== true);
  if (hasAnyUnconfirmed) {
    const labels = applicable.map((r) => `${r.name} (${r.minPax}–${r.maxPax} pax)`).join(' vs ');
    return {
      active: true,
      rule: null,
      conflict: `Rentang kendaraan ${nationality} tumpang tindih untuk ${safePax} peserta dan belum dikonfirmasi Admin: ${labels}.`,
      requiresVehicleSelection: false,
      availableVehicles: []
    };
  }

  // All matching rules are confirmed -> intentional alternative vehicles!
  const trimmedId = typeof selectedVehicleRuleId === 'string' ? selectedVehicleRuleId.trim() : '';
  if (trimmedId) {
    const chosen = applicable.find((r) => r.id === trimmedId);
    if (chosen) {
      return {
        active: true,
        rule: chosen,
        conflict: null,
        requiresVehicleSelection: false,
        availableVehicles: applicable
      };
    }
  }

  // NEVER silently pick one when multiple confirmed alternatives exist.
  return {
    active: true,
    rule: null,
    conflict: null,
    requiresVehicleSelection: true,
    availableVehicles: applicable
  };
}

/**
 * Resolves at most ONE active High Season surcharge rule for a departure date (YYYY-MM-DD).
 * Never doubles surcharges. Returns null outside active High Season periods.
 */
export function resolveActiveHighSeasonRule(
  rules?: HighSeasonSurchargeRule[] | null,
  departureDate?: string | null
): HighSeasonSurchargeRule | null {
  if (!departureDate || !ISO_DATE_RE.test(String(departureDate).trim())) return null;
  if (!Array.isArray(rules) || rules.length === 0) return null;
  const iso = String(departureDate).trim();
  for (const rule of rules) {
    if (!rule || rule.active === false) continue;
    if (!ISO_DATE_RE.test(rule.startDate || '') || !ISO_DATE_RE.test(rule.endDate || '')) continue;
    if (iso >= rule.startDate && iso <= rule.endDate) {
      return rule;
    }
  }
  return null;
}

/**
 * Validates a ServicePricingConfig before saving to DB or publishing.
 */
export function validatePricingConfig(
  config: ServicePricingConfig,
  options: { requireConfirmedVehicleRanges?: boolean } = {}
): PricingValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!config || !['manual', 'automatic', 'tiered'].includes(config.method)) {
    return { valid: false, errors: ['Metode harga tidak valid. Pilih Manual, Otomatis, atau Bertingkat.'], warnings };
  }

  if (config.maxPax !== undefined && (isNaN(Number(config.maxPax)) || Number(config.maxPax) < 1 || Number(config.maxPax) > 2000)) {
    errors.push('Batas maksimal peserta harus antara 1 sampai 2000.');
  }

  if (config.method === 'manual') {
    if (isNaN(Number(config.manualPriceWNI)) || Number(config.manualPriceWNI) <= 0) {
      errors.push('Harga jual manual (WNI) wajib lebih besar dari Rp 0.');
    }
    if (config.supportsWNA && (isNaN(Number(config.manualPriceWNA)) || Number(config.manualPriceWNA) < 0)) {
      errors.push('Harga jual manual (WNA) tidak boleh bernilai negatif.');
    }
  }

  if (config.method === 'automatic') {
    const hasVehicleRules = Array.isArray(config.vehicleCapacityRules) && config.vehicleCapacityRules.length > 0;
    if ((!Array.isArray(config.costComponents) || config.costComponents.length === 0) && !hasVehicleRules) {
      errors.push('Minimal harus ada 1 komponen biaya untuk menggunakan Harga Otomatis.');
    } else {
      (config.costComponents || []).forEach((comp, idx) => {
        const label = comp.name?.trim() || `Komponen #${idx + 1}`;
        if (!comp.name || !comp.name.trim()) {
          errors.push(`Nama komponen biaya #${idx + 1} wajib diisi.`);
        }
        if (isNaN(Number(comp.amount)) || Number(comp.amount) < 0) {
          errors.push(`Nominal biaya "${label}" tidak boleh negatif.`);
        }
        if (isNaN(Number(comp.quantity)) || Number(comp.quantity) <= 0) {
          errors.push(`Jumlah penggunaan "${label}" harus lebih besar dari 0.`);
        }
        if (comp.unitType === 'by_capacity' && (isNaN(Number(comp.capacity)) || Number(comp.capacity) < 1)) {
          errors.push(`Kapasitas untuk "${label}" wajib diisi minimal 1 orang.`);
        }
        if (comp.capacity !== undefined && comp.capacity !== null && comp.capacity !== 0 && (isNaN(Number(comp.capacity)) || Number(comp.capacity) < 1)) {
          errors.push(`Kapasitas untuk "${label}" harus berupa angka minimal 1.`);
        }
      });
    }

    if (hasVehicleRules) {
      const report = detectVehicleCapacityConflicts(config.vehicleCapacityRules);
      for (const inv of report.invalidRules) {
        errors.push(inv);
      }
      // Confirmed alternative ranges are informational ONLY (never block Save or Publish)
      for (const alt of report.alternativeRanges) {
        warnings.push(alt.message);
      }
      // Unconfirmed overlapping rules still require explicit Admin confirmation before Publish
      for (const c of report.conflicts) {
        if (options.requireConfirmedVehicleRanges) {
          errors.push(c.message);
        } else {
          warnings.push(c.message);
        }
      }
      if (report.unconfirmedRules.length > 0) {
        const msg = `${report.unconfirmedRules.length} aturan rentang kapasitas kendaraan belum dikonfirmasi Admin (${report.unconfirmedRules.map((r) => r.name).join(', ')}).`;
        if (options.requireConfirmedVehicleRanges) {
          errors.push(`${msg} Publikasi diblokir hingga rentang kendaraan dikonfirmasi.`);
        } else {
          warnings.push(msg);
        }
      }
    }

    const mv = Number(config.marginValue);
    if (isNaN(mv) || mv < 0) {
      errors.push('Nilai keuntungan tidak boleh bernilai negatif.');
    }
    if (config.marginType === 'percentage') {
      if (config.marginCalculationBasis === 'gross_margin_on_selling_price' && mv >= 100) {
        errors.push('Target gross margin terhadap harga jual harus kurang dari 100%.');
      } else if (mv > 1000) {
        errors.push('Persentase keuntungan maksimal 1000%.');
      }
    }
  }

  // Validate High Season surcharge rules (never negative, valid YYYY-MM-DD, no overlapping active periods)
  if (Array.isArray(config.highSeasonRules) && config.highSeasonRules.length > 0) {
    const activeRules = config.highSeasonRules.filter((r) => r && r.active !== false);
    config.highSeasonRules.forEach((rule, idx) => {
      const label = rule?.label?.trim() || `High Season #${idx + 1}`;
      if (!ISO_DATE_RE.test(rule?.startDate || '') || !ISO_DATE_RE.test(rule?.endDate || '')) {
        errors.push(`Periode High Season "${label}": tanggal mulai dan akhir wajib berformat YYYY-MM-DD.`);
      } else if (rule.startDate > rule.endDate) {
        errors.push(`Periode High Season "${label}": tanggal mulai (${rule.startDate}) harus <= tanggal akhir (${rule.endDate}).`);
      }
      if (isNaN(Number(rule?.surchargePerPaxWNI)) || Number(rule?.surchargePerPaxWNI) < 0) {
        errors.push(`Tambahan High Season WNI pada "${label}" tidak boleh bernilai negatif.`);
      }
      if (isNaN(Number(rule?.surchargePerPaxWNA)) || Number(rule?.surchargePerPaxWNA) < 0) {
        errors.push(`Tambahan High Season WNA pada "${label}" tidak boleh bernilai negatif.`);
      }
    });

    for (let i = 0; i < activeRules.length; i++) {
      for (let j = i + 1; j < activeRules.length; j++) {
        const a = activeRules[i];
        const b = activeRules[j];
        if (
          ISO_DATE_RE.test(a.startDate || '') &&
          ISO_DATE_RE.test(a.endDate || '') &&
          ISO_DATE_RE.test(b.startDate || '') &&
          ISO_DATE_RE.test(b.endDate || '') &&
          a.startDate <= b.endDate &&
          b.startDate <= a.endDate
        ) {
          errors.push(
            `Periode High Season aktif bertabrakan: "${a.label}" (${a.startDate} s.d. ${a.endDate}) dan "${b.label}" (${b.startDate} s.d. ${b.endDate}).`
          );
        }
      }
    }
  }

  if (config.method === 'tiered') {
    if (!Array.isArray(config.tiers) || config.tiers.length === 0) {
      errors.push('Minimal harus ada 1 rentang harga pada metode Harga Bertingkat.');
    } else {
      const sorted = [...config.tiers].sort((a, b) => Number(a.minPax) - Number(b.minPax));
      for (let i = 0; i < sorted.length; i++) {
        const t = sorted[i];
        const min = Math.floor(Number(t.minPax));
        const max = Math.floor(Number(t.maxPax));
        if (isNaN(min) || min < 1) {
          errors.push(`Rentang #${i + 1}: jumlah peserta minimal harus >= 1.`);
        }
        if (isNaN(max) || max < min) {
          errors.push(`Rentang #${i + 1}: jumlah peserta maksimal (${max}) harus >= minimal (${min}).`);
        }
        if (isNaN(Number(t.pricePerPaxWNI)) || Number(t.pricePerPaxWNI) <= 0) {
          errors.push(`Rentang ${min}–${max} peserta: harga jual WNI wajib lebih dari Rp 0.`);
        }
        if (Number(t.pricePerPaxWNA) < 0) {
          errors.push(`Rentang ${min}–${max} peserta: harga jual WNA tidak boleh negatif.`);
        }
        if (i > 0) {
          const prev = sorted[i - 1];
          if (min <= Number(prev.maxPax)) {
            errors.push(`Rentang peserta bertabrakan: (${prev.minPax}–${prev.maxPax}) dan (${min}–${max}). Harap perbaiki agar tidak tumpang tindih.`);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Full pre-publish readiness validator for a Tour product.
 * Blocks publishing whenever required content, real destination photos, or confirmed
 * non-overlapping vehicle capacity ranges are missing or invalid.
 */
export function validateTourForPublishing(tour: {
  name?: string;
  category?: string;
  location?: string;
  duration?: string;
  description?: string;
  image?: string;
  gallery?: string[];
  highlights?: string[];
  itinerary?: any[];
  includes?: string[];
  excludes?: string[];
  faq?: Array<{ question?: string; answer?: string; q?: string; a?: string }>;
  pricingConfig?: ServicePricingConfig | null;
  startingPriceIDR?: number;
  wniPrice?: number;
}): TourPublishValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checks: TourPublishValidationCheck[] = [];

  const addCheck = (key: string, label: string, passed: boolean, detail?: string, isWarningOnly = false) => {
    checks.push({ key, label, passed, detail });
    if (!passed && detail) {
      if (isWarningOnly) warnings.push(detail);
      else errors.push(detail);
    }
  };

  const hasName = Boolean(tour.name && tour.name.trim().length >= 3);
  addCheck('name', 'Nama produk terisi', hasName, hasName ? undefined : 'Nama produk tour wajib diisi (minimal 3 karakter).');

  const hasCategoryAndLocation = Boolean(tour.category && tour.category.trim()) && Boolean(tour.location && tour.location.trim());
  addCheck(
    'category_location',
    'Kategori & destinasi terisi',
    hasCategoryAndLocation,
    hasCategoryAndLocation ? undefined : 'Kategori dan destinasi tour wajib diisi sebelum publikasi.'
  );

  const hasDuration = Boolean(tour.duration && tour.duration.trim());
  addCheck('duration', 'Durasi perjalanan terisi', hasDuration, hasDuration ? undefined : 'Durasi tour wajib diisi.');

  const galleryList = Array.isArray(tour.gallery) ? tour.gallery.filter((u) => typeof u === 'string' && u.trim().length > 0) : [];
  const coverImage = typeof tour.image === 'string' ? tour.image.trim() : '';
  const allPhotos = Array.from(new Set([coverImage, ...galleryList].filter(Boolean)));
  const hasRealPhoto = allPhotos.length > 0;
  addCheck(
    'photos',
    'Foto destinasi asli diunggah',
    hasRealPhoto,
    hasRealPhoto ? `${allPhotos.length} foto terpasang` : 'Minimal 1 foto destinasi asli wajib diunggah sebelum produk dipublikasikan.'
  );

  const hasHighlights = Array.isArray(tour.highlights) && tour.highlights.filter((h) => String(h || '').trim().length > 0).length > 0;
  addCheck('highlights', 'Highlights tour terisi', hasHighlights, hasHighlights ? undefined : 'Minimal 1 highlight tour wajib diisi.');

  const hasItinerary = Array.isArray(tour.itinerary) && tour.itinerary.length > 0;
  addCheck('itinerary', 'Itinerary perjalanan terisi', hasItinerary, hasItinerary ? undefined : 'Itinerary tour wajib diisi.');

  const hasIncludes = Array.isArray(tour.includes) && tour.includes.filter((x) => String(x || '').trim().length > 0).length > 0;
  const hasExcludes = Array.isArray(tour.excludes) && tour.excludes.filter((x) => String(x || '').trim().length > 0).length > 0;
  addCheck(
    'include_exclude',
    'Include & Exclude terisi',
    hasIncludes && hasExcludes,
    hasIncludes && hasExcludes ? undefined : 'Daftar Include dan Exclude wajib diisi.'
  );

  const hasFaq = Array.isArray(tour.faq) && tour.faq.some((f) => Boolean((f.question || f.q || '').trim() && (f.answer || f.a || '').trim()));
  addCheck('faq', 'FAQ produk terisi', hasFaq, hasFaq ? undefined : 'Minimal 1 FAQ produk wajib diisi.', true);

  if (tour.pricingConfig && tour.pricingConfig.method) {
    const pricingValidation = validatePricingConfig(tour.pricingConfig, { requireConfirmedVehicleRanges: true });
    const hasPricingConfigErrors = !pricingValidation.valid;
    const vehicleReport = detectVehicleCapacityConflicts(tour.pricingConfig.vehicleCapacityRules);
    addCheck(
      'pricing_config',
      'Konfigurasi harga & rentang kendaraan terkonfirmasi',
      !hasPricingConfigErrors,
      hasPricingConfigErrors
        ? pricingValidation.errors.join(' ')
        : vehicleReport.hasAlternatives
          ? `Konfigurasi harga valid & siap dijual (${vehicleReport.alternativeRanges.length} rentang pilihan kendaraan alternatif aktif).`
          : 'Konfigurasi harga valid & siap dijual.'
    );
    if (pricingValidation.errors.length > 1) {
      for (const err of pricingValidation.errors.slice(1)) {
        if (!errors.includes(err)) errors.push(err);
      }
    }
    if (pricingValidation.warnings && pricingValidation.warnings.length > 0) {
      for (const w of pricingValidation.warnings) {
        if (!warnings.includes(w)) warnings.push(w);
      }
    }

    // Verify sample calculation has zero NaN/negative/empty prices when pricingConfig is valid
    if (!hasPricingConfigErrors) {
      const isResultPriceValid = (res: PricingCalculationResult): boolean => {
        if (res.vehicleConflict) return false;
        if (res.requiresVehicleSelection && Array.isArray(res.availableVehicleOptions) && res.availableVehicleOptions.length > 0) {
          return res.availableVehicleOptions.every(
            (opt) => Number.isFinite(opt.totalSellingIDR) && opt.totalSellingIDR > 0
          );
        }
        return Number.isFinite(res.totalSellingIDR) && res.totalSellingIDR > 0;
      };
      const wni1 = calculateServicePricing(tour.pricingConfig, 1, 'WNI', 1.0);
      const wna1 = tour.pricingConfig.supportsWNA !== false ? calculateServicePricing(tour.pricingConfig, 1, 'WNA', 1.0) : null;
      const calcValid = isResultPriceValid(wni1) && (!wna1 || isResultPriceValid(wna1));
      addCheck(
        'price_simulation',
        'Kalkulasi harga WNI/WNA valid (> Rp 0, tanpa NaN)',
        calcValid,
        calcValid ? undefined : 'Hasil kalkulasi harga masih Rp 0, NaN, atau mengalami konflik rentang kendaraan.'
      );
    }
  } else {
    const hasLegacyPrice = Number(tour.startingPriceIDR || tour.wniPrice || 0) > 0;
    addCheck(
      'pricing_config',
      'Harga produk terisi (> Rp 0)',
      hasLegacyPrice,
      hasLegacyPrice ? undefined : 'Harga produk wajib lebih besar dari Rp 0.'
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checks
  };
}

/**
 * Calculates cost breakdown for a given pax count and nationality.
 */
export function calculateCostBreakdown(
  components: CostComponent[],
  pax: number,
  nationality: 'WNI' | 'WNA'
): {
  totalModalIDR: number;
  breakdown: ComponentBreakdownItem[];
  totalVehicleUnits: number;
  vehicleUnitsSummary: string;
} {
  const safePax = Math.max(1, Math.floor(Number(pax) || 1));
  const breakdown: ComponentBreakdownItem[] = [];
  let totalModalIDR = 0;
  let totalVehicleUnits = 0;
  const vehicleParts: string[] = [];

  for (const comp of components || []) {
    const rawCat = String(comp.participantCategory || 'all').trim().toUpperCase();
    const cat: 'all' | 'WNI' | 'WNA' = rawCat === 'WNI' ? 'WNI' : rawCat === 'WNA' ? 'WNA' : 'all';
    if (cat === 'WNI' && nationality !== 'WNI') continue;
    if (cat === 'WNA' && nationality !== 'WNA') continue;

    const amount = Math.max(0, Number(comp.amount) || 0);
    const qty = Math.max(0.01, Number(comp.quantity) || 1);
    const cap = comp.capacity && Number(comp.capacity) > 0 ? Math.floor(Number(comp.capacity)) : 0;

    let unitsUsed = 1;
    let isCapacityOrVehicle = false;

    switch (comp.unitType) {
      case 'per_person':
        unitsUsed = safePax * qty;
        break;
      case 'by_capacity': {
        const effectiveCap = Math.max(1, cap || 1);
        unitsUsed = Math.ceil(safePax / effectiveCap) * qty;
        isCapacityOrVehicle = true;
        break;
      }
      case 'per_vehicle': {
        unitsUsed = cap > 0 ? Math.ceil(safePax / cap) * qty : qty;
        isCapacityOrVehicle = true;
        break;
      }
      case 'per_unit': {
        unitsUsed = cap > 0 ? Math.ceil(safePax / cap) * qty : qty;
        if (cap > 0) isCapacityOrVehicle = true;
        break;
      }
      case 'per_group':
      case 'per_booking':
      case 'per_day':
      case 'per_hour':
      case 'per_km':
      default:
        unitsUsed = cap > 0 ? Math.ceil(safePax / cap) * qty : qty;
        break;
    }

    const subtotal = Math.round(amount * unitsUsed);
    totalModalIDR += subtotal;

    if (isCapacityOrVehicle) {
      totalVehicleUnits += unitsUsed;
      const shortName = comp.name.trim().split(' ').slice(0, 2).join(' ');
      vehicleParts.push(`${unitsUsed} ${shortName}`);
    }

    breakdown.push({
      id: comp.id,
      name: comp.name,
      unitType: comp.unitType,
      unitAmount: amount,
      unitsUsed,
      capacity: cap || undefined,
      quantity: qty,
      subtotal,
      participantCategory: cat
    });
  }

  return {
    totalModalIDR,
    breakdown,
    totalVehicleUnits,
    vehicleUnitsSummary: vehicleParts.length > 0 ? vehicleParts.join(', ') : '-'
  };
}

function applyRounding(amount: number, step?: number): number {
  const s = Number(step) || 0;
  if (s <= 1) return Math.round(amount);
  return Math.ceil(amount / s) * s;
}

/**
 * Core Pricing Engine Calculation for any pax (1..100+), nationality, and optional departureDate.
 * When `vehicleCapacityRules` are configured, resolves vehicle cost strictly without guessing overlaps.
 * When `highSeasonRules` match `departureDate`, applies:
 *   Harga Akhir = Harga Jual Dasar (setelah markup) + (Surcharge per Peserta × Jumlah Peserta)
 * strictly ONCE (never double-marked-up and never stacked).
 */
export function calculateServicePricing(
  config: ServicePricingConfig,
  pax: number = 1,
  nationalityInput: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' | string = 'WNI',
  surchargeMultiplier: number = 1.0,
  departureDate?: string | null,
  selectedVehicleRuleIdInput?: string | null,
  _skipVehicleOptionsExpansion: boolean = false
): PricingCalculationResult {
  const safePax = Math.max(1, Math.floor(Number(pax) || 1));
  const nationality = normalizeNationality(nationalityInput);
  const hasConfigHighSeason = Array.isArray(config.highSeasonRules) && config.highSeasonRules.length > 0;
  // Never double-stack legacy weekend/schedule multiplier when product defines explicit High Season rules
  const mult = hasConfigHighSeason ? 1.0 : Math.max(1.0, Number(surchargeMultiplier) || 1.0);

  const costRes = calculateCostBreakdown(config.costComponents || [], safePax, nationality);
  let totalModalIDR = costRes.totalModalIDR;
  const breakdown: ComponentBreakdownItem[] = [...costRes.breakdown];
  let totalVehicleUnits = costRes.totalVehicleUnits;
  const vehicleParts: string[] = costRes.vehicleUnitsSummary && costRes.vehicleUnitsSummary !== '-'
    ? [costRes.vehicleUnitsSummary]
    : [];

  let selectedVehicleRuleId: string | null = null;
  let selectedVehicleName: string | null = null;
  let selectedVehicleCostIDR = 0;
  let isVehicleRangeConfirmed = true;
  let requiresVehicleSelection = false;
  let availableVehicleOptions: VehicleOptionQuote[] | undefined = undefined;
  let vehicleConflict: string | null = null;

  if (config.method === 'automatic' && Array.isArray(config.vehicleCapacityRules) && config.vehicleCapacityRules.length > 0) {
    const vehicleRes = resolveVehicleCapacityRule(
      config.vehicleCapacityRules,
      safePax,
      nationality,
      selectedVehicleRuleIdInput
    );

    // When multiple confirmed alternative vehicles cover this pax count, compute exact per-option quotes
    // so Admin and customers can compare & choose explicitly without the engine ever guessing silently.
    if (!_skipVehicleOptionsExpansion && vehicleRes.availableVehicles.length > 1) {
      availableVehicleOptions = vehicleRes.availableVehicles.map((opt) => {
        const optCalc = calculateServicePricing(
          config,
          safePax,
          nationality,
          surchargeMultiplier,
          departureDate,
          opt.id,
          true
        );
        return {
          id: opt.id,
          name: opt.name,
          participantCategory: opt.participantCategory,
          minPax: Math.floor(Number(opt.minPax)),
          maxPax: Math.floor(Number(opt.maxPax)),
          costPerVehicleIDR: Math.max(0, Number(opt.costPerVehicleIDR) || 0),
          totalModalIDR: optCalc.totalModalIDR,
          totalSellingIDR: optCalc.totalSellingIDR,
          pricePerPersonIDR: optCalc.pricePerPersonIDR,
          profitIDR: optCalc.profitIDR,
          highSeasonApplied: optCalc.highSeasonApplied,
          highSeasonSurchargeTotalIDR: optCalc.highSeasonSurchargeTotalIDR
        };
      });
    }

    if (vehicleRes.requiresVehicleSelection) {
      requiresVehicleSelection = true;
      isVehicleRangeConfirmed = true;
      vehicleConflict = null;
    } else if (vehicleRes.conflict || !vehicleRes.rule) {
      vehicleConflict = vehicleRes.conflict || `Rentang kendaraan untuk ${safePax} peserta (${nationality}) belum valid.`;
      isVehicleRangeConfirmed = false;
    } else {
      const vr = vehicleRes.rule;
      const vCost = Math.max(0, Number(vr.costPerVehicleIDR) || 0);
      selectedVehicleRuleId = vr.id;
      selectedVehicleName = vr.name;
      selectedVehicleCostIDR = vCost;
      isVehicleRangeConfirmed = vr.confirmed === true;
      totalModalIDR += vCost;
      totalVehicleUnits += 1;
      vehicleParts.unshift(`1 ${vr.name}`);
      breakdown.unshift({
        id: vr.id,
        name: `${vr.name} (${vr.minPax}–${vr.maxPax} pax)`,
        unitType: 'per_vehicle',
        unitAmount: vCost,
        unitsUsed: 1,
        capacity: vr.maxPax,
        quantity: 1,
        subtotal: vCost,
        participantCategory: vr.participantCategory
      });
    }
  }

  let baseSellingIDR = 0;
  let totalSellingIDR = 0;
  let pricePerPersonIDR = 0;
  let matchedTier: TieredPriceRule | null = null;
  let rawSellingUnrounded = 0;

  const matchedHighSeason = resolveActiveHighSeasonRule(config.highSeasonRules, departureDate);
  let highSeasonApplied = false;
  let highSeasonLabel: string | null = null;
  let highSeasonSurchargePerPaxIDR = 0;
  let highSeasonSurchargeTotalIDR = 0;

  const effectiveBasis: MarginCalculationBasis =
    config.marginCalculationBasis === 'gross_margin_on_selling_price'
      ? 'gross_margin_on_selling_price'
      : 'markup_on_cost';

  if (config.method === 'automatic') {
    const modal = totalModalIDR;
    const mv = Math.max(0, Number(config.marginValue) || 0);
    let rawSelling = modal;
    if (config.marginType === 'fixed_per_booking') {
      rawSelling = modal + mv;
    } else if (config.marginType === 'fixed_per_person') {
      rawSelling = modal + (mv * safePax);
    } else if (effectiveBasis === 'gross_margin_on_selling_price') {
      const marginRate = Math.min(0.9999, mv / 100);
      rawSelling = modal / (1 - marginRate);
    } else {
      // Markup on cost: Biaya Dasar * (1 + markup%)
      rawSelling = modal + (modal * (mv / 100));
    }
    rawSelling = rawSelling * mult;
    rawSellingUnrounded = rawSelling;
    const hasWnaSpecific = (config.costComponents || []).some(c => {
      const cat = String(c.participantCategory || 'all').trim().toUpperCase();
      return cat === 'WNA' && Number(c.amount) > 0;
    });

    if (vehicleConflict || requiresVehicleSelection) {
      baseSellingIDR = 0;
      totalSellingIDR = 0;
      pricePerPersonIDR = 0;
      rawSellingUnrounded = 0;
      if (requiresVehicleSelection) {
        totalModalIDR = 0;
      }
    } else if (nationality === 'WNA' && config.supportsWNA === false) {
      baseSellingIDR = 0;
      totalSellingIDR = 0;
      pricePerPersonIDR = 0;
      rawSellingUnrounded = 0;
    } else if (
      totalModalIDR <= 0 &&
      !hasWnaSpecific &&
      (config.costComponents || []).length === 0 &&
      (!config.vehicleCapacityRules || config.vehicleCapacityRules.length === 0)
    ) {
      baseSellingIDR = 0;
      totalSellingIDR = 0;
      pricePerPersonIDR = 0;
      rawSellingUnrounded = 0;
    } else {
      baseSellingIDR = applyRounding(rawSelling, config.roundingStep);
      if (matchedHighSeason) {
        const perPax = Math.max(
          0,
          Number(nationality === 'WNA' ? matchedHighSeason.surchargePerPaxWNA : matchedHighSeason.surchargePerPaxWNI) || 0
        );
        highSeasonApplied = true;
        highSeasonLabel = matchedHighSeason.label || 'High Season';
        highSeasonSurchargePerPaxIDR = perPax;
        highSeasonSurchargeTotalIDR = Math.round(perPax * safePax);
      }
      totalSellingIDR = baseSellingIDR + highSeasonSurchargeTotalIDR;
      pricePerPersonIDR = Math.round(totalSellingIDR / safePax);
    }
  } else if (config.method === 'tiered') {
    const sorted = [...(config.tiers || [])].sort((a, b) => Number(a.minPax) - Number(b.minPax));
    if (sorted.length > 0) {
      matchedTier = sorted.find(t => safePax >= Number(t.minPax) && safePax <= Number(t.maxPax)) || null;
      if (!matchedTier) {
        matchedTier = safePax < Number(sorted[0].minPax) ? sorted[0] : sorted[sorted.length - 1];
      }
      const rawWNA = Number(matchedTier.pricePerPaxWNA) || 0;
      const rawWNI = Number(matchedTier.pricePerPaxWNI) || 0;
      const baseRate = nationality === 'WNA'
        ? (config.supportsWNA === false ? 0 : (rawWNA > 0 ? rawWNA : 0))
        : (rawWNI > 0 ? rawWNI : 0);

      if (baseRate <= 0) {
        baseSellingIDR = 0;
        totalSellingIDR = 0;
        pricePerPersonIDR = 0;
      } else {
        if (matchedTier.pricingMode === 'per_group') {
          baseSellingIDR = Math.round(baseRate * mult);
        } else {
          baseSellingIDR = Math.round(baseRate * mult) * safePax;
        }
        if (matchedHighSeason) {
          const perPax = Math.max(
            0,
            Number(nationality === 'WNA' ? matchedHighSeason.surchargePerPaxWNA : matchedHighSeason.surchargePerPaxWNI) || 0
          );
          highSeasonApplied = true;
          highSeasonLabel = matchedHighSeason.label || 'High Season';
          highSeasonSurchargePerPaxIDR = perPax;
          highSeasonSurchargeTotalIDR = Math.round(perPax * safePax);
        }
        totalSellingIDR = baseSellingIDR + highSeasonSurchargeTotalIDR;
        pricePerPersonIDR = Math.round(totalSellingIDR / safePax);
      }
    }
  } else {
    // manual — strictly separate WNI and WNA rates (never fall back WNA -> WNI)
    const rawWNA = Number(config.manualPriceWNA) || 0;
    const rawWNI = Number(config.manualPriceWNI) || 0;
    const baseRate = nationality === 'WNA'
      ? (config.supportsWNA === false ? 0 : (rawWNA > 0 ? rawWNA : 0))
      : (rawWNI > 0 ? rawWNI : 0);

    if (baseRate <= 0) {
      baseSellingIDR = 0;
      totalSellingIDR = 0;
      pricePerPersonIDR = 0;
    } else {
      if (config.manualPriceType === 'per_group') {
        baseSellingIDR = Math.round(baseRate * mult);
      } else {
        baseSellingIDR = Math.round(baseRate * mult) * safePax;
      }
      if (matchedHighSeason) {
        const perPax = Math.max(
          0,
          Number(nationality === 'WNA' ? matchedHighSeason.surchargePerPaxWNA : matchedHighSeason.surchargePerPaxWNI) || 0
        );
        highSeasonApplied = true;
        highSeasonLabel = matchedHighSeason.label || 'High Season';
        highSeasonSurchargePerPaxIDR = perPax;
        highSeasonSurchargeTotalIDR = Math.round(perPax * safePax);
      }
      totalSellingIDR = baseSellingIDR + highSeasonSurchargeTotalIDR;
      pricePerPersonIDR = Math.round(totalSellingIDR / safePax);
    }
  }

  const markupAmountIDR = baseSellingIDR > 0 ? Math.max(0, baseSellingIDR - totalModalIDR) : 0;
  const profitIDR = totalSellingIDR > 0 ? totalSellingIDR - totalModalIDR : 0;
  const markupPercentageActual = totalModalIDR > 0 && totalSellingIDR > 0
    ? Number(((profitIDR / totalModalIDR) * 100).toFixed(2))
    : (totalSellingIDR > 0 ? 100 : 0);
  const grossMarginPercentageActual = totalSellingIDR > 0
    ? Number(((profitIDR / totalSellingIDR) * 100).toFixed(2))
    : 0;
  const profitPercentageActual =
    effectiveBasis === 'gross_margin_on_selling_price'
      ? grossMarginPercentageActual
      : Number(markupPercentageActual.toFixed(1));
  const roundingAdjustmentIDR =
    config.method === 'automatic' && rawSellingUnrounded > 0
      ? baseSellingIDR - Math.round(rawSellingUnrounded)
      : 0;

  return {
    pax: safePax,
    nationality,
    method: config.method,
    totalModalIDR,
    markupAmountIDR,
    baseSellingIDR,
    profitIDR,
    profitPercentageActual,
    markupPercentageActual,
    grossMarginPercentageActual,
    marginCalculationBasis: effectiveBasis,
    roundingAdjustmentIDR,
    highSeasonApplied,
    highSeasonLabel,
    highSeasonSurchargePerPaxIDR,
    highSeasonSurchargeTotalIDR,
    selectedVehicleRuleId,
    selectedVehicleName,
    selectedVehicleCostIDR,
    isVehicleRangeConfirmed,
    requiresVehicleSelection,
    ...(availableVehicleOptions && availableVehicleOptions.length > 0 ? { availableVehicleOptions } : {}),
    vehicleConflict,
    totalSellingIDR,
    pricePerPersonIDR,
    vehicleUnitsSummary: vehicleParts.length > 0 ? vehicleParts.join(', ') : '-',
    totalVehicleUnits,
    matchedTier,
    componentBreakdown: breakdown
  };
}

/**
 * Authoritative mixed WNI + WNA pricing calculation for automatic cost-based configs.
 * Shared components (Jeep capacity, Shuttle, Toll) are evaluated ONCE using `totalPax = wniCount + wnaCount`,
 * and allocated proportionally by headcount. WNI/WNA-specific tickets & fees apply strictly to their category.
 */
function computeRawAutomaticSelling(
  modal: number,
  paxForFixedPerPerson: number,
  config: ServicePricingConfig,
  mult: number
): number {
  const mv = Math.max(0, Number(config.marginValue) || 0);
  const basis: MarginCalculationBasis =
    config.marginCalculationBasis === 'gross_margin_on_selling_price'
      ? 'gross_margin_on_selling_price'
      : 'markup_on_cost';
  let raw = modal;
  if (config.marginType === 'fixed_per_booking') {
    raw = modal + mv;
  } else if (config.marginType === 'fixed_per_person') {
    raw = modal + (mv * paxForFixedPerPerson);
  } else if (basis === 'gross_margin_on_selling_price') {
    const rate = Math.min(0.9999, mv / 100);
    raw = modal / (1 - rate);
  } else {
    raw = modal + (modal * (mv / 100));
  }
  return raw * mult;
}

export interface MixedGroupServicePricingResult {
  wniCount: number;
  wnaCount: number;
  totalPax: number;
  sharedModalIDR: number;
  wniSpecificModalIDR: number;
  wnaSpecificModalIDR: number;
  wniAllocatedModalIDR: number;
  wnaAllocatedModalIDR: number;
  totalModalIDR: number;
  rawTotalSellingIDR: number;
  baseSellingIDR?: number;
  markupAmountIDR?: number;
  roundingAdjustmentIDR: number;
  highSeasonApplied?: boolean;
  highSeasonLabel?: string | null;
  highSeasonSurchargeWniIDR?: number;
  highSeasonSurchargeWnaIDR?: number;
  highSeasonSurchargeTotalIDR?: number;
  selectedVehicleRuleId?: string | null;
  selectedVehicleName?: string | null;
  isVehicleRangeConfirmed?: boolean;
  requiresVehicleSelection?: boolean;
  availableVehicleOptions?: VehicleOptionQuote[];
  vehicleConflict?: string | null;
  wniSubtotalIDR: number;
  wnaSubtotalIDR: number;
  wniUnitPriceIDR: number;
  wnaUnitPriceIDR: number;
  totalSellingIDR: number;
  profitIDR: number;
  grossMarginPercentageActual: number;
  markupPercentageActual: number;
  marginCalculationBasis: MarginCalculationBasis;
  vehicleUnitsSummary: string;
  totalVehicleUnits: number;
  componentBreakdown: ComponentBreakdownItem[];
}

export function calculateMixedGroupServicePricing(
  config: ServicePricingConfig,
  wniCountInput: number,
  wnaCountInput: number,
  surchargeMultiplier: number = 1.0,
  departureDate?: string | null,
  selectedVehicleRuleIdInput?: string | null
): MixedGroupServicePricingResult {
  const wniCount = Math.max(0, Math.floor(Number(wniCountInput) || 0));
  const wnaCount = Math.max(0, Math.floor(Number(wnaCountInput) || 0));
  const totalPax = wniCount + wnaCount;
  const hasConfigHighSeason = Array.isArray(config.highSeasonRules) && config.highSeasonRules.length > 0;
  const mult = hasConfigHighSeason ? 1.0 : Math.max(1.0, Number(surchargeMultiplier) || 1.0);
  const basis: MarginCalculationBasis =
    config.marginCalculationBasis === 'gross_margin_on_selling_price'
      ? 'gross_margin_on_selling_price'
      : 'markup_on_cost';

  if (totalPax === 0) {
    return {
      wniCount: 0,
      wnaCount: 0,
      totalPax: 0,
      sharedModalIDR: 0,
      wniSpecificModalIDR: 0,
      wnaSpecificModalIDR: 0,
      wniAllocatedModalIDR: 0,
      wnaAllocatedModalIDR: 0,
      totalModalIDR: 0,
      rawTotalSellingIDR: 0,
      baseSellingIDR: 0,
      markupAmountIDR: 0,
      roundingAdjustmentIDR: 0,
      highSeasonApplied: false,
      highSeasonLabel: null,
      highSeasonSurchargeWniIDR: 0,
      highSeasonSurchargeWnaIDR: 0,
      highSeasonSurchargeTotalIDR: 0,
      selectedVehicleName: null,
      isVehicleRangeConfirmed: true,
      vehicleConflict: null,
      wniSubtotalIDR: 0,
      wnaSubtotalIDR: 0,
      wniUnitPriceIDR: 0,
      wnaUnitPriceIDR: 0,
      totalSellingIDR: 0,
      profitIDR: 0,
      grossMarginPercentageActual: 0,
      markupPercentageActual: 0,
      marginCalculationBasis: basis,
      vehicleUnitsSummary: '-',
      totalVehicleUnits: 0,
      componentBreakdown: []
    };
  }

  const allComponents = config.costComponents || [];
  const sharedComponents = allComponents.filter((c) => {
    const cat = String(c.participantCategory || 'all').trim().toUpperCase();
    return cat !== 'WNI' && cat !== 'WNA';
  });
  const wniComponents = allComponents.filter((c) => String(c.participantCategory || '').trim().toUpperCase() === 'WNI');
  const wnaComponents = allComponents.filter((c) => String(c.participantCategory || '').trim().toUpperCase() === 'WNA');

  const sharedRes = calculateCostBreakdown(sharedComponents, totalPax, 'WNI');
  const wniRes = wniCount > 0 ? calculateCostBreakdown(wniComponents, wniCount, 'WNI') : { totalModalIDR: 0, breakdown: [], totalVehicleUnits: 0, vehicleUnitsSummary: '-' };
  const wnaRes = wnaCount > 0 ? calculateCostBreakdown(wnaComponents, wnaCount, 'WNA') : { totalModalIDR: 0, breakdown: [], totalVehicleUnits: 0, vehicleUnitsSummary: '-' };

  let vehicleModalIDR = 0;
  let selectedVehicleRuleId: string | null = null;
  let selectedVehicleName: string | null = null;
  let isVehicleRangeConfirmed = true;
  let requiresVehicleSelection = false;
  let availableVehicleOptions: VehicleOptionQuote[] | undefined = undefined;
  let vehicleConflict: string | null = null;
  const extraBreakdown: ComponentBreakdownItem[] = [];
  let extraVehicleUnits = 0;
  const vehicleParts: string[] = [];

  if (Array.isArray(config.vehicleCapacityRules) && config.vehicleCapacityRules.length > 0) {
    // Use WNA vehicle rule when group includes WNA (higher capacity standards), else WNI
    const targetNat: 'WNI' | 'WNA' = wnaCount > 0 ? 'WNA' : 'WNI';
    const vRes = resolveVehicleCapacityRule(
      config.vehicleCapacityRules,
      totalPax,
      targetNat,
      selectedVehicleRuleIdInput
    );
    if (vRes.availableVehicles.length > 1) {
      availableVehicleOptions = vRes.availableVehicles.map((opt) => {
        const optCalc = calculateServicePricing(
          config,
          totalPax,
          targetNat,
          surchargeMultiplier,
          departureDate,
          opt.id,
          true
        );
        return {
          id: opt.id,
          name: opt.name,
          participantCategory: opt.participantCategory,
          minPax: Math.floor(Number(opt.minPax)),
          maxPax: Math.floor(Number(opt.maxPax)),
          costPerVehicleIDR: Math.max(0, Number(opt.costPerVehicleIDR) || 0),
          totalModalIDR: optCalc.totalModalIDR,
          totalSellingIDR: optCalc.totalSellingIDR,
          pricePerPersonIDR: optCalc.pricePerPersonIDR,
          profitIDR: optCalc.profitIDR,
          highSeasonApplied: optCalc.highSeasonApplied,
          highSeasonSurchargeTotalIDR: optCalc.highSeasonSurchargeTotalIDR
        };
      });
    }
    if (vRes.requiresVehicleSelection) {
      requiresVehicleSelection = true;
      isVehicleRangeConfirmed = true;
      vehicleConflict = null;
    } else if (vRes.conflict || !vRes.rule) {
      vehicleConflict = vRes.conflict || `Rentang kendaraan untuk ${totalPax} peserta belum valid.`;
      isVehicleRangeConfirmed = false;
    } else {
      vehicleModalIDR = Math.max(0, Number(vRes.rule.costPerVehicleIDR) || 0);
      selectedVehicleRuleId = vRes.rule.id;
      selectedVehicleName = vRes.rule.name;
      isVehicleRangeConfirmed = vRes.rule.confirmed === true;
      extraVehicleUnits = 1;
      vehicleParts.push(`1 ${vRes.rule.name}`);
      extraBreakdown.push({
        id: vRes.rule.id,
        name: `${vRes.rule.name} (${vRes.rule.minPax}–${vRes.rule.maxPax} pax)`,
        unitType: 'per_vehicle',
        unitAmount: vehicleModalIDR,
        unitsUsed: 1,
        capacity: vRes.rule.maxPax,
        quantity: 1,
        subtotal: vehicleModalIDR,
        participantCategory: vRes.rule.participantCategory
      });
    }
  }

  if (sharedRes.vehicleUnitsSummary && sharedRes.vehicleUnitsSummary !== '-') {
    vehicleParts.push(sharedRes.vehicleUnitsSummary);
  }
  if (wniRes.vehicleUnitsSummary && wniRes.vehicleUnitsSummary !== '-') {
    vehicleParts.push(wniRes.vehicleUnitsSummary);
  }
  if (wnaRes.vehicleUnitsSummary && wnaRes.vehicleUnitsSummary !== '-') {
    vehicleParts.push(wnaRes.vehicleUnitsSummary);
  }

  const sharedModalIDR = sharedRes.totalModalIDR + vehicleModalIDR;
  const wniSpecificModalIDR = wniRes.totalModalIDR;
  const wnaSpecificModalIDR = wnaRes.totalModalIDR;
  const totalModalIDR = sharedModalIDR + wniSpecificModalIDR + wnaSpecificModalIDR;

  if (vehicleConflict || requiresVehicleSelection) {
    return {
      wniCount,
      wnaCount,
      totalPax,
      sharedModalIDR: requiresVehicleSelection ? 0 : sharedModalIDR,
      wniSpecificModalIDR: requiresVehicleSelection ? 0 : wniSpecificModalIDR,
      wnaSpecificModalIDR: requiresVehicleSelection ? 0 : wnaSpecificModalIDR,
      wniAllocatedModalIDR: 0,
      wnaAllocatedModalIDR: 0,
      totalModalIDR: requiresVehicleSelection ? 0 : totalModalIDR,
      rawTotalSellingIDR: 0,
      baseSellingIDR: 0,
      markupAmountIDR: 0,
      roundingAdjustmentIDR: 0,
      highSeasonApplied: false,
      highSeasonLabel: null,
      highSeasonSurchargeWniIDR: 0,
      highSeasonSurchargeWnaIDR: 0,
      highSeasonSurchargeTotalIDR: 0,
      selectedVehicleRuleId: null,
      selectedVehicleName: null,
      isVehicleRangeConfirmed,
      requiresVehicleSelection,
      ...(availableVehicleOptions && availableVehicleOptions.length > 0 ? { availableVehicleOptions } : {}),
      vehicleConflict,
      wniSubtotalIDR: 0,
      wnaSubtotalIDR: 0,
      wniUnitPriceIDR: 0,
      wnaUnitPriceIDR: 0,
      totalSellingIDR: 0,
      profitIDR: 0,
      grossMarginPercentageActual: 0,
      markupPercentageActual: 0,
      marginCalculationBasis: basis,
      vehicleUnitsSummary: vehicleParts.length > 0 ? vehicleParts.join(', ') : '-',
      totalVehicleUnits: sharedRes.totalVehicleUnits + wniRes.totalVehicleUnits + wnaRes.totalVehicleUnits + extraVehicleUnits,
      componentBreakdown: [...extraBreakdown, ...sharedRes.breakdown, ...wniRes.breakdown, ...wnaRes.breakdown]
    };
  }

  const wniAllocatedModalIDR = (sharedModalIDR * (wniCount / totalPax)) + wniSpecificModalIDR;
  const wnaAllocatedModalIDR = (sharedModalIDR * (wnaCount / totalPax)) + wnaSpecificModalIDR;

  const rawTotalSellingIDR = computeRawAutomaticSelling(totalModalIDR, totalPax, config, mult);
  const baseSellingIDR = applyRounding(rawTotalSellingIDR, config.roundingStep);
  const roundingAdjustmentIDR = baseSellingIDR - Math.round(rawTotalSellingIDR);

  const matchedHighSeason = resolveActiveHighSeasonRule(config.highSeasonRules, departureDate);
  const highSeasonSurchargeWniIDR = matchedHighSeason
    ? Math.round(Math.max(0, Number(matchedHighSeason.surchargePerPaxWNI) || 0) * wniCount)
    : 0;
  const highSeasonSurchargeWnaIDR = matchedHighSeason
    ? Math.round(Math.max(0, Number(matchedHighSeason.surchargePerPaxWNA) || 0) * wnaCount)
    : 0;
  const highSeasonSurchargeTotalIDR = highSeasonSurchargeWniIDR + highSeasonSurchargeWnaIDR;
  const totalSellingIDR = baseSellingIDR + highSeasonSurchargeTotalIDR;

  let wniSubtotalIDR = 0;
  let wnaSubtotalIDR = 0;
  if (wniCount > 0 && wnaCount === 0) {
    wniSubtotalIDR = totalSellingIDR;
  } else if (wnaCount > 0 && wniCount === 0) {
    wnaSubtotalIDR = totalSellingIDR;
  } else {
    const rawWniPart = computeRawAutomaticSelling(wniAllocatedModalIDR, wniCount, config, mult);
    const rawWnaPart = computeRawAutomaticSelling(wnaAllocatedModalIDR, wnaCount, config, mult);
    const denom = rawWniPart + rawWnaPart;
    const baseWni = denom > 0 ? Math.round((baseSellingIDR * rawWniPart) / denom) : Math.round(baseSellingIDR / 2);
    const baseWna = baseSellingIDR - baseWni;
    wniSubtotalIDR = baseWni + highSeasonSurchargeWniIDR;
    wnaSubtotalIDR = baseWna + highSeasonSurchargeWnaIDR;
  }

  const wniUnitPriceIDR = wniCount > 0 ? Math.round(wniSubtotalIDR / wniCount) : 0;
  const wnaUnitPriceIDR = wnaCount > 0 ? Math.round(wnaSubtotalIDR / wnaCount) : 0;

  const markupAmountIDR = Math.max(0, baseSellingIDR - totalModalIDR);
  const profitIDR = totalSellingIDR - totalModalIDR;
  const grossMarginPercentageActual = totalSellingIDR > 0
    ? Number(((profitIDR / totalSellingIDR) * 100).toFixed(2))
    : 0;
  const markupPercentageActual = totalModalIDR > 0
    ? Number(((profitIDR / totalModalIDR) * 100).toFixed(2))
    : 0;

  return {
    wniCount,
    wnaCount,
    totalPax,
    sharedModalIDR,
    wniSpecificModalIDR,
    wnaSpecificModalIDR,
    wniAllocatedModalIDR: Math.round(wniAllocatedModalIDR),
    wnaAllocatedModalIDR: Math.round(wnaAllocatedModalIDR),
    totalModalIDR,
    rawTotalSellingIDR,
    baseSellingIDR,
    markupAmountIDR,
    roundingAdjustmentIDR,
    highSeasonApplied: Boolean(matchedHighSeason),
    highSeasonLabel: matchedHighSeason ? matchedHighSeason.label || 'High Season' : null,
    highSeasonSurchargeWniIDR,
    highSeasonSurchargeWnaIDR,
    highSeasonSurchargeTotalIDR,
    selectedVehicleRuleId,
    selectedVehicleName,
    isVehicleRangeConfirmed,
    requiresVehicleSelection: false,
    ...(availableVehicleOptions && availableVehicleOptions.length > 0 ? { availableVehicleOptions } : {}),
    vehicleConflict: null,
    wniSubtotalIDR,
    wnaSubtotalIDR,
    wniUnitPriceIDR,
    wnaUnitPriceIDR,
    totalSellingIDR,
    profitIDR,
    grossMarginPercentageActual,
    markupPercentageActual,
    marginCalculationBasis: basis,
    vehicleUnitsSummary: vehicleParts.length > 0 ? vehicleParts.join(', ') : '-',
    totalVehicleUnits: sharedRes.totalVehicleUnits + wniRes.totalVehicleUnits + wnaRes.totalVehicleUnits + extraVehicleUnits,
    componentBreakdown: [...extraBreakdown, ...sharedRes.breakdown, ...wniRes.breakdown, ...wnaRes.breakdown]
  };
}

/**
 * Generates full simulation rows for Admin Preview (1..100 pax).
 */
export function generatePricingSimulation(
  config: ServicePricingConfig,
  nationality: 'WNI' | 'WNA' = 'WNI',
  paxPoints: number[] = SIMULATION_PAX_POINTS,
  surchargeMultiplier: number = 1.0,
  departureDate?: string | null,
  selectedVehiclesByPax?: Record<number, string> | null
): PricingCalculationResult[] {
  return paxPoints.map((p) =>
    calculateServicePricing(
      config,
      p,
      nationality,
      surchargeMultiplier,
      departureDate,
      selectedVehiclesByPax?.[p] || null
    )
  );
}

/**
 * Builds a minimal sanitized public pricing payload for customer browsers.
 * Strips internal cost components, profit margins, rounding steps, pricing method,
 * tier tables, and 1..maxPax simulation tables completely.
 * Exact transaction totals for selected date & participant counts are computed
 * server-side via POST /api/pricing/calculate.
 */
export function buildPublicServicePricing(config?: ServicePricingConfig | null): PublicServicePricing | undefined {
  if (!config || !config.method || config.isPricingDraft === true) return undefined;
  const maxPax = Math.min(200, Math.max(10, Number(config.maxPax) || 100));

  if (config.method === 'manual') {
    const manualWNI = Math.max(0, Number(config.manualPriceWNI) || 0);
    const manualWNA = config.supportsWNA === false ? 0 : Math.max(0, Number(config.manualPriceWNA) || 0);
    const calcWNI1 = calculateServicePricing(config, 1, 'WNI', 1.0);
    const calcWNA1 = config.supportsWNA === false
      ? { pricePerPersonIDR: 0 }
      : calculateServicePricing(config, 1, 'WNA', 1.0);
    return {
      supportsWNA: config.supportsWNA !== false && manualWNA > 0,
      maxPax,
      referencePriceWNI: manualWNI > 0 ? calcWNI1.pricePerPersonIDR : 0,
      referencePriceWNA: manualWNA > 0 ? calcWNA1.pricePerPersonIDR : 0,
      hasWNIPrice: manualWNI > 0,
      hasWNAPrice: manualWNA > 0,
      isPublished: true
    };
  }

  if (config.method === 'tiered') {
    const sortedTiers = [...(config.tiers || [])].sort((a, b) => Number(a.minPax) - Number(b.minPax));
    const minWNI = sortedTiers.reduce((m, t) => {
      const p = Number(t.pricePerPaxWNI) || 0;
      return p > 0 ? Math.min(m, p) : m;
    }, Infinity);
    const minWNA = config.supportsWNA === false
      ? Infinity
      : sortedTiers.reduce((m, t) => {
          const p = Number(t.pricePerPaxWNA) || 0;
          return p > 0 ? Math.min(m, p) : m;
        }, Infinity);
    const hasWNIPrice = isFinite(minWNI);
    const hasWNAPrice = isFinite(minWNA);
    return {
      supportsWNA: config.supportsWNA !== false && hasWNAPrice,
      maxPax,
      referencePriceWNI: hasWNIPrice ? minWNI : 0,
      referencePriceWNA: hasWNAPrice ? minWNA : 0,
      hasWNIPrice,
      hasWNAPrice,
      isPublished: true
    };
  }

  // Automatic pricing: compute lowest valid selling price per person across 1..maxPax.
  // Expose ONLY availability flags, public High Season date windows, and the lowest valid "Starting From" selling price.
  // Never transmit paxPriceTable, tiers, cost components, margins, or rounding steps.
  const highSeasonPeriods = Array.isArray(config.highSeasonRules)
    ? config.highSeasonRules
        .filter((r) => r && r.active !== false && r.startDate && r.endDate)
        .map((r) => ({ label: r.label || 'High Season', startDate: r.startDate, endDate: r.endDate }))
    : undefined;

  let minWNI = Infinity;
  let minWNA = Infinity;
  for (let p = 1; p <= maxPax; p++) {
    const wni = calculateServicePricing(config, p, 'WNI', 1.0);
    if (wni.totalSellingIDR > 0 && wni.pricePerPersonIDR > 0 && !wni.vehicleConflict) {
      minWNI = Math.min(minWNI, wni.pricePerPersonIDR);
    } else if (wni.requiresVehicleSelection && Array.isArray(wni.availableVehicleOptions)) {
      for (const opt of wni.availableVehicleOptions) {
        if (opt.pricePerPersonIDR > 0) minWNI = Math.min(minWNI, opt.pricePerPersonIDR);
      }
    }
    if (config.supportsWNA !== false) {
      const wna = calculateServicePricing(config, p, 'WNA', 1.0);
      if (wna.totalSellingIDR > 0 && wna.pricePerPersonIDR > 0 && !wna.vehicleConflict) {
        minWNA = Math.min(minWNA, wna.pricePerPersonIDR);
      } else if (wna.requiresVehicleSelection && Array.isArray(wna.availableVehicleOptions)) {
        for (const opt of wna.availableVehicleOptions) {
          if (opt.pricePerPersonIDR > 0) minWNA = Math.min(minWNA, opt.pricePerPersonIDR);
        }
      }
    }
  }
  const hasWNIPrice = isFinite(minWNI);
  const hasWNAPrice = config.supportsWNA !== false && isFinite(minWNA);

  return {
    supportsWNA: hasWNAPrice,
    maxPax,
    referencePriceWNI: hasWNIPrice ? minWNI : 0,
    referencePriceWNA: hasWNAPrice ? minWNA : 0,
    hasWNIPrice,
    hasWNAPrice,
    isPublished: true,
    ...(highSeasonPeriods && highSeasonPeriods.length > 0 ? { highSeasonPeriods } : {})
  };
}

/**
 * Computes mixed WNI + WNA public selling totals directly from sanitized `PublicServicePricing`
 * (zero modal or margin fields). Matches `calculateMixedGroupServicePricing` to the exact Rupiah.
 */
export function calculateMixedFromPublicPricing(
  publicPricing: PublicServicePricing,
  wniCountInput: number,
  wnaCountInput: number,
  surchargeMultiplier: number = 1.0
): {
  wniSubtotalIDR: number;
  wnaSubtotalIDR: number;
  wniUnitPriceIDR: number;
  wnaUnitPriceIDR: number;
  totalPriceIDR: number;
  roundingAdjustmentIDR: number;
} | null {
  if (publicPricing.method !== 'automatic' || !publicPricing.paxPriceTable) return null;
  const wniCount = Math.max(0, Math.floor(Number(wniCountInput) || 0));
  const wnaCount = Math.max(0, Math.floor(Number(wnaCountInput) || 0));
  const totalPax = wniCount + wnaCount;
  if (totalPax === 0) {
    return { wniSubtotalIDR: 0, wnaSubtotalIDR: 0, wniUnitPriceIDR: 0, wnaUnitPriceIDR: 0, totalPriceIDR: 0, roundingAdjustmentIDR: 0 };
  }
  const maxKey = publicPricing.maxPax || 100;
  const entry = publicPricing.paxPriceTable[Math.min(totalPax, maxKey)];
  if (!entry) return null;
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);
  const scale = totalPax > maxKey ? totalPax / maxKey : 1;

  const wniRawFull = (entry.wniRawTotal && entry.wniRawTotal > 0 ? entry.wniRawTotal : entry.wniTotal) * scale * mult;
  const wnaRawFull = publicPricing.supportsWNA === false
    ? 0
    : (entry.wnaRawTotal && entry.wnaRawTotal > 0 ? entry.wnaRawTotal : entry.wnaTotal) * scale * mult;

  if ((wniCount > 0 && wniRawFull <= 0) || (wnaCount > 0 && wnaRawFull <= 0)) {
    return null;
  }

  const wniShareRaw = (wniCount / totalPax) * wniRawFull;
  const wnaShareRaw = (wnaCount / totalPax) * wnaRawFull;
  const rawTotal = wniShareRaw + wnaShareRaw;

  const step = Number(publicPricing.roundingStep) || 0;
  const totalPriceIDR = step > 1 ? Math.ceil(rawTotal / step) * step : Math.round(rawTotal);
  const roundingAdjustmentIDR = totalPriceIDR - Math.round(rawTotal);

  let wniSubtotalIDR = 0;
  let wnaSubtotalIDR = 0;
  if (wniCount > 0 && wnaCount === 0) {
    wniSubtotalIDR = totalPriceIDR;
  } else if (wnaCount > 0 && wniCount === 0) {
    wnaSubtotalIDR = totalPriceIDR;
  } else {
    wniSubtotalIDR = rawTotal > 0 ? Math.round((totalPriceIDR * wniShareRaw) / rawTotal) : Math.round(totalPriceIDR / 2);
    wnaSubtotalIDR = totalPriceIDR - wniSubtotalIDR;
  }

  return {
    wniSubtotalIDR,
    wnaSubtotalIDR,
    wniUnitPriceIDR: wniCount > 0 ? Math.round(wniSubtotalIDR / wniCount) : 0,
    wnaUnitPriceIDR: wnaCount > 0 ? Math.round(wnaSubtotalIDR / wnaCount) : 0,
    totalPriceIDR,
    roundingAdjustmentIDR
  };
}

/**
 * Calculates public selling price on the customer frontend using sanitized `PublicServicePricing`.
 */
export function calculateFromPublicPricing(
  publicPricing: PublicServicePricing,
  pax: number = 1,
  nationalityInput: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' | string = 'WNI',
  surchargeMultiplier: number = 1.0
): { unitPriceIDR: number; totalPriceIDR: number; matchedTier?: TieredPriceRule | null } {
  const safePax = Math.max(1, Math.floor(Number(pax) || 1));
  const nat = normalizeNationality(nationalityInput);
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);

  if (publicPricing.method === 'automatic' && publicPricing.paxPriceTable) {
    if (nat === 'WNA' && publicPricing.supportsWNA === false) {
      return { unitPriceIDR: 0, totalPriceIDR: 0 };
    }
    const maxKey = publicPricing.maxPax || 100;
    const entry = publicPricing.paxPriceTable[Math.min(safePax, maxKey)];
    if (entry) {
      const baseTotal = nat === 'WNA' ? Number(entry.wnaTotal || 0) : Number(entry.wniTotal || 0);
      if (baseTotal <= 0) {
        return { unitPriceIDR: 0, totalPriceIDR: 0 };
      }
      // If pax > maxKey, extrapolate linearly from maxKey per-pax rate
      const scaledBaseTotal = safePax > maxKey
        ? Math.round((baseTotal / maxKey) * safePax)
        : baseTotal;
      const totalPriceIDR = Math.round(scaledBaseTotal * mult);
      const unitPriceIDR = Math.round(totalPriceIDR / safePax);
      return { unitPriceIDR, totalPriceIDR };
    }
    return { unitPriceIDR: 0, totalPriceIDR: 0 };
  }

  if (publicPricing.method === 'tiered' && Array.isArray(publicPricing.tiers) && publicPricing.tiers.length > 0) {
    const sorted = [...publicPricing.tiers].sort((a, b) => Number(a.minPax) - Number(b.minPax));
    let matched = sorted.find(t => safePax >= Number(t.minPax) && safePax <= Number(t.maxPax)) || null;
    if (!matched) {
      matched = safePax < Number(sorted[0].minPax) ? sorted[0] : sorted[sorted.length - 1];
    }
    const baseRate = nat === 'WNA'
      ? (publicPricing.supportsWNA === false ? 0 : (Number(matched.pricePerPaxWNA) || 0))
      : (Number(matched.pricePerPaxWNI) || 0);

    if (baseRate <= 0) {
      return { unitPriceIDR: 0, totalPriceIDR: 0, matchedTier: matched };
    }

    if (matched.pricingMode === 'per_group') {
      const totalPriceIDR = Math.round(baseRate * mult);
      const unitPriceIDR = Math.round(totalPriceIDR / safePax);
      return { unitPriceIDR, totalPriceIDR, matchedTier: matched };
    } else {
      const unitPriceIDR = Math.round(baseRate * mult);
      const totalPriceIDR = unitPriceIDR * safePax;
      return { unitPriceIDR, totalPriceIDR, matchedTier: matched };
    }
  }

  if (!publicPricing.method && !publicPricing.paxPriceTable && !publicPricing.tiers) {
    // Stripped public projection: return only the 1-pax reference price for catalog display.
    // Exact multi-pax/date prices must come from POST /api/pricing/calculate.
    if (nat === 'WNA' && publicPricing.supportsWNA === false) {
      return { unitPriceIDR: 0, totalPriceIDR: 0 };
    }
    const refRate = nat === 'WNA'
      ? Number(publicPricing.referencePriceWNA || 0)
      : Number(publicPricing.referencePriceWNI || 0);
    if (refRate <= 0) return { unitPriceIDR: 0, totalPriceIDR: 0 };
    if (safePax === 1 && mult === 1.0) {
      return { unitPriceIDR: refRate, totalPriceIDR: refRate };
    }
    return { unitPriceIDR: 0, totalPriceIDR: 0 };
  }

  // Manual — strictly separate WNI and WNA (never fall back WNA -> WNI)
  const baseRate = nat === 'WNA'
    ? (publicPricing.supportsWNA === false ? 0 : (Number(publicPricing.manualPriceWNA) || 0))
    : (Number(publicPricing.manualPriceWNI) || 0);

  if (baseRate <= 0) {
    return { unitPriceIDR: 0, totalPriceIDR: 0 };
  }

  if (publicPricing.manualPriceType === 'per_group') {
    const totalPriceIDR = Math.round(baseRate * mult);
    const unitPriceIDR = Math.round(totalPriceIDR / safePax);
    return { unitPriceIDR, totalPriceIDR };
  }
  const unitPriceIDR = Math.round(baseRate * mult);
  return { unitPriceIDR, totalPriceIDR: unitPriceIDR * safePax };
}
