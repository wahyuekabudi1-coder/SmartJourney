import { useEffect, useMemo, useState } from 'react';
import {
  calculateMixedPrivateTourPricing,
  fetchAuthoritativePricingQuote,
  idrToUSD,
  type MixedTourPricingResult
} from '../utils/pricingUtils';
import type { PublicServicePricing, ServicePricingConfig } from '../utils/servicePricingEngine';

/**
 * Official simulation group size used for promotional Tour card pricing on Home & Catalog.
 * Card prices ALWAYS show the per-person rate derived from this 5-participant simulation
 * via the existing pricing engine — never 1-participant price and never total group price.
 */
export const TOUR_CARD_PROMO_PAX = 5;

export interface TourCardPromoPriceState {
  status: 'ready' | 'loading' | 'unavailable';
  unitPriceIDR: number;
  unitPriceUSD: number;
  nationality: 'WNI' | 'WNA' | null;
  pax: number;
}

export interface TourCardPriceInput {
  id: string;
  updatedAt?: string;
  startingPrice?: number;
  startingPriceIDR?: number;
  wnaPrice?: number;
  wniPrice?: number;
  wnaPriceIDR?: number;
  pricingConfig?: ServicePricingConfig | null;
  publicPricing?: PublicServicePricing | null;
}

export const UNAVAILABLE_TOUR_CARD_PRICE: TourCardPromoPriceState = {
  status: 'unavailable',
  unitPriceIDR: 0,
  unitPriceUSD: 0,
  nationality: null,
  pax: TOUR_CARD_PROMO_PAX
};

export const LOADING_TOUR_CARD_PRICE: TourCardPromoPriceState = {
  status: 'loading',
  unitPriceIDR: 0,
  unitPriceUSD: 0,
  nationality: null,
  pax: TOUR_CARD_PROMO_PAX
};

const resolvedQuoteCache = new Map<string, TourCardPromoPriceState>();
const inFlightQuotes = new Map<string, Promise<TourCardPromoPriceState>>();

export function buildTourCardPriceCacheKey(tour: TourCardPriceInput): string {
  const pub = tour.publicPricing;
  return [
    tour.id || '',
    tour.updatedAt || '',
    Number(tour.startingPriceIDR || 0),
    Number(tour.wnaPriceIDR || 0),
    Number(pub?.referencePriceWNI || 0),
    Number(pub?.referencePriceWNA || 0),
    Number(pub?.maxPax || 0),
    pub?.isPublished === false ? '0' : '1'
  ].join('|');
}

/**
 * Extracts the valid per-person IDR price from a 5-participant pricing engine result.
 * Returns 0 if pricing is unavailable or conflicted (caller must NEVER fall back to 1 pax).
 */
export function extract5PaxUnitPriceFromResult(
  result: MixedTourPricingResult | null | undefined,
  nationality: 'WNI' | 'WNA'
): number {
  if (!result || result.vehicleConflict) {
    return 0;
  }

  // If 5 participants match multiple confirmed alternative vehicles, use the lowest valid
  // per-person rate among the official vehicle options ("Mulai / From Rp XXX.XXX / orang").
  if (
    result.requiresVehicleSelection &&
    Array.isArray(result.availableVehicleOptions) &&
    result.availableVehicleOptions.length > 0
  ) {
    const validOptionPrices = result.availableVehicleOptions
      .map((opt) => Math.round(Number(opt?.pricePerPersonIDR) || 0))
      .filter((price) => price > 0);
    if (validOptionPrices.length > 0) {
      return Math.min(...validOptionPrices);
    }
    return 0;
  }

  if (nationality === 'WNI') {
    if (result.wniAvailable && result.wniUnitPriceIDR > 0) {
      return Math.round(result.wniUnitPriceIDR);
    }
    return 0;
  }

  if (result.wnaAvailable && result.wnaUnitPriceIDR > 0) {
    return Math.round(result.wnaUnitPriceIDR);
  }
  return 0;
}

export type SyncTourCardResolution =
  | { kind: 'resolved'; state: TourCardPromoPriceState }
  | { kind: 'needs_authoritative_quote' };

/**
 * Synchronously resolves the 5-participant per-person promotional price using the existing
 * pricing engine (`calculateMixedPrivateTourPricing`) when full published `pricingConfig`
 * (or legacy flat pricing without stripped `publicPricing`) is available on the tour object.
 *
 * When `pricingConfig` has been intentionally stripped by the public API (`publicPricing` only),
 * returns `{ kind: 'needs_authoritative_quote' }` so the hook queries the existing server-side
 * pricing engine endpoint (`POST /api/pricing/calculate`) for 5 participants.
 *
 * CRITICAL: Never falls back to 1-participant price when 5-participant pricing is unavailable.
 */
export function resolveSyncTourCardPromoPrice(
  tour: TourCardPriceInput | null | undefined
): SyncTourCardResolution {
  if (!tour || !tour.id) {
    return { kind: 'resolved', state: UNAVAILABLE_TOUR_CARD_PRICE };
  }

  // Draft or unpublished pricing must show "unavailable" — never fall back to legacy 1-pax price.
  if (tour.pricingConfig?.isPricingDraft === true || tour.publicPricing?.isPublished === false) {
    return { kind: 'resolved', state: UNAVAILABLE_TOUR_CARD_PRICE };
  }

  // Case 1: Full published pricingConfig is present (e.g. admin session / full tour document).
  if (tour.pricingConfig && tour.pricingConfig.method) {
    const wniRes = calculateMixedPrivateTourPricing(tour, TOUR_CARD_PROMO_PAX, 0, 1.0);
    const wniUnitIDR = extract5PaxUnitPriceFromResult(wniRes, 'WNI');
    if (wniUnitIDR > 0) {
      return {
        kind: 'resolved',
        state: {
          status: 'ready',
          unitPriceIDR: wniUnitIDR,
          unitPriceUSD: idrToUSD(wniUnitIDR),
          nationality: 'WNI',
          pax: TOUR_CARD_PROMO_PAX
        }
      };
    }

    const wnaRes = calculateMixedPrivateTourPricing(tour, 0, TOUR_CARD_PROMO_PAX, 1.0);
    const wnaUnitIDR = extract5PaxUnitPriceFromResult(wnaRes, 'WNA');
    if (wnaUnitIDR > 0) {
      return {
        kind: 'resolved',
        state: {
          status: 'ready',
          unitPriceIDR: wnaUnitIDR,
          unitPriceUSD: idrToUSD(wnaUnitIDR),
          nationality: 'WNA',
          pax: TOUR_CARD_PROMO_PAX
        }
      };
    }

    return { kind: 'resolved', state: UNAVAILABLE_TOUR_CARD_PRICE };
  }

  // Case 2: Sanitized public projection (`pricingConfig` stripped on public API).
  if (tour.publicPricing) {
    const pub = tour.publicPricing;
    if (typeof pub.maxPax === 'number' && pub.maxPax > 0 && pub.maxPax < TOUR_CARD_PROMO_PAX) {
      return { kind: 'resolved', state: UNAVAILABLE_TOUR_CARD_PRICE };
    }
    if (pub.hasWNIPrice === false && pub.hasWNAPrice === false) {
      return { kind: 'resolved', state: UNAVAILABLE_TOUR_CARD_PRICE };
    }

    // If publicPricing itself exposes enough structure for 5 pax (e.g., manual/tiered), check first.
    if (pub.method) {
      const wniRes = calculateMixedPrivateTourPricing(tour, TOUR_CARD_PROMO_PAX, 0, 1.0);
      const wniUnitIDR = extract5PaxUnitPriceFromResult(wniRes, 'WNI');
      if (wniUnitIDR > 0) {
        return {
          kind: 'resolved',
          state: {
            status: 'ready',
            unitPriceIDR: wniUnitIDR,
            unitPriceUSD: idrToUSD(wniUnitIDR),
            nationality: 'WNI',
            pax: TOUR_CARD_PROMO_PAX
          }
        };
      }

      const wnaRes = calculateMixedPrivateTourPricing(tour, 0, TOUR_CARD_PROMO_PAX, 1.0);
      const wnaUnitIDR = extract5PaxUnitPriceFromResult(wnaRes, 'WNA');
      if (wnaUnitIDR > 0) {
        return {
          kind: 'resolved',
          state: {
            status: 'ready',
            unitPriceIDR: wnaUnitIDR,
            unitPriceUSD: idrToUSD(wnaUnitIDR),
            nationality: 'WNA',
            pax: TOUR_CARD_PROMO_PAX
          }
        };
      }
    }

    // Standard stripped publicPricing (no cost/tier leakage): fetch official 5-pax quote via
    // existing `fetchAuthoritativePricingQuote` -> `POST /api/pricing/calculate`.
    return { kind: 'needs_authoritative_quote' };
  }

  // Case 3: Legacy flat-rate tour (no pricingConfig and no publicPricing).
  const wniRes = calculateMixedPrivateTourPricing(tour, TOUR_CARD_PROMO_PAX, 0, 1.0);
  const wniUnitIDR = extract5PaxUnitPriceFromResult(wniRes, 'WNI');
  if (wniUnitIDR > 0) {
    return {
      kind: 'resolved',
      state: {
        status: 'ready',
        unitPriceIDR: wniUnitIDR,
        unitPriceUSD: idrToUSD(wniUnitIDR),
        nationality: 'WNI',
        pax: TOUR_CARD_PROMO_PAX
      }
    };
  }

  const wnaRes = calculateMixedPrivateTourPricing(tour, 0, TOUR_CARD_PROMO_PAX, 1.0);
  const wnaUnitIDR = extract5PaxUnitPriceFromResult(wnaRes, 'WNA');
  if (wnaUnitIDR > 0) {
    return {
      kind: 'resolved',
      state: {
        status: 'ready',
        unitPriceIDR: wnaUnitIDR,
        unitPriceUSD: idrToUSD(wnaUnitIDR),
        nationality: 'WNA',
        pax: TOUR_CARD_PROMO_PAX
      }
    };
  }

  return { kind: 'resolved', state: UNAVAILABLE_TOUR_CARD_PRICE };
}

async function fetchTourCard5PaxQuote(
  tour: TourCardPriceInput
): Promise<{ state: TourCardPromoPriceState; cacheable: boolean }> {
  const pub = tour.publicPricing;
  let hadTransientError = false;

  // 1. Primary: WNI 5 participants via official pricing engine endpoint
  if (pub?.hasWNIPrice !== false) {
    try {
      const wniQuote = await fetchAuthoritativePricingQuote({
        serviceType: 'private_tour',
        serviceId: tour.id,
        wniCount: TOUR_CARD_PROMO_PAX,
        wnaCount: 0
      });
      const wniUnitIDR = extract5PaxUnitPriceFromResult(wniQuote, 'WNI');
      if (wniUnitIDR > 0) {
        return {
          state: {
            status: 'ready',
            unitPriceIDR: wniUnitIDR,
            unitPriceUSD: idrToUSD(wniUnitIDR),
            nationality: 'WNI',
            pax: TOUR_CARD_PROMO_PAX
          },
          cacheable: true
        };
      }
    } catch {
      hadTransientError = true;
    }
  }

  // 2. Fallback nationality (ONLY if WNI 5-pax price is unavailable): WNA 5 participants
  if (pub?.supportsWNA !== false && pub?.hasWNAPrice !== false) {
    try {
      const wnaQuote = await fetchAuthoritativePricingQuote({
        serviceType: 'private_tour',
        serviceId: tour.id,
        wniCount: 0,
        wnaCount: TOUR_CARD_PROMO_PAX
      });
      const wnaUnitIDR = extract5PaxUnitPriceFromResult(wnaQuote, 'WNA');
      if (wnaUnitIDR > 0) {
        return {
          state: {
            status: 'ready',
            unitPriceIDR: wnaUnitIDR,
            unitPriceUSD: idrToUSD(wnaUnitIDR),
            nationality: 'WNA',
            pax: TOUR_CARD_PROMO_PAX
          },
          cacheable: true
        };
      }
    } catch {
      hadTransientError = true;
    }
  }

  return {
    state: UNAVAILABLE_TOUR_CARD_PRICE,
    cacheable: !hadTransientError
  };
}

export function clearTourCardPromoPriceCache(): void {
  resolvedQuoteCache.clear();
  inFlightQuotes.clear();
}

/**
 * Shared hook for Home & Tour Catalog cards.
 * Returns a map of `tourId -> TourCardPromoPriceState` computed strictly for 5 participants
 * using the official Smart Journey pricing engine.
 */
export function useTourCardPromoPrices(
  tours: TourCardPriceInput[]
): Record<string, TourCardPromoPriceState> {
  const [asyncStates, setAsyncStates] = useState<Record<string, TourCardPromoPriceState>>({});

  // Build stable signature so effect only re-runs when tour list or pricing metadata changes
  const toursSignature = useMemo(
    () => tours.map((t) => buildTourCardPriceCacheKey(t)).join(';;'),
    [tours]
  );

  // Synchronous pass + cache lookup
  const syncMap = useMemo(() => {
    const map: Record<string, TourCardPromoPriceState> = {};
    const pending: Array<{ tour: TourCardPriceInput; cacheKey: string }> = [];

    for (const tour of tours) {
      if (!tour?.id) continue;
      const resolution = resolveSyncTourCardPromoPrice(tour);
      if (resolution.kind === 'resolved') {
        map[tour.id] = resolution.state;
        continue;
      }

      const cacheKey = buildTourCardPriceCacheKey(tour);
      const cached = resolvedQuoteCache.get(cacheKey);
      if (cached) {
        map[tour.id] = cached;
      } else if (asyncStates[cacheKey]) {
        map[tour.id] = asyncStates[cacheKey];
      } else {
        map[tour.id] = LOADING_TOUR_CARD_PRICE;
        pending.push({ tour, cacheKey });
      }
    }

    return { map, pending };
  }, [tours, toursSignature, asyncStates]);

  useEffect(() => {
    if (syncMap.pending.length === 0) return;

    let cancelled = false;

    for (const { tour, cacheKey } of syncMap.pending) {
      if (resolvedQuoteCache.has(cacheKey)) {
        const cached = resolvedQuoteCache.get(cacheKey)!;
        if (!cancelled) {
          setAsyncStates((prev) =>
            prev[cacheKey] === cached ? prev : { ...prev, [cacheKey]: cached }
          );
        }
        continue;
      }

      let promise = inFlightQuotes.get(cacheKey);
      if (!promise) {
        promise = fetchTourCard5PaxQuote(tour)
          .then(({ state, cacheable }) => {
            if (cacheable) {
              resolvedQuoteCache.set(cacheKey, state);
            }
            return state;
          })
          .finally(() => {
            inFlightQuotes.delete(cacheKey);
          });
        inFlightQuotes.set(cacheKey, promise);
      }

      promise.then((result) => {
        if (cancelled) return;
        setAsyncStates((prev) => ({ ...prev, [cacheKey]: result }));
      });
    }

    return () => {
      cancelled = true;
    };
  }, [toursSignature, syncMap.pending.length]);

  return syncMap.map;
}
