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

export interface ServicePricingConfig {
  method: PricingMethod;
  // Manual Pricing
  manualPriceWNI: number;
  manualPriceWNA: number;
  manualPriceType?: 'per_person' | 'per_group';
  // Automatic Pricing
  costComponents: CostComponent[];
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
  profitIDR: number;
  profitPercentageActual: number;
  markupPercentageActual?: number;
  grossMarginPercentageActual?: number;
  marginCalculationBasis?: MarginCalculationBasis;
  roundingAdjustmentIDR?: number;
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

/**
 * Validates a ServicePricingConfig before saving to DB.
 */
export function validatePricingConfig(config: ServicePricingConfig): PricingValidationResult {
  const errors: string[] = [];
  if (!config || !['manual', 'automatic', 'tiered'].includes(config.method)) {
    return { valid: false, errors: ['Metode harga tidak valid. Pilih Manual, Otomatis, atau Bertingkat.'] };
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
    if (!Array.isArray(config.costComponents) || config.costComponents.length === 0) {
      errors.push('Minimal harus ada 1 komponen biaya untuk menggunakan Harga Otomatis.');
    } else {
      config.costComponents.forEach((comp, idx) => {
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

  return { valid: errors.length === 0, errors };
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
 * Core Pricing Engine Calculation for any pax (1..100+) and nationality.
 */
export function calculateServicePricing(
  config: ServicePricingConfig,
  pax: number = 1,
  nationalityInput: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' | string = 'WNI',
  surchargeMultiplier: number = 1.0
): PricingCalculationResult {
  const safePax = Math.max(1, Math.floor(Number(pax) || 1));
  const nationality = normalizeNationality(nationalityInput);
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);

  const costRes = calculateCostBreakdown(config.costComponents || [], safePax, nationality);
  let totalSellingIDR = 0;
  let pricePerPersonIDR = 0;
  let matchedTier: TieredPriceRule | null = null;

  let rawSellingUnrounded = 0;
  const effectiveBasis: MarginCalculationBasis =
    config.marginCalculationBasis === 'gross_margin_on_selling_price'
      ? 'gross_margin_on_selling_price'
      : 'markup_on_cost';

  if (config.method === 'automatic') {
    const modal = costRes.totalModalIDR;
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
      // Legacy default: markup on cost
      rawSelling = modal + (modal * (mv / 100));
    }
    rawSelling = rawSelling * mult;
    rawSellingUnrounded = rawSelling;
    const hasWnaSpecific = (config.costComponents || []).some(c => {
      const cat = String(c.participantCategory || 'all').trim().toUpperCase();
      return cat === 'WNA' && Number(c.amount) > 0;
    });
    if (nationality === 'WNA' && config.supportsWNA === false) {
      totalSellingIDR = 0;
      pricePerPersonIDR = 0;
      rawSellingUnrounded = 0;
    } else if (costRes.totalModalIDR <= 0 && !hasWnaSpecific && (config.costComponents || []).length === 0) {
      totalSellingIDR = 0;
      pricePerPersonIDR = 0;
      rawSellingUnrounded = 0;
    } else {
      totalSellingIDR = applyRounding(rawSelling, config.roundingStep);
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
        totalSellingIDR = 0;
        pricePerPersonIDR = 0;
      } else if (matchedTier.pricingMode === 'per_group') {
        totalSellingIDR = Math.round(baseRate * mult);
        pricePerPersonIDR = Math.round(totalSellingIDR / safePax);
      } else {
        pricePerPersonIDR = Math.round(baseRate * mult);
        totalSellingIDR = pricePerPersonIDR * safePax;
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
      totalSellingIDR = 0;
      pricePerPersonIDR = 0;
    } else if (config.manualPriceType === 'per_group') {
      totalSellingIDR = Math.round(baseRate * mult);
      pricePerPersonIDR = Math.round(totalSellingIDR / safePax);
    } else {
      pricePerPersonIDR = Math.round(baseRate * mult);
      totalSellingIDR = pricePerPersonIDR * safePax;
    }
  }

  const profitIDR = totalSellingIDR - costRes.totalModalIDR;
  const markupPercentageActual = costRes.totalModalIDR > 0
    ? Number(((profitIDR / costRes.totalModalIDR) * 100).toFixed(2))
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
      ? totalSellingIDR - Math.round(rawSellingUnrounded)
      : 0;

  return {
    pax: safePax,
    nationality,
    method: config.method,
    totalModalIDR: costRes.totalModalIDR,
    profitIDR,
    profitPercentageActual,
    markupPercentageActual,
    grossMarginPercentageActual,
    marginCalculationBasis: effectiveBasis,
    roundingAdjustmentIDR,
    totalSellingIDR,
    pricePerPersonIDR,
    vehicleUnitsSummary: costRes.vehicleUnitsSummary,
    totalVehicleUnits: costRes.totalVehicleUnits,
    matchedTier,
    componentBreakdown: costRes.breakdown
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
  roundingAdjustmentIDR: number;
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
  surchargeMultiplier: number = 1.0
): MixedGroupServicePricingResult {
  const wniCount = Math.max(0, Math.floor(Number(wniCountInput) || 0));
  const wnaCount = Math.max(0, Math.floor(Number(wnaCountInput) || 0));
  const totalPax = wniCount + wnaCount;
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);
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
      roundingAdjustmentIDR: 0,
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

  const sharedModalIDR = sharedRes.totalModalIDR;
  const wniSpecificModalIDR = wniRes.totalModalIDR;
  const wnaSpecificModalIDR = wnaRes.totalModalIDR;
  const totalModalIDR = sharedModalIDR + wniSpecificModalIDR + wnaSpecificModalIDR;

  const wniAllocatedModalIDR = (sharedModalIDR * (wniCount / totalPax)) + wniSpecificModalIDR;
  const wnaAllocatedModalIDR = (sharedModalIDR * (wnaCount / totalPax)) + wnaSpecificModalIDR;

  const rawTotalSellingIDR = computeRawAutomaticSelling(totalModalIDR, totalPax, config, mult);
  const totalSellingIDR = applyRounding(rawTotalSellingIDR, config.roundingStep);
  const roundingAdjustmentIDR = totalSellingIDR - Math.round(rawTotalSellingIDR);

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
    wniSubtotalIDR = denom > 0 ? Math.round((totalSellingIDR * rawWniPart) / denom) : Math.round(totalSellingIDR / 2);
    wnaSubtotalIDR = totalSellingIDR - wniSubtotalIDR;
  }

  const wniUnitPriceIDR = wniCount > 0 ? Math.round(wniSubtotalIDR / wniCount) : 0;
  const wnaUnitPriceIDR = wnaCount > 0 ? Math.round(wnaSubtotalIDR / wnaCount) : 0;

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
    roundingAdjustmentIDR,
    wniSubtotalIDR,
    wnaSubtotalIDR,
    wniUnitPriceIDR,
    wnaUnitPriceIDR,
    totalSellingIDR,
    profitIDR,
    grossMarginPercentageActual,
    markupPercentageActual,
    marginCalculationBasis: basis,
    vehicleUnitsSummary: sharedRes.vehicleUnitsSummary,
    totalVehicleUnits: sharedRes.totalVehicleUnits,
    componentBreakdown: [...sharedRes.breakdown, ...wniRes.breakdown, ...wnaRes.breakdown]
  };
}

/**
 * Generates full simulation rows for Admin Preview (1..100 pax).
 */
export function generatePricingSimulation(
  config: ServicePricingConfig,
  nationality: 'WNI' | 'WNA' = 'WNI',
  paxPoints: number[] = SIMULATION_PAX_POINTS,
  surchargeMultiplier: number = 1.0
): PricingCalculationResult[] {
  return paxPoints.map(p => calculateServicePricing(config, p, nationality, surchargeMultiplier));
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
  // Expose ONLY availability flags and the lowest valid "Starting From" selling price.
  // Never transmit paxPriceTable, tiers, cost components, margins, or rounding steps.
  let minWNI = Infinity;
  let minWNA = Infinity;
  for (let p = 1; p <= maxPax; p++) {
    const wni = calculateServicePricing(config, p, 'WNI', 1.0);
    if (wni.totalSellingIDR > 0 && wni.pricePerPersonIDR > 0) {
      minWNI = Math.min(minWNI, wni.pricePerPersonIDR);
    }
    if (config.supportsWNA !== false) {
      const wna = calculateServicePricing(config, p, 'WNA', 1.0);
      if (wna.totalSellingIDR > 0 && wna.pricePerPersonIDR > 0) {
        minWNA = Math.min(minWNA, wna.pricePerPersonIDR);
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
    isPublished: true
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
