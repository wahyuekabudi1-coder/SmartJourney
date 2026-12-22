import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../AppContext';
import {
  AlertTriangle,
  ArrowRight,
  Car,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Coffee,
  Compass,
  MapPin,
  Plane,
  Route,
  Sparkles,
  Sunrise,
  Utensils,
  Bed,
  X,
  Eye,
  Image as ImageIcon
} from 'lucide-react';
import type { Tour } from '../types';
import BookingForm from '../sharetour/components/BookingForm';
import BookingSuccess from '../sharetour/components/BookingSuccess';
import { Trip, Booking } from '../sharetour/types';
import CustomerReviewsSection from '../components/CustomerReviewsSection';
import Breadcrumbs from '../components/Breadcrumbs';
import { trackTourDetailView, trackBookNowClick } from '../lib/analytics';
import {
  calculateMixedPrivateTourPricing,
  fetchAuthoritativePricingQuote,
  fetchPublicDateAvailability,
  idrToUSD,
  type MixedTourPricingResult
} from '../utils/pricingUtils';
import {
  getTodayJakartaISO,
  type PublicDateAvailabilityItem,
  type QuotaUnit
} from '../utils/seasonalPricingEngine';
import { resolveActiveHighSeasonRule } from '../utils/servicePricingEngine';
import { TourHeroBanner } from '../components/booking/TourHeroBanner';
import { BookingConfigurator } from '../components/booking/BookingConfigurator';
import { BookingStickyBar } from '../components/booking/BookingStickyBar';
import { useLanguageCurrency } from '../sharetour/LanguageCurrencyContext';
import { getBookingCopy } from '../utils/bookingI18n';

interface TourDetailViewProps {
  tourId: string;
  onBack: () => void;
  previewTour?: Tour | null;
  isAdminPreview?: boolean;
}

interface ActivityItem {
  time: string;
  title: string;
  desc: string;
  iconType:
    | 'pickup'
    | 'jeep'
    | 'sunrise'
    | 'trek'
    | 'food'
    | 'volcano'
    | 'waterfall'
    | 'rest'
    | 'hotel'
    | 'transfer'
    | 'city'
    | 'beach'
    | 'boat';
}

interface DayItinerary {
  dayNum: number;
  dayTitle: string;
  activities: ActivityItem[];
}

function getTodayIsoLocal(): string {
  return getTodayJakartaISO();
}

function getInitialJakartaYearMonth(): { year: number; month: number } {
  const today = getTodayJakartaISO();
  const [y, m] = today.split('-').map(Number);
  return { year: y || 2026, month: m || 1 };
}

export default function TourDetailView({
  tourId,
  onBack,
  previewTour = null,
  isAdminPreview = false
}: TourDetailViewProps) {
  const { setPage, setSearchParams, searchParams, tours, schedules } = useApp();
  const { language, getTour, formatIDR: ctxFormatIDR } = useLanguageCurrency();
  const copy = getBookingCopy(language);
  const rawTour = previewTour || tours.find((t) => t.id === tourId);
  const tour = useMemo(() => (rawTour ? getTour(rawTour) : undefined), [rawTour, language]);

  const [selectedDate, setSelectedDate] = useState<string>('');
  const [wniCount, setWniCount] = useState<number>(0);
  const [wnaCount, setWnaCount] = useState<number>(0);
  const [wnaRegion, setWnaRegion] = useState<'WNA_CHINA' | 'WNA_EUROPE'>('WNA_EUROPE');
  const [selectedVehicleRuleId, setSelectedVehicleRuleId] = useState<string | null>(null);
  const [selectedDayTab, setSelectedDayTab] = useState<number>(1);
  const [expandedFaq, setExpandedFaq] = useState<number | null>(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState(0);
  const [isBookingOpen, setIsBookingOpen] = useState(false);
  const [createdBooking, setCreatedBooking] = useState<Booking | null>(null);
  const [serverQuote, setServerQuote] = useState<MixedTourPricingResult | null>(null);
  const [isPricingLoading, setIsPricingLoading] = useState(false);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [availabilityMap, setAvailabilityMap] = useState<Record<string, PublicDateAvailabilityItem>>({});
  const [productQuotaUnit, setProductQuotaUnit] = useState<QuotaUnit>('per_booking');
  const [visibleCalMonth, setVisibleCalMonth] = useState<{ year: number; month: number }>(
    getInitialJakartaYearMonth
  );

  useEffect(() => {
    if (tour && !isAdminPreview) {
      trackTourDetailView(tour.name, tour.id, tour.category);
    }
  }, [tourId, tour?.name, isAdminPreview]);

  useEffect(() => {
    setSelectedDate('');
    setWniCount(0);
    setWnaCount(0);
    setWnaRegion('WNA_EUROPE');
    setSelectedVehicleRuleId(null);
    setSelectedDayTab(1);
    setExpandedFaq(0);
    setIsBookingOpen(false);
    setCreatedBooking(null);
    setServerQuote(null);
    setPricingError(null);
    setAvailabilityMap({});
    setProductQuotaUnit('per_booking');
    setVisibleCalMonth(getInitialJakartaYearMonth());
    if (!isAdminPreview) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [tourId, isAdminPreview]);

  // Reset manual vehicle selection whenever participant count/category changes so stale choices never carry over
  useEffect(() => {
    setSelectedVehicleRuleId(null);
  }, [wniCount, wnaCount]);

  const isDateBlackedOut = useMemo(() => {
    return (isoDate: string): boolean => {
      if (!isoDate) return false;
      return (schedules || []).some((s: any) => {
        const sType = String(s?.category || s?.type || '').toLowerCase();
        const isBlackout =
          sType.includes('blackout') ||
          sType.includes('closed') ||
          sType.includes('unavailable') ||
          s?.available === false;
        if (!isBlackout) return false;
        const sDate = s?.date || s?.startDate;
        if (sDate === isoDate) return true;
        if (s?.startDate && s?.endDate && isoDate >= s.startDate && isoDate <= s.endDate) return true;
        return false;
      });
    };
  }, [schedules]);

  // High Season periods configured explicitly on this tour (takes precedence over legacy weekend 1.15x)
  const configuredHighSeasonRules = useMemo(() => {
    const raw =
      tour?.pricingConfig?.highSeasonRules ||
      tour?.publicPricing?.highSeasonPeriods ||
      [];
    return Array.isArray(raw) ? raw : [];
  }, [tour?.pricingConfig?.highSeasonRules, tour?.publicPricing?.highSeasonPeriods]);

  const getDateSurchargeInfo = useMemo(() => {
    return (isoDate: string): { isSurcharge: boolean; label?: string; multiplier: number } => {
      if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
        return { isSurcharge: false, multiplier: 1.0 };
      }
      if (configuredHighSeasonRules.length > 0) {
        const activeRule = resolveActiveHighSeasonRule(configuredHighSeasonRules as any, isoDate);
        if (activeRule) {
          return {
            isSurcharge: true,
            label: activeRule.label || 'High Season',
            multiplier: 1.0
          };
        }
        return { isSurcharge: false, multiplier: 1.0 };
      }
      const peakSch = (schedules || []).find((s: any) => {
        const sDate = s?.startDate || s?.date;
        const sType = String(s?.category || s?.type || '').toLowerCase();
        const isPeak = sType.includes('peak') || sType.includes('high') || s?.type === 'peak';
        if (!isPeak) return false;
        if (sDate === isoDate) return true;
        if (s?.startDate && s?.endDate && isoDate >= s.startDate && isoDate <= s.endDate) return true;
        return false;
      });
      if (peakSch) {
        const peakSurcharge = Number((peakSch as any).surcharge || 0);
        const mult = peakSurcharge > 0 ? 1 + peakSurcharge / 100 : 1.15;
        return { isSurcharge: true, label: (peakSch as any).note || 'Peak Season', multiplier: mult };
      }
      const [y, m, d] = isoDate.split('-').map(Number);
      const dayOfWeek = new Date(y, m - 1, d).getDay();
      if (dayOfWeek === 0 || dayOfWeek === 6) {
        return { isSurcharge: true, label: 'Akhir Pekan', multiplier: 1.15 };
      }
      return { isSurcharge: false, multiplier: 1.0 };
    };
  }, [schedules, configuredHighSeasonRules]);

  const selectedDateSurcharge = useMemo(
    () => getDateSurchargeInfo(selectedDate),
    [selectedDate, getDateSurchargeInfo]
  );

  // Sanitize draft pricing on client side as defense-in-depth (server already strips drafts for public users)
  // Inside Admin Draft Preview, keep pricingConfig available so Admin can inspect & test pricing before publish.
  const sanitizedTour = useMemo(() => {
    if (!tour) return null;
    if (isAdminPreview) {
      return {
        ...tour,
        pricingConfig: tour.pricingConfig
          ? { ...tour.pricingConfig, isPricingDraft: false }
          : tour.pricingConfig
      };
    }
    if (tour.pricingConfig?.isPricingDraft) {
      return { ...tour, pricingConfig: undefined };
    }
    return tour;
  }, [tour, isAdminPreview]);

  // Gallery list — declared BEFORE any early return to strictly satisfy React Rules of Hooks
  const galleryImages = useMemo(() => {
    if (!tour) return [];
    const raw = [
      ...(Array.isArray(tour.gallery) ? tour.gallery : []),
      ...(Array.isArray(tour.images) ? tour.images : []),
      tour.image || ''
    ];
    return Array.from(new Set(raw.filter((s) => typeof s === 'string' && s.trim().length > 0)));
  }, [tour?.gallery, tour?.images, tour?.image]);

  // Fetch live monthly date availability & seasonal prices from backend (skipped in Admin Draft Preview)
  useEffect(() => {
    if (isAdminPreview || !sanitizedTour?.id) return;
    const controller = new AbortController();
    let active = true;

    fetchPublicDateAvailability(
      {
        productType: 'private_tour',
        productId: sanitizedTour.id,
        year: visibleCalMonth.year,
        month: visibleCalMonth.month
      },
      controller.signal
    )
      .then((res) => {
        if (!active || !res) return;
        if (res.quotaUnit) {
          setProductQuotaUnit(res.quotaUnit);
        }
        if (Array.isArray(res.dates) && res.dates.length > 0) {
          setAvailabilityMap((prev) => {
            const next = { ...prev };
            for (const item of res.dates) {
              if (item?.date) next[item.date] = item;
            }
            return next;
          });
        }
      })
      .catch(() => {
        // Non-blocking: calendar gracefully falls back to default state if offline
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isAdminPreview, sanitizedTour?.id, visibleCalMonth.year, visibleCalMonth.month]);

  // Fetch authoritative transaction quote from backend for the customer's exact selection
  // (In Admin Draft Preview, pricing is computed locally from the draft config so Admin can inspect it safely)
  useEffect(() => {
    if (isAdminPreview) {
      setServerQuote(null);
      setIsPricingLoading(false);
      setPricingError(null);
      return;
    }
    if (!sanitizedTour?.id || !selectedDate || (wniCount === 0 && wnaCount === 0)) {
      setServerQuote(null);
      setIsPricingLoading(false);
      setPricingError(null);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setIsPricingLoading(true);
    setPricingError(null);

    fetchAuthoritativePricingQuote(
      {
        serviceType: 'private_tour',
        serviceId: sanitizedTour.id,
        date: selectedDate,
        wniCount,
        wnaCount,
        selectedVehicleRuleId: selectedVehicleRuleId || undefined
      },
      controller.signal
    )
      .then((quote) => {
        if (!active) return;
        setServerQuote(quote);
        setIsPricingLoading(false);
      })
      .catch((err: any) => {
        if (!active || err?.name === 'AbortError') return;
        setServerQuote(null);
        setPricingError(err?.message || 'Gagal memuat harga resmi dari server.');
        setIsPricingLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isAdminPreview, sanitizedTour?.id, selectedDate, wniCount, wnaCount, selectedVehicleRuleId]);

  // Starting price preview (1 pax reference, base weekday multiplier 1.0)
  const baseStartingPricing = useMemo(() => {
    if (!sanitizedTour) return null;
    const wniRef = calculateMixedPrivateTourPricing(sanitizedTour, 1, 0, 1.0, null);
    const wnaRef = calculateMixedPrivateTourPricing(sanitizedTour, 0, 1, 1.0, null);
    return {
      ...wniRef,
      wniAvailable: wniRef.wniAvailable,
      wnaAvailable: wnaRef.wnaAvailable,
      wniUnitPriceIDR: wniRef.wniUnitPriceIDR,
      wnaUnitPriceIDR: wnaRef.wnaUnitPriceIDR,
      pricingPublished: wniRef.wniAvailable || wnaRef.wnaAvailable
    };
  }, [sanitizedTour]);

  // Live mixed pricing uses authoritative backend quote once a date & guests are selected.
  const mixedPricing: MixedTourPricingResult = useMemo(() => {
    const pubWniAvail = Boolean(
      sanitizedTour?.publicPricing?.hasWNIPrice ?? baseStartingPricing?.wniAvailable
    );
    const pubWnaAvail = Boolean(
      sanitizedTour?.publicPricing?.hasWNAPrice ?? baseStartingPricing?.wnaAvailable
    );
    if (!sanitizedTour) {
      return calculateMixedPrivateTourPricing({}, 0, 0, 1.0);
    }
    if (isAdminPreview && selectedDate && (wniCount > 0 || wnaCount > 0)) {
      const effectiveMult = configuredHighSeasonRules.length > 0 ? 1.0 : selectedDateSurcharge.multiplier;
      return calculateMixedPrivateTourPricing(
        sanitizedTour,
        wniCount,
        wnaCount,
        effectiveMult,
        selectedDate,
        selectedVehicleRuleId
      );
    }
    if (selectedDate && (wniCount > 0 || wnaCount > 0)) {
      if (serverQuote && serverQuote.wniCount === wniCount && serverQuote.wnaCount === wnaCount) {
        return serverQuote;
      }
      return {
        wniCount,
        wnaCount,
        totalPax: wniCount + wnaCount,
        surchargeMultiplier: selectedDateSurcharge.multiplier,
        wniAvailable: pubWniAvail,
        wnaAvailable: pubWnaAvail,
        wniUnitPriceIDR: 0,
        wnaUnitPriceIDR: 0,
        wniSubtotalIDR: 0,
        wnaSubtotalIDR: 0,
        totalPriceIDR: 0,
        totalPriceUSD: 0,
        paymentAmountIDR: 0,
        pricingMethod: pubWniAvail || pubWnaAvail ? 'automatic' : 'unavailable',
        pricingPublished: pubWniAvail || pubWnaAvail,
        hasTieredPricing: false,
        tierPreview: [],
        unavailableReasons: []
      };
    }
    return {
      wniCount,
      wnaCount,
      totalPax: wniCount + wnaCount,
      surchargeMultiplier: selectedDateSurcharge.multiplier,
      wniAvailable: pubWniAvail,
      wnaAvailable: pubWnaAvail,
      wniUnitPriceIDR: 0,
      wnaUnitPriceIDR: 0,
      wniSubtotalIDR: 0,
      wnaSubtotalIDR: 0,
      totalPriceIDR: 0,
      totalPriceUSD: 0,
      paymentAmountIDR: 0,
      pricingMethod: pubWniAvail || pubWnaAvail ? 'automatic' : 'unavailable',
      pricingPublished: pubWniAvail || pubWnaAvail,
      hasTieredPricing: false,
      tierPreview: [],
      unavailableReasons: []
    };
  }, [
    sanitizedTour,
    isAdminPreview,
    configuredHighSeasonRules.length,
    selectedDate,
    wniCount,
    wnaCount,
    selectedVehicleRuleId,
    serverQuote,
    selectedDateSurcharge.multiplier,
    baseStartingPricing
  ]);

  const effectivePricingError =
    pricingError ||
    (isAdminPreview && mixedPricing.vehicleConflict ? mixedPricing.vehicleConflict : null);

  const formatIDR = (amountIDR: number) => ctxFormatIDR(amountIDR);

  if (!tour || !sanitizedTour) {
    return (
      <div className="pt-32 pb-24 px-4 text-center max-w-md mx-auto space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto">
          <AlertTriangle className="h-7 w-7" />
        </div>
        <h2 className="text-xl font-bold text-gray-900">
          {language === 'zh' ? '未找到行程' : language === 'en' ? 'Tour Not Found' : 'Tour Tidak Ditemukan'}
        </h2>
        <p className="text-sm text-gray-500">
          {language === 'zh'
            ? '您查找的行程已不可用或已更新。'
            : language === 'en'
              ? 'The tour package you are looking for is unavailable or has been updated.'
              : 'Paket wisata yang Anda cari tidak tersedia atau telah diperbarui.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#315B4F] text-white text-sm font-bold hover:bg-[#24453c] transition-colors cursor-pointer"
        >
          {language === 'zh' ? '返回行程列表' : language === 'en' ? 'Back to Catalog' : 'Kembali ke Katalog'}
        </button>
      </div>
    );
  }

  // Handle date selection — auto-seed 1 guest only if user hasn't picked guests yet & price is available
  const handleSelectDate = (date: string) => {
    setSelectedDate(date);
    if (date && wniCount === 0 && wnaCount === 0) {
      if (mixedPricing.wniAvailable) {
        setWniCount(1);
        setWnaCount(0);
      } else if (mixedPricing.wnaAvailable) {
        setWniCount(0);
        setWnaCount(1);
      }
    }
  };

  const maxGuestsAllowed = Math.max(
    1,
    Math.min(100, Number(tour.publicPricing?.maxPax || tour.pricingConfig?.maxPax || 50))
  );

  // Day-by-day itinerary parser
  const daysData: DayItinerary[] = (() => {
    const itineraryArray = Array.isArray(tour.itinerary) ? tour.itinerary : [];
    if (itineraryArray.length === 0) return [];

    const hasObjectDayGroups = itineraryArray.some(
      (item: any) => item && typeof item === 'object' && Array.isArray(item.activities)
    );
    if (hasObjectDayGroups) {
      return itineraryArray
        .filter((item: any) => item && typeof item === 'object')
        .map((item: any, dayIdx: number) => {
          const dayNum = Number(item.day || item.dayNum) || dayIdx + 1;
          const activities = Array.isArray(item.activities) ? item.activities : [];
          return {
            dayNum,
            dayTitle: String(item.title || item.dayTitle || `Agenda Hari Ke-${dayNum}`),
            activities: activities.map((act: any, idx: number) => ({
              time: String(act?.time || `Tahap ${idx + 1}`),
              title: String(act?.title || ''),
              desc: String(act?.description || act?.desc || ''),
              iconType: (idx === 0 ? 'pickup' : idx === activities.length - 1 ? 'transfer' : 'trek') as ActivityItem['iconType']
            }))
          };
        });
    }

    const hasStructuredItems = itineraryArray.some(
      (item) => typeof item === 'string' && item.startsWith('Day ') && item.includes('|')
    );

    if (hasStructuredItems) {
      const intermediate = itineraryArray.map((item, idx) => {
        if (typeof item === 'string' && item.startsWith('Day ') && item.includes('|')) {
          const parts = item.split('|').map((p) => p.trim());
          const dayPart = parts[0];
          const dayNumMatch = dayPart.match(/\d+/);
          const dayNum = dayNumMatch ? parseInt(dayNumMatch[0], 10) : 1;
          const dayTitle = dayPart.includes('-') ? dayPart.substring(dayPart.indexOf('-') + 1).trim() : '';
          return {
            day: dayNum,
            dayTitle: dayTitle || `Agenda Hari Ke-${dayNum}`,
            time: parts[1] || '08:00',
            title: parts[2] || '',
            desc: parts[3] || '',
            iconType: (idx === 0 ? 'pickup' : idx === itineraryArray.length - 1 ? 'transfer' : 'trek') as ActivityItem['iconType']
          };
        }
        const strItem = typeof item === 'string' ? item : String(item || '');
        const dividerIdx = strItem.indexOf('-');
        const time = dividerIdx !== -1 ? strItem.substring(0, dividerIdx).trim() : '08:00';
        const activity = dividerIdx !== -1 ? strItem.substring(dividerIdx + 1).trim() : strItem;
        return {
          day: 1,
          dayTitle: 'Jadwal Perjalanan',
          time,
          title: activity.split(',')[0].trim(),
          desc: activity,
          iconType: (idx === 0 ? 'pickup' : idx === itineraryArray.length - 1 ? 'transfer' : 'trek') as ActivityItem['iconType']
        };
      });

      const dayNums: number[] = Array.from(new Set<number>(intermediate.map((i) => Number(i.day)))).sort((a, b) => a - b);
      return dayNums.map((dayNum) => {
        const itemsForDay = intermediate.filter((i) => i.day === dayNum);
        return {
          dayNum,
          dayTitle: itemsForDay[0]?.dayTitle || `Agenda Hari Ke-${dayNum}`,
          activities: itemsForDay.map(({ time, title, desc, iconType }) => ({ time, title, desc, iconType }))
        };
      });
    }

    return [
      {
        dayNum: 1,
        dayTitle: 'Jadwal Perjalanan',
        activities: itineraryArray.map((item, idx) => {
          const strItem = typeof item === 'string' ? item : String(item || '');
          const dividerIdx = strItem.indexOf('-');
          const time = dividerIdx !== -1 ? strItem.substring(0, dividerIdx).trim() : '08:00';
          const activity = dividerIdx !== -1 ? strItem.substring(dividerIdx + 1).trim() : strItem;
          return {
            time,
            title: activity.split(',')[0].trim(),
            desc: activity,
            iconType: (idx === 0 ? 'pickup' : idx === itineraryArray.length - 1 ? 'transfer' : 'trek') as ActivityItem['iconType']
          };
        })
      }
    ];
  })();

  const includes = Array.isArray(tour.includes) && tour.includes.length > 0 ? tour.includes : [];
  const excludes = Array.isArray(tour.excludes) && tour.excludes.length > 0 ? tour.excludes : [];
  const whatToBring = Array.isArray(tour.whatToBring) && tour.whatToBring.length > 0 ? tour.whatToBring : [];
  const faqs = Array.isArray(tour.faq)
    ? tour.faq
        .map((item: any) => ({ q: item?.question || item?.q || '', a: item?.answer || item?.a || '' }))
        .filter((f) => f.q.trim() !== '')
    : [];

  const selectedDateAvailability = selectedDate ? availabilityMap[selectedDate] : undefined;
  const isSelectedDateUnavailable =
    selectedDateAvailability?.status === 'sold_out' ||
    selectedDateAvailability?.status === 'closed' ||
    mixedPricing.dateAvailability?.status === 'sold_out' ||
    mixedPricing.dateAvailability?.status === 'closed';

  const canProceedToForm =
    Boolean(selectedDate) &&
    !isSelectedDateUnavailable &&
    !isPricingLoading &&
    !pricingError &&
    !mixedPricing.requiresVehicleSelection &&
    mixedPricing.totalPax > 0 &&
    mixedPricing.totalPriceIDR > 0 &&
    !(wniCount > 0 && wnaCount > 0) &&
    !(wniCount > 0 && !mixedPricing.wniAvailable) &&
    !(wnaCount > 0 && !mixedPricing.wnaAvailable);

  const handleProceedToBooking = async () => {
    if (isAdminPreview) {
      return;
    }
    if (!canProceedToForm) {
      const el = document.getElementById('booking-section');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    // Re-verify latest authoritative price & remaining quota right before entering checkout
    if (sanitizedTour?.id && selectedDate && (wniCount > 0 || wnaCount > 0)) {
      setIsPricingLoading(true);
      setPricingError(null);
      try {
        const freshQuote = await fetchAuthoritativePricingQuote({
          serviceType: 'private_tour',
          serviceId: sanitizedTour.id,
          date: selectedDate,
          wniCount,
          wnaCount,
          selectedVehicleRuleId: selectedVehicleRuleId || undefined
        });
        setServerQuote(freshQuote);
        if (freshQuote.requiresVehicleSelection) {
          setPricingError(copy.errVehicleRequired);
          setIsPricingLoading(false);
          return;
        }
        if (freshQuote.dateAvailability) {
          const da = freshQuote.dateAvailability;
          setAvailabilityMap((prev) => ({
            ...prev,
            [selectedDate]: {
              ...(prev[selectedDate] || {
                date: selectedDate,
                normalPriceWNI: freshQuote.seasonalPricing?.normalPriceWNI || freshQuote.wniUnitPriceIDR || 0,
                normalPriceWNA: freshQuote.seasonalPricing?.normalPriceWNA || freshQuote.wnaUnitPriceIDR || 0,
                effectivePriceWNI: freshQuote.seasonalPricing?.effectivePriceWNI || freshQuote.wniUnitPriceIDR || 0,
                effectivePriceWNA: freshQuote.seasonalPricing?.effectivePriceWNA || freshQuote.wnaUnitPriceIDR || 0,
                seasonType: freshQuote.seasonalPricing?.seasonType || 'normal',
                seasonLabel: freshQuote.seasonalPricing?.seasonLabel || 'Normal',
                appliedRuleId: freshQuote.seasonalPricing?.appliedRuleId || null,
                isPast: false
              }),
              date: selectedDate,
              status: da.status,
              usedQuantity: da.usedQuantity,
              remainingSlots: da.remainingSlots,
              capacity: da.capacity,
              isClosed: da.isClosed,
              selectable: da.status !== 'sold_out' && da.status !== 'closed',
              quotaUnit: da.quotaUnit
            }
          }));
          if (da.status === 'sold_out' || da.status === 'closed') {
            setPricingError(copy.summaryDateBlocked);
            setIsPricingLoading(false);
            return;
          }
          const needed = da.quotaUnit === 'per_participant' ? wniCount + wnaCount : 1;
          if (da.remainingSlots !== null && da.remainingSlots < needed) {
            setPricingError(copy.availabilityRemaining(da.remainingSlots, da.quotaUnit === 'per_participant' ? 'seat' : 'slot'));
            setIsPricingLoading(false);
            return;
          }
        }
        setIsPricingLoading(false);
      } catch (err: any) {
        setPricingError(err?.message || copy.summaryRateLoadError);
        setIsPricingLoading(false);
        return;
      }
    }

    trackBookNowClick(tour.name, 'Private Tour', tour.id);
    setSearchParams({
      ...searchParams,
      date: selectedDate,
      guests: mixedPricing.totalPax
    });
    setIsBookingOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Full-Page Booking Success
  if (createdBooking) {
    return (
      <div className="pt-24 pb-16 min-h-screen bg-[#F4F7F5]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <BookingSuccess
            booking={createdBooking}
            onNavigateToTrips={() => {
              setCreatedBooking(null);
              setIsBookingOpen(false);
              onBack();
            }}
            onNavigateToCheckStatus={(code) => {
              setCreatedBooking(null);
              setIsBookingOpen(false);
              const targetCode = code || createdBooking?.bookingCode || createdBooking?.id || '';
              if (targetCode) {
                window.location.hash = `#/bookings?code=${encodeURIComponent(targetCode)}`;
              } else {
                setPage('bookings');
              }
            }}
          />
        </div>
      </div>
    );
  }

  // Full-Page Stepped Checkout Form
  if (isBookingOpen) {
    const shareTrip: Trip = {
      id: tour.id,
      title: tour.name,
      slug: tour.id,
      location: tour.location,
      duration: tour.duration,
      description: tour.description,
      coverImage: galleryImages[0] || tour.image,
      included: tour.highlights || [],
      excluded: tour.exclusions || [],
      itinerary: [],
      startingPrice: idrToUSD(sanitizedTour.startingPriceIDR || 0),
      wnaStartingPrice: idrToUSD(sanitizedTour.wnaPriceIDR || 0),
      price: idrToUSD(sanitizedTour.startingPriceIDR || 0),
      wnaPrice: idrToUSD(sanitizedTour.wnaPriceIDR || 0),
      startingPriceIDR: sanitizedTour.startingPriceIDR || 0,
      wniPrice: sanitizedTour.startingPriceIDR || 0,
      wnaPriceIDR: sanitizedTour.wnaPriceIDR || 0,
      pricingConfig: sanitizedTour.pricingConfig,
      publicPricing: sanitizedTour.publicPricing
    };

    const resolvedNationality: 'WNI' | 'WNA_CHINA' | 'WNA_EUROPE' =
      wnaCount > 0 ? wnaRegion : 'WNI';

    return (
      <div className="pt-24 pb-16 min-h-screen bg-[#F4F7F5]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <BookingForm
            trip={shareTrip}
            batch={null}
            bookingType="private"
            tourBookingType="private"
            departureDate={selectedDate || getTodayIsoLocal()}
            initialParticipants={mixedPricing.totalPax}
            initialWniCount={wniCount}
            initialWnaCount={wnaCount}
            initialWnaRegion={wnaRegion}
            expectedTotalPriceIDR={mixedPricing.totalPriceIDR}
            surchargeMultiplier={selectedDateSurcharge.multiplier}
            nationalityType={resolvedNationality}
            selectedVehicleRuleId={mixedPricing.selectedVehicleRuleId || selectedVehicleRuleId || undefined}
            selectedVehicleName={mixedPricing.selectedVehicleName || undefined}
            onBack={() => setIsBookingOpen(false)}
            onSuccess={(b) => setCreatedBooking(b)}
          />
        </div>
      </div>
    );
  }

  const renderActivityIcon = (type: string) => {
    switch (type) {
      case 'pickup':
        return <Car className="h-4 w-4 text-[#315B4F]" />;
      case 'sunrise':
        return <Sunrise className="h-4 w-4 text-amber-600" />;
      case 'food':
        return <Utensils className="h-4 w-4 text-amber-700" />;
      case 'hotel':
        return <Bed className="h-4 w-4 text-[#315B4F]" />;
      case 'trek':
        return <Compass className="h-4 w-4 text-[#315B4F]" />;
      default:
        return <Coffee className="h-4 w-4 text-[#315B4F]" />;
    }
  };

  const scrollToBooking = () => {
    const el = document.getElementById('booking-section');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  const stickySummaryText = (() => {
    if (!selectedDate) return copy.summarySelectDateFirst;
    if (mixedPricing.totalPax === 0) return copy.summarySelectGuestFirst;
    if (wniCount > 0) return `${wniCount} WNI`;
    if (wnaCount > 0) return `${wnaCount} WNA`;
    return copy.summarySelectGuestFirst;
  })();

  const similarTours = tours
    .filter((t) => t.id !== tour.id)
    .slice(0, 3)
    .map((t) => getTour(t));

  return (
    <div className={`bg-[#F4F7F5] min-h-screen ${isAdminPreview ? 'pt-6 pb-16' : 'pt-20 pb-28 lg:pb-20'}`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8">
        {isAdminPreview ? (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Eye className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-950 space-y-0.5">
                <p className="font-bold">
                  MODE PREVIEW DRAFT — Status: {(tour.status || 'draft').toUpperCase()}
                </p>
                <p className="text-amber-800">
                  Halaman ini hanya tampil untuk Admin. Penjualan publik masih nonaktif hingga foto asli diunggah, rentang kendaraan dikonfirmasi, dan status diubah menjadi Published.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-900 hover:bg-amber-950 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <X className="w-4 h-4" />
              <span>Tutup Preview</span>
            </button>
          </div>
        ) : (
          <div className="pt-2">
            <Breadcrumbs items={[{ label: 'Private Tours', page: 'tours' }, { label: tour.name }]} />
          </div>
        )}

        {/* 1. REDESIGNED COMPACT HERO BANNER */}
        <TourHeroBanner
          title={tour.name}
          images={galleryImages}
          categoryLabel={tour.category || 'Private Tour'}
          durationLabel={tour.duration}
          locationLabel={tour.location}
          subtitle={tour.description}
          backLabel={
            isAdminPreview
              ? 'Tutup Preview'
              : language === 'zh'
                ? '所有行程'
                : language === 'en'
                  ? 'All Tours'
                  : 'Semua Paket'
          }
          onBack={onBack}
          wniStartingPriceFormatted={
            baseStartingPricing?.wniAvailable ? formatIDR(baseStartingPricing.wniUnitPriceIDR) : null
          }
          wnaStartingPriceFormatted={
            baseStartingPricing?.wnaAvailable ? formatIDR(baseStartingPricing.wnaUnitPriceIDR) : null
          }
          priceUnavailableLabel={
            isAdminPreview
              ? 'Konfirmasi rentang kendaraan untuk mengaktifkan harga'
              : copy.priceUnavailable
          }
          ctaLabel={
            isAdminPreview
              ? 'Penjualan Belum Aktif (Draft)'
              : language === 'zh'
                ? '选择日期并预订'
                : language === 'en'
                  ? 'Select Date & Book'
                  : 'Pilih Tanggal & Pesan'
          }
          bookingDisabled={Boolean(isAdminPreview)}
          onBookClick={scrollToBooking}
          emptyImageTitle={
            language === 'zh'
              ? '目的地照片尚未上传'
              : language === 'en'
                ? 'Destination Photos Coming Soon'
                : 'Foto Destinasi Asli Belum Diunggah'
          }
          emptyImageSubtitle={
            isAdminPreview
              ? 'Unggah foto asli destinasi melalui Admin Dashboard → Edit Produk → Galeri Foto.'
              : language === 'zh'
                ? 'Smart Journey 团队正在准备目的地照片。'
                : language === 'en'
                  ? 'Destination gallery is being prepared by Smart Journey.'
                  : 'Galeri foto destinasi sedang disiapkan oleh tim Smart Journey.'
          }
          onOpenLightbox={(idx) => {
            setLightboxIdx(idx);
            setIsLightboxOpen(true);
          }}
        />

        {isAdminPreview &&
          galleryImages.length === 0 &&
          Array.isArray(tour.galleryChecklist) &&
          tour.galleryChecklist.length > 0 && (
            <div className="rounded-2xl border border-dashed border-[#315B4F]/40 bg-white p-4 sm:p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#315B4F]">
                <ImageIcon className="w-4 h-4" />
                <span>Daftar Foto Asli Destinasi yang Perlu Diunggah ({tour.galleryChecklist.length} Foto)</span>
              </div>
              <p className="text-xs text-gray-600">
                Belum ada foto yang diunggah. Tidak ada gambar palsu atau ilustrasi AI yang digunakan. Unggah foto asli melalui sistem upload gambar di Editor Produk:
              </p>
              <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
                {tour.galleryChecklist.map((item, idx) => (
                  <li
                    key={`${item}-${idx}`}
                    className="rounded-xl border border-gray-200 bg-[#F8FAF9] px-3 py-2 text-gray-700 font-medium"
                  >
                    {idx + 1}. {item}
                  </li>
                ))}
              </ol>
            </div>
          )}

        {/* 2. BOOKING MODULE + FULL DETAIL SECTIONS WITH STICKY FLOATING TOUR SUMMARY */}
        <BookingConfigurator
          mode="private"
          selectedDate={selectedDate}
          onSelectDate={handleSelectDate}
          isDateBlackedOut={isDateBlackedOut}
          isDatePeakOrWeekend={getDateSurchargeInfo}
          dateAvailabilityMap={availabilityMap}
          onVisibleMonthChange={(year, month) => setVisibleCalMonth({ year, month })}
          quotaUnit={productQuotaUnit}
          wniCount={wniCount}
          wnaCount={wnaCount}
          onChangeWniCount={setWniCount}
          onChangeWnaCount={setWnaCount}
          maxPax={maxGuestsAllowed}
          wnaRegion={wnaRegion}
          onChangeWnaRegion={setWnaRegion}
          pricing={mixedPricing}
          selectedVehicleRuleId={selectedVehicleRuleId}
          onSelectVehicleRuleId={setSelectedVehicleRuleId}
          formatIDR={formatIDR}
          isPricingLoading={isPricingLoading}
          pricingError={effectivePricingError}
          onProceed={handleProceedToBooking}
          isProceedDisabled={Boolean(isAdminPreview)}
          labels={
            isAdminPreview
              ? {
                  proceedButtonLabel: 'Penjualan Belum Aktif (Mode Preview Draft)'
                }
              : undefined
          }
          tourMeta={{
            name: tour.name,
            image: galleryImages[0] || tour.image,
            category: tour.category || 'Private Tour',
            duration: tour.duration,
            location: tour.location,
            wniStartingPriceFormatted: baseStartingPricing?.wniAvailable
              ? formatIDR(baseStartingPricing.wniUnitPriceIDR)
              : null,
            wnaStartingPriceFormatted: baseStartingPricing?.wnaAvailable
              ? formatIDR(baseStartingPricing.wnaUnitPriceIDR)
              : null,
            highlights: Array.isArray(tour.highlights) ? tour.highlights : []
          }}
        >
          {/* 3. DETAIL INFORMASI PAKET (inside left column so right summary stays sticky throughout) */}
          <div className="space-y-6">
            {/* Overview & Highlights */}
            <section className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs space-y-5">
              <div className="space-y-2">
                <h2 className="text-lg sm:text-xl font-bold text-gray-900">{copy.tourDetailHeadingOverview}</h2>
                <p className="text-sm text-gray-600 leading-relaxed whitespace-pre-line">
                  {tour.description}
                </p>
              </div>

              {Array.isArray(tour.highlights) && tour.highlights.length > 0 && (
                <div className="pt-4 border-t border-gray-100 space-y-3">
                  <h3 className="text-sm font-bold text-[#315B4F] uppercase tracking-wider">
                    {copy.tourDetailHeadingHighlights}
                  </h3>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {tour.highlights.map((highlight, idx) => {
                      const sepIdx = highlight.indexOf(' — ');
                      const hTitle = sepIdx > 0 ? highlight.slice(0, sepIdx) : '';
                      const hDesc = sepIdx > 0 ? highlight.slice(sepIdx + 3) : highlight;
                      return (
                        <li key={idx} className="flex items-start gap-2.5 text-sm text-gray-700">
                          <Check className="w-4 h-4 text-[#315B4F] shrink-0 mt-0.5" />
                          <span>
                            {hTitle ? (
                              <>
                                <strong className="font-semibold text-gray-900">{hTitle}</strong>
                                <span className="block text-xs text-gray-600 mt-0.5">{hDesc}</span>
                              </>
                            ) : (
                              hDesc
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>

            {/* Day-by-Day Itinerary */}
            {daysData.length > 0 && (
              <section className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-gray-100 pb-4">
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold text-gray-900">{copy.tourDetailHeadingItinerary}</h2>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {language === 'zh'
                        ? '行程期间的活动时间安排'
                        : language === 'en'
                          ? 'Planned schedule during the tour'
                          : 'Jadwal aktivitas selama tur berlangsung'}
                    </p>
                  </div>

                  {daysData.length > 1 && (
                    <div className="flex flex-wrap gap-1.5">
                      {daysData.map((d) => (
                        <button
                          key={d.dayNum}
                          type="button"
                          onClick={() => setSelectedDayTab(d.dayNum)}
                          className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            selectedDayTab === d.dayNum
                              ? 'bg-[#315B4F] text-white'
                              : 'bg-[#F4F7F5] text-gray-700 hover:bg-gray-200'
                          }`}
                        >
                          {copy.tourDetailDayLabel(d.dayNum)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {daysData.map((day) => {
                  if (day.dayNum !== selectedDayTab) return null;
                  return (
                    <div key={day.dayNum} className="space-y-4">
                      <p className="text-sm font-bold text-[#315B4F]">
                        {copy.tourDetailDayLabel(day.dayNum)} · {day.dayTitle}
                      </p>
                      <div className="space-y-4">
                        {day.activities.map((act, idx) => (
                          <div key={idx} className="flex items-start gap-3.5">
                            <div className="w-9 h-9 rounded-xl bg-[#F4F7F5] border border-[#E2E8E5] flex items-center justify-center shrink-0 mt-0.5">
                              {renderActivityIcon(act.iconType)}
                            </div>
                            <div className="min-w-0 flex-1 pb-4 border-b border-gray-100 last:border-b-0 last:pb-0">
                              <div className="flex flex-wrap items-baseline gap-2">
                                <span className="text-xs font-bold text-[#315B4F] tabular-nums">{act.time}</span>
                                <h4 className="text-sm font-bold text-gray-900">{act.title}</h4>
                              </div>
                              {act.desc && (
                                <p className="text-xs sm:text-sm text-gray-600 mt-1 leading-relaxed">
                                  {act.desc}
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </section>
            )}

            {/* Includes & Excludes */}
            {(includes.length > 0 || excludes.length > 0) && (
              <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 shadow-xs space-y-3">
                  <h3 className="text-sm font-bold text-[#315B4F] uppercase tracking-wider">
                    {copy.tourDetailHeadingIncluded}
                  </h3>
                  <ul className="space-y-2.5">
                    {includes.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-xs sm:text-sm text-gray-700">
                        <Check className="w-4 h-4 text-[#315B4F] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 shadow-xs space-y-3">
                  <h3 className="text-sm font-bold text-gray-700 uppercase tracking-wider">
                    {copy.tourDetailHeadingExcluded}
                  </h3>
                  <ul className="space-y-2.5">
                    {excludes.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-xs sm:text-sm text-gray-600">
                        <X className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {/* What to Bring */}
            {whatToBring.length > 0 && (
              <section className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs space-y-3">
                <h3 className="text-sm font-bold text-[#315B4F] uppercase tracking-wider flex items-center gap-2">
                  <Sparkles className="w-4 h-4" />
                  <span>{copy.tourDetailHeadingBring}</span>
                </h3>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {whatToBring.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs sm:text-sm text-gray-700">
                      <span className="text-xs font-bold text-[#315B4F] tabular-nums">{idx + 1}.</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* FAQ */}
            {faqs.length > 0 && (
              <section className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs space-y-3">
                <h2 className="text-lg font-bold text-gray-900">{copy.tourDetailHeadingFaq}</h2>
                <div className="divide-y divide-gray-100">
                  {faqs.map((item, idx) => {
                    const isOpen = expandedFaq === idx;
                    return (
                      <div key={idx}>
                        <button
                          type="button"
                          onClick={() => setExpandedFaq(isOpen ? null : idx)}
                          className="w-full py-3.5 flex items-center justify-between gap-3 text-left text-sm font-semibold text-gray-900 hover:text-[#315B4F] cursor-pointer"
                        >
                          <span>{item.q}</span>
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4 text-[#315B4F] shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                          )}
                        </button>
                        {isOpen && (
                          <p className="pb-3.5 text-xs sm:text-sm text-gray-600 leading-relaxed">
                            {item.a}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </BookingConfigurator>

        {/* Other Services Shortcuts */}
        <section className="bg-white rounded-2xl border border-[#E2E8E5] p-5 shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-gray-900">
            {language === 'zh'
              ? '其他相关服务'
              : language === 'en'
                ? 'Other Services'
                : 'Layanan Terkait Lainnya'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => setPage('airport')}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-200 hover:border-[#315B4F] flex items-center justify-between text-xs sm:text-sm font-medium text-gray-700 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Plane className="w-4 h-4 text-[#315B4F] shrink-0" />
                <span className="truncate">Airport Transfer (SUB / YIA)</span>
              </span>
              <ArrowRight className="w-4 h-4 text-gray-400 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => setPage('taxi')}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-200 hover:border-[#315B4F] flex items-center justify-between text-xs sm:text-sm font-medium text-gray-700 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Route className="w-4 h-4 text-[#315B4F] shrink-0" />
                <span className="truncate">Executive Intercity Taxi</span>
              </span>
              <ArrowRight className="w-4 h-4 text-gray-400 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => setPage('car-rental')}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-200 hover:border-[#315B4F] flex items-center justify-between text-xs sm:text-sm font-medium text-gray-700 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Car className="w-4 h-4 text-[#315B4F] shrink-0" />
                <span className="truncate">Car Rental with Driver</span>
              </span>
              <ArrowRight className="w-4 h-4 text-gray-400 shrink-0" />
            </button>
          </div>
        </section>

        {/* Similar Tours */}
        {similarTours.length > 0 && (
          <section className="pt-8 border-t border-[#E2E8E5] space-y-5">
            <h2 className="text-xl font-bold text-gray-900">
              {language === 'zh'
                ? '相似行程推荐'
                : language === 'en'
                  ? 'Similar Tours'
                  : 'Paket Wisata Serupa'}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {similarTours.map((simTour) => {
                const simSanitized = simTour.pricingConfig?.isPricingDraft
                  ? { ...simTour, pricingConfig: undefined }
                  : simTour;
                const simPrice = calculateMixedPrivateTourPricing(simSanitized, 1, 0, 1.0);
                return (
                  <button
                    key={simTour.id}
                    type="button"
                    onClick={() => setSearchParams({ ...searchParams, selectedTourId: simTour.id })}
                    className="text-left bg-white rounded-2xl border border-[#E2E8E5] overflow-hidden shadow-xs hover:shadow-md transition-all cursor-pointer flex flex-col group"
                  >
                    <div className="h-44 w-full bg-gray-100 overflow-hidden">
                      <img
                        src={simTour.image}
                        alt={simTour.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                      <div>
                        <p className="text-[11px] font-semibold text-[#315B4F] uppercase tracking-wider">
                          {[simTour.category, simTour.duration].filter(Boolean).join(' · ')}
                        </p>
                        <h3 className="text-sm font-bold text-gray-900 mt-1 line-clamp-1">
                          {simTour.name}
                        </h3>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                        <span className="text-xs sm:text-sm font-bold text-[#315B4F] tabular-nums">
                          {simPrice.wniAvailable ? `${formatIDR(simPrice.wniUnitPriceIDR)} /pax` : 'Cek jadwal'}
                        </span>
                        <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-[#315B4F] transition-colors" />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Customer Reviews */}
        <CustomerReviewsSection
          serviceType="tour"
          serviceId={tour.id}
          serviceName={tour.name}
        />
      </div>

      {/* Mobile Sticky Bottom Bar + Expandable Summary Sheet */}
      {!isAdminPreview && (
        <BookingStickyBar
          summaryText={stickySummaryText}
          totalFormatted={
            canProceedToForm
              ? formatIDR(mixedPricing.totalPriceIDR)
              : baseStartingPricing?.wniAvailable
                ? `${copy.startWni} ${formatIDR(baseStartingPricing.wniUnitPriceIDR)}`
                : copy.priceUnavailable
          }
          ctaLabel={canProceedToForm ? copy.proceedToStep2 : copy.selectDateLabel}
          onCtaClick={canProceedToForm ? handleProceedToBooking : scrollToBooking}
          summaryDetails={{
            tourName: tour.name,
            image: galleryImages[0] || tour.image,
            category: tour.category || 'Private Tour',
            duration: tour.duration,
            dateLabel: selectedDate || copy.notSelected,
            participantLabel:
              mixedPricing.totalPax > 0
                ? wniCount > 0
                  ? `${wniCount} WNI (${mixedPricing.totalPax} ${copy.paxUnit})`
                  : `${wnaCount} WNA (${mixedPricing.totalPax} ${copy.paxUnit})`
                : copy.notSelected,
            wniStartingPriceFormatted: baseStartingPricing?.wniAvailable
              ? formatIDR(baseStartingPricing.wniUnitPriceIDR)
              : null,
            wnaStartingPriceFormatted: baseStartingPricing?.wnaAvailable
              ? formatIDR(baseStartingPricing.wnaUnitPriceIDR)
              : null,
            statusLabel: isPricingLoading
              ? copy.summaryCalculating
              : effectivePricingError
                ? copy.summaryRateLoadError
                : mixedPricing.pricingPublished
                  ? copy.summaryAvailable
                  : copy.summaryUnpublished,
            highlights: Array.isArray(tour.highlights) ? tour.highlights : []
          }}
        />
      )}

      {/* Lightbox */}
      {isLightboxOpen && galleryImages.length > 0 && (
        <div
          className="fixed inset-0 z-[200] bg-black/95 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setIsLightboxOpen(false)}
        >
          <button
            type="button"
            aria-label="Tutup galeri"
            onClick={() => setIsLightboxOpen(false)}
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          {galleryImages.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Foto sebelumnya"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((prev) => (prev - 1 + galleryImages.length) % galleryImages.length);
                }}
                className="absolute left-3 sm:left-6 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <button
                type="button"
                aria-label="Foto berikutnya"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((prev) => (prev + 1) % galleryImages.length);
                }}
                className="absolute right-3 sm:right-6 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </>
          )}

          <div className="max-w-5xl max-h-[82vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <img
              src={galleryImages[lightboxIdx] || galleryImages[0]}
              alt={`${tour.name} ${lightboxIdx + 1}`}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[75vh] object-contain rounded-xl"
            />
            <span className="text-xs text-white/75 tabular-nums">
              {lightboxIdx + 1} / {galleryImages.length}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
