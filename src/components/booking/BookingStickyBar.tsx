import React from 'react';
import { ArrowRight } from 'lucide-react';

export interface BookingStickyBarProps {
  totalLabel?: string;
  totalFormatted: string;
  summaryText: string;
  ctaLabel: string;
  onCtaClick: () => void;
  disabled?: boolean;
}

export const BookingStickyBar: React.FC<BookingStickyBarProps> = ({
  totalLabel = 'Total Booking',
  totalFormatted,
  summaryText,
  ctaLabel,
  onCtaClick,
  disabled = false
}) => {
  return (
    <div
      id="tour-sticky-checkout-bar"
      className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-white/95 backdrop-blur-md border-t border-[#E2E8E5] px-4 py-2.5 shadow-[0_-4px_20px_rgba(0,0,0,0.08)] pb-[calc(0.625rem+env(safe-area-inset-bottom))]"
    >
      <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] text-gray-500 truncate">{summaryText || totalLabel}</p>
          <p className="text-base font-bold text-[#315B4F] tabular-nums leading-tight truncate">
            {totalFormatted}
          </p>
        </div>
        <button
          type="button"
          onClick={onCtaClick}
          disabled={disabled}
          className="shrink-0 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#FFEC8C] hover:bg-[#f5df70] disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed text-[#1A312A] text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>{ctaLabel}</span>
          <ArrowRight className="w-4 h-4 shrink-0" />
        </button>
      </div>
    </div>
  );
};
