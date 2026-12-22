import React, { useState, useMemo, useEffect } from "react";
import { Trip, Batch, Booking } from "../types";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CreditCard,
  Loader2,
  MapPin,
  Receipt,
  ShieldCheck,
  Lock,
  Calendar,
  Users,
  Car
} from "lucide-react";
import { createBooking } from "../api";
import { useLanguageCurrency } from "../LanguageCurrencyContext";
import { processArtoPayPayment } from "../../lib/artopay";
import {
  calculateMixedPrivateTourPricing,
  calculateMixedShareTourPricing,
  fetchAuthoritativePricingQuote,
  type MixedTourPricingResult
} from "../../utils/pricingUtils";
import { getBookingCopy, formatBookingDate } from "../../utils/bookingI18n";
import {
  convertFromIDR,
  formatCurrencyValue,
  formatExchangeRateLabel,
} from "../../utils/exchangeRates";
import PromoCodeInput, { PromoValidationResult } from "../../components/PromoCodeInput";

interface BookingFormProps {
  trip: Trip;
  batch?: Batch | null;
  bookingType?: "private" | "shared";
  tourBookingType?: "private" | "shared";
  departureDate?: string;
  initialParticipants?: number;
  initialWniCount?: number;
  initialWnaCount?: number;
  initialWnaRegion?: "WNA_CHINA" | "WNA_EUROPE";
  expectedTotalPriceIDR?: number;
  initialUnitPrice?: number;
  initialUnitPriceUSD?: number;
  initialUnitPriceIDR?: number;
  surchargeMultiplier?: number;
  nationalityType?: "WNI" | "WNA" | "WNA_CHINA" | "WNA_EUROPE" | null;
  selectedVehicleRuleId?: string;
  selectedVehicleName?: string;
  onBack: () => void;
  onSuccess: (booking: Booking) => void;
}

const MONTH_NAMES_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

function formatDateID(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || "-";
  const [y, m, d] = isoDate.split("-").map(Number);
  return `${d} ${MONTH_NAMES_ID[m - 1]} ${y}`;
}

export default function BookingForm({
  trip,
  batch,
  bookingType = "shared",
  tourBookingType,
  departureDate,
  initialParticipants = 1,
  initialWniCount,
  initialWnaCount,
  initialWnaRegion = "WNA_EUROPE",
  expectedTotalPriceIDR,
  surchargeMultiplier = 1.0,
  nationalityType = "WNI",
  selectedVehicleRuleId,
  selectedVehicleName,
  onBack,
  onSuccess
}: BookingFormProps) {
  const { language, currency, exchangeRates, exchangeRatesError } = useLanguageCurrency();
  const c = useMemo(() => getBookingCopy(language), [language]);

  const isPrivate = bookingType === "private" || tourBookingType === "private" || !batch;
  const selectedDepartureDate = isPrivate
    ? departureDate || (batch ? batch.departureDate : new Date().toISOString().split("T")[0])
    : batch
      ? batch.departureDate
      : departureDate || new Date().toISOString().split("T")[0];

  const maxSeatsAllowed = isPrivate
    ? Math.max(1, Math.min(100, Number(trip.publicPricing?.maxPax || trip.pricingConfig?.maxPax || 50)))
    : Math.max(1, Number(batch?.availableSeats || 1));

  // Derive locked single-category count from Step 1 (NEVER mutated on Step 2, 3, or 4)
  const lockedSplit = useMemo(() => {
    const hasExplicit =
      initialWniCount !== undefined || initialWnaCount !== undefined;
    if (hasExplicit) {
      const wni = Math.max(0, Math.floor(Number(initialWniCount) || 0));
      const wna = Math.max(0, Math.floor(Number(initialWnaCount) || 0));
      if (wni > 0) return { wni: Math.min(wni, maxSeatsAllowed), wna: 0 };
      if (wna > 0) return { wni: 0, wna: Math.min(wna, maxSeatsAllowed) };
    }
    const safeTotal = Math.max(1, Math.min(initialParticipants, maxSeatsAllowed));
    const isLegacyWna =
      nationalityType === "WNA" ||
      nationalityType === "WNA_CHINA" ||
      nationalityType === "WNA_EUROPE";
    return isLegacyWna ? { wni: 0, wna: safeTotal } : { wni: safeTotal, wna: 0 };
  }, [initialWniCount, initialWnaCount, initialParticipants, maxSeatsAllowed, nationalityType]);

  // Unified 4-step flow: Step 1 is TourDetailView/BookingConfigurator; BookingForm handles Steps 2, 3, 4
  const [formStep, setFormStep] = useState<2 | 3 | 4>(2);
  const wniCount = lockedSplit.wni;
  const wnaCount = lockedSplit.wna;
  const selectedCategory: "WNI" | "WNA" = lockedSplit.wna > 0 ? "WNA" : "WNI";
  const wnaRegion: "WNA_CHINA" | "WNA_EUROPE" =
    nationalityType === "WNA_CHINA" ? "WNA_CHINA" : initialWnaRegion;

  // Traveler fields
  const [name, setName] = useState("");
  const [englishName, setEnglishName] = useState("");
  const [weChatId, setWeChatId] = useState("");
  const [xiaoHongShuId, setXiaoHongShuId] = useState("");
  const [city, setCity] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [email, setEmail] = useState("");
  const [flightNumber, setFlightNumber] = useState("");
  const [pickupLocation, setPickupLocation] = useState("");
  const [specialRequests, setSpecialRequests] = useState("");
  const [companionNames, setCompanionNames] = useState<string[]>(() =>
    Array(Math.max(0, lockedSplit.wni + lockedSplit.wna - 1)).fill("")
  );

  const [appliedPromo, setAppliedPromo] = useState<PromoValidationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [priceChangedState, setPriceChangedState] = useState<{
    message: string;
    serverTotalIDR: number;
    serverPricing: any;
  } | null>(null);
  const [confirmedTotalOverrideIDR, setConfirmedTotalOverrideIDR] = useState<number | undefined>(
    expectedTotalPriceIDR
  );

  const [summaryBooking, setSummaryBooking] = useState<any | null>(null);
  const [payLoading, setPayLoading] = useState(false);
  const [serverQuote, setServerQuote] = useState<MixedTourPricingResult | null>(null);
  const [isPricingLoading, setIsPricingLoading] = useState(false);
  const chosenVehicleRuleId = selectedVehicleRuleId || null;

  const isWniActive = selectedCategory === "WNI";
  const isWnaActive = selectedCategory === "WNA";
  const totalPax = isWniActive ? wniCount : wnaCount;
  const requiresChinaFields = isWnaActive && wnaCount > 0 && wnaRegion === "WNA_CHINA";
  const resolvedNationalityPayload: "WNI" | "WNA_CHINA" | "WNA_EUROPE" =
    isWnaActive ? wnaRegion : "WNI";

  // Keep companion array length synced with totalPax - 1
  useEffect(() => {
    const needed = Math.max(0, totalPax - 1);
    setCompanionNames((prev) => {
      if (prev.length === needed) return prev;
      if (prev.length < needed) return [...prev, ...Array(needed - prev.length).fill("")];
      return prev.slice(0, needed);
    });
  }, [totalPax]);

  // Sanitize unpublished draft pricing before running client-side preview
  const sanitizedTrip = useMemo(() => {
    if (trip.pricingConfig?.isPricingDraft) {
      return { ...trip, pricingConfig: undefined };
    }
    return trip;
  }, [trip]);

  useEffect(() => {
    if (!sanitizedTrip?.id || totalPax <= 0) {
      setServerQuote(null);
      setIsPricingLoading(false);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setIsPricingLoading(true);

    fetchAuthoritativePricingQuote(
      {
        serviceType: isPrivate ? "private_tour" : "share_tour",
        serviceId: sanitizedTrip.id,
        batchId: !isPrivate ? batch?.id : undefined,
        date: selectedDepartureDate || undefined,
        wniCount,
        wnaCount,
        selectedVehicleRuleId: chosenVehicleRuleId || undefined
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
        setIsPricingLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isPrivate, sanitizedTrip?.id, batch?.id, selectedDepartureDate, wniCount, wnaCount, totalPax, chosenVehicleRuleId]);

  const mixedPricing = useMemo(() => {
    if (serverQuote && serverQuote.wniCount === wniCount && serverQuote.wnaCount === wnaCount) {
      return serverQuote;
    }
    if (isPrivate) {
      return calculateMixedPrivateTourPricing(
        sanitizedTrip,
        wniCount,
        wnaCount,
        surchargeMultiplier,
        selectedDepartureDate || null,
        chosenVehicleRuleId
      );
    }
    return calculateMixedShareTourPricing(sanitizedTrip, batch, wniCount, wnaCount);
  }, [serverQuote, isPrivate, sanitizedTrip, batch, wniCount, wnaCount, surchargeMultiplier, selectedDepartureDate, chosenVehicleRuleId]);

  // Clear stale override when Step 1 selection props change
  useEffect(() => {
    setConfirmedTotalOverrideIDR(undefined);
    setPriceChangedState(null);
  }, [wniCount, wnaCount, chosenVehicleRuleId]);

  const effectiveExpectedTotalIDR = confirmedTotalOverrideIDR ?? mixedPricing.totalPriceIDR;

  const formatIDR = (amountIDR: number) => {
    const safeIDR = Math.round(Number(amountIDR) || 0);
    const res = convertFromIDR(safeIDR, currency, exchangeRates, language);
    if (!res.valid) {
      return `${formatCurrencyValue(safeIDR, "IDR")}`;
    }
    return res.formatted;
  };

  const activeConversionMeta = useMemo(() => {
    const baseTotal = Math.max(0, mixedPricing.totalPriceIDR - Math.max(0, Number(appliedPromo?.discount || 0)));
    return convertFromIDR(baseTotal, currency, exchangeRates, language);
  }, [mixedPricing.totalPriceIDR, appliedPromo?.discount, currency, exchangeRates, language]);

  const activeUnitPriceIDR = isWnaActive ? mixedPricing.wnaUnitPriceIDR : mixedPricing.wniUnitPriceIDR;

  const hasInvalidPricing =
    isPricingLoading ||
    totalPax === 0 ||
    mixedPricing.totalPriceIDR <= 0 ||
    (wniCount > 0 && wnaCount > 0) ||
    (isWniActive && !mixedPricing.wniAvailable) ||
    (isWnaActive && !mixedPricing.wnaAvailable);

  const validateStep2 = (): boolean => {
    if (!name.trim() || !englishName.trim() || !city.trim() || !email.trim()) {
      setErrorMsg(c.errRequiredBookerFields);
      return false;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg(c.errInvalidEmail);
      return false;
    }
    if (requiresChinaFields) {
      if (!weChatId.trim() || !xiaoHongShuId.trim()) {
        setErrorMsg(c.errRequiredChinaFields);
        return false;
      }
    } else if (!whatsapp.trim()) {
      setErrorMsg(c.errRequiredWhatsapp);
      return false;
    }
    setErrorMsg("");
    return true;
  };

  const validateStep3 = (): boolean => {
    if (!pickupLocation.trim()) {
      setErrorMsg(c.errRequiredPickup);
      return false;
    }
    if (hasInvalidPricing) {
      setErrorMsg(c.errInvalidPricing);
      return false;
    }
    if (totalPax > 1 && companionNames.some((n) => !n.trim())) {
      setErrorMsg(c.errRequiredCompanions);
      return false;
    }
    setErrorMsg("");
    return true;
  };

  const handleNextStep = () => {
    if (formStep === 2 && validateStep2()) {
      setFormStep(3);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (formStep === 3 && validateStep3()) {
      setFormStep(4);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleSubmit = async (e?: React.FormEvent, overrideExpectedIDR?: number) => {
    if (e) e.preventDefault();
    if (!validateStep2()) {
      setFormStep(2);
      return;
    }
    if (!validateStep3()) {
      setFormStep(3);
      return;
    }

    if (mixedPricing.requiresVehicleSelection) {
      setErrorMsg(c.errVehicleRequired);
      return;
    }

    setLoading(true);
    setErrorMsg("");

    const participantsList = [name.trim()];
    companionNames.forEach((n) => {
      if (n.trim()) participantsList.push(n.trim());
    });

    const expectedToSend = overrideExpectedIDR ?? effectiveExpectedTotalIDR;
    const effectiveVehicleRuleId = mixedPricing.selectedVehicleRuleId || chosenVehicleRuleId || undefined;
    const effectiveVehicleName = mixedPricing.selectedVehicleName || selectedVehicleName || undefined;

    try {
      const payload: any = {
        tripId: trip.id,
        ...(isPrivate ? {} : { batchId: batch?.id }),
        bookingType: isPrivate ? "private" : "shared",
        tourBookingType: isPrivate ? "private" : "shared",
        departureDate: selectedDepartureDate,
        // Customer's independent language & currency selections (server builds immutable snapshot)
        language,
        currency,
        ...(effectiveVehicleRuleId ? { selectedVehicleRuleId: effectiveVehicleRuleId } : {}),
        ...(effectiveVehicleName ? { selectedVehicleName: effectiveVehicleName } : {}),
        details: {
          language,
          currency,
          ...(effectiveVehicleRuleId ? { selectedVehicleRuleId: effectiveVehicleRuleId } : {}),
          ...(effectiveVehicleName ? { vehicleName: effectiveVehicleName, selectedVehicleName: effectiveVehicleName } : {})
        },
        fullName: name.trim(),
        customerName: name.trim(),
        email: email.toLowerCase().trim(),
        customerEmail: email.toLowerCase().trim(),
        phone: whatsapp.trim(),
        customerPhone: whatsapp.trim(),
        participantsCount: totalPax,
        wniCount,
        wnaCount,
        participantsNames: participantsList,
        proofOfPayment: "OJIRE_GATEWAY",
        status: "Pending",
        paymentStatus: "Pending Payment",
        totalPrice: mixedPricing.totalPriceUSD,
        totalPriceIDR: mixedPricing.totalPriceIDR,
        expectedTotalPriceIDR: expectedToSend > 0 ? expectedToSend : undefined,
        promoCode: appliedPromo?.code || undefined,
        discountAmount: appliedPromo?.discount || 0,
        nationalityType: resolvedNationalityPayload,
        pickupLocation: pickupLocation.trim(),
        specialRequests: specialRequests.trim(),
        paymentMethod: "OJIRE_GATEWAY",
        participantData: {
          name: name.trim(),
          englishName: englishName.trim(),
          weChatId: requiresChinaFields ? weChatId.trim() : "",
          xiaoHongShuId: requiresChinaFields ? xiaoHongShuId.trim() : "",
          city: city.trim(),
          whatsapp: whatsapp.trim(),
          email: email.toLowerCase().trim(),
          flightNumber: flightNumber ? flightNumber.toUpperCase().trim() : "",
          pickupLocation: pickupLocation.trim(),
          specialRequests: specialRequests.trim(),
          paymentMethod: "OJIRE_GATEWAY",
          nationalityType: resolvedNationalityPayload,
          language,
          currency,
          wniCount,
          wnaCount,
          wnaRegion: wnaCount > 0 ? wnaRegion : undefined,
          ...(effectiveVehicleRuleId ? { selectedVehicleRuleId: effectiveVehicleRuleId } : {}),
          ...(effectiveVehicleName ? { selectedVehicleName: effectiveVehicleName } : {}),
          promoCode: appliedPromo?.code || undefined,
          discountAmount: appliedPromo?.discount || 0
        },
        adminNotes: ""
      };

      const result = await createBooking(payload);

      if (result && (result.bookingCode || result.id)) {
        try {
          const code = result.bookingCode || result.id;
          const stored = JSON.parse(localStorage.getItem("sj_customer_booking_codes") || "[]");
          if (!stored.includes(code)) {
            stored.unshift(code);
            localStorage.setItem("sj_customer_booking_codes", JSON.stringify(stored.slice(0, 20)));
          }
        } catch {}
      }

      setPriceChangedState(null);
      setSummaryBooking(result);
      setLoading(false);
      setTimeout(() => {
        const el = document.getElementById("booking-summary-module");
        if (el) el.scrollIntoView({ behavior: "smooth" });
      }, 50);
    } catch (err: any) {
      setLoading(false);
      if (err?.status === 409 && err?.code === "PRICE_CHANGED" && err?.serverPricing) {
        setPriceChangedState({
          message:
            err.message ||
            "Tarif telah diperbarui oleh Admin. Silakan konfirmasi total harga terbaru di bawah ini.",
          serverTotalIDR: Number(err.serverPricing.totalPriceIDR || 0),
          serverPricing: err.serverPricing
        });
        return;
      }
      if (err?.status === 409 && (err?.code === "SLOT_UNAVAILABLE" || err?.code === "DATE_CLOSED")) {
        setErrorMsg(
          err?.message ||
            (err?.code === "DATE_CLOSED"
              ? "Tanggal keberangkatan ini sedang ditutup oleh Admin. Silakan kembali dan pilih tanggal keberangkatan lain."
              : "Maaf, kuota untuk tanggal keberangkatan ini baru saja penuh atau sedang dipesan pelanggan lain. Silakan kembali dan pilih tanggal keberangkatan lain.")
        );
        return;
      }
      setErrorMsg(err?.message || "Gagal menyimpan pemesanan. Silakan periksa kembali data dan koneksi Anda.");
    }
  };

  const getSummaryFinalAmount = (b: any): number => {
    if (!b) return 0;
    if (b.paymentAmount !== undefined && b.paymentAmount !== null && Number(b.paymentAmount) > 0) {
      return Number(b.paymentAmount);
    }
    const disc = Math.max(0, Number(b.discount || 0));
    const base =
      Number(b.baseAmount) > 0
        ? Number(b.baseAmount)
        : Number(b.totalPriceIDR) > 0 && disc > 0
          ? Number(b.totalPriceIDR) + disc
          : Number(b.totalPriceIDR || mixedPricing.totalPriceIDR || 0);
    const unique = Number(b.uniqueCode || 0);
    return Math.max(0, base - disc) + unique;
  };

  const handlePayFromSummary = async () => {
    if (!summaryBooking) return;
    setPayLoading(true);
    setErrorMsg("");

    const targetOrderId = summaryBooking.bookingCode || summaryBooking.id;
    const finalPayableIDR = getSummaryFinalAmount(summaryBooking);
    const summaryBase =
      Number(summaryBooking.baseAmount) > 0
        ? Number(summaryBooking.baseAmount)
        : Number(summaryBooking.totalPriceIDR) > 0 && Number(summaryBooking.discount) > 0
          ? Number(summaryBooking.totalPriceIDR) + Number(summaryBooking.discount)
          : Number(summaryBooking.totalPriceIDR || mixedPricing.totalPriceIDR || 0);

    try {
      await processArtoPayPayment({
        orderId: targetOrderId,
        amount: finalPayableIDR,
        currency: "IDR",
        description: isPrivate
          ? `Private Tour: ${trip.title} (${selectedDepartureDate}, ${totalPax} Pax)`
          : `Open Trip: ${trip.title} (${selectedDepartureDate}, ${totalPax} Pax)`,
        customerName: name.trim(),
        customerEmail: email.toLowerCase().trim(),
        customerPhone: whatsapp.trim(),
        metadata: {
          bookingId: summaryBooking.id,
          bookingCode: summaryBooking.bookingCode,
          tourId: trip.id,
          tourName: trip.title,
          travelDate: selectedDepartureDate,
          nationality: resolvedNationalityPayload,
          wniCount,
          wnaCount,
          pax: totalPax,
          amountUSD: mixedPricing.totalPriceUSD,
          amountIDR: summaryBase,
          baseAmount: summaryBase,
          discount: Number(summaryBooking.discount || 0),
          uniqueCode: Number(summaryBooking.uniqueCode || 0),
          paymentAmount: finalPayableIDR,
          amount: finalPayableIDR,
          currency: "IDR",
          pickupLocation: pickupLocation.trim(),
          specialRequests: specialRequests.trim()
        },
        onSuccess: () => {
          setPayLoading(false);
          onSuccess(summaryBooking);
        },
        onPending: () => {
          setPayLoading(false);
          onSuccess(summaryBooking);
        },
        onError: (payErr) => {
          setPayLoading(false);
          setErrorMsg(
            payErr.message || "Gagal menghubungkan ke ArtoPay Gateway. Silakan coba kembali."
          );
        }
      });
    } catch (payError: any) {
      setPayLoading(false);
      setErrorMsg(payError.message || "Gagal memproses transaksi ArtoPay Gateway.");
    }
  };

  // PAYMENT SUMMARY SCREEN (after booking is saved on server)
  if (summaryBooking) {
    const finalAmountIDR = getSummaryFinalAmount(summaryBooking);
    const snap = summaryBooking.details?.pricingSnapshot || summaryBooking.tourSnapshot?.pricingSnapshot || {};
    const savedBase =
      Number(summaryBooking.baseAmount) > 0
        ? Number(summaryBooking.baseAmount)
        : Number(summaryBooking.totalPriceIDR || mixedPricing.totalPriceIDR || 0);
    const bookedCurrency = (summaryBooking.currency || currency || "IDR") as "IDR" | "USD" | "CNY";
    const bookedRate = Number(summaryBooking.exchangeRate || 0);
    const displayConvertedFinal =
      bookedCurrency !== "IDR" && bookedRate > 0
        ? formatCurrencyValue(finalAmountIDR / bookedRate, bookedCurrency)
        : bookedCurrency !== "IDR"
          ? formatIDR(finalAmountIDR)
          : null;

    return (
      <div className="space-y-6 pb-16 max-w-xl mx-auto" id="booking-summary-module">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSummaryBooking(null)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold text-gray-700 hover:border-[#315B4F] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-[#315B4F]" />
            <span>{c.editDetailsButton}</span>
          </button>
          <span className="text-xs font-semibold text-[#315B4F]">
            {c.awaitingPayment}
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2E8E5] p-6 sm:p-8 shadow-sm space-y-6">
          <div className="text-center space-y-1.5 pb-4 border-b border-gray-100">
            <div className="w-12 h-12 rounded-2xl bg-[#F4F7F5] text-[#315B4F] flex items-center justify-center mx-auto">
              <Receipt className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-bold text-gray-900">{c.paymentSummaryTitle}</h2>
            <p className="text-xs text-gray-500">
              {c.bookingCodeLabel}: <strong className="text-gray-900 tabular-nums">{summaryBooking.bookingCode || summaryBooking.id}</strong>
            </p>
          </div>

          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">{c.packageLabel}</dt>
              <dd className="font-semibold text-gray-900 text-right">{trip.title}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">{c.leadGuestLabel}</dt>
              <dd className="font-semibold text-gray-900 text-right">{name}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">{c.summaryDate}</dt>
              <dd className="font-semibold text-gray-900 tabular-nums">{formatBookingDate(selectedDepartureDate, language)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">{c.summaryTotalParticipants}</dt>
              <dd className="font-semibold text-gray-900 tabular-nums">
                {[
                  (snap.wniCount ?? wniCount) > 0 ? `${snap.wniCount ?? wniCount} WNI` : null,
                  (snap.wnaCount ?? wnaCount) > 0 ? `${snap.wnaCount ?? wnaCount} WNA` : null
                ].filter(Boolean).join(" + ")}
              </dd>
            </div>
            {bookedCurrency !== "IDR" && bookedRate > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-gray-500">{c.reviewExchangeRateUsed}</dt>
                <dd className="font-semibold text-gray-900 tabular-nums">
                  {formatExchangeRateLabel(bookedCurrency, bookedRate)}
                </dd>
              </div>
            )}
          </dl>

          <div className="rounded-xl bg-[#1A312A] text-white p-5 space-y-2.5">
            <div className="flex justify-between text-xs text-white/80">
              <span>{c.packageTotalLabel}</span>
              <span className="font-semibold tabular-nums">{formatCurrencyValue(savedBase, "IDR")}</span>
            </div>
            {Number(summaryBooking.discount || 0) > 0 && (
              <div className="flex justify-between text-xs text-[#FFEC8C]">
                <span>{c.promoDiscountLabel} {summaryBooking.promoCode ? `(${summaryBooking.promoCode})` : ""}</span>
                <span className="font-semibold tabular-nums">
                  - {formatCurrencyValue(Number(summaryBooking.discount), "IDR")}
                </span>
              </div>
            )}
            <div className="flex justify-between text-xs text-white/80">
              <span>{c.uniqueCodeLabel}</span>
              <span className="font-semibold text-[#FFEC8C] tabular-nums">
                + {formatCurrencyValue(Number(summaryBooking.uniqueCode || 0), "IDR")}
              </span>
            </div>
            <div className="flex justify-between items-baseline pt-3 border-t border-white/15">
              <span className="text-xs font-bold uppercase tracking-wider text-white/90">
                {c.totalPayableLabel}
              </span>
              <div className="text-right">
                <span className="text-xl font-bold text-[#FFEC8C] tabular-nums block">
                  {displayConvertedFinal || formatCurrencyValue(finalAmountIDR, "IDR")}
                </span>
                {bookedCurrency !== "IDR" && (
                  <span className="text-[11px] text-white/70 tabular-nums">
                    {formatCurrencyValue(finalAmountIDR, "IDR")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
              {errorMsg}
            </div>
          )}

          <button
            id="btn-pay-summary-artopay"
            type="button"
            onClick={handlePayFromSummary}
            disabled={payLoading}
            className="w-full min-h-[48px] px-6 py-3 rounded-xl bg-[#FFEC8C] hover:bg-[#f5df70] disabled:bg-gray-200 disabled:text-gray-500 text-[#1A312A] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {payLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{c.connectingPayment}</span>
              </>
            ) : (
              <>
                <CreditCard className="w-4 h-4" />
                <span>{c.payButtonLabel(formatCurrencyValue(finalAmountIDR, "IDR"))}</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>

          <div className="text-center">
            <button
              type="button"
              onClick={() => {
                window.location.hash = `#/bookings?code=${encodeURIComponent(
                  summaryBooking.bookingCode || summaryBooking.id || ""
                )}`;
              }}
              className="text-xs font-medium text-gray-600 hover:text-[#315B4F] cursor-pointer"
            >
              {c.checkStatusLater}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const steps: Array<{ num: 1 | 2 | 3 | 4; label: string }> = [
    { num: 1, label: c.steps.step1 },
    { num: 2, label: c.steps.step2 },
    { num: 3, label: c.steps.step3 },
    { num: 4, label: c.steps.step4 }
  ];

  const promoDiscount = Math.max(0, Number(appliedPromo?.discount || 0));
  const previewAfterPromoIDR = Math.max(0, mixedPricing.totalPriceIDR - promoDiscount);

  return (
    <div className="space-y-6 pb-16" id="booking-registration-module">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          id="btn-back-to-tour-detail"
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-white border border-gray-200 hover:border-[#315B4F] text-xs sm:text-sm font-semibold text-gray-700 cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-4 h-4 text-[#315B4F]" />
          <span>{c.backToStep1}</span>
        </button>

        <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-gray-500">
          <ShieldCheck className="w-4 h-4 text-[#315B4F]" />
          {c.serverVerifiedBadge}
        </span>
      </div>

      {/* Unified 4-Step Progress Indicator */}
      <nav aria-label={c.steps.stepOf4(formStep)} className="bg-white rounded-2xl border border-[#E2E8E5] p-3 sm:p-4">
        <ol className="grid grid-cols-4 gap-1.5 sm:gap-2">
          {steps.map((s) => {
            const isActive = formStep === s.num;
            const isDone = s.num < formStep;
            return (
              <li key={s.num}>
                <button
                  type="button"
                  onClick={() => {
                    if (s.num === 1) {
                      onBack();
                    } else if (s.num < formStep) {
                      setFormStep(s.num as 2 | 3 | 4);
                    }
                  }}
                  disabled={s.num > formStep}
                  className={`w-full flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 px-2 py-2 rounded-xl text-[11px] sm:text-xs font-semibold transition-colors ${
                    isActive
                      ? "bg-[#315B4F] text-white"
                      : isDone
                        ? "bg-[#F4F7F5] text-[#315B4F] cursor-pointer hover:bg-[#e5ede9]"
                        : "text-gray-400 cursor-default"
                  }`}
                >
                  <span
                    className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full text-[10px] sm:text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                      isActive
                        ? "bg-[#FFEC8C] text-[#1A312A]"
                        : isDone
                          ? "bg-[#315B4F] text-white"
                          : "bg-gray-100 text-gray-400"
                    }`}
                  >
                    {isDone ? <Check className="w-3.5 h-3.5" /> : s.num}
                  </span>
                  <span className="hidden sm:inline truncate">{s.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {exchangeRatesError && currency !== "IDR" && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>{c.rateUnavailableBanner(currency)}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left/Main Form Steps */}
        <form onSubmit={handleSubmit} className="lg:col-span-7 xl:col-span-8 space-y-5">
          <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-xs space-y-5">
            {errorMsg && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs sm:text-sm text-rose-800">
                {errorMsg}
              </div>
            )}

            {priceChangedState && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-4 space-y-3">
                <div className="flex items-start gap-2.5 text-sm text-amber-900">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">{c.errPriceChangedTitle}</p>
                    <p className="text-xs">{priceChangedState.message}</p>
                    <p className="text-xs font-bold tabular-nums">
                      {c.reviewFinalTotal}: {formatIDR(priceChangedState.serverTotalIDR)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const updatedTotal = priceChangedState.serverTotalIDR;
                    setConfirmedTotalOverrideIDR(updatedTotal);
                    setPriceChangedState(null);
                    handleSubmit(undefined, updatedTotal);
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#315B4F] text-white text-xs font-bold hover:bg-[#24453c] cursor-pointer"
                >
                  {c.errPriceChangedAccept}
                </button>
              </div>
            )}

            {/* STEP 2: DATA PEMESAN */}
            {formStep === 2 && (
              <div className="space-y-5">
                <div className="border-b border-gray-100 pb-3">
                  <h2 className="text-lg font-bold text-gray-900">{c.step2Title}</h2>
                  <p className="text-xs text-gray-500 mt-0.5">{c.step2Subtitle}</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="book-fullName" className="text-xs font-semibold text-gray-700 block">
                      {c.fullNameLabel} <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="book-fullName"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={requiresChinaFields ? c.fullNamePlaceholderChina : c.fullNamePlaceholder}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="book-englishName" className="text-xs font-semibold text-gray-700 block">
                      {c.englishNameLabel} <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="book-englishName"
                      type="text"
                      required
                      value={englishName}
                      onChange={(e) => setEnglishName(e.target.value)}
                      placeholder={c.englishNamePlaceholder}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  {requiresChinaFields && (
                    <>
                      <div className="space-y-1.5">
                        <label htmlFor="book-weChatId" className="text-xs font-semibold text-gray-700 block">
                          {c.weChatLabel} <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id="book-weChatId"
                          type="text"
                          required
                          value={weChatId}
                          onChange={(e) => setWeChatId(e.target.value)}
                          placeholder={c.weChatPlaceholder}
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="book-redId" className="text-xs font-semibold text-gray-700 block">
                          {c.redIdLabel} <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id="book-redId"
                          type="text"
                          required
                          value={xiaoHongShuId}
                          onChange={(e) => setXiaoHongShuId(e.target.value)}
                          placeholder={c.redIdPlaceholder}
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                        />
                      </div>
                    </>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="book-city" className="text-xs font-semibold text-gray-700 block">
                      {c.cityLabel} <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="book-city"
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder={wnaCount > 0 ? c.cityPlaceholderIntl : c.cityPlaceholderId}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="book-whatsapp" className="text-xs font-semibold text-gray-700 block">
                      {c.whatsappLabel} {!requiresChinaFields && <span className="text-rose-500">*</span>}
                    </label>
                    <input
                      id="book-whatsapp"
                      type="tel"
                      required={!requiresChinaFields}
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(e.target.value)}
                      placeholder="+62 812-3456-7890"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <label htmlFor="book-email" className="text-xs font-semibold text-gray-700 block">
                      {c.emailLabel} <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="book-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={c.emailPlaceholder}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>
                </div>

                <div className="pt-2 flex flex-col-reverse sm:flex-row justify-between gap-3">
                  <button
                    type="button"
                    onClick={onBack}
                    className="min-h-[46px] px-5 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                  >
                    {c.backButton}
                  </button>
                  <button
                    type="button"
                    onClick={handleNextStep}
                    className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#24453c] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>{c.continueToStep3}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: LOKASI PENJEMPUTAN — STRICTLY READ-ONLY PARTICIPANT/DATE/PRICE SUMMARY */}
            {formStep === 3 && (
              <div className="space-y-5" data-testid="booking-step-3-pickup">
                <div className="border-b border-gray-100 pb-3">
                  <h2 className="text-lg font-bold text-gray-900">{c.step3Title}</h2>
                  <p className="text-xs text-gray-500 mt-0.5">{c.step3Subtitle}</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5 sm:col-span-2">
                    <label htmlFor="book-pickupLocation" className="text-xs font-semibold text-gray-700 block">
                      {c.pickupLabel} <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-[#315B4F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="book-pickupLocation"
                        type="text"
                        required
                        value={pickupLocation}
                        onChange={(e) => setPickupLocation(e.target.value)}
                        placeholder={c.pickupPlaceholder}
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="book-flightNumber" className="text-xs font-semibold text-gray-700 block">
                      {c.flightLabel}
                    </label>
                    <input
                      id="book-flightNumber"
                      type="text"
                      value={flightNumber}
                      onChange={(e) => setFlightNumber(e.target.value)}
                      placeholder={c.flightPlaceholder}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="book-specialRequests" className="text-xs font-semibold text-gray-700 block">
                      {c.notesLabel}
                    </label>
                    <input
                      id="book-specialRequests"
                      type="text"
                      value={specialRequests}
                      onChange={(e) => setSpecialRequests(e.target.value)}
                      placeholder={c.notesPlaceholder}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>
                </div>

                {/* READ-ONLY LOCKED SUMMARY (NO +/- buttons, NO category toggles, NO vehicle switchers!) */}
                <div
                  className="rounded-xl border border-[#DCE5E0] bg-[#F6FAF8] p-4 space-y-3"
                  data-testid="step3-locked-summary"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Lock className="w-4 h-4 text-[#315B4F] shrink-0" />
                      <p className="text-xs font-bold text-[#1A312A]">{c.lockedConfigTitle}</p>
                    </div>
                    <button
                      type="button"
                      onClick={onBack}
                      data-testid="step3-edit-in-step1"
                      className="text-xs font-bold text-[#315B4F] underline underline-offset-2 hover:text-[#1A312A] cursor-pointer text-left sm:text-right"
                    >
                      {c.editInStep1Button}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1 border-t border-[#DCE5E0]">
                    <div className="flex items-start gap-2">
                      <Calendar className="w-4 h-4 text-[#315B4F] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-gray-500">{c.summaryDate}</p>
                        <p className="font-bold text-gray-900">{formatBookingDate(selectedDepartureDate, language)}</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <Users className="w-4 h-4 text-[#315B4F] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-gray-500">{c.reviewParticipants}</p>
                        <p className="font-bold text-gray-900">
                          {isWnaActive ? "WNA" : "WNI"} · {totalPax} {c.paxUnit}
                        </p>
                      </div>
                    </div>
                    {(mixedPricing.selectedVehicleName || selectedVehicleName) && (
                      <div className="flex items-start gap-2">
                        <Car className="w-4 h-4 text-[#315B4F] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-gray-500">{c.reviewVehicle}</p>
                          <p className="font-bold text-gray-900">
                            {mixedPricing.selectedVehicleName || selectedVehicleName}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <p className="text-[11px] text-gray-500">{c.lockedConfigHint}</p>
                </div>

                {/* Companion Names (identity only — count is locked from Step 1) */}
                {totalPax > 1 && (
                  <div className="pt-3 border-t border-gray-100 space-y-3">
                    <p className="text-xs font-bold text-gray-800">
                      {c.companionsTitle(totalPax - 1)}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {companionNames.map((cName, idx) => (
                        <input
                          key={idx}
                          id={`companion-${idx}`}
                          type="text"
                          required
                          value={cName}
                          onChange={(e) => {
                            const updated = [...companionNames];
                            updated[idx] = e.target.value;
                            setCompanionNames(updated);
                          }}
                          placeholder={c.companionPlaceholder(idx + 2)}
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                        />
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-2 flex flex-col-reverse sm:flex-row justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setFormStep(2)}
                    className="min-h-[46px] px-5 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                  >
                    {c.backButton}
                  </button>
                  <button
                    type="button"
                    onClick={handleNextStep}
                    className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#24453c] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>{c.continueToStep4}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 4: KONFIRMASI BOOKING */}
            {formStep === 4 && (
              <div className="space-y-5" data-testid="booking-step-4-confirmation">
                <div className="border-b border-gray-100 pb-3">
                  <h2 className="text-lg font-bold text-gray-900">{c.step4Title}</h2>
                  <p className="text-xs text-gray-500 mt-0.5">{c.step4Subtitle}</p>
                </div>

                <dl className="divide-y divide-gray-100 text-sm">
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">{c.reviewTourName}</dt>
                    <dd className="font-semibold text-gray-900 text-right">{trip.title}</dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">{c.reviewDate}</dt>
                    <dd className="font-semibold text-gray-900 tabular-nums">{formatBookingDate(selectedDepartureDate, language)}</dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">{c.reviewParticipants}</dt>
                    <dd className="font-semibold text-gray-900 tabular-nums">
                      {isWnaActive ? "WNA" : "WNI"} · {totalPax} {c.paxUnit}
                    </dd>
                  </div>
                  {(mixedPricing.selectedVehicleName || selectedVehicleName) && (
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-gray-500">{c.reviewVehicle}</dt>
                      <dd className="font-semibold text-gray-900 text-right">
                        {mixedPricing.selectedVehicleName || selectedVehicleName}
                      </dd>
                    </div>
                  )}
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">{c.reviewBooker}</dt>
                    <dd className="font-semibold text-gray-900 text-right">{name} ({englishName})</dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">{c.reviewContact}</dt>
                    <dd className="font-semibold text-gray-900 text-right break-all">
                      {email}{whatsapp ? ` · ${whatsapp}` : ""}
                      {requiresChinaFields && weChatId ? ` · WeChat: ${weChatId}` : ""}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">{c.reviewPickup}</dt>
                    <dd className="font-semibold text-gray-900 text-right">{pickupLocation}</dd>
                  </div>
                  {flightNumber.trim() && (
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-gray-500">{c.reviewFlight}</dt>
                      <dd className="font-semibold text-gray-900 text-right">{flightNumber.toUpperCase().trim()}</dd>
                    </div>
                  )}
                  {specialRequests.trim() && (
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-gray-500">{c.reviewNotes}</dt>
                      <dd className="font-medium text-gray-800 text-right">{specialRequests.trim()}</dd>
                    </div>
                  )}
                  {companionNames.length > 0 && (
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-gray-500">{c.reviewCompanions}</dt>
                      <dd className="font-medium text-gray-800 text-right">{companionNames.join(", ")}</dd>
                    </div>
                  )}
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">{c.reviewPricePerPerson}</dt>
                    <dd className="font-semibold text-gray-900 tabular-nums text-right">
                      {formatIDR(activeUnitPriceIDR)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">{c.reviewCurrencySelected}</dt>
                    <dd className="font-semibold text-gray-900 text-right">{currency}</dd>
                  </div>
                  {currency !== "IDR" && (
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-gray-500">{c.reviewExchangeRateUsed}</dt>
                      <dd className="font-semibold text-gray-900 tabular-nums text-right">
                        {activeConversionMeta.valid
                          ? formatExchangeRateLabel(currency, activeConversionMeta.exchangeRate)
                          : activeConversionMeta.error}
                      </dd>
                    </div>
                  )}
                  {promoDiscount > 0 && (
                    <div className="py-2.5 flex justify-between gap-4 text-[#315B4F]">
                      <dt>{c.reviewPromoDiscount} ({appliedPromo?.code})</dt>
                      <dd className="font-bold tabular-nums text-right">- {formatIDR(promoDiscount)}</dd>
                    </div>
                  )}
                  <div className="py-3 flex items-baseline justify-between gap-4">
                    <dt className="text-sm font-bold text-gray-900">{c.reviewFinalTotal}</dt>
                    <dd className="text-right">
                      <span className="text-lg font-bold text-[#315B4F] tabular-nums block">
                        {formatIDR(previewAfterPromoIDR)}
                      </span>
                      {currency !== "IDR" && (
                        <span className="text-[11px] text-gray-500 tabular-nums">
                          Base: {formatCurrencyValue(previewAfterPromoIDR, "IDR")}
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>

                <p className="text-[11px] text-gray-500 bg-[#F6FAF8] border border-[#DCE5E0] rounded-xl p-3">
                  {c.reviewSettlementNote}
                </p>

                {/* Promo Code */}
                <div className="pt-1">
                  <PromoCodeInput
                    amount={mixedPricing.totalPriceIDR}
                    onPromoChange={(res) => setAppliedPromo(res)}
                    theme="light"
                  />
                </div>

                <div className="pt-2 flex flex-col-reverse sm:flex-row justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setFormStep(3)}
                    className="min-h-[48px] px-5 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                  >
                    {c.editDetailsButton}
                  </button>
                  <button
                    id="btn-submit-booking-form"
                    type="submit"
                    disabled={loading || hasInvalidPricing}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#FFEC8C] hover:bg-[#f5df70] disabled:bg-gray-200 disabled:text-gray-500 text-[#1A312A] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{c.savingBooking}</span>
                      </>
                    ) : (
                      <>
                        <Receipt className="w-4 h-4" />
                        <span>{c.confirmBookingButton}</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </form>

        {/* Right Sticky Summary Rail (always read-only) */}
        <aside className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-24">
          <div className="bg-white rounded-2xl border border-[#E2E8E5] p-5 sm:p-6 shadow-sm space-y-4">
            <div className="pb-3 border-b border-gray-100">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#315B4F]">
                {isPrivate ? "Private Tour" : "Open Trip"}
              </p>
              <h3 className="text-base font-bold text-gray-900 leading-snug mt-0.5">
                {trip.title}
              </h3>
              <p className="text-xs text-gray-500 mt-1">
                {formatBookingDate(selectedDepartureDate, language)} · {trip.duration}
              </p>
            </div>

            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-gray-500">{c.summaryCategory}</dt>
                <dd className="font-semibold text-gray-900">{isWnaActive ? "WNA" : "WNI"}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-gray-600">
                  {isWniActive ? "WNI" : "WNA"} ({totalPax} pax)
                  {totalPax > 0 && activeUnitPriceIDR > 0 && (
                    <span className="block text-[11px] text-gray-400 tabular-nums">
                      {totalPax} × {formatIDR(activeUnitPriceIDR)}
                    </span>
                  )}
                </dt>
                <dd className="font-semibold text-gray-900 tabular-nums whitespace-nowrap">
                  {formatIDR(isWniActive ? mixedPricing.wniSubtotalIDR : mixedPricing.wnaSubtotalIDR)}
                </dd>
              </div>

              {(mixedPricing.selectedVehicleName || selectedVehicleName) && (
                <div className="flex justify-between gap-2 text-xs">
                  <dt className="text-gray-500">{c.summaryVehicle}</dt>
                  <dd className="font-semibold text-gray-900 text-right">
                    {mixedPricing.selectedVehicleName || selectedVehicleName}
                  </dd>
                </div>
              )}

              {promoDiscount > 0 && (
                <div className="flex justify-between gap-2 text-[#315B4F] text-xs pt-2 border-t border-gray-100">
                  <dt>{c.reviewPromoDiscount} ({appliedPromo?.code})</dt>
                  <dd className="font-bold tabular-nums">- {formatIDR(promoDiscount)}</dd>
                </div>
              )}
            </dl>

            <div className="pt-3 border-t border-gray-200 flex items-baseline justify-between gap-3">
              <span className="text-sm font-bold text-gray-900">{c.summaryTotalBooking}</span>
              <div className="text-right">
                <span className="text-xl font-bold text-[#315B4F] tabular-nums block">
                  {isPricingLoading ? c.summaryCalculating : formatIDR(previewAfterPromoIDR)}
                </span>
                {currency !== "IDR" && (
                  <span className="text-[11px] text-gray-400 tabular-nums">
                    {formatCurrencyValue(previewAfterPromoIDR, "IDR")}
                  </span>
                )}
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
