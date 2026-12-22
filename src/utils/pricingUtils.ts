/**
 * Smart Journey Unified Pricing & Currency Engine
 * Single Source of Truth for all Tour, Share Tour, and Booking Price Calculations.
 * 
 * Rules:
 * 1. NO hardcoded hacks (e.g. if total == 338 then 6000000).
 * 2. Formatting functions (formatPrice) must NEVER be used for calculations.
 * 3. Consistent pricing across Tour Detail -> Booking Form -> Checkout -> OJIRE Payment Gateway.
 * 4. OJIRE Payment Gateway settles in IDR (Indonesian Rupiah).
 */

import {
  ServicePricingConfig,
  PublicServicePricing,
  PublicVehicleOption,
  calculateServicePricing,
  calculateFromPublicPricing,
  calculateMixedGroupServicePricing,
  calculateMixedFromPublicPricing
} from './servicePricingEngine';
import type {
  AvailabilityStatus,
  EffectiveSeasonalPriceResult,
  InventoryProductType,
  PublicDateAvailabilityItem,
  QuotaUnit
} from './seasonalPricingEngine';

export const EXCHANGE_RATE_USD_TO_IDR = 16000;
export const EXCHANGE_RATE_USD_TO_CNY = 7.2;

/**
 * Flag kontrol tombol mata uang asing (USD / Dolar & CNY / Yuan).
 * Diaktifkan kembali: Semua mata uang (IDR, USD, CNY) aktif dengan default IDR (Rp).
 */
export const ENABLE_FOREIGN_CURRENCIES = true;

export interface TourPricingResult {
  unitPriceUSD: number;
  unitPriceIDR: number;
  pax: number;
  surchargeMultiplier: number;
  totalPriceUSD: number;
  totalPriceIDR: number;
  paymentAmountIDR: number; // The exact whole-Rupiah amount to be charged by OJIRE Payment Gateway
  pricingMethod?: 'manual' | 'automatic' | 'tiered' | 'legacy';
  vehicleUnitsSummary?: string;
  matchedTierLabel?: string;
  highSeasonApplied?: boolean;
  highSeasonLabel?: string | null;
  highSeasonSurchargePerPaxIDR?: number;
  highSeasonSurchargeTotalIDR?: number;
  selectedVehicleRuleId?: string | null;
  selectedVehicleName?: string | null;
  requiresVehicleSelection?: boolean;
  availableVehicleOptions?: PublicVehicleOption[];
  vehicleConflict?: string | null;
  isVehicleRangeConfirmed?: boolean;
}

/**
 * Converts USD amount to whole IDR (Rupiah).
 */
export function usdToIDR(usd: number): number {
  if (!usd || isNaN(usd)) return 0;
  return Math.round(usd * EXCHANGE_RATE_USD_TO_IDR);
}

/**
 * Converts IDR amount to USD.
 */
export function idrToUSD(idr: number): number {
  if (!idr || isNaN(idr)) return 0;
  return Math.round(idr / EXCHANGE_RATE_USD_TO_IDR);
}

/**
 * Converts USD amount to CNY.
 */
export function usdToCNY(usd: number): number {
  if (!usd || isNaN(usd)) return 0;
  return Number((usd * EXCHANGE_RATE_USD_TO_CNY).toFixed(1));
}

/**
 * Canonical Pricing Calculator for Private Tours.
 *
 * 1. If the tour has `pricingConfig` (server/admin) or `publicPricing` (customer frontend),
 *    calculates dynamically using Manual, Automatic (Cost Components + Margin), or Tiered Pricing.
 * 2. Otherwise falls back to exact legacy pricing behavior (100% backward compatible).
 */
export function calculatePrivateTourPricing(
  tour: {
    startingPrice?: number;
    startingPriceIDR?: number;
    wnaPrice?: number;
    wniPrice?: number;
    wnaPriceIDR?: number;
    pricingConfig?: ServicePricingConfig | null;
    publicPricing?: PublicServicePricing | null;
  },
  nationalityType: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' = 'WNI',
  pax: number = 1,
  surchargeMultiplier: number = 1.0,
  departureDate?: string | null,
  selectedVehicleRuleId?: string | null
): TourPricingResult {
  const safePax = Math.max(1, Math.floor(Number(pax) || 1));
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);

  // Dynamic Pricing Config (Server-Side / Admin Full Config — published only)
  if (tour?.pricingConfig && tour.pricingConfig.method && !tour.pricingConfig.isPricingDraft) {
    const res = calculateServicePricing(
      tour.pricingConfig,
      safePax,
      nationalityType,
      mult,
      departureDate,
      selectedVehicleRuleId
    );
    const totalPriceIDR = Math.round(res.totalSellingIDR);
    const unitPriceIDR = Math.round(res.pricePerPersonIDR);
    const unitPriceUSD = unitPriceIDR > 0 ? Math.round(unitPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
    const totalPriceUSD = totalPriceIDR > 0 ? Math.round(totalPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
    const sanitizedOptions: PublicVehicleOption[] | undefined =
      Array.isArray(res.availableVehicleOptions) && res.availableVehicleOptions.length > 0
        ? res.availableVehicleOptions.map((o) => ({
            id: o.id,
            name: o.name,
            minPax: o.minPax,
            maxPax: o.maxPax,
            totalSellingIDR: Math.round(o.totalSellingIDR),
            pricePerPersonIDR: Math.round(o.pricePerPersonIDR)
          }))
        : undefined;
    return {
      unitPriceUSD,
      unitPriceIDR,
      pax: safePax,
      surchargeMultiplier: mult,
      totalPriceUSD,
      totalPriceIDR,
      paymentAmountIDR: totalPriceIDR,
      pricingMethod: res.method,
      vehicleUnitsSummary: res.vehicleUnitsSummary,
      matchedTierLabel: res.matchedTier ? `${res.matchedTier.minPax}–${res.matchedTier.maxPax} Pax` : undefined,
      highSeasonApplied: res.highSeasonApplied,
      highSeasonLabel: res.highSeasonLabel,
      highSeasonSurchargePerPaxIDR: res.highSeasonSurchargePerPaxIDR,
      highSeasonSurchargeTotalIDR: res.highSeasonSurchargeTotalIDR,
      selectedVehicleRuleId: res.selectedVehicleRuleId || null,
      selectedVehicleName: res.selectedVehicleName || null,
      requiresVehicleSelection: Boolean(res.requiresVehicleSelection),
      ...(sanitizedOptions ? { availableVehicleOptions: sanitizedOptions } : {}),
      vehicleConflict: res.vehicleConflict,
      isVehicleRangeConfirmed: res.isVehicleRangeConfirmed
    };
  }

  // Dynamic Public Pricing (Sanitized Customer Frontend Projection — zero cost/margin/tier leakage)
  if (tour?.publicPricing && tour.publicPricing.isPublished !== false) {
    const res = calculateFromPublicPricing(tour.publicPricing, safePax, nationalityType, mult);
    const totalPriceIDR = Math.round(res.totalPriceIDR);
    const unitPriceIDR = Math.round(res.unitPriceIDR);
    const unitPriceUSD = unitPriceIDR > 0 ? Math.round(unitPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
    const totalPriceUSD = totalPriceIDR > 0 ? Math.round(totalPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
    return {
      unitPriceUSD,
      unitPriceIDR,
      pax: safePax,
      surchargeMultiplier: mult,
      totalPriceUSD,
      totalPriceIDR,
      paymentAmountIDR: totalPriceIDR,
      pricingMethod: tour.publicPricing.method,
      matchedTierLabel: res.matchedTier ? `${res.matchedTier.minPax}–${res.matchedTier.maxPax} Pax` : undefined
    };
  }

  // Legacy Tour Pricing (100% unchanged behavior for existing tours without pricingConfig)
  const isWNI = nationalityType === 'WNI';
  const baseStartingPriceIDR = Number(tour?.startingPriceIDR || tour?.wniPrice) || 0;

  let unitPriceUSD = 0;
  let unitPriceIDR = 0;

  if (isWNI) {
    unitPriceIDR = baseStartingPriceIDR;
    unitPriceUSD = unitPriceIDR > 0 ? Math.round(unitPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
  } else {
    // Authoritative WNA IDR: Must use wnaPriceIDR directly
    const authWnaPriceIDR = Number(tour?.wnaPriceIDR || 0);
    if (authWnaPriceIDR > 0) {
      unitPriceIDR = authWnaPriceIDR;
      unitPriceUSD = Math.round(unitPriceIDR / EXCHANGE_RATE_USD_TO_IDR);
    } else {
      // Legacy tour without authoritative WNA IDR: 0 (reports missing to prevent guessing)
      unitPriceIDR = 0;
      unitPriceUSD = 0;
    }
  }

  const subtotalUSD = unitPriceUSD * safePax;
  const subtotalIDR = unitPriceIDR * safePax;

  const totalPriceUSD = Math.round(subtotalUSD * mult);
  const totalPriceIDR = Math.round(subtotalIDR * mult);

  return {
    unitPriceUSD,
    unitPriceIDR,
    pax: safePax,
    surchargeMultiplier: mult,
    totalPriceUSD,
    totalPriceIDR,
    paymentAmountIDR: totalPriceIDR,
    pricingMethod: 'legacy'
  };
}

/**
 * Canonical Pricing Calculator for Share Tours / Open Trips.
 * Supports batch-level overrides, dynamic pricingConfig / publicPricing, and legacy trip pricing.
 */
export function calculateShareTourPricing(
  trip: {
    startingPrice?: number;
    wnaStartingPrice?: number;
    price?: number;
    wnaPrice?: number;
    wniPrice?: number;
    startingPriceIDR?: number;
    wnaPriceIDR?: number;
    pricingConfig?: ServicePricingConfig | null;
    publicPricing?: PublicServicePricing | null;
  },
  batch: {
    price?: number;
    wnaPrice?: number;
    wnaPriceIDR?: number;
  } | null | undefined,
  nationalityType: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' = 'WNI',
  pax: number = 1
): TourPricingResult {
  const isWNI = nationalityType === 'WNI';
  const safePax = Math.max(1, Math.floor(Number(pax) || 1));

  const rawBatchPrice = (batch && Number(batch.price) >= 10000) ? Number(batch.price) : 0;
  const rawBatchWnaIDR = (batch && Number(batch.wnaPriceIDR) >= 10000) ? Number(batch.wnaPriceIDR) : 0;

  // If no batch-specific override price exists for THIS nationality and trip has published dynamic pricing, use it
  const hasBatchOverride = isWNI ? rawBatchPrice > 0 : rawBatchWnaIDR > 0;
  if (!hasBatchOverride) {
    if (trip?.pricingConfig && trip.pricingConfig.method && !trip.pricingConfig.isPricingDraft) {
      const res = calculateServicePricing(trip.pricingConfig, safePax, nationalityType, 1.0);
      const totalPriceIDR = Math.round(res.totalSellingIDR);
      const unitPriceIDR = Math.round(res.pricePerPersonIDR);
      const unitPriceUSD = unitPriceIDR > 0 ? Math.round(unitPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
      const totalPriceUSD = totalPriceIDR > 0 ? Math.round(totalPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
      return {
        unitPriceUSD,
        unitPriceIDR,
        pax: safePax,
        surchargeMultiplier: 1.0,
        totalPriceUSD,
        totalPriceIDR,
        paymentAmountIDR: totalPriceIDR,
        pricingMethod: res.method,
        matchedTierLabel: res.matchedTier ? `${res.matchedTier.minPax}–${res.matchedTier.maxPax} Pax` : undefined
      };
    }
    if (trip?.publicPricing && trip.publicPricing.isPublished !== false) {
      const res = calculateFromPublicPricing(trip.publicPricing, safePax, nationalityType, 1.0);
      const totalPriceIDR = Math.round(res.totalPriceIDR);
      const unitPriceIDR = Math.round(res.unitPriceIDR);
      const unitPriceUSD = unitPriceIDR > 0 ? Math.round(unitPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
      const totalPriceUSD = totalPriceIDR > 0 ? Math.round(totalPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
      return {
        unitPriceUSD,
        unitPriceIDR,
        pax: safePax,
        surchargeMultiplier: 1.0,
        totalPriceUSD,
        totalPriceIDR,
        paymentAmountIDR: totalPriceIDR,
        pricingMethod: trip.publicPricing.method,
        matchedTierLabel: res.matchedTier ? `${res.matchedTier.minPax}–${res.matchedTier.maxPax} Pax` : undefined
      };
    }
  }

  let unitPriceIDR = 0;

  const explicitTripIDR = Number(trip?.startingPriceIDR || trip?.wniPrice || 0);
  const rawTripPriceIDR = explicitTripIDR >= 10000 ? explicitTripIDR : (Number(trip?.price) >= 10000 ? Number(trip?.price) : 0);
  const rawTripWnaIDR = Number(trip?.wnaPriceIDR) >= 10000 ? Number(trip?.wnaPriceIDR) : 0;

  if (isWNI) {
    unitPriceIDR = rawBatchPrice > 0 ? rawBatchPrice : rawTripPriceIDR;
  } else {
    // Strictly require explicit WNA IDR price (batch-level or trip-level). NEVER fall back to WNI price!
    const explicitWnaIDR = rawBatchWnaIDR > 0 ? rawBatchWnaIDR : rawTripWnaIDR;
    unitPriceIDR = explicitWnaIDR > 0 ? explicitWnaIDR : 0;
  }

  const unitPriceUSD = unitPriceIDR > 0 ? Math.round(unitPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;
  const totalPriceUSD = unitPriceUSD * safePax;
  const totalPriceIDR = unitPriceIDR * safePax;

  return {
    unitPriceUSD,
    unitPriceIDR,
    pax: safePax,
    surchargeMultiplier: 1.0,
    totalPriceUSD,
    totalPriceIDR,
    paymentAmountIDR: totalPriceIDR,
    pricingMethod: 'legacy'
  };
}

export interface TierPreviewItem {
  label: string;
  minPax: number;
  maxPax: number;
  wniPerPaxIDR: number;
  wnaPerPaxIDR: number;
  wniTotalIDR: number;
  wnaTotalIDR: number;
  isActive: boolean;
}

export interface MixedTourPricingResult {
  wniCount: number;
  wnaCount: number;
  totalPax: number;
  surchargeMultiplier: number;
  wniAvailable: boolean;
  wnaAvailable: boolean;
  wniUnitPriceIDR: number;
  wnaUnitPriceIDR: number;
  wniSubtotalIDR: number;
  wnaSubtotalIDR: number;
  totalPriceIDR: number;
  totalPriceUSD: number;
  paymentAmountIDR: number;
  pricingMethod: 'manual' | 'automatic' | 'tiered' | 'legacy' | 'unavailable';
  pricingPublished: boolean;
  matchedTierLabel?: string;
  hasTieredPricing: boolean;
  tierPreview: TierPreviewItem[];
  unavailableReasons: string[];
  highSeasonInfo?: {
    applied: boolean;
    label: string | null;
    surchargeWniIDR: number;
    surchargeWnaIDR: number;
    surchargeTotalIDR: number;
  } | null;
  selectedVehicleRuleId?: string | null;
  selectedVehicleName?: string | null;
  requiresVehicleSelection?: boolean;
  availableVehicleOptions?: PublicVehicleOption[];
  vehicleConflict?: string | null;
  seasonalPricing?: EffectiveSeasonalPriceResult | null;
  dateAvailability?: {
    status: AvailabilityStatus;
    capacity: number | null;
    bookedQuantity?: number;
    heldQuantity?: number;
    usedQuantity: number;
    remainingSlots: number | null;
    quotaUnit: QuotaUnit;
    isClosed: boolean;
  } | null;
}

function buildPublicTierPreview(
  source: {
    pricingConfig?: ServicePricingConfig | null;
    publicPricing?: PublicServicePricing | null;
  },
  activePax: number,
  surchargeMultiplier: number
): { hasTieredPricing: boolean; items: TierPreviewItem[] } {
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);
  const cfg = source.pricingConfig && source.pricingConfig.method && !source.pricingConfig.isPricingDraft
    ? source.pricingConfig
    : null;
  const pub = !cfg && source.publicPricing && source.publicPricing.method && source.publicPricing.isPublished !== false
    ? source.publicPricing
    : null;

  if (!cfg && !pub) return { hasTieredPricing: false, items: [] };

  const method = cfg ? cfg.method : pub!.method;

  if (method === 'tiered') {
    const tiers = [...((cfg ? cfg.tiers : pub!.tiers) || [])].sort(
      (a, b) => Number(a.minPax) - Number(b.minPax)
    );
    const items = tiers.map((t) => {
      const minP = Math.max(1, Number(t.minPax) || 1);
      const maxP = Math.max(minP, Number(t.maxPax) || minP);
      const rawWni = Number(t.pricePerPaxWNI) || 0;
      const rawWna = Number(t.pricePerPaxWNA) || 0;
      const isGroup = t.pricingMode === 'per_group';
      const wniTotalIDR = rawWni > 0 ? Math.round((isGroup ? rawWni : rawWni * minP) * mult) : 0;
      const wnaTotalIDR = rawWna > 0 ? Math.round((isGroup ? rawWna : rawWna * minP) * mult) : 0;
      const wniPerPaxIDR = rawWni > 0 ? Math.round((isGroup ? rawWni / minP : rawWni) * mult) : 0;
      const wnaPerPaxIDR = rawWna > 0 ? Math.round((isGroup ? rawWna / minP : rawWna) * mult) : 0;
      const label = minP === maxP ? `${minP} Pax` : `${minP}–${maxP} Pax`;
      const isActive = activePax >= minP && activePax <= maxP;
      return {
        label,
        minPax: minP,
        maxPax: maxP,
        wniPerPaxIDR,
        wnaPerPaxIDR,
        wniTotalIDR,
        wnaTotalIDR,
        isActive
      };
    });
    return { hasTieredPricing: items.length > 0, items };
  }

  if (method === 'automatic') {
    const maxPax = Math.min(100, Number((cfg || pub)?.maxPax) || 100);
    const basePoints = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 30, 50, 100].filter((p) => p <= maxPax);
    if (activePax > 0 && activePax <= maxPax && !basePoints.includes(activePax)) {
      basePoints.push(activePax);
      basePoints.sort((a, b) => a - b);
    }
    const items: TierPreviewItem[] = [];
    for (const p of basePoints) {
      let wniPerPaxIDR = 0;
      let wnaPerPaxIDR = 0;
      let wniTotalIDR = 0;
      let wnaTotalIDR = 0;
      if (cfg) {
        const wniRes = calculateServicePricing(cfg, p, 'WNI', mult);
        wniPerPaxIDR = Math.round(wniRes.pricePerPersonIDR);
        wniTotalIDR = Math.round(wniRes.totalSellingIDR);
        if (cfg.supportsWNA !== false) {
          const wnaRes = calculateServicePricing(cfg, p, 'WNA', mult);
          wnaPerPaxIDR = Math.round(wnaRes.pricePerPersonIDR);
          wnaTotalIDR = Math.round(wnaRes.totalSellingIDR);
        }
      } else if (pub) {
        const wniRes = calculateFromPublicPricing(pub, p, 'WNI', mult);
        wniPerPaxIDR = Math.round(wniRes.unitPriceIDR);
        wniTotalIDR = Math.round(wniRes.totalPriceIDR);
        if (pub.supportsWNA !== false) {
          const wnaRes = calculateFromPublicPricing(pub, p, 'WNA', mult);
          wnaPerPaxIDR = Math.round(wnaRes.unitPriceIDR);
          wnaTotalIDR = Math.round(wnaRes.totalPriceIDR);
        }
      }
      if (wniTotalIDR > 0 || wnaTotalIDR > 0) {
        items.push({
          label: `${p} Pax`,
          minPax: p,
          maxPax: p,
          wniPerPaxIDR,
          wnaPerPaxIDR,
          wniTotalIDR,
          wnaTotalIDR,
          isActive: activePax === p
        });
      }
    }
    return { hasTieredPricing: items.length > 1, items };
  }

  return { hasTieredPricing: false, items: [] };
}

/**
 * Canonical Mixed WNI + WNA Pricing Calculator for Private Tours.
 * Uses the published pricing engine for the total group size (`tierPax = wniCount + wnaCount`),
 * strictly keeps WNI and WNA pricing independent (NEVER multiplies WNI by 1.25 or falls back WNA -> WNI).
 */
export function calculateMixedPrivateTourPricing(
  tour: {
    startingPrice?: number;
    startingPriceIDR?: number;
    wnaPrice?: number;
    wniPrice?: number;
    wnaPriceIDR?: number;
    pricingConfig?: ServicePricingConfig | null;
    publicPricing?: PublicServicePricing | null;
  },
  wniCountInput: number,
  wnaCountInput: number,
  surchargeMultiplier: number = 1.0,
  departureDate?: string | null,
  selectedVehicleRuleIdInput?: string | null
): MixedTourPricingResult {
  const wniCount = Math.max(0, Math.floor(Number(wniCountInput) || 0));
  const wnaCount = Math.max(0, Math.floor(Number(wnaCountInput) || 0));
  const totalPax = wniCount + wnaCount;
  const tierPax = Math.max(1, totalPax);
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);

  const wniRateRes = calculatePrivateTourPricing(
    tour,
    'WNI',
    tierPax,
    mult,
    departureDate,
    selectedVehicleRuleIdInput
  );
  const wnaRateRes = calculatePrivateTourPricing(
    tour,
    'WNA',
    tierPax,
    mult,
    departureDate,
    selectedVehicleRuleIdInput
  );

  // When alternative vehicles require explicit selection, the category IS configured & available
  // (it simply awaits user/admin vehicle selection rather than showing "price unavailable").
  const wniHasSelectableVehicles = Boolean(
    wniRateRes.requiresVehicleSelection &&
      Array.isArray(wniRateRes.availableVehicleOptions) &&
      wniRateRes.availableVehicleOptions.length > 1
  );
  const wnaHasSelectableVehicles = Boolean(
    wnaRateRes.requiresVehicleSelection &&
      Array.isArray(wnaRateRes.availableVehicleOptions) &&
      wnaRateRes.availableVehicleOptions.length > 1
  );

  const wniAvailable = (wniRateRes.unitPriceIDR > 0 || wniHasSelectableVehicles) && !wniRateRes.vehicleConflict;
  const wnaAvailable = (wnaRateRes.unitPriceIDR > 0 || wnaHasSelectableVehicles) && !wnaRateRes.vehicleConflict;

  let wniUnitPriceIDR = wniRateRes.unitPriceIDR > 0 && !wniRateRes.vehicleConflict ? Math.round(wniRateRes.unitPriceIDR) : 0;
  let wnaUnitPriceIDR = wnaRateRes.unitPriceIDR > 0 && !wnaRateRes.vehicleConflict ? Math.round(wnaRateRes.unitPriceIDR) : 0;
  let wniSubtotalIDR = 0;
  let wnaSubtotalIDR = 0;
  let totalPriceIDR = 0;
  let highSeasonInfo: MixedTourPricingResult['highSeasonInfo'] = null;
  let vehicleConflict: string | null = null;
  let requiresVehicleSelection = false;
  let selectedVehicleRuleId: string | null = null;
  let selectedVehicleName: string | null = null;
  let availableVehicleOptions: PublicVehicleOption[] | undefined = undefined;

  // Authoritative mixed-group calculation for automatic cost-based pricing:
  // Shared components (Jeep capacity, Shuttle, Toll) counted ONCE for totalPax = wniCount + wnaCount.
  const hasFullAutoConfig =
    Boolean(tour?.pricingConfig && tour.pricingConfig.method === 'automatic' && !tour.pricingConfig.isPricingDraft);
  const hasPublicAutoConfig =
    Boolean(!hasFullAutoConfig && tour?.publicPricing && tour.publicPricing.method === 'automatic' && tour.publicPricing.isPublished !== false);

  if (totalPax > 0 && wniCount > 0 && wnaCount > 0 && hasFullAutoConfig && wniAvailable && wnaAvailable) {
    const autoMix = calculateMixedGroupServicePricing(
      tour.pricingConfig!,
      wniCount,
      wnaCount,
      mult,
      departureDate,
      selectedVehicleRuleIdInput
    );
    if (Array.isArray(autoMix.availableVehicleOptions) && autoMix.availableVehicleOptions.length > 0) {
      availableVehicleOptions = autoMix.availableVehicleOptions.map((o) => ({
        id: o.id,
        name: o.name,
        minPax: o.minPax,
        maxPax: o.maxPax,
        totalSellingIDR: Math.round(o.totalSellingIDR),
        pricePerPersonIDR: Math.round(o.pricePerPersonIDR)
      }));
    }
    if (autoMix.requiresVehicleSelection) {
      requiresVehicleSelection = true;
      wniUnitPriceIDR = 0;
      wnaUnitPriceIDR = 0;
      wniSubtotalIDR = 0;
      wnaSubtotalIDR = 0;
      totalPriceIDR = 0;
    } else if (autoMix.vehicleConflict) {
      vehicleConflict = autoMix.vehicleConflict;
      wniUnitPriceIDR = 0;
      wnaUnitPriceIDR = 0;
      wniSubtotalIDR = 0;
      wnaSubtotalIDR = 0;
      totalPriceIDR = 0;
    } else {
      selectedVehicleRuleId = autoMix.selectedVehicleRuleId || null;
      selectedVehicleName = autoMix.selectedVehicleName || null;
      wniUnitPriceIDR = autoMix.wniUnitPriceIDR;
      wnaUnitPriceIDR = autoMix.wnaUnitPriceIDR;
      wniSubtotalIDR = autoMix.wniSubtotalIDR;
      wnaSubtotalIDR = autoMix.wnaSubtotalIDR;
      totalPriceIDR = autoMix.totalSellingIDR;
      if (autoMix.highSeasonApplied) {
        highSeasonInfo = {
          applied: true,
          label: autoMix.highSeasonLabel || 'High Season',
          surchargeWniIDR: autoMix.highSeasonSurchargeWniIDR || 0,
          surchargeWnaIDR: autoMix.highSeasonSurchargeWnaIDR || 0,
          surchargeTotalIDR: autoMix.highSeasonSurchargeTotalIDR || 0
        };
      }
    }
  } else if (totalPax > 0 && wniCount > 0 && wnaCount > 0 && hasPublicAutoConfig && wniAvailable && wnaAvailable) {
    const pubMix = calculateMixedFromPublicPricing(tour.publicPricing!, wniCount, wnaCount, mult);
    if (pubMix) {
      wniUnitPriceIDR = pubMix.wniUnitPriceIDR;
      wnaUnitPriceIDR = pubMix.wnaUnitPriceIDR;
      wniSubtotalIDR = pubMix.wniSubtotalIDR;
      wnaSubtotalIDR = pubMix.wnaSubtotalIDR;
      totalPriceIDR = pubMix.totalPriceIDR;
    } else {
      wniSubtotalIDR = wniUnitPriceIDR * wniCount;
      wnaSubtotalIDR = wnaUnitPriceIDR * wnaCount;
      totalPriceIDR = wniSubtotalIDR + wnaSubtotalIDR;
    }
  } else {
    // Pure single-nationality uses exact pricing engine total (zero rounding drift);
    // tiered/manual mixed uses unitPrice(tierPax) * count per category.
    const activeRateRes = wnaCount > 0 && wniCount === 0 ? wnaRateRes : wniRateRes;
    if (totalPax > 0) {
      requiresVehicleSelection = Boolean(activeRateRes.requiresVehicleSelection);
      selectedVehicleRuleId = activeRateRes.selectedVehicleRuleId || null;
      selectedVehicleName = activeRateRes.selectedVehicleName || null;
      availableVehicleOptions = activeRateRes.availableVehicleOptions;
    }

    wniSubtotalIDR = wniCount > 0 && wniAvailable && !wniRateRes.requiresVehicleSelection
      ? (wnaCount === 0 ? Math.round(wniRateRes.totalPriceIDR) : wniUnitPriceIDR * wniCount)
      : 0;
    wnaSubtotalIDR = wnaCount > 0 && wnaAvailable && !wnaRateRes.requiresVehicleSelection
      ? (wniCount === 0 ? Math.round(wnaRateRes.totalPriceIDR) : wnaUnitPriceIDR * wnaCount)
      : 0;
    totalPriceIDR = wniSubtotalIDR + wnaSubtotalIDR;

    if (wniCount > 0 && wnaCount === 0 && wniRateRes.highSeasonApplied) {
      highSeasonInfo = {
        applied: true,
        label: wniRateRes.highSeasonLabel || 'High Season',
        surchargeWniIDR: wniRateRes.highSeasonSurchargeTotalIDR || 0,
        surchargeWnaIDR: 0,
        surchargeTotalIDR: wniRateRes.highSeasonSurchargeTotalIDR || 0
      };
    } else if (wnaCount > 0 && wniCount === 0 && wnaRateRes.highSeasonApplied) {
      highSeasonInfo = {
        applied: true,
        label: wnaRateRes.highSeasonLabel || 'High Season',
        surchargeWniIDR: 0,
        surchargeWnaIDR: wnaRateRes.highSeasonSurchargeTotalIDR || 0,
        surchargeTotalIDR: wnaRateRes.highSeasonSurchargeTotalIDR || 0
      };
    } else if (wniRateRes.highSeasonApplied || wnaRateRes.highSeasonApplied) {
      const sWni = Math.round((wniRateRes.highSeasonSurchargePerPaxIDR || 0) * wniCount);
      const sWna = Math.round((wnaRateRes.highSeasonSurchargePerPaxIDR || 0) * wnaCount);
      highSeasonInfo = {
        applied: true,
        label: wniRateRes.highSeasonLabel || wnaRateRes.highSeasonLabel || 'High Season',
        surchargeWniIDR: sWni,
        surchargeWnaIDR: sWna,
        surchargeTotalIDR: sWni + sWna
      };
    }

    if (wniCount > 0 && wniRateRes.vehicleConflict) {
      vehicleConflict = wniRateRes.vehicleConflict;
    } else if (wnaCount > 0 && wnaRateRes.vehicleConflict) {
      vehicleConflict = wnaRateRes.vehicleConflict;
    }
  }

  const totalPriceUSD = totalPriceIDR > 0 ? Math.round(totalPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;

  const unavailableReasons: string[] = [];
  if (vehicleConflict) {
    unavailableReasons.push(vehicleConflict);
  } else if (!wniAvailable && !wnaAvailable) {
    unavailableReasons.push('Harga publik untuk paket ini belum dipublikasikan oleh Admin.');
  } else {
    if (!wniAvailable && wniCount > 0) unavailableReasons.push('Harga WNI belum tersedia untuk paket ini.');
    if (!wnaAvailable && wnaCount > 0) unavailableReasons.push('Harga WNA belum tersedia untuk paket ini.');
  }

  const hasFullPricingConfig = Boolean(tour?.pricingConfig && tour.pricingConfig.method && !tour.pricingConfig.isPricingDraft);
  const preview = hasFullPricingConfig ? buildPublicTierPreview(tour, totalPax, mult) : { hasTieredPricing: false, items: [] };
  const method = (wniAvailable || wnaAvailable) && !vehicleConflict
    ? (wniRateRes.pricingMethod || wnaRateRes.pricingMethod || 'legacy')
    : 'unavailable';

  return {
    wniCount,
    wnaCount,
    totalPax,
    surchargeMultiplier: mult,
    wniAvailable: wniAvailable && !vehicleConflict,
    wnaAvailable: wnaAvailable && !vehicleConflict,
    wniUnitPriceIDR,
    wnaUnitPriceIDR,
    wniSubtotalIDR,
    wnaSubtotalIDR,
    totalPriceIDR,
    totalPriceUSD,
    paymentAmountIDR: totalPriceIDR,
    pricingMethod: method,
    pricingPublished: (wniAvailable || wnaAvailable) && !vehicleConflict,
    matchedTierLabel: wniRateRes.matchedTierLabel || wnaRateRes.matchedTierLabel,
    hasTieredPricing: preview.hasTieredPricing,
    tierPreview: preview.items,
    unavailableReasons,
    highSeasonInfo,
    selectedVehicleRuleId,
    selectedVehicleName,
    requiresVehicleSelection,
    ...(availableVehicleOptions && availableVehicleOptions.length > 0 ? { availableVehicleOptions } : {}),
    vehicleConflict
  };
}

/**
 * Canonical Mixed WNI + WNA Pricing Calculator for Open Trip / Share Tour.
 * Uses the selected batch's explicit prices (or trip's published pricing when no batch override exists).
 * NEVER uses another batch's price and NEVER falls back WNA -> WNI.
 */
export function calculateMixedShareTourPricing(
  trip: {
    startingPrice?: number;
    wnaStartingPrice?: number;
    price?: number;
    wnaPrice?: number;
    wniPrice?: number;
    startingPriceIDR?: number;
    wnaPriceIDR?: number;
    pricingConfig?: ServicePricingConfig | null;
    publicPricing?: PublicServicePricing | null;
  },
  batch: {
    price?: number;
    wnaPrice?: number;
    wnaPriceIDR?: number;
  } | null | undefined,
  wniCountInput: number,
  wnaCountInput: number
): MixedTourPricingResult {
  const wniCount = Math.max(0, Math.floor(Number(wniCountInput) || 0));
  const wnaCount = Math.max(0, Math.floor(Number(wnaCountInput) || 0));
  const totalPax = wniCount + wnaCount;
  const tierPax = Math.max(1, totalPax);

  const wniRateRes = calculateShareTourPricing(trip, batch, 'WNI', tierPax);
  const wnaRateRes = calculateShareTourPricing(trip, batch, 'WNA', tierPax);

  const wniAvailable = wniRateRes.unitPriceIDR > 0;
  const wnaAvailable = wnaRateRes.unitPriceIDR > 0;

  const wniUnitPriceIDR = wniAvailable ? Math.round(wniRateRes.unitPriceIDR) : 0;
  const wnaUnitPriceIDR = wnaAvailable ? Math.round(wnaRateRes.unitPriceIDR) : 0;

  const wniSubtotalIDR = wniCount > 0 && wniAvailable
    ? (wnaCount === 0 ? Math.round(wniRateRes.totalPriceIDR) : wniUnitPriceIDR * wniCount)
    : 0;
  const wnaSubtotalIDR = wnaCount > 0 && wnaAvailable
    ? (wniCount === 0 ? Math.round(wnaRateRes.totalPriceIDR) : wnaUnitPriceIDR * wnaCount)
    : 0;

  const totalPriceIDR = wniSubtotalIDR + wnaSubtotalIDR;
  const totalPriceUSD = totalPriceIDR > 0 ? Math.round(totalPriceIDR / EXCHANGE_RATE_USD_TO_IDR) : 0;

  const unavailableReasons: string[] = [];
  if (!wniAvailable && !wnaAvailable) {
    unavailableReasons.push('Harga batch Open Trip ini belum tersedia atau belum dipublikasikan.');
  } else {
    if (!wniAvailable && wniCount > 0) unavailableReasons.push('Harga WNI belum tersedia untuk batch ini.');
    if (!wnaAvailable && wnaCount > 0) unavailableReasons.push('Harga WNA belum tersedia untuk batch ini.');
  }

  const hasBatchOverrideWNI = Boolean(batch && Number(batch.price) >= 10000);
  const hasFullTripPricingConfig = Boolean(trip?.pricingConfig && trip.pricingConfig.method && !trip.pricingConfig.isPricingDraft);
  const preview = !hasBatchOverrideWNI && hasFullTripPricingConfig
    ? buildPublicTierPreview(trip, totalPax, 1.0)
    : { hasTieredPricing: false, items: [] };
  const method = (wniAvailable || wnaAvailable)
    ? (wniRateRes.pricingMethod || wnaRateRes.pricingMethod || 'legacy')
    : 'unavailable';

  return {
    wniCount,
    wnaCount,
    totalPax,
    surchargeMultiplier: 1.0,
    wniAvailable,
    wnaAvailable,
    wniUnitPriceIDR,
    wnaUnitPriceIDR,
    wniSubtotalIDR,
    wnaSubtotalIDR,
    totalPriceIDR,
    totalPriceUSD,
    paymentAmountIDR: totalPriceIDR,
    pricingMethod: method,
    pricingPublished: wniAvailable || wnaAvailable,
    matchedTierLabel: wniRateRes.matchedTierLabel || wnaRateRes.matchedTierLabel,
    hasTieredPricing: preview.hasTieredPricing,
    tierPreview: preview.items,
    unavailableReasons
  };
}

/**
 * Fetches authoritative transaction pricing from POST /api/pricing/calculate
 * for the customer's exact selected date/batch and WNI/WNA participant counts.
 * Never receives cost components, margins, or tiered price tables.
 */
export async function fetchAuthoritativePricingQuote(
  params: {
    serviceType: 'private_tour' | 'share_tour';
    serviceId: string;
    batchId?: string;
    date?: string;
    wniCount: number;
    wnaCount: number;
    selectedVehicleRuleId?: string | null;
  },
  signal?: AbortSignal
): Promise<MixedTourPricingResult> {
  const res = await fetch('/api/pricing/calculate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      serviceType: params.serviceType,
      serviceId: params.serviceId,
      ...(params.batchId ? { batchId: params.batchId } : {}),
      ...(params.date ? { date: params.date } : {}),
      ...(params.selectedVehicleRuleId ? { selectedVehicleRuleId: params.selectedVehicleRuleId } : {}),
      wniCount: Math.max(0, Math.floor(Number(params.wniCount) || 0)),
      wnaCount: Math.max(0, Math.floor(Number(params.wnaCount) || 0))
    })
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody?.error || 'Gagal memuat harga resmi dari server.');
  }

  const data = await res.json();
  const totalPriceIDR = Math.round(Number(data?.totalPriceIDR) || 0);
  return {
    wniCount: Math.max(0, Number(data?.wniCount) || 0),
    wnaCount: Math.max(0, Number(data?.wnaCount) || 0),
    totalPax: Math.max(0, Number(data?.totalPax) || 0),
    surchargeMultiplier: Math.max(1.0, Number(data?.surchargeMultiplier) || 1.0),
    wniAvailable: Boolean(data?.wniAvailable),
    wnaAvailable: Boolean(data?.wnaAvailable),
    wniUnitPriceIDR: Math.round(Number(data?.wniUnitPriceIDR) || 0),
    wnaUnitPriceIDR: Math.round(Number(data?.wnaUnitPriceIDR) || 0),
    wniSubtotalIDR: Math.round(Number(data?.wniSubtotalIDR) || 0),
    wnaSubtotalIDR: Math.round(Number(data?.wnaSubtotalIDR) || 0),
    totalPriceIDR,
    totalPriceUSD: Math.round(Number(data?.totalPriceUSD) || (totalPriceIDR > 0 ? totalPriceIDR / EXCHANGE_RATE_USD_TO_IDR : 0)),
    paymentAmountIDR: totalPriceIDR,
    pricingMethod: data?.pricingPublished ? 'automatic' : 'unavailable',
    pricingPublished: Boolean(data?.pricingPublished),
    hasTieredPricing: false,
    tierPreview: [],
    unavailableReasons: Array.isArray(data?.unavailableReasons) ? data.unavailableReasons : [],
    highSeasonInfo: data?.highSeasonInfo || null,
    selectedVehicleRuleId: data?.selectedVehicleRuleId || null,
    selectedVehicleName: data?.selectedVehicleName || null,
    requiresVehicleSelection: Boolean(data?.requiresVehicleSelection),
    ...(Array.isArray(data?.availableVehicleOptions) && data.availableVehicleOptions.length > 0
      ? { availableVehicleOptions: data.availableVehicleOptions }
      : {}),
    seasonalPricing: data?.seasonalPricing || null,
    dateAvailability: data?.dateAvailability || null
  };
}

export interface PublicAvailabilityCalendarResponse {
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
  dates: PublicDateAvailabilityItem[];
}

export async function fetchPublicDateAvailability(
  params: {
    productType: InventoryProductType;
    productId: string;
    year?: number;
    month?: number;
    startDate?: string;
    endDate?: string;
  },
  signal?: AbortSignal
): Promise<PublicAvailabilityCalendarResponse> {
  const qs = new URLSearchParams();
  if (params.year) qs.set('year', String(params.year));
  if (params.month) qs.set('month', String(params.month));
  if (params.startDate) qs.set('startDate', params.startDate);
  if (params.endDate) qs.set('endDate', params.endDate);

  const res = await fetch(
    `/api/availability/${params.productType}/${encodeURIComponent(params.productId)}?${qs.toString()}`,
    { signal }
  );
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody?.error || 'Gagal memuat kalender ketersediaan.');
  }
  return (await res.json()) as PublicAvailabilityCalendarResponse;
}


/**
 * Universal safe currency formatter.
 * 
 * Automatically detects whether amount is in USD or IDR.
 * - If amount >= 10,000, it treats the amount as IDR.
 * - If amount < 10,000, it treats the amount as USD.
 * This completely prevents accidental double-conversion (e.g. 5,408,000 * 16,000).
 */
export function formatCurrencyAmount(
  amount: number,
  targetCurrency: 'USD' | 'IDR' | 'CNY' = 'USD'
): string {
  if (isNaN(amount) || amount === null || amount === undefined) return '';

  let amountUSD: number;
  let amountIDR: number;

  if (amount >= 10000) {
    // Input is already in IDR
    amountIDR = amount;
    amountUSD = Math.round(amount / EXCHANGE_RATE_USD_TO_IDR);
  } else {
    // Input is in USD
    amountUSD = amount;
    amountIDR = Math.round(amount * EXCHANGE_RATE_USD_TO_IDR);
  }

  if (targetCurrency === 'IDR') {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(Math.round(amountIDR)).replace('Rp', 'Rp ');
  } else if (targetCurrency === 'CNY') {
    const cnyValue = amountUSD * EXCHANGE_RATE_USD_TO_CNY;
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency: 'CNY',
      minimumFractionDigits: 0,
      maximumFractionDigits: 1
    }).format(cnyValue);
  } else {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(Math.round(amountUSD));
  }
}
