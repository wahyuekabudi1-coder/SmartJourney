import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Plus,
  Trash2,
  Upload,
  Image as ImageIcon,
  Calculator,
  Layers,
  Eye,
  FileText,
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Sparkles,
  CheckCircle2,
  Users,
  MapPin,
  Clock,
  SlidersHorizontal,
  Car,
  Calendar,
  Info,
  Globe
} from 'lucide-react';
import type { Tour, LocalizedTourContent } from '../../types';
import type { Trip as ShareTourTrip } from '../../sharetour/types';
import {
  MAX_TOUR_GALLERY_IMAGES,
  hasTemporaryBlobUrls,
  normalizeGalleryWithCover
} from '../../utils/imageOptimizer';
import { OptimizedGalleryManager, type GalleryUploadState } from '../../components/OptimizedGalleryManager';
import {
  type ServicePricingConfig,
  type CostComponent,
  type CostUnitType,
  type PricingMethod,
  type TieredPriceRule,
  type VehicleCapacityRule,
  type HighSeasonSurchargeRule,
  COST_UNIT_LABELS,
  COST_COMPONENT_TEMPLATES,
  SIMULATION_PAX_POINTS,
  createDefaultPricingConfig,
  detectVehicleCapacityConflicts,
  validatePricingConfig,
  validateTourForPublishing,
  calculateServicePricing,
  generatePricingSimulation
} from '../../utils/servicePricingEngine';
import { formatTourDuration, parseTourDays, parseTourNights } from '../../utils/tourFilterUtils';

export type WizardServiceKind = 'private-tour' | 'open-trip';

interface ItineraryEntry {
  day: number;
  time: string;
  title: string;
  description: string;
}

interface FaqEntry {
  question: string;
  answer: string;
}

interface ServiceWizardProps {
  serviceKind: WizardServiceKind;
  initialTour?: Tour | null;
  initialTrip?: ShareTourTrip | null;
  initialOpenStep?: 1 | 2 | 3 | 4;
  initialConvertLegacy?: boolean;
  isDark?: boolean;
  onCancel: () => void;
  onSaveTour?: (tour: Tour, isEdit: boolean) => Promise<void>;
  onSaveTrip?: (trip: Partial<ShareTourTrip>, isEdit: boolean) => Promise<void>;
  onPreviewTour?: (tour: Tour) => void;
  triggerToast: (msg: string) => void;
}

const formatIDR = (val: number) =>
  `Rp ${Math.round(Number(val) || 0).toLocaleString('id-ID')}`;

const TOUR_CATEGORIES = [
  'Java',
  'East Java',
  'Bali',
  'Yogyakarta',
  'Multi-Destination',
  'Nature & Volcano',
  'Culture & Heritage',
  'Custom'
];

const WIZARD_STEPS = [
  { id: 1, title: 'Informasi Servis', subtitle: 'Nama, foto & konten frontend', icon: FileText },
  { id: 2, title: 'Pengaturan Biaya', subtitle: 'Komponen biaya operasional', icon: Layers },
  { id: 3, title: 'Pengaturan Harga', subtitle: 'Metode & target keuntungan', icon: Calculator },
  { id: 4, title: 'Preview & Publikasi', subtitle: 'Simulasi 1–100 pax & terbitkan', icon: Eye }
] as const;

function buildInitialPricing(
  initialTour?: Tour | null,
  initialTrip?: ShareTourTrip | null
): ServicePricingConfig {
  const existing = initialTour?.pricingConfig || initialTrip?.pricingConfig;
  if (existing && existing.method) {
    return {
      ...createDefaultPricingConfig(750000, 950000),
      ...existing,
      costComponents: Array.isArray(existing.costComponents) ? existing.costComponents : [],
      vehicleCapacityRules: Array.isArray(existing.vehicleCapacityRules) ? existing.vehicleCapacityRules : [],
      highSeasonRules: Array.isArray(existing.highSeasonRules) ? existing.highSeasonRules : [],
      tiers: Array.isArray(existing.tiers) ? existing.tiers : []
    };
  }

  const legacyWni = Number(
    initialTour?.startingPriceIDR ||
      initialTour?.wniPrice ||
      initialTrip?.startingPriceIDR ||
      initialTrip?.wniPrice ||
      (Number(initialTrip?.price) >= 10000 ? initialTrip?.price : 0) ||
      0
  );
  const legacyWna = Number(
    initialTour?.wnaPriceIDR ||
      initialTrip?.wnaPriceIDR ||
      (legacyWni > 0 ? Math.round(legacyWni * 1.25) : 0)
  );

  // If editing an existing legacy product without pricingConfig, default to Manual with its existing IDR prices
  if (initialTour || initialTrip) {
    return {
      ...createDefaultPricingConfig(legacyWni > 0 ? legacyWni : 750000, legacyWna > 0 ? legacyWna : 950000),
      method: 'manual',
      manualPriceType: 'per_person',
      supportsWNA: true
    };
  }

  // New service defaults to Automatic (clean, flexible)
  return {
    ...createDefaultPricingConfig(750000, 950000),
    method: 'automatic'
  };
}

function parseInitialItinerary(source: any): ItineraryEntry[] {
  if (!Array.isArray(source) || source.length === 0) {
    return [{ day: 1, time: '00:00', title: 'Penjemputan Peserta', description: 'Penjemputan dari hotel, stasiun, atau bandara sesuai jadwal.' }];
  }
  const flattened: ItineraryEntry[] = [];
  for (const item of source) {
    if (Array.isArray(item?.activities) && item.activities.length > 0) {
      const dayNum = Number(item.day) || 1;
      for (const act of item.activities) {
        flattened.push({
          day: dayNum,
          time: String(act.time || ''),
          title: String(act.title || ''),
          description: String(act.description || act.desc || '')
        });
      }
      } else if (typeof item === 'string' && item.trim()) {
        if (item.startsWith('Day ') && item.includes('|')) {
          const parts = item.split('|').map((p) => p.trim());
          const dayMatch = (parts[0] || '').match(/\d+/);
          flattened.push({
            day: dayMatch ? parseInt(dayMatch[0], 10) : 1,
            time: parts[1] || '',
            title: parts[2] || '',
            description: parts[3] || ''
          });
        } else {
          flattened.push({
            day: 1,
            time: '',
            title: item.trim(),
            description: ''
          });
        }
      } else if (item && (item.title || item.description || item.desc)) {
        flattened.push({
          day: Number(item.day) || 1,
          time: String(item.time || ''),
          title: String(item.title || ''),
          description: String(item.description || item.desc || '')
        });
      }
    }
    return flattened.length > 0
    ? flattened
    : [{ day: 1, time: '00:00', title: 'Penjemputan Peserta', description: '' }];
}

export default function ServiceWizard({
  serviceKind,
  initialTour,
  initialTrip,
  initialOpenStep = 1,
  initialConvertLegacy = false,
  isDark = false,
  onCancel,
  onSaveTour,
  onSaveTrip,
  onPreviewTour,
  triggerToast
}: ServiceWizardProps) {
  const isEdit = Boolean(initialTour || initialTrip);
  const entity: any = initialTour || initialTrip || null;
  const isLegacyProduct = isEdit && !entity?.pricingConfig;

  const [step, setStep] = useState<1 | 2 | 3 | 4>(initialOpenStep);
  const [convertLegacyToDynamic, setConvertLegacyToDynamic] = useState<boolean>(
    isLegacyProduct ? initialConvertLegacy : true
  );
  const [legacyConversionConfirmed, setLegacyConversionConfirmed] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const legacySnapshotWni = Number(
    initialTour?.startingPriceIDR ||
      initialTour?.wniPrice ||
      initialTrip?.startingPriceIDR ||
      initialTrip?.wniPrice ||
      (Number(initialTrip?.price) >= 10000 ? initialTrip?.price : 0) ||
      0
  );
  const legacySnapshotWna = Number(
    initialTour?.wnaPriceIDR ||
      initialTrip?.wnaPriceIDR ||
      (legacySnapshotWni > 0 ? Math.round(legacySnapshotWni * 1.25) : 0)
  );

  // --- TAHAP 1: INFORMASI SERVIS ---
  const [name, setName] = useState<string>(initialTour?.name || initialTrip?.title || '');
  const [category, setCategory] = useState<string>(initialTour?.category || initialTrip?.category || 'Java');
  const [subcategory, setSubcategory] = useState<string>(entity?.subcategory || '');
  const [location, setLocation] = useState<string>(entity?.location || 'Probolinggo, Jawa Timur, Indonesia');
  const [durationDays, setDurationDays] = useState<number>(() =>
    entity?.durationDays || parseTourDays(entity?.duration || '1 Hari') || 1
  );
  const [durationNights, setDurationNights] = useState<number>(() =>
    entity?.durationNights !== undefined ? Number(entity.durationNights) : parseTourNights(entity?.duration || '1 Hari')
  );
  const initialCoverRaw = initialTour?.image || initialTrip?.coverImage || (initialTrip as any)?.image || '';
  const initialNormalizedGallery = normalizeGalleryWithCover(
    Array.isArray(entity?.gallery) ? entity.gallery : [],
    initialCoverRaw || ''
  );
  const [image, setImage] = useState<string>(initialNormalizedGallery[0] || '');
  const [gallery, setGallery] = useState<string[]>(initialNormalizedGallery);
  const galleryChecklist: string[] = Array.isArray(initialTour?.galleryChecklist)
    ? initialTour!.galleryChecklist!
    : [];
  const [galleryUploadState, setGalleryUploadState] = useState<GalleryUploadState>({
    isUploading: false,
    failedCount: 0,
    activeCount: 0
  });
  const [description, setDescription] = useState<string>(entity?.description || '');
  const [highlights, setHighlights] = useState<string[]>(() =>
    Array.isArray(entity?.highlights) && entity.highlights.length > 0
      ? entity.highlights
      : ['Transportasi AC Privat', 'Driver & Guide Lokal Profesional']
  );
  const [itinerary, setItinerary] = useState<ItineraryEntry[]>(() => parseInitialItinerary(entity?.itinerary));
  const [pickupLocation, setPickupLocation] = useState<string>(entity?.pickupLocation || entity?.meetingPoint || 'Hotel / Bandara / Stasiun (Surabaya / Malang)');
  const [departureInfo, setDepartureInfo] = useState<string>(entity?.departureInfo || 'Keberangkatan fleksibel setiap hari sesuai pilihan tanggal tamu.');
  const [includes, setIncludes] = useState<string[]>(() =>
    Array.isArray(entity?.includes || entity?.included) && (entity?.includes || entity?.included).length > 0
      ? (entity?.includes || entity?.included)
      : ['Transportasi privat AC + BBM', 'Driver berpengalaman', 'Tiket masuk objek wisata']
  );
  const [excludes, setExcludes] = useState<string[]>(() =>
    Array.isArray(entity?.excludes || entity?.excluded) && (entity?.excludes || entity?.excluded).length > 0
      ? (entity?.excludes || entity?.excluded)
      : ['Pengeluaran pribadi', 'Tips driver / guide (opsional)']
  );
  const [facilities, setFacilities] = useState<string[]>(() =>
    Array.isArray(entity?.facilities) ? entity.facilities : []
  );
  const [whatToBring, setWhatToBring] = useState<string[]>(() =>
    Array.isArray(entity?.whatToBring) ? entity.whatToBring : []
  );
  const [additionalInfo, setAdditionalInfo] = useState<string>(entity?.additionalInfo || '');
  const [bookingInfo, setBookingInfo] = useState<string>(entity?.bookingInfo || '');
  const [faqs, setFaqs] = useState<FaqEntry[]>(() =>
    Array.isArray(entity?.faq)
      ? entity.faq.map((f: any) => ({ question: f.question || f.q || '', answer: f.answer || f.a || '' }))
      : []
  );
  const [showAdvancedContent, setShowAdvancedContent] = useState(false);

  // Tri-language translation state (ID stays bound to primary fields above for backward compatibility)
  const [contentLang, setContentLang] = useState<'id' | 'en' | 'zh'>('id');
  const formatItineraryLines = (raw: any[] | undefined): string => {
    if (!Array.isArray(raw) || raw.length === 0) return '';
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item === 'string') {
        if (item.trim()) out.push(item.trim());
      } else if (item && typeof item === 'object' && Array.isArray(item.activities)) {
        const dayNum = Number(item.day || 1);
        const dayTitle = String(item.title || `Day ${dayNum}`).trim();
        for (const act of item.activities) {
          out.push(`Day ${dayNum} - ${dayTitle} | ${act?.time || ''} | ${act?.title || ''} | ${act?.description || ''}`);
        }
      }
    }
    return out.join('\n');
  };
  const formatFaqLines = (raw: any[] | undefined): string => {
    if (!Array.isArray(raw) || raw.length === 0) return '';
    return raw
      .map((f) => {
        const q = String(f?.question || f?.q || '').trim();
        const a = String(f?.answer || f?.a || '').trim();
        return q || a ? `${q} || ${a}` : '';
      })
      .filter(Boolean)
      .join('\n');
  };
  const [translationsDraft, setTranslationsDraft] = useState<
    Record<'en' | 'zh', {
      name: string;
      duration: string;
      description: string;
      highlightsText: string;
      itineraryText: string;
      includesText: string;
      excludesText: string;
      faqText: string;
    }>
  >(() => {
    const tEn = entity?.translations?.en || {};
    const tZh = entity?.translations?.zh || {};
    return {
      en: {
        name: String(tEn.name || ''),
        duration: String(tEn.duration || ''),
        description: String(tEn.description || ''),
        highlightsText: Array.isArray(tEn.highlights) ? tEn.highlights.join('\n') : '',
        itineraryText: formatItineraryLines(tEn.itinerary),
        includesText: Array.isArray(tEn.includes) ? tEn.includes.join('\n') : '',
        excludesText: Array.isArray(tEn.excludes) ? tEn.excludes.join('\n') : '',
        faqText: formatFaqLines(tEn.faq),
      },
      zh: {
        name: String(tZh.name || ''),
        duration: String(tZh.duration || ''),
        description: String(tZh.description || ''),
        highlightsText: Array.isArray(tZh.highlights) ? tZh.highlights.join('\n') : '',
        itineraryText: formatItineraryLines(tZh.itinerary),
        includesText: Array.isArray(tZh.includes) ? tZh.includes.join('\n') : '',
        excludesText: Array.isArray(tZh.excludes) ? tZh.excludes.join('\n') : '',
        faqText: formatFaqLines(tZh.faq),
      },
    };
  });

  const splitLines = (text: string) =>
    text.split('\n').map((s) => s.trim()).filter(Boolean);

  const parseFaqLines = (text: string) =>
    text
      .split('\n')
      .map((line) => {
        const idx = line.indexOf('||');
        if (idx === -1) return null;
        const question = line.slice(0, idx).trim();
        const answer = line.slice(idx + 2).trim();
        return question && answer ? { question, answer } : null;
      })
      .filter((x): x is { question: string; answer: string } => Boolean(x));

  const translationMissingReport = useMemo(() => {
    const idMissing: string[] = [];
    if (!name.trim()) idMissing.push('Nama');
    if (!description.trim()) idMissing.push('Deskripsi');
    if (highlights.filter((s) => s.trim()).length === 0) idMissing.push('Highlights');
    if (itinerary.filter((i) => i.title.trim() || i.description.trim()).length === 0) idMissing.push('Itinerary');
    if (includes.filter((s) => s.trim()).length === 0) idMissing.push('Includes');
    if (excludes.filter((s) => s.trim()).length === 0) idMissing.push('Excludes');

    const checkLang = (lang: 'en' | 'zh') => {
      const d = translationsDraft[lang];
      const missing: string[] = [];
      if (!d.name.trim()) missing.push('Title');
      if (!d.description.trim()) missing.push('Description');
      if (splitLines(d.highlightsText).length === 0) missing.push('Highlights');
      if (splitLines(d.itineraryText).length === 0) missing.push('Itinerary');
      if (splitLines(d.includesText).length === 0) missing.push('Includes');
      if (splitLines(d.excludesText).length === 0) missing.push('Excludes');
      return missing;
    };

    return {
      id: idMissing,
      en: checkLang('en'),
      zh: checkLang('zh'),
    };
  }, [name, description, highlights, itinerary, includes, excludes, translationsDraft]);

  // --- TAHAP 2 & 3: BIAYA & HARGA ---
  const [pricingConfig, setPricingConfig] = useState<ServicePricingConfig>(() =>
    buildInitialPricing(initialTour, initialTrip)
  );
  const [expandedCompIds, setExpandedCompIds] = useState<Record<string, boolean>>({});
  const [quickCheckPax, setQuickCheckPax] = useState<number>(4);
  const [quickCheckNat, setQuickCheckNat] = useState<'WNI' | 'WNA'>('WNI');
  const [quickCheckVehicleId, setQuickCheckVehicleId] = useState<string>('');

  // --- TAHAP 4: PREVIEW & SIMULASI ---
  const [previewNat, setPreviewNat] = useState<'WNI' | 'WNA'>('WNI');
  const [customSimPax, setCustomSimPax] = useState<string>('');
  const [simDepartureDate, setSimDepartureDate] = useState<string>('');
  const [simSelectedVehicles, setSimSelectedVehicles] = useState<Record<string, string>>({});

  // Styling tokens
  const surface = isDark ? 'bg-neutral-900 border-neutral-800 text-neutral-100' : 'bg-white border-neutral-200/90 text-neutral-900';
  const subtleSurface = isDark ? 'bg-neutral-950/60 border-neutral-800' : 'bg-neutral-50 border-neutral-200/80';
  const inputCls = isDark
    ? 'bg-neutral-950 border-neutral-800 text-neutral-100 placeholder-neutral-500 focus:border-[#D6B16D]'
    : 'bg-white border-neutral-200 text-neutral-900 placeholder-neutral-400 focus:border-[#315B4F]';
  const labelCls = `block text-xs font-semibold mb-1.5 ${isDark ? 'text-neutral-300' : 'text-neutral-700'}`;
  const mutedText = isDark ? 'text-neutral-400' : 'text-neutral-500';

  // Live Pricing Computations
  const pricingValidation = useMemo(
    () => validatePricingConfig(pricingConfig, { requireConfirmedVehicleRanges: false }),
    [pricingConfig]
  );
  const vehicleConflictReport = useMemo(
    () => detectVehicleCapacityConflicts(pricingConfig.vehicleCapacityRules),
    [pricingConfig.vehicleCapacityRules]
  );
  const quickCheckResult = useMemo(
    () => calculateServicePricing(pricingConfig, quickCheckPax, quickCheckNat, 1.0, simDepartureDate || null, quickCheckVehicleId || null),
    [pricingConfig, quickCheckPax, quickCheckNat, simDepartureDate, quickCheckVehicleId]
  );
  const costSample2Wni = useMemo(
    () => calculateServicePricing(pricingConfig, 2, 'WNI', 1.0, simDepartureDate || null),
    [pricingConfig, simDepartureDate]
  );
  const costSample6Wni = useMemo(
    () => calculateServicePricing(pricingConfig, 6, 'WNI', 1.0, simDepartureDate || null),
    [pricingConfig, simDepartureDate]
  );
  const costSample2Wna = useMemo(
    () => calculateServicePricing(pricingConfig, 2, 'WNA', 1.0, simDepartureDate || null),
    [pricingConfig, simDepartureDate]
  );

  const simulationRows = useMemo(() => {
    const maxP = Number(pricingConfig.maxPax) || 100;
    const basePts = maxP <= 25
      ? Array.from({ length: maxP }, (_, idx) => idx + 1)
      : Array.from(new Set([...SIMULATION_PAX_POINTS, 5, 6, 12, 13, 14, 15, 19, 22].filter(p => p <= maxP))).sort((a, b) => a - b);
    const customPaxNum = Math.floor(Number(customSimPax));
    const paxList =
      customPaxNum >= 1 && customPaxNum <= 200 && !basePts.includes(customPaxNum)
        ? [...basePts, customPaxNum].sort((a, b) => a - b)
        : basePts;
    const selectedForNat: Record<number, string> = {};
    for (const [k, val] of Object.entries(simSelectedVehicles)) {
      if (k.startsWith(`${previewNat}-`) && typeof val === 'string' && val) {
        const paxNum = Number(k.slice(previewNat.length + 1));
        if (Number.isFinite(paxNum)) selectedForNat[paxNum] = val;
      }
    }
    return generatePricingSimulation(pricingConfig, previewNat, paxList, 1.0, simDepartureDate || null, selectedForNat);
  }, [pricingConfig, previewNat, customSimPax, simDepartureDate, simSelectedVehicles]);

  const startingWni = useMemo(() => calculateServicePricing(pricingConfig, 1, 'WNI', 1.0), [pricingConfig]);
  const startingWna = useMemo(() => calculateServicePricing(pricingConfig, 1, 'WNA', 1.0), [pricingConfig]);

  const publishReadiness = useMemo(() => {
    const normalizedSaveGallery = normalizeGalleryWithCover(gallery, image);
    return validateTourForPublishing({
      name: name.trim(),
      category,
      location: location.trim(),
      duration: formatTourDuration(durationDays, durationNights),
      description: description.trim(),
      image: normalizedSaveGallery[0] || '',
      gallery: normalizedSaveGallery,
      highlights: highlights.map((s) => s.trim()).filter(Boolean),
      itinerary: itinerary.filter((i) => i.title.trim() || i.description.trim()),
      includes: includes.map((s) => s.trim()).filter(Boolean),
      excludes: excludes.map((s) => s.trim()).filter(Boolean),
      faq: faqs.filter((f) => f.question.trim() && f.answer.trim()),
      pricingConfig: !isLegacyProduct || convertLegacyToDynamic ? pricingConfig : null,
      startingPriceIDR: legacySnapshotWni,
      wniPrice: legacySnapshotWni
    });
  }, [
    name,
    category,
    location,
    durationDays,
    durationNights,
    description,
    gallery,
    image,
    highlights,
    itinerary,
    includes,
    excludes,
    faqs,
    pricingConfig,
    isLegacyProduct,
    convertLegacyToDynamic,
    legacySnapshotWni
  ]);

  // Vehicle Capacity Rules helpers
  const addVehicleCapacityRule = () => {
    const newRule: VehicleCapacityRule = {
      id: `veh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: '',
      participantCategory: 'all',
      minPax: 1,
      maxPax: 5,
      costPerVehicleIDR: 0,
      confirmed: false,
      notes: ''
    };
    setPricingConfig((prev) => ({
      ...prev,
      vehicleCapacityRules: [...(prev.vehicleCapacityRules || []), newRule]
    }));
  };

  const updateVehicleCapacityRule = (id: string, patch: Partial<VehicleCapacityRule>) => {
    setPricingConfig((prev) => ({
      ...prev,
      vehicleCapacityRules: (prev.vehicleCapacityRules || []).map((r) =>
        r.id === id ? { ...r, ...patch } : r
      )
    }));
  };

  const removeVehicleCapacityRule = (id: string) => {
    setPricingConfig((prev) => ({
      ...prev,
      vehicleCapacityRules: (prev.vehicleCapacityRules || []).filter((r) => r.id !== id)
    }));
  };

  // High Season Rules helpers
  const addHighSeasonRule = () => {
    const newRule: HighSeasonSurchargeRule = {
      id: `hs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: 'High Season',
      startDate: '2026-12-25',
      endDate: '2027-01-05',
      surchargePerPaxWNI: 60000,
      surchargePerPaxWNA: 100000,
      active: true
    };
    setPricingConfig((prev) => ({
      ...prev,
      highSeasonRules: [...(prev.highSeasonRules || []), newRule]
    }));
  };

  const updateHighSeasonRule = (id: string, patch: Partial<HighSeasonSurchargeRule>) => {
    setPricingConfig((prev) => ({
      ...prev,
      highSeasonRules: (prev.highSeasonRules || []).map((r) =>
        r.id === id ? { ...r, ...patch } : r
      )
    }));
  };

  const removeHighSeasonRule = (id: string) => {
    setPricingConfig((prev) => ({
      ...prev,
      highSeasonRules: (prev.highSeasonRules || []).filter((r) => r.id !== id)
    }));
  };

  // Cost Component helpers
  const addCostComponent = () => {
    const newComp: CostComponent = {
      id: `comp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: '',
      amount: 0,
      unitType: 'per_person',
      quantity: 1,
      participantCategory: 'all',
      notes: ''
    };
    setPricingConfig((prev) => ({
      ...prev,
      costComponents: [...prev.costComponents, newComp]
    }));
  };

  const updateCostComponent = (id: string, patch: Partial<CostComponent>) => {
    setPricingConfig((prev) => ({
      ...prev,
      costComponents: prev.costComponents.map((c) => {
        if (c.id !== id) return c;
        const next = { ...c, ...patch };
        if (patch.unitType === 'by_capacity' && (!next.capacity || next.capacity < 1)) {
          next.capacity = 5;
        }
        return next;
      })
    }));
  };

  const removeCostComponent = (id: string) => {
    setPricingConfig((prev) => ({
      ...prev,
      costComponents: prev.costComponents.filter((c) => c.id !== id)
    }));
  };

  const applyTemplate = (templateKey: string) => {
    const template = COST_COMPONENT_TEMPLATES[templateKey];
    if (!template) return;
    const cloned = template.components.map((c, idx) => ({
      ...c,
      id: `comp-${Date.now()}-${idx}`
    }));
    setPricingConfig((prev) => ({
      ...prev,
      costComponents: cloned
    }));
    triggerToast(`Template biaya "${template.label}" diterapkan. Anda bebas mengubah atau menambah komponen.`);
  };

  // Tiered pricing helpers
  const addTierRule = () => {
    setPricingConfig((prev) => {
      const sorted = [...prev.tiers].sort((a, b) => a.minPax - b.minPax);
      const lastMax = sorted.length > 0 ? sorted[sorted.length - 1].maxPax : 0;
      const newRule: TieredPriceRule = {
        id: `tier-${Date.now()}`,
        minPax: lastMax + 1,
        maxPax: lastMax + 4,
        pricePerPaxWNI: 750000,
        pricePerPaxWNA: 950000,
        pricingMode: 'per_person'
      };
      return { ...prev, tiers: [...prev.tiers, newRule] };
    });
  };

  const updateTierRule = (id: string, patch: Partial<TieredPriceRule>) => {
    setPricingConfig((prev) => ({
      ...prev,
      tiers: prev.tiers.map((t) => (t.id === id ? { ...t, ...patch } : t))
    }));
  };

  const removeTierRule = (id: string) => {
    setPricingConfig((prev) => ({
      ...prev,
      tiers: prev.tiers.filter((t) => t.id !== id)
    }));
  };

  // List helper for highlights / includes / excludes / facilities / whatToBring
  const updateStringList = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    index: number,
    value: string
  ) => {
    setter((prev) => prev.map((item, i) => (i === index ? value : item)));
  };

  // Step Navigation Validation
  const validateStep = (targetStep: number): boolean => {
    setErrorBanner(null);
    if (step === 1 && targetStep > 1) {
      if (!name.trim()) {
        setErrorBanner('Nama servis wajib diisi sebelum melanjutkan.');
        return false;
      }
      if (!location.trim()) {
        setErrorBanner('Lokasi servis wajib diisi sebelum melanjutkan.');
        return false;
      }
    }
    if (step === 3 && targetStep === 4) {
      if ((!isLegacyProduct || convertLegacyToDynamic) && !pricingValidation.valid) {
        setErrorBanner(pricingValidation.errors[0]);
        return false;
      }
    }
    return true;
  };

  const goToStep = (nextStep: 1 | 2 | 3 | 4) => {
    if (nextStep > step && !validateStep(nextStep)) return;
    setErrorBanner(null);
    setStep(nextStep);
  };

  // Build live Tour object for saving or Draft Preview
  const buildDraftTourObject = (publishStatus: 'draft' | 'published'): Tour => {
    const normalizedSaveGallery = normalizeGalleryWithCover(gallery, image);
    const finalCoverUrl = normalizedSaveGallery[0] || '';
    const shouldApplyDynamicPricing = !isLegacyProduct || convertLegacyToDynamic;
    const formattedDuration =
      initialTour?.duration &&
      durationDays === (initialTour.durationDays ?? initialTour.days) &&
      durationNights === (initialTour.durationNights ?? initialTour.nights)
        ? initialTour.duration
        : formatTourDuration(durationDays, durationNights);
    const cleanHighlights = highlights.map((s) => s.trim()).filter(Boolean);
    const cleanIncludes = includes.map((s) => s.trim()).filter(Boolean);
    const cleanExcludes = excludes.map((s) => s.trim()).filter(Boolean);
    const cleanFacilities = facilities.map((s) => s.trim()).filter(Boolean);
    const cleanWhatToBring = whatToBring.map((s) => s.trim()).filter(Boolean);
    const cleanFaqs = faqs.filter((f) => f.question.trim() && f.answer.trim());

    const groupedMap = new Map<number, { day: number; title: string; activities: { time: string; title: string; description: string }[] }>();
    for (const entry of itinerary) {
      if (!entry.title.trim() && !entry.description.trim()) continue;
      const d = Math.max(1, Number(entry.day) || 1);
      if (!groupedMap.has(d)) {
        groupedMap.set(d, { day: d, title: `Hari ${d}`, activities: [] });
      }
      groupedMap.get(d)!.activities.push({
        time: entry.time.trim(),
        title: entry.title.trim() || 'Aktivitas Wisata',
        description: entry.description.trim()
      });
    }
    const structuredItinerary = Array.from(groupedMap.values()).sort((a, b) => a.day - b.day);

    const refWni = shouldApplyDynamicPricing
      ? Math.round(startingWni.pricePerPersonIDR || startingWni.totalSellingIDR || 0)
      : legacySnapshotWni;
    const refWna = shouldApplyDynamicPricing
      ? Math.round(startingWna.pricePerPersonIDR || startingWna.totalSellingIDR || 0)
      : legacySnapshotWna || refWni;
    const refUsd = shouldApplyDynamicPricing
      ? (refWni > 0 ? Math.round(refWni / 16000) : 0)
      : (initialTour?.startingPrice ?? initialTrip?.startingPrice ?? (refWni > 0 ? Math.round(refWni / 16000) : 0));

    const buildLocalizedEntry = (lang: 'en' | 'zh'): LocalizedTourContent => {
      const d = translationsDraft[lang];
      return {
        ...(d.name.trim() ? { name: d.name.trim() } : {}),
        ...(d.duration.trim() ? { duration: d.duration.trim() } : {}),
        ...(d.description.trim() ? { description: d.description.trim() } : {}),
        ...(splitLines(d.highlightsText).length > 0 ? { highlights: splitLines(d.highlightsText) } : {}),
        ...(splitLines(d.itineraryText).length > 0 ? { itinerary: splitLines(d.itineraryText) } : {}),
        ...(splitLines(d.includesText).length > 0 ? { includes: splitLines(d.includesText) } : {}),
        ...(splitLines(d.excludesText).length > 0 ? { excludes: splitLines(d.excludesText) } : {}),
        ...(parseFaqLines(d.faqText).length > 0 ? { faq: parseFaqLines(d.faqText) } : {}),
      };
    };

    const enEntry = buildLocalizedEntry('en');
    const zhEntry = buildLocalizedEntry('zh');
    const translationsPayload: Partial<Record<'id' | 'en' | 'zh', LocalizedTourContent>> = {
      id: {
        name: name.trim(),
        duration: formattedDuration,
        description: description.trim() || `Paket wisata privat ${name.trim()} bersama Smart Journey.`,
        highlights: cleanHighlights,
        itinerary: structuredItinerary as any,
        includes: cleanIncludes,
        excludes: cleanExcludes,
        facilities: cleanFacilities,
        faq: cleanFaqs,
      },
      ...(Object.keys(enEntry).length > 0 ? { en: enEntry } : {}),
      ...(Object.keys(zhEntry).length > 0 ? { zh: zhEntry } : {}),
    };

    return {
      ...(initialTour || {}),
      id: initialTour?.id || `tour-${Date.now()}`,
      name: name.trim(),
      category: category as any,
      subcategory: subcategory.trim() || undefined,
      location: location.trim(),
      duration: formattedDuration,
      days: durationDays,
      nights: durationNights,
      durationDays,
      durationNights,
      rating: initialTour?.rating ?? 5.0,
      reviewCount: initialTour?.reviewCount ?? 0,
      startingPrice: refUsd,
      startingPriceIDR: refWni,
      wniPrice: refWni,
      wnaPriceIDR: refWna > 0 ? refWna : undefined,
      wnaPrice: refWna > 0 ? Math.round(refWna / 16000) : refUsd,
      image: finalCoverUrl,
      gallery: normalizedSaveGallery,
      galleryChecklist: galleryChecklist.length > 0 ? galleryChecklist : undefined,
      description: description.trim() || `Paket wisata privat ${name.trim()} bersama Smart Journey.`,
      highlights: cleanHighlights,
      itinerary: structuredItinerary as any,
      includes: cleanIncludes,
      excludes: cleanExcludes,
      facilities: cleanFacilities,
      whatToBring: cleanWhatToBring,
      pickupLocation: pickupLocation.trim() || undefined,
      departureInfo: departureInfo.trim() || undefined,
      additionalInfo: additionalInfo.trim() || undefined,
      bookingInfo: bookingInfo.trim() || undefined,
      faq: cleanFaqs,
      translations: translationsPayload,
      pricingConfig: shouldApplyDynamicPricing
        ? { ...pricingConfig, isPricingDraft: publishStatus !== 'published' }
        : undefined,
      status: publishStatus
    };
  };

  // Save handler (Draft or Published)
  const handleSave = async (publishStatus: 'draft' | 'published') => {
    setErrorBanner(null);
    if (!name.trim()) {
      setErrorBanner('Nama servis wajib diisi.');
      setStep(1);
      return;
    }

    if (galleryUploadState.isUploading) {
      setErrorBanner('Masih ada foto yang sedang diunggah. Tunggu hingga selesai sebelum menyimpan paket.');
      setStep(1);
      return;
    }

    const normalizedSaveGallery = normalizeGalleryWithCover(gallery, image);
    if (publishStatus === 'published' && normalizedSaveGallery.length === 0) {
      setErrorBanner('Minimal 1 foto destinasi asli wajib diunggah sebelum mempublikasikan paket. Untuk sementara Anda dapat menyimpan sebagai Draft.');
      setStep(1);
      return;
    }
    if (normalizedSaveGallery.length > MAX_TOUR_GALLERY_IMAGES) {
      setErrorBanner(`Jumlah foto galeri melebihi batas maksimal ${MAX_TOUR_GALLERY_IMAGES} foto (termasuk cover).`);
      setStep(1);
      return;
    }
    if (hasTemporaryBlobUrls(normalizedSaveGallery)) {
      setErrorBanner('Terdapat URL foto sementara (blob) yang belum tersimpan ke server. Unggah ulang foto tersebut terlebih dahulu.');
      setStep(1);
      return;
    }
    const finalCoverUrl = normalizedSaveGallery[0] || '';

    const shouldApplyDynamicPricing = !isLegacyProduct || convertLegacyToDynamic;
    if (shouldApplyDynamicPricing) {
      const strictValidation = validatePricingConfig(pricingConfig, {
        requireConfirmedVehicleRanges: publishStatus === 'published'
      });
      if (!strictValidation.valid) {
        setErrorBanner(strictValidation.errors[0]);
        const isVehicleIssue =
          vehicleConflictReport.invalidRules.length > 0 ||
          (publishStatus === 'published' && (vehicleConflictReport.hasConflicts || vehicleConflictReport.hasUnconfirmed));
        setStep(isVehicleIssue ? 2 : 3);
        return;
      }
    }

    if (publishStatus === 'published' && serviceKind === 'private-tour' && !publishReadiness.valid) {
      setErrorBanner(publishReadiness.errors[0] || 'Produk belum memenuhi seluruh syarat publikasi.');
      setStep(4);
      return;
    }

    if (isLegacyProduct && convertLegacyToDynamic && !legacyConversionConfirmed) {
      setErrorBanner('Centang konfirmasi konversi harga dinamis di Tahap 4 sebelum menyimpan perubahan harga.');
      setStep(4);
      return;
    }

    setSaving(true);
    try {
      if (serviceKind === 'private-tour' && onSaveTour) {
        const tourPayload = buildDraftTourObject(publishStatus);
        await onSaveTour(tourPayload, isEdit);
      } else if (serviceKind === 'open-trip' && onSaveTrip) {
        const formattedDuration = formatTourDuration(durationDays, durationNights);
        const cleanHighlights = highlights.map((s) => s.trim()).filter(Boolean);
        const cleanIncludes = includes.map((s) => s.trim()).filter(Boolean);
        const cleanExcludes = excludes.map((s) => s.trim()).filter(Boolean);
        const cleanFacilities = facilities.map((s) => s.trim()).filter(Boolean);
        const cleanWhatToBring = whatToBring.map((s) => s.trim()).filter(Boolean);
        const cleanFaqs = faqs.filter((f) => f.question.trim() && f.answer.trim());

        const groupedMap = new Map<number, { day: number; title: string; activities: { time: string; title: string; description: string }[] }>();
        for (const entry of itinerary) {
          if (!entry.title.trim() && !entry.description.trim()) continue;
          const d = Math.max(1, Number(entry.day) || 1);
          if (!groupedMap.has(d)) {
            groupedMap.set(d, { day: d, title: `Hari ${d}`, activities: [] });
          }
          groupedMap.get(d)!.activities.push({
            time: entry.time.trim(),
            title: entry.title.trim() || 'Aktivitas Wisata',
            description: entry.description.trim()
          });
        }
        const structuredItinerary = Array.from(groupedMap.values()).sort((a, b) => a.day - b.day);

        const refWni = shouldApplyDynamicPricing
          ? Math.round(startingWni.pricePerPersonIDR || startingWni.totalSellingIDR || 0)
          : legacySnapshotWni;
        const refWna = shouldApplyDynamicPricing
          ? Math.round(startingWna.pricePerPersonIDR || startingWna.totalSellingIDR || refWni)
          : legacySnapshotWna || refWni;
        const refUsd = shouldApplyDynamicPricing
          ? (refWni > 0 ? Math.round(refWni / 16000) : 0)
          : (initialTour?.startingPrice ?? initialTrip?.startingPrice ?? (refWni > 0 ? Math.round(refWni / 16000) : 0));

        const slug =
          initialTrip?.slug ||
          name
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') +
            '-' +
            Date.now().toString().slice(-4);
        const tripItinerary = structuredItinerary.map((dayGroup) => ({
          day: dayGroup.day,
          title: dayGroup.title,
          description: dayGroup.activities.map((a) => a.description || a.title).filter(Boolean).join(' • '),
          timeSchedules: dayGroup.activities.map((a) => ({
            time: a.time,
            activity: a.description ? `${a.title}: ${a.description}` : a.title
          }))
        }));
        const tripPayload: Partial<ShareTourTrip> = {
          ...(initialTrip || {}),
          id: initialTrip?.id || `trip-${Date.now()}`,
          title: name.trim(),
          slug,
          category,
          subcategory: subcategory.trim() || undefined,
          location: location.trim(),
          duration: formattedDuration,
          days: durationDays,
          nights: durationNights,
          description: description.trim() || `Open Trip ${name.trim()} bersama Smart Journey.`,
          coverImage: finalCoverUrl,
          gallery: normalizedSaveGallery,
          highlight: cleanHighlights.join(' • ') || initialTrip?.highlight || '',
          included: cleanIncludes,
          excluded: cleanExcludes,
          facilities: cleanFacilities,
          whatsToBring: cleanWhatToBring,
          faq: cleanFaqs,
          pickupLocation: pickupLocation.trim() || undefined,
          departureInfo: departureInfo.trim() || undefined,
          additionalInfo: additionalInfo.trim() || undefined,
          bookingInfo: bookingInfo.trim() || undefined,
          itinerary: tripItinerary,
          startingPrice: refUsd,
          startingPriceIDR: refWni,
          wniStartingPrice: refWni,
          wnaStartingPrice: refWna > 0 ? Math.round(refWna / 16000) : refUsd,
          wniPrice: refWni,
          price: refWni,
          wnaPriceIDR: refWna,
          wnaPrice: refWna > 0 ? Math.round(refWna / 16000) : refUsd,
          pricingConfig: shouldApplyDynamicPricing ? pricingConfig : undefined,
          status: publishStatus
        };
        await onSaveTrip(tripPayload, isEdit);
      }
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal menyimpan servis. Silakan periksa data lalu coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Top Wizard Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className={`p-2 rounded-xl border transition-colors cursor-pointer ${
              isDark
                ? 'border-neutral-800 hover:bg-neutral-800 text-neutral-300'
                : 'border-neutral-200 hover:bg-neutral-100 text-neutral-600'
            }`}
            title="Kembali ke daftar servis"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className={`text-lg font-bold tracking-tight ${isDark ? 'text-white' : 'text-neutral-900'}`}>
              {isEdit ? `Edit ${serviceKind === 'open-trip' ? 'Open Trip' : 'Private Tour'}` : `Buat ${serviceKind === 'open-trip' ? 'Open Trip' : 'Private Tour'} Baru`}
            </h2>
            <p className={`text-xs ${mutedText}`}>
              Ikuti 4 langkah mudah untuk mengatur informasi, biaya, harga, dan simulasi sebelum terbit.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleSave('draft')}
            disabled={saving}
            className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              isDark
                ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            Simpan Draft
          </button>
          <button
            type="button"
            onClick={() => handleSave('published')}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Publikasikan'}
          </button>
        </div>
      </div>

      {/* Step Indicator */}
      <div className={`p-3 sm:p-4 rounded-2xl border ${surface}`}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
          {WIZARD_STEPS.map((s) => {
            const Icon = s.icon;
            const isCurrent = step === s.id;
            const isCompleted = step > s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => goToStep(s.id as 1 | 2 | 3 | 4)}
                className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  isCurrent
                    ? 'border-[#315B4F] bg-[#315B4F]/8'
                    : isCompleted
                      ? isDark
                        ? 'border-emerald-800/60 bg-emerald-950/20'
                        : 'border-emerald-200 bg-emerald-50/40'
                      : isDark
                        ? 'border-neutral-800 hover:bg-neutral-800/40'
                        : 'border-neutral-200/80 hover:bg-neutral-50'
                }`}
              >
                <div
                  className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold ${
                    isCurrent
                      ? 'bg-[#315B4F] text-white'
                      : isCompleted
                        ? 'bg-emerald-600 text-white'
                        : isDark
                          ? 'bg-neutral-800 text-neutral-400'
                          : 'bg-neutral-100 text-neutral-500'
                  }`}
                >
                  {isCompleted ? <Check className="h-4 w-4" /> : s.id}
                </div>
                <div className="min-w-0">
                  <p className={`text-xs font-semibold truncate ${isCurrent ? 'text-[#315B4F] dark:text-[#D6B16D]' : ''}`}>
                    {s.title}
                  </p>
                  <p className={`text-[11px] truncate ${mutedText} hidden sm:block`}>{s.subtitle}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Legacy Product Safe-Migration Banner */}
      {isLegacyProduct && (
        <div
          className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            convertLegacyToDynamic
              ? isDark
                ? 'border-[#D6B16D]/40 bg-[#D6B16D]/10 text-neutral-100'
                : 'border-[#315B4F]/30 bg-[#315B4F]/5 text-neutral-900'
              : isDark
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-100'
                : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="space-y-0.5 text-xs">
            <p className="font-bold">
              {convertLegacyToDynamic
                ? 'Mode Konversi ke Harga Dinamis Aktif'
                : 'Produk Ini Menggunakan Tarif Lama (Statis)'}
            </p>
            <p className={isDark ? 'text-neutral-300' : 'text-neutral-700'}>
              {convertLegacyToDynamic
                ? `Anda sedang menyiapkan konfigurasi biaya & harga dinamis baru. Harga lama (WNI ${formatIDR(legacySnapshotWni)} · WNA ${formatIDR(legacySnapshotWna)}) baru akan digantikan setelah Anda mengonfirmasi di Tahap 4.`
                : `Harga lama (WNI ${formatIDR(legacySnapshotWni)} · WNA ${formatIDR(legacySnapshotWna)}) akan tetap utuh jika Anda hanya mengedit deskripsi/foto/itinerary.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConvertLegacyToDynamic((prev) => !prev);
              setLegacyConversionConfirmed(false);
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
              convertLegacyToDynamic
                ? isDark
                  ? 'border border-neutral-700 bg-neutral-900 text-neutral-200 hover:bg-neutral-800'
                  : 'border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50'
                : 'bg-[#315B4F] hover:bg-[#274a40] text-white'
            }`}
          >
            {convertLegacyToDynamic ? 'Pertahankan Tarif Lama' : 'Konversi ke Harga Dinamis'}
          </button>
        </div>
      )}

      {/* Validation Error Banner */}
      {errorBanner && (
        <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 flex items-center gap-2.5 text-xs font-medium">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAHAP 1: INFORMASI SERVIS                                         */}
      {/* ================================================================= */}
      {step === 1 && (
        <div className="space-y-6">
          {/* Tri-language content selector & completeness notice */}
          <div className={`p-4 sm:p-5 rounded-2xl border ${surface} space-y-3`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Globe className="h-4 w-4 text-amber-500" />
                  Bahasa Konten Paket Tour (ID / EN / ZH)
                </h3>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  Standar pembuatan tour baru mendukung Bahasa Indonesia, English, dan Chinese (Simplified). Data harga &amp; kendaraan tetap satu sumber (IDR).
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap" data-testid="admin-tour-lang-tabs">
                {(['id', 'en', 'zh'] as const).map((lng) => {
                  const missingCount = translationMissingReport[lng].length;
                  const active = contentLang === lng;
                  const label = lng === 'id' ? 'Indonesia (ID)' : lng === 'en' ? 'English (EN)' : '中文 (ZH)';
                  return (
                    <button
                      key={lng}
                      type="button"
                      data-testid={`admin-lang-tab-${lng}`}
                      onClick={() => setContentLang(lng)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                        active
                          ? 'bg-[#315B4F] text-white border-[#315B4F]'
                          : isDark
                            ? 'bg-neutral-800 border-neutral-700 text-neutral-300 hover:bg-neutral-700'
                            : 'bg-neutral-50 border-neutral-200 text-neutral-700 hover:bg-neutral-100'
                      }`}
                    >
                      <span>{label}</span>
                      <span
                        className={`inline-block w-2 h-2 rounded-full ${
                          missingCount === 0 ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                        title={missingCount === 0 ? 'Lengkap' : `${missingCount} bagian belum diisi`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {(translationMissingReport.id.length > 0 ||
              translationMissingReport.en.length > 0 ||
              translationMissingReport.zh.length > 0) && (
              <div
                data-testid="admin-translation-warning"
                className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                  isDark
                    ? 'border-amber-500/30 bg-amber-950/25 text-amber-200'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">Peringatan Kelengkapan Terjemahan:</p>
                  <ul className="space-y-0.5 text-[11px]">
                    {translationMissingReport.id.length > 0 && (
                      <li><strong>ID:</strong> Belum lengkap ({translationMissingReport.id.join(', ')})</li>
                    )}
                    {translationMissingReport.en.length > 0 && (
                      <li><strong>EN:</strong> Belum lengkap ({translationMissingReport.en.join(', ')})</li>
                    )}
                    {translationMissingReport.zh.length > 0 && (
                      <li><strong>ZH:</strong> Belum lengkap ({translationMissingReport.zh.join(', ')})</li>
                    )}
                  </ul>
                </div>
              </div>
            )}

            {contentLang !== 'id' && (
              <div
                data-testid={`admin-translation-editor-${contentLang}`}
                className={`pt-3 mt-1 border-t ${isDark ? 'border-neutral-800' : 'border-neutral-200'} space-y-4`}
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-1">
                    <label className={labelCls}>
                      {contentLang === 'en' ? 'Tour Title (English)' : '行程标题（简体中文）'}
                    </label>
                    <input
                      type="text"
                      value={translationsDraft[contentLang].name}
                      onChange={(e) =>
                        setTranslationsDraft((prev) => ({
                          ...prev,
                          [contentLang]: { ...prev[contentLang], name: e.target.value }
                        }))
                      }
                      placeholder={
                        contentLang === 'en'
                          ? 'e.g. Bromo Sunrise Private Tour from Malang'
                          : '例如：玛琅出发布罗莫火山日出私人游'
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      {contentLang === 'en' ? 'Duration Label (English)' : '行程时长标签（中文）'}
                    </label>
                    <input
                      type="text"
                      value={translationsDraft[contentLang].duration}
                      onChange={(e) =>
                        setTranslationsDraft((prev) => ({
                          ...prev,
                          [contentLang]: { ...prev[contentLang], duration: e.target.value }
                        }))
                      }
                      placeholder={contentLang === 'en' ? 'e.g. 1 Day / 2 Days 1 Night' : '例如：1天 / 2天1晚'}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputCls}`}
                    />
                  </div>
                </div>

                <div>
                  <label className={labelCls}>
                    {contentLang === 'en' ? 'Description (English)' : '行程介绍（中文）'}
                  </label>
                  <textarea
                    rows={3}
                    value={translationsDraft[contentLang].description}
                    onChange={(e) =>
                      setTranslationsDraft((prev) => ({
                        ...prev,
                        [contentLang]: { ...prev[contentLang], description: e.target.value }
                      }))
                    }
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputCls}`}
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>
                      {contentLang === 'en' ? 'Highlights (1 per line)' : '行程亮点（每行一条）'}
                    </label>
                    <textarea
                      rows={4}
                      value={translationsDraft[contentLang].highlightsText}
                      onChange={(e) =>
                        setTranslationsDraft((prev) => ({
                          ...prev,
                          [contentLang]: { ...prev[contentLang], highlightsText: e.target.value }
                        }))
                      }
                      className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      {contentLang === 'en'
                        ? 'Itinerary (Day 1 - Title | 08:00 | Stop | Desc)'
                        : '行程安排（Day 1 - 标题 | 08:00 | 站点 | 描述）'}
                    </label>
                    <textarea
                      rows={4}
                      value={translationsDraft[contentLang].itineraryText}
                      onChange={(e) =>
                        setTranslationsDraft((prev) => ({
                          ...prev,
                          [contentLang]: { ...prev[contentLang], itineraryText: e.target.value }
                        }))
                      }
                      placeholder="Day 1 - Bromo Sunrise | 00:30 | Hotel Pickup | Private AC vehicle"
                      className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      {contentLang === 'en' ? 'Included (1 per line)' : '费用包含（每行一条）'}
                    </label>
                    <textarea
                      rows={3}
                      value={translationsDraft[contentLang].includesText}
                      onChange={(e) =>
                        setTranslationsDraft((prev) => ({
                          ...prev,
                          [contentLang]: { ...prev[contentLang], includesText: e.target.value }
                        }))
                      }
                      className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      {contentLang === 'en' ? 'Excluded (1 per line)' : '费用不含（每行一条）'}
                    </label>
                    <textarea
                      rows={3}
                      value={translationsDraft[contentLang].excludesText}
                      onChange={(e) =>
                        setTranslationsDraft((prev) => ({
                          ...prev,
                          [contentLang]: { ...prev[contentLang], excludesText: e.target.value }
                        }))
                      }
                      className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                  </div>
                </div>

                <div>
                  <label className={labelCls}>
                    {contentLang === 'en'
                      ? 'FAQ (Question || Answer, 1 per line)'
                      : '常见问题（问题 || 回答，每行一条）'}
                  </label>
                  <textarea
                    rows={3}
                    value={translationsDraft[contentLang].faqText}
                    onChange={(e) =>
                      setTranslationsDraft((prev) => ({
                        ...prev,
                        [contentLang]: { ...prev[contentLang], faqText: e.target.value }
                      }))
                    }
                    placeholder={
                      contentLang === 'en'
                        ? 'Is entrance ticket included? || Yes, all official park tickets are included.'
                        : '是否包含门票？ || 是的，已包含所有官方景区门票。'
                    }
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Core Identity (Primary / Bahasa Indonesia) */}
          <div className={`p-5 sm:p-6 rounded-2xl border ${surface} space-y-5`}>
            <div>
              <h3 className="text-sm font-bold">Informasi Dasar Servis (Bahasa Utama / ID)</h3>
              <p className={`text-xs mt-0.5 ${mutedText}`}>
                Informasi utama yang tampil pada halaman katalog dan detail layanan di website pelanggan.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className={labelCls}>Nama Servis *</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Bromo Sunrise Private Tour dari Surabaya / Malang"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputCls}`}
                />
              </div>

              <div>
                <label className={labelCls}>Kategori</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputCls}`}
                >
                  {TOUR_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelCls}>Subkategori (Opsional)</label>
                <input
                  type="text"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  placeholder="Contoh: Sunrise Tour, Family Trip, Adventure"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputCls}`}
                />
              </div>

              <div>
                <label className={labelCls}>Lokasi Destinasi *</label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Contoh: Gunung Bromo, Jawa Timur"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputCls}`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Durasi (Hari)</label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={durationDays}
                    onChange={(e) => setDurationDays(Math.max(1, Number(e.target.value) || 1))}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm tabular-nums focus:outline-none ${inputCls}`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Malam</label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={durationNights}
                    onChange={(e) => setDurationNights(Math.max(0, Number(e.target.value) || 0))}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm tabular-nums focus:outline-none ${inputCls}`}
                  />
                </div>
              </div>

              <div className="md:col-span-2">
                <label className={labelCls}>Deskripsi Layanan</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Jelaskan daya tarik utama perjalanan, suasana, dan keunggulan paket ini..."
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputCls}`}
                />
              </div>
            </div>
          </div>

          {/* Media: Foto Utama & Galeri (Unified 1–10 Foto) */}
          <div className={`p-5 sm:p-6 rounded-2xl border ${surface} space-y-4`}>
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-amber-500" />
                Foto Utama &amp; Galeri (1–{MAX_TOUR_GALLERY_IMAGES} Foto Asli Destinasi)
              </h3>
              <p className={`text-xs mt-0.5 ${mutedText}`}>
                Unggah foto asli destinasi (bukan ilustrasi AI). Foto #1 otomatis menjadi foto Cover utama. Draft dapat disimpan tanpa foto, namun minimal 1 foto asli wajib diunggah sebelum publikasi.
              </p>
            </div>

            {galleryChecklist.length > 0 && (
              <div className={`p-3.5 rounded-xl border text-xs space-y-2 ${isDark ? 'border-amber-500/30 bg-amber-950/20 text-amber-200' : 'border-amber-200 bg-amber-50/70 text-amber-900'}`}>
                <p className="font-semibold">
                  Daftar Kebutuhan Foto Destinasi ({gallery.length}/{galleryChecklist.length} terunggah):
                </p>
                <ol className="list-decimal list-inside grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
                  {galleryChecklist.map((slotLabel, idx) => (
                    <li key={idx} className={gallery[idx] ? 'line-through opacity-70' : 'font-medium'}>
                      {slotLabel}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <OptimizedGalleryManager
              gallery={gallery}
              onChange={(nextGallery, nextCover) => {
                setGallery(nextGallery);
                setImage(nextCover);
              }}
              uploadPrefix={serviceKind === 'open-trip' ? 'sharetour-gallery' : 'tour-gallery'}
              inputId={`wizard-gallery-upload-${serviceKind}`}
              isDark={isDark}
              minPhotos={0}
              onNotify={triggerToast}
              onUploadStateChange={setGalleryUploadState}
            />
          </div>

          {/* Highlights & Itinerary */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Highlights */}
            <div className={`p-5 rounded-2xl border ${surface} space-y-3`}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Highlights Perjalanan</h3>
                <button
                  type="button"
                  onClick={() => setHighlights((prev) => [...prev, ''])}
                  className="text-xs font-semibold text-[#315B4F] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah
                </button>
              </div>
              <div className="space-y-2">
                {highlights.map((hl, idx) => (
                  <div key={idx} className="flex gap-2">
                    <input
                      type="text"
                      value={hl}
                      onChange={(e) => updateStringList(setHighlights, idx, e.target.value)}
                      placeholder="Contoh: Sunrise Viewpoint Penanjakan"
                      className={`flex-grow px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                    <button
                      type="button"
                      onClick={() => setHighlights((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-2 text-neutral-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Penjemputan & Keberangkatan */}
            <div className={`p-5 rounded-2xl border ${surface} space-y-3`}>
              <h3 className="text-sm font-bold">Penjemputan & Keberangkatan</h3>
              <div>
                <label className={labelCls}>Lokasi Penjemputan</label>
                <input
                  type="text"
                  value={pickupLocation}
                  onChange={(e) => setPickupLocation(e.target.value)}
                  placeholder="Contoh: Hotel / Bandara Juanda / Stasiun Gubeng"
                  className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                />
              </div>
              <div>
                <label className={labelCls}>Informasi Keberangkatan</label>
                <textarea
                  rows={2}
                  value={departureInfo}
                  onChange={(e) => setDepartureInfo(e.target.value)}
                  placeholder="Jam jemput atau jadwal keberangkatan..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                />
              </div>
            </div>
          </div>

          {/* Itinerary */}
          <div className={`p-5 sm:p-6 rounded-2xl border ${surface} space-y-4`}>
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">Rencana Perjalanan (Itinerary)</h3>
                <p className={`text-xs ${mutedText}`}>Susun jadwal kegiatan per hari secara ringkas.</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setItinerary((prev) => [
                    ...prev,
                    {
                      day: prev.length > 0 ? prev[prev.length - 1].day : 1,
                      time: '08:00',
                      title: '',
                      description: ''
                    }
                  ])
                }
                className="px-3 py-1.5 rounded-xl bg-[#315B4F]/10 text-[#315B4F] text-xs font-semibold flex items-center gap-1 cursor-pointer hover:bg-[#315B4F]/15"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah Agenda
              </button>
            </div>

            <div className="space-y-2.5">
              {itinerary.map((item, idx) => (
                <div key={idx} className={`p-3 rounded-xl border ${subtleSurface} grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start`}>
                  <div className="md:col-span-1">
                    <label className="text-[10px] font-semibold text-neutral-500 block mb-1">Hari</label>
                    <input
                      type="number"
                      min={1}
                      value={item.day}
                      onChange={(e) =>
                        setItinerary((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, day: Math.max(1, Number(e.target.value) || 1) } : it))
                        )
                      }
                      className={`w-full px-2 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-[10px] font-semibold text-neutral-500 block mb-1">Waktu</label>
                    <input
                      type="text"
                      value={item.time}
                      onChange={(e) =>
                        setItinerary((prev) => prev.map((it, i) => (i === idx ? { ...it, time: e.target.value } : it)))
                      }
                      placeholder="03:30"
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${inputCls}`}
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="text-[10px] font-semibold text-neutral-500 block mb-1">Judul Kegiatan</label>
                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) =>
                        setItinerary((prev) => prev.map((it, i) => (i === idx ? { ...it, title: e.target.value } : it)))
                      }
                      placeholder="Sunrise di Penanjakan"
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${inputCls}`}
                    />
                  </div>
                  <div className="md:col-span-5">
                    <label className="text-[10px] font-semibold text-neutral-500 block mb-1">Deskripsi</label>
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) =>
                        setItinerary((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, description: e.target.value } : it))
                        )
                      }
                      placeholder="Menikmati matahari terbit dengan pemandangan kaldera..."
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${inputCls}`}
                    />
                  </div>
                  <div className="md:col-span-1 flex justify-end pt-5">
                    <button
                      type="button"
                      onClick={() => setItinerary((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-neutral-400 hover:text-rose-500 cursor-pointer"
                      title="Hapus agenda"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Fasilitas Termasuk / Tidak Termasuk */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className={`p-5 rounded-2xl border ${surface} space-y-3`}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Fasilitas Termasuk (Includes)</h3>
                <button
                  type="button"
                  onClick={() => setIncludes((prev) => [...prev, ''])}
                  className="text-xs font-semibold text-[#315B4F] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah
                </button>
              </div>
              <div className="space-y-2">
                {includes.map((val, idx) => (
                  <div key={idx} className="flex gap-2">
                    <input
                      type="text"
                      value={val}
                      onChange={(e) => updateStringList(setIncludes, idx, e.target.value)}
                      placeholder="Contoh: Jeep 4x4 Privat"
                      className={`flex-grow px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                    <button
                      type="button"
                      onClick={() => setIncludes((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-2 text-neutral-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className={`p-5 rounded-2xl border ${surface} space-y-3`}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Tidak Termasuk (Excludes)</h3>
                <button
                  type="button"
                  onClick={() => setExcludes((prev) => [...prev, ''])}
                  className="text-xs font-semibold text-[#315B4F] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah
                </button>
              </div>
              <div className="space-y-2">
                {excludes.map((val, idx) => (
                  <div key={idx} className="flex gap-2">
                    <input
                      type="text"
                      value={val}
                      onChange={(e) => updateStringList(setExcludes, idx, e.target.value)}
                      placeholder="Contoh: Tiket pesawat & pengeluaran pribadi"
                      className={`flex-grow px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                    <button
                      type="button"
                      onClick={() => setExcludes((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-2 text-neutral-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Collapsible Pengaturan Konten Tambahan (Keep UI Simple!) */}
          <div className={`rounded-2xl border ${surface} overflow-hidden`}>
            <button
              type="button"
              onClick={() => setShowAdvancedContent(!showAdvancedContent)}
              className="w-full px-5 py-4 flex items-center justify-between text-left cursor-pointer hover:bg-neutral-50/60 dark:hover:bg-neutral-800/40"
            >
              <div>
                <h3 className="text-sm font-bold">Informasi Tambahan, Perlengkapan & FAQ (Opsional)</h3>
                <p className={`text-xs ${mutedText}`}>
                  Buka bagian ini bila ingin melengkapi catatan booking, barang bawaan, atau FAQ paket.
                </p>
              </div>
              {showAdvancedContent ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            {showAdvancedContent && (
              <div className={`p-5 border-t ${isDark ? 'border-neutral-800' : 'border-neutral-200'} space-y-5`}>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Informasi Tambahan</label>
                    <textarea
                      rows={2}
                      value={additionalInfo}
                      onChange={(e) => setAdditionalInfo(e.target.value)}
                      placeholder="Catatan cuaca, aksesibilitas, atau kebijakan khusus..."
                      className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Informasi Booking</label>
                    <textarea
                      rows={2}
                      value={bookingInfo}
                      onChange={(e) => setBookingInfo(e.target.value)}
                      placeholder="Kebijakan pembatalan, konfirmasi e-voucher, dll..."
                      className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                    />
                  </div>
                </div>

                {/* What to Bring & Facilities */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className={labelCls}>Perlengkapan yang Disarankan</label>
                      <button
                        type="button"
                        onClick={() => setWhatToBring((prev) => [...prev, ''])}
                        className="text-xs font-semibold text-[#315B4F] cursor-pointer"
                      >
                        + Tambah
                      </button>
                    </div>
                    {whatToBring.map((item, idx) => (
                      <div key={idx} className="flex gap-2">
                        <input
                          type="text"
                          value={item}
                          onChange={(e) => updateStringList(setWhatToBring, idx, e.target.value)}
                          placeholder="Contoh: Jaket hangat / sepatu trekking"
                          className={`flex-grow px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
                        />
                        <button
                          type="button"
                          onClick={() => setWhatToBring((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-neutral-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className={labelCls}>Ringkasan Fasilitas Tambahan</label>
                      <button
                        type="button"
                        onClick={() => setFacilities((prev) => [...prev, ''])}
                        className="text-xs font-semibold text-[#315B4F] cursor-pointer"
                      >
                        + Tambah
                      </button>
                    </div>
                    {facilities.map((item, idx) => (
                      <div key={idx} className="flex gap-2">
                        <input
                          type="text"
                          value={item}
                          onChange={(e) => updateStringList(setFacilities, idx, e.target.value)}
                          placeholder="Contoh: Air mineral, masker debu, dokumentasi"
                          className={`flex-grow px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
                        />
                        <button
                          type="button"
                          onClick={() => setFacilities((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-neutral-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* FAQ */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className={labelCls}>Pertanyaan Umum (FAQ)</label>
                    <button
                      type="button"
                      onClick={() => setFaqs((prev) => [...prev, { question: '', answer: '' }])}
                      className="text-xs font-semibold text-[#315B4F] cursor-pointer"
                    >
                      + Tambah FAQ
                    </button>
                  </div>
                  {faqs.map((faq, idx) => (
                    <div key={idx} className={`p-3 rounded-xl border ${subtleSurface} grid grid-cols-1 md:grid-cols-12 gap-2`}>
                      <input
                        type="text"
                        value={faq.question}
                        onChange={(e) =>
                          setFaqs((prev) => prev.map((f, i) => (i === idx ? { ...f, question: e.target.value } : f)))
                        }
                        placeholder="Pertanyaan..."
                        className={`md:col-span-5 px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
                      />
                      <input
                        type="text"
                        value={faq.answer}
                        onChange={(e) =>
                          setFaqs((prev) => prev.map((f, i) => (i === idx ? { ...f, answer: e.target.value } : f)))
                        }
                        placeholder="Jawaban..."
                        className={`md:col-span-6 px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
                      />
                      <button
                        type="button"
                        onClick={() => setFaqs((prev) => prev.filter((_, i) => i !== idx))}
                        className="md:col-span-1 flex items-center justify-center text-neutral-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAHAP 2: PENGATURAN BIAYA DINAMIS                                 */}
      {/* ================================================================= */}
      {step === 2 && (
        <div className="space-y-6">
          {/* Quick Templates + Intro */}
          <div className={`p-5 sm:p-6 rounded-2xl border ${surface} space-y-4`}>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">Komponen Biaya Operasional</h3>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  Tambahkan komponen biaya sesuai kebutuhan servis ini saja. Setiap layanan bebas memiliki struktur biaya sendiri.
                </p>
              </div>
              <button
                type="button"
                onClick={addCostComponent}
                className="px-4 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer self-start md:self-auto"
              >
                <Plus className="h-4 w-4" />
                <span>Tambah Komponen Biaya</span>
              </button>
            </div>

            {/* Optional One-Click Templates */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className={`text-xs ${mutedText} mr-1`}>Template cepat (opsional):</span>
              {Object.entries(COST_COMPONENT_TEMPLATES).map(([key, tpl]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyTemplate(key)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    isDark
                      ? 'border-neutral-700 hover:bg-neutral-800 text-neutral-200'
                      : 'border-neutral-200 hover:bg-neutral-100 text-neutral-700'
                  }`}
                >
                  {tpl.label}
                </button>
              ))}
              {pricingConfig.costComponents.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPricingConfig((prev) => ({ ...prev, costComponents: [] }))}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  Kosongkan
                </button>
              )}
            </div>
          </div>

          {/* Dynamic Components List */}
          <div className={`p-5 sm:p-6 rounded-2xl border ${surface} space-y-3`}>
            {pricingConfig.costComponents.length === 0 ? (
              <div className={`p-8 rounded-xl border border-dashed text-center space-y-2 ${isDark ? 'border-neutral-700' : 'border-neutral-300'}`}>
                <Layers className={`h-7 w-7 mx-auto ${mutedText}`} />
                <p className="text-sm font-semibold">Belum ada komponen biaya</p>
                <p className={`text-xs max-w-md mx-auto ${mutedText}`}>
                  Klik &ldquo;Tambah Komponen Biaya&rdquo; atau pilih salah satu template di atas bila ingin menghitung harga jual secara otomatis. Bila Anda menggunakan Harga Manual atau Bertingkat, tahap ini bersifat opsional.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {pricingConfig.costComponents.map((comp) => {
                  const isCapacityUnit = comp.unitType === 'by_capacity';
                  const isExpanded = Boolean(expandedCompIds[comp.id]) || isCapacityUnit || comp.participantCategory !== 'all' || (comp.quantity && comp.quantity !== 1);

                  return (
                    <div key={comp.id} className={`p-4 rounded-xl border ${subtleSurface} space-y-3`}>
                      {/* Primary Row: Simple & Clean */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                        <div className="md:col-span-4">
                          <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Nama Komponen</label>
                          <input
                            type="text"
                            value={comp.name}
                            onChange={(e) => updateCostComponent(comp.id, { name: e.target.value })}
                            placeholder="Contoh: Jeep 4x4, Tiket WNI, Tol"
                            className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                          />
                        </div>

                        <div className="md:col-span-3">
                          <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Nominal Biaya (Rp)</label>
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            value={comp.amount}
                            onChange={(e) => updateCostComponent(comp.id, { amount: Math.max(0, Number(e.target.value) || 0) })}
                            className={`w-full px-3 py-2 rounded-lg border text-xs tabular-nums ${inputCls}`}
                          />
                        </div>

                        <div className="md:col-span-3">
                          <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Satuan Hitung</label>
                          <select
                            value={comp.unitType}
                            onChange={(e) => updateCostComponent(comp.id, { unitType: e.target.value as CostUnitType })}
                            className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                          >
                            {Object.entries(COST_UNIT_LABELS).map(([uKey, uLabel]) => (
                              <option key={uKey} value={uKey}>
                                {uLabel}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="md:col-span-2 flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCompIds((prev) => ({ ...prev, [comp.id]: !isExpanded }))
                            }
                            className={`px-2.5 py-2 rounded-lg border text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                              isDark
                                ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                                : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-100'
                            }`}
                            title="Pengaturan kapasitas, jumlah, dan kategori peserta"
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                            <span>Detail</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeCostComponent(comp.id)}
                            className="p-2 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Hapus komponen"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Collapsible Advanced Settings (Capacity, Quantity, WNI/WNA, Notes) */}
                      {isExpanded && (
                        <div className={`pt-3 border-t ${isDark ? 'border-neutral-800' : 'border-neutral-200/80'} grid grid-cols-1 sm:grid-cols-2 md:grid-cols-12 gap-3`}>
                          {isCapacityUnit && (
                            <div className="md:col-span-3">
                              <label className="text-[11px] font-semibold text-[#315B4F] dark:text-[#D6B16D] block mb-1">
                                Kapasitas Maks / Unit (Orang)
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={100}
                                value={comp.capacity || 5}
                                onChange={(e) =>
                                  updateCostComponent(comp.id, { capacity: Math.max(1, Number(e.target.value) || 1) })
                                }
                                className={`w-full px-3 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                              />
                              <p className="text-[10px] text-neutral-500 mt-1">
                                1–{comp.capacity || 5} pax = 1 unit, {(comp.capacity || 5) + 1}–{(comp.capacity || 5) * 2} pax = 2 unit
                              </p>
                            </div>
                          )}

                          <div className={isCapacityUnit ? 'md:col-span-2' : 'md:col-span-3'}>
                            <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Jumlah Pemakaian</label>
                            <input
                              type="number"
                              min={0.5}
                              step={0.5}
                              value={comp.quantity ?? 1}
                              onChange={(e) =>
                                updateCostComponent(comp.id, { quantity: Math.max(0.5, Number(e.target.value) || 1) })
                              }
                              className={`w-full px-3 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                            />
                          </div>

                          <div className="md:col-span-3">
                            <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Berlaku Untuk</label>
                            <select
                              value={comp.participantCategory || 'all'}
                              onChange={(e) =>
                                updateCostComponent(comp.id, {
                                  participantCategory: e.target.value as 'all' | 'WNI' | 'WNA'
                                })
                              }
                              className={`w-full px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
                            >
                              <option value="all">Semua Peserta (WNI & WNA)</option>
                              <option value="WNI">Khusus Domestik (WNI)</option>
                              <option value="WNA">Khusus Mancanegara (WNA)</option>
                            </select>
                          </div>

                          <div className={isCapacityUnit ? 'md:col-span-4' : 'md:col-span-6'}>
                            <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Catatan (Opsional)</label>
                            <input
                              type="text"
                              value={comp.notes || ''}
                              onChange={(e) => updateCostComponent(comp.id, { notes: e.target.value })}
                              placeholder="Contoh: Termasuk BBM & driver"
                              className={`w-full px-3 py-1.5 rounded-lg border text-xs ${inputCls}`}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Instant Modal Cost Summary Strip */}
            {(pricingConfig.costComponents.length > 0 || (pricingConfig.vehicleCapacityRules || []).length > 0) && (
              <div className={`mt-4 p-4 rounded-xl border ${subtleSurface} grid grid-cols-1 sm:grid-cols-3 gap-4`}>
                <div>
                  <p className={`text-[11px] ${mutedText}`}>Estimasi Modal (2 Pax · WNI)</p>
                  <p className="text-base font-bold tabular-nums mt-0.5">
                    {costSample2Wni.vehicleConflict ? 'Konflik Rentang' : formatIDR(costSample2Wni.totalModalIDR)}
                  </p>
                  <p className={`text-[11px] ${costSample2Wni.vehicleConflict ? 'text-amber-600' : mutedText}`}>
                    {costSample2Wni.vehicleConflict || costSample2Wni.vehicleUnitsSummary}
                  </p>
                </div>
                <div>
                  <p className={`text-[11px] ${mutedText}`}>Estimasi Modal (6 Pax · WNI)</p>
                  <p className="text-base font-bold tabular-nums mt-0.5">
                    {costSample6Wni.vehicleConflict ? 'Konflik Rentang' : formatIDR(costSample6Wni.totalModalIDR)}
                  </p>
                  <p className={`text-[11px] ${costSample6Wni.vehicleConflict ? 'text-amber-600' : mutedText}`}>
                    {costSample6Wni.vehicleConflict || costSample6Wni.vehicleUnitsSummary}
                  </p>
                </div>
                <div>
                  <p className={`text-[11px] ${mutedText}`}>Estimasi Modal (2 Pax · WNA)</p>
                  <p className="text-base font-bold tabular-nums mt-0.5">
                    {costSample2Wna.vehicleConflict ? 'Konflik Rentang' : formatIDR(costSample2Wna.totalModalIDR)}
                  </p>
                  <p className={`text-[11px] ${costSample2Wna.vehicleConflict ? 'text-amber-600' : mutedText}`}>
                    {costSample2Wna.vehicleConflict || costSample2Wna.vehicleUnitsSummary}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Vehicle Capacity Tiers (Editable by Admin + Overlap & Confirmation Guard) */}
          <div className={`p-5 sm:p-6 rounded-2xl border ${surface} space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Car className="h-4 w-4 text-[#315B4F] dark:text-[#D6B16D]" />
                  Rentang Kapasitas Kendaraan (Opsional / Khusus Multi-Armada)
                </h3>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  Atur jenis &amp; biaya kendaraan berdasarkan jumlah peserta dan kategori WNI/WNA. Validasi dipisahkan per kategori (WNI tidak dibandingkan dengan WNA). Rentang tumpang tindih yang sudah dikonfirmasi otomatis menjadi pilihan kendaraan alternatif yang valid.
                </p>
              </div>
              <button
                type="button"
                onClick={addVehicleCapacityRule}
                className="px-3.5 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah Rentang Kendaraan
              </button>
            </div>

            {vehicleConflictReport.invalidRules.length > 0 &&
              (pricingConfig.vehicleCapacityRules || []).length > 0 && (
                <div className={`p-4 rounded-xl border text-xs space-y-2 ${isDark ? 'border-rose-500/40 bg-rose-950/30 text-rose-200' : 'border-rose-300 bg-rose-50 text-rose-900'}`}>
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                    Kesalahan Konfigurasi Rentang Kendaraan (Wajib Diperbaiki)
                  </p>
                  {vehicleConflictReport.invalidRules.map((msg, idx) => (
                    <p key={`vi-${idx}`} className="leading-relaxed">• {msg}</p>
                  ))}
                </div>
              )}

            {(vehicleConflictReport.conflicts.length > 0 || vehicleConflictReport.hasUnconfirmed) &&
              (pricingConfig.vehicleCapacityRules || []).length > 0 && (
                <div className={`p-4 rounded-xl border text-xs space-y-2 ${isDark ? 'border-amber-500/40 bg-amber-950/30 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                    Perhatian: Rentang Kapasitas Kendaraan Membutuhkan Konfirmasi Admin
                  </p>
                  {vehicleConflictReport.conflicts.map((c, idx) => (
                    <p key={`vc-${idx}`} className="leading-relaxed">• {c.message}</p>
                  ))}
                  {vehicleConflictReport.unconfirmedRules.length > 0 && (
                    <p className="font-medium">
                      • {vehicleConflictReport.unconfirmedRules.length} aturan belum dicentang <strong>Terkonfirmasi</strong>. Produk tetap dapat disimpan sebagai Draft; centang <strong>Terkonfirmasi</strong> agar aturan tersebut aktif saat publikasi (termasuk jika rentang alternatif memang disengaja).
                    </p>
                  )}
                </div>
              )}

            {vehicleConflictReport.hasAlternatives &&
              (pricingConfig.vehicleCapacityRules || []).length > 0 && (
                <div className={`p-4 rounded-xl border text-xs space-y-2 ${isDark ? 'border-slate-700 bg-slate-900/60 text-slate-200' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
                  <p className="font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                    <Info className="h-4 w-4 shrink-0 text-[#315B4F] dark:text-[#D6B16D]" />
                    Informasi Pilihan Kendaraan Alternatif (Valid &amp; Terkonfirmasi)
                  </p>
                  {vehicleConflictReport.alternativeRanges.map((alt, idx) => (
                    <p key={`va-${idx}`} className="leading-relaxed">• {alt.message}</p>
                  ))}
                  <p className={`text-[11px] leading-relaxed ${mutedText}`}>
                    Konfigurasi ini valid dan tidak memblokir simpan, publikasi, maupun booking. Saat jumlah peserta masuk rentang alternatif, sistem menampilkan pilihan kendaraan agar Admin atau pelanggan memilih armada secara eksplisit.
                  </p>
                </div>
              )}

            {(pricingConfig.vehicleCapacityRules || []).length === 0 ? (
              <div className={`p-5 rounded-xl border border-dashed text-center text-xs ${mutedText}`}>
                Belum ada aturan rentang kapasitas kendaraan khusus. Jika armada menggunakan komponen biaya standar di atas, biarkan bagian ini kosong.
              </div>
            ) : (
              <div className="space-y-2.5">
                {(pricingConfig.vehicleCapacityRules || []).map((rule) => (
                  <div
                    key={rule.id}
                    className={`p-3.5 rounded-xl border space-y-3 ${
                      !rule.confirmed
                        ? isDark
                          ? 'border-amber-500/40 bg-amber-950/15'
                          : 'border-amber-200 bg-amber-50/40'
                        : subtleSurface
                    }`}
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                      <div className="md:col-span-3">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Nama Kendaraan</label>
                        <input
                          type="text"
                          value={rule.name}
                          onChange={(e) => updateVehicleCapacityRule(rule.id, { name: e.target.value })}
                          placeholder="Contoh: Hiace / Transportasi Reguler"
                          className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Kategori</label>
                        <select
                          value={rule.participantCategory}
                          onChange={(e) =>
                            updateVehicleCapacityRule(rule.id, {
                              participantCategory: e.target.value as 'all' | 'WNI' | 'WNA'
                            })
                          }
                          className={`w-full px-2.5 py-2 rounded-lg border text-xs ${inputCls}`}
                        >
                          <option value="all">Semua (WNI &amp; WNA)</option>
                          <option value="WNI">Khusus WNI</option>
                          <option value="WNA">Khusus WNA</option>
                        </select>
                      </div>
                      <div className="md:col-span-1">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Min</label>
                        <input
                          type="number"
                          min={1}
                          value={rule.minPax}
                          onChange={(e) =>
                            updateVehicleCapacityRule(rule.id, { minPax: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className={`w-full px-2.5 py-2 rounded-lg border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div className="md:col-span-1">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Max</label>
                        <input
                          type="number"
                          min={1}
                          value={rule.maxPax}
                          onChange={(e) =>
                            updateVehicleCapacityRule(rule.id, { maxPax: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className={`w-full px-2.5 py-2 rounded-lg border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Biaya / Unit (Rp)</label>
                        <input
                          type="number"
                          min={0}
                          step={10000}
                          value={rule.costPerVehicleIDR}
                          onChange={(e) =>
                            updateVehicleCapacityRule(rule.id, {
                              costPerVehicleIDR: Math.max(0, Number(e.target.value) || 0)
                            })
                          }
                          className={`w-full px-2.5 py-2 rounded-lg border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div className="md:col-span-3 flex items-center justify-between gap-2 pb-1">
                        <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={rule.confirmed === true}
                            onChange={(e) => updateVehicleCapacityRule(rule.id, { confirmed: e.target.checked })}
                            className="rounded border-neutral-300 text-[#315B4F] focus:ring-[#315B4F]"
                          />
                          <span className={rule.confirmed ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}>
                            {rule.confirmed ? 'Terkonfirmasi' : 'Belum Konfirmasi'}
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => removeVehicleCapacityRule(rule.id)}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 cursor-pointer"
                          title="Hapus aturan kendaraan"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    {rule.notes && (
                      <p className={`text-[11px] ${mutedText}`}>{rule.notes}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAHAP 3: PENGATURAN HARGA                                         */}
      {/* ================================================================= */}
      {step === 3 && (
        <div className="space-y-6">
          {/* Method Selector */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(
              [
                {
                  id: 'automatic' as PricingMethod,
                  title: 'Harga Otomatis',
                  desc: 'Hitung dari komponen biaya + margin keuntungan untuk 1 hingga 100+ peserta.'
                },
                {
                  id: 'manual' as PricingMethod,
                  title: 'Harga Manual',
                  desc: 'Tentukan harga jual tetap secara langsung untuk WNI dan WNA.'
                },
                {
                  id: 'tiered' as PricingMethod,
                  title: 'Harga Bertingkat (Tiered)',
                  desc: 'Atur harga berbeda berdasarkan rentang jumlah peserta (mis. 1–2, 3–5, 6–10 pax).'
                }
              ] as const
            ).map((opt) => {
              const active = pricingConfig.method === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPricingConfig((prev) => ({ ...prev, method: opt.id }))}
                  className={`p-4 rounded-2xl border text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-[#315B4F] bg-[#315B4F]/8'
                      : `${surface} hover:border-neutral-300`
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className={`text-sm font-bold ${active ? 'text-[#315B4F] dark:text-[#D6B16D]' : ''}`}>
                      {opt.title}
                    </span>
                    <div
                      className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                        active ? 'border-[#315B4F] bg-[#315B4F]' : 'border-neutral-300'
                      }`}
                    >
                      {active && <Check className="h-3 w-3 text-white" />}
                    </div>
                  </div>
                  <p className={`text-xs leading-relaxed ${mutedText}`}>{opt.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Method Configuration Card */}
          <div className={`p-5 sm:p-6 rounded-2xl border ${surface} space-y-5`}>
            {/* AUTOMATIC CONFIG */}
            {pricingConfig.method === 'automatic' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-bold">Pengaturan Keuntungan (Harga Otomatis)</h3>
                  <p className={`text-xs mt-0.5 ${mutedText}`}>
                    Rumus: Total Harga Jual = Total Modal + Keuntungan, lalu Harga/Orang = Total Harga Jual ÷ Jumlah Peserta.
                  </p>
                </div>

                {pricingConfig.costComponents.length === 0 && (
                  <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-center justify-between gap-3">
                    <span>Belum ada komponen biaya di Tahap 2. Tambahkan komponen biaya agar harga otomatis dapat dihitung.</span>
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold shrink-0 cursor-pointer"
                    >
                      Ke Tahap 2
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className={labelCls}>Jenis Keuntungan</label>
                    <select
                      value={
                        pricingConfig.marginType === 'percentage' &&
                        pricingConfig.marginCalculationBasis === 'gross_margin_on_selling_price'
                          ? 'percentage_gross'
                          : pricingConfig.marginType
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === 'percentage_gross') {
                          setPricingConfig((prev) => ({
                            ...prev,
                            marginType: 'percentage',
                            marginCalculationBasis: 'gross_margin_on_selling_price'
                          }));
                        } else if (val === 'percentage') {
                          setPricingConfig((prev) => ({
                            ...prev,
                            marginType: 'percentage',
                            marginCalculationBasis: 'markup_on_cost'
                          }));
                        } else {
                          setPricingConfig((prev) => ({
                            ...prev,
                            marginType: val as ServicePricingConfig['marginType']
                          }));
                        }
                      }}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${inputCls}`}
                    >
                      <option value="percentage">Markup Persentase (% dari Modal)</option>
                      <option value="percentage_gross">Gross Margin (% dari Harga Jual)</option>
                      <option value="fixed_per_booking">Nominal Tetap per Booking (Rp)</option>
                      <option value="fixed_per_person">Nominal Tetap per Orang (Rp)</option>
                    </select>
                  </div>

                  <div>
                    <label className={labelCls}>
                      {pricingConfig.marginType === 'percentage'
                        ? pricingConfig.marginCalculationBasis === 'gross_margin_on_selling_price'
                          ? 'Target Gross Margin (% dari Harga Jual)'
                          : 'Persentase Markup (% dari Modal)'
                        : 'Nilai Keuntungan (Rp)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={pricingConfig.marginType === 'percentage' ? 1 : 10000}
                      value={pricingConfig.marginValue}
                      onChange={(e) =>
                        setPricingConfig((prev) => ({ ...prev, marginValue: Math.max(0, Number(e.target.value) || 0) }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm tabular-nums ${inputCls}`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Pembulatan Harga Jual</label>
                    <select
                      value={pricingConfig.roundingStep || 0}
                      onChange={(e) =>
                        setPricingConfig((prev) => ({ ...prev, roundingStep: Number(e.target.value) }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${inputCls}`}
                    >
                      <option value={0}>Tanpa Pembulatan</option>
                      <option value={1000}>Bulatkan ke Rp 1.000</option>
                      <option value={5000}>Bulatkan ke Rp 5.000</option>
                      <option value={10000}>Bulatkan ke Rp 10.000</option>
                    </select>
                  </div>
                </div>
                {pricingConfig.marginType === 'percentage' &&
                  pricingConfig.marginCalculationBasis === 'gross_margin_on_selling_price' && (
                    <p className={`text-xs ${mutedText}`}>
                      Margin dihitung dari <strong>harga jual</strong> (bukan dari modal): Harga Jual = Total Modal ÷ (1 − {pricingConfig.marginValue}%).
                    </p>
                  )}
              </div>
            )}

            {/* MANUAL CONFIG */}
            {pricingConfig.method === 'manual' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold">Pengaturan Harga Manual</h3>
                  <p className={`text-xs mt-0.5 ${mutedText}`}>Masukkan harga jual langsung untuk peserta Domestik (WNI) dan Mancanegara (WNA).</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className={labelCls}>Harga Jual WNI (Rp) *</label>
                    <input
                      type="number"
                      min={0}
                      step={10000}
                      value={pricingConfig.manualPriceWNI}
                      onChange={(e) =>
                        setPricingConfig((prev) => ({
                          ...prev,
                          manualPriceWNI: Math.max(0, Number(e.target.value) || 0)
                        }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm tabular-nums ${inputCls}`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Harga Jual WNA (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      step={10000}
                      value={pricingConfig.manualPriceWNA}
                      onChange={(e) =>
                        setPricingConfig((prev) => ({
                          ...prev,
                          manualPriceWNA: Math.max(0, Number(e.target.value) || 0)
                        }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm tabular-nums ${inputCls}`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Basis Harga</label>
                    <select
                      value={pricingConfig.manualPriceType || 'per_person'}
                      onChange={(e) =>
                        setPricingConfig((prev) => ({
                          ...prev,
                          manualPriceType: e.target.value as 'per_person' | 'per_group'
                        }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${inputCls}`}
                    >
                      <option value="per_person">Per Orang (dikalikan jumlah peserta)</option>
                      <option value="per_group">Per Grup / Per Booking (harga tetap rombongan)</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* TIERED CONFIG */}
            {pricingConfig.method === 'tiered' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold">Rentang Harga Bertingkat (Tiered Pricing)</h3>
                    <p className={`text-xs mt-0.5 ${mutedText}`}>
                      Pastikan rentang jumlah peserta tidak tumpang tindih (contoh: 1–2, 3–5, 6–10, 11–100).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addTierRule}
                    className="px-3.5 py-2 rounded-xl bg-[#315B4F] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer self-start"
                  >
                    <Plus className="h-3.5 w-3.5" /> Tambah Rentang
                  </button>
                </div>

                <div className="space-y-2.5">
                  {pricingConfig.tiers.map((tier) => (
                    <div key={tier.id} className={`p-3.5 rounded-xl border ${subtleSurface} grid grid-cols-2 md:grid-cols-12 gap-3 items-end`}>
                      <div className="md:col-span-2">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Min Pax</label>
                        <input
                          type="number"
                          min={1}
                          value={tier.minPax}
                          onChange={(e) => updateTierRule(tier.id, { minPax: Math.max(1, Number(e.target.value) || 1) })}
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Max Pax</label>
                        <input
                          type="number"
                          min={tier.minPax}
                          value={tier.maxPax}
                          onChange={(e) => updateTierRule(tier.id, { maxPax: Math.max(1, Number(e.target.value) || 1) })}
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Harga WNI (Rp)</label>
                        <input
                          type="number"
                          min={0}
                          step={10000}
                          value={tier.pricePerPaxWNI}
                          onChange={(e) => updateTierRule(tier.id, { pricePerPaxWNI: Math.max(0, Number(e.target.value) || 0) })}
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Harga WNA (Rp)</label>
                        <input
                          type="number"
                          min={0}
                          step={10000}
                          value={tier.pricePerPaxWNA}
                          onChange={(e) => updateTierRule(tier.id, { pricePerPaxWNA: Math.max(0, Number(e.target.value) || 0) })}
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div className="col-span-2 flex items-center justify-end gap-1.5">
                        <select
                          value={tier.pricingMode || 'per_person'}
                          onChange={(e) => updateTierRule(tier.id, { pricingMode: e.target.value as 'per_person' | 'per_group' })}
                          className={`px-2 py-1.5 rounded-lg border text-[11px] ${inputCls}`}
                        >
                          <option value="per_person">/ Orang</option>
                          <option value="per_group">/ Grup</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => removeTierRule(tier.id)}
                          className="p-1.5 text-neutral-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Real-time validation alerts */}
            {!pricingValidation.valid && (
              <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 space-y-1 text-xs">
                {pricingValidation.errors.map((err, i) => (
                  <p key={i} className="flex items-center gap-1.5 font-medium">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{err}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* High Season Surcharge Rules Card (100% Editable by Admin) */}
          <div className={`p-5 sm:p-6 rounded-2xl border ${surface} space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-amber-500" />
                  Pengaturan High Season (Tambahan per Peserta)
                </h3>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  Rumus: <strong>Harga Akhir = (Biaya Dasar × (1 + Markup%)) + (Tambahan High Season × Jumlah Peserta)</strong>. Tambahan diterapkan setelah markup dan tidak pernah digandakan.
                </p>
              </div>
              <button
                type="button"
                onClick={addHighSeasonRule}
                className="px-3.5 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah Periode High Season
              </button>
            </div>

            {(pricingConfig.highSeasonRules || []).length === 0 ? (
              <div className={`p-4 rounded-xl border border-dashed text-center text-xs ${mutedText}`}>
                Belum ada periode High Season. Di luar periode High Season, sistem otomatis menggunakan harga normal.
              </div>
            ) : (
              <div className="space-y-2.5">
                {(pricingConfig.highSeasonRules || []).map((rule) => (
                  <div
                    key={rule.id}
                    className={`p-3.5 rounded-xl border grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end ${subtleSurface}`}
                  >
                    <div className="md:col-span-3">
                      <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Label Periode</label>
                      <input
                        type="text"
                        value={rule.label}
                        onChange={(e) => updateHighSeasonRule(rule.id, { label: e.target.value })}
                        placeholder="High Season Nataru"
                        className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Tanggal Mulai</label>
                      <input
                        type="date"
                        value={rule.startDate}
                        onChange={(e) => updateHighSeasonRule(rule.id, { startDate: e.target.value })}
                        className={`w-full px-2.5 py-2 rounded-lg border text-xs tabular-nums ${inputCls}`}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Tanggal Akhir</label>
                      <input
                        type="date"
                        value={rule.endDate}
                        onChange={(e) => updateHighSeasonRule(rule.id, { endDate: e.target.value })}
                        className={`w-full px-2.5 py-2 rounded-lg border text-xs tabular-nums ${inputCls}`}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="text-[11px] font-semibold text-neutral-500 block mb-1">+ WNI / Peserta (Rp)</label>
                      <input
                        type="number"
                        min={0}
                        step={5000}
                        value={rule.surchargePerPaxWNI}
                        onChange={(e) =>
                          updateHighSeasonRule(rule.id, {
                            surchargePerPaxWNI: Math.max(0, Number(e.target.value) || 0)
                          })
                        }
                        className={`w-full px-2.5 py-2 rounded-lg border text-xs tabular-nums ${inputCls}`}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="text-[11px] font-semibold text-neutral-500 block mb-1">+ WNA / Peserta (Rp)</label>
                      <input
                        type="number"
                        min={0}
                        step={5000}
                        value={rule.surchargePerPaxWNA}
                        onChange={(e) =>
                          updateHighSeasonRule(rule.id, {
                            surchargePerPaxWNA: Math.max(0, Number(e.target.value) || 0)
                          })
                        }
                        className={`w-full px-2.5 py-2 rounded-lg border text-xs tabular-nums ${inputCls}`}
                      />
                    </div>
                    <div className="md:col-span-1 flex items-center justify-end gap-1.5 pb-1">
                      <input
                        type="checkbox"
                        checked={rule.active !== false}
                        onChange={(e) => updateHighSeasonRule(rule.id, { active: e.target.checked })}
                        title="Aktif / Nonaktif"
                        className="rounded border-neutral-300 text-[#315B4F] focus:ring-[#315B4F]"
                      />
                      <button
                        type="button"
                        onClick={() => removeHighSeasonRule(rule.id)}
                        className="p-1.5 text-neutral-400 hover:text-rose-600 cursor-pointer"
                        title="Hapus periode High Season"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Interactive Quick Check */}
          <div className={`p-5 rounded-2xl border ${surface} space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold">Cek Harga Cepat</h4>
                <p className={`text-xs ${mutedText}`}>Uji hasil perhitungan harga jual untuk jumlah peserta tertentu.</p>
              </div>
              <div className="flex items-center gap-2">
                <div className={`inline-flex rounded-lg p-0.5 border ${isDark ? 'border-neutral-700 bg-neutral-950' : 'border-neutral-200 bg-neutral-100'}`}>
                  {(['WNI', 'WNA'] as const).map((nat) => (
                    <button
                      key={nat}
                      type="button"
                      onClick={() => {
                        setQuickCheckNat(nat);
                        setQuickCheckVehicleId('');
                      }}
                      className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                        quickCheckNat === nat ? 'bg-[#315B4F] text-white' : mutedText
                      }`}
                    >
                      {nat}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className={`text-xs ${mutedText}`}>Peserta:</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={quickCheckPax}
                    onChange={(e) => {
                      setQuickCheckPax(Math.max(1, Math.min(100, Number(e.target.value) || 1)));
                      setQuickCheckVehicleId('');
                    }}
                    className={`w-16 px-2.5 py-1 rounded-lg border text-xs font-semibold text-center tabular-nums ${inputCls}`}
                  />
                </div>
              </div>
            </div>

            {quickCheckResult.availableVehicleOptions && quickCheckResult.availableVehicleOptions.length > 1 && (
              <div className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${isDark ? 'border-slate-700 bg-slate-900/60' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex items-center gap-2 text-xs">
                  <Info className="h-4 w-4 shrink-0 text-[#315B4F] dark:text-[#D6B16D]" />
                  <span>
                    Tersedia <strong>{quickCheckResult.availableVehicleOptions.length} pilihan kendaraan alternatif</strong> untuk {quickCheckNat} {quickCheckPax} peserta. Pilih kendaraan untuk melihat harga:
                  </span>
                </div>
                <select
                  value={quickCheckResult.selectedVehicleRuleId || ''}
                  onChange={(e) => setQuickCheckVehicleId(e.target.value)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${inputCls}`}
                >
                  <option value="">-- Pilih Kendaraan --</option>
                  {quickCheckResult.availableVehicleOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.name} ({opt.minPax}–{opt.maxPax} pax · Biaya {formatIDR(opt.costPerVehicleIDR)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className={`p-3.5 rounded-xl border ${subtleSurface}`}>
                <p className={`text-[11px] ${mutedText}`}>Total Modal</p>
                <p className="text-base font-bold tabular-nums mt-0.5">
                  {quickCheckResult.requiresVehicleSelection ? 'Pilih kendaraan' : formatIDR(quickCheckResult.totalModalIDR)}
                </p>
                <p className={`text-[11px] ${mutedText} mt-0.5`}>{quickCheckResult.vehicleUnitsSummary}</p>
              </div>
              <div className={`p-3.5 rounded-xl border ${subtleSurface}`}>
                <p className={`text-[11px] ${mutedText}`}>Estimasi Keuntungan</p>
                <p className="text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {quickCheckResult.requiresVehicleSelection ? '—' : formatIDR(quickCheckResult.profitIDR)}
                </p>
                <p className={`text-[11px] ${mutedText} mt-0.5`}>
                  {quickCheckResult.requiresVehicleSelection
                    ? 'Menunggu pilihan kendaraan'
                    : `Markup ${quickCheckResult.totalModalIDR > 0 ? Math.round((quickCheckResult.profitIDR / quickCheckResult.totalModalIDR) * 1000) / 10 : 0}% · Margin ${quickCheckResult.profitPercentageActual}%`}
                </p>
              </div>
              <div className={`p-3.5 rounded-xl border ${subtleSurface}`}>
                <p className={`text-[11px] ${mutedText}`}>Harga Jual / Orang</p>
                <p className="text-base font-bold tabular-nums text-[#315B4F] dark:text-[#D6B16D] mt-0.5">
                  {quickCheckResult.requiresVehicleSelection ? '—' : formatIDR(quickCheckResult.pricePerPersonIDR)}
                </p>
                <p className={`text-[11px] ${mutedText} mt-0.5`}>{quickCheckNat} · {quickCheckPax} pax</p>
              </div>
              <div className={`p-3.5 rounded-xl border ${subtleSurface}`}>
                <p className={`text-[11px] ${mutedText}`}>Total Rombongan</p>
                <p className="text-base font-bold tabular-nums mt-0.5">
                  {quickCheckResult.requiresVehicleSelection ? '—' : formatIDR(quickCheckResult.totalSellingIDR)}
                </p>
                <p className={`text-[11px] ${mutedText} mt-0.5`}>Nominal dibayar tamu</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAHAP 4: PREVIEW & PUBLIKASI (SIMULASI 1 - 100 PAX)               */}
      {/* ================================================================= */}
      {step === 4 && (
        <div className="space-y-6">
          {/* Product Card Preview + Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Frontend Preview Card */}
            <div className={`rounded-2xl border overflow-hidden ${surface}`}>
              <div className="aspect-[16/10] bg-neutral-100 dark:bg-neutral-800 relative overflow-hidden flex items-center justify-center">
                {image ? (
                  <img src={image} alt={name} className="w-full h-full object-cover" />
                ) : (
                  <div className="text-center p-4 space-y-1.5">
                    <ImageIcon className="h-7 w-7 mx-auto text-neutral-400" />
                    <p className={`text-[11px] font-medium ${mutedText}`}>Belum ada foto destinasi</p>
                    <p className="text-[10px] text-amber-600">Unggah foto asli di Tahap 1</p>
                  </div>
                )}
              </div>
              <div className="p-4 space-y-2.5">
                <p className={`text-xs font-medium ${mutedText}`}>
                  {category}{subcategory ? ` · ${subcategory}` : ''} · {formatTourDuration(durationDays, durationNights)}
                </p>
                <h4 className="text-sm font-bold leading-snug">{name || 'Tanpa Nama'}</h4>
                <p className={`text-xs line-clamp-2 ${mutedText}`}>{description || 'Belum ada deskripsi.'}</p>
                <div className={`pt-3 border-t ${isDark ? 'border-neutral-800' : 'border-neutral-100'} flex items-baseline justify-between`}>
                  <div>
                    <span className={`text-[11px] block ${mutedText}`}>Mulai dari (WNI)</span>
                    <span className="text-base font-bold text-[#315B4F] dark:text-[#D6B16D] tabular-nums">
                      {startingWni.vehicleConflict ? 'Menunggu Konfirmasi' : formatIDR(startingWni.pricePerPersonIDR)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className={`text-[11px] block ${mutedText}`}>WNA</span>
                    <span className="text-xs font-semibold tabular-nums">
                      {startingWna.vehicleConflict ? 'Menunggu Konfirmasi' : formatIDR(startingWna.pricePerPersonIDR)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Summary Checklist */}
            <div className={`lg:col-span-2 p-5 sm:p-6 rounded-2xl border ${surface} flex flex-col justify-between space-y-4`}>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    {publishReadiness.valid ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="h-5 w-5 text-amber-500" />
                    )}
                    <h3 className="text-sm font-bold">
                      {publishReadiness.valid
                        ? 'Checklist Siap Publikasi Terpenuhi'
                        : 'Status Draft — Masih Ada Item yang Wajib Dilengkapi Sebelum Publikasi'}
                    </h3>
                  </div>
                  {serviceKind === 'private-tour' && onPreviewTour && (
                    <button
                      type="button"
                      onClick={() => onPreviewTour(buildDraftTourObject('draft'))}
                      className="px-3.5 py-2 rounded-xl border border-[#315B4F]/40 text-[#315B4F] dark:text-[#D6B16D] dark:border-[#D6B16D]/40 hover:bg-[#315B4F]/10 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview Halaman Publik</span>
                    </button>
                  )}
                </div>

                {/* Publish Readiness Checklist */}
                <div className={`p-3.5 rounded-xl border ${subtleSurface} space-y-1.5`}>
                  {publishReadiness.checks.map((chk) => (
                    <div key={chk.key} className="flex items-start gap-2 text-xs">
                      {chk.passed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <span className={chk.passed ? 'font-medium' : 'font-semibold text-amber-700 dark:text-amber-300'}>
                          {chk.label}
                        </span>
                        {chk.detail && (
                          <span className={`block text-[11px] ${mutedText}`}>{chk.detail}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className={`p-3 rounded-xl border ${subtleSurface}`}>
                    <p className={`text-[11px] ${mutedText}`}>Metode Harga</p>
                    <p className="text-xs font-bold mt-0.5">
                      {pricingConfig.method === 'automatic'
                        ? `Otomatis (${pricingConfig.marginValue}%)`
                        : pricingConfig.method === 'tiered'
                          ? 'Bertingkat'
                          : 'Manual'}
                    </p>
                  </div>
                  <div className={`p-3 rounded-xl border ${subtleSurface}`}>
                    <p className={`text-[11px] ${mutedText}`}>Komponen Biaya</p>
                    <p className="text-xs font-bold tabular-nums mt-0.5">
                      {pricingConfig.costComponents.length} item
                      {(pricingConfig.vehicleCapacityRules || []).length > 0
                        ? ` + ${(pricingConfig.vehicleCapacityRules || []).length} armada`
                        : ''}
                    </p>
                  </div>
                  <div className={`p-3 rounded-xl border ${subtleSurface}`}>
                    <p className={`text-[11px] ${mutedText}`}>Agenda Itinerary</p>
                    <p className="text-xs font-bold tabular-nums mt-0.5">{itinerary.filter((i) => i.title.trim()).length} agenda</p>
                  </div>
                  <div className={`p-3 rounded-xl border ${subtleSurface}`}>
                    <p className={`text-[11px] ${mutedText}`}>Lokasi</p>
                    <p className="text-xs font-bold truncate mt-0.5">{location || '-'}</p>
                  </div>
                </div>

                {/* Explicit Legacy-to-Dynamic Preview & Confirmation Box */}
                {isLegacyProduct && convertLegacyToDynamic && (
                  <div className={`p-4 rounded-xl border space-y-3 ${isDark ? 'border-[#D6B16D]/40 bg-[#D6B16D]/10' : 'border-[#315B4F]/30 bg-[#315B4F]/5'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[#315B4F] dark:text-[#D6B16D]">
                        Perbandingan Sebelum &amp; Sesudah Konversi Harga Dinamis
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className={`p-3 rounded-lg border ${subtleSurface}`}>
                        <span className={`text-[11px] block ${mutedText}`}>Tarif Lama (Statis)</span>
                        <p className="font-semibold tabular-nums mt-1">WNI: {formatIDR(legacySnapshotWni)} / pax</p>
                        <p className={`tabular-nums ${mutedText}`}>WNA: {formatIDR(legacySnapshotWna)} / pax</p>
                      </div>
                      <div className={`p-3 rounded-lg border ${subtleSurface}`}>
                        <span className={`text-[11px] block ${mutedText}`}>Tarif Baru (Dinamis · 1 Pax)</span>
                        <p className="font-bold text-[#315B4F] dark:text-[#D6B16D] tabular-nums mt-1">
                          WNI: {formatIDR(startingWni.pricePerPersonIDR)} / pax
                        </p>
                        <p className={`tabular-nums ${mutedText}`}>
                          WNA: {formatIDR(startingWna.pricePerPersonIDR)} / pax
                        </p>
                      </div>
                    </div>
                    <label className="flex items-start gap-2 text-xs cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={legacyConversionConfirmed}
                        onChange={(e) => setLegacyConversionConfirmed(e.target.checked)}
                        className="mt-0.5 rounded border-neutral-300 text-[#315B4F] focus:ring-[#315B4F]"
                      />
                      <span>
                        Saya mengonfirmasi konversi produk ini dari tarif statis lama ke sistem harga dinamis. Riwayat booking yang sudah ada tetap terkunci dan tidak berubah.
                      </span>
                    </label>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => handleSave('draft')}
                  disabled={saving}
                  className={`px-4 py-2.5 rounded-xl border text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                      : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  Simpan sebagai Draft
                </button>
                <button
                  type="button"
                  onClick={() => handleSave('published')}
                  disabled={saving || (serviceKind === 'private-tour' && !publishReadiness.valid)}
                  className="px-5 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  title={!publishReadiness.valid ? 'Lengkapi foto asli dan konfirmasi rentang kendaraan sebelum publikasi' : 'Publikasikan'}
                >
                  <Sparkles className="h-4 w-4 text-[#D6B16D]" />
                  <span>{saving ? 'Menyimpan...' : isEdit ? 'Simpan Perubahan & Publikasikan' : 'Publikasikan Servis'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Full Automatic Pricing Simulation Table */}
          <div className={`rounded-2xl border ${surface} overflow-hidden`}>
            <div className={`p-5 border-b ${isDark ? 'border-neutral-800' : 'border-neutral-200'} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
              <div>
                <h3 className="text-sm font-bold">Simulasi Harga &amp; Profit (Normal vs High Season)</h3>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  Menampilkan total biaya operasional, markup ({pricingConfig.marginValue}%), tambahan High Season, kebutuhan kendaraan &amp; Jeep, harga/peserta, dan estimasi keuntungan.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className={`inline-flex rounded-lg p-0.5 border ${isDark ? 'border-neutral-700 bg-neutral-950' : 'border-neutral-200 bg-neutral-100'}`}>
                  {(['WNI', 'WNA'] as const).map((nat) => (
                    <button
                      key={nat}
                      type="button"
                      onClick={() => setPreviewNat(nat)}
                      className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                        previewNat === nat ? 'bg-[#315B4F] text-white' : mutedText
                      }`}
                    >
                      {nat === 'WNI' ? 'Domestik (WNI)' : 'Mancanegara (WNA)'}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={simDepartureDate}
                    onChange={(e) => setSimDepartureDate(e.target.value)}
                    title="Uji tanggal Normal atau High Season (mis. 2026-12-28)"
                    className={`px-2.5 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                  />
                  {simDepartureDate ? (
                    <button
                      type="button"
                      onClick={() => setSimDepartureDate('')}
                      className="text-[11px] text-[#315B4F] dark:text-[#D6B16D] font-semibold hover:underline cursor-pointer"
                    >
                      Normal
                    </button>
                  ) : (
                    (pricingConfig.highSeasonRules || []).length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSimDepartureDate(pricingConfig.highSeasonRules![0].startDate || '2026-12-25')}
                        className="text-[11px] text-amber-600 font-semibold hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Uji High Season
                      </button>
                    )
                  )}
                </div>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={customSimPax}
                  onChange={(e) => setCustomSimPax(e.target.value)}
                  placeholder="+ Cek pax..."
                  className={`w-28 px-3 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={`border-b text-[11px] font-semibold ${isDark ? 'border-neutral-800 bg-neutral-950/60 text-neutral-400' : 'border-neutral-200 bg-neutral-50 text-neutral-500'}`}>
                    <th className="py-3 px-4">Peserta</th>
                    <th className="py-3 px-4">Kendaraan &amp; Jeep</th>
                    <th className="py-3 px-4 text-right">Biaya Operasional</th>
                    <th className="py-3 px-4 text-right">Markup</th>
                    <th className="py-3 px-4 text-right">High Season</th>
                    <th className="py-3 px-4 text-right">Harga / Peserta</th>
                    <th className="py-3 px-4 text-right">Total Harga Jual</th>
                    <th className="py-3 px-4 text-right">Est. Keuntungan</th>
                  </tr>
                </thead>
                <tbody className={`divide-y text-xs ${isDark ? 'divide-neutral-800' : 'divide-neutral-100'}`}>
                  {simulationRows.map((row) => {
                    const rowSelectionKey = `${previewNat}-${row.pax}`;
                    const hasMultipleOptions = Boolean(row.availableVehicleOptions && row.availableVehicleOptions.length > 1);
                    return (
                      <tr
                        key={row.pax}
                        className={
                          row.vehicleConflict
                            ? isDark
                              ? 'bg-amber-950/20'
                              : 'bg-amber-50/70'
                            : row.requiresVehicleSelection
                              ? isDark
                                ? 'bg-slate-900/40'
                                : 'bg-slate-50/70'
                              : isDark
                                ? 'hover:bg-neutral-800/40'
                                : 'hover:bg-neutral-50/80'
                        }
                      >
                        <td className="py-2.5 px-4 font-semibold tabular-nums">{row.pax} Orang</td>
                        {row.vehicleConflict ? (
                          <td colSpan={7} className="py-2.5 px-4 text-amber-700 dark:text-amber-300 font-medium">
                            {row.vehicleConflict}
                          </td>
                        ) : (
                          <>
                            <td className={`py-2.5 px-4 ${mutedText}`}>
                              {hasMultipleOptions ? (
                                <div className="space-y-1">
                                  <select
                                    value={row.selectedVehicleRuleId || simSelectedVehicles[rowSelectionKey] || ''}
                                    onChange={(e) =>
                                      setSimSelectedVehicles((prev) => ({
                                        ...prev,
                                        [rowSelectionKey]: e.target.value
                                      }))
                                    }
                                    className={`w-full max-w-[220px] px-2 py-1 rounded-lg border text-[11px] font-semibold ${inputCls}`}
                                  >
                                    <option value="">Pilih kendaraan alternatif...</option>
                                    {row.availableVehicleOptions!.map((opt) => (
                                      <option key={opt.id} value={opt.id}>
                                        {opt.name} ({opt.minPax}–{opt.maxPax} pax)
                                      </option>
                                    ))}
                                  </select>
                                  {!row.requiresVehicleSelection && (
                                    <p className={`text-[10px] ${mutedText}`}>{row.vehicleUnitsSummary}</p>
                                  )}
                                </div>
                              ) : (
                                <>
                                  {row.vehicleUnitsSummary}
                                  {row.isVehicleRangeConfirmed === false && (
                                    <span className="ml-1.5 text-[10px] font-semibold text-amber-600">(Belum Konfirmasi)</span>
                                  )}
                                </>
                              )}
                            </td>
                            {row.requiresVehicleSelection ? (
                              <td colSpan={6} className={`py-2.5 px-4 text-[11px] ${mutedText}`}>
                                Pilihan kendaraan alternatif ({row.availableVehicleOptions!.map((o) => o.name).join(' / ')}) — pilih kendaraan pada dropdown untuk menghitung harga &amp; keuntungan.
                              </td>
                            ) : (
                              <>
                                <td className="py-2.5 px-4 text-right tabular-nums">{formatIDR(row.totalModalIDR)}</td>
                                <td className="py-2.5 px-4 text-right tabular-nums">{formatIDR(row.markupAmountIDR || 0)}</td>
                                <td className="py-2.5 px-4 text-right tabular-nums">
                                  {row.highSeasonApplied ? (
                                    <span className="text-amber-700 dark:text-amber-300 font-semibold">
                                      +{formatIDR(row.highSeasonSurchargeTotalIDR || 0)}
                                    </span>
                                  ) : (
                                    <span className={mutedText}>Normal</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 text-right tabular-nums font-bold text-[#315B4F] dark:text-[#D6B16D]">
                                  {formatIDR(row.pricePerPersonIDR)}
                                </td>
                                <td className="py-2.5 px-4 text-right tabular-nums font-semibold">
                                  {formatIDR(row.totalSellingIDR)}
                                </td>
                                <td className="py-2.5 px-4 text-right tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                                  {formatIDR(row.profitIDR)} ({row.profitPercentageActual}%)
                                </td>
                              </>
                            )}
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Wizard Navigation Bar */}
      <div className={`p-4 rounded-2xl border ${surface} flex items-center justify-between`}>
        <button
          type="button"
          onClick={() => (step > 1 ? goToStep((step - 1) as 1 | 2 | 3 | 4) : onCancel())}
          className={`px-4 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
            isDark
              ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
              : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
          }`}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{step > 1 ? 'Tahap Sebelumnya' : 'Batal'}</span>
        </button>

        <span className={`text-xs font-medium ${mutedText}`}>
          Tahap {step} dari 4
        </span>

        {step < 4 ? (
          <button
            type="button"
            onClick={() => goToStep((step + 1) as 1 | 2 | 3 | 4)}
            className="px-5 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <span>Lanjutkan</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => handleSave('published')}
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{saving ? 'Menyimpan...' : 'Publikasikan Servis'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
