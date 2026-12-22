import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Minus,
  Plus,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Users,
  ArrowRight,
  Car,
  Info,
  X
} from 'lucide-react';
import type { MixedTourPricingResult } from '../../utils/pricingUtils';
import {
  getTodayJakartaISO,
  type PublicDateAvailabilityItem,
  type QuotaUnit
} from '../../utils/seasonalPricingEngine';
import { useLanguageCurrency } from '../../sharetour/LanguageCurrencyContext';
import { getBookingCopy, formatBookingDate } from '../../utils/bookingI18n';

export interface SelectableBatchOption {
  id: string;
  departureDate: string; // YYYY-MM-DD
  availableSeats: number;
  quota: number;
  status: string;
  wniPriceIDR?: number;
  wnaPriceIDR?: number;
}

export interface BookingConfiguratorProps {
  mode: 'private' | 'shared';
  /** Selected date YYYY-MM-DD (private mode) or batch.departureDate (shared mode) */
  selectedDate: string;
  onSelectDate: (date: string) => void;
  /** Open Trip / Share Tour active selectable batches ONLY */
  availableBatches?: SelectableBatchOption[];
  selectedBatchId?: string;
  onSelectBatch?: (batchId: string) => void;
  /** Private Tour blackout / peak schedule helpers */
  isDateBlackedOut?: (isoDate: string) => boolean;
  isDatePeakOrWeekend?: (isoDate: string) => { isSurcharge: boolean; label?: string; multiplier: number };
  /** Date-based availability & seasonal pricing map keyed by YYYY-MM-DD (Asia/Jakarta) */
  dateAvailabilityMap?: Record<string, PublicDateAvailabilityItem>;
  onVisibleMonthChange?: (year: number, month1Based: number) => void;
  quotaUnit?: QuotaUnit;
  /** Split guest counts */
  wniCount: number;
  wnaCount: number;
  onChangeWniCount: (next: number) => void;
  onChangeWnaCount: (next: number) => void;
  maxPax?: number;
  /** WNA region preference (shown only when wnaCount > 0) */
  wnaRegion: 'WNA_CHINA' | 'WNA_EUROPE';
  onChangeWnaRegion: (region: 'WNA_CHINA' | 'WNA_EUROPE') => void;
  /** Authoritative mixed pricing result from pricingUtils */
  pricing: MixedTourPricingResult;
  /** Selected alternative vehicle rule ID when >1 confirmed vehicle matches pax count */
  selectedVehicleRuleId?: string | null;
  onSelectVehicleRuleId?: (ruleId: string) => void;
  /** Format IDR amount using app's currency formatter */
  formatIDR: (amountIDR: number) => string;
  /** Labels (Indonesian default, customizable for i18n) */
  labels?: Partial<{
    step1Title: string;
    step1HintPrivate: string;
    step1HintShared: string;
    step2Title: string;
    step2Hint: string;
    step3Title: string;
    wniTitle: string;
    wniSubtitle: string;
    wnaTitle: string;
    wnaSubtitle: string;
    priceUnavailable: string;
    publishedUnavailable: string;
    noBatchesTitle: string;
    noBatchesSubtitle: string;
    totalBookingLabel: string;
    proceedButtonLabel: string;
    selectDateFirstPrompt: string;
    selectGuestPrompt: string;
  }>;
  isPricingLoading?: boolean;
  pricingError?: string | null;
  onProceed: () => void;
  isProceedDisabled?: boolean;
  /** Real tour/trip metadata displayed at the top of the sticky summary card */
  tourMeta?: TourSummaryMeta;
  /** Detail sections rendered in the left column so the summary stays sticky across the entire page */
  children?: React.ReactNode;
}

export interface TourSummaryMeta {
  name: string;
  image?: string;
  category?: string;
  duration?: string;
  location?: string;
  wniStartingPriceFormatted?: string | null;
  wnaStartingPriceFormatted?: string | null;
  highlights?: string[];
}

const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const WEEKDAY_LABELS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function getTodayIsoLocal(): string {
  return getTodayJakartaISO();
}

function formatCompactPriceIDR(amount: number): string {
  if (!amount || amount <= 0) return '';
  if (amount >= 1000000) {
    const jt = amount / 1000000;
    return `${jt % 1 === 0 ? jt.toFixed(0) : jt.toFixed(2).replace(/0$/, '')}jt`;
  }
  if (amount >= 1000) return `${Math.round(amount / 1000)}rb`;
  return `Rp${amount}`;
}

function formatDateReadableID(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || 'Belum dipilih';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayName = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][dt.getUTCDay()];
  return `${dayName}, ${d} ${MONTH_NAMES_ID[m - 1]} ${y}`;
}

export const BookingConfigurator: React.FC<BookingConfiguratorProps> = ({
  mode,
  selectedDate,
  onSelectDate,
  availableBatches = [],
  selectedBatchId = '',
  onSelectBatch,
  isDateBlackedOut,
  isDatePeakOrWeekend,
  dateAvailabilityMap,
  onVisibleMonthChange,
  quotaUnit,
  wniCount,
  wnaCount,
  onChangeWniCount,
  onChangeWnaCount,
  maxPax = 50,
  wnaRegion,
  onChangeWnaRegion,
  pricing,
  selectedVehicleRuleId = null,
  onSelectVehicleRuleId,
  formatIDR,
  labels,
  isPricingLoading = false,
  pricingError = null,
  onProceed,
  isProceedDisabled = false,
  tourMeta,
  children
}) => {
  const { language, currency, exchangeRatesError } = useLanguageCurrency();
  const c = useMemo(() => getBookingCopy(language), [language]);
  const [summaryImgFailed, setSummaryImgFailed] = useState(false);
  const [dateInputNotice, setDateInputNotice] = useState<string | null>(null);
  useEffect(() => {
    setSummaryImgFailed(false);
  }, [tourMeta?.image]);
  const todayIso = useMemo(() => getTodayIsoLocal(), []);
  const activeBatch = useMemo(
    () => availableBatches.find((b) => b.id === selectedBatchId) || null,
    [availableBatches, selectedBatchId]
  );

  // Calendar visible month state
  const [calMonth, setCalMonth] = useState<{ year: number; month: number }>(() => {
    const seed = selectedDate || availableBatches[0]?.departureDate || todayIso;
    if (seed && /^\d{4}-\d{2}-\d{2}$/.test(seed)) {
      const [y, m] = seed.split('-').map(Number);
      return { year: y, month: m - 1 };
    }
    const [ty, tm] = todayIso.split('-').map(Number);
    return { year: ty, month: tm - 1 };
  });

  useEffect(() => {
    if (onVisibleMonthChange) {
      onVisibleMonthChange(calMonth.year, calMonth.month + 1);
    }
  }, [calMonth.year, calMonth.month, onVisibleMonthChange]);

  const batchByDate = useMemo(() => {
    const map = new Map<string, SelectableBatchOption>();
    availableBatches.forEach((b) => {
      const key = String(b.departureDate || '').slice(0, 10);
      if (key && !map.has(key)) map.set(key, b);
    });
    return map;
  }, [availableBatches]);

  const selectedDateAvailability = useMemo<PublicDateAvailabilityItem | null>(() => {
    const key = mode === 'shared' ? (activeBatch?.departureDate || selectedDate) : selectedDate;
    if (!key) return null;
    return dateAvailabilityMap?.[key] || null;
  }, [mode, activeBatch?.departureDate, selectedDate, dateAvailabilityMap]);

  const effectiveQuotaUnit: QuotaUnit =
    selectedDateAvailability?.quotaUnit ||
    pricing.dateAvailability?.quotaUnit ||
    quotaUnit ||
    (mode === 'shared' ? 'per_participant' : 'per_booking');

  const selectedDateRemaining =
    pricing.dateAvailability?.remainingSlots !== undefined
      ? pricing.dateAvailability.remainingSlots
      : selectedDateAvailability?.remainingSlots ?? null;

  const isSelectedDateBlocked = Boolean(
    selectedDateAvailability &&
      (selectedDateAvailability.isClosed ||
        selectedDateAvailability.status === 'closed' ||
        selectedDateAvailability.status === 'sold_out' ||
        !selectedDateAvailability.selectable)
  ) || Boolean(
    pricing.dateAvailability &&
      (pricing.dateAvailability.isClosed ||
        pricing.dateAvailability.status === 'closed' ||
        pricing.dateAvailability.status === 'sold_out')
  );

  const effectiveMaxPax = (() => {
    if (isSelectedDateBlocked) return 0;
    if (mode === 'shared') {
      const batchRem = Math.max(0, Number(activeBatch?.availableSeats || 0));
      if (selectedDateRemaining !== null && selectedDateRemaining !== undefined) {
        return Math.min(batchRem, Math.max(0, selectedDateRemaining));
      }
      return batchRem;
    }
    if (effectiveQuotaUnit === 'per_participant' && selectedDateRemaining !== null && selectedDateRemaining !== undefined) {
      return Math.min(Math.max(1, maxPax), Math.max(0, selectedDateRemaining));
    }
    return Math.max(1, maxPax);
  })();

  // Strict mutually exclusive category state: only 'WNI' OR 'WNA' can be active
  const [selectedCategory, setSelectedCategory] = useState<'WNI' | 'WNA' | null>(() => {
    if (wniCount > 0 && wnaCount === 0) return 'WNI';
    if (wnaCount > 0 && wniCount === 0) return 'WNA';
    if (wniCount > 0) return 'WNI';
    return null;
  });
  const [pendingSwitch, setPendingSwitch] = useState<{
    from: 'WNI' | 'WNA';
    to: 'WNI' | 'WNA';
    previousCount: number;
  } | null>(null);

  const hasSelectedDate = mode === 'shared' ? Boolean(activeBatch) : Boolean(selectedDate);

  // Sync active category if parent updates counts externally (e.g. date selection auto-seed or tour change reset)
  React.useEffect(() => {
    if (wniCount > 0 && wnaCount === 0) {
      setSelectedCategory('WNI');
    } else if (wnaCount > 0 && wniCount === 0) {
      setSelectedCategory('WNA');
    } else if (wniCount === 0 && wnaCount === 0 && !hasSelectedDate) {
      setSelectedCategory(null);
    }
  }, [wniCount, wnaCount, hasSelectedDate]);

  const activeCategory: 'WNI' | 'WNA' | null =
    wniCount > 0 && wnaCount === 0
      ? 'WNI'
      : wnaCount > 0 && wniCount === 0
        ? 'WNA'
        : selectedCategory;

  const isWniActive = activeCategory === 'WNI';
  const isWnaActive = activeCategory === 'WNA';
  const isWniDisabled = !hasSelectedDate || (activeCategory !== null && activeCategory !== 'WNI');
  const isWnaDisabled = !hasSelectedDate || (activeCategory !== null && activeCategory !== 'WNA');

  const totalPax = isWniActive ? wniCount : isWnaActive ? wnaCount : wniCount + wnaCount;
  const wniRemainingCapacity = Math.max(0, effectiveMaxPax);
  const wnaRemainingCapacity = Math.max(0, effectiveMaxPax);

  const canIncrementWni = hasSelectedDate && isWniActive && pricing.wniAvailable && wniCount < wniRemainingCapacity;
  const canIncrementWna = hasSelectedDate && isWnaActive && pricing.wnaAvailable && wnaCount < wnaRemainingCapacity;

  const applyCategorySwitch = (target: 'WNI' | 'WNA') => {
    setSelectedCategory(target);
    if (target === 'WNI') {
      onChangeWnaCount(0);
      if (pricing.wniAvailable && effectiveMaxPax >= 1) {
        onChangeWniCount(1);
      } else {
        onChangeWniCount(0);
      }
    } else {
      onChangeWniCount(0);
      if (pricing.wnaAvailable && effectiveMaxPax >= 1) {
        onChangeWnaCount(1);
      } else {
        onChangeWnaCount(0);
      }
    }
    setPendingSwitch(null);
  };

  const handleRequestCategory = (target: 'WNI' | 'WNA') => {
    if (!hasSelectedDate) return;
    if (activeCategory === target) return;

    const currentCount = activeCategory === 'WNI' ? wniCount : activeCategory === 'WNA' ? wnaCount : 0;
    if (activeCategory && currentCount > 0) {
      setPendingSwitch({
        from: activeCategory,
        to: target,
        previousCount: currentCount
      });
      return;
    }

    applyCategorySwitch(target);
  };

  const hasInvalidSelectedCategory =
    (isWniActive && wniCount > 0 && !pricing.wniAvailable) ||
    (isWnaActive && wnaCount > 0 && !pricing.wnaAvailable) ||
    (wniCount > 0 && wnaCount > 0);

  const canProceed =
    hasSelectedDate &&
    !isSelectedDateBlocked &&
    activeCategory !== null &&
    totalPax > 0 &&
    !isPricingLoading &&
    !pricingError &&
    !pricing.requiresVehicleSelection &&
    pricing.totalPriceIDR > 0 &&
    !hasInvalidSelectedCategory &&
    !isProceedDisabled;

  // Build calendar cells (pure UTC calendar arithmetic — zero local timezone shift)
  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(Date.UTC(calMonth.year, calMonth.month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(calMonth.year, calMonth.month + 1, 0)).getUTCDate();
    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < firstDayOfMonth; i++) cells.push({ iso: null, day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ iso, day: d });
    }
    return cells;
  }, [calMonth]);

  const goPrevMonth = () => {
    setCalMonth((prev) =>
      prev.month === 0 ? { year: prev.year - 1, month: 11 } : { year: prev.year, month: prev.month - 1 }
    );
  };

  const goNextMonth = () => {
    setCalMonth((prev) =>
      prev.month === 11 ? { year: prev.year + 1, month: 0 } : { year: prev.year, month: prev.month + 1 }
    );
  };

  const isPrevMonthDisabled = (() => {
    const [ty, tm] = todayIso.split('-').map(Number);
    return calMonth.year < ty || (calMonth.year === ty && calMonth.month <= tm - 1);
  })();

  const l = {
    step1Title: labels?.step1Title || c.step1SectionTitle,
    step1HintPrivate: labels?.step1HintPrivate || c.step1SectionSubtitlePrivate,
    step1HintShared: labels?.step1HintShared || c.step1SectionSubtitleShared,
    step2Title: labels?.step2Title || c.participantSectionTitle,
    step2Hint: labels?.step2Hint || c.participantSectionHint,
    step3Title: labels?.step3Title || c.summaryTitle,
    wniTitle: labels?.wniTitle || c.wniTitle,
    wniSubtitle: labels?.wniSubtitle || c.wniSubtitle,
    wnaTitle: labels?.wnaTitle || c.wnaTitle,
    wnaSubtitle: labels?.wnaSubtitle || c.wnaSubtitle,
    priceUnavailable: labels?.priceUnavailable || c.priceUnavailable,
    publishedUnavailable: labels?.publishedUnavailable || c.publishedUnavailable,
    noBatchesTitle: labels?.noBatchesTitle || c.soldOutDateLabel,
    noBatchesSubtitle: labels?.noBatchesSubtitle || c.summaryDateBlocked,
    totalBookingLabel: labels?.totalBookingLabel || c.summaryTotalBooking,
    proceedButtonLabel: labels?.proceedButtonLabel || c.proceedToStep2,
    selectDateFirstPrompt: labels?.selectDateFirstPrompt || c.summarySelectDateFirst,
    selectGuestPrompt: labels?.selectGuestPrompt || c.summarySelectGuestFirst
  };

  const selectedDateInfo = mode === 'private' && selectedDate && isDatePeakOrWeekend
    ? isDatePeakOrWeekend(selectedDate)
    : null;

  return (
    <section
      id="booking-section"
      className="scroll-mt-28 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
    >
      {/* Left Column: Step 1 (Date + Participants + Vehicle) + optional detail sections */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-6 min-w-0">
        {/* Unified 4-Step Progress Bar (Step 1 Active) */}
        <nav aria-label={c.steps.stepOf4(1)} className="bg-white rounded-2xl border border-[#E2E8E5] p-3 sm:p-4">
          <ol className="grid grid-cols-4 gap-1.5 sm:gap-2">
            {[
              { num: 1, label: c.steps.step1 },
              { num: 2, label: c.steps.step2 },
              { num: 3, label: c.steps.step3 },
              { num: 4, label: c.steps.step4 },
            ].map((s) => {
              const isActive = s.num === 1;
              return (
                <li
                  key={s.num}
                  className={`flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 px-2 py-2 rounded-xl text-[11px] sm:text-xs font-semibold ${
                    isActive ? 'bg-[#315B4F] text-white' : 'text-gray-400 bg-gray-50/70'
                  }`}
                >
                  <span
                    className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full text-[10px] sm:text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                      isActive ? 'bg-[#FFEC8C] text-[#1A312A]' : 'bg-gray-200/80 text-gray-500'
                    }`}
                  >
                    {s.num}
                  </span>
                  <span className="hidden sm:inline truncate">{s.label}</span>
                </li>
              );
            })}
          </ol>
        </nav>

        {exchangeRatesError && currency !== 'IDR' && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>{c.rateUnavailableBanner(currency)}</span>
          </div>
        )}

        {/* STEP 1A — DATE SELECTION */}
        <div
          id="booking-step-date"
          className="scroll-mt-28 bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs"
        >
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#315B4F]">
                {c.steps.stepOf4(1)}
              </p>
              <h2 className="text-lg sm:text-xl font-bold text-gray-900">
                {l.step1Title}
              </h2>
              <p className="text-xs sm:text-sm text-gray-500">
                {mode === 'shared' ? l.step1HintShared : l.step1HintPrivate}
              </p>
            </div>
            {hasSelectedDate && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#315B4F] shrink-0 pt-1">
                <CheckCircle2 className="w-4 h-4" />
                <span className="hidden sm:inline">{c.selectedBadge}</span>
              </span>
            )}
          </div>

          {mode === 'private' ? (
            <div className="space-y-4">
              {/* Direct Native Date Input for fast mobile entry */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pb-4 border-b border-gray-100">
                <label htmlFor="sj-booking-date-input" className="text-xs font-semibold text-gray-700 whitespace-nowrap">
                  {c.selectDateLabel}
                </label>
                <div className="relative flex-1 max-w-xs">
                  <Calendar className="w-4 h-4 text-[#315B4F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="sj-booking-date-input"
                    type="date"
                    min={todayIso}
                    value={selectedDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDateInputNotice(null);
                      if (!val) {
                        onSelectDate('');
                        return;
                      }
                      if (val < todayIso) {
                        setDateInputNotice(c.summaryDateBlocked);
                        return;
                      }
                      if (isDateBlackedOut?.(val)) {
                        setDateInputNotice(c.summaryDateBlocked);
                        return;
                      }
                      const avail = dateAvailabilityMap?.[val];
                      if (avail && (avail.isClosed || avail.status === 'closed' || avail.status === 'sold_out' || !avail.selectable)) {
                        setDateInputNotice(
                          avail.status === 'closed' || avail.isClosed
                            ? c.closedDateLabel
                            : c.soldOutDateLabel
                        );
                        return;
                      }
                      onSelectDate(val);
                      const [y, m] = val.split('-').map(Number);
                      setCalMonth({ year: y, month: m - 1 });
                    }}
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-gray-300 text-sm font-medium text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F] tabular-nums"
                  />
                </div>
                {selectedDate && (
                  <span className="text-xs font-semibold text-[#315B4F]">
                    {formatBookingDate(selectedDate, language)}
                  </span>
                )}
              </div>

              {dateInputNotice && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{dateInputNotice}</span>
                </div>
              )}

              {/* Modern Month Calendar */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <button
                    type="button"
                    onClick={goPrevMonth}
                    disabled={isPrevMonthDisabled}
                    aria-label={c.prevMonth}
                    className="w-10 h-10 rounded-xl border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <h3 className="text-sm font-bold text-gray-900">
                    {c.months[calMonth.month]} {calMonth.year}
                  </h3>
                  <button
                    type="button"
                    onClick={goNextMonth}
                    aria-label={c.nextMonth}
                    className="w-10 h-10 rounded-xl border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 cursor-pointer transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 mb-1">
                  {c.weekdaysShort.map((w) => (
                    <div key={w} className="text-center text-[11px] font-semibold text-gray-500 py-1">
                      {w}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {calendarDays.map((cell, idx) => {
                    if (!cell.iso || !cell.day) {
                      return <div key={`empty-${idx}`} className="min-h-[58px]" />;
                    }
                    const isPast = cell.iso < todayIso;
                    const isBlackout = Boolean(isDateBlackedOut?.(cell.iso));
                    const avail = dateAvailabilityMap?.[cell.iso];
                    const isSoldOut = avail?.status === 'sold_out';
                    const isClosed = Boolean(avail?.isClosed || avail?.status === 'closed');
                    const isLimited = !isPast && !isBlackout && avail?.status === 'limited';
                    const isDisabled = isPast || isBlackout || isSoldOut || isClosed || (avail ? !avail.selectable : false);
                    const isSelected = selectedDate === cell.iso;
                    const isSeasonalDay = Boolean(avail && avail.seasonType !== 'normal');
                    const surcharge = !isDisabled && !avail ? isDatePeakOrWeekend?.(cell.iso) : null;
                    const displayPrice =
                      avail && avail.effectivePriceWNI > 0
                        ? formatCompactPriceIDR(
                            isWnaActive && avail.effectivePriceWNA > 0
                              ? avail.effectivePriceWNA
                              : avail.effectivePriceWNI
                          )
                        : '';

                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => {
                          setDateInputNotice(null);
                          onSelectDate(cell.iso!);
                        }}
                        title={
                          isSoldOut
                            ? `${cell.iso} — Sold Out (Kuota Penuh)`
                            : isClosed
                              ? `${cell.iso} — Closed (Ditutup)`
                              : avail
                                ? `${cell.iso} — ${avail.seasonLabel} (${formatIDR(avail.effectivePriceWNI)})${
                                    avail.remainingSlots !== null ? ` · Sisa ${avail.remainingSlots}` : ''
                                  }`
                                : cell.iso
                        }
                        className={`relative min-h-[58px] rounded-xl px-1 py-1 text-xs font-semibold transition-all tabular-nums flex flex-col items-center justify-between border ${
                          isSelected
                            ? 'bg-[#315B4F] text-white border-[#315B4F] shadow-xs cursor-pointer'
                            : isSoldOut
                              ? 'bg-rose-50/70 text-rose-400 border-rose-200/70 cursor-not-allowed'
                              : isClosed || isBlackout || isPast
                                ? 'text-gray-300 bg-gray-50/70 border-transparent cursor-not-allowed'
                                : isLimited
                                  ? 'bg-amber-50/60 text-gray-900 border-amber-300 hover:bg-amber-100/70 cursor-pointer'
                                  : isSeasonalDay
                                    ? 'bg-[#F6FAF8] text-gray-900 border-[#315B4F]/25 hover:bg-[#315B4F]/10 cursor-pointer'
                                    : 'text-gray-800 border-transparent hover:bg-[#315B4F]/10 cursor-pointer'
                        }`}
                      >
                        <span className={`text-xs font-bold leading-none ${isDisabled && !isSoldOut ? 'line-through' : ''}`}>
                          {cell.day}
                        </span>

                        {isSoldOut ? (
                          <span className="text-[9px] font-bold leading-none text-rose-600">
                            {c.fullBadge}
                          </span>
                        ) : isClosed ? (
                          <span className="text-[9px] font-bold leading-none text-gray-400">
                            {c.legendClosed}
                          </span>
                        ) : !isDisabled ? (
                          <>
                            {displayPrice ? (
                              <span
                                className={`text-[9px] font-bold leading-none ${
                                  isSelected
                                    ? 'text-[#FFEC8C]'
                                    : avail?.seasonType === 'peak_season'
                                      ? 'text-rose-700'
                                      : avail?.seasonType === 'high_season'
                                        ? 'text-amber-700'
                                        : 'text-[#315B4F]'
                                }`}
                              >
                                {displayPrice}
                              </span>
                            ) : surcharge?.isSurcharge && !isSelected ? (
                              <span className="text-[9px] leading-none font-bold text-amber-700">+</span>
                            ) : (
                              <span className="h-[9px]" />
                            )}
                            {isLimited && avail?.remainingSlots !== null && (
                              <span
                                className={`text-[8px] font-bold leading-none ${
                                  isSelected ? 'text-white/90' : 'text-amber-700'
                                }`}
                              >
                                {avail.remainingSlots}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="h-[9px]" />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3 pt-3 border-t border-gray-100 text-[11px] text-gray-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded bg-[#315B4F]" /> {c.legendSelected}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded bg-amber-100 border border-amber-300" /> {c.legendSeasonal}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-bold text-rose-600">{c.fullBadge}</span> Sold Out
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="line-through text-gray-400">{c.legendClosed}</span> {c.closedDateLabel}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* SHARED / OPEN TRIP MODE — ONLY ACTIVE FUTURE BATCHES */
            availableBatches.length === 0 ? (
              <div className="rounded-xl bg-amber-50 border border-amber-200/80 p-5 text-center space-y-1.5">
                <Calendar className="w-6 h-6 text-amber-700 mx-auto" />
                <p className="text-sm font-bold text-amber-900">{l.noBatchesTitle}</p>
                <p className="text-xs text-amber-800 max-w-md mx-auto">{l.noBatchesSubtitle}</p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {availableBatches.map((batch) => {
                    const isSelected = batch.id === selectedBatchId;
                    const dateKey = String(batch.departureDate || '').slice(0, 10);
                    const avail = dateAvailabilityMap?.[dateKey];
                    const liveRemaining =
                      avail && avail.remainingSlots !== null ? avail.remainingSlots : batch.availableSeats;
                    const batchDisabled = Boolean(
                      avail && (avail.isClosed || avail.status === 'closed' || avail.status === 'sold_out' || liveRemaining <= 0)
                    );
                    const effPrice = avail && avail.effectivePriceWNI > 0 ? avail.effectivePriceWNI : batch.wniPriceIDR;

                    return (
                      <button
                        key={batch.id}
                        type="button"
                        disabled={batchDisabled}
                        onClick={() => {
                          if (batchDisabled) return;
                          onSelectBatch?.(batch.id);
                          onSelectDate(dateKey);
                        }}
                        className={`text-left p-4 rounded-xl border transition-all min-h-[76px] flex items-center justify-between gap-3 ${
                          batchDisabled
                            ? 'bg-gray-50 border-gray-200 text-gray-400 cursor-not-allowed opacity-70'
                            : isSelected
                              ? 'bg-[#315B4F] border-[#315B4F] text-white shadow-sm cursor-pointer'
                              : 'bg-white border-gray-200 hover:border-[#315B4F] text-gray-900 cursor-pointer'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className={`text-sm font-bold ${isSelected ? 'text-white' : batchDisabled ? 'text-gray-500' : 'text-gray-900'}`}>
                            {formatBookingDate(dateKey, language)}
                          </p>
                          <p className={`text-xs mt-0.5 tabular-nums ${isSelected ? 'text-[#FFEC8C]' : batchDisabled ? 'text-rose-500 font-semibold' : 'text-gray-500'}`}>
                            {batchDisabled
                              ? avail?.isClosed || avail?.status === 'closed'
                                ? c.closedDateLabel
                                : c.soldOutDateLabel
                              : c.seatsRemaining(liveRemaining, avail?.capacity ?? batch.quota)}
                          </p>
                          {effPrice && effPrice > 0 && !batchDisabled && (
                            <p className={`text-[11px] font-bold mt-1 tabular-nums ${isSelected ? 'text-white/95' : 'text-[#315B4F]'}`}>
                              {formatIDR(effPrice)}{c.perPerson}
                              {avail && avail.seasonType !== 'normal' ? ` · ${avail.seasonLabel}` : ''}
                            </p>
                          )}
                        </div>
                        <span
                          className={`text-xs font-bold whitespace-nowrap px-2.5 py-1 rounded-lg ${
                            batchDisabled
                              ? 'bg-gray-200 text-gray-500'
                              : isSelected
                                ? 'bg-[#FFEC8C] text-[#1A312A]'
                                : 'bg-[#F4F7F5] text-[#315B4F]'
                          }`}
                        >
                          {batchDisabled ? c.fullBadge : isSelected ? c.selectedBadge : c.chooseBadge}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Compact batch calendar indicator when > 4 batches */}
                {availableBatches.length > 4 && (
                  <div className="pt-3 border-t border-gray-100">
                    <div className="flex items-center justify-between mb-2">
                      <button
                        type="button"
                        onClick={goPrevMonth}
                        disabled={isPrevMonthDisabled}
                        aria-label={c.prevMonth}
                        className="w-9 h-9 rounded-lg border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 disabled:opacity-35 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-xs font-bold text-gray-800">
                        {c.months[calMonth.month]} {calMonth.year}
                      </span>
                      <button
                        type="button"
                        onClick={goNextMonth}
                        aria-label={c.nextMonth}
                        className="w-9 h-9 rounded-lg border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {c.weekdaysShort.map((w) => (
                        <div key={w} className="text-center text-[10px] font-semibold text-gray-400 py-1">{w}</div>
                      ))}
                      {calendarDays.map((cell, idx) => {
                        if (!cell.iso || !cell.day) return <div key={`b-empty-${idx}`} className="h-9" />;
                        const matched = batchByDate.get(cell.iso);
                        const isSelected = matched && matched.id === selectedBatchId;
                        return (
                          <button
                            key={cell.iso}
                            type="button"
                            disabled={!matched}
                            onClick={() => {
                              if (!matched) return;
                              onSelectBatch?.(matched.id);
                              onSelectDate(cell.iso!);
                            }}
                            className={`h-9 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                              isSelected
                                ? 'bg-[#315B4F] text-white cursor-pointer'
                                : matched
                                  ? 'bg-[#315B4F]/10 text-[#315B4F] hover:bg-[#315B4F]/20 cursor-pointer'
                                  : 'text-gray-300 cursor-not-allowed'
                            }`}
                          >
                            {cell.day}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )
          )}
        </div>

        {/* STEP 1B — CATEGORY & PARTICIPANTS */}
        <div
          className={`bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs transition-opacity ${
            hasSelectedDate ? 'opacity-100' : 'opacity-75'
          }`}
        >
          <div className="space-y-1 mb-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#315B4F]">
              {c.steps.stepOf4(1)}
            </p>
            <h2 className="text-lg sm:text-xl font-bold text-gray-900">
              {l.step2Title}
            </h2>
            <p className="text-xs sm:text-sm text-gray-500">
              {hasSelectedDate ? l.step2Hint : l.selectDateFirstPrompt}
            </p>
          </div>

          {!pricing.pricingPublished && (
            <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{l.publishedUnavailable}</span>
            </div>
          )}

          <div
            role="radiogroup"
            aria-label="Pilih kategori kewarganegaraan peserta"
            className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
          >
            {/* A. WNI RADIO CARD */}
            <div
              role="radio"
              aria-checked={isWniActive}
              aria-disabled={!hasSelectedDate}
              tabIndex={hasSelectedDate ? 0 : -1}
              data-testid="category-card-wni"
              onClick={() => handleRequestCategory('WNI')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleRequestCategory('WNI');
                }
              }}
              className={`rounded-xl border-2 p-4 flex flex-col justify-between gap-4 transition-all outline-none focus-visible:ring-2 focus-visible:ring-[#315B4F] ${
                !hasSelectedDate
                  ? 'border-gray-200 bg-gray-50/70 opacity-60 cursor-not-allowed'
                  : isWniActive
                    ? 'border-[#315B4F] bg-[#F6FAF8] shadow-xs cursor-pointer'
                    : isWnaActive
                      ? 'border-gray-200 bg-gray-50/80 opacity-55 hover:opacity-80 cursor-pointer'
                      : 'border-gray-200 bg-white hover:border-[#315B4F]/60 cursor-pointer'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start gap-3">
                  {/* Radio indicator */}
                  <span
                    className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                      isWniActive
                        ? 'border-[#315B4F] bg-white'
                        : 'border-gray-300 bg-white'
                    }`}
                  >
                    {isWniActive && <span className="w-2.5 h-2.5 rounded-full bg-[#315B4F]" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className={`text-sm font-bold ${isWniDisabled && isWnaActive ? 'text-gray-500' : 'text-gray-900'}`}>
                        {l.wniTitle}
                      </h3>
                      {isWniActive && (
                        <span className="text-[11px] font-bold text-[#315B4F] shrink-0">{c.activeBadge}</span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">{l.wniSubtitle}</p>
                  </div>
                </div>

                <div className="pl-8 pt-1">
                  {pricing.wniAvailable ? (
                    isWniActive && wniCount > 0 && pricing.wniUnitPriceIDR > 0 ? (
                      <div className="flex items-baseline gap-1">
                        <span className="text-base font-bold text-[#315B4F] tabular-nums">
                          {formatIDR(pricing.wniUnitPriceIDR)}
                        </span>
                        <span className="text-xs text-gray-500">{c.perPerson}</span>
                      </div>
                    ) : (
                      <p className="text-xs font-medium text-[#315B4F]">
                        {c.wniRateAvailable}
                      </p>
                    )
                  ) : (
                    <p className="text-xs font-semibold text-amber-700">{l.priceUnavailable}</p>
                  )}
                </div>
              </div>

              <div
                className={`space-y-3 pt-3 border-t border-gray-200/70 ${
                  !isWniActive ? 'pointer-events-none select-none' : ''
                }`}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label={c.decreaseWni}
                    disabled={!isWniActive || wniCount <= 0 || !hasSelectedDate}
                    onClick={() => onChangeWniCount(Math.max(0, wniCount - 1))}
                    className="w-11 h-11 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center text-gray-800 cursor-pointer transition-colors"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span
                    className={`text-lg font-bold tabular-nums min-w-[2.5rem] text-center ${
                      isWniActive ? 'text-gray-900' : 'text-gray-400'
                    }`}
                    data-testid="wni-count-value"
                  >
                    {isWniActive ? wniCount : 0}
                  </span>
                  <button
                    type="button"
                    aria-label={c.increaseWni}
                    disabled={!canIncrementWni}
                    onClick={() => {
                      if (!isWniActive) return;
                      onChangeWnaCount(0);
                      onChangeWniCount(Math.min(wniRemainingCapacity, wniCount + 1));
                    }}
                    className="w-11 h-11 rounded-xl bg-[#315B4F] hover:bg-[#24453c] disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed flex items-center justify-center text-white cursor-pointer transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-500">
                    {isWnaActive ? c.inactiveSwitchHint : c.totalWni}
                  </span>
                  <span className={`font-bold tabular-nums ${isWniActive ? 'text-gray-900' : 'text-gray-400'}`} data-testid="wni-subtotal-value">
                    {isWniActive && wniCount > 0 && pricing.wniAvailable ? formatIDR(pricing.wniSubtotalIDR) : formatIDR(0)}
                  </span>
                </div>
              </div>
            </div>

            {/* B. WNA RADIO CARD */}
            <div
              role="radio"
              aria-checked={isWnaActive}
              aria-disabled={!hasSelectedDate}
              tabIndex={hasSelectedDate ? 0 : -1}
              data-testid="category-card-wna"
              onClick={() => handleRequestCategory('WNA')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleRequestCategory('WNA');
                }
              }}
              className={`rounded-xl border-2 p-4 flex flex-col justify-between gap-4 transition-all outline-none focus-visible:ring-2 focus-visible:ring-[#315B4F] ${
                !hasSelectedDate
                  ? 'border-gray-200 bg-gray-50/70 opacity-60 cursor-not-allowed'
                  : isWnaActive
                    ? 'border-[#315B4F] bg-[#F6FAF8] shadow-xs cursor-pointer'
                    : isWniActive
                      ? 'border-gray-200 bg-gray-50/80 opacity-55 hover:opacity-80 cursor-pointer'
                      : 'border-gray-200 bg-white hover:border-[#315B4F]/60 cursor-pointer'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start gap-3">
                  {/* Radio indicator */}
                  <span
                    className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                      isWnaActive
                        ? 'border-[#315B4F] bg-white'
                        : 'border-gray-300 bg-white'
                    }`}
                  >
                    {isWnaActive && <span className="w-2.5 h-2.5 rounded-full bg-[#315B4F]" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className={`text-sm font-bold ${isWnaDisabled && isWniActive ? 'text-gray-500' : 'text-gray-900'}`}>
                        {l.wnaTitle}
                      </h3>
                      {isWnaActive && (
                        <span className="text-[11px] font-bold text-[#315B4F] shrink-0">{c.activeBadge}</span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">{l.wnaSubtitle}</p>
                  </div>
                </div>

                <div className="pl-8 pt-1">
                  {pricing.wnaAvailable ? (
                    isWnaActive && wnaCount > 0 && pricing.wnaUnitPriceIDR > 0 ? (
                      <div className="flex items-baseline gap-1">
                        <span className="text-base font-bold text-[#315B4F] tabular-nums">
                          {formatIDR(pricing.wnaUnitPriceIDR)}
                        </span>
                        <span className="text-xs text-gray-500">{c.perPerson}</span>
                      </div>
                    ) : (
                      <p className="text-xs font-medium text-[#315B4F]">
                        {c.wnaRateAvailable}
                      </p>
                    )
                  ) : (
                    <p className="text-xs font-semibold text-amber-700">{l.priceUnavailable}</p>
                  )}
                </div>
              </div>

              <div
                className={`space-y-3 pt-3 border-t border-gray-200/70 ${
                  !isWnaActive ? 'pointer-events-none select-none' : ''
                }`}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label={c.decreaseWna}
                    disabled={!isWnaActive || wnaCount <= 0 || !hasSelectedDate}
                    onClick={() => onChangeWnaCount(Math.max(0, wnaCount - 1))}
                    className="w-11 h-11 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center text-gray-800 cursor-pointer transition-colors"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span
                    className={`text-lg font-bold tabular-nums min-w-[2.5rem] text-center ${
                      isWnaActive ? 'text-gray-900' : 'text-gray-400'
                    }`}
                    data-testid="wna-count-value"
                  >
                    {isWnaActive ? wnaCount : 0}
                  </span>
                  <button
                    type="button"
                    aria-label={c.increaseWna}
                    disabled={!canIncrementWna}
                    onClick={() => {
                      if (!isWnaActive) return;
                      onChangeWniCount(0);
                      onChangeWnaCount(Math.min(wnaRemainingCapacity, wnaCount + 1));
                    }}
                    className="w-11 h-11 rounded-xl bg-[#315B4F] hover:bg-[#24453c] disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed flex items-center justify-center text-white cursor-pointer transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-500">
                    {isWniActive ? c.inactiveSwitchHint : c.totalWna}
                  </span>
                  <span className={`font-bold tabular-nums ${isWnaActive ? 'text-gray-900' : 'text-gray-400'}`} data-testid="wna-subtotal-value">
                    {isWnaActive && wnaCount > 0 && pricing.wnaAvailable ? formatIDR(pricing.wnaSubtotalIDR) : formatIDR(0)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Optional WNA Contact Channel Selection (only shown when WNA active & selected) */}
          {isWnaActive && wnaCount > 0 && pricing.wnaAvailable && (
            <div className="mt-4 pt-4 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span className="text-xs font-medium text-gray-600">
                {c.wnaChannelLabel}
              </span>
              <div className="inline-flex rounded-xl border border-gray-200 p-0.5 bg-gray-50">
                <button
                  type="button"
                  onClick={() => onChangeWnaRegion('WNA_EUROPE')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    wnaRegion === 'WNA_EUROPE'
                      ? 'bg-[#315B4F] text-white'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  {c.wnaChannelIntl}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeWnaRegion('WNA_CHINA')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    wnaRegion === 'WNA_CHINA'
                      ? 'bg-[#315B4F] text-white'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  {c.wnaChannelChina}
                </button>
              </div>
            </div>
          )}

          {/* Alternative Vehicle Selector (shown whenever >1 confirmed vehicle matches pax & category) */}
          {hasSelectedDate &&
            totalPax > 0 &&
            pricing.availableVehicleOptions &&
            pricing.availableVehicleOptions.length > 1 &&
            onSelectVehicleRuleId && (
              <div
                id="booking-vehicle-selector"
                className="mt-5 pt-5 border-t border-gray-100 space-y-3"
              >
                <div className="space-y-0.5">
                  <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <Car className="w-4 h-4 text-[#315B4F]" />
                    <span>{c.chooseVehicleTitle}</span>
                  </h3>
                  <p className="text-xs text-gray-500">
                    {c.chooseVehicleHint(totalPax, isWniActive ? 'WNI' : 'WNA', pricing.availableVehicleOptions.length)}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {pricing.availableVehicleOptions.map((opt) => {
                    const activeId = pricing.selectedVehicleRuleId || selectedVehicleRuleId;
                    const isChosen = activeId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onSelectVehicleRuleId(opt.id)}
                        data-testid={`vehicle-option-${opt.id}`}
                        className={`text-left p-4 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between gap-2.5 ${
                          isChosen
                            ? 'border-[#315B4F] bg-[#F6FAF8] shadow-xs'
                            : 'border-gray-200 bg-white hover:border-[#315B4F]/60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                isChosen ? 'border-[#315B4F] bg-white' : 'border-gray-300 bg-white'
                              }`}
                            >
                              {isChosen && <span className="w-2 h-2 rounded-full bg-[#315B4F]" />}
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-gray-900 truncate">{opt.name}</p>
                              <p className="text-[11px] text-gray-500">
                                {c.vehicleCapacity(opt.minPax, opt.maxPax)}
                              </p>
                            </div>
                          </div>
                          {isChosen && (
                            <span className="text-[11px] font-bold text-[#315B4F] shrink-0">{c.selectedBadge}</span>
                          )}
                        </div>
                        <div className="pl-6 pt-2 border-t border-gray-200/70 flex items-baseline justify-between gap-2">
                          <span className="text-sm font-bold text-[#315B4F] tabular-nums">
                            {formatIDR(opt.totalSellingIDR)}
                          </span>
                          <span className="text-[11px] text-gray-500 tabular-nums">
                            {formatIDR(opt.pricePerPersonIDR)} {c.perPerson}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

          {mode === 'shared' && activeBatch && (
            <p className="mt-3 text-xs text-gray-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#315B4F]" />
              {c.maxBatchRemaining(activeBatch.availableSeats)}
            </p>
          )}
        </div>

        {/* Full tour detail sections stay in the left column so the summary remains sticky beside them */}
        {children}
      </div>

      {/* Right Column: Sticky Floating Tour & Booking Summary (Desktop) */}
      <aside
        id="booking-summary-card"
        aria-label="Ringkasan Tour dan Harga Booking"
        className="scroll-mt-28 lg:col-span-5 xl:col-span-4 lg:self-start lg:sticky lg:top-24 min-w-0"
      >
        <div className="bg-white rounded-2xl border border-[#E2E8E5] shadow-sm overflow-hidden lg:max-h-[calc(100vh-7rem)] flex flex-col">
          {/* Natural green top hairline accent matching Smart Journey identity */}
          <div className="h-1 w-full bg-[#315B4F] shrink-0" aria-hidden="true" />

          <div className="p-5 sm:p-6 space-y-4 overflow-y-auto overscroll-contain">
            {tourMeta && (
              <div className="pb-4 border-b border-gray-100 space-y-3">
                <div className="flex items-start gap-3">
                  {tourMeta.image && !summaryImgFailed ? (
                    <img
                      src={tourMeta.image}
                      alt={tourMeta.name}
                      referrerPolicy="no-referrer"
                      onError={() => setSummaryImgFailed(true)}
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
                    <p className="text-[11px] font-medium text-[#315B4F] truncate">
                      {[tourMeta.category, tourMeta.duration].filter(Boolean).join(' · ') || 'Ringkasan Tour'}
                    </p>
                    <h3 className="text-sm font-bold text-gray-900 leading-snug line-clamp-2">
                      {tourMeta.name}
                    </h3>
                    {tourMeta.location && (
                      <p className="text-[11px] text-gray-500 truncate">{tourMeta.location}</p>
                    )}
                  </div>
                </div>

                {(tourMeta.wniStartingPriceFormatted || tourMeta.wnaStartingPriceFormatted) && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-gray-100">
                    {tourMeta.wniStartingPriceFormatted && (
                      <div className="min-w-0">
                        <p className="text-[10px] font-medium text-gray-500">{c.startWni}</p>
                        <p className="text-xs font-bold text-[#315B4F] tabular-nums truncate">
                          {tourMeta.wniStartingPriceFormatted}
                        </p>
                      </div>
                    )}
                    {tourMeta.wnaStartingPriceFormatted && (
                      <div className="min-w-0">
                        <p className="text-[10px] font-medium text-gray-500">{c.startWna}</p>
                        <p className="text-xs font-bold text-[#315B4F] tabular-nums truncate">
                          {tourMeta.wnaStartingPriceFormatted}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {Array.isArray(tourMeta.highlights) && tourMeta.highlights.length > 0 && (
                  <ul className="space-y-1.5 pt-2 border-t border-gray-100">
                    {tourMeta.highlights.slice(0, 3).map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-xs text-gray-600 leading-snug">
                        <Check className="w-3.5 h-3.5 text-[#315B4F] shrink-0 mt-0.5" />
                        <span className="line-clamp-2">{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="pb-3 border-b border-gray-100">
              <h2 className="text-base sm:text-lg font-bold text-gray-900">
                {l.step3Title}
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {c.summarySubtitle}
              </p>
            </div>

          <dl className="space-y-2.5 text-sm">
            <div className="flex items-start justify-between gap-3">
              <dt className="text-gray-500 shrink-0">{c.summaryDate}</dt>
              <dd className="font-semibold text-gray-900 text-right">
                {hasSelectedDate
                  ? formatBookingDate(mode === 'shared' ? (activeBatch?.departureDate || selectedDate) : selectedDate, language)
                  : c.notSelected}
              </dd>
            </div>

            {pricing.seasonalPricing?.isSeasonalOverride ? (
              <div className="flex items-center gap-1.5 text-xs text-[#315B4F] bg-[#F4F7F5] border border-[#315B4F]/20 rounded-lg px-2.5 py-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>{c.summarySeasonalActive(pricing.seasonalPricing.seasonLabel)}</span>
              </div>
            ) : selectedDateAvailability && selectedDateAvailability.seasonType !== 'normal' ? (
              <div className="flex items-center gap-1.5 text-xs text-[#315B4F] bg-[#F4F7F5] border border-[#315B4F]/20 rounded-lg px-2.5 py-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>{c.summarySeasonalActive(selectedDateAvailability.seasonLabel)}</span>
              </div>
            ) : selectedDateInfo?.isSurcharge ? (
              <div className="flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {c.summaryWeekendSurcharge(selectedDateInfo.label || c.legendSeasonal, Math.round((selectedDateInfo.multiplier - 1) * 100))}
                </span>
              </div>
            ) : null}

            {hasSelectedDate && selectedDateRemaining !== null && !isSelectedDateBlocked && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-gray-500">{c.summaryRemaining}</span>
                <span
                  className={`font-bold tabular-nums ${
                    selectedDateRemaining <= 2 ? 'text-amber-700' : 'text-[#315B4F]'
                  }`}
                >
                  {c.availabilityRemaining(selectedDateRemaining, effectiveQuotaUnit === 'per_participant' ? 'seat' : 'slot')}
                </span>
              </div>
            )}

            {hasSelectedDate && isSelectedDateBlocked && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 font-semibold">
                {c.summaryDateBlocked}
              </div>
            )}

            <div className="pt-2 border-t border-gray-100 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-gray-500">{c.summaryCategory}</dt>
                <dd className="font-semibold text-gray-900 text-right">
                  {isWniActive ? 'WNI' : isWnaActive ? 'WNA' : c.notSelected}
                </dd>
              </div>

              {isWniActive && (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-gray-600">
                    WNI ({wniCount} pax)
                    {wniCount > 0 && pricing.wniAvailable && pricing.wniUnitPriceIDR > 0 && (
                      <span className="block text-[11px] text-gray-400 tabular-nums">
                        {wniCount} × {formatIDR(pricing.wniUnitPriceIDR)}
                      </span>
                    )}
                  </dt>
                  <dd className="font-semibold text-gray-900 tabular-nums whitespace-nowrap">
                    {wniCount > 0 && !pricing.wniAvailable
                      ? l.priceUnavailable
                      : formatIDR(pricing.wniSubtotalIDR)}
                  </dd>
                </div>
              )}

              {isWnaActive && (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-gray-600">
                    WNA ({wnaCount} pax)
                    {wnaCount > 0 && pricing.wnaAvailable && pricing.wnaUnitPriceIDR > 0 && (
                      <span className="block text-[11px] text-gray-400 tabular-nums">
                        {wnaCount} × {formatIDR(pricing.wnaUnitPriceIDR)}
                      </span>
                    )}
                  </dt>
                  <dd className="font-semibold text-gray-900 tabular-nums whitespace-nowrap">
                    {wnaCount > 0 && !pricing.wnaAvailable
                      ? l.priceUnavailable
                      : formatIDR(pricing.wnaSubtotalIDR)}
                  </dd>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
              <span>{c.summaryTotalParticipants}</span>
              <span className="font-semibold text-gray-800 tabular-nums">{totalPax} {c.paxUnit}</span>
            </div>

            {(pricing.selectedVehicleName || pricing.requiresVehicleSelection) && totalPax > 0 && (
              <div className="flex items-center justify-between text-xs text-gray-500 gap-2">
                <span>{c.summaryVehicle}</span>
                <span className={`font-semibold text-right ${pricing.requiresVehicleSelection ? 'text-amber-700' : 'text-gray-900'}`}>
                  {pricing.requiresVehicleSelection
                    ? c.summaryVehicleUnselected
                    : pricing.selectedVehicleName}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-gray-500">
              <span>{c.summaryPriceStatus}</span>
              <span className={`font-semibold ${pricing.pricingPublished && !hasInvalidSelectedCategory && !pricingError && !pricing.requiresVehicleSelection ? 'text-[#315B4F]' : 'text-amber-700'}`}>
                {isPricingLoading
                  ? c.summaryCalculating
                  : pricingError
                    ? c.summaryRateLoadError
                    : pricing.requiresVehicleSelection
                      ? c.summaryWaitingVehicle
                      : !pricing.pricingPublished
                        ? c.summaryUnpublished
                        : hasInvalidSelectedCategory
                          ? c.summaryCategoryUnavailable
                          : c.summaryAvailable}
              </span>
            </div>
          </dl>

          <div className="pt-3 border-t border-gray-200 flex items-baseline justify-between gap-3">
            <span className="text-sm font-bold text-gray-900">{l.totalBookingLabel}</span>
            <span className="text-xl sm:text-2xl font-bold text-[#315B4F] tabular-nums" data-testid="total-booking-value">
              {isPricingLoading
                ? c.summaryCalculating
                : pricing.requiresVehicleSelection
                  ? c.chooseVehicleTitle
                  : pricing.totalPriceIDR > 0
                    ? formatIDR(pricing.totalPriceIDR)
                    : formatIDR(0)}
            </span>
          </div>

          {pricingError && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
              {pricingError}
            </div>
          )}

          {!hasSelectedDate && (
            <p className="text-xs text-gray-500">{l.selectDateFirstPrompt}</p>
          )}
          {hasSelectedDate && totalPax === 0 && (
            <p className="text-xs text-gray-500">{l.selectGuestPrompt}</p>
          )}
          {hasSelectedDate && totalPax > 0 && pricing.requiresVehicleSelection && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 flex items-start gap-2">
              <Info className="w-4 h-4 text-[#315B4F] shrink-0 mt-0.5" />
              <span>{c.summarySelectVehiclePrompt}</span>
            </div>
          )}
          {hasSelectedDate && pricing.unavailableReasons.length > 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-1">
              {pricing.unavailableReasons.map((reason) => (
                <p key={reason}>{reason}</p>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={onProceed}
            disabled={!canProceed}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#FFEC8C] hover:bg-[#f5df70] disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed text-[#1A312A] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
          >
            <span>{l.proceedButtonLabel}</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>

          <p className="text-[11px] text-gray-400 text-center">
            {c.summaryServerVerifyNote}
          </p>
          </div>
        </div>
      </aside>

      {/* In-app Confirmation Modal when switching WNI <-> WNA with existing count */}
      {pendingSwitch && (
        <div
          className="fixed inset-0 z-[180] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="switch-category-modal-title"
          onClick={() => setPendingSwitch(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-[#E2E8E5] shadow-xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="switch-category-modal-title" className="text-base font-bold text-gray-900">
                    {c.switchModalTitle}
                  </h3>
                  <p className="text-xs sm:text-sm text-gray-600 mt-1 leading-relaxed">
                    {c.switchModalBody(pendingSwitch.from, pendingSwitch.to, pendingSwitch.previousCount)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label={c.stickyClose}
                onClick={() => setPendingSwitch(null)}
                className="w-8 h-8 rounded-lg hover:bg-gray-100 flex items-center justify-center text-gray-500 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                data-testid="cancel-switch-category"
                onClick={() => setPendingSwitch(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-gray-300 text-xs sm:text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                {c.switchModalCancel}
              </button>
              <button
                type="button"
                data-testid="confirm-switch-category"
                onClick={() => applyCategorySwitch(pendingSwitch.to)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#315B4F] hover:bg-[#24453c] text-white text-xs sm:text-sm font-bold cursor-pointer"
              >
                {c.switchModalConfirm(pendingSwitch.to)}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
