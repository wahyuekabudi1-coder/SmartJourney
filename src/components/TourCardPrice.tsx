import React from 'react';
import type { TourCardPromoPriceState } from '../hooks/useTourCardPromoPrices';

interface TourCardPriceProps {
  promoPrice?: TourCardPromoPriceState;
  language: 'id' | 'en' | 'zh' | string;
  currency: 'USD' | 'IDR' | 'CNY';
  formatPrice: (usdPrice: number, idrPrice: number) => string;
}

/**
 * Formats the promotional 5-pax per-person price consistently across Home and Catalog Tour cards.
 * - IDR: "Rp XXX.XXX" (clean Rupiah display matching "Mulai Rp XXX.XXX / orang" / "From Rp XXX.XXX / person")
 * - USD / CNY: delegates to AppContext's currency formatter
 */
export function formatTourCardAmount(
  unitPriceUSD: number,
  unitPriceIDR: number,
  currency: 'USD' | 'IDR' | 'CNY',
  formatPrice: (usdPrice: number, idrPrice: number) => string
): string {
  if (currency === 'IDR') {
    return `Rp ${Math.round(unitPriceIDR).toLocaleString('id-ID')}`;
  }
  return formatPrice(unitPriceUSD, unitPriceIDR);
}

export function getTourCardPriceLabels(language: string): {
  prefix: string;
  perUnit: string;
  unavailable: string;
} {
  if (language === 'id') {
    return {
      prefix: 'Mulai',
      perUnit: 'orang',
      unavailable: 'Harga belum tersedia'
    };
  }
  if (language === 'zh') {
    return {
      prefix: '起',
      perUnit: '人',
      unavailable: '价格暂未提供'
    };
  }
  return {
    prefix: 'From',
    perUnit: 'person',
    unavailable: 'Price unavailable'
  };
}

export default function TourCardPrice({
  promoPrice,
  language,
  currency,
  formatPrice
}: TourCardPriceProps) {
  const labels = getTourCardPriceLabels(language);

  if (promoPrice?.status === 'loading') {
    return (
      <div className="min-h-[40px] flex items-center" aria-busy="true">
        <div className="h-6 w-44 rounded-md bg-[#E8EFEA] animate-pulse" />
      </div>
    );
  }

  if (promoPrice?.status === 'ready' && promoPrice.unitPriceIDR > 0) {
    const formattedAmount = formatTourCardAmount(
      promoPrice.unitPriceUSD,
      promoPrice.unitPriceIDR,
      currency,
      formatPrice
    );

    return (
      <div className="min-h-[40px] flex items-center">
        <div className="flex items-baseline gap-1.5 flex-wrap leading-tight">
          <span className="text-xs sm:text-sm font-medium text-[#4F5E59]">
            {labels.prefix}
          </span>
          <span className="text-lg sm:text-xl font-bold text-[#14201C] tabular-nums whitespace-nowrap">
            {formattedAmount}
          </span>
          <span className="text-xs font-medium text-[#5B6B65] whitespace-nowrap">
            / {labels.perUnit}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[40px] flex items-center">
      <span className="text-sm font-semibold text-[#64746E]">
        {labels.unavailable}
      </span>
    </div>
  );
}
