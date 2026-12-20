import React, { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  AlertCircle,
  CheckCircle2,
  Users,
  ArrowRight,
  Info
} from 'lucide-react';
import type { MixedTourPricingResult } from '../../utils/pricingUtils';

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
    tierTableTitle: string;
    tierTableNote: string;
    totalBookingLabel: string;
    proceedButtonLabel: string;
    selectDateFirstPrompt: string;
    selectGuestPrompt: string;
  }>;
  onProceed: () => void;
  isProceedDisabled?: boolean;
}

const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const WEEKDAY_LABELS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function getTodayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateReadableID(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || 'Belum dipilih';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dayName = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][dt.getDay()];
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
  wniCount,
  wnaCount,
  onChangeWniCount,
  onChangeWnaCount,
  maxPax = 50,
  wnaRegion,
  onChangeWnaRegion,
  pricing,
  formatIDR,
  labels,
  onProceed,
  isProceedDisabled = false
}) => {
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
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const batchByDate = useMemo(() => {
    const map = new Map<string, SelectableBatchOption>();
    availableBatches.forEach((b) => {
      const key = String(b.departureDate || '').slice(0, 10);
      if (key && !map.has(key)) map.set(key, b);
    });
    return map;
  }, [availableBatches]);

  const effectiveMaxPax = mode === 'shared'
    ? Math.max(0, Number(activeBatch?.availableSeats || 0))
    : Math.max(1, maxPax);

  const totalPax = wniCount + wnaCount;
  const hasSelectedDate = mode === 'shared' ? Boolean(activeBatch) : Boolean(selectedDate);
  const wniRemainingCapacity = Math.max(0, effectiveMaxPax - wnaCount);
  const wnaRemainingCapacity = Math.max(0, effectiveMaxPax - wniCount);

  const canIncrementWni = hasSelectedDate && pricing.wniAvailable && wniCount < wniRemainingCapacity;
  const canIncrementWna = hasSelectedDate && pricing.wnaAvailable && wnaCount < wnaRemainingCapacity;

  const hasInvalidSelectedCategory =
    (wniCount > 0 && !pricing.wniAvailable) ||
    (wnaCount > 0 && !pricing.wnaAvailable);

  const canProceed =
    hasSelectedDate &&
    totalPax > 0 &&
    pricing.totalPriceIDR > 0 &&
    !hasInvalidSelectedCategory &&
    !isProceedDisabled;

  // Build calendar cells
  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(calMonth.year, calMonth.month, 1).getDay();
    const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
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
    const now = new Date();
    return calMonth.year < now.getFullYear() || (calMonth.year === now.getFullYear() && calMonth.month <= now.getMonth());
  })();

  const l = {
    step1Title: labels?.step1Title || 'Pilih Tanggal Perjalanan',
    step1HintPrivate: labels?.step1HintPrivate || 'Pilih tanggal keberangkatan yang Anda inginkan sebelum mengatur jumlah peserta.',
    step1HintShared: labels?.step1HintShared || 'Pilih jadwal batch keberangkatan aktif yang tersedia dari Smart Journey.',
    step2Title: labels?.step2Title || 'Pilih Jumlah Peserta (WNI & WNA)',
    step2Hint: labels?.step2Hint || 'Jumlah peserta WNI dan WNA dihitung terpisah sesuai tarif resmi yang berlaku.',
    step3Title: labels?.step3Title || 'Ringkasan Harga Booking',
    wniTitle: labels?.wniTitle || 'Warga Negara Indonesia (WNI)',
    wniSubtitle: labels?.wniSubtitle || 'Pemegang KTP / Paspor Indonesia',
    wnaTitle: labels?.wnaTitle || 'Foreign Nationals (WNA)',
    wnaSubtitle: labels?.wnaSubtitle || 'Wisatawan mancanegara / Foreign passport',
    priceUnavailable: labels?.priceUnavailable || 'Harga belum tersedia',
    publishedUnavailable: labels?.publishedUnavailable || 'Harga publik untuk paket ini belum dipublikasikan oleh Admin. Silakan hubungi tim kami untuk informasi ketersediaan.',
    noBatchesTitle: labels?.noBatchesTitle || 'Belum Ada Jadwal Keberangkatan Tersedia',
    noBatchesSubtitle: labels?.noBatchesSubtitle || 'Seluruh jadwal batch sedang penuh atau belum dibuka oleh tim Admin. Silakan cek kembali nanti atau hubungi kami.',
    tierTableTitle: labels?.tierTableTitle || 'Daftar Harga Bertingkat (Publik)',
    tierTableNote: labels?.tierTableNote || 'Harga per orang otomatis menyesuaikan total jumlah peserta pada pesanan Anda.',
    totalBookingLabel: labels?.totalBookingLabel || 'Total Booking',
    proceedButtonLabel: labels?.proceedButtonLabel || 'Lanjutkan Pemesanan',
    selectDateFirstPrompt: labels?.selectDateFirstPrompt || 'Pilih tanggal perjalanan terlebih dahulu untuk mengaktifkan pilihan peserta.',
    selectGuestPrompt: labels?.selectGuestPrompt || 'Tambahkan minimal 1 peserta (WNI atau WNA) untuk melanjutkan.'
  };

  const selectedDateInfo = mode === 'private' && selectedDate && isDatePeakOrWeekend
    ? isDatePeakOrWeekend(selectedDate)
    : null;

  return (
    <section
      id="booking-section"
      className="scroll-mt-24 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
    >
      {/* Left Column: Step 1 (Date) + Step 2 (WNI & WNA) + Tier Table */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-5">
        {/* LANGKAH 1 — PILIH TANGGAL */}
        <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#315B4F]">
                Langkah 1 dari 2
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
                <span className="hidden sm:inline">Dipilih</span>
              </span>
            )}
          </div>

          {mode === 'private' ? (
            <div className="space-y-4">
              {/* Direct Native Date Input for fast mobile entry */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pb-4 border-b border-gray-100">
                <label htmlFor="sj-booking-date-input" className="text-xs font-semibold text-gray-700 whitespace-nowrap">
                  Input Cepat Tanggal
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
                      if (!val) {
                        onSelectDate('');
                        return;
                      }
                      if (val < todayIso) return;
                      if (isDateBlackedOut?.(val)) return;
                      onSelectDate(val);
                      const [y, m] = val.split('-').map(Number);
                      setCalMonth({ year: y, month: m - 1 });
                    }}
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-gray-300 text-sm font-medium text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F] tabular-nums"
                  />
                </div>
                {selectedDate && (
                  <span className="text-xs font-semibold text-[#315B4F]">
                    {formatDateReadableID(selectedDate)}
                  </span>
                )}
              </div>

              {/* Modern Month Calendar */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <button
                    type="button"
                    onClick={goPrevMonth}
                    disabled={isPrevMonthDisabled}
                    aria-label="Bulan sebelumnya"
                    className="w-10 h-10 rounded-xl border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <h3 className="text-sm font-bold text-gray-900">
                    {MONTH_NAMES_ID[calMonth.month]} {calMonth.year}
                  </h3>
                  <button
                    type="button"
                    onClick={goNextMonth}
                    aria-label="Bulan berikutnya"
                    className="w-10 h-10 rounded-xl border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 cursor-pointer transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 mb-1">
                  {WEEKDAY_LABELS_ID.map((w) => (
                    <div key={w} className="text-center text-[11px] font-semibold text-gray-500 py-1">
                      {w}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {calendarDays.map((cell, idx) => {
                    if (!cell.iso || !cell.day) {
                      return <div key={`empty-${idx}`} className="h-11" />;
                    }
                    const isPast = cell.iso < todayIso;
                    const isBlackout = Boolean(isDateBlackedOut?.(cell.iso));
                    const isDisabled = isPast || isBlackout;
                    const isSelected = selectedDate === cell.iso;
                    const surcharge = !isDisabled ? isDatePeakOrWeekend?.(cell.iso) : null;

                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => onSelectDate(cell.iso!)}
                        className={`relative h-11 rounded-xl text-xs sm:text-sm font-semibold transition-all tabular-nums flex flex-col items-center justify-center ${
                          isSelected
                            ? 'bg-[#315B4F] text-white shadow-xs cursor-pointer'
                            : isDisabled
                              ? 'text-gray-300 bg-gray-50/70 line-through cursor-not-allowed'
                              : 'text-gray-800 hover:bg-[#315B4F]/10 cursor-pointer'
                        }`}
                      >
                        <span>{cell.day}</span>
                        {!isSelected && surcharge?.isSurcharge && (
                          <span className="text-[9px] leading-none font-bold text-amber-700">
                            +
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3 pt-3 border-t border-gray-100 text-[11px] text-gray-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded bg-[#315B4F]" /> Tanggal dipilih
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-bold text-amber-700">+</span> Akhir pekan / Peak season
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="line-through text-gray-400">12</span> Tidak tersedia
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
                    return (
                      <button
                        key={batch.id}
                        type="button"
                        onClick={() => {
                          onSelectBatch?.(batch.id);
                          onSelectDate(dateKey);
                        }}
                        className={`text-left p-4 rounded-xl border transition-all cursor-pointer min-h-[72px] flex items-center justify-between gap-3 ${
                          isSelected
                            ? 'bg-[#315B4F] border-[#315B4F] text-white shadow-sm'
                            : 'bg-white border-gray-200 hover:border-[#315B4F] text-gray-900'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className={`text-sm font-bold ${isSelected ? 'text-white' : 'text-gray-900'}`}>
                            {formatDateReadableID(dateKey)}
                          </p>
                          <p className={`text-xs mt-0.5 tabular-nums ${isSelected ? 'text-[#FFEC8C]' : 'text-gray-500'}`}>
                            Sisa {batch.availableSeats} dari {batch.quota} kursi
                          </p>
                        </div>
                        <span
                          className={`text-xs font-bold whitespace-nowrap px-2.5 py-1 rounded-lg ${
                            isSelected ? 'bg-[#FFEC8C] text-[#1A312A]' : 'bg-[#F4F7F5] text-[#315B4F]'
                          }`}
                        >
                          {isSelected ? 'Dipilih' : 'Pilih'}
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
                        aria-label="Bulan sebelumnya"
                        className="w-9 h-9 rounded-lg border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 disabled:opacity-35 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-xs font-bold text-gray-800">
                        {MONTH_NAMES_ID[calMonth.month]} {calMonth.year}
                      </span>
                      <button
                        type="button"
                        onClick={goNextMonth}
                        aria-label="Bulan berikutnya"
                        className="w-9 h-9 rounded-lg border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {WEEKDAY_LABELS_ID.map((w) => (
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

        {/* LANGKAH 2 — PILIH JUMLAH PESERTA WNI & WNA */}
        <div
          className={`bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs transition-opacity ${
            hasSelectedDate ? 'opacity-100' : 'opacity-75'
          }`}
        >
          <div className="space-y-1 mb-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#315B4F]">
              Langkah 2 dari 2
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* A. WNI CARD */}
            <div
              className={`rounded-xl border p-4 flex flex-col justify-between gap-4 transition-colors ${
                wniCount > 0
                  ? 'border-[#315B4F] bg-[#F6FAF8]'
                  : 'border-gray-200 bg-white'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-gray-900">{l.wniTitle}</h3>
                    <p className="text-xs text-gray-500">{l.wniSubtitle}</p>
                  </div>
                </div>
                <div className="pt-2">
                  {pricing.wniAvailable ? (
                    <div className="flex items-baseline gap-1">
                      <span className="text-base font-bold text-[#315B4F] tabular-nums">
                        {formatIDR(pricing.wniUnitPriceIDR)}
                      </span>
                      <span className="text-xs text-gray-500">/orang</span>
                    </div>
                  ) : (
                    <p className="text-xs font-semibold text-amber-700">{l.priceUnavailable}</p>
                  )}
                </div>
              </div>

              <div className="space-y-3 pt-3 border-t border-gray-200/70">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label="Kurangi peserta WNI"
                    disabled={wniCount <= 0 || !hasSelectedDate}
                    onClick={() => onChangeWniCount(Math.max(0, wniCount - 1))}
                    className="w-11 h-11 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center text-gray-800 cursor-pointer transition-colors"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span
                    className="text-lg font-bold text-gray-900 tabular-nums min-w-[2.5rem] text-center"
                    data-testid="wni-count-value"
                  >
                    {wniCount}
                  </span>
                  <button
                    type="button"
                    aria-label="Tambah peserta WNI"
                    disabled={!canIncrementWni}
                    onClick={() => onChangeWniCount(Math.min(wniRemainingCapacity, wniCount + 1))}
                    className="w-11 h-11 rounded-xl bg-[#315B4F] hover:bg-[#24453c] disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed flex items-center justify-center text-white cursor-pointer transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-500">Total WNI</span>
                  <span className="font-bold text-gray-900 tabular-nums" data-testid="wni-subtotal-value">
                    {wniCount > 0 && pricing.wniAvailable ? formatIDR(pricing.wniSubtotalIDR) : formatIDR(0)}
                  </span>
                </div>
              </div>
            </div>

            {/* B. WNA CARD */}
            <div
              className={`rounded-xl border p-4 flex flex-col justify-between gap-4 transition-colors ${
                wnaCount > 0
                  ? 'border-[#315B4F] bg-[#F6FAF8]'
                  : 'border-gray-200 bg-white'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-gray-900">{l.wnaTitle}</h3>
                    <p className="text-xs text-gray-500">{l.wnaSubtitle}</p>
                  </div>
                </div>
                <div className="pt-2">
                  {pricing.wnaAvailable ? (
                    <div className="flex items-baseline gap-1">
                      <span className="text-base font-bold text-[#315B4F] tabular-nums">
                        {formatIDR(pricing.wnaUnitPriceIDR)}
                      </span>
                      <span className="text-xs text-gray-500">/orang</span>
                    </div>
                  ) : (
                    <p className="text-xs font-semibold text-amber-700">{l.priceUnavailable}</p>
                  )}
                </div>
              </div>

              <div className="space-y-3 pt-3 border-t border-gray-200/70">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label="Kurangi peserta WNA"
                    disabled={wnaCount <= 0 || !hasSelectedDate}
                    onClick={() => onChangeWnaCount(Math.max(0, wnaCount - 1))}
                    className="w-11 h-11 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center text-gray-800 cursor-pointer transition-colors"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span
                    className="text-lg font-bold text-gray-900 tabular-nums min-w-[2.5rem] text-center"
                    data-testid="wna-count-value"
                  >
                    {wnaCount}
                  </span>
                  <button
                    type="button"
                    aria-label="Tambah peserta WNA"
                    disabled={!canIncrementWna}
                    onClick={() => onChangeWnaCount(Math.min(wnaRemainingCapacity, wnaCount + 1))}
                    className="w-11 h-11 rounded-xl bg-[#315B4F] hover:bg-[#24453c] disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed flex items-center justify-center text-white cursor-pointer transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-500">Total WNA</span>
                  <span className="font-bold text-gray-900 tabular-nums" data-testid="wna-subtotal-value">
                    {wnaCount > 0 && pricing.wnaAvailable ? formatIDR(pricing.wnaSubtotalIDR) : formatIDR(0)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Optional WNA Contact Channel Selection (only shown when WNA selected) */}
          {wnaCount > 0 && pricing.wnaAvailable && (
            <div className="mt-4 pt-4 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span className="text-xs font-medium text-gray-600">
                Asal / kanal komunikasi peserta WNA:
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
                  International (WhatsApp)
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
                  China (WeChat / RED)
                </button>
              </div>
            </div>
          )}

          {mode === 'shared' && activeBatch && (
            <p className="mt-3 text-xs text-gray-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#315B4F]" />
              Maksimal {activeBatch.availableSeats} peserta tersisa pada jadwal batch ini.
            </p>
          )}
        </div>

        {/* PUBLIC TIERED PRICING PREVIEW (ONLY selling prices — NEVER HPP/margin) */}
        {pricing.hasTieredPricing && pricing.tierPreview.length > 0 && (
          <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-3">
              <h3 className="text-sm sm:text-base font-bold text-gray-900">
                {l.tierTableTitle}
              </h3>
              {pricing.matchedTierLabel && totalPax > 0 && (
                <span className="text-xs font-semibold text-[#315B4F]">
                  Tingkat aktif: {pricing.matchedTierLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-gray-500 mb-3">{l.tierTableNote}</p>

            <div className="overflow-x-auto -mx-2 px-2">
              <table className="w-full text-xs sm:text-sm border-collapse min-w-[300px]">
                <thead>
                  <tr className="border-b border-gray-200 text-left text-gray-500">
                    <th className="py-2 pr-3 font-semibold">Jumlah Peserta</th>
                    <th className="py-2 px-3 font-semibold text-right">Harga WNI / pax</th>
                    <th className="py-2 pl-3 font-semibold text-right">Harga WNA / pax</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {pricing.tierPreview.map((tier) => (
                    <tr
                      key={tier.label}
                      className={tier.isActive ? 'bg-[#315B4F]/10 font-bold text-[#1A312A]' : 'text-gray-700'}
                    >
                      <td className="py-2.5 pr-3 whitespace-nowrap">{tier.label}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                        {tier.wniPerPaxIDR > 0 ? formatIDR(tier.wniPerPaxIDR) : '—'}
                      </td>
                      <td className="py-2.5 pl-3 text-right tabular-nums whitespace-nowrap">
                        {tier.wnaPerPaxIDR > 0 ? formatIDR(tier.wnaPerPaxIDR) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Right Column: LANGKAH 3 — RINGKASAN HARGA BOOKING (Sticky on Desktop) */}
      <aside className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-24">
        <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-sm space-y-4">
          <div className="pb-3 border-b border-gray-100">
            <h2 className="text-base sm:text-lg font-bold text-gray-900">
              {l.step3Title}
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Harga resmi sesuai konfigurasi aktif saat ini.
            </p>
          </div>

          <dl className="space-y-2.5 text-sm">
            <div className="flex items-start justify-between gap-3">
              <dt className="text-gray-500 shrink-0">Tanggal</dt>
              <dd className="font-semibold text-gray-900 text-right">
                {hasSelectedDate
                  ? formatDateReadableID(mode === 'shared' ? (activeBatch?.departureDate || selectedDate) : selectedDate)
                  : 'Belum dipilih'}
              </dd>
            </div>

            {selectedDateInfo?.isSurcharge && (
              <div className="flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Termasuk penyesuaian {selectedDateInfo.label || 'akhir pekan / peak season'} ({Math.round((selectedDateInfo.multiplier - 1) * 100)}%).
                </span>
              </div>
            )}

            <div className="pt-2 border-t border-gray-100 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-gray-600">
                  WNI ({wniCount} pax)
                  {wniCount > 0 && pricing.wniAvailable && (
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

              <div className="flex items-start justify-between gap-3">
                <dt className="text-gray-600">
                  WNA ({wnaCount} pax)
                  {wnaCount > 0 && pricing.wnaAvailable && (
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
            </div>

            <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
              <span>Total Peserta</span>
              <span className="font-semibold text-gray-800 tabular-nums">{totalPax} orang</span>
            </div>

            <div className="flex items-center justify-between text-xs text-gray-500">
              <span>Status Harga</span>
              <span className={`font-semibold ${pricing.pricingPublished && !hasInvalidSelectedCategory ? 'text-[#315B4F]' : 'text-amber-700'}`}>
                {!pricing.pricingPublished
                  ? 'Belum dipublikasikan'
                  : hasInvalidSelectedCategory
                    ? 'Kategori belum tersedia'
                    : pricing.hasTieredPricing && pricing.matchedTierLabel
                      ? `Tarif aktif (${pricing.matchedTierLabel})`
                      : 'Tersedia'}
              </span>
            </div>
          </dl>

          <div className="pt-3 border-t border-gray-200 flex items-baseline justify-between gap-3">
            <span className="text-sm font-bold text-gray-900">{l.totalBookingLabel}</span>
            <span className="text-xl sm:text-2xl font-bold text-[#315B4F] tabular-nums" data-testid="total-booking-value">
              {pricing.totalPriceIDR > 0 ? formatIDR(pricing.totalPriceIDR) : formatIDR(0)}
            </span>
          </div>

          {!hasSelectedDate && (
            <p className="text-xs text-gray-500">{l.selectDateFirstPrompt}</p>
          )}
          {hasSelectedDate && totalPax === 0 && (
            <p className="text-xs text-gray-500">{l.selectGuestPrompt}</p>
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
            Harga final akan diverifikasi ulang oleh server saat pesanan dibuat.
          </p>
        </div>
      </aside>
    </section>
  );
};
