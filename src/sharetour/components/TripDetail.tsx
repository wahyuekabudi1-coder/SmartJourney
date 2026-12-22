import React, { useState, useEffect, useMemo } from "react";
import { Trip, Batch } from "../types";
import {
  ArrowRight,
  Briefcase,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  HelpCircle,
  MapPin,
  X
} from "lucide-react";
import { useLanguageCurrency } from "../LanguageCurrencyContext";
import {
  calculateMixedShareTourPricing,
  fetchAuthoritativePricingQuote,
  fetchPublicDateAvailability,
  idrToUSD,
  type MixedTourPricingResult
} from "../../utils/pricingUtils";
import {
  getTodayJakartaISO,
  type PublicDateAvailabilityItem,
  type QuotaUnit
} from "../../utils/seasonalPricingEngine";
import { trackTourDetailView, trackBookNowClick } from "../../lib/analytics";
import CustomerReviewsSection from "../../components/CustomerReviewsSection";
import { TourHeroBanner } from "../../components/booking/TourHeroBanner";
import {
  BookingConfigurator,
  SelectableBatchOption
} from "../../components/booking/BookingConfigurator";
import { BookingStickyBar } from "../../components/booking/BookingStickyBar";

export interface OpenTripBookingSelection {
  wniCount: number;
  wnaCount: number;
  wnaRegion: "WNA_CHINA" | "WNA_EUROPE";
  nationalityType: "WNI" | "WNA" | "WNA_CHINA" | "WNA_EUROPE" | "MIXED";
  expectedTotalPriceIDR: number;
}

interface TripDetailProps {
  trip: Trip;
  batches: Batch[];
  onBack: () => void;
  onBook: (
    batchId: string,
    selection?: OpenTripBookingSelection | "WNI" | "WNA" | "WNA_CHINA" | "WNA_EUROPE" | null
  ) => void;
  trips?: Trip[];
  onSelectTrip?: (tripOrIdOrSlug: any) => void;
}

function getTodayIsoLocal(): string {
  return getTodayJakartaISO();
}

export default function TripDetail({
  trip,
  batches,
  onBack,
  onBook,
  trips = [],
  onSelectTrip
}: TripDetailProps) {
  const { t, formatPrice } = useLanguageCurrency();
  const todayIso = useMemo(() => getTodayIsoLocal(), []);

  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [wniCount, setWniCount] = useState<number>(0);
  const [wnaCount, setWnaCount] = useState<number>(0);
  const [wnaRegion, setWnaRegion] = useState<"WNA_CHINA" | "WNA_EUROPE">("WNA_EUROPE");
  const [expandedDays, setExpandedDays] = useState<Record<number, boolean>>({});
  const [openFAQIndex, setOpenFAQIndex] = useState<number | null>(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState(0);
  const [packedItems, setPackedItems] = useState<Record<string, boolean>>({});
  const [serverQuote, setServerQuote] = useState<MixedTourPricingResult | null>(null);
  const [isPricingLoading, setIsPricingLoading] = useState(false);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [availabilityMap, setAvailabilityMap] = useState<Record<string, PublicDateAvailabilityItem>>({});
  const [productQuotaUnit, setProductQuotaUnit] = useState<QuotaUnit>("per_participant");

  useEffect(() => {
    if (trip?.id) {
      trackTourDetailView(trip.title, trip.id, "Open Trip");
    }
  }, [trip?.id, trip?.title]);

  // Strict client-side filter: ONLY active, non-archived, non-deleted, Open, future batches with seats > 0
  const selectableBatches = useMemo<SelectableBatchOption[]>(() => {
    if (!trip?.id) return [];
    return (batches || [])
      .filter((b) => {
        if (!b) return false;
        const matchesTrip = b.tripId === trip.id || (trip.slug && b.tripId === trip.slug);
        if (!matchesTrip) return false;
        if (b.isArchived || b.isDeleted) return false;
        if (String(b.status || "").toLowerCase() !== "open") return false;
        if (Number(b.availableSeats || 0) <= 0) return false;
        const dateKey = String(b.departureDate || "").slice(0, 10);
        if (!dateKey || dateKey < todayIso) return false;
        return true;
      })
      .sort((a, b) => String(a.departureDate).localeCompare(String(b.departureDate)))
      .map((b) => ({
        id: b.id,
        departureDate: String(b.departureDate || "").slice(0, 10),
        availableSeats: Number(b.availableSeats || 0),
        quota: Number(b.quota || b.availableSeats || 0),
        status: b.status,
        wniPriceIDR: Number(b.price) >= 10000 ? Number(b.price) : undefined,
        wnaPriceIDR: Number(b.wnaPriceIDR) >= 10000 ? Number(b.wnaPriceIDR) : undefined
      }));
  }, [batches, trip?.id, trip?.slug, todayIso]);

  const rawSelectedBatch = useMemo(
    () => (batches || []).find((b) => b.id === selectedBatchId) || null,
    [batches, selectedBatchId]
  );

  // Sanitize unpublished pricing draft on client side as defense-in-depth
  const sanitizedTrip = useMemo(() => {
    if (!trip) return null;
    if (trip.pricingConfig?.isPricingDraft) {
      return { ...trip, pricingConfig: undefined };
    }
    return trip;
  }, [trip]);

  // Reset selections when trip changes
  useEffect(() => {
    setSelectedBatchId("");
    setSelectedDate("");
    setWniCount(0);
    setWnaCount(0);
    setWnaRegion("WNA_EUROPE");
    setExpandedDays({});
    setOpenFAQIndex(0);
    setPackedItems({});
    setServerQuote(null);
    setPricingError(null);
    setAvailabilityMap({});
    setProductQuotaUnit("per_participant");
  }, [trip?.id]);

  // Fetch live date availability & seasonal pricing for Open Trip departure range
  useEffect(() => {
    if (!sanitizedTrip?.id || selectableBatches.length === 0) return;
    const dates = selectableBatches.map((b) => b.departureDate).filter(Boolean).sort();
    if (dates.length === 0) return;
    const startDate = dates[0];
    const endDate = dates[dates.length - 1];
    const controller = new AbortController();
    let active = true;

    fetchPublicDateAvailability(
      {
        productType: "share_tour",
        productId: sanitizedTrip.id,
        startDate,
        endDate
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
        // Non-blocking fallback to batch seats
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [sanitizedTrip?.id, selectableBatches]);

  // If currently selected batch is no longer selectable, clear it
  useEffect(() => {
    if (selectedBatchId && !selectableBatches.some((b) => b.id === selectedBatchId)) {
      setSelectedBatchId("");
      setSelectedDate("");
      setWniCount(0);
      setWnaCount(0);
      setServerQuote(null);
      setPricingError(null);
    }
  }, [selectableBatches, selectedBatchId]);

  // Fetch authoritative transaction quote from backend for the selected batch & guest counts
  useEffect(() => {
    if (!sanitizedTrip?.id || !selectedBatchId || (wniCount === 0 && wnaCount === 0)) {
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
        serviceType: "share_tour",
        serviceId: sanitizedTrip.id,
        batchId: selectedBatchId,
        date: selectedDate || undefined,
        wniCount,
        wnaCount
      },
      controller.signal
    )
      .then((quote) => {
        if (!active) return;
        setServerQuote(quote);
        setIsPricingLoading(false);
      })
      .catch((err: any) => {
        if (!active || err?.name === "AbortError") return;
        setServerQuote(null);
        setPricingError(err?.message || "Gagal memuat harga resmi dari server.");
        setIsPricingLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [sanitizedTrip?.id, selectedBatchId, selectedDate, wniCount, wnaCount]);

  const baseStartingPricing = useMemo(() => {
    if (!sanitizedTrip) return null;
    const referenceBatch =
      selectableBatches.length > 0
        ? (batches || []).find((b) => b.id === selectableBatches[0].id) || null
        : null;
    const wniRef = calculateMixedShareTourPricing(sanitizedTrip, referenceBatch, 1, 0);
    const wnaRef = calculateMixedShareTourPricing(sanitizedTrip, referenceBatch, 0, 1);
    return {
      ...wniRef,
      wniAvailable: wniRef.wniAvailable,
      wnaAvailable: wnaRef.wnaAvailable,
      wniUnitPriceIDR: wniRef.wniUnitPriceIDR,
      wnaUnitPriceIDR: wnaRef.wnaUnitPriceIDR,
      pricingPublished: wniRef.wniAvailable || wnaRef.wnaAvailable
    };
  }, [sanitizedTrip, selectableBatches, batches]);

  const mixedPricing: MixedTourPricingResult = useMemo(() => {
    if (!sanitizedTrip) return calculateMixedShareTourPricing({}, null, 0, 0);
    const batchWniAvail = Boolean(rawSelectedBatch && Number(rawSelectedBatch.price) >= 10000);
    const batchWnaAvail = Boolean(rawSelectedBatch && Number(rawSelectedBatch.wnaPriceIDR) >= 10000);
    const fallbackWniAvail = batchWniAvail || Boolean(sanitizedTrip.publicPricing?.hasWNIPrice ?? baseStartingPricing?.wniAvailable);
    const fallbackWnaAvail = batchWnaAvail || Boolean(sanitizedTrip.publicPricing?.hasWNAPrice ?? baseStartingPricing?.wnaAvailable);

    if (selectedBatchId && (wniCount > 0 || wnaCount > 0)) {
      if (serverQuote && serverQuote.wniCount === wniCount && serverQuote.wnaCount === wnaCount) {
        return serverQuote;
      }
      return {
        wniCount,
        wnaCount,
        totalPax: wniCount + wnaCount,
        surchargeMultiplier: 1.0,
        wniAvailable: fallbackWniAvail,
        wnaAvailable: fallbackWnaAvail,
        wniUnitPriceIDR: 0,
        wnaUnitPriceIDR: 0,
        wniSubtotalIDR: 0,
        wnaSubtotalIDR: 0,
        totalPriceIDR: 0,
        totalPriceUSD: 0,
        paymentAmountIDR: 0,
        pricingMethod: fallbackWniAvail || fallbackWnaAvail ? "automatic" : "unavailable",
        pricingPublished: fallbackWniAvail || fallbackWnaAvail,
        hasTieredPricing: false,
        tierPreview: [],
        unavailableReasons: []
      };
    }

    return {
      wniCount,
      wnaCount,
      totalPax: wniCount + wnaCount,
      surchargeMultiplier: 1.0,
      wniAvailable: fallbackWniAvail,
      wnaAvailable: fallbackWnaAvail,
      wniUnitPriceIDR: 0,
      wnaUnitPriceIDR: 0,
      wniSubtotalIDR: 0,
      wnaSubtotalIDR: 0,
      totalPriceIDR: 0,
      totalPriceUSD: 0,
      paymentAmountIDR: 0,
      pricingMethod: fallbackWniAvail || fallbackWnaAvail ? "automatic" : "unavailable",
      pricingPublished: fallbackWniAvail || fallbackWnaAvail,
      hasTieredPricing: false,
      tierPreview: [],
      unavailableReasons: []
    };
  }, [sanitizedTrip, rawSelectedBatch, selectedBatchId, wniCount, wnaCount, serverQuote, baseStartingPricing]);

  const formatIDR = (amountIDR: number) => {
    const safeIDR = Math.round(Number(amountIDR) || 0);
    if (safeIDR === 0) return "Rp 0";
    return formatPrice(idrToUSD(safeIDR), safeIDR);
  };

  if (!trip || !trip.id || !sanitizedTrip) {
    return (
      <div className="max-w-md mx-auto bg-white border border-[#E2E8E5] p-8 rounded-2xl text-center shadow-sm space-y-4 my-12">
        <div className="w-14 h-14 bg-amber-50 text-amber-700 rounded-2xl flex items-center justify-center mx-auto">
          <Compass className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-gray-900">Tour tidak ditemukan</h2>
        <p className="text-sm text-gray-500">
          Maaf, paket wisata yang Anda cari tidak ditemukan atau telah dinonaktifkan.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-5 py-2.5 bg-[#315B4F] hover:bg-[#24453c] text-white font-bold text-sm rounded-xl transition-colors cursor-pointer"
        >
          Kembali ke Katalog
        </button>
      </div>
    );
  }

  const handleSelectBatch = (batchId: string) => {
    setSelectedBatchId(batchId);
    const chosenOption = selectableBatches.find((b) => b.id === batchId);
    const chosenRaw = (batches || []).find((b) => b.id === batchId) || null;
    setSelectedDate(chosenOption?.departureDate || "");

    const maxSeats = Number(chosenOption?.availableSeats || 0);
    const preview = calculateMixedShareTourPricing(sanitizedTrip, chosenRaw, 1, 1);

    if (wniCount > 0 && wnaCount === 0 && preview.wniAvailable && maxSeats > 0) {
      setWniCount(Math.min(wniCount, maxSeats));
      setWnaCount(0);
    } else if (wnaCount > 0 && wniCount === 0 && preview.wnaAvailable && maxSeats > 0) {
      setWniCount(0);
      setWnaCount(Math.min(wnaCount, maxSeats));
    } else if (maxSeats > 0) {
      if (preview.wniAvailable) {
        setWniCount(1);
        setWnaCount(0);
      } else if (preview.wnaAvailable) {
        setWniCount(0);
        setWnaCount(1);
      } else {
        setWniCount(0);
        setWnaCount(0);
      }
    } else {
      setWniCount(0);
      setWnaCount(0);
    }
  };

  const galleryImages = useMemo(() => {
    const raw = [
      trip.coverImage || "",
      ...(Array.isArray(trip.gallery)
        ? trip.gallery
        : typeof trip.gallery === "string" && trip.gallery
          ? [trip.gallery]
          : [])
    ];
    return Array.from(new Set(raw.filter((s) => typeof s === "string" && s.trim().length > 0)));
  }, [trip.coverImage, trip.gallery]);

  const itinerary = Array.isArray(trip.itinerary) ? trip.itinerary : [];
  const included = Array.isArray(trip.included) ? trip.included : [];
  const excluded = Array.isArray(trip.excluded) ? trip.excluded : [];
  const whatsToBring = Array.isArray(trip.whatsToBring) ? trip.whatsToBring : [];
  const faqList = Array.isArray(trip.faq) ? trip.faq : [];
  const highlightText = Array.isArray(trip.highlight)
    ? (trip.highlight as string[]).filter(Boolean).join(", ")
    : typeof trip.highlight === "string"
      ? trip.highlight
      : "";

  const similarTrips = trips
    .filter((tr) => tr.id !== trip.id && tr.status !== "archived" && tr.status !== "draft")
    .slice(0, 3);

  const selectedDateAvailability = selectedDate ? availabilityMap[selectedDate] : undefined;
  const isSelectedDateUnavailable =
    selectedDateAvailability?.status === "sold_out" ||
    selectedDateAvailability?.status === "closed" ||
    mixedPricing.dateAvailability?.status === "sold_out" ||
    mixedPricing.dateAvailability?.status === "closed";

  const canProceed =
    Boolean(selectedBatchId) &&
    !isSelectedDateUnavailable &&
    !isPricingLoading &&
    !pricingError &&
    mixedPricing.totalPax > 0 &&
    mixedPricing.totalPriceIDR > 0 &&
    !(wniCount > 0 && wnaCount > 0) &&
    !(wniCount > 0 && !mixedPricing.wniAvailable) &&
    !(wnaCount > 0 && !mixedPricing.wnaAvailable);

  const scrollToBooking = () => {
    const el = document.getElementById("booking-section");
    if (el) el.scrollIntoView({ behavior: "smooth" });
  };

  const handleProceed = async () => {
    if (!canProceed) {
      scrollToBooking();
      return;
    }

    let finalTotalPriceIDR = mixedPricing.totalPriceIDR;

    // Refresh authoritative price & remaining quota right before entering checkout
    if (sanitizedTrip?.id && selectedBatchId && (wniCount > 0 || wnaCount > 0)) {
      setIsPricingLoading(true);
      setPricingError(null);
      try {
        const freshQuote = await fetchAuthoritativePricingQuote({
          serviceType: "share_tour",
          serviceId: sanitizedTrip.id,
          batchId: selectedBatchId,
          date: selectedDate || undefined,
          wniCount,
          wnaCount
        });
        setServerQuote(freshQuote);
        finalTotalPriceIDR = freshQuote.totalPriceIDR;
        if (freshQuote.dateAvailability && selectedDate) {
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
                seasonType: freshQuote.seasonalPricing?.seasonType || "normal",
                seasonLabel: freshQuote.seasonalPricing?.seasonLabel || "Harga Normal",
                appliedRuleId: freshQuote.seasonalPricing?.appliedRuleId || null,
                isPast: false
              }),
              date: selectedDate,
              status: da.status,
              usedQuantity: da.usedQuantity,
              remainingSlots: da.remainingSlots,
              capacity: da.capacity,
              isClosed: da.isClosed,
              selectable: da.status !== "sold_out" && da.status !== "closed",
              quotaUnit: da.quotaUnit
            }
          }));
          if (da.status === "sold_out" || da.status === "closed") {
            setPricingError(
              da.status === "closed"
                ? "Jadwal keberangkatan ini sedang ditutup. Silakan pilih jadwal lain."
                : "Kuota pada jadwal ini sudah penuh (Sold Out). Silakan pilih jadwal lain."
            );
            setIsPricingLoading(false);
            return;
          }
          const needed = da.quotaUnit === "per_participant" ? wniCount + wnaCount : 1;
          if (da.remainingSlots !== null && da.remainingSlots < needed) {
            setPricingError(
              `Sisa kuota pada jadwal ini tinggal ${da.remainingSlots} ${
                da.quotaUnit === "per_participant" ? "kursi" : "booking"
              }. Kurangi jumlah peserta atau pilih jadwal lain.`
            );
            setIsPricingLoading(false);
            return;
          }
        }
        setIsPricingLoading(false);
      } catch (err: any) {
        setPricingError(err?.message || "Gagal memverifikasi harga dan ketersediaan terbaru.");
        setIsPricingLoading(false);
        return;
      }
    }

    trackBookNowClick(trip.title, "Open Trip", trip.id);
    const resolvedNat: OpenTripBookingSelection["nationalityType"] =
      wnaCount > 0 ? wnaRegion : "WNI";

    onBook(selectedBatchId, {
      wniCount: wnaCount > 0 ? 0 : wniCount,
      wnaCount: wnaCount > 0 ? wnaCount : 0,
      wnaRegion,
      nationalityType: resolvedNat,
      expectedTotalPriceIDR: finalTotalPriceIDR
    });
  };

  const stickySummaryText = (() => {
    if (selectableBatches.length === 0) return "Belum ada jadwal aktif";
    if (!selectedBatchId) return "Pilih jadwal keberangkatan";
    if (mixedPricing.totalPax === 0) return "Pilih kategori & jumlah peserta";
    if (wniCount > 0) return `${wniCount} WNI`;
    if (wnaCount > 0) return `${wnaCount} WNA`;
    return "Pilih kategori & jumlah peserta";
  })();

  const toggleDay = (day: number) => {
    setExpandedDays((prev) => ({ ...prev, [day]: !prev[day] }));
  };

  return (
    <div className="space-y-6 sm:space-y-8 pb-28 lg:pb-16" id="trip-detail-page">
      {/* 1. COMPACT HERO BANNER */}
      <TourHeroBanner
        title={t(trip.title)}
        images={galleryImages}
        categoryLabel="Open Trip"
        durationLabel={t(trip.duration)}
        locationLabel={t(trip.location)}
        subtitle={t(trip.description)}
        backLabel="Katalog Open Trip"
        onBack={onBack}
        wniStartingPriceFormatted={
          baseStartingPricing?.wniAvailable ? formatIDR(baseStartingPricing.wniUnitPriceIDR) : null
        }
        wnaStartingPriceFormatted={
          baseStartingPricing?.wnaAvailable ? formatIDR(baseStartingPricing.wnaUnitPriceIDR) : null
        }
        priceUnavailableLabel="Harga publik belum tersedia"
        ctaLabel={selectableBatches.length > 0 ? "Pilih Jadwal & Pesan" : "Cek Ketersediaan"}
        onBookClick={scrollToBooking}
        onOpenLightbox={(idx) => {
          setLightboxIdx(idx);
          setIsLightboxOpen(true);
        }}
      />

      {/* 2. BOOKING MODULE + FULL DETAIL SECTIONS WITH STICKY FLOATING TOUR SUMMARY */}
      <BookingConfigurator
        mode="shared"
        selectedDate={selectedDate}
        onSelectDate={setSelectedDate}
        availableBatches={selectableBatches}
        selectedBatchId={selectedBatchId}
        onSelectBatch={handleSelectBatch}
        dateAvailabilityMap={availabilityMap}
        quotaUnit={productQuotaUnit}
        wniCount={wniCount}
        wnaCount={wnaCount}
        onChangeWniCount={setWniCount}
        onChangeWnaCount={setWnaCount}
        wnaRegion={wnaRegion}
        onChangeWnaRegion={setWnaRegion}
        pricing={mixedPricing}
        formatIDR={formatIDR}
        isPricingLoading={isPricingLoading}
        pricingError={pricingError}
        onProceed={handleProceed}
        tourMeta={{
          name: t(trip.title),
          image: galleryImages[0] || trip.coverImage,
          category: "Open Trip",
          duration: t(trip.duration),
          location: t(trip.location),
          wniStartingPriceFormatted: baseStartingPricing?.wniAvailable
            ? formatIDR(baseStartingPricing.wniUnitPriceIDR)
            : null,
          wnaStartingPriceFormatted: baseStartingPricing?.wnaAvailable
            ? formatIDR(baseStartingPricing.wnaUnitPriceIDR)
            : null,
          highlights: highlightText ? [t(highlightText)] : []
        }}
      >
      {/* 3. DETAIL INFORMASI PAKET (inside left column so right summary stays sticky throughout) */}
      <div className="space-y-6">
        {/* Overview & Highlight */}
        <section className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-6">
          <div className="md:col-span-7 space-y-2.5">
            <h2 className="text-lg sm:text-xl font-bold text-gray-900">
              {t("Trip Overview & Highlights")}
            </h2>
            <p className="text-sm text-gray-600 leading-relaxed whitespace-pre-line">
              {t(trip.description)}
            </p>
          </div>
          {highlightText && (
            <div className="md:col-span-5 bg-[#F6FAF8] rounded-xl border border-[#E2E8E5] p-4 space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#315B4F]">
                Highlight Perjalanan
              </p>
              <p className="text-sm text-gray-800 leading-relaxed">
                {t(highlightText)}
              </p>
            </div>
          )}
        </section>

        {/* Day-by-Day Itinerary */}
        <section
          id="itinerary-timeline-container"
          className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3.5">
            <div className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-[#315B4F]" />
              <h2 className="text-lg sm:text-xl font-bold text-gray-900">
                Rencana Perjalanan
              </h2>
            </div>
            {itinerary.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const anyOpen = Object.values(expandedDays).some(Boolean);
                  if (anyOpen) {
                    setExpandedDays({});
                  } else {
                    const all: Record<number, boolean> = {};
                    itinerary.forEach((it) => {
                      all[it.day] = true;
                    });
                    setExpandedDays(all);
                  }
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F4F7F5] hover:bg-gray-200 text-xs font-semibold text-gray-700 cursor-pointer"
              >
                {Object.values(expandedDays).some(Boolean) ? "Tutup Semua" : "Buka Semua"}
              </button>
            )}
          </div>

          {itinerary.length > 0 ? (
            <div className="divide-y divide-gray-100">
              {itinerary.map((it, idx) => {
                const isOpen = !!expandedDays[it.day];
                return (
                  <div key={idx} className="py-1">
                    <button
                      type="button"
                      onClick={() => toggleDay(it.day)}
                      className="w-full py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-xs font-bold text-[#315B4F] bg-[#F4F7F5] px-2.5 py-1 rounded-lg tabular-nums shrink-0">
                          Hari {it.day}
                        </span>
                        <span className="text-sm font-bold text-gray-900 truncate">
                          {t(it.title)}
                        </span>
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${
                          isOpen ? "rotate-180 text-[#315B4F]" : ""
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="pb-4 pl-0 sm:pl-16 space-y-3">
                        {(it.description || (it as any).activity) && (
                          <p className="text-xs sm:text-sm text-gray-600 leading-relaxed whitespace-pre-line">
                            {t(it.description || (it as any).activity)}
                          </p>
                        )}
                        {Array.isArray(it.timeSchedules) && it.timeSchedules.length > 0 && (
                          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {it.timeSchedules.map((sched, sIdx) => (
                              <li
                                key={sIdx}
                                className="flex items-start gap-2 text-xs text-gray-700 bg-[#F8FAF9] rounded-lg px-3 py-2"
                              >
                                <span className="font-bold text-[#315B4F] tabular-nums shrink-0">
                                  {sched.time}
                                </span>
                                <span>{t(sched.activity)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-gray-500 py-4 text-center">
              Rincian jadwal perjalanan sedang dipersiapkan oleh tim penyelenggara.
            </p>
          )}
        </section>

        {/* Includes & Excludes */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-[#315B4F] uppercase tracking-wider">
              {t("Price Includes")}
            </h3>
            <ul className="space-y-2">
              {included.length > 0 ? (
                included.map((inc, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs sm:text-sm text-gray-700">
                    <Check className="w-4 h-4 text-[#315B4F] shrink-0 mt-0.5" />
                    <span>{t(inc)}</span>
                  </li>
                ))
              ) : (
                <li className="text-xs text-gray-500">Informasi fasilitas termasuk akan dikonfirmasi.</li>
              )}
            </ul>
          </div>

          <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-gray-700 uppercase tracking-wider">
              {t("Price Excludes")}
            </h3>
            <ul className="space-y-2">
              {excluded.length > 0 ? (
                excluded.map((exc, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs sm:text-sm text-gray-600">
                    <X className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                    <span>{t(exc)}</span>
                  </li>
                ))
              ) : (
                <li className="text-xs text-gray-500">Tidak ada catatan fasilitas yang dikecualikan.</li>
              )}
            </ul>
          </div>
        </section>

        {/* What's to Bring Checklist */}
        {whatsToBring.length > 0 && (
          <section className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-[#315B4F]" />
                <h3 className="text-sm sm:text-base font-bold text-gray-900">
                  Perlengkapan yang Perlu Dibawa
                </h3>
              </div>
              <span className="text-xs font-semibold text-[#315B4F] tabular-nums">
                {Object.values(packedItems).filter(Boolean).length}/{whatsToBring.length} siap
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {whatsToBring.map((item, idx) => {
                const isChecked = !!packedItems[item];
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setPackedItems((prev) => ({ ...prev, [item]: !isChecked }))}
                    className={`flex items-start text-left gap-2.5 p-3 rounded-xl border transition-colors cursor-pointer ${
                      isChecked
                        ? "bg-[#F6FAF8] border-[#315B4F]/40 text-gray-500"
                        : "bg-white border-gray-200 hover:border-[#315B4F] text-gray-800"
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded border mt-0.5 flex items-center justify-center shrink-0 ${
                        isChecked ? "bg-[#315B4F] border-[#315B4F] text-white" : "border-gray-300"
                      }`}
                    >
                      {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    <span className={`text-xs sm:text-sm ${isChecked ? "line-through" : ""}`}>
                      {t(item)}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* FAQ */}
        {faqList.length > 0 && (
          <section className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs space-y-3">
            <div className="flex items-center gap-2">
              <HelpCircle className="w-5 h-5 text-[#315B4F]" />
              <h2 className="text-lg font-bold text-gray-900">Frequently Asked Questions</h2>
            </div>
            <div className="divide-y divide-gray-100">
              {faqList.map((item, idx) => {
                const isOpen = openFAQIndex === idx;
                return (
                  <div key={idx}>
                    <button
                      type="button"
                      onClick={() => setOpenFAQIndex(isOpen ? null : idx)}
                      className="w-full py-3.5 flex items-center justify-between gap-3 text-left text-sm font-semibold text-gray-900 hover:text-[#315B4F] cursor-pointer"
                    >
                      <span>{item.question}</span>
                      <span className="text-lg leading-none text-[#315B4F] shrink-0">
                        {isOpen ? "−" : "+"}
                      </span>
                    </button>
                    {isOpen && (
                      <p className="pb-3.5 text-xs sm:text-sm text-gray-600 leading-relaxed">
                        {item.answer}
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

      {/* Reviews */}
      <CustomerReviewsSection
        serviceType="sharetour"
        serviceId={trip.id}
        serviceName={trip.title}
      />

      {/* Similar Trips */}
      {similarTrips.length > 0 && (
        <section className="border-t border-[#E2E8E5] pt-8 space-y-5">
          <h2 className="text-xl font-bold text-gray-900">Open Trip Serupa</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {similarTrips.map((otherTrip) => {
              const otherSanitized = otherTrip.pricingConfig?.isPricingDraft
                ? { ...otherTrip, pricingConfig: undefined }
                : otherTrip;
              const otherPrice = calculateMixedShareTourPricing(otherSanitized, null, 1, 0);
              return (
                <button
                  key={otherTrip.id}
                  type="button"
                  onClick={() => onSelectTrip?.(otherTrip)}
                  className="text-left bg-white rounded-2xl border border-[#E2E8E5] overflow-hidden shadow-xs hover:shadow-md transition-all cursor-pointer flex flex-col group"
                >
                  <div className="h-44 w-full bg-gray-100 overflow-hidden">
                    <img
                      src={otherTrip.coverImage}
                      alt={t(otherTrip.title)}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-semibold text-[#315B4F] uppercase tracking-wider">
                        {[otherTrip.location, otherTrip.duration].filter(Boolean).join(" · ")}
                      </p>
                      <h3 className="text-sm font-bold text-gray-900 mt-1 line-clamp-1">
                        {t(otherTrip.title)}
                      </h3>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                      <span className="text-xs sm:text-sm font-bold text-[#315B4F] tabular-nums">
                        {otherPrice.wniAvailable
                          ? `${formatIDR(otherPrice.wniUnitPriceIDR)} /pax`
                          : "Cek jadwal"}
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

      {/* Mobile Sticky Bottom Bar + Expandable Summary Sheet */}
      <BookingStickyBar
        summaryText={stickySummaryText}
        totalFormatted={
          canProceed
            ? formatIDR(mixedPricing.totalPriceIDR)
            : baseStartingPricing?.wniAvailable
              ? `Mulai ${formatIDR(baseStartingPricing.wniUnitPriceIDR)}`
              : "Cek jadwal"
        }
        ctaLabel={canProceed ? "Lanjutkan" : "Pilih Jadwal"}
        onCtaClick={canProceed ? handleProceed : scrollToBooking}
        summaryDetails={{
          tourName: t(trip.title),
          image: galleryImages[0] || trip.coverImage,
          category: "Open Trip",
          duration: t(trip.duration),
          dateLabel: selectedDate || "Belum dipilih",
          participantLabel:
            mixedPricing.totalPax > 0
              ? wniCount > 0
                ? `${wniCount} WNI (${mixedPricing.totalPax} orang)`
                : `${wnaCount} WNA (${mixedPricing.totalPax} orang)`
              : "Belum dipilih",
          wniStartingPriceFormatted: baseStartingPricing?.wniAvailable
            ? formatIDR(baseStartingPricing.wniUnitPriceIDR)
            : null,
          wnaStartingPriceFormatted: baseStartingPricing?.wnaAvailable
            ? formatIDR(baseStartingPricing.wnaUnitPriceIDR)
            : null,
          statusLabel: isPricingLoading
            ? "Menghitung..."
            : pricingError
              ? "Gagal memuat tarif"
              : mixedPricing.pricingPublished
                ? "Tersedia"
                : "Belum dipublikasikan",
          highlights: highlightText ? [t(highlightText)] : []
        }}
      />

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

          <div
            className="max-w-5xl max-h-[82vh] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={galleryImages[lightboxIdx] || galleryImages[0]}
              alt={`${trip.title} ${lightboxIdx + 1}`}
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
