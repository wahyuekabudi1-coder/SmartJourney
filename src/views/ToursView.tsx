import React, { useState, useEffect } from 'react';
import { useApp } from '../AppContext';
import { TOURS, FAQS } from '../data';
import { Sparkles, HelpCircle, ChevronDown, ArrowRight, ShieldCheck } from 'lucide-react';
import CheckoutModal from '../components/CheckoutModal';
import TourDetailView from './TourDetailView';
import Breadcrumbs from '../components/Breadcrumbs';
import ServiceNavTabs from '../components/ServiceNavTabs';
import TourFilterBar from '../components/TourFilterBar';
import { matchesTourFilter } from '../utils/tourFilterUtils';
import { calculateMixedPrivateTourPricing, idrToUSD } from '../utils/pricingUtils';
import { motion, AnimatePresence } from 'motion/react';

export default function ToursView() {
  const { formatPrice, searchParams, setSearchParams, tours, setPage } = useApp();

  const handleOpenTourDetail = (tourId: string) => {
    setSearchParams({ ...searchParams, selectedTourId: tourId });
    try {
      window.location.hash = `#/tours?tour=${encodeURIComponent(tourId)}`;
    } catch {}
  };

  const handleBackToTourList = () => {
    setSearchParams({ ...searchParams, selectedTourId: undefined });
    try {
      window.location.hash = '#/tours';
    } catch {}
  };

  // Sync state with URL: only open detail if explicit tour identifier is present in URL
  useEffect(() => {
    const fullHash = window.location.hash || '';
    const tourMatch = fullHash.match(/[?&#](?:tour|tourId|id)=([^&]+)/i);
    const explicitTourId = tourMatch ? decodeURIComponent(tourMatch[1]).trim() : '';
    if (explicitTourId) {
      if (searchParams?.selectedTourId !== explicitTourId) {
        setSearchParams((prev: any) => ({ ...prev, selectedTourId: explicitTourId }));
      }
    } else {
      if (searchParams?.selectedTourId) {
        setSearchParams((prev: any) => ({ ...prev, selectedTourId: undefined }));
      }
    }
  }, []);

  const [selectedDuration, setSelectedDuration] = useState<string>('all');
  const [selectedExperience, setSelectedExperience] = useState<string>('all');
  const [expandedTourId, setExpandedTourId] = useState<string | null>('bromo'); // Expand first tour by default
  const [expandedFaqIndex, setExpandedFaqIndex] = useState<number | null>(0); // Expand first FAQ

  // Wishlist State for uniform design with HomeView
  const [wishlist, setWishlist] = useState<string[]>([]);
  const toggleWishlist = (tourId: string) => {
    setWishlist(prev => 
      prev.includes(tourId) 
        ? prev.filter(id => id !== tourId) 
        : [...prev, tourId]
    );
  };

  useEffect(() => {
    if (searchParams?.selectedTourId) {
      const tourId = searchParams.selectedTourId;
      setExpandedTourId(tourId);
      
      const timer = setTimeout(() => {
        const element = document.getElementById(`tour-card-${tourId}`);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);

      return () => clearTimeout(timer);
    }
  }, [searchParams?.selectedTourId]);

  // Search Widget state inside Tours view
  const [searchDestination, setSearchDestination] = useState('bromo');
  const [searchDate, setSearchDate] = useState('');
  const [searchGuests, setSearchGuests] = useState(2);

  // Booking details
  const [bookingTour, setBookingTour] = useState<any>(null);

  if (searchParams?.selectedTourId) {
    return (
      <TourDetailView
        tourId={searchParams.selectedTourId}
        onBack={handleBackToTourList}
      />
    );
  }

  const filteredTours = tours.filter(t => matchesTourFilter(t, selectedDuration, selectedExperience));

  const handleBookTour = (tour: any) => {
    const todayStr = new Date().toISOString().split('T')[0];
    setBookingTour({
      tour,
      details: {
        date: searchDate || todayStr,
        guests: Number(searchGuests),
        tourId: tour.id,
        pickupLocation: 'Hotel Lobby / Airport Arrival'
      }
    });
  };

  return (
    <div id="tours-view" className="bg-white text-neutral-800 min-h-screen pt-20 md:pt-24 pb-16 md:pb-24">
      
      {/* Service Switcher Navigation Bar */}
      <ServiceNavTabs />

      {/* Reusable Breadcrumb Navigation */}
      <Breadcrumbs items={[{ label: 'Private Tours & Expeditions' }]} />

      {/* Hero Banner */}
      <section className="relative h-[40vh] min-h-[280px] flex items-center justify-center mb-16 rounded-[32px] overflow-hidden max-w-7xl mx-4 sm:mx-6 lg:mx-8 xl:mx-auto shadow-md">
        <div className="absolute inset-0">
          <img
            src="https://images.unsplash.com/photo-1596402184320-417e7178b2cd?auto=format&fit=crop&w=1920&q=80"
            alt="East Java Waterfalls"
            className="w-full h-full object-cover"
            referrerPolicy="no-referrer"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-neutral-900/85 via-neutral-900/40 to-black/60" />
        </div>

        <div className="relative z-10 text-center max-w-4xl mx-auto px-6 space-y-4">
          <span className="inline-flex items-center space-x-1.5 bg-amber-500/20 border border-amber-500/30 px-3.5 py-1.5 rounded-full text-xs font-semibold text-amber-300 font-mono uppercase tracking-widest">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Curated Guided Expeditions</span>
          </span>
          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-white">
            Our Premium Tours &amp; Safaris
          </h1>
          <p className="text-xs sm:text-base text-neutral-200 max-w-xl mx-auto leading-relaxed font-medium">
            All-inclusive private and shared tours designed to let you experience the magic of East Java with zero planning stress.
          </p>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-24">
        
        {/* TOURS BROWSER */}
        <section className="space-y-12">

          {/* Quick Action: Check Private Tour Booking (Tahap 7–10) */}
          <div className="bg-gradient-to-r from-[#1c3830] to-[#244b40] text-white p-5 sm:p-6 rounded-2xl sm:rounded-3xl border border-[#315B4F] shadow-lg flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3 sm:gap-4">
              <div className="h-11 w-11 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-white">Sudah Reservasi Private Tour?</h3>
                <p className="text-xs text-neutral-300">
                  Lacak progres status reservasi, verifikasi admin, dan unduh dokumen Final Summary resmi Anda.
                </p>
              </div>
            </div>
            <button
              onClick={() => setPage('bookings')}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all shadow-md shrink-0 cursor-pointer"
            >
              <span>Cek Status Booking</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          
          {/* Professional Tour Filter Bar (Duration & Experience Category) */}
          <TourFilterBar
            selectedDuration={selectedDuration}
            onSelectDuration={setSelectedDuration}
            selectedExperience={selectedExperience}
            onSelectExperience={setSelectedExperience}
            onResetFilters={() => {
              setSelectedDuration('all');
              setSelectedExperience('all');
            }}
            totalFilteredCount={filteredTours.length}
            totalAvailableCount={tours.length}
          />

          {/* Private Tour Catalog Cards */}
          {filteredTours.length === 0 ? (
            <div className="text-center py-20 px-4 bg-neutral-50 rounded-3xl border border-neutral-200/60 max-w-lg mx-auto space-y-4">
              <h3 className="text-lg font-bold text-neutral-800">Tidak Ada Paket Tour yang Cocok</h3>
              <p className="text-xs text-neutral-500 leading-relaxed max-w-sm mx-auto">
                Maaf, tidak ada paket tour yang cocok dengan pilihan durasi dan kategori pengalaman ini. Silakan coba kombinasi lain atau klik tombol atur ulang di bawah ini.
              </p>
              <button
                onClick={() => {
                  setSelectedDuration('all');
                  setSelectedExperience('all');
                }}
                className="bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-xs px-6 py-3 rounded-xl transition-all cursor-pointer shadow-sm"
              >
                Atur Ulang Filter
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 pb-4 border-b border-[#D5DDD9]">
                <div>
                  <h2 className="text-xl sm:text-2xl font-bold text-[#14201C] tracking-tight">
                    Explore Our Private Tours
                  </h2>
                  <p className="text-sm text-[#4F5E59] mt-0.5">
                    Pilih paket wisata untuk melihat detail itinerary dan menghitung harga resmi sesuai tanggal serta jumlah peserta.
                  </p>
                </div>
                <span className="text-xs font-medium text-[#5B6B65] tabular-nums whitespace-nowrap shrink-0">
                  {filteredTours.length} paket tersedia
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredTours.map((tour) => {
                  const sanitizedTour = tour.pricingConfig?.isPricingDraft
                    ? { ...tour, pricingConfig: undefined }
                    : tour;
                  const wniRef = calculateMixedPrivateTourPricing(sanitizedTour, 1, 0, 1.0);
                  const wnaRef = calculateMixedPrivateTourPricing(sanitizedTour, 0, 1, 1.0);

                  const hasPublishedWni = wniRef.wniAvailable && wniRef.wniUnitPriceIDR > 0;
                  const hasPublishedWna = wnaRef.wnaAvailable && wnaRef.wnaUnitPriceIDR > 0;
                  const hasValidPrice = hasPublishedWni || hasPublishedWna;
                  const startingIDR = hasPublishedWni ? wniRef.wniUnitPriceIDR : (hasPublishedWna ? wnaRef.wnaUnitPriceIDR : 0);
                  const startingUSD = hasValidPrice ? idrToUSD(startingIDR) : 0;
                  const durationText = tour.duration ? tour.duration.split('(')[0].trim() : '';
                  const categoryText = tour.category || 'Private Tour';
                  const coverImage =
                    tour.image ||
                    (Array.isArray(tour.gallery) ? tour.gallery.find((u: string) => typeof u === 'string' && u.trim()) : '') ||
                    (Array.isArray(tour.images) ? tour.images.find((u: string) => typeof u === 'string' && u.trim()) : '') ||
                    '';

                  return (
                    <article
                      key={tour.id}
                      id={`tour-card-${tour.id}`}
                      className="bg-white rounded-2xl border border-[#DCE4E0] overflow-hidden shadow-xs hover:shadow-md transition-all flex flex-col group"
                    >
                      {/* Destination Photo */}
                      <button
                        type="button"
                        onClick={() => handleOpenTourDetail(tour.id)}
                        className="relative aspect-[16/10] w-full bg-[#EFF3F1] overflow-hidden cursor-pointer block text-left"
                        aria-label={tour.name}
                      >
                        {coverImage && (
                          <img
                            src={coverImage}
                            alt={tour.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                          />
                        )}
                      </button>

                      {/* Card Content */}
                      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                        <div className="space-y-1.5">
                          <p className="text-xs font-medium text-[#5B6B65] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-[#315B4F] font-semibold">{categoryText}</span>
                            {durationText && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{durationText}</span>
                              </>
                            )}
                          </p>
                          <h3
                            onClick={() => handleOpenTourDetail(tour.id)}
                            className="text-base sm:text-lg font-bold text-[#14201C] leading-snug hover:text-[#315B4F] transition-colors cursor-pointer line-clamp-2"
                          >
                            {tour.name}
                          </h3>
                        </div>

                        <div className="pt-3 border-t border-[#EDF1EF] space-y-3">
                          <div>
                            <span className="block text-xs text-[#5B6B65]">
                              {hasValidPrice ? 'Starting From' : 'Pricing'}
                            </span>
                            {hasValidPrice ? (
                              <div className="flex items-baseline gap-1.5 flex-wrap mt-0.5">
                                <span className="text-lg sm:text-xl font-bold text-[#14201C] tabular-nums leading-tight">
                                  {formatPrice(startingUSD, startingIDR)}
                                </span>
                                <span className="text-xs text-[#5B6B65]">/ pax</span>
                              </div>
                            ) : (
                              <span className="block text-sm font-semibold text-[#64746E] mt-0.5">
                                Price on Request
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              onClick={() => handleOpenTourDetail(tour.id)}
                              className="min-h-[44px] px-3 py-2.5 rounded-xl border border-[#CBD6D0] text-[#1E332C] hover:bg-[#EFF4F1] text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                            >
                              View Details
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenTourDetail(tour.id)}
                              className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#26483E] text-white text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                            >
                              Book Now
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

        </section>

        {/* FAQ ACCORDION */}
        <section className="bg-neutral-50 border border-neutral-200 rounded-3xl p-6 md:p-12 space-y-8">
          <div className="text-center space-y-2 max-w-xl mx-auto">
            <div className="inline-flex p-3 bg-amber-500/10 text-amber-600 rounded-2xl mb-2">
              <HelpCircle className="h-6 w-6" />
            </div>
            <h2 className="text-2xl font-bold text-neutral-900">Frequently Asked Questions</h2>
            <p className="text-xs text-neutral-600">
              Find answers to common questions regarding our private and shared tours, booking confirmations, and physical guidelines.
            </p>
          </div>

          <div className="divide-y divide-neutral-200 max-w-3xl mx-auto">
            {FAQS.map((faq, index) => {
              const isFaqExpanded = expandedFaqIndex === index;
              return (
                <div key={index} className="py-4.5">
                  <button
                    onClick={() => setExpandedFaqIndex(isFaqExpanded ? null : index)}
                    className="w-full flex items-center justify-between text-left font-bold text-sm sm:text-base text-neutral-800 hover:text-amber-600 transition-colors py-2 cursor-pointer"
                  >
                    <span>{faq.question}</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 transition-transform duration-300 text-amber-500 ${isFaqExpanded ? 'rotate-180' : ''}`} />
                  </button>
                  <AnimatePresence>
                    {isFaqExpanded && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <p className="text-xs sm:text-sm text-neutral-600 leading-relaxed pt-2.5 pb-2">
                          {faq.answer}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </section>

      </div>

      {/* SECURE RESERVATION PORTAL */}
      {bookingTour && (
        <CheckoutModal
          isOpen={!!bookingTour}
          onClose={() => setBookingTour(null)}
          serviceType="tour"
          serviceName={bookingTour.tour.name}
          basePriceUSD={bookingTour.tour.startingPrice}
          basePriceIDR={bookingTour.tour.startingPriceIDR}
          initialDetails={bookingTour.details}
        />
      )}

    </div>
  );
}
