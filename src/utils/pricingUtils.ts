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

  // Dynamic Pricing Config (Server-Side / Admin Full Config)
  if (tour?.pricingConfig && tour.pricingConfig.method) {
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
  if (tour?.publicPricing && tour.publicPricing.method) {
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

  // If no batch-specific override price exists and trip has dynamic pricingConfig/publicPricing, use it
  const hasBatchOverride = isWNI ? rawBatchPrice > 0 : (rawBatchWnaIDR > 0 || rawBatchPrice > 0);
  if (!hasBatchOverride) {
    if (trip?.pricingConfig && trip.pricingConfig.method) {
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
        pricingMethod: res.method
      };
    }
    if (trip?.publicPricing && trip.publicPricing.method) {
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
        pricingMethod: trip.publicPricing.method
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
    const explicitWnaIDR = rawBatchWnaIDR > 0 ? rawBatchWnaIDR : rawTripWnaIDR;
    if (explicitWnaIDR > 0) {
      unitPriceIDR = explicitWnaIDR;
    } else if (rawBatchPrice > 0) {
      unitPriceIDR = rawBatchPrice;
    } else {
      unitPriceIDR = rawTripPriceIDR;
    }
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
