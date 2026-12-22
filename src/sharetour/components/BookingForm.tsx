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
  Minus,
  Plus,
  Receipt,
  ShieldCheck,
  X
} from "lucide-react";
import { createBooking } from "../api";
import { useLanguageCurrency } from "../LanguageCurrencyContext";
import { processArtoPayPayment } from "../../lib/artopay";
import {
  calculateMixedPrivateTourPricing,
  calculateMixedShareTourPricing,
  fetchAuthoritativePricingQuote,
  idrToUSD,
  formatCurrencyAmount,
  type MixedTourPricingResult
} from "../../utils/pricingUtils";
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
  const { formatPrice, currency } = useLanguageCurrency();

  const isPrivate = bookingType === "private" || tourBookingType === "private" || !batch;
  const selectedDepartureDate = isPrivate
    ? departureDate || (batch ? batch.departureDate : new Date().toISOString().split("T")[0])
    : batch
      ? batch.departureDate
      : departureDate || new Date().toISOString().split("T")[0];

  const maxSeatsAllowed = isPrivate
    ? Math.max(1, Math.min(100, Number(trip.publicPricing?.maxPax || trip.pricingConfig?.maxPax || 50)))
    : Math.max(1, Number(batch?.availableSeats || 1));

  // Derive initial single-category count cleanly (never allow mixed WNI + WNA)
  const initialSplit = (() => {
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
  })();

  const [formStep, setFormStep] = useState<1 | 2 | 3>(1);
  const [wniCount, setWniCount] = useState<number>(initialSplit.wni);
  const [wnaCount, setWnaCount] = useState<number>(initialSplit.wna);
  const [selectedCategory, setSelectedCategory] = useState<"WNI" | "WNA">(
    initialSplit.wna > 0 ? "WNA" : "WNI"
  );
  const [pendingSwitch, setPendingSwitch] = useState<{
    from: "WNI" | "WNA";
    to: "WNI" | "WNA";
    previousCount: number;
  } | null>(null);
  const [wnaRegion, setWnaRegion] = useState<"WNA_CHINA" | "WNA_EUROPE">(
    nationalityType === "WNA_CHINA" ? "WNA_CHINA" : initialWnaRegion
  );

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
    Array(Math.max(0, initialSplit.wni + initialSplit.wna - 1)).fill("")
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
  const [chosenVehicleRuleId, setChosenVehicleRuleId] = useState<string | null>(selectedVehicleRuleId || null);

  const isWniActive = selectedCategory === "WNI";
  const isWnaActive = selectedCategory === "WNA";
  const totalPax = isWniActive ? wniCount : wnaCount;
  const requiresChinaFields = isWnaActive && wnaCount > 0 && wnaRegion === "WNA_CHINA";
  const resolvedNationalityPayload: "WNI" | "WNA_CHINA" | "WNA_EUROPE" =
    isWnaActive ? wnaRegion : "WNI";

  const applyCategorySwitch = (target: "WNI" | "WNA") => {
    setSelectedCategory(target);
    if (target === "WNI") {
      setWnaCount(0);
      setWniCount(mixedPricing.wniAvailable ? 1 : 0);
    } else {
      setWniCount(0);
      setWnaCount(mixedPricing.wnaAvailable ? 1 : 0);
    }
    setPendingSwitch(null);
  };

  const handleRequestCategory = (target: "WNI" | "WNA") => {
    if (selectedCategory === target) return;
    const prevCount = selectedCategory === "WNI" ? wniCount : wnaCount;
    if (prevCount > 0) {
      setPendingSwitch({
        from: selectedCategory,
        to: target,
        previousCount: prevCount
      });
      return;
    }
    applyCategorySwitch(target);
  };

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

  // Clear stale override when user edits counts
  useEffect(() => {
    setConfirmedTotalOverrideIDR(undefined);
    setPriceChangedState(null);
    if (wniCount !== initialSplit.wni || wnaCount !== initialSplit.wna) {
      setChosenVehicleRuleId(null);
    }
  }, [wniCount, wnaCount]);

  const effectiveExpectedTotalIDR = confirmedTotalOverrideIDR ?? mixedPricing.totalPriceIDR;

  const formatIDR = (amountIDR: number) => {
    const safeIDR = Math.round(Number(amountIDR) || 0);
    if (safeIDR === 0) return "Rp 0";
    return formatPrice(idrToUSD(safeIDR), safeIDR);
  };

  const hasInvalidPricing =
    isPricingLoading ||
    totalPax === 0 ||
    mixedPricing.totalPriceIDR <= 0 ||
    (wniCount > 0 && wnaCount > 0) ||
    (isWniActive && !mixedPricing.wniAvailable) ||
    (isWnaActive && !mixedPricing.wnaAvailable);

  const validateStep1 = (): boolean => {
    if (!name.trim() || !englishName.trim() || !city.trim() || !email.trim()) {
      setErrorMsg("Harap lengkapi Nama Lengkap, English Name, Kota/Negara, dan Email.");
      return false;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg("Format alamat email tidak valid.");
      return false;
    }
    if (requiresChinaFields) {
      if (!weChatId.trim() || !xiaoHongShuId.trim()) {
        setErrorMsg("Untuk peserta WNA China, harap lengkapi ID WeChat dan ID XiaoHongShu.");
        return false;
      }
    } else if (!whatsapp.trim()) {
      setErrorMsg("Harap lengkapi Nomor WhatsApp aktif dengan kode negara.");
      return false;
    }
    setErrorMsg("");
    return true;
  };

  const validateStep2 = (): boolean => {
    if (!pickupLocation.trim()) {
      setErrorMsg("Harap isi lokasi penjemputan (Hotel / Villa / Stasiun / Bandara).");
      return false;
    }
    if (hasInvalidPricing) {
      setErrorMsg("Pastikan minimal 1 peserta dengan tarif resmi yang tersedia sudah dipilih.");
      return false;
    }
    if (totalPax > 1 && companionNames.some((n) => !n.trim())) {
      setErrorMsg("Harap isi nama lengkap seluruh peserta pendamping.");
      return false;
    }
    setErrorMsg("");
    return true;
  };

  const handleNextStep = () => {
    if (formStep === 1 && validateStep1()) {
      setFormStep(2);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (formStep === 2 && validateStep2()) {
      setFormStep(3);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleSubmit = async (e?: React.FormEvent, overrideExpectedIDR?: number) => {
    if (e) e.preventDefault();
    if (!validateStep1()) {
      setFormStep(1);
      return;
    }
    if (!validateStep2()) {
      setFormStep(2);
      return;
    }

    if (mixedPricing.requiresVehicleSelection) {
      setErrorMsg("Silakan pilih kendaraan terlebih dahulu untuk jumlah peserta ini.");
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
        ...(effectiveVehicleRuleId ? { selectedVehicleRuleId: effectiveVehicleRuleId } : {}),
        ...(effectiveVehicleName ? { selectedVehicleName: effectiveVehicleName } : {}),
        details: {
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

    return (
      <div className="space-y-6 pb-16 max-w-xl mx-auto" id="booking-summary-module">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSummaryBooking(null)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold text-gray-700 hover:border-[#315B4F] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-[#315B4F]" />
            <span>Ubah Data</span>
          </button>
          <span className="text-xs font-semibold text-[#315B4F]">
            Menunggu Pembayaran
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2E8E5] p-6 sm:p-8 shadow-sm space-y-6">
          <div className="text-center space-y-1.5 pb-4 border-b border-gray-100">
            <div className="w-12 h-12 rounded-2xl bg-[#F4F7F5] text-[#315B4F] flex items-center justify-center mx-auto">
              <Receipt className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-bold text-gray-900">Ringkasan Pembayaran</h2>
            <p className="text-xs text-gray-500">
              Kode Booking: <strong className="text-gray-900 tabular-nums">{summaryBooking.bookingCode || summaryBooking.id}</strong>
            </p>
          </div>

          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Paket</dt>
              <dd className="font-semibold text-gray-900 text-right">{trip.title}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Tamu Utama</dt>
              <dd className="font-semibold text-gray-900 text-right">{name}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Tanggal</dt>
              <dd className="font-semibold text-gray-900 tabular-nums">{formatDateID(selectedDepartureDate)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Peserta</dt>
              <dd className="font-semibold text-gray-900 tabular-nums">
                {[
                  (snap.wniCount ?? wniCount) > 0 ? `${snap.wniCount ?? wniCount} WNI` : null,
                  (snap.wnaCount ?? wnaCount) > 0 ? `${snap.wnaCount ?? wnaCount} WNA` : null
                ].filter(Boolean).join(" + ")}
              </dd>
            </div>
          </dl>

          <div className="rounded-xl bg-[#1A312A] text-white p-5 space-y-2.5">
            <div className="flex justify-between text-xs text-white/80">
              <span>Total Harga Paket</span>
              <span className="font-semibold tabular-nums">Rp {savedBase.toLocaleString("id-ID")}</span>
            </div>
            {Number(summaryBooking.discount || 0) > 0 && (
              <div className="flex justify-between text-xs text-[#FFEC8C]">
                <span>Diskon Promo {summaryBooking.promoCode ? `(${summaryBooking.promoCode})` : ""}</span>
                <span className="font-semibold tabular-nums">
                  - Rp {Number(summaryBooking.discount).toLocaleString("id-ID")}
                </span>
              </div>
            )}
            <div className="flex justify-between text-xs text-white/80">
              <span>Kode Unik Verifikasi</span>
              <span className="font-semibold text-[#FFEC8C] tabular-nums">
                + Rp {Number(summaryBooking.uniqueCode || 0).toLocaleString("id-ID")}
              </span>
            </div>
            <div className="flex justify-between items-baseline pt-3 border-t border-white/15">
              <span className="text-xs font-bold uppercase tracking-wider text-white/90">
                Total Bayar
              </span>
              <div className="text-right">
                <span className="text-xl font-bold text-[#FFEC8C] tabular-nums block">
                  Rp {finalAmountIDR.toLocaleString("id-ID")}
                </span>
                {currency !== "IDR" && (
                  <span className="text-[11px] text-white/70 tabular-nums">
                    {formatCurrencyAmount(finalAmountIDR, currency)}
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
                <span>Menghubungkan ke Pembayaran...</span>
              </>
            ) : (
              <>
                <CreditCard className="w-4 h-4" />
                <span>Bayar Rp {finalAmountIDR.toLocaleString("id-ID")}</span>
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
              Cek status pemesanan nanti
            </button>
          </div>
        </div>
      </div>
    );
  }

  const steps: Array<{ num: 1 | 2 | 3; label: string }> = [
    { num: 1, label: "Data Pemesan" },
    { num: 2, label: "Lokasi & Peserta" },
    { num: 3, label: "Konfirmasi" }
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
          <span>Kembali ke Detail Paket</span>
        </button>

        <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-gray-500">
          <ShieldCheck className="w-4 h-4 text-[#315B4F]" />
          Harga diverifikasi otomatis oleh server
        </span>
      </div>

      {/* Clean Stepped Progress Indicator */}
      <nav aria-label="Tahapan pemesanan" className="bg-white rounded-2xl border border-[#E2E8E5] p-3 sm:p-4">
        <ol className="grid grid-cols-3 gap-2">
          {steps.map((s) => {
            const isActive = formStep === s.num;
            const isDone = formStep > s.num;
            return (
              <li key={s.num}>
                <button
                  type="button"
                  onClick={() => {
                    if (s.num < formStep) setFormStep(s.num);
                  }}
                  disabled={s.num > formStep}
                  className={`w-full flex items-center justify-center sm:justify-start gap-2 px-2 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
                    isActive
                      ? "bg-[#315B4F] text-white"
                      : isDone
                        ? "bg-[#F4F7F5] text-[#315B4F] cursor-pointer hover:bg-[#e5ede9]"
                        : "text-gray-400 cursor-default"
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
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
                    <p className="font-bold">Harga Paket Diperbarui</p>
                    <p className="text-xs">{priceChangedState.message}</p>
                    <p className="text-xs font-bold tabular-nums">
                      Total Terbaru: Rp {priceChangedState.serverTotalIDR.toLocaleString("id-ID")}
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
                  Setuju &amp; Lanjutkan dengan Harga Terbaru
                </button>
              </div>
            )}

            {/* STEP 1: DATA PEMESAN */}
            {formStep === 1 && (
              <div className="space-y-5">
                <div className="border-b border-gray-100 pb-3">
                  <h2 className="text-lg font-bold text-gray-900">1. Data Pemesan Utama</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Digunakan untuk penerbitan invoice, e-voucher, dan koordinasi penjemputan.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="book-fullName" className="text-xs font-semibold text-gray-700 block">
                      Nama Lengkap <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="book-fullName"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={requiresChinaFields ? "Sesuai paspor / Hanzi" : "Sesuai KTP / Paspor"}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="book-englishName" className="text-xs font-semibold text-gray-700 block">
                      English Name / Pinyin <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="book-englishName"
                      type="text"
                      required
                      value={englishName}
                      onChange={(e) => setEnglishName(e.target.value)}
                      placeholder="Contoh: BUDI SANTOSO"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  {requiresChinaFields && (
                    <>
                      <div className="space-y-1.5">
                        <label htmlFor="book-weChatId" className="text-xs font-semibold text-gray-700 block">
                          WeChat ID <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id="book-weChatId"
                          type="text"
                          required
                          value={weChatId}
                          onChange={(e) => setWeChatId(e.target.value)}
                          placeholder="ID WeChat aktif"
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="book-redId" className="text-xs font-semibold text-gray-700 block">
                          XiaoHongShu ID (Red ID) <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id="book-redId"
                          type="text"
                          required
                          value={xiaoHongShuId}
                          onChange={(e) => setXiaoHongShuId(e.target.value)}
                          placeholder="ID XiaoHongShu aktif"
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                        />
                      </div>
                    </>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="book-city" className="text-xs font-semibold text-gray-700 block">
                      Kota / Negara Domisili <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="book-city"
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder={wnaCount > 0 ? "Contoh: Singapore / Paris" : "Contoh: Surabaya"}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="book-whatsapp" className="text-xs font-semibold text-gray-700 block">
                      No. WhatsApp Aktif {!requiresChinaFields && <span className="text-rose-500">*</span>}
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
                      Alamat Email <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="book-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nama@email.com"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={handleNextStep}
                    className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#24453c] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Lanjut ke Lokasi &amp; Peserta</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2: LOKASI & PESERTA */}
            {formStep === 2 && (
              <div className="space-y-5">
                <div className="border-b border-gray-100 pb-3">
                  <h2 className="text-lg font-bold text-gray-900">2. Lokasi Penjemputan &amp; Peserta</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Lengkapi titik penjemputan dan daftar nama peserta pendamping.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5 sm:col-span-2">
                    <label htmlFor="book-pickupLocation" className="text-xs font-semibold text-gray-700 block">
                      Lokasi Penjemputan <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-[#315B4F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="book-pickupLocation"
                        type="text"
                        required
                        value={pickupLocation}
                        onChange={(e) => setPickupLocation(e.target.value)}
                        placeholder="Contoh: Hotel Santika Malang / Bandara Juanda T2"
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="book-flightNumber" className="text-xs font-semibold text-gray-700 block">
                      Nomor Penerbangan (Opsional)
                    </label>
                    <input
                      id="book-flightNumber"
                      type="text"
                      value={flightNumber}
                      onChange={(e) => setFlightNumber(e.target.value)}
                      placeholder="Contoh: GA412"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="book-specialRequests" className="text-xs font-semibold text-gray-700 block">
                      Catatan Khusus (Opsional)
                    </label>
                    <input
                      id="book-specialRequests"
                      type="text"
                      value={specialRequests}
                      onChange={(e) => setSpecialRequests(e.target.value)}
                      placeholder="Preferensi makanan, kursi bayi, dll."
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                    />
                  </div>
                </div>

                {/* Mutually exclusive WNI / WNA selection */}
                <div className="pt-4 border-t border-gray-100 space-y-3">
                  <div>
                    <p className="text-xs font-bold text-gray-800">Kategori &amp; Jumlah Peserta</p>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      Hanya satu kategori (WNI atau WNA) yang dapat aktif dalam satu pemesanan.
                    </p>
                  </div>
                  <div role="radiogroup" aria-label="Pilih kategori peserta" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* WNI */}
                    <div
                      role="radio"
                      aria-checked={isWniActive}
                      tabIndex={0}
                      onClick={() => handleRequestCategory("WNI")}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleRequestCategory("WNI");
                        }
                      }}
                      className={`rounded-xl border-2 p-3 flex items-center justify-between gap-2 transition-all cursor-pointer ${
                        isWniActive
                          ? "border-[#315B4F] bg-[#F6FAF8]"
                          : "border-gray-200 bg-gray-50/80 opacity-55 hover:opacity-80"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            isWniActive ? "border-[#315B4F] bg-white" : "border-gray-300 bg-white"
                          }`}
                        >
                          {isWniActive && <span className="w-2 h-2 rounded-full bg-[#315B4F]" />}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900">WNI</p>
                          <p className="text-[11px] text-gray-500 tabular-nums truncate">
                            {isWniActive && mixedPricing.wniAvailable && mixedPricing.wniUnitPriceIDR > 0
                              ? `${formatIDR(mixedPricing.wniUnitPriceIDR)}/pax`
                              : isWnaActive
                                ? "Nonaktif"
                                : mixedPricing.wniAvailable
                                  ? "Tersedia"
                                  : "Belum tersedia"}
                          </p>
                        </div>
                      </div>
                      <div
                        className={`flex items-center gap-2 ${!isWniActive ? "pointer-events-none" : ""}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          aria-label="Kurangi peserta WNI"
                          onClick={() => setWniCount((v) => Math.max(0, v - 1))}
                          disabled={!isWniActive || wniCount <= 0}
                          className="w-9 h-9 rounded-lg border border-gray-300 bg-white flex items-center justify-center disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className={`w-6 text-center text-sm font-bold tabular-nums ${isWniActive ? "text-gray-900" : "text-gray-400"}`}>
                          {isWniActive ? wniCount : 0}
                        </span>
                        <button
                          type="button"
                          aria-label="Tambah peserta WNI"
                          onClick={() => {
                            if (!isWniActive) return;
                            setWnaCount(0);
                            setWniCount((v) => Math.min(maxSeatsAllowed, v + 1));
                          }}
                          disabled={!isWniActive || !mixedPricing.wniAvailable || wniCount >= maxSeatsAllowed}
                          className="w-9 h-9 rounded-lg bg-[#315B4F] text-white flex items-center justify-center disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* WNA */}
                    <div
                      role="radio"
                      aria-checked={isWnaActive}
                      tabIndex={0}
                      onClick={() => handleRequestCategory("WNA")}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleRequestCategory("WNA");
                        }
                      }}
                      className={`rounded-xl border-2 p-3 flex items-center justify-between gap-2 transition-all cursor-pointer ${
                        isWnaActive
                          ? "border-[#315B4F] bg-[#F6FAF8]"
                          : "border-gray-200 bg-gray-50/80 opacity-55 hover:opacity-80"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            isWnaActive ? "border-[#315B4F] bg-white" : "border-gray-300 bg-white"
                          }`}
                        >
                          {isWnaActive && <span className="w-2 h-2 rounded-full bg-[#315B4F]" />}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900">WNA</p>
                          <p className="text-[11px] text-gray-500 tabular-nums truncate">
                            {isWnaActive && mixedPricing.wnaAvailable && mixedPricing.wnaUnitPriceIDR > 0
                              ? `${formatIDR(mixedPricing.wnaUnitPriceIDR)}/pax`
                              : isWniActive
                                ? "Nonaktif"
                                : mixedPricing.wnaAvailable
                                  ? "Tersedia"
                                  : "Belum tersedia"}
                          </p>
                        </div>
                      </div>
                      <div
                        className={`flex items-center gap-2 ${!isWnaActive ? "pointer-events-none" : ""}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          aria-label="Kurangi peserta WNA"
                          onClick={() => setWnaCount((v) => Math.max(0, v - 1))}
                          disabled={!isWnaActive || wnaCount <= 0}
                          className="w-9 h-9 rounded-lg border border-gray-300 bg-white flex items-center justify-center disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className={`w-6 text-center text-sm font-bold tabular-nums ${isWnaActive ? "text-gray-900" : "text-gray-400"}`}>
                          {isWnaActive ? wnaCount : 0}
                        </span>
                        <button
                          type="button"
                          aria-label="Tambah peserta WNA"
                          onClick={() => {
                            if (!isWnaActive) return;
                            setWniCount(0);
                            setWnaCount((v) => Math.min(maxSeatsAllowed, v + 1));
                          }}
                          disabled={!isWnaActive || !mixedPricing.wnaAvailable || wnaCount >= maxSeatsAllowed}
                          className="w-9 h-9 rounded-lg bg-[#315B4F] text-white flex items-center justify-center disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Alternative Vehicle Selection when >1 confirmed vehicle matches pax count */}
                {isPrivate &&
                  mixedPricing.availableVehicleOptions &&
                  mixedPricing.availableVehicleOptions.length > 1 && (
                    <div className="pt-4 border-t border-gray-100 space-y-2.5">
                      <div>
                        <p className="text-xs font-bold text-gray-800">Pilih Kendaraan</p>
                        <p className="text-[11px] text-gray-500">
                          Tersedia beberapa pilihan armada untuk {totalPax} peserta. Pilih salah satu kendaraan untuk menentukan tarif final.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {mixedPricing.availableVehicleOptions.map((opt) => {
                          const isChosen = (mixedPricing.selectedVehicleRuleId || chosenVehicleRuleId) === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setChosenVehicleRuleId(opt.id)}
                              className={`text-left p-3 rounded-xl border-2 transition-all cursor-pointer ${
                                isChosen
                                  ? "border-[#315B4F] bg-[#F6FAF8]"
                                  : "border-gray-200 bg-white hover:border-[#315B4F]/60"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-gray-900">{opt.name}</span>
                                <span className="text-xs font-bold text-[#315B4F] tabular-nums">
                                  {formatIDR(opt.totalSellingIDR)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-gray-500 mt-0.5">
                                <span>{opt.minPax}–{opt.maxPax} peserta</span>
                                <span className="tabular-nums">{formatIDR(opt.pricePerPersonIDR)}/pax</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                {/* Companion Names */}
                {totalPax > 1 && (
                  <div className="pt-4 border-t border-gray-100 space-y-3">
                    <p className="text-xs font-bold text-gray-800">
                      Nama Peserta Pendamping ({totalPax - 1} orang)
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
                          placeholder={`Nama lengkap peserta #${idx + 2}`}
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#315B4F]/30 focus:border-[#315B4F]"
                        />
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-2 flex flex-col-reverse sm:flex-row justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setFormStep(1)}
                    className="min-h-[46px] px-5 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                  >
                    Kembali
                  </button>
                  <button
                    type="button"
                    onClick={handleNextStep}
                    className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#24453c] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Tinjau &amp; Konfirmasi</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: KONFIRMASI & SUBMIT */}
            {formStep === 3 && (
              <div className="space-y-5">
                <div className="border-b border-gray-100 pb-3">
                  <h2 className="text-lg font-bold text-gray-900">3. Tinjau Pesanan &amp; Lanjut Pembayaran</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Pastikan seluruh data sudah benar sebelum melanjutkan ke pembayaran.
                  </p>
                </div>

                <dl className="divide-y divide-gray-100 text-sm">
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">Pemesan Utama</dt>
                    <dd className="font-semibold text-gray-900 text-right">{name} ({englishName})</dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">Kontak</dt>
                    <dd className="font-semibold text-gray-900 text-right break-all">
                      {email}{whatsapp ? ` · ${whatsapp}` : ""}
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">Lokasi Penjemputan</dt>
                    <dd className="font-semibold text-gray-900 text-right">{pickupLocation}</dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-gray-500">Tanggal Keberangkatan</dt>
                    <dd className="font-semibold text-gray-900 tabular-nums">{formatDateID(selectedDepartureDate)}</dd>
                  </div>
                  {(mixedPricing.selectedVehicleName || selectedVehicleName) && (
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-gray-500">Kendaraan</dt>
                      <dd className="font-semibold text-gray-900 text-right">
                        {mixedPricing.selectedVehicleName || selectedVehicleName}
                      </dd>
                    </div>
                  )}
                  {companionNames.length > 0 && (
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-gray-500">Pendamping</dt>
                      <dd className="font-medium text-gray-800 text-right">{companionNames.join(", ")}</dd>
                    </div>
                  )}
                </dl>

                {/* Promo Code */}
                <div className="pt-2">
                  <PromoCodeInput
                    amount={mixedPricing.totalPriceIDR}
                    onPromoChange={(res) => setAppliedPromo(res)}
                    theme="light"
                  />
                </div>

                <div className="pt-2 flex flex-col-reverse sm:flex-row justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setFormStep(2)}
                    className="min-h-[48px] px-5 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                  >
                    Ubah Detail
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
                        <span>Menyimpan Pesanan...</span>
                      </>
                    ) : (
                      <>
                        <Receipt className="w-4 h-4" />
                        <span>Lanjut ke Pembayaran</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </form>

        {/* Right Sticky Summary Rail */}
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
                {formatDateID(selectedDepartureDate)} · {trip.duration}
              </p>
            </div>

            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-gray-500">Kategori</dt>
                <dd className="font-semibold text-gray-900">{isWnaActive ? "WNA" : "WNI"}</dd>
              </div>
              {isWniActive ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-600">
                    WNI ({wniCount} pax)
                    {wniCount > 0 && mixedPricing.wniAvailable && mixedPricing.wniUnitPriceIDR > 0 && (
                      <span className="block text-[11px] text-gray-400 tabular-nums">
                        {wniCount} × {formatIDR(mixedPricing.wniUnitPriceIDR)}
                      </span>
                    )}
                  </dt>
                  <dd className="font-semibold text-gray-900 tabular-nums whitespace-nowrap">
                    {formatIDR(mixedPricing.wniSubtotalIDR)}
                  </dd>
                </div>
              ) : (
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-600">
                    WNA ({wnaCount} pax)
                    {wnaCount > 0 && mixedPricing.wnaAvailable && mixedPricing.wnaUnitPriceIDR > 0 && (
                      <span className="block text-[11px] text-gray-400 tabular-nums">
                        {wnaCount} × {formatIDR(mixedPricing.wnaUnitPriceIDR)}
                      </span>
                    )}
                  </dt>
                  <dd className="font-semibold text-gray-900 tabular-nums whitespace-nowrap">
                    {formatIDR(mixedPricing.wnaSubtotalIDR)}
                  </dd>
                </div>
              )}

              {promoDiscount > 0 && (
                <div className="flex justify-between gap-2 text-[#315B4F] text-xs pt-2 border-t border-gray-100">
                  <dt>Diskon Promo ({appliedPromo?.code})</dt>
                  <dd className="font-bold tabular-nums">- {formatIDR(promoDiscount)}</dd>
                </div>
              )}
            </dl>

            <div className="pt-3 border-t border-gray-200 flex items-baseline justify-between gap-3">
              <span className="text-sm font-bold text-gray-900">Estimasi Total</span>
              <span className="text-xl font-bold text-[#315B4F] tabular-nums">
                {isPricingLoading ? "Menghitung..." : formatIDR(previewAfterPromoIDR)}
              </span>
            </div>
          </div>
        </aside>
      </div>

      {pendingSwitch && (
        <div
          className="fixed inset-0 z-[180] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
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
                  <h3 className="text-base font-bold text-gray-900">Ganti Kategori Peserta?</h3>
                  <p className="text-xs sm:text-sm text-gray-600 mt-1 leading-relaxed">
                    Perubahan kategori dari <strong>{pendingSwitch.from}</strong> ke <strong>{pendingSwitch.to}</strong> akan menghapus jumlah peserta <strong>{pendingSwitch.from}</strong> ({pendingSwitch.previousCount} orang) menjadi 0.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                onClick={() => setPendingSwitch(null)}
                className="w-8 h-8 rounded-lg hover:bg-gray-100 flex items-center justify-center text-gray-500 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingSwitch(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-gray-300 text-xs sm:text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => applyCategorySwitch(pendingSwitch.to)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#315B4F] hover:bg-[#24453c] text-white text-xs sm:text-sm font-bold cursor-pointer"
              >
                Ya, Ganti ke {pendingSwitch.to}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
