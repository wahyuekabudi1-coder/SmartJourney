// ==============================================================================
// SMART JOURNEY — CANONICAL PRODUCTION PRODUCT SEED
// Product: TS – 1D Bromo Sunrise Amazing Tour
//
// Strictly follows the exact real product specification:
// - Exact name including "TS" prefix
// - Stored initially as status: "draft" (NOT published, sales NOT active)
// - ZERO fake image URLs, ZERO AI illustrations, ZERO placeholder fallbacks
// - Exact 3 highlights, 11 Day 1 itinerary entries, Include/Exclude, 6 FAQs
// - Separated cost components + raw vehicle capacity rules (confirmed: false)
//   so overlapping ranges are explicitly surfaced and NEVER silently guessed
// - 30% markup on cost + High Season 2026-12-25..2027-01-05 (WNI 60k / WNA 100k)
// ==============================================================================

import type { TourEntity } from '../repositories/tours.repository';
import type { ServicePricingConfig } from '../../../src/utils/servicePricingEngine';

export const TS_BROMO_TARGET_DB = 'smartjourney_production';
export const TS_BROMO_COLLECTION = 'tours';
export const TS_BROMO_TOUR_ID = 'tour-ts-1d-bromo-sunrise-amazing-tour';
export const TS_BROMO_TOUR_SLUG = 'ts-1d-bromo-sunrise-amazing-tour';
export const TS_BROMO_TOUR_NAME = 'TS – 1D Bromo Sunrise Amazing Tour';

export const TS_BROMO_GALLERY_CHECKLIST: string[] = [
  'Golden Sunrise Gunung Bromo',
  'Panorama Sunrise Point',
  'Bukit Widodaren',
  'Kawah Bromo',
  'Pasir Berbisik',
];

export const TS_BROMO_HIGHLIGHTS: string[] = [
  'Bromo Golden Sunrise — Nikmati matahari terbit dari kawasan Sunrise Point dengan panorama pegunungan yang menakjubkan.',
  'Explore Widodaren & Bromo Crater — Jelajahi keindahan Bukit Widodaren dan Kawah Bromo menggunakan Jeep 4WD.',
  'Bromo Desert Adventure — Nikmati pengalaman menjelajahi Pasir Berbisik dan mengabadikan momen dengan latar alam khas Gunung Bromo.',
];

export const TS_BROMO_ITINERARY: string[] = [
  'Day 1: Bromo Sunrise Amazing Tour | 23:30 | Penjemputan peserta |',
  'Day 1: Bromo Sunrise Amazing Tour | 02:45 | Tiba di Jeep Pool dan berganti dari kendaraan reguler ke Jeep 4WD |',
  'Day 1: Bromo Sunrise Amazing Tour | 03:15–04:15 | Tiba di kawasan Sunrise Point dan menunggu di kafe sekitar |',
  'Day 1: Bromo Sunrise Amazing Tour | 05:00–06:30 | Menikmati Golden Sunrise |',
  'Day 1: Bromo Sunrise Amazing Tour | 06:30 | Menuju Bukit Widodaren dan sesi foto |',
  'Day 1: Bromo Sunrise Amazing Tour | 07:00–09:00 | Mengunjungi Kawah Bromo |',
  'Day 1: Bromo Sunrise Amazing Tour | 09:00–09:30 | Mengunjungi Pasir Berbisik dan sesi foto |',
  'Day 1: Bromo Sunrise Amazing Tour | 09:30–11:00 | Kembali ke Jeep Pool |',
  'Day 1: Bromo Sunrise Amazing Tour | 11:00 | Berganti dari Jeep ke kendaraan reguler |',
  'Day 1: Bromo Sunrise Amazing Tour | 11:30 | Bersih-bersih dan persiapan pulang |',
  'Day 1: Bromo Sunrise Amazing Tour | Setelah 11:30 | Perjalanan kembali ke titik pengantaran |',
];

export const TS_BROMO_INCLUDES: string[] = [
  'Transportasi ber-AC',
  'Driver berpengalaman',
  'Tiket masuk objek wisata',
  'Jeep 4WD',
];

export const TS_BROMO_EXCLUDES: string[] = [
  'Pengeluaran pribadi',
  'Tips driver atau guide (opsional)',
  'Biaya naik kuda',
];

export const TS_BROMO_FAQ: Array<{ question: string; answer: string }> = [
  {
    question: 'Apa saja yang harus dibawa saat mengikuti tour?',
    answer:
      'Disarankan membawa jaket tebal, sepatu tertutup yang nyaman untuk berjalan di area berpasir, masker atau syal penutup wajah dari debu vulkanik, kacamata hitam, obat-obatan pribadi, serta kamera atau ponsel dengan daya penuh.',
  },
  {
    question: 'Apakah peserta perlu membawa jaket?',
    answer:
      'Ya, sangat dianjurkan membawa jaket tebal atau pakaian hangat berlapis karena suhu dini hari di kawasan Sunrise Point Gunung Bromo cukup dingin, terutama menjelang matahari terbit.',
  },
  {
    question: 'Apakah tour cocok untuk anak-anak?',
    answer:
      'Tour ini dapat diikuti oleh keluarga bersama anak-anak dengan pendampingan orang tua. Orang tua diharapkan memperhatikan waktu penjemputan dini hari (23:30), suhu udara dingin di kawasan Bromo, serta kondisi jalan menanjak menuju area kawah.',
  },
  {
    question: 'Apakah tersedia toilet?',
    answer:
      'Tersedia toilet umum di sekitar area Jeep Pool, kafe di kawasan Sunrise Point, serta area parkir Jeep menuju Kawah Bromo. Sebagian fasilitas toilet umum mungkin dikenakan biaya pemakaian terpisah secara mandiri.',
  },
  {
    question: 'Apakah tersedia fasilitas naik kuda?',
    answer:
      'Layanan sewa kuda dari penduduk lokal umumnya tersedia di sekitar area parkir Jeep menuju tangga Kawah Bromo. Layanan ini bersifat opsional dan biayanya tidak termasuk dalam paket tour.',
  },
  {
    question: 'Bagaimana jika cuaca buruk atau sunrise tidak terlihat?',
    answer:
      'Visibilitas matahari terbit di Gunung Bromo sangat bergantung pada kondisi cuaca alam pada hari keberangkatan sehingga tidak dapat dijamin sepenuhnya. Apabila cuaca berkabut atau hujan, jadwal perjalanan akan tetap disesuaikan dengan kondisi keselamatan setempat dan arahan petugas kawasan.',
  },
];

export function buildTsBromoPricingConfig(): ServicePricingConfig {
  return {
    method: 'automatic',
    manualPriceWNI: 0,
    manualPriceWNA: 0,
    manualPriceType: 'per_person',
    supportsWNA: true,
    maxPax: 22,
    isPricingDraft: true,
    marginType: 'percentage',
    marginCalculationBasis: 'markup_on_cost',
    marginValue: 30,
    roundingStep: 0,
    tiers: [],
    // Separated operational cost components (100% editable by Admin)
    costComponents: [
      {
        id: 'ts-bromo-jeep-wni',
        name: 'Jeep 4WD (WNI)',
        amount: 600000,
        unitType: 'by_capacity',
        capacity: 5,
        quantity: 1,
        participantCategory: 'WNI',
        notes: 'Kapasitas maksimal 5 peserta per Jeep (WNI). Penambahan unit otomatis jika melebihi 5 peserta.',
      },
      {
        id: 'ts-bromo-jeep-wna',
        name: 'Jeep 4WD (WNA)',
        amount: 600000,
        unitType: 'by_capacity',
        capacity: 4,
        quantity: 1,
        participantCategory: 'WNA',
        notes: 'Kapasitas maksimal 4 peserta per Jeep (WNA). Penambahan unit otomatis jika melebihi 4 peserta.',
      },
      {
        id: 'ts-bromo-ticket-wni',
        name: 'Tiket Masuk Wisata (WNI)',
        amount: 79000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNI',
        notes: 'Tiket masuk kawasan Gunung Bromo untuk peserta WNI.',
      },
      {
        id: 'ts-bromo-ticket-wna',
        name: 'Tiket Masuk Wisata (WNA)',
        amount: 255000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNA',
        notes: 'Tiket masuk kawasan Gunung Bromo untuk peserta WNA.',
      },
      {
        id: 'ts-bromo-village-wni',
        name: 'Kontribusi Desa (WNI)',
        amount: 25000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNI',
        notes: 'Kontribusi desa setempat per peserta WNI.',
      },
      {
        id: 'ts-bromo-village-wna',
        name: 'Kontribusi Desa (WNA)',
        amount: 35000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNA',
        notes: 'Kontribusi desa setempat per peserta WNA.',
      },
      {
        id: 'ts-bromo-toll',
        name: 'Biaya Tol Pulang-Pergi',
        amount: 200000,
        unitType: 'per_booking',
        quantity: 1,
        participantCategory: 'all',
        notes: 'Biaya tol pulang-pergi per booking (tetap).',
      },
    ],
    // Raw vehicle capacity rules from specification — intentionally marked confirmed: false
    // because several ranges overlap and require explicit Admin confirmation before publishing.
    vehicleCapacityRules: [
      {
        id: 'ts-bromo-veh-small-all',
        name: 'Transportasi Reguler (Kelompok Kecil)',
        participantCategory: 'all',
        minPax: 1,
        maxPax: 5,
        costPerVehicleIDR: 930000,
        confirmed: false,
        notes: 'Kelompok kecil 1–5 peserta. Harap konfirmasi batas rentang agar tidak tumpang tindih dengan kendaraan besar.',
      },
      {
        id: 'ts-bromo-veh-wni-hiace',
        name: 'Hiace (Kelompok Besar WNI)',
        participantCategory: 'WNI',
        minPax: 1,
        maxPax: 14,
        costPerVehicleIDR: 1300000,
        confirmed: false,
        notes: 'Rentang awal 1–14 peserta tumpang tindih dengan Transportasi Reguler (1–5) dan Kendaraan Kapasitas Besar (12–20). Wajib dikonfirmasi Admin.',
      },
      {
        id: 'ts-bromo-veh-wni-large',
        name: 'Kendaraan Kapasitas Besar (WNI)',
        participantCategory: 'WNI',
        minPax: 12,
        maxPax: 20,
        costPerVehicleIDR: 1600000,
        confirmed: false,
        notes: 'Rentang awal 12–20 peserta tumpang tindih dengan Hiace (1–14). Wajib dikonfirmasi Admin.',
      },
      {
        id: 'ts-bromo-veh-wna-large',
        name: 'Transportasi Kelompok Besar (WNA)',
        participantCategory: 'WNA',
        minPax: 6,
        maxPax: 12,
        costPerVehicleIDR: 1300000,
        confirmed: false,
        notes: 'Rentang 6–12 peserta WNA. Tumpang tindih dengan aturan Maksimal 22 peserta WNA jika batas minimal belum ditentukan.',
      },
      {
        id: 'ts-bromo-veh-wna-xlarge',
        name: 'Transportasi Kapasitas Besar (WNA)',
        participantCategory: 'WNA',
        minPax: 1,
        maxPax: 22,
        costPerVehicleIDR: 1600000,
        confirmed: false,
        notes: 'Spesifikasi awal hanya mencantumkan maksimal 22 peserta (batas minimal belum ditentukan). Wajib dikonfirmasi Admin (mis. 13–22 peserta).',
      },
    ],
    // Initial High Season configuration (100% editable by Admin)
    highSeasonRules: [
      {
        id: 'ts-bromo-hs-nataru-2026-2027',
        label: 'High Season Nataru 2026/2027',
        startDate: '2026-12-25',
        endDate: '2027-01-05',
        surchargePerPaxWNI: 60000,
        surchargePerPaxWNA: 100000,
        active: true,
      },
    ],
  };
}

export function buildTsBromoTourSeed(nowIso = new Date().toISOString()): TourEntity {
  return {
    id: TS_BROMO_TOUR_ID,
    slug: TS_BROMO_TOUR_SLUG,
    name: TS_BROMO_TOUR_NAME,
    description:
      'Nikmati perjalanan private tour 1 Hari 1 Malam (1D1N) menuju Gunung Bromo, Probolinggo, Jawa Timur. Perjalanan dimulai dengan penjemputan malam hari, dilanjutkan pergantian kendaraan ke Jeep 4WD untuk menyaksikan Golden Sunrise di kawasan Sunrise Point, sesi foto di Bukit Widodaren, eksplorasi Kawah Bromo, serta petualangan di Pasir Berbisik.',
    category: 'Java',
    subcategory: 'Private Trip',
    location: 'Probolinggo, Jawa Timur, Indonesia',
    days: 1,
    nights: 1,
    durationDays: 1,
    durationNights: 1,
    duration: '1 Hari 1 Malam (1D1N)',
    startingPrice: 0,
    startingPriceIDR: 0,
    wniPrice: 0,
    wnaPrice: 0,
    wnaPriceIDR: undefined,
    rating: 5.0,
    reviewCount: 0,
    // ZERO fake URLs, ZERO AI illustrations — Admin uploads real destination photos via existing upload manager
    image: '',
    gallery: [],
    galleryChecklist: [...TS_BROMO_GALLERY_CHECKLIST],
    highlights: [...TS_BROMO_HIGHLIGHTS],
    itinerary: [...TS_BROMO_ITINERARY],
    includes: [...TS_BROMO_INCLUDES],
    excludes: [...TS_BROMO_EXCLUDES],
    facilities: [
      'Transportasi ber-AC',
      'Driver berpengalaman',
      'Tiket masuk objek wisata',
      'Jeep 4WD',
    ],
    whatToBring: [
      'Jaket tebal / pakaian hangat',
      'Sepatu tertutup yang nyaman',
      'Masker atau syal pelindung debu',
      'Obat-obatan pribadi',
    ],
    pickupLocation: 'Titik penjemputan peserta sesuai kesepakatan (Probolinggo / area penjemputan terkait)',
    departureInfo: 'Penjemputan pukul 23:30 WIB (durasi 1 Hari 1 Malam / 1D1N).',
    faq: TS_BROMO_FAQ.map((item) => ({ ...item })),
    pricingConfig: buildTsBromoPricingConfig(),
    status: 'draft',
    isDeleted: false,
    isArchived: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
