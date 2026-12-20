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
  calculateServicePricing,
  calculateFromPublicPricing
} from './servicePricingEngine';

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
  surchargeMultiplier: number = 1.0
): TourPricingResult {
  const safePax = Math.max(1, Math.floor(Number(pax) || 1));
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);

  // Dynamic Pricing Config (Server-Side / Admin Full Config — published only)
  if (tour?.pricingConfig && tour.pricingConfig.method && !tour.pricingConfig.isPricingDraft) {
    const res = calculateServicePricing(tour.pricingConfig, safePax, nationalityType, mult);
    const totalPriceIDR = Math.round(res.totalSellingIDR);
    const unitPriceIDR = Math.round(res.pricePerPersonIDR);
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
      pricingMethod: res.method,
      vehicleUnitsSummary: res.vehicleUnitsSummary,
      matchedTierLabel: res.matchedTier ? `${res.matchedTier.minPax}–${res.matchedTier.maxPax} Pax` : undefined
    };
  }

  // Dynamic Public Pricing (Sanitized Customer Frontend Projection — zero cost/margin leakage)
  if (tour?.publicPricing && tour.publicPricing.method && tour.publicPricing.isPublished !== false) {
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
    if (trip?.publicPricing && trip.publicPricing.method && trip.publicPricing.isPublished !== false) {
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
      const wniPerPaxIDR = rawWni > 0 ? Math.round((isGroup ? rawWni / minP : rawWni) * mult) : 0;
      const wnaPerPaxIDR = rawWna > 0 ? Math.round((isGroup ? rawWna / minP : rawWna) * mult) : 0;
      const label = minP === maxP ? `${minP} Pax` : `${minP}–${maxP} Pax`;
      const isActive = activePax >= minP && activePax <= maxP;
      return { label, minPax: minP, maxPax: maxP, wniPerPaxIDR, wnaPerPaxIDR, isActive };
    });
    return { hasTieredPricing: items.length > 0, items };
  }

  if (method === 'automatic') {
    const maxPax = Math.min(100, Number((cfg || pub)?.maxPax) || 100);
    const basePoints = [1, 2, 3, 4, 5, 6, 8, 10].filter((p) => p <= maxPax);
    if (activePax > 0 && activePax <= maxPax && !basePoints.includes(activePax)) {
      basePoints.push(activePax);
      basePoints.sort((a, b) => a - b);
    }
    const items: TierPreviewItem[] = [];
    for (const p of basePoints) {
      let wniPerPaxIDR = 0;
      let wnaPerPaxIDR = 0;
      if (cfg) {
        wniPerPaxIDR = calculateServicePricing(cfg, p, 'WNI', mult).pricePerPersonIDR;
        wnaPerPaxIDR = cfg.supportsWNA === false ? 0 : calculateServicePricing(cfg, p, 'WNA', mult).pricePerPersonIDR;
      } else if (pub) {
        wniPerPaxIDR = calculateFromPublicPricing(pub, p, 'WNI', mult).unitPriceIDR;
        wnaPerPaxIDR = pub.supportsWNA === false ? 0 : calculateFromPublicPricing(pub, p, 'WNA', mult).unitPriceIDR;
      }
      if (wniPerPaxIDR > 0 || wnaPerPaxIDR > 0) {
        items.push({
          label: `${p} Pax`,
          minPax: p,
          maxPax: p,
          wniPerPaxIDR,
          wnaPerPaxIDR,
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
  surchargeMultiplier: number = 1.0
): MixedTourPricingResult {
  const wniCount = Math.max(0, Math.floor(Number(wniCountInput) || 0));
  const wnaCount = Math.max(0, Math.floor(Number(wnaCountInput) || 0));
  const totalPax = wniCount + wnaCount;
  const tierPax = Math.max(1, totalPax);
  const mult = Math.max(1.0, Number(surchargeMultiplier) || 1.0);

  const wniRateRes = calculatePrivateTourPricing(tour, 'WNI', tierPax, mult);
  const wnaRateRes = calculatePrivateTourPricing(tour, 'WNA', tierPax, mult);

  const wniAvailable = wniRateRes.unitPriceIDR > 0;
  const wnaAvailable = wnaRateRes.unitPriceIDR > 0;

  const wniUnitPriceIDR = wniAvailable ? Math.round(wniRateRes.unitPriceIDR) : 0;
  const wnaUnitPriceIDR = wnaAvailable ? Math.round(wnaRateRes.unitPriceIDR) : 0;

  // When booking is purely one nationality, use engine's exact totalSellingIDR (zero rounding drift).
  // When mixed, Total WNI = unitPrice(tierPax, WNI) * wniCount, Total WNA = unitPrice(tierPax, WNA) * wnaCount.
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
    unavailableReasons.push('Harga publik untuk paket ini belum dipublikasikan oleh Admin.');
  } else {
    if (!wniAvailable && wniCount > 0) unavailableReasons.push('Harga WNI belum tersedia untuk paket ini.');
    if (!wnaAvailable && wnaCount > 0) unavailableReasons.push('Harga WNA belum tersedia untuk paket ini.');
  }

  const preview = buildPublicTierPreview(tour, totalPax, mult);
  const method = (wniAvailable || wnaAvailable)
    ? (wniRateRes.pricingMethod || wnaRateRes.pricingMethod || 'legacy')
    : 'unavailable';

  return {
    wniCount,
    wnaCount,
    totalPax,
    surchargeMultiplier: mult,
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
  const preview = !hasBatchOverrideWNI ? buildPublicTierPreview(trip, totalPax, 1.0) : { hasTieredPricing: false, items: [] };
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
