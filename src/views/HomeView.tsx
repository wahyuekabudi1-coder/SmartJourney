import React, { useState, useRef, useEffect } from 'react';
import { useApp } from '../AppContext';
import { useLanguageCurrency } from '../sharetour/LanguageCurrencyContext';
import { 
  Shield, Sparkles, Star, Users, Briefcase, Car, Route, Plane, 
  Navigation, Calendar, Check, MessageSquare, ArrowRight, ArrowLeft, 
  Clock, Compass, Handshake, Globe, ChevronLeft, ChevronRight, 
  Heart, Mail, Send, CheckCircle2, CheckCircle 
} from 'lucide-react';
import CheckoutModal from '../components/CheckoutModal';
import { motion, AnimatePresence } from 'motion/react';
import { OFFICIAL_PARTNERS, PartnerApp, PARTNERS_DATA_VERSION } from '../data/partnersData';
import TourFilterBar from '../components/TourFilterBar';
import { matchesTourFilter } from '../utils/tourFilterUtils';
import { isServiceEnabled } from '../config/serviceVisibility';
import { calculateMixedPrivateTourPricing, idrToUSD } from '../utils/pricingUtils';

const WHY_US_ICONS: Record<number, React.ReactNode> = {
  1: <Users className="h-5 w-5 sm:h-6 sm:w-6" />,
  2: <Shield className="h-5 w-5 sm:h-6 sm:w-6" />,
  3: <Car className="h-5 w-5 sm:h-6 sm:w-6" />,
  4: <MessageSquare className="h-5 w-5 sm:h-6 sm:w-6" />,
  5: <Calendar className="h-5 w-5 sm:h-6 sm:w-6" />,
  6: <Compass className="h-5 w-5 sm:h-6 sm:w-6" />,
  7: <Sparkles className="h-5 w-5 sm:h-6 sm:w-6" />,
  8: <Route className="h-5 w-5 sm:h-6 sm:w-6" />,
};

export default function HomeView() {
  const { 
    setPage, searchParams, setSearchParams, tours, reviews, addReview,
    formatPrice: formatExactPrice
  } = useApp();
  const { 
    t, 
    language, 
    formatPrice, 
    getTour, 
    getHeroSlides, 
    getWhyUs, 
    getDestinations 
  } = useLanguageCurrency();

  const heroSlides = getHeroSlides();
  const whyChooseUsItems = getWhyUs();
  const destinationsList = getDestinations();
  
  // Wishlist State
  const [wishlist, setWishlist] = useState<string[]>([]);
  const toggleWishlist = (tourId: string) => {
    setWishlist(prev => 
      prev.includes(tourId) 
        ? prev.filter(id => id !== tourId) 
        : [...prev, tourId]
    );
  };
  
  // Hero Slideshow State
  const [currentSlide, setCurrentSlide] = useState(0);
  const [slideCandidateIndex, setSlideCandidateIndex] = useState<Record<number, number>>({});

  const getSlideImageSrc = (slideIndex: number) => {
    const slide = heroSlides[slideIndex];
    if (!slide) return '';
    const candidateIdx = slideCandidateIndex[slideIndex] ?? 0;
    if (slide.candidates && candidateIdx < slide.candidates.length) {
      return slide.candidates[candidateIdx];
    }
    return slide.fallback;
  };

  const handleSlideImageError = (slideIndex: number) => {
    setSlideCandidateIndex((prev) => {
      const currentIdx = prev[slideIndex] ?? 0;
      return { ...prev, [slideIndex]: currentIdx + 1 };
    });
  };

  useEffect(() => {
    const slideInterval = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % heroSlides.length);
    }, 6000);
    return () => clearInterval(slideInterval);
  }, [heroSlides.length]);
  
  // Partnerships State
  const [partners, setPartners] = useState<PartnerApp[]>([]);
  React.useEffect(() => {
    const version = localStorage.getItem('smartjourney_partners_version');
    const stored = localStorage.getItem('smartjourney_partners');
    
    if (stored && version === PARTNERS_DATA_VERSION) {
      try {
        const parsed: PartnerApp[] = JSON.parse(stored);
        const hasOutdatedLogos = parsed.some(p => p.logoUrl && (p.logoUrl.includes('images.unsplash.com') || p.id === 'pegipegi'));
        if (hasOutdatedLogos || parsed.length === 0) {
          setPartners(OFFICIAL_PARTNERS);
          localStorage.setItem('smartjourney_partners', JSON.stringify(OFFICIAL_PARTNERS));
          localStorage.setItem('smartjourney_partners_version', PARTNERS_DATA_VERSION);
        } else {
          setPartners(parsed);
        }
      } catch (e) {
        console.error('Failed to parse partners in HomeView', e);
        setPartners(OFFICIAL_PARTNERS);
        localStorage.setItem('smartjourney_partners', JSON.stringify(OFFICIAL_PARTNERS));
        localStorage.setItem('smartjourney_partners_version', PARTNERS_DATA_VERSION);
      }
    } else {
      setPartners(OFFICIAL_PARTNERS);
      localStorage.setItem('smartjourney_partners', JSON.stringify(OFFICIAL_PARTNERS));
      localStorage.setItem('smartjourney_partners_version', PARTNERS_DATA_VERSION);
    }
  }, []);
  
  // Hero Search Widget State
  const [destination, setDestination] = useState('bromo');
  const [tourDate, setTourDate] = useState('');
  const [guests, setGuests] = useState(2);
  const [tourType, setTourType] = useState('Adventure');
  const [searchResults, setSearchResults] = useState<any>(null);

  // New Tour Filter State: Duration & Experience Category
  const [selectedDuration, setSelectedDuration] = useState<string>('all');
  const [selectedExperience, setSelectedExperience] = useState<string>('all');

  const filteredHomeTours = tours.filter((t) => 
    matchesTourFilter(t, selectedDuration, selectedExperience)
  );

  // Checkout Modal State
  const [selectedTourForBooking, setSelectedTourForBooking] = useState<any>(null);

  // Newsletter Subscription State
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [newsletterError, setNewsletterError] = useState<string | null>(null);

  const handleNewsletterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail || !newsletterEmail.includes('@') || !newsletterEmail.includes('.')) {
      setNewsletterError(language === 'id' ? 'Silakan masukkan alamat email yang valid.' : language === 'zh' ? '请输入有效的电子邮箱地址。' : 'Please enter a valid email address.');
      return;
    }
    setNewsletterError(null);
    setIsSubscribed(true);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    // Filter tours based on search criteria
    const filtered = tours.filter(t => 
      t.id === destination || t.category.toLowerCase().includes(tourType.toLowerCase())
    );
    setSearchResults(filtered.length > 0 ? filtered : tours);
    
    // Smooth scroll down to results
    setTimeout(() => {
      const el = document.getElementById('search-results-section');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  };

  // Only display reviews that are approved; strictly isolate pending, rejected, and unverified reviews from public display
  const localReviews = reviews.filter(r => r.status === 'approved');
  const avgWebsiteRating = localReviews.length > 0
    ? (localReviews.reduce((sum, r) => sum + r.rating, 0) / localReviews.length).toFixed(1)
    : '';

  const [isHoveringReviews, setIsHoveringReviews] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const reviewsContainerRef = useRef<HTMLDivElement>(null);

  const handleReviewsScroll = () => {
    const container = reviewsContainerRef.current;
    if (!container) return;
    const maxScroll = container.scrollWidth - container.clientWidth;
    if (maxScroll <= 0) return;
    setScrollProgress(container.scrollLeft / maxScroll);
  };

  const scrollReviews = (direction: 'left' | 'right') => {
    const container = reviewsContainerRef.current;
    if (!container) return;
    
    const scrollAmount = container.clientWidth;
    if (direction === 'left') {
      if (container.scrollLeft <= 10) {
        container.scrollTo({
          left: container.scrollWidth - container.clientWidth,
          behavior: 'smooth'
        });
      } else {
        container.scrollBy({ left: -scrollAmount, behavior: 'smooth' });
      }
    } else {
      if (container.scrollLeft + container.clientWidth >= container.scrollWidth - 15) {
        container.scrollTo({ left: 0, behavior: 'smooth' });
      } else {
        container.scrollBy({ left: scrollAmount, behavior: 'smooth' });
      }
    }
  };

  const scrollToPercent = (percent: number) => {
    const container = reviewsContainerRef.current;
    if (!container) return;
    container.scrollTo({
      left: percent * (container.scrollWidth - container.clientWidth),
      behavior: 'smooth'
    });
  };

  // Auto-play interval - slides automatically and slowly to the right
  useEffect(() => {
    if (isHoveringReviews) return;
    const interval = setInterval(() => {
      scrollReviews('right');
    }, 5000);
    return () => clearInterval(interval);
  }, [isHoveringReviews, localReviews]);

  const triggerCheckout = (tour: any) => {
    setSelectedTourForBooking({
      tour: getTour(tour),
      details: {
        date: tourDate || '2026-07-10',
        guests: Number(guests),
        tourId: tour.id,
        tourType
      }
    });
  };

  // Interactive Services Directory State
  const [activeService, setActiveService] = useState<'tours' | 'share-tour' | 'gathering' | 'airport' | 'taxi' | 'car-rental'>('tours');

  // Bento Grid Mouse Drag Scroll State
  const bentoRef = useRef<HTMLDivElement>(null);
  const [bentoDrag, setBentoDrag] = useState({
    isDown: false,
    startX: 0,
    scrollLeft: 0
  });

  const handleBentoMouseDown = (e: React.MouseEvent) => {
    const container = bentoRef.current;
    if (!container) return;
    setBentoDrag({
      isDown: true,
      startX: e.pageX - container.offsetLeft,
      scrollLeft: container.scrollLeft
    });
  };

  const handleBentoMouseLeave = () => {
    setBentoDrag(prev => ({ ...prev, isDown: false }));
  };

  const handleBentoMouseUp = () => {
    setBentoDrag(prev => ({ ...prev, isDown: false }));
  };

  const handleBentoMouseMove = (e: React.MouseEvent) => {
    if (!bentoDrag.isDown) return;
    e.preventDefault();
    const container = bentoRef.current;
    if (!container) return;
    const x = e.pageX - container.offsetLeft;
    const walk = (x - bentoDrag.startX) * 1.5;
    container.scrollLeft = bentoDrag.scrollLeft - walk;
  };

  const handleOpenTour = (tourId: string) => {
    setSearchParams((prev: any) => ({ ...prev, selectedTourId: tourId }));
    try {
      window.location.hash = `#/tours?tour=${encodeURIComponent(tourId)}`;
    } catch {}
    setPage('tours');
  };

  const safeSlide = heroSlides[currentSlide] || heroSlides[0];

  return (
    <div id="home-view" className="relative text-neutral-800 overflow-hidden bg-white">
      
      {/* 1. HERO SECTION (Compact & Ergonomic 2026 Edition) */}
      <section className="relative flex flex-col items-center justify-center pt-16 pb-8 sm:pt-20 sm:pb-10 lg:pt-24 lg:pb-12 overflow-hidden bg-neutral-950 lg:bg-transparent">
        {/* Background Slideshow with Crossfade (Desktop only) */}
        <div className="absolute inset-0 z-0 hidden lg:block">
          <AnimatePresence initial={false}>
            <motion.div
              key={currentSlide}
              initial={{ opacity: 0, scale: 1.05 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.2, ease: "easeInOut" }}
              className="absolute inset-0"
            >
              <img
                src={getSlideImageSrc(currentSlide)}
                alt={safeSlide.title}
                className="w-full h-full object-cover"
                loading="eager"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => handleSlideImageError(currentSlide)}
              />
            </motion.div>
          </AnimatePresence>
          <div className="absolute inset-0 bg-gradient-to-t from-white via-black/40 to-black/60 z-[1]" />
        </div>

        {/* Hero Content */}
        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center flex flex-col items-center justify-center w-full">
          
          {/* Mobile/Tablet Inline Slideshow (Compact Aspect Ratio) */}
          <div className="relative w-full aspect-[21/9] sm:aspect-[2.4/1] max-h-[180px] sm:max-h-[220px] rounded-xl sm:rounded-2xl overflow-hidden shadow-lg lg:hidden border border-neutral-800 bg-neutral-900 mb-3 sm:mb-4 z-10">
            <AnimatePresence initial={false}>
              <motion.div
                key={currentSlide}
                initial={{ opacity: 0, scale: 1.05 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 1.2, ease: "easeInOut" }}
                className="absolute inset-0"
              >
                <img
                  src={getSlideImageSrc(currentSlide)}
                  alt={safeSlide.title}
                  className="w-full h-full object-cover"
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => handleSlideImageError(currentSlide)}
                />
              </motion.div>
            </AnimatePresence>
            <div className="absolute inset-0 bg-gradient-to-t from-neutral-950/80 via-transparent to-neutral-950/40 z-[1]" />
          </div>

          <div className="max-w-4xl mx-auto">
            <AnimatePresence mode="wait">
              <motion.div
                key={`${currentSlide}-${language}`}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                transition={{ duration: 0.5, ease: "easeOut" }}
                className="space-y-2.5 sm:space-y-3.5"
              >
                <span className="inline-flex items-center gap-1 bg-amber-500/20 text-amber-300 font-extrabold uppercase tracking-widest font-mono text-[10px] sm:text-[11px] px-3 py-1 rounded-full border border-amber-500/30 backdrop-blur-sm drop-shadow-md">
                  ★ {safeSlide.tag}
                </span>
                <h1 id="homepage-main-h1" className="text-2xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white leading-tight drop-shadow-xl">
                  <span className="text-amber-400 block sm:inline">Smart Journey</span>
                  <span className="hidden sm:inline text-amber-200/80 mx-2 font-light">—</span>
                  <span className="block sm:inline text-white">{safeSlide.title}</span>
                </h1>
                <p className="text-xs sm:text-sm lg:text-base text-neutral-200 lg:text-neutral-100 font-medium max-w-2xl mx-auto drop-shadow-sm leading-relaxed">
                  {safeSlide.subtitle}
                </p>
              </motion.div>
            </AnimatePresence>

            <div className="pt-3 sm:pt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                onClick={() => setPage('tours')}
                className="inline-flex items-center space-x-2 bg-amber-500 hover:bg-amber-400 text-neutral-950 px-6 py-2.5 sm:px-7 sm:py-3 rounded-full text-xs font-extrabold uppercase tracking-widest shadow-md hover:shadow-amber-500/20 hover:scale-105 active:scale-95 transition-all cursor-pointer"
              >
                <Compass className="h-4 w-4" />
                <span>{t('home.heroCtaTour')}</span>
              </button>
              <button
                onClick={() => setPage('share-tour')}
                className="inline-flex items-center space-x-2 bg-white/10 hover:bg-white/20 text-white border border-white/20 px-5 py-2.5 sm:px-6 sm:py-3 rounded-full text-xs font-bold uppercase tracking-widest backdrop-blur-md hover:scale-105 active:scale-95 transition-all cursor-pointer"
              >
                <Users className="h-4 w-4 text-amber-400" />
                <span>{t('home.heroCtaShare')}</span>
              </button>
            </div>
          </div>

          {/* Tour Search Widget */}
          <div className="mt-4 sm:mt-6 w-full max-w-4xl mx-auto bg-white/95 border border-neutral-200/80 p-3 sm:p-4 rounded-xl sm:rounded-2xl shadow-xl backdrop-blur-md text-neutral-800">
            <form id="tour-search-form" onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3">
              
              {/* Destination */}
              <div className="text-left space-y-0.5">
                <label htmlFor="home-search-destination" className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest pl-1">
                  {t('home.searchDestinationLabel')}
                </label>
                <select
                  id="home-search-destination"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  className="bg-neutral-50 border border-neutral-200 text-neutral-800 rounded-xl px-2.5 py-2 sm:py-2.5 text-xs sm:text-sm w-full focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white transition-all"
                >
                  <option value="bromo" className="bg-white text-neutral-800">
                    {language === 'zh' ? '布罗莫活火山 (Mount Bromo)' : language === 'id' ? 'Gunung Bromo Volcano' : 'Mount Bromo Volcano'}
                  </option>
                  <option value="ijen" className="bg-white text-neutral-800">
                    {language === 'zh' ? '宜珍火山神秘蓝火 (Ijen Crater)' : language === 'id' ? 'Kawah Ijen Api Biru' : 'Ijen Crater Blue Fire'}
                  </option>
                  <option value="tumpak-sewu" className="bg-white text-neutral-800">
                    {language === 'zh' ? '赛武千重瀑布 (Tumpak Sewu)' : language === 'id' ? 'Air Terjun Tumpak Sewu' : 'Tumpak Sewu Waterfall'}
                  </option>
                  <option value="malang-city" className="bg-white text-neutral-800">
                    {language === 'zh' ? '玛琅与巴图文化游 (Malang & Batu)' : language === 'id' ? 'Kota Malang & Wisata Batu' : 'Malang & Batu Heritage'}
                  </option>
                </select>
              </div>

              {/* Tour Date */}
              <div className="text-left space-y-0.5">
                <label htmlFor="home-search-date" className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest pl-1">
                  {t('home.searchDateLabel')}
                </label>
                <input
                  id="home-search-date"
                  type="date"
                  required
                  value={tourDate}
                  onChange={(e) => setTourDate(e.target.value)}
                  className="bg-neutral-50 border border-neutral-200 text-neutral-800 rounded-xl px-2.5 py-2 sm:py-2.5 text-xs sm:text-sm w-full focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white transition-all"
                />
              </div>

              {/* Number of Guests */}
              <div className="text-left space-y-0.5">
                <label htmlFor="home-search-guests" className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest pl-1">
                  {t('home.searchGuestsLabel')}
                </label>
                <input
                  id="home-search-guests"
                  type="number"
                  min="1"
                  max="15"
                  required
                  value={guests}
                  onChange={(e) => setGuests(Number(e.target.value))}
                  className="bg-neutral-50 border border-neutral-200 text-neutral-800 rounded-xl px-2.5 py-2 sm:py-2.5 text-xs sm:text-sm w-full focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white transition-all"
                />
              </div>

              {/* Tour Type */}
              <div className="text-left space-y-0.5">
                <label htmlFor="home-search-type" className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest pl-1">
                  {t('tours.sortBy')}
                </label>
                <select
                  id="home-search-type"
                  value={tourType}
                  onChange={(e) => setTourType(e.target.value)}
                  className="bg-neutral-50 border border-neutral-200 text-neutral-800 rounded-xl px-2.5 py-2 sm:py-2.5 text-xs sm:text-sm w-full focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white transition-all"
                >
                  <option value="Adventure" className="bg-white text-neutral-800">{t('tours.filterAdventure')}</option>
                  <option value="Nature" className="bg-white text-neutral-800">{t('tours.filterNature')}</option>
                  <option value="Culture" className="bg-white text-neutral-800">{t('tours.filterCulture')}</option>
                </select>
              </div>

              {/* Search Button */}
              <div className="flex items-end sm:col-span-2 lg:col-span-1">
                <button
                  type="submit"
                  className="bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm w-full transition-all shadow-md shadow-amber-500/15 hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                >
                  {t('home.searchButton')}
                </button>
              </div>

            </form>
          </div>
        </div>
      </section>

      {/* FIND YOUR PERFECT TRIP (DURATION & EXPERIENCE CATEGORY) */}
      <section id="find-your-perfect-trip-section" className="py-8 sm:py-12 bg-neutral-50/60 border-b border-neutral-200/80 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          
          <TourFilterBar
            selectedDuration={selectedDuration}
            onSelectDuration={setSelectedDuration}
            selectedExperience={selectedExperience}
            onSelectExperience={setSelectedExperience}
            onResetFilters={() => {
              setSelectedDuration('all');
              setSelectedExperience('all');
            }}
            totalFilteredCount={filteredHomeTours.length}
            totalAvailableCount={tours.length}
          />

          {/* TOUR RESULTS */}
          <div id="tour-results" className="space-y-6 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-xl sm:text-2xl font-black text-neutral-900 tracking-tight">
                  {language === 'zh' ? '行程推荐结果' : language === 'id' ? 'Hasil Paket Tour' : 'Tour Results'}
                </h3>
                <p className="text-xs sm:text-sm text-neutral-500 font-medium">
                  {selectedDuration !== 'all' || selectedExperience !== 'all'
                    ? (language === 'zh' ? `已为您找到 ${filteredHomeTours.length} 个符合条件的行程` : language === 'id' ? `Menampilkan ${filteredHomeTours.length} paket tour yang cocok dengan pilihan filter Anda` : `Showing ${filteredHomeTours.length} tours matching your selected criteria`)
                    : (language === 'zh' ? '浏览全部精选行程，或使用上方筛选器按天数与体验风格查找' : language === 'id' ? 'Jelajahi seluruh paket tour atau gunakan filter di atas untuk menemukan durasi & pengalaman yang tepat' : 'Browse all curated tours or use the filter above to find your exact duration and style')}
                </p>
              </div>

              {(selectedDuration !== 'all' || selectedExperience !== 'all') && (
                <button
                  onClick={() => {
                    setSelectedDuration('all');
                    setSelectedExperience('all');
                  }}
                  className="text-xs font-bold text-amber-600 hover:text-amber-700 bg-amber-500/10 hover:bg-amber-500/20 px-3.5 py-1.5 rounded-xl transition-all self-start sm:self-auto cursor-pointer"
                >
                  {language === 'zh' ? '重置筛选' : language === 'id' ? 'Atur Ulang Filter' : 'Reset Filters'}
                </button>
              )}
            </div>

            {filteredHomeTours.length === 0 ? (
              <div className="text-center py-16 px-4 bg-white rounded-3xl border border-neutral-200/80 max-w-lg mx-auto space-y-4 shadow-sm">
                <div className="p-3.5 bg-amber-500/10 text-amber-600 rounded-full inline-block">
                  <Clock className="w-7 h-7 text-amber-500" />
                </div>
                <h4 className="text-lg font-bold text-neutral-900">
                  {language === 'zh' ? '未找到符合条件的行程' : language === 'id' ? 'Tidak Ada Paket Tour yang Cocok' : 'No Tours Match Your Criteria'}
                </h4>
                <p className="text-xs text-neutral-500 leading-relaxed max-w-sm mx-auto">
                  {tours.length === 0
                    ? (language === 'zh' ? '后台暂无可用行程，请前往管理后台添加新行程。' : language === 'id' ? 'Belum ada paket wisata di sistem. Tambahkan tour baru melalui Portal Admin.' : 'No tours created in system yet. Add new tours through the Admin Portal.')
                    : (language === 'zh' ? '请尝试调整天数或体验分类，或点击重置所有筛选。' : language === 'id' ? 'Silakan pilih kombinasi durasi atau kategori pengalaman lain, atau klik tombol atur ulang di bawah ini.' : 'Try choosing a different duration or category, or click reset below.')}
                </p>
                {tours.length > 0 && (
                  <button
                    onClick={() => {
                      setSelectedDuration('all');
                      setSelectedExperience('all');
                    }}
                    className="bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-xs px-6 py-2.5 rounded-xl transition-all cursor-pointer shadow-sm"
                  >
                    {language === 'zh' ? '重置筛选' : language === 'id' ? 'Atur Ulang Filter' : 'Reset Filters'}
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredHomeTours.map((rawTour) => {
                  const tour = getTour(rawTour);
                  const sanitizedTour = rawTour.pricingConfig?.isPricingDraft
                    ? { ...rawTour, pricingConfig: undefined }
                    : rawTour;
                  const wniRef = calculateMixedPrivateTourPricing(sanitizedTour, 1, 0, 1.0);
                  const wnaRef = calculateMixedPrivateTourPricing(sanitizedTour, 0, 1, 1.0);
                  const hasPublishedWni = wniRef.wniAvailable && wniRef.wniUnitPriceIDR > 0;
                  const hasPublishedWna = wnaRef.wnaAvailable && wnaRef.wnaUnitPriceIDR > 0;
                  const hasValidPrice = hasPublishedWni || hasPublishedWna;
                  const startingIDR = hasPublishedWni ? wniRef.wniUnitPriceIDR : (hasPublishedWna ? wnaRef.wnaUnitPriceIDR : 0);
                  const startingUSD = hasValidPrice ? idrToUSD(startingIDR) : 0;
                  const durationText = tour.duration ? tour.duration.split('(')[0].trim() : '';
                  const coverImage =
                    tour.image ||
                    rawTour.image ||
                    (Array.isArray(rawTour.gallery) ? rawTour.gallery.find((u: string) => typeof u === 'string' && u.trim()) : '') ||
                    (Array.isArray(rawTour.images) ? rawTour.images.find((u: string) => typeof u === 'string' && u.trim()) : '') ||
                    '';

                  return (
                    <article
                      key={tour.id}
                      id={`tour-card-results-${tour.id}`}
                      className="bg-white rounded-2xl border border-[#DCE4E0] overflow-hidden shadow-xs hover:shadow-md transition-all flex flex-col group"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenTour(tour.id)}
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

                      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                        <div className="space-y-1.5">
                          <p className="text-xs font-medium text-[#5B6B65] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-[#315B4F] font-semibold">
                              {tour.category || (language === 'zh' ? '私家包车游' : 'Private Tour')}
                            </span>
                            {durationText && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{durationText}</span>
                              </>
                            )}
                          </p>
                          <h4
                            onClick={() => handleOpenTour(tour.id)}
                            className="text-base sm:text-lg font-bold text-[#14201C] leading-snug hover:text-[#315B4F] transition-colors cursor-pointer line-clamp-2"
                          >
                            {tour.name}
                          </h4>
                        </div>

                        <div className="pt-3 border-t border-[#EDF1EF] space-y-3">
                          <div>
                            <span className="block text-xs text-[#5B6B65]">
                              {hasValidPrice ? t('common.startingFrom') : 'Pricing'}
                            </span>
                            {hasValidPrice ? (
                              <div className="flex items-baseline gap-1.5 flex-wrap mt-0.5">
                                <span className="text-lg sm:text-xl font-bold text-[#14201C] tabular-nums leading-tight">
                                  {formatExactPrice(startingUSD, startingIDR)}
                                </span>
                                <span className="text-xs text-[#5B6B65]">/ {t('common.perPerson')}</span>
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
                              onClick={() => handleOpenTour(tour.id)}
                              className="min-h-[44px] px-3 py-2.5 rounded-xl border border-[#CBD6D0] text-[#1E332C] hover:bg-[#EFF4F1] text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                            >
                              {t('common.viewDetails')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenTour(tour.id)}
                              className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#26483E] text-white text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                            >
                              {t('common.bookNow')}
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* DYNAMIC SEARCH RESULTS SECTION */}
      {searchResults && (
        <section id="search-results-section" className="py-16 bg-neutral-50 border-t border-b border-neutral-200/80 scroll-mt-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex items-center justify-between mb-8">
              <div>
                <span className="text-amber-600 font-bold uppercase tracking-widest font-mono text-xs">{t('common.search')}</span>
                <h3 className="text-2xl font-bold text-neutral-900 mt-1">{t('tours.pageTitle')}</h3>
              </div>
              <button
                onClick={() => setSearchResults(null)}
                className="text-neutral-600 hover:text-neutral-900 text-xs border border-neutral-200 px-3 py-1.5 rounded-xl hover:bg-neutral-100 cursor-pointer"
              >
                {t('common.reset')}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {searchResults.map((rawTour: any) => {
                const tour = getTour(rawTour);
                const sanitizedTour = rawTour.pricingConfig?.isPricingDraft
                  ? { ...rawTour, pricingConfig: undefined }
                  : rawTour;
                const wniRef = calculateMixedPrivateTourPricing(sanitizedTour, 1, 0, 1.0);
                const wnaRef = calculateMixedPrivateTourPricing(sanitizedTour, 0, 1, 1.0);
                const hasPublishedWni = wniRef.wniAvailable && wniRef.wniUnitPriceIDR > 0;
                const hasPublishedWna = wnaRef.wnaAvailable && wnaRef.wnaUnitPriceIDR > 0;
                const hasValidPrice = hasPublishedWni || hasPublishedWna;
                const startingIDR = hasPublishedWni ? wniRef.wniUnitPriceIDR : (hasPublishedWna ? wnaRef.wnaUnitPriceIDR : 0);
                const startingUSD = hasValidPrice ? idrToUSD(startingIDR) : 0;
                const coverImage =
                  tour.image ||
                  rawTour.image ||
                  (Array.isArray(rawTour.gallery) ? rawTour.gallery.find((u: string) => typeof u === 'string' && u.trim()) : '') ||
                  (Array.isArray(rawTour.images) ? rawTour.images.find((u: string) => typeof u === 'string' && u.trim()) : '') ||
                  '';

                return (
                  <article
                    key={tour.id}
                    className="bg-white rounded-2xl border border-[#DCE4E0] overflow-hidden shadow-xs hover:shadow-md transition-all flex flex-col group"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenTour(tour.id)}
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

                    <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-[#5B6B65] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[#315B4F] font-semibold">{tour.category || 'Private Tour'}</span>
                          {tour.duration && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{tour.duration}</span>
                            </>
                          )}
                        </p>
                        <h4
                          onClick={() => handleOpenTour(tour.id)}
                          className="font-bold text-base sm:text-lg text-[#14201C] leading-snug hover:text-[#315B4F] transition-colors cursor-pointer line-clamp-2"
                        >
                          {tour.name}
                        </h4>
                      </div>

                      <div className="pt-3 border-t border-[#EDF1EF] space-y-3">
                        <div>
                          <span className="text-xs text-[#5B6B65] block">
                            {hasValidPrice ? t('common.startingFrom') : 'Pricing'}
                          </span>
                          {hasValidPrice ? (
                            <div className="flex items-baseline gap-1.5 flex-wrap mt-0.5">
                              <span className="text-lg sm:text-xl font-bold text-[#14201C] tabular-nums leading-tight">
                                {formatExactPrice(startingUSD, startingIDR)}
                              </span>
                              <span className="text-xs text-[#5B6B65]">/ {t('common.perPerson')}</span>
                            </div>
                          ) : (
                            <span className="text-sm font-semibold text-[#64746E] block mt-0.5">
                              Price on Request
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => handleOpenTour(tour.id)}
                            className="min-h-[44px] px-3 py-2.5 rounded-xl border border-[#CBD6D0] text-[#1E332C] hover:bg-[#EFF4F1] text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                          >
                            {t('common.viewDetails')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenTour(tour.id)}
                            className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#26483E] text-white text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                          >
                            {t('common.bookNow')}
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* 2. WHY CHOOSE SMARTJOURNEY */}
      <section className="py-8 md:py-12 lg:py-14 bg-gradient-to-b from-neutral-50/30 via-white to-neutral-50/30 relative">
        {/* Subtle decorative background glow */}
        <div className="absolute top-1/4 left-0 w-72 h-72 bg-amber-500/5 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-1/4 right-0 w-72 h-72 bg-amber-500/5 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between mb-8 sm:mb-10 gap-4">
            <div className="space-y-3">
              <span className="inline-flex items-center gap-1.5 bg-amber-500/10 text-amber-600 font-extrabold uppercase tracking-widest font-mono text-[10px] sm:text-xs px-3.5 py-1.5 rounded-full border border-amber-500/20">
                <Sparkles className="h-3.5 w-3.5" />
                <span>{language === 'zh' ? '官方品质认证保障' : language === 'id' ? 'Jaminan Kualitas Pariwisata' : 'Excellence Guaranteed'}</span>
              </span>
              <h2 className="text-2xl sm:text-4.5xl font-black text-neutral-900 tracking-tight leading-none mt-2">
                {t('home.whyUsTitle')}
              </h2>
              <p className="text-xs sm:text-sm text-neutral-500 max-w-xl font-medium">
                {t('home.whyUsSubtitle')}
              </p>
              <div className="h-1.5 w-20 bg-gradient-to-r from-amber-500 to-amber-600 rounded-full mt-3" />
            </div>
          </div>

          {/* Premium Bento Grid */}
          <div
            ref={bentoRef}
            onMouseDown={handleBentoMouseDown}
            onMouseLeave={handleBentoMouseLeave}
            onMouseUp={handleBentoMouseUp}
            onMouseMove={handleBentoMouseMove}
            className={`flex lg:grid lg:grid-cols-4 overflow-x-auto lg:overflow-visible ${bentoDrag.isDown ? 'cursor-grabbing' : 'snap-x snap-mandatory scroll-smooth cursor-grab'} [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] -mx-4 px-4 lg:mx-0 lg:px-0 gap-3 sm:gap-6 lg:gap-8 pb-4 lg:pb-0 select-none`}
          >
            {whyChooseUsItems.map((card) => {
              const iconElement = WHY_US_ICONS[card.id] || <Sparkles className="h-5 w-5 sm:h-6 sm:w-6" />;
              return (
                <div
                  key={card.id}
                  className="bg-white border border-neutral-200/80 border-t-4 border-t-amber-500 p-3 sm:p-6 lg:p-8 rounded-xl sm:rounded-2xl shadow-sm hover:shadow-xl lg:hover:-translate-y-2 hover:border-amber-500/30 transition-all duration-300 group relative overflow-hidden flex flex-col justify-between min-h-[180px] sm:min-h-[220px] w-[calc(50%-6px)] sm:w-[calc(50%-12px)] lg:w-auto shrink-0 snap-start"
                >
                  {/* Visual accent watermark */}
                  <div className="absolute -right-4 -bottom-4 text-neutral-100 opacity-20 pointer-events-none group-hover:scale-125 group-hover:text-amber-500/10 transition-all duration-500">
                    {React.cloneElement(iconElement as React.ReactElement, { className: 'h-16 w-16 sm:h-24 sm:w-24' })}
                  </div>

                  <div className="space-y-2 sm:space-y-4 relative z-10">
                    <div className="bg-amber-500/10 text-amber-600 border border-amber-500/20 p-2 sm:p-3.5 rounded-xl sm:rounded-2xl w-fit group-hover:bg-amber-500 group-hover:text-neutral-950 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300">
                      {React.cloneElement(iconElement as React.ReactElement, { className: 'h-4 w-4 sm:h-6 sm:w-6' })}
                    </div>
                    <h3 className="font-extrabold text-xs sm:text-base lg:text-lg text-neutral-900 leading-tight group-hover:text-amber-600 transition-colors">
                      {card.title}
                    </h3>
                    <p className="text-[10px] sm:text-xs lg:text-sm text-neutral-600 leading-normal sm:leading-relaxed font-medium">
                      {card.description}
                    </p>
                  </div>
                  
                  {/* Bottom line decorative indicator */}
                  <div className="w-0 group-hover:w-full h-1 bg-gradient-to-r from-amber-500 to-amber-600 absolute bottom-0 left-0 transition-all duration-300" />
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. OUR SERVICES - SPLIT IMMERSIVE BANNER */}
      <section id="services-section" className="py-20 sm:py-24 lg:py-28 bg-[#0B1311] text-slate-100 relative overflow-hidden">
        {/* Subtle cinematic atmospheric lighting */}
        <div className="absolute top-0 left-1/4 -translate-x-1/2 w-[600px] h-[350px] bg-[#315B4F]/20 rounded-full blur-[140px] pointer-events-none" />
        <div className="absolute bottom-0 right-1/4 translate-x-1/2 w-[600px] h-[350px] bg-[#FFEC8C]/10 rounded-full blur-[160px] pointer-events-none" />
        
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          
          {/* Editorial Section Header */}
          <div className="text-center space-y-3 mb-12 sm:mb-16 max-w-3xl mx-auto">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#315B4F]/40 border border-[#FFEC8C]/30 text-[#FFEC8C] text-[11px] font-bold uppercase tracking-[0.22em] font-mono shadow-sm">
              <Sparkles className="h-3 w-3 text-[#FFEC8C]" />
              <span>OUR SERVICES</span>
            </div>
            
            <h2 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight leading-tight">
              More Ways to Explore
            </h2>
            
            <p className="text-sm sm:text-base text-neutral-300 font-normal leading-relaxed max-w-2xl mx-auto">
              {language === 'zh'
                ? '从布罗莫与宜珍专属探险、超值拼团，到VIP机场接送与跨城包车，为您提供全方位的旅途出行方案。'
                : language === 'id'
                ? 'Pilihan ekspedisi alam bebas, open trip hemat per kursi, hingga transportasi bandara eksekutif dan rental mobil terpercaya di Jawa Timur & Bali.'
                : 'Bespoke volcanic expeditions, per-seat group departures, and executive private transport across East Java and Bali.'}
            </p>
          </div>

          {/* SPLIT IMMERSIVE BANNER (TOURS vs TRANSPORTATION) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8 mb-16">
            
            {/* 1. TOURS IMMERSIVE BANNER */}
            <div className="relative rounded-3xl overflow-hidden border border-emerald-900/40 bg-neutral-950/80 shadow-2xl flex flex-col justify-between group transition-all duration-500 hover:border-[#FFEC8C]/40">
              {/* Background Panorama with Curved/Diagonal Visual Slice */}
              <div className="absolute inset-0 z-0 overflow-hidden">
                <img
                  src="/bromo.png"
                  alt="East Java Volcano Expeditions"
                  className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-700 opacity-40 lg:opacity-50"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (target.src.indexOf('tumpak-sewu.jpg') === -1) {
                      target.src = '/tumpak-sewu.jpg';
                    }
                  }}
                />
                {/* Organic Diagonal / Curved Mask Gradient */}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B1311] via-[#0B1311]/85 to-[#0B1311]/40" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#0B1311] via-transparent to-[#315B4F]/30 mix-blend-overlay" />
                {/* Visual curved decorative SVG slice */}
                <svg className="absolute -bottom-1 -right-1 w-48 h-48 text-[#315B4F]/10 pointer-events-none transform rotate-12" viewBox="0 0 200 200" fill="currentColor">
                  <path d="M42.7,-62.9C54.9,-54.6,64.1,-42.4,70.3,-28.6C76.5,-14.8,79.7,0.6,76.5,15.2C73.3,29.8,63.7,43.6,51.4,53.4C39.1,63.2,24.1,69,8.5,70.9C-7.1,72.8,-23.3,70.8,-37.6,63.1C-51.9,55.4,-64.3,42.1,-71.4,26.2C-78.5,10.3,-80.3,-8.2,-74.6,-24C-68.9,-39.8,-55.7,-52.9,-41.2,-60.5C-26.7,-68.1,-11,-70.2,3.1,-74.5C17.2,-78.8,30.5,-71.2,42.7,-62.9Z" transform="translate(100 100)" />
                </svg>
              </div>

              {/* Banner Content Container */}
              <div className="relative z-10 p-6 sm:p-8 lg:p-10 flex flex-col justify-between h-full">
                {/* Banner Header */}
                <div className="mb-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#315B4F] border border-[#FFEC8C]/30 text-[#FFEC8C] text-[11px] font-bold tracking-wider uppercase font-mono shadow-sm">
                    <Compass className="h-3.5 w-3.5 text-[#FFEC8C]" />
                    <span>TOURS</span>
                  </div>
                  <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-3 mb-2">
                    {language === 'zh' ? '火山胜境与生态定制探险' : language === 'id' ? 'Ekspedisi & Wisata Petualangan' : 'Volcano Expeditions & Tours'}
                  </h3>
                  <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed font-normal max-w-md">
                    {language === 'zh'
                      ? '亲历布罗莫金色日出、宜珍神秘蓝火与千重瀑布，提供私家包车、高性价比拼团与团建定制。'
                      : language === 'id'
                      ? 'Jelajahi matahari terbit Bromo, api biru Ijen, dan air terjun spektakuler dengan pendampingan profesional.'
                      : 'Witness golden Bromo sunrises, Ijen blue fire, and majestic waterfalls with certified local guides.'}
                  </p>
                </div>

                {/* 3 Circular Organic Service Items */}
                <div className="space-y-3 sm:space-y-3.5">
                  
                  {/* 1. Private Tour */}
                  <div 
                    onClick={() => { setActiveService('tours'); setPage('tours'); }}
                    className="group/item flex items-center justify-between gap-3 sm:gap-4 p-3 sm:p-3.5 rounded-2xl bg-[#0F1E1A]/85 hover:bg-[#315B4F]/40 backdrop-blur-md border border-emerald-900/50 hover:border-[#FFEC8C]/60 transition-all duration-300 cursor-pointer shadow-lg hover:-translate-y-0.5"
                  >
                    <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                      {/* Organic Circular Photo */}
                      <div className="w-13 h-13 sm:w-15 sm:h-15 shrink-0 rounded-full overflow-hidden p-0.5 bg-gradient-to-tr from-[#315B4F] to-[#FFEC8C] shadow-md">
                        <img
                          src="/kawah-ijen.jpeg"
                          alt="Private Tour"
                          className="w-full h-full object-cover rounded-full group-hover/item:scale-110 transition-transform duration-500"
                          referrerPolicy="no-referrer"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/bromo.png'; }}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm sm:text-base font-extrabold text-white group-hover/item:text-[#FFEC8C] transition-colors truncate">
                            {language === 'zh' ? 'Private Tour (私家定制游)' : language === 'id' ? 'Private Tour' : 'Private Tour'}
                          </h4>
                          <span className="text-[10px] px-1.5 py-0.2 text-[#FFEC8C] font-semibold bg-[#315B4F]/60 rounded hidden sm:inline-block">VIP</span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-neutral-300 line-clamp-1 mt-0.5">
                          {language === 'zh' ? '布罗莫、宜珍、赛武瀑布全包定制行程，含4x4吉普与首道门票。' : language === 'id' ? 'Paket kustom Bromo & Ijen fleksibel dengan Jeep 4x4 privat.' : 'Customizable Mount Bromo & Ijen with private 4x4 Jeep.'}
                        </p>
                      </div>
                    </div>
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveService('tours'); setPage('tours'); }}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-[#315B4F]/60 hover:bg-[#FFEC8C] hover:text-neutral-950 text-[#FFEC8C] border border-[#FFEC8C]/30 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <span className="hidden sm:inline">{language === 'zh' ? '查看' : language === 'id' ? 'Lihat' : 'Explore'}</span>
                      <ArrowRight className="h-3.5 w-3.5 group-hover/item:translate-x-0.5 transition-transform" />
                    </button>
                  </div>

                  {/* 2. Open Trip / Share Tour */}
                  <div 
                    onClick={() => { setActiveService('share-tour'); setPage('share-tour'); }}
                    className="group/item flex items-center justify-between gap-3 sm:gap-4 p-3 sm:p-3.5 rounded-2xl bg-[#0F1E1A]/85 hover:bg-[#315B4F]/40 backdrop-blur-md border border-emerald-900/50 hover:border-[#FFEC8C]/60 transition-all duration-300 cursor-pointer shadow-lg hover:-translate-y-0.5"
                  >
                    <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                      {/* Organic Circular Photo */}
                      <div className="w-13 h-13 sm:w-15 sm:h-15 shrink-0 rounded-full overflow-hidden p-0.5 bg-gradient-to-tr from-[#315B4F] to-[#FFEC8C] shadow-md">
                        <img
                          src="/uploads/sharetour-1790595795195-efd6393e1024195b.jpg"
                          alt="Open Trip / Share Tour"
                          className="w-full h-full object-cover rounded-full group-hover/item:scale-110 transition-transform duration-500"
                          referrerPolicy="no-referrer"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/bromo.png'; }}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm sm:text-base font-extrabold text-white group-hover/item:text-[#FFEC8C] transition-colors truncate">
                            {language === 'zh' ? 'Open Trip / Share Tour (拼团)' : language === 'id' ? 'Open Trip / Share Tour' : 'Open Trip / Share Tour'}
                          </h4>
                          <span className="text-[10px] px-1.5 py-0.2 text-emerald-300 font-semibold bg-emerald-950/80 rounded hidden sm:inline-block">Hemat</span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-neutral-300 line-clamp-1 mt-0.5">
                          {language === 'zh' ? '按位计费，保发排班，背包客与情侣出游超值首选。' : language === 'id' ? 'Trip gabungan hemat per kursi dengan jadwal pasti & konfirmasi instan.' : 'Affordable per-seat departures with guaranteed batch departures.'}
                        </p>
                      </div>
                    </div>
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveService('share-tour'); setPage('share-tour'); }}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-[#315B4F]/60 hover:bg-[#FFEC8C] hover:text-neutral-950 text-[#FFEC8C] border border-[#FFEC8C]/30 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <span className="hidden sm:inline">{language === 'zh' ? '拼团' : language === 'id' ? 'Jadwal' : 'Join'}</span>
                      <ArrowRight className="h-3.5 w-3.5 group-hover/item:translate-x-0.5 transition-transform" />
                    </button>
                  </div>

                  {/* 3. Event & Gathering */}
                  <div 
                    onClick={() => { setActiveService('gathering'); setPage('event-gathering'); }}
                    className="group/item flex items-center justify-between gap-3 sm:gap-4 p-3 sm:p-3.5 rounded-2xl bg-[#0F1E1A]/85 hover:bg-[#315B4F]/40 backdrop-blur-md border border-emerald-900/50 hover:border-[#FFEC8C]/60 transition-all duration-300 cursor-pointer shadow-lg hover:-translate-y-0.5"
                  >
                    <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                      {/* Organic Circular Photo */}
                      <div className="w-13 h-13 sm:w-15 sm:h-15 shrink-0 rounded-full overflow-hidden p-0.5 bg-gradient-to-tr from-[#315B4F] to-[#FFEC8C] shadow-md">
                        <img
                          src="/about-bg.jpg"
                          alt="Event & Gathering"
                          className="w-full h-full object-cover rounded-full group-hover/item:scale-110 transition-transform duration-500"
                          referrerPolicy="no-referrer"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/service-area.jpg'; }}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm sm:text-base font-extrabold text-white group-hover/item:text-[#FFEC8C] transition-colors truncate">
                            {language === 'zh' ? 'Event & Gathering (企业团建)' : language === 'id' ? 'Event & Gathering' : 'Event & Gathering'}
                          </h4>
                          <span className="text-[10px] px-1.5 py-0.2 text-[#FFEC8C] font-semibold bg-[#315B4F]/80 rounded hidden sm:inline-block">Corporate</span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-neutral-300 line-clamp-1 mt-0.5">
                          {language === 'zh' ? '企业团建、拓展训练与公司年度年会，支持定制方案与正式报价单。' : language === 'id' ? 'Outbound teambuilding, gala dinner & gathering perusahaan berskala besar.' : 'Corporate teambuilding, gala dinner & community outings.'}
                        </p>
                      </div>
                    </div>
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveService('gathering'); setPage('event-gathering'); }}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-[#315B4F]/60 hover:bg-[#FFEC8C] hover:text-neutral-950 text-[#FFEC8C] border border-[#FFEC8C]/30 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <span className="hidden sm:inline">{language === 'zh' ? '报价' : language === 'id' ? 'Quotation' : 'Quote'}</span>
                      <ArrowRight className="h-3.5 w-3.5 group-hover/item:translate-x-0.5 transition-transform" />
                    </button>
                  </div>

                </div>
              </div>
            </div>

            {/* 2. TRANSPORTATION IMMERSIVE BANNER */}
            <div className="relative rounded-3xl overflow-hidden border border-emerald-900/40 bg-neutral-950/80 shadow-2xl flex flex-col justify-between group transition-all duration-500 hover:border-[#FFEC8C]/40">
              {/* Background Panorama with Curved/Diagonal Visual Slice */}
              <div className="absolute inset-0 z-0 overflow-hidden">
                <img
                  src="/service-area.jpg"
                  alt="East Java Executive Transport Fleet"
                  className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-700 opacity-35 lg:opacity-45"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (target.src.indexOf('office.png') === -1) {
                      target.src = '/office.png';
                    }
                  }}
                />
                {/* Organic Diagonal / Curved Mask Gradient */}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B1311] via-[#0B1311]/85 to-[#0B1311]/40" />
                <div className="absolute inset-0 bg-gradient-to-l from-[#0B1311] via-transparent to-[#315B4F]/30 mix-blend-overlay" />
                {/* Visual curved decorative SVG slice */}
                <svg className="absolute -bottom-1 -left-1 w-48 h-48 text-[#315B4F]/10 pointer-events-none transform -rotate-12" viewBox="0 0 200 200" fill="currentColor">
                  <path d="M47.7,-59.8C61.4,-51.7,71.7,-38.2,76.5,-23.1C81.2,-7.9,80.4,8.8,74.7,23.5C69,38.2,58.3,50.8,45.2,59.3C32.1,67.8,16.6,72.2,0.6,71.4C-15.4,70.6,-30.9,64.6,-44.6,55.5C-58.4,46.4,-70.5,34.2,-76.4,19.2C-82.3,4.2,-82.1,-13.6,-74.8,-27.8C-67.6,-41.9,-53.4,-52.3,-39,-60.1C-24.6,-67.9,-10.1,-73,3.3,-77.4C16.6,-81.9,34,-67.9,47.7,-59.8Z" transform="translate(100 100)" />
                </svg>
              </div>

              {/* Banner Content Container */}
              <div className="relative z-10 p-6 sm:p-8 lg:p-10 flex flex-col justify-between h-full">
                {/* Banner Header */}
                <div className="mb-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#315B4F] border border-[#FFEC8C]/30 text-[#FFEC8C] text-[11px] font-bold tracking-wider uppercase font-mono shadow-sm">
                    <Car className="h-3.5 w-3.5 text-[#FFEC8C]" />
                    <span>TRANSPORTATION</span>
                  </div>
                  <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-3 mb-2">
                    {language === 'zh' ? '商务专车与全系优质车队' : language === 'id' ? 'Armada VIP & Transportasi Privat' : 'Executive Fleets & Private Transport'}
                  </h3>
                  <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed font-normal max-w-md">
                    {language === 'zh'
                      ? '准点覆盖机场接送、点对点跨城尊享出租车与准新车包车自驾，全程一口价无隐形加价。'
                      : language === 'id'
                      ? 'Layanan mobilitas andal dengan driver profesional, armada higienis, dan tarif pasti transparan.'
                      : 'Reliable private transit with experienced drivers, clean air-conditioned fleet, and fixed flat rates.'}
                  </p>
                </div>

                {/* 3 Circular Organic Service Items */}
                <div className="space-y-3 sm:space-y-3.5">
                  
                  {/* 4. Airport Transfer */}
                  <div 
                    onClick={() => { setActiveService('airport'); setPage('airport'); }}
                    className="group/item flex items-center justify-between gap-3 sm:gap-4 p-3 sm:p-3.5 rounded-2xl bg-[#0F1E1A]/85 hover:bg-[#315B4F]/40 backdrop-blur-md border border-emerald-900/50 hover:border-[#FFEC8C]/60 transition-all duration-300 cursor-pointer shadow-lg hover:-translate-y-0.5"
                  >
                    <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                      {/* Organic Circular Photo */}
                      <div className="w-13 h-13 sm:w-15 sm:h-15 shrink-0 rounded-full overflow-hidden p-0.5 bg-gradient-to-tr from-[#315B4F] to-[#FFEC8C] shadow-md">
                        <img
                          src="https://images.unsplash.com/photo-1542282088-fe8426682b8f?auto=format&fit=crop&w=300&q=80"
                          alt="Airport Transfer"
                          className="w-full h-full object-cover rounded-full group-hover/item:scale-110 transition-transform duration-500"
                          referrerPolicy="no-referrer"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/service-area.jpg'; }}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm sm:text-base font-extrabold text-white group-hover/item:text-[#FFEC8C] transition-colors truncate">
                            {language === 'zh' ? 'Airport Transfer (机场接送)' : language === 'id' ? 'Airport Transfer' : 'Airport Transfer'}
                          </h4>
                          <span className="text-[10px] px-1.5 py-0.2 text-[#FFEC8C] font-semibold bg-[#315B4F]/60 rounded hidden sm:inline-block">24/7</span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-neutral-300 line-clamp-1 mt-0.5">
                          {language === 'zh' ? '泗水Juanda (SUB)、日惹 (YIA) 及巴厘岛 (DPS) 实时航班接送。' : language === 'id' ? 'Penjemputan tepat waktu Juanda (SUB), YIA & Bali dengan live tracking.' : 'Punctual terminal pickups at Surabaya (SUB), YIA & Bali (DPS).'}
                        </p>
                      </div>
                    </div>
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveService('airport'); setPage('airport'); }}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-[#315B4F]/60 hover:bg-[#FFEC8C] hover:text-neutral-950 text-[#FFEC8C] border border-[#FFEC8C]/30 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <span className="hidden sm:inline">{language === 'zh' ? '预订' : language === 'id' ? 'Pesan' : 'Book'}</span>
                      <ArrowRight className="h-3.5 w-3.5 group-hover/item:translate-x-0.5 transition-transform" />
                    </button>
                  </div>

                  {/* 5. Taxi Service */}
                  <div 
                    onClick={() => { setActiveService('taxi'); setPage('taxi'); }}
                    className="group/item flex items-center justify-between gap-3 sm:gap-4 p-3 sm:p-3.5 rounded-2xl bg-[#0F1E1A]/85 hover:bg-[#315B4F]/40 backdrop-blur-md border border-emerald-900/50 hover:border-[#FFEC8C]/60 transition-all duration-300 cursor-pointer shadow-lg hover:-translate-y-0.5"
                  >
                    <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                      {/* Organic Circular Photo */}
                      <div className="w-13 h-13 sm:w-15 sm:h-15 shrink-0 rounded-full overflow-hidden p-0.5 bg-gradient-to-tr from-[#315B4F] to-[#FFEC8C] shadow-md">
                        <img
                          src="https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=300&q=80"
                          alt="Taxi Service"
                          className="w-full h-full object-cover rounded-full group-hover/item:scale-110 transition-transform duration-500"
                          referrerPolicy="no-referrer"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/office.png'; }}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm sm:text-base font-extrabold text-white group-hover/item:text-[#FFEC8C] transition-colors truncate">
                            {language === 'zh' ? 'Taxi Service (跨城专车)' : language === 'id' ? 'Taxi Service' : 'Taxi Service'}
                          </h4>
                          <span className="text-[10px] px-1.5 py-0.2 text-[#FFEC8C] font-semibold bg-[#315B4F]/60 rounded hidden sm:inline-block">Flat Rate</span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-neutral-300 line-clamp-1 mt-0.5">
                          {language === 'zh' ? '点对点一口价跨城专属私密行程，无高峰溢价与计价表困扰。' : language === 'id' ? 'Antar jemput antarkota flat-rate Surabaya, Malang, Banyuwangi & Bali.' : 'Fixed flat-rate intercity private taxi without meter surges.'}
                        </p>
                      </div>
                    </div>
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveService('taxi'); setPage('taxi'); }}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-[#315B4F]/60 hover:bg-[#FFEC8C] hover:text-neutral-950 text-[#FFEC8C] border border-[#FFEC8C]/30 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <span className="hidden sm:inline">{language === 'zh' ? '预订' : language === 'id' ? 'Pesan' : 'Book'}</span>
                      <ArrowRight className="h-3.5 w-3.5 group-hover/item:translate-x-0.5 transition-transform" />
                    </button>
                  </div>

                  {/* 6. Car Rental */}
                  <div 
                    onClick={() => { setActiveService('car-rental'); setPage('car-rental'); }}
                    className="group/item flex items-center justify-between gap-3 sm:gap-4 p-3 sm:p-3.5 rounded-2xl bg-[#0F1E1A]/85 hover:bg-[#315B4F]/40 backdrop-blur-md border border-emerald-900/50 hover:border-[#FFEC8C]/60 transition-all duration-300 cursor-pointer shadow-lg hover:-translate-y-0.5"
                  >
                    <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                      {/* Organic Circular Photo */}
                      <div className="w-13 h-13 sm:w-15 sm:h-15 shrink-0 rounded-full overflow-hidden p-0.5 bg-gradient-to-tr from-[#315B4F] to-[#FFEC8C] shadow-md">
                        <img
                          src="https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?auto=format&fit=crop&w=300&q=80"
                          alt="Car Rental"
                          className="w-full h-full object-cover rounded-full group-hover/item:scale-110 transition-transform duration-500"
                          referrerPolicy="no-referrer"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/service-area.jpg'; }}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm sm:text-base font-extrabold text-white group-hover/item:text-[#FFEC8C] transition-colors truncate">
                            {language === 'zh' ? 'Car Rental (包车服务)' : language === 'id' ? 'Car Rental' : 'Car Rental'}
                          </h4>
                          <span className="text-[10px] px-1.5 py-0.2 text-[#FFEC8C] font-semibold bg-[#315B4F]/60 rounded hidden sm:inline-block">+ Driver</span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-neutral-300 line-clamp-1 mt-0.5">
                          {language === 'zh' ? 'Avanza、Innova Reborn、Hiace，配资深司机与全程燃油。' : language === 'id' ? 'Armada prima Avanza, Innova, Hiace dengan driver ramah dan BBM lengkap.' : 'Immaculate Avanza, Innova, Hiace with driver and fuel included.'}
                        </p>
                      </div>
                    </div>
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveService('car-rental'); setPage('car-rental'); }}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-[#315B4F]/60 hover:bg-[#FFEC8C] hover:text-neutral-950 text-[#FFEC8C] border border-[#FFEC8C]/30 text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <span className="hidden sm:inline">{language === 'zh' ? '预订' : language === 'id' ? 'Sewa' : 'Rent'}</span>
                      <ArrowRight className="h-3.5 w-3.5 group-hover/item:translate-x-0.5 transition-transform" />
                    </button>
                  </div>

                </div>
              </div>
            </div>

          </div>

          {/* SERVICE DETAILED SHOWCASE TABS & PANEL */}
          <div className="mt-8 pt-8 border-t border-emerald-950/80">
            {/* Minimalist Segmented Tabs for All 6 Services */}
            <div className="flex items-center justify-start md:justify-center overflow-x-auto scrollbar-none gap-2 sm:gap-3 mb-8 pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
              {[
                { id: 'tours', label: language === 'zh' ? '私家定制游' : language === 'id' ? 'Private Tour' : 'Private Tour', icon: <Compass className="h-4 w-4" /> },
                { id: 'share-tour', label: language === 'zh' ? '拼团出游' : language === 'id' ? 'Open Trip' : 'Open Trip', icon: <Users className="h-4 w-4" /> },
                { id: 'gathering', label: language === 'zh' ? '企业团建' : language === 'id' ? 'Event & Gathering' : 'Event & Gathering', icon: <Briefcase className="h-4 w-4" /> },
                { id: 'airport', label: language === 'zh' ? '机场接送' : language === 'id' ? 'Airport Transfer' : 'Airport Transfer', icon: <Plane className="h-4 w-4" /> },
                { id: 'taxi', label: language === 'zh' ? '跨城出租车' : language === 'id' ? 'Taxi Service' : 'Taxi Service', icon: <Route className="h-4 w-4" /> },
                { id: 'car-rental', label: language === 'zh' ? '租车包车' : language === 'id' ? 'Car Rental' : 'Car Rental', icon: <Car className="h-4 w-4" /> },
              ].map((srv) => {
                const isActive = activeService === srv.id;
                return (
                  <button
                    key={srv.id}
                    onClick={() => setActiveService(srv.id as any)}
                    className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-300 shrink-0 cursor-pointer border ${
                      isActive
                        ? 'bg-[#315B4F] text-[#FFEC8C] border-[#FFEC8C]/60 shadow-lg shadow-[#315B4F]/30 font-bold scale-[1.02]'
                        : 'bg-[#0E1B17]/80 text-neutral-300 border-emerald-950/80 hover:bg-[#1A2E28] hover:text-white hover:border-[#315B4F]/50'
                    }`}
                  >
                    {srv.icon}
                    <span>{srv.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Service Detailed Showcase Card */}
            {(() => {
              const currentEffectiveService = activeService;
              return (
                <AnimatePresence mode="wait">
                  <motion.div
                    key={`${currentEffectiveService}-${language}`}
                    initial={{ opacity: 0, y: 15 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -15 }}
                    transition={{ duration: 0.25 }}
                    className="bg-[#0F1E1A]/80 border border-emerald-900/60 rounded-3xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 backdrop-blur-md shadow-2xl"
                  >
                    {/* Image side */}
                    <div className="lg:col-span-5 relative min-h-[260px] lg:min-h-full overflow-hidden bg-neutral-950 group">
                      <img
                        src={
                          currentEffectiveService === 'tours'
                            ? '/kawah-ijen.jpeg'
                            : currentEffectiveService === 'share-tour'
                            ? '/uploads/sharetour-1790595795195-efd6393e1024195b.jpg'
                            : currentEffectiveService === 'gathering'
                            ? '/about-bg.jpg'
                            : currentEffectiveService === 'airport'
                            ? 'https://images.unsplash.com/photo-1542282088-fe8426682b8f?auto=format&fit=crop&w=1000&q=80'
                            : currentEffectiveService === 'taxi'
                            ? 'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1000&q=80'
                            : 'https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?auto=format&fit=crop&w=1000&q=80'
                        }
                        alt={currentEffectiveService}
                        className="w-full h-full object-cover group-hover:scale-105 transition-all duration-700 opacity-85"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const target = e.currentTarget;
                          target.src = '/bromo.png';
                        }}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-950/20 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:to-neutral-950/30" />
                      
                      {/* Visual badge */}
                      <div className="absolute bottom-6 left-6 right-6">
                        <span className="text-[11px] text-[#FFEC8C] font-bold uppercase tracking-wider font-mono bg-[#0B1311]/90 backdrop-blur-md px-3.5 py-1.5 rounded-lg border border-[#FFEC8C]/30 shadow-md">
                          {currentEffectiveService === 'tours' && (language === 'zh' ? '东爪哇精选私人定制' : language === 'id' ? 'Tur Terkurasi Jawa Timur' : 'East Java Curated Tours')}
                          {currentEffectiveService === 'share-tour' && (language === 'zh' ? '高性价比拼团 (Open Trip)' : language === 'id' ? 'Open Trip / Share Tour' : 'Guaranteed Open Trip')}
                          {currentEffectiveService === 'gathering' && (language === 'zh' ? '企业专属团建与年会定制' : language === 'id' ? 'Outbound & Corporate Gathering' : 'Corporate Outings & Teambuilding')}
                          {currentEffectiveService === 'airport' && (language === 'zh' ? '24小时专业机场接送' : language === 'id' ? 'Transfer Bandara 24/7' : '24/7 Airport Transfer')}
                          {currentEffectiveService === 'taxi' && (language === 'zh' ? '跨城透明一口价专车' : language === 'id' ? 'Taksi Eksekutif Flat-Rate' : 'Flat-Rate Executive Taxi')}
                          {currentEffectiveService === 'car-rental' && (language === 'zh' ? '包车带司机自由行' : language === 'id' ? 'Sewa Mobil + Driver Privat' : 'Private Car & Driver')}
                        </span>
                      </div>
                    </div>

                    {/* Content side */}
                    <div className="lg:col-span-7 p-6 sm:p-10 lg:p-12 flex flex-col justify-between space-y-6">
                      <div className="space-y-4">
                        <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight leading-snug">
                          {currentEffectiveService === 'tours' && (language === 'zh' ? '布罗莫火山与宜珍神秘蓝火私人探险' : language === 'id' ? 'Petualangan Privat Gunung Bromo & Kawah Ijen' : 'Private Mount Bromo & Ijen Crater Adventures')}
                          {currentEffectiveService === 'share-tour' && (language === 'zh' ? '单人及情侣出游精明之选：Open Trip / Share Tour 拼团' : language === 'id' ? 'Open Trip / Share Tour untuk Solo & Small Group' : 'Open Trip / Share Tour for Smart Solo & Small Group Travelers')}
                          {currentEffectiveService === 'gathering' && (language === 'zh' ? '企业团建、拓展训练与商务年会全包定制方案' : language === 'id' ? 'Corporate Event & Gathering Outbound Perusahaan' : 'Corporate Event & Outbound Gathering Packages')}
                          {currentEffectiveService === 'airport' && (language === 'zh' ? '无缝省心机场接机与航站楼送机' : language === 'id' ? 'Antar Jemput Bandara Nyaman & Bebas Ribet' : 'Seamless Airport Pickups & Transfers')}
                          {currentEffectiveService === 'taxi' && (language === 'zh' ? '点对点跨城尊贵行政出租车' : language === 'id' ? 'Taksi Antarkota Point-to-Point Eksekutif' : 'Point-to-Point Executive Intercity Taxi')}
                          {currentEffectiveService === 'car-rental' && (language === 'zh' ? '配备资深双语司机的全天候包车' : language === 'id' ? 'Rental Mobil Premium Bersama Driver Berpengalaman' : 'Premium Car Rental with Professional Local Driver')}
                        </h3>

                        <p className="text-sm text-neutral-300 leading-relaxed font-normal">
                          {currentEffectiveService === 'tours' && (language === 'zh' ? '亲历布罗莫金色日出、宜珍电光蓝火与千重瀑布。套餐包含全程冷气专车、4x4越野吉普、持证双语向导与景区门票。' : language === 'id' ? 'Rasakan ekspedisi tak terlupakan ke sunrise Bromo, api biru Ijen, dan air terjun Tumpak Sewu dengan Jeep 4x4, driver ramah, dan tiket masuk lengkap.' : 'Experience unforgettable expeditions to Mount Bromo sunrise, Ijen Crater blue fire, and Tumpak Sewu Waterfall. Complete packages include climate-controlled transport, 4x4 off-road Jeeps, licensed guides, and pre-arranged park permits.')}
                          {currentEffectiveService === 'share-tour' && (language === 'zh' ? '按位计价，固定保发班期，专属电子凭证，畅享高品质拼团体验。' : language === 'id' ? 'Keberangkatan grup hemat untuk solo traveler dan pasangan. Ikuti batch terkonfirmasi ke Bromo & Ijen dengan harga per-kursi dan voucher digital instan.' : 'Cost-effective group departures for solo travelers and couples. Join confirmed departure batches for Mount Bromo and Ijen Crater with per-seat pricing, comfortable fleet, professional guide, and instant voucher validation.')}
                          {currentEffectiveService === 'gathering' && (language === 'zh' ? '一站式企业出行解决方案，涵盖团建破冰、越野车队、篝火晚会与定制餐饮。出具正规对公方案与正式商业报价单。' : language === 'id' ? 'Solusi gathering korporasi terpadu memadukan outbound teambuilding, konvoi Jeep 4x4, gala dinner, dokumentasi profesional, dan invoice korporat resmi.' : 'End-to-end corporate retreat and teambuilding solutions combining outdoor outbound games, 4x4 Jeep convoys, gala dinners, professional documentation, and formal corporate quotations.')}
                          {currentEffectiveService === 'airport' && (language === 'zh' ? '准时覆盖泗水朱安达 (SUB)、日惹 (YIA)、雅加达 (CGK) 与巴厘岛 (DPS)。司机实时监控航班动态并举牌在到达厅迎接。' : language === 'id' ? 'Layanan tepat waktu untuk Bandara Juanda (SUB), Yogyakarta (YIA), Jakarta (CGK), dan Bali (DPS) dengan live flight tracking.' : 'Stress-free transfers connecting Juanda International Airport Surabaya (SUB), Yogyakarta (YIA), CGK, and Bali (DPS). Drivers monitor live flight status and provide personalized terminal arrival meet & greet.')}
                          {currentEffectiveService === 'taxi' && (language === 'zh' ? '一口价全包，无出租车计价表溢价，畅享门到门专属私密行程。' : language === 'id' ? 'Transportasi privat andal dengan tarif pasti. Nikmati kenyamanan antar jemput door-to-door tanpa lonjakan harga argo.' : 'Reliable private transfers with fixed transparent pricing. Enjoy door-to-door comfort for business or leisure with zero hidden toll, parking, or surge fees.')}
                          {currentEffectiveService === 'car-rental' && (language === 'zh' ? '根据您的个性化日程自由畅游东爪哇，准新车况，安心出行。' : language === 'id' ? 'Jelajahi Jawa Timur sesuai rencana perjalanan bebas Anda dengan armada bersih (Avanza, Innova, Hiace) dan driver berpengalaman.' : 'Explore East Java on your own customized itinerary with our immaculate fleet (Avanza, Innova Reborn, Zenix, Hiace) and experienced local drivers.')}
                        </p>

                        {/* High quality bullets checklist */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                          {(currentEffectiveService === 'tours'
                            ? (language === 'zh'
                              ? ['已含全部景区门票与森林许可证', '已含布罗莫 4x4 专属越野吉普', '持证双语老牌地接向导', '支持泗水、玛琅、外南梦灵活接送']
                              : language === 'id'
                              ? ['Semua tiket & izin konservasi termasuk', 'Jeep 4x4 Bromo privat termasuk', 'Pemandu lokal bersertifikat', 'Penjemputan fleksibel Surabaya/Malang/Banyuwangi']
                              : ['All entrance tickets & permits included', 'Private 4x4 Bromo Jeep included', 'Certified English-speaking guide', 'Flexible pickup in Surabaya, Malang, or Banyuwangi'])
                            : currentEffectiveService === 'share-tour'
                            ? (language === 'zh'
                              ? ['超值按位计价，经济透明', '固定批次保发排班', '含 4x4 吉普、司机与向导', '即时生成电子凭证']
                              : language === 'id'
                              ? ['Harga per-kursi terjangkau & transparan', 'Jadwal batch keberangkatan pasti', 'Termasuk Jeep 4x4, driver & guide', 'Konfirmasi digital voucher instan']
                              : ['Budget-friendly per-seat pricing', 'Guaranteed batch departure schedules', 'Includes Jeep 4x4, driver & guide', 'Instant digital voucher confirmation'])
                            : currentEffectiveService === 'gathering'
                            ? (language === 'zh'
                              ? ['专业拓展培训导师与定制趣味团建', '专属 4x4 吉普车队与冷气旅游大巴', '高规格晚宴、音响与篝火晚会', '出具正规对公方案与正式商业报价单 (Quotation)']
                              : language === 'id'
                              ? ['Fasilitator outbound berlisensi & fun games', 'Konvoi 4x4 Jeep Hardtop & bus pariwisata AC', 'Gala dinner BBQ, sound system, & api unggun', 'Penerbitan proposal penawaran resmi (Quotation)']
                              : ['Certified outbound teambuilding facilitators', 'Convoys of 4x4 Jeeps & executive tourist bus', 'Private BBQ gala dinner & live entertainment', 'Formal quotation proposals & legal tax invoicing'])
                            : currentEffectiveService === 'airport'
                            ? (language === 'zh'
                              ? ['航班时刻实时智能跟踪', '接机大厅持专属姓名牌迎接', '已含高速过路费与机场停车费', '免费协助搬运行李直达目的地']
                              : language === 'id'
                              ? ['Pelacakan status penerbangan live', 'Meet & greet dengan papan nama di terminal', 'Sudah termasuk tol & parkir bandara', 'Bantuan bagasi & rute langsung']
                              : ['Real-time flight status tracking', 'Paging nameboard meet & greet at terminal', 'Tolls & airport parking fees included', 'Luggage assistance & direct routing'])
                            : currentEffectiveService === 'taxi'
                            ? (language === 'zh'
                              ? ['一口价透明锁定，绝无高峰加价', '门到门尊贵私密乘车体验', '专业无烟老牌司机', '免费瓶装矿泉水与车载充电']
                              : language === 'id'
                              ? ['Tarif flat transparan tanpa lonjakan', 'Layanan privat door-to-door', 'Driver profesional non-smoking', 'Air mineral gratis & port charger']
                              : ['Fixed transparent rates without surge', 'Door-to-door executive private service', 'Professional non-smoking drivers', 'Complimentary bottled water & phone charging'])
                            : (language === 'zh'
                              ? ['已全包司机服务费与全程燃油', '完全自主规划每日路线与停留点', '提供5座至15座多元车型', '全车每日深度消毒，空调强劲']
                              : language === 'id'
                              ? ['BBM & uang makan driver sudah termasuk', 'Bebas kustomisasi rute harian', 'Pilihan armada 5 hingga 15 kursi', 'Kendaraan bersih dengan AC dingin']
                              : ['Fuel & driver allowance fully included', 'Customizable daily routing & stops', 'Clean fleet option for 5 to 15 passengers', 'Sanitized vehicles with cold air conditioning'])
                          ).map((feat, idx) => (
                            <div key={idx} className="flex items-center gap-2.5 text-neutral-200">
                              <Check className="h-4 w-4 text-[#FFEC8C] shrink-0" />
                              <span className="text-xs sm:text-sm font-medium leading-tight">{feat}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="pt-6 border-t border-emerald-950/80 flex flex-col sm:flex-row items-center gap-4">
                        <button
                          onClick={() => {
                            if (currentEffectiveService === 'tours') {
                              setPage('tours');
                            } else if (currentEffectiveService === 'share-tour') {
                              setPage('share-tour');
                            } else if (currentEffectiveService === 'gathering') {
                              setPage('event-gathering');
                            } else {
                              setPage(currentEffectiveService as any);
                            }
                          }}
                          className="w-full sm:w-auto bg-[#315B4F] hover:bg-[#FFEC8C] text-[#FFEC8C] hover:text-neutral-950 font-bold px-7 py-3.5 rounded-xl text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all shadow-md shadow-[#315B4F]/20 cursor-pointer border border-[#FFEC8C]/30"
                        >
                          <span>
                            {currentEffectiveService === 'tours' && t('home.heroCtaTour')}
                            {currentEffectiveService === 'share-tour' && t('home.heroCtaShare')}
                            {currentEffectiveService === 'gathering' && (language === 'zh' ? '索取团建方案与报价 (Quotation)' : language === 'id' ? 'Minta Penawaran / Quotation' : 'Request Quotation Proposal')}
                            {currentEffectiveService === 'airport' && (language === 'zh' ? '预订机场接送专车' : language === 'id' ? 'Pesan Transfer Bandara' : 'Book Airport Transfer')}
                            {currentEffectiveService === 'taxi' && (language === 'zh' ? '预订跨城出租车' : language === 'id' ? 'Pesan Taksi Antarkota' : 'Book Executive Taxi')}
                            {currentEffectiveService === 'car-rental' && (language === 'zh' ? '预订包车自驾' : language === 'id' ? 'Pesan Sewa Mobil' : 'Book Car Rental')}
                          </span>
                          <ArrowRight className="h-4 w-4" />
                        </button>
                        <span className="text-xs text-neutral-400 font-medium">
                          ★ {language === 'zh' ? '官方保证：透明一口价，无隐形消费' : language === 'id' ? 'Jaminan Layanan Terbaik & Harga Transparan' : 'Guaranteed Best Service & Fixed Pricing'}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                </AnimatePresence>
              );
            })()}
          </div>

        </div>
      </section>

      {/* 4. FEATURED TOUR PACKAGES SECTION */}
      <section className="py-20 bg-white relative overflow-hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          
          {/* Section Header */}
          <div className="text-center space-y-4 mb-16 max-w-2xl mx-auto">
            <span className="inline-flex items-center gap-1.5 bg-[#0F766E]/5 text-[#0F766E] font-black uppercase tracking-widest font-mono text-[10px] sm:text-xs px-4 py-2 rounded-full border border-[#0F766E]/10">
              <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" />
              <span>SmartJourney Curated</span>
            </span>
            <h2 className="text-3xl sm:text-5xl font-black text-[#111827] tracking-tight">
              {t('home.toursSectionTitle')}
            </h2>
            <p className="text-sm sm:text-base text-[#6B7280] leading-relaxed font-medium">
              {t('home.toursSectionSubtitle')}
            </p>
            <div className="h-1 w-16 bg-[#0F766E] mx-auto rounded-full mt-4" />
          </div>

          {/* Curated Private Tour Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {tours.map((rawTour) => {
               const tour = getTour(rawTour);
               const sanitizedTour = rawTour.pricingConfig?.isPricingDraft
                 ? { ...rawTour, pricingConfig: undefined }
                 : rawTour;
               const wniRef = calculateMixedPrivateTourPricing(sanitizedTour, 1, 0, 1.0);
               const wnaRef = calculateMixedPrivateTourPricing(sanitizedTour, 0, 1, 1.0);
               const hasPublishedWni = wniRef.wniAvailable && wniRef.wniUnitPriceIDR > 0;
               const hasPublishedWna = wnaRef.wnaAvailable && wnaRef.wnaUnitPriceIDR > 0;
               const hasValidPrice = hasPublishedWni || hasPublishedWna;
               const startingIDR = hasPublishedWni ? wniRef.wniUnitPriceIDR : (hasPublishedWna ? wnaRef.wnaUnitPriceIDR : 0);
               const startingUSD = hasValidPrice ? idrToUSD(startingIDR) : 0;
               const durationText = tour.duration ? tour.duration.split('(')[0].trim() : '';
               const coverImage =
                 tour.image ||
                 rawTour.image ||
                 (Array.isArray(rawTour.gallery) ? rawTour.gallery.find((u: string) => typeof u === 'string' && u.trim()) : '') ||
                 (Array.isArray(rawTour.images) ? rawTour.images.find((u: string) => typeof u === 'string' && u.trim()) : '') ||
                 '';

               return (
                 <article
                   key={tour.id}
                   id={`tour-card-home-${tour.id}`}
                   className="bg-white rounded-2xl border border-[#DCE4E0] overflow-hidden shadow-xs hover:shadow-md transition-all flex flex-col group"
                 >
                   <button
                     type="button"
                     onClick={() => handleOpenTour(tour.id)}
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

                   <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                     <div className="space-y-1.5">
                       <p className="text-xs font-medium text-[#5B6B65] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                         <span className="text-[#315B4F] font-semibold">
                           {tour.category || (language === 'zh' ? '私家包车游' : 'Private Tour')}
                         </span>
                         {durationText && (
                           <>
                             <span aria-hidden="true">·</span>
                             <span>{durationText}</span>
                           </>
                         )}
                       </p>

                       <h3
                         onClick={() => handleOpenTour(tour.id)}
                         className="font-bold text-base sm:text-lg text-[#14201C] leading-snug hover:text-[#315B4F] transition-colors cursor-pointer line-clamp-2"
                       >
                         {tour.name}
                       </h3>
                     </div>

                     <div className="pt-3 border-t border-[#EDF1EF] space-y-3">
                       <div>
                         <span className="block text-xs text-[#5B6B65]">
                           {hasValidPrice ? t('common.startingFrom') : 'Pricing'}
                         </span>
                         {hasValidPrice ? (
                           <div className="flex items-baseline gap-1.5 flex-wrap mt-0.5">
                             <span className="text-lg sm:text-xl font-bold text-[#14201C] tabular-nums leading-tight">
                               {formatExactPrice(startingUSD, startingIDR)}
                             </span>
                             <span className="text-xs text-[#5B6B65]">/ {t('common.perPerson')}</span>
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
                           onClick={() => handleOpenTour(tour.id)}
                           className="min-h-[44px] px-3 py-2.5 rounded-xl border border-[#CBD6D0] text-[#1E332C] hover:bg-[#EFF4F1] text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                         >
                           {t('common.viewDetails')}
                         </button>
                         <button
                           type="button"
                           onClick={() => handleOpenTour(tour.id)}
                           className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#26483E] text-white text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer"
                         >
                           {t('common.bookNow')}
                         </button>
                       </div>
                     </div>
                   </div>
                 </article>
               );
            })}
          </div>

        </div>
      </section>

      {/* 4. DESTINATIONS DISCOVERY SECTION */}
      <section className="py-16 sm:py-20 bg-neutral-50 border-t border-b border-neutral-200/80 relative overflow-hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="text-center space-y-3 mb-12 max-w-2xl mx-auto">
            <span className="inline-flex items-center gap-1.5 bg-amber-500/10 text-amber-600 font-extrabold uppercase tracking-widest font-mono text-[10px] sm:text-xs px-3.5 py-1.5 rounded-full border border-amber-500/20">
              <Globe className="h-3.5 w-3.5" />
              <span>{language === 'zh' ? '东爪哇与巴厘岛经典胜地' : language === 'id' ? 'Destinasi Unggulan Regional' : 'Regional Highlights'}</span>
            </span>
            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black text-neutral-900 tracking-tight">
              {language === 'zh' ? '东爪哇与巴厘岛必游目的地' : language === 'id' ? 'Destinasi Terpopuler Jawa Timur & Bali' : 'Top Destinations in East Java & Bali'}
            </h2>
            <p className="text-sm sm:text-base text-neutral-500 font-medium">
              {language === 'zh' ? '乘坐配备持证双语司机的专属车队，畅游壮美火山口、热带大峡谷千重飞瀑与浪漫海岛。' : language === 'id' ? 'Jelajahi puncak vulkanik, kaldera kuno, ngarai tropis, dan pulau eksotis bersama driver lokal berlisensi.' : 'Explore volcanic peaks, ancient calderas, tropical canyons, and coastal islands with certified local drivers.'}
            </p>
            <div className="h-1.5 w-20 bg-gradient-to-r from-amber-500 to-amber-600 mx-auto rounded-full mt-3" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {destinationsList.map((dest) => (
              <div
                key={dest.id}
                onClick={() => handleOpenTour(dest.id)}
                className="bg-white border border-neutral-200/80 rounded-2xl overflow-hidden shadow-sm hover:shadow-xl hover:-translate-y-1.5 transition-all duration-300 group cursor-pointer flex flex-col justify-between"
              >
                <div className="relative h-52 overflow-hidden bg-neutral-900">
                  <img
                    src={dest.image}
                    alt={dest.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                    referrerPolicy="no-referrer"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                  
                  <span className="absolute top-3 left-3 bg-neutral-950/80 text-amber-400 border border-amber-500/30 text-[10px] font-bold px-3 py-1 rounded-full uppercase tracking-wider backdrop-blur-md">
                    {dest.highlightTag}
                  </span>

                  <div className="absolute bottom-3 left-3 right-3 text-white">
                    <span className="text-[10px] font-mono text-amber-300 uppercase tracking-widest block">{dest.region}</span>
                    <h3 className="text-lg font-extrabold leading-tight drop-shadow-md">{dest.name}</h3>
                  </div>
                </div>

                <div className="p-5 flex-grow flex flex-col justify-between space-y-4">
                  <p className="text-xs text-neutral-600 leading-relaxed font-normal">
                    {dest.description}
                  </p>
                  <div className="pt-3 border-t border-neutral-100 flex items-center justify-between text-xs font-bold text-neutral-800">
                    <span className="text-neutral-500 font-medium">{dest.tourCount}</span>
                    <span className="text-amber-600 flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                      <span>{t('common.viewDetails')}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. COLLABORATING PLATFORMS SECTION */}
      <section className="py-8 md:py-12 lg:py-14 bg-neutral-50 border-t border-b border-neutral-200/80 relative overflow-hidden">
        {/* Glow accent */}
        <div className="absolute top-0 right-1/4 w-80 h-80 bg-amber-500/5 rounded-full blur-3xl" />
        
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          
          <div className="text-center space-y-3 mb-8 sm:mb-10">
            <span className="inline-flex items-center gap-1.5 bg-amber-500/10 text-amber-600 font-extrabold uppercase tracking-widest font-mono text-[10px] sm:text-xs px-3.5 py-1.5 rounded-full border border-amber-500/20">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{language === 'zh' ? '全球数字生态与合作伙伴' : language === 'id' ? 'Sinergi & Ekosistem Digital' : 'Synergy & Digital Ecosystem'}</span>
            </span>
            <h2 className="text-2xl sm:text-4.5xl font-black text-neutral-900 tracking-tight leading-none mt-2">
              {language === 'zh' ? '官方战略合作旅游平台' : language === 'id' ? 'Platform Mitra Kami' : 'Our Partner Platforms'}
            </h2>
            <p className="text-xs sm:text-sm text-neutral-500 max-w-xl mx-auto font-medium">
              {language === 'zh' ? 'SmartJourney 与国际主流旅游预订系统及顶级度假酒店集团紧密合作。' : language === 'id' ? 'SmartJourney beroperasi selaras dengan jaringan perjalanan internasional dan sistem pemesanan terkemuka.' : 'SmartJourney operates in synergy with leading international travel networks, booking systems, and premier luxury hotel groups.'}
            </p>
            <div className="h-1.5 w-20 bg-gradient-to-r from-amber-500 to-amber-600 mx-auto rounded-full mt-3" />
          </div>

          {partners.length === 0 ? (
            <div className="text-center py-12 bg-white border border-neutral-200 rounded-3xl space-y-4">
              <Handshake className="h-12 w-12 text-neutral-400 mx-auto" />
              <h3 className="text-lg font-bold text-neutral-500">{language === 'zh' ? '暂无合作平台信息' : language === 'id' ? 'Belum ada platform mitra' : 'No partner platforms registered'}</h3>
              <p className="text-sm text-neutral-400 max-w-md mx-auto">
                {language === 'zh' ? '请登录管理后台配置已认证的合作平台。' : language === 'id' ? 'Silakan login ke Admin Dashboard untuk menambahkan platform mitra.' : 'Please login to the Admin Dashboard to add and configure verified partner platforms.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 sm:gap-6">
              {partners.slice(0, 12).map((partner) => {
                return (
                  <a
                    key={partner.id}
                    id={`partner-card-${partner.id}`}
                    href={partner.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bg-white border border-neutral-200/90 hover:border-amber-500/60 rounded-2xl h-24 flex items-center justify-center p-3 sm:p-4 relative group transition-all duration-300 shadow-xs hover:shadow-md hover:-translate-y-1 cursor-pointer overflow-hidden"
                  >
                    <div className="w-full h-full flex items-center justify-center p-1 sm:p-2">
                      <img
                        src={partner.logoUrl}
                        alt={partner.name}
                        className="max-h-12 max-w-[88%] object-contain group-hover:scale-105 transition-all duration-300"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          (e.target as any).src = 'https://images.unsplash.com/photo-1557200134-90327ee9fafa?auto=format&fit=crop&w=150&q=80';
                        }}
                      />
                    </div>
                    <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity duration-300 bg-neutral-900/90 backdrop-blur-xs px-2.5 py-0.5 rounded-full text-[9px] text-amber-400 font-bold tracking-wider uppercase whitespace-nowrap pointer-events-none shadow-md">
                      {partner.name}
                    </div>
                  </a>
                );
              })}
            </div>
          )}

          <div className="mt-12 text-center">
            <button
              onClick={() => setPage('partnerships')}
              className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-400 text-neutral-950 px-8 py-3.5 rounded-full text-xs font-bold uppercase tracking-widest shadow-md shadow-amber-500/10 cursor-pointer"
            >
              <span>{t('nav.partnerships')}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

        </div>
      </section>

      {/* 6. CUSTOMER REVIEWS SLIDER */}
      <section className="py-8 md:py-12 lg:py-14 bg-neutral-50 relative overflow-hidden" id="customer-reviews-section">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-amber-500/10 rounded-full blur-3xl" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 text-center">
          
          <div className="space-y-3 mb-6 sm:mb-8">
            <span className="inline-flex items-center gap-1.5 bg-amber-500/10 text-amber-700 font-extrabold uppercase tracking-widest font-mono text-[10px] sm:text-xs px-3.5 py-1.5 rounded-full border border-amber-500/20">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              <span>
                {language === 'zh' ? '真实客户评价与反馈' : language === 'id' ? 'Ulasan & Testimoni Pelanggan' : 'Customer Reviews & Feedback'}
              </span>
            </span>
            <h2 className="text-2xl sm:text-4.5xl font-black text-neutral-900 tracking-tight leading-none mt-2">
              {t('home.reviewsTitle')}
            </h2>
            <p className="text-xs sm:text-sm text-neutral-500 max-w-xl mx-auto font-medium">
              {t('home.reviewsSubtitle')}
            </p>
            <div className="h-1.5 w-20 bg-gradient-to-r from-amber-500 to-amber-600 mx-auto rounded-full mt-3" />
          </div>

          {/* Google Maps Profile & Rating Banner */}
          <div className="bg-white border border-neutral-200/60 rounded-3xl p-6 sm:p-8 max-w-4xl mx-auto mb-8 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6 text-left">
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 text-center sm:text-left w-full md:w-auto">
              <a
                href="https://www.google.com/maps/place/Smart+Journey/@-8.0045371,112.7482296,15z/data=!4m8!3m7!1s0x2dd625bdc0ad5b79:0x3446d2c5e7fdfe18!8m2!3d-8.0045585!4d112.7585294!9m1!1b1!16s%2Fg%2F11xfx6lnnw?entry=ttu&g_ep=EgoyMDI2MDYyOS4wIKXMDSoASAFQAw%3D%3D"
                target="_blank"
                rel="noopener noreferrer"
                className="w-14 h-14 bg-white rounded-2xl flex items-center justify-center shadow-sm border border-neutral-150 shrink-0 hover:border-blue-500/40 transition-colors group"
                title="Google Maps Profile"
              >
                <svg className="h-8 w-8" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22c-.81-.63-1.37-1.5-1.37-2.63z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                </svg>
              </a>

              <div>
                {localReviews.length > 0 ? (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <span className="font-extrabold text-3xl text-neutral-900 tracking-tight">
                      {avgWebsiteRating}
                    </span>
                    <div className="flex items-center justify-center sm:justify-start">
                      {[...Array(Math.round(Number(avgWebsiteRating) || 5))].map((_, i) => (
                        <Star key={i} className="h-5 w-5 fill-amber-400 text-amber-400 stroke-amber-400" />
                      ))}
                      {[...Array(5 - Math.round(Number(avgWebsiteRating) || 5))].map((_, i) => (
                        <Star key={i} className="h-5 w-5 text-neutral-200" />
                      ))}
                      <span className="text-xs text-neutral-600 ml-2 font-mono">
                        ({localReviews.length} {language === 'zh' ? '条真实评价' : language === 'id' ? 'ulasan terverifikasi' : 'verified reviews'})
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm text-neutral-500 font-medium italic">
                      {language === 'zh' ? '暂无已审核评价' : language === 'id' ? 'Belum ada ulasan terverifikasi yang dipublikasikan' : 'No verified reviews published yet'}
                    </span>
                  </div>
                )}

                <p className="text-xs sm:text-sm text-neutral-500 mt-1 font-medium flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
                  <span className="font-semibold text-neutral-800">Smart Journey Indonesia</span>
                  <span className="text-neutral-300">·</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 border border-neutral-200">
                    <span>Google Business Profile</span>
                  </span>
                  <span className="text-neutral-300">·</span>
                  <a
                    href="https://www.google.com/maps/place/Smart+Journey/@-8.0045371,112.7482296,15z/data=!4m8!3m7!1s0x2dd625bdc0ad5b79:0x3446d2c5e7fdfe18!8m2!3d-8.0045585!4d112.7585294!9m1!1b1!16s%2Fg%2F11xfx6lnnw?entry=ttu&g_ep=EgoyMDI2MDYyOS4wIKXMDSoASAFQAw%3D%3D"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:text-blue-700 font-bold hover:underline inline-flex items-center gap-0.5"
                  >
                    {language === 'zh' ? '查看 Google Maps 主页 ↗' : language === 'id' ? 'Lihat Profil Google Maps ↗' : 'View on Google Maps ↗'}
                  </a>
                </p>
              </div>
            </div>
            
            <div className="w-full md:w-auto flex flex-col sm:flex-row items-center gap-2.5">
              <a
                href="https://www.google.com/maps/place/Smart+Journey/@-8.0045371,112.7482296,15z/data=!4m8!3m7!1s0x2dd625bdc0ad5b79:0x3446d2c5e7fdfe18!8m2!3d-8.0045585!4d112.7585294!9m1!1b1!16s%2Fg%2F11xfx6lnnw?entry=ttu&g_ep=EgoyMDI2MDYyOS4wIKXMDSoASAFQAw%3D%3D"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto bg-amber-500 hover:bg-amber-400 text-neutral-950 font-extrabold text-xs uppercase tracking-widest px-6 py-3.5 rounded-xl shadow-md shadow-amber-500/10 transition-all duration-300 active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
              >
                <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                  <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/>
                </svg>
                <span>{language === 'zh' ? '在 Google Maps 撰写评价 ↗' : language === 'id' ? 'Buka Profil & Tulis Ulasan ↗' : 'Review on Google Maps ↗'}</span>
              </a>
            </div>
          </div>

          {/* CUSTOMER REVIEWS SLIDER */}
          <div 
            className="relative mt-4"
            onMouseEnter={() => setIsHoveringReviews(true)}
            onMouseLeave={() => setIsHoveringReviews(false)}
          >
            <div className="hidden sm:block absolute top-1/2 -translate-y-1/2 sm:-left-12 z-20">
              <button
                onClick={() => scrollReviews('left')}
                className="bg-white hover:bg-neutral-50 hover:border-neutral-300 text-neutral-700 p-3 rounded-full border border-neutral-200 transition-all shadow-md cursor-pointer active:scale-95"
                aria-label="Previous Reviews"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            </div>
            
            <div className="hidden sm:block absolute top-1/2 -translate-y-1/2 sm:-right-12 z-20">
              <button
                onClick={() => scrollReviews('right')}
                className="bg-white hover:bg-neutral-50 hover:border-neutral-300 text-neutral-700 p-3 rounded-full border border-neutral-200 transition-all shadow-md cursor-pointer active:scale-95"
                aria-label="Next Reviews"
              >
                <ArrowRight className="h-5 w-5" />
              </button>
            </div>

            {/* Slider container */}
            <div
              ref={reviewsContainerRef}
              onScroll={handleReviewsScroll}
              className="flex overflow-x-auto snap-x snap-mandatory scrollbar-none gap-6 pb-6 px-1 w-full relative"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              {localReviews.length === 0 ? (
                <div className="w-full text-center py-12 text-neutral-600 font-medium bg-white rounded-2xl border border-neutral-200">
                  {language === 'zh' ? '暂无评价' : language === 'id' ? 'Belum ada ulasan yang dipublikasikan saat ini.' : 'No published reviews available yet.'}
                </div>
              ) : (
                localReviews.map((review, idx) => {
                  const bgColors = [
                    'bg-emerald-600', 'bg-blue-600', 'bg-purple-600', 'bg-rose-600',
                    'bg-amber-600', 'bg-indigo-600', 'bg-teal-600', 'bg-cyan-600',
                  ];
                  const colorClass = bgColors[idx % bgColors.length];
                  
                  return (
                    <div 
                      key={review.id} 
                      className="w-full sm:w-[calc(50%-12px)] lg:w-[calc(25%-18px)] shrink-0 snap-start bg-white border border-neutral-200/60 hover:border-emerald-500/30 rounded-2xl p-5 flex flex-col justify-between shadow-sm hover:shadow-md transition-all duration-300 text-left relative min-h-[220px]"
                    >
                      <div>
                        {/* Header Row */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-3 min-w-0">
                            <div className={`h-10 w-10 rounded-full flex items-center justify-center font-bold text-white text-base shrink-0 shadow-inner ${colorClass}`}>
                              {review.name.charAt(0)}
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-extrabold text-sm text-neutral-900 truncate">
                                {review.name}
                              </h4>
                              <p className="text-[10px] text-neutral-500 font-semibold tracking-wide uppercase mt-0.5">
                                {review.country}
                              </p>
                            </div>
                          </div>

                          <span className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full border shrink-0 ${
                            review.serviceType === 'tour' ? 'bg-indigo-50 text-indigo-600 border-indigo-100' :
                            review.serviceType === 'airport' ? 'bg-sky-50 text-sky-600 border-sky-100' :
                            review.serviceType === 'taxi' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' :
                            'bg-rose-50 text-rose-600 border-rose-100'
                          }`}>
                            {review.serviceType === 'tour' ? (language === 'zh' ? '生态旅游' : language === 'id' ? 'Wisata' : 'Tour') :
                             review.serviceType === 'airport' ? (language === 'zh' ? '机场接送' : 'Airport') :
                             review.serviceType === 'taxi' ? (language === 'zh' ? '专车出租' : language === 'id' ? 'Taksi' : 'Taxi') :
                             (language === 'zh' ? '汽车租赁' : language === 'id' ? 'Sewa Mobil' : 'Car Rental')}
                          </span>
                        </div>

                        {/* Rating stars & Date */}
                        <div className="flex items-center space-x-0.5 my-3">
                          {[...Array(review.rating)].map((_, i) => (
                            <Star key={i} className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                          ))}
                          {[...Array(5 - review.rating)].map((_, i) => (
                            <Star key={i} className="h-3.5 w-3.5 text-neutral-200" />
                          ))}
                          <span className="text-[10px] text-neutral-600 ml-2 font-mono">{review.date}</span>
                        </div>

                        {/* Comment text */}
                        <p className="text-xs sm:text-sm text-neutral-600 leading-relaxed italic line-clamp-5">
                          "{review.text}"
                        </p>
                      </div>
                      
                      {/* Review footer: Verified Booking */}
                      <div className="mt-4 pt-2 border-t border-neutral-100 flex items-center justify-between text-[9px] text-neutral-600 font-mono">
                        <span className="flex items-center gap-1 text-emerald-700 font-bold">
                          <CheckCircle className="h-3 w-3 text-emerald-600" />
                          <span>Verified Booking</span>
                        </span>
                        <span className="text-neutral-500 font-medium">
                          {review.date}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Navigation dots */}
            <div className="flex justify-center items-center gap-2 mt-8">
              {[0, 0.25, 0.5, 0.75, 1].map((percent, index) => (
                <button
                  key={index}
                  onClick={() => scrollToPercent(percent)}
                  className="p-1 focus:outline-none cursor-pointer"
                  aria-label={`Go to slide position ${index + 1}`}
                >
                  <div className={`h-2.5 rounded-full transition-all duration-300 ${
                    Math.abs(scrollProgress - percent) < 0.125 ? 'w-8 bg-amber-500' : 'w-2.5 bg-neutral-300'
                  }`} />
                </button>
              ))}
            </div>
          </div>

        </div>
      </section>

      {/* 8. SECTION BERLANGGANAN / NEWSLETTER SUBSCRIPTION */}
      <section className="py-16 sm:py-20 bg-[#315B4F] border-t border-[#467b6b] text-white relative overflow-hidden">
        <div className="absolute -top-24 -left-24 w-96 h-96 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="bg-gradient-to-br from-[#203c34]/90 to-[#182e28]/90 border border-[#467b6b] rounded-3xl p-8 sm:p-12 lg:p-16 shadow-2xl relative overflow-hidden">
            <div className="absolute right-0 top-0 bottom-0 w-1/3 opacity-5 pointer-events-none hidden lg:block bg-[radial-gradient(#f59e0b_1px,transparent_1px)] [background-size:16px_16px]" />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
              {/* Left Column */}
              <div className="lg:col-span-7 space-y-4 text-center lg:text-left">
                <span className="inline-flex items-center gap-2 bg-amber-500/15 text-amber-400 border border-amber-500/30 font-bold uppercase tracking-widest text-[11px] sm:text-xs px-4 py-1.5 rounded-full font-mono">
                  <Mail className="h-3.5 w-3.5" />
                  <span>{language === 'zh' ? '获取独家旅行优惠与指南' : language === 'id' ? 'Dapatkan Penawaran Eksklusif' : 'Get Exclusive Travel Offers'}</span>
                </span>

                <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight leading-tight">
                  {language === 'zh' ? '订阅获取东爪哇旅游专属优惠与折扣！' : language === 'id' ? 'Berlangganan & Dapatkan Diskon Wisata Spesial!' : 'Subscribe & Receive Special Travel Discounts!'}
                </h2>

                <p className="text-emerald-100 text-xs sm:text-sm leading-relaxed max-w-xl mx-auto lg:mx-0">
                  {language === 'zh' ? '立即订阅我们的邮件推送，第一时间获取布罗莫、宜珍火山特惠路线、包车优惠券与东爪哇深度游攻略。' : language === 'id' ? 'Daftarkan email Anda sekarang untuk menerima info promo paket wisata Bromo & Ijen, diskon khusus sewa mobil, serta voucher potongan harga eksklusif.' : 'Sign up your email now to receive seasonal promo offers for Mount Bromo & Ijen tours, car rental discounts, and exclusive travel guides.'}
                </p>

                {/* Benefits List */}
                <div className="pt-2 flex flex-wrap items-center justify-center lg:justify-start gap-3 text-xs font-semibold text-emerald-100">
                  <div className="flex items-center gap-2 bg-[#203c34]/80 border border-[#315B4F] px-3.5 py-2 rounded-xl">
                    <CheckCircle2 className="h-4 w-4 text-amber-400 shrink-0" />
                    <span>{language === 'zh' ? '最高 20% 专属折扣' : language === 'id' ? 'Diskon Eksklusif s/d 20%' : 'Up to 20% Exclusive Discounts'}</span>
                  </div>
                  <div className="flex items-center gap-2 bg-[#203c34]/80 border border-[#315B4F] px-3.5 py-2 rounded-xl">
                    <CheckCircle2 className="h-4 w-4 text-amber-400 shrink-0" />
                    <span>{language === 'zh' ? '免费获取东爪哇路书指南' : language === 'id' ? 'Panduan Wisata Gratis' : 'Free Travel Guides'}</span>
                  </div>
                  <div className="flex items-center gap-2 bg-[#203c34]/80 border border-[#315B4F] px-3.5 py-2 rounded-xl">
                    <CheckCircle2 className="h-4 w-4 text-amber-400 shrink-0" />
                    <span>{language === 'zh' ? '无垃圾邮件，随时可退订' : language === 'id' ? 'Tanpa Spam & Bebas Batal' : 'No Spam & Cancel Anytime'}</span>
                  </div>
                </div>
              </div>

              {/* Right Column: Form */}
              <div className="lg:col-span-5">
                <div className="bg-[#182e28]/90 border border-[#315B4F] rounded-2xl p-6 sm:p-8 shadow-xl">
                  {isSubscribed ? (
                    <div className="text-center py-6 space-y-3">
                      <div className="w-14 h-14 bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-full flex items-center justify-center mx-auto shadow-lg">
                        <CheckCircle2 className="h-8 w-8" />
                      </div>
                      <h3 className="text-lg font-bold text-white">
                        {language === 'zh' ? '感谢您的订阅！' : language === 'id' ? 'Terima Kasih Telah Berlangganan!' : 'Thank You for Subscribing!'}
                      </h3>
                      <p className="text-xs text-neutral-300 leading-relaxed">
                        {language === 'zh' ? `您的邮箱 ${newsletterEmail} 已成功登记，请查收东爪哇专属攻略与折扣！` : language === 'id' ? `Email Anda ${newsletterEmail} telah terdaftar. Cek inbox Anda untuk panduan & diskon spesial!` : `Your email ${newsletterEmail} has been registered. Check your inbox for exclusive travel guides & offers!`}
                      </p>
                      <button
                        onClick={() => {
                          setIsSubscribed(false);
                          setNewsletterEmail('');
                        }}
                        className="mt-2 text-xs font-bold text-neutral-400 hover:text-white underline cursor-pointer"
                      >
                        {language === 'zh' ? '登记另一个邮箱' : language === 'id' ? 'Daftarkan email lain' : 'Register another email'}
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleNewsletterSubmit} className="space-y-4">
                      <div>
                        <label className="block text-xs font-semibold text-neutral-300 mb-2 text-left">
                          {t('common.email')}
                        </label>
                        <div className="relative">
                          <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-neutral-400 pointer-events-none" />
                          <input
                            type="email"
                            required
                            value={newsletterEmail}
                            onChange={(e) => {
                              setNewsletterEmail(e.target.value);
                              setNewsletterError(null);
                            }}
                            placeholder="your.email@example.com"
                            className="w-full bg-neutral-800 border border-neutral-700 text-white placeholder-neutral-500 text-xs sm:text-sm rounded-xl pl-10 pr-4 py-3.5 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 transition-all font-sans"
                          />
                        </div>
                        {newsletterError && (
                          <p className="text-xs text-rose-400 mt-1.5 font-medium text-left">{newsletterError}</p>
                        )}
                      </div>

                      <button
                        type="submit"
                        className="w-full bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-xs sm:text-sm py-3.5 px-6 rounded-xl shadow-lg shadow-amber-500/20 hover:scale-[1.01] active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer border border-amber-400"
                      >
                        <Send className="h-4 w-4" />
                        <span>{language === 'zh' ? '立即订阅' : language === 'id' ? 'Berlangganan Sekarang' : 'Subscribe Now'}</span>
                      </button>

                      <p className="text-[10px] text-neutral-400 text-center leading-normal">
                        {language === 'zh' ? '我们严格保护您的隐私，随时可通过邮件一键退订。' : language === 'id' ? 'Kami menghormati privasi Anda. Berhenti berlangganan kapan saja dengan 1 klik.' : 'We respect your privacy. Unsubscribe anytime with a single click.'}
                      </p>
                    </form>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 9. ALREADY BOOKED AN EXPEDITION / BOOKING STATUS SECTION (ABOVE FOOTER) */}
      <section className="py-8 sm:py-12 bg-[#F8FAF9] border-t border-neutral-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="bg-emerald-50/30 rounded-3xl border border-emerald-100/70 p-8 sm:p-10 flex flex-col md:flex-row items-center justify-between gap-6 shadow-sm">
            <div className="space-y-1.5 text-center md:text-left">
              <h3 className="font-display font-bold text-[#315B4F] text-xl sm:text-2xl">
                {t("Already booked an expedition?")}
              </h3>
              <p className="text-xs sm:text-sm text-gray-600 font-sans leading-normal max-w-2xl">
                {t("Check your real-time verification logs or trace your trip itinerary voucher status instantly.")}
              </p>
            </div>
            <button
              id="home-status-btn"
              onClick={() => {
                setPage('bookings');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="bg-[#315B4F] hover:bg-[#203c34] text-white px-6 py-3.5 rounded-2xl text-xs font-display font-bold uppercase tracking-widest transition-all cursor-pointer select-none text-center shadow-sm shrink-0"
            >
              {t("Check Booking Details")}
            </button>
          </div>
        </div>
      </section>

      {/* SECURE CHECKOUT PORTAL */}
      {selectedTourForBooking && (
        <CheckoutModal
          isOpen={!!selectedTourForBooking}
          onClose={() => setSelectedTourForBooking(null)}
          serviceType="tour"
          serviceName={selectedTourForBooking.tour.name}
          basePriceUSD={selectedTourForBooking.tour.startingPrice}
          basePriceIDR={selectedTourForBooking.tour.startingPriceIDR}
          initialDetails={selectedTourForBooking.details}
        />
      )}

    </div>
  );
}
