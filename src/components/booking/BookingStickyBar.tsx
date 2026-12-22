import React, { useEffect, useState, useMemo } from 'react';
import { ArrowRight, Check, ChevronUp, Compass, X } from 'lucide-react';
import { useLanguageCurrency } from '../../sharetour/LanguageCurrencyContext';
import { getBookingCopy } from '../../utils/bookingI18n';

export interface BookingStickySummaryDetails {
  tourName: string;
  image?: string;
  category?: string;
  duration?: string;
  dateLabel?: string;
  participantLabel?: string;
  wniStartingPriceFormatted?: string | null;
  wnaStartingPriceFormatted?: string | null;
  statusLabel?: string;
  highlights?: string[];
}

export interface BookingStickyBarProps {
  totalLabel?: string;
  totalFormatted: string;
  summaryText: string;
  ctaLabel: string;
  onCtaClick: () => void;
  disabled?: boolean;
  /** Optional real tour data to populate the expandable mobile summary sheet */
  summaryDetails?: BookingStickySummaryDetails;
}

export const BookingStickyBar: React.FC<BookingStickyBarProps> = ({
  totalLabel,
  totalFormatted,
  summaryText,
  ctaLabel,
  onCtaClick,
  disabled = false,
  summaryDetails
}) => {
  const { language } = useLanguageCurrency();
  const c = useMemo(() => getBookingCopy(language), [language]);
  const resolvedTotalLabel = totalLabel || c.summaryTotalBooking;
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [summaryDetails?.image]);

  useEffect(() => {
    if (!isSheetOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsSheetOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isSheetOpen]);

  return (
    <>
      {/* Expandable Full Summary Bottom Sheet (Mobile & Tablet < lg) */}
      {summaryDetails && isSheetOpen && (
        <div
          className="fixed inset-0 z-[150] lg:hidden flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-tour-summary-title"
        >
          {/* Backdrop */}
          <button
            type="button"
            aria-label="Tutup ringkasan tour"
            onClick={() => setIsSheetOpen(false)}
            className="absolute inset-0 bg-[#1A312A]/45 backdrop-blur-[2px] transition-opacity cursor-pointer"
          />

          {/* Sheet Surface */}
          <div className="relative z-10 bg-white rounded-t-3xl border-t border-[#E2E8E5] shadow-[0_-12px_36px_rgba(26,49,42,0.18)] max-h-[82vh] flex flex-col animate-[sjSheetUp_180ms_cubic-bezier(0.16,1,0.3,1)]">
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1 rounded-full bg-[#DCE4E0]" aria-hidden="true" />
            </div>

            <div className="px-5 pt-2 pb-3 border-b border-gray-100 flex items-center justify-between gap-3 shrink-0">
              <h2 id="mobile-tour-summary-title" className="text-sm font-bold text-gray-900">
                {c.stickyTourSummary}
              </h2>
              <button
                type="button"
                aria-label={c.stickyClose}
                onClick={() => setIsSheetOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-[#F4F7F5] text-gray-600 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-4 space-y-4 overflow-y-auto overscroll-contain">
              {/* Tour header */}
              <div className="flex items-start gap-3">
                {summaryDetails.image && !imgFailed ? (
                  <img
                    src={summaryDetails.image}
                    alt={summaryDetails.tourName}
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="w-16 h-16 rounded-xl object-cover shrink-0 bg-[#EFF3F1]"
                  />
                ) : (
                  <div
                    className="w-16 h-16 rounded-xl bg-[#EFF3F1] text-[#315B4F] flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    <Compass className="w-6 h-6" />
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  {(summaryDetails.category || summaryDetails.duration) && (
                    <p className="text-[11px] font-medium text-[#315B4F] truncate">
                      {[summaryDetails.category, summaryDetails.duration].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <h3 className="text-sm font-bold text-gray-900 leading-snug">
                    {summaryDetails.tourName}
                  </h3>
                </div>
              </div>

              {/* Starting prices */}
              {(summaryDetails.wniStartingPriceFormatted || summaryDetails.wnaStartingPriceFormatted) && (
                <div className="grid grid-cols-2 gap-3 pt-3 border-t border-gray-100">
                  {summaryDetails.wniStartingPriceFormatted && (
                    <div>
                      <p className="text-[11px] text-gray-500">{c.startWni}</p>
                      <p className="text-sm font-bold text-[#315B4F] tabular-nums">
                        {summaryDetails.wniStartingPriceFormatted}
                      </p>
                    </div>
                  )}
                  {summaryDetails.wnaStartingPriceFormatted && (
                    <div>
                      <p className="text-[11px] text-gray-500">{c.startWna}</p>
                      <p className="text-sm font-bold text-[#315B4F] tabular-nums">
                        {summaryDetails.wnaStartingPriceFormatted}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Active selection details */}
              <dl className="space-y-2 pt-3 border-t border-gray-100 text-xs sm:text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-gray-500">{c.summaryDate}</dt>
                  <dd className="font-semibold text-gray-900 text-right">
                    {summaryDetails.dateLabel || c.notSelected}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-gray-500">{c.summaryTotalParticipants}</dt>
                  <dd className="font-semibold text-gray-900 text-right">
                    {summaryDetails.participantLabel || summaryText}
                  </dd>
                </div>
                {summaryDetails.statusLabel && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-gray-500">{c.summaryPriceStatus}</dt>
                    <dd className="font-semibold text-[#315B4F] text-right">
                      {summaryDetails.statusLabel}
                    </dd>
                  </div>
                )}
              </dl>

              {/* Highlights */}
              {Array.isArray(summaryDetails.highlights) && summaryDetails.highlights.length > 0 && (
                <div className="pt-3 border-t border-gray-100 space-y-2">
                  <p className="text-xs font-bold text-[#315B4F]">{c.tourDetailHeadingHighlights}</p>
                  <ul className="space-y-1.5">
                    {summaryDetails.highlights.slice(0, 4).map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-xs text-gray-700 leading-snug">
                        <Check className="w-3.5 h-3.5 text-[#315B4F] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Pinned Sheet Footer CTA */}
            <div className="px-5 pt-3 border-t border-[#E2E8E5] bg-[#F8FAF9] pb-[calc(0.875rem+env(safe-area-inset-bottom))] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <p className="text-[11px] text-gray-500 truncate">{resolvedTotalLabel}</p>
                <p className="text-base font-bold text-[#315B4F] tabular-nums leading-tight truncate">
                  {totalFormatted}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsSheetOpen(false);
                  onCtaClick();
                }}
                disabled={disabled}
                className="shrink-0 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#FFEC8C] hover:bg-[#f5df70] disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed text-[#1A312A] text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>{ctaLabel}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Floating Bottom Bar (Mobile & Tablet < lg) */}
      <div
        id="tour-sticky-checkout-bar"
        className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-white/95 backdrop-blur-md border-t border-[#E2E8E5] px-4 pt-2 shadow-[0_-4px_20px_rgba(26,49,42,0.08)] pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          {summaryDetails ? (
            <button
              type="button"
              onClick={() => setIsSheetOpen(true)}
              aria-expanded={isSheetOpen}
              aria-label={c.stickyTourSummary}
              className="min-w-0 min-h-[44px] flex-1 text-left flex items-center gap-2 rounded-xl -ml-1.5 pl-1.5 pr-2 hover:bg-[#F4F7F5] transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-[11px] text-gray-500 truncate flex items-center gap-1">
                  <span className="truncate">{summaryText || resolvedTotalLabel}</span>
                  <span className="text-[#315B4F] font-semibold inline-flex items-center gap-0.5 shrink-0">
                    · {c.stickyTourSummary}
                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                  </span>
                </p>
                <p className="text-base font-bold text-[#315B4F] tabular-nums leading-tight truncate">
                  {totalFormatted}
                </p>
              </div>
            </button>
          ) : (
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-gray-500 truncate">{summaryText || resolvedTotalLabel}</p>
              <p className="text-base font-bold text-[#315B4F] tabular-nums leading-tight truncate">
                {totalFormatted}
              </p>
            </div>
          )}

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
    </>
  );
};
