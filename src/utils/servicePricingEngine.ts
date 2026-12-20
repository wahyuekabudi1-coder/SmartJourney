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
  pricePerPaxWNA: number; // Selling price in IDR (0 => fallback to WNI)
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
 * NEVER includes internal cost components, supplier costs, or profit margins.
 */
export interface PublicServicePricing {
  method: PricingMethod;
  supportsWNA: boolean;
  maxPax: number;
  manualPriceWNI?: number;
  manualPriceWNA?: number;
  manualPriceType?: 'per_person' | 'per_group';
  tiers?: TieredPriceRule[];
  // Precomputed public selling prices per pax (1..maxPax) for automatic pricing
  // Key = pax count, Value = { wniTotal, wnaTotal, wniPerPax, wnaPerPax }
  paxPriceTable?: Record<number, {
    wniTotal: number;
    wnaTotal: number;
    wniPerPax: number;
    wnaPerPax: number;
  }>;
  referencePriceWNI: number;
  referencePriceWNA: number;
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
    if (config.marginType === 'percentage' && mv > 1000) {
      errors.push('Persentase keuntungan maksimal 1000%.');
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

  if (config.method === 'automatic') {
    const modal = costRes.totalModalIDR;
    const mv = Math.max(0, Number(config.marginValue) || 0);
    let rawSelling = modal;
    if (config.marginType === 'fixed_per_booking') {
      rawSelling = modal + mv;
    } else if (config.marginType === 'fixed_per_person') {
      rawSelling = modal + (mv * safePax);
    } else {
      // percentage
      rawSelling = modal + (modal * (mv / 100));
    }
    rawSelling = rawSelling * mult;
    totalSellingIDR = applyRounding(rawSelling, config.roundingStep);
    pricePerPersonIDR = Math.round(totalSellingIDR / safePax);
  } else if (config.method === 'tiered') {
    const sorted = [...(config.tiers || [])].sort((a, b) => Number(a.minPax) - Number(b.minPax));
    if (sorted.length > 0) {
      matchedTier = sorted.find(t => safePax >= Number(t.minPax) && safePax <= Number(t.maxPax)) || null;
      if (!matchedTier) {
        matchedTier = safePax < Number(sorted[0].minPax) ? sorted[0] : sorted[sorted.length - 1];
      }
      const baseRate = nationality === 'WNA' && Number(matchedTier.pricePerPaxWNA) > 0
        ? Number(matchedTier.pricePerPaxWNA)
        : Number(matchedTier.pricePerPaxWNI) || 0;

      if (matchedTier.pricingMode === 'per_group') {
        totalSellingIDR = Math.round(baseRate * mult);
        pricePerPersonIDR = Math.round(totalSellingIDR / safePax);
      } else {
        pricePerPersonIDR = Math.round(baseRate * mult);
        totalSellingIDR = pricePerPersonIDR * safePax;
      }
    }
  } else {
    // manual
    const baseRate = nationality === 'WNA' && Number(config.manualPriceWNA) > 0
      ? Number(config.manualPriceWNA)
      : Number(config.manualPriceWNI) || 0;

    if (config.manualPriceType === 'per_group') {
      totalSellingIDR = Math.round(baseRate * mult);
      pricePerPersonIDR = Math.round(totalSellingIDR / safePax);
    } else {
      pricePerPersonIDR = Math.round(baseRate * mult);
      totalSellingIDR = pricePerPersonIDR * safePax;
    }
  }

  const profitIDR = totalSellingIDR - costRes.totalModalIDR;
  const profitPercentageActual = costRes.totalModalIDR > 0
    ? Number(((profitIDR / costRes.totalModalIDR) * 100).toFixed(1))
    : (totalSellingIDR > 0 ? 100 : 0);

  return {
    pax: safePax,
    nationality,
    method: config.method,
    totalModalIDR: costRes.totalModalIDR,
    profitIDR,
    profitPercentageActual,
    totalSellingIDR,
    pricePerPersonIDR,
    vehicleUnitsSummary: costRes.vehicleUnitsSummary,
    totalVehicleUnits: costRes.totalVehicleUnits,
    matchedTier,
    componentBreakdown: costRes.breakdown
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
 * Builds a sanitized public pricing payload for customer browsers.
 * Strips internal cost components & profit margins completely!
 */
export function buildPublicServicePricing(config?: ServicePricingConfig | null): PublicServicePricing | undefined {
  if (!config || !config.method) return undefined;
  const maxPax = Math.min(200, Math.max(10, Number(config.maxPax) || 100));

  // Reference "starting from" price:
  // For automatic: calculate for 1 pax (or best per-pax rate? Actually standard display is for 1 pax or 2 pax — let's use 1 pax for consistency with TourDetailView default or lowest tier? Wait: if someone opens a tour with 2 pax, startingPrice displays "From Rp X / pax". Using 2 pax or 1 pax: let's compute 1 pax & also store full pax table 1..maxPax so any pax count is exact!)
  const calcWNI1 = calculateServicePricing(config, 1, 'WNI', 1.0);
  const calcWNA1 = calculateServicePricing(config, 1, 'WNA', 1.0);

  if (config.method === 'manual') {
    return {
      method: 'manual',
      supportsWNA: config.supportsWNA !== false,
      maxPax,
      manualPriceWNI: Number(config.manualPriceWNI) || 0,
      manualPriceWNA: Number(config.manualPriceWNA) || 0,
      manualPriceType: config.manualPriceType || 'per_person',
      referencePriceWNI: calcWNI1.pricePerPersonIDR,
      referencePriceWNA: calcWNA1.pricePerPersonIDR
    };
  }

  if (config.method === 'tiered') {
    const sortedTiers = [...(config.tiers || [])].sort((a, b) => Number(a.minPax) - Number(b.minPax));
    const minWNI = sortedTiers.reduce((m, t) => Math.min(m, Number(t.pricePerPaxWNI) || Infinity), Infinity);
    const minWNA = sortedTiers.reduce((m, t) => {
      const p = Number(t.pricePerPaxWNA) > 0 ? Number(t.pricePerPaxWNA) : Number(t.pricePerPaxWNI);
      return Math.min(m, p || Infinity);
    }, Infinity);
    return {
      method: 'tiered',
      supportsWNA: config.supportsWNA !== false,
      maxPax,
      tiers: sortedTiers,
      referencePriceWNI: isFinite(minWNI) ? minWNI : calcWNI1.pricePerPersonIDR,
      referencePriceWNA: isFinite(minWNA) ? minWNA : calcWNA1.pricePerPersonIDR
    };
  }

  // Automatic pricing: precompute exact public selling prices for 1..maxPax
  // Customers get 0ms reactive price updates without ever seeing modal or margin!
  const paxPriceTable: Record<number, { wniTotal: number; wnaTotal: number; wniPerPax: number; wnaPerPax: number }> = {};
  for (let p = 1; p <= maxPax; p++) {
    const wni = calculateServicePricing(config, p, 'WNI', 1.0);
    const wna = calculateServicePricing(config, p, 'WNA', 1.0);
    paxPriceTable[p] = {
      wniTotal: wni.totalSellingIDR,
      wnaTotal: wna.totalSellingIDR,
      wniPerPax: wni.pricePerPersonIDR,
      wnaPerPax: wna.pricePerPersonIDR
    };
  }

  // Starting price shown on catalog cards = best price or 2-pax / 1-pax reference
  // Using 1-pax or 2-pax: let's use lowest per-pax price up to 5 pax OR 1-pax?
  // Wait: if a customer opens a tour and chooses 1 pax, showing 1-pax price or lowest per-pax:
  // In Smart Journey, "Mulai Dari" (Starting From) is standardly the lowest reasonable per-pax price (or 1 pax if flat).
  // Wait: for backward-compatibility with legacy tests checking startingPriceIDR, let's check what Admin expects!
  // For automatic pricing, the 1-pax price is exact when pax=1, and when pax=2..100 it uses paxPriceTable[pax]!
  return {
    method: 'automatic',
    supportsWNA: config.supportsWNA !== false,
    maxPax,
    paxPriceTable,
    referencePriceWNI: paxPriceTable[1]?.wniPerPax || calcWNI1.pricePerPersonIDR,
    referencePriceWNA: paxPriceTable[1]?.wnaPerPax || calcWNA1.pricePerPersonIDR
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
    const maxKey = publicPricing.maxPax || 100;
    const entry = publicPricing.paxPriceTable[Math.min(safePax, maxKey)];
    if (entry) {
      const baseTotal = nat === 'WNA' && entry.wnaTotal > 0 ? entry.wnaTotal : entry.wniTotal;
      // If pax > maxKey, extrapolate linearly from maxKey per-pax rate
      const scaledBaseTotal = safePax > maxKey
        ? Math.round((baseTotal / maxKey) * safePax)
        : baseTotal;
      const totalPriceIDR = Math.round(scaledBaseTotal * mult);
      const unitPriceIDR = Math.round(totalPriceIDR / safePax);
      return { unitPriceIDR, totalPriceIDR };
    }
  }

  if (publicPricing.method === 'tiered' && Array.isArray(publicPricing.tiers) && publicPricing.tiers.length > 0) {
    const sorted = [...publicPricing.tiers].sort((a, b) => Number(a.minPax) - Number(b.minPax));
    let matched = sorted.find(t => safePax >= Number(t.minPax) && safePax <= Number(t.maxPax)) || null;
    if (!matched) {
      matched = safePax < Number(sorted[0].minPax) ? sorted[0] : sorted[sorted.length - 1];
    }
    const baseRate = nat === 'WNA' && Number(matched.pricePerPaxWNA) > 0
      ? Number(matched.pricePerPaxWNA)
      : Number(matched.pricePerPaxWNI) || 0;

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

  // Manual fallback
  const baseRate = nat === 'WNA' && Number(publicPricing.manualPriceWNA) > 0
    ? Number(publicPricing.manualPriceWNA)
    : Number(publicPricing.manualPriceWNI) || publicPricing.referencePriceWNI || 0;

  if (publicPricing.manualPriceType === 'per_group') {
    const totalPriceIDR = Math.round(baseRate * mult);
    const unitPriceIDR = Math.round(totalPriceIDR / safePax);
    return { unitPriceIDR, totalPriceIDR };
  }
  const unitPriceIDR = Math.round(baseRate * mult);
  return { unitPriceIDR, totalPriceIDR: unitPriceIDR * safePax };
}
