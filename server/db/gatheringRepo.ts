// ==============================================================================
// SMART JOURNEY EVENT & GATHERING REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from './collections';
import { getCollection, assertSafeString } from './database';

export interface GatheringItineraryDay {
  day: number;
  title: string;
  desc?: string;
  activities?: string[];
}

export interface GatheringEstimatedPrices {
  pax60: number;
  pax70: number;
  pax80: number;
  pax90: number;
  pax90PlusNote?: string;
}

export interface GatheringPackage {
  id: string;
  title: string;
  name?: string;
  slug: string;
  destination: string;
  duration: string;
  days?: number;
  nights?: number;
  image: string;
  featuredImage?: string;
  gallery: string[];
  description: string;
  itinerary: GatheringItineraryDay[];
  included: string[];
  includes?: string[];
  excluded: string[];
  excludes?: string[];
  facilities: string[];
  notes: string;
  faq?: Array<{ question: string; answer: string }>;
  price60Pax: number;
  price70Pax: number;
  price80Pax: number;
  price90Pax: number;
  price90PlusText: string;
  estimatedPrices?: GatheringEstimatedPrices;
  isPublished: boolean;
  isArchived: boolean;
  status?: 'published' | 'draft' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface GatheringRequest {
  id: string;
  packageId: string;
  packageName: string;
  duration?: string;
  customerName: string;
  picName?: string;
  companyName: string;
  company?: string;
  whatsapp: string;
  email: string;
  estimatedParticipants: string;
  participants?: string;
  requestedDate: string;
  notes?: string;
  status: 'REQUESTED' | 'REVIEWING' | 'PROPOSAL_SENT' | 'REVISION_REQUESTED' | 'APPROVED' | 'REJECTED';
  secureToken: string;
  createdAt: string;
  updatedAt: string;
}

export interface QuotationLineItem {
  id: string;
  name: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface PackageSnapshot {
  packageId: string;
  packageName: string;
  destination: string;
  duration: string;
  itinerary: GatheringItineraryDay[];
  included: string[];
  excluded: string[];
  facilities: string[];
  notes: string;
  participantCount: number;
  eventDate: string;
  pricing?: {
    price60Pax?: number;
    price70Pax?: number;
    price80Pax?: number;
    price90Pax?: number;
    price90PlusText?: string;
  };
  lineItems: QuotationLineItem[];
  subtotal: number;
  discount: number;
  additionalCost: number;
  grandTotal: number;
}

export interface GatheringQuotationVersion {
  id: string;
  quotationId: string;
  versionNumber: number;
  itinerary: GatheringItineraryDay[];
  included: string[];
  includes?: string[];
  excluded: string[];
  excludes?: string[];
  notes: string;
  lineItems: QuotationLineItem[];
  subtotal: number;
  discount: number;
  additionalCost: number;
  grandTotal: number;
  pricePerPaxIDR?: number;
  packageSnapshot?: PackageSnapshot | null;
  revisionNotes?: string;
  createdBy: string;
  createdAt: string;
}

export interface GatheringQuotation {
  id: string;
  quotationNumber: string;
  requestId: string;
  packageId: string;
  packageName?: string;
  customerName: string;
  picName?: string;
  companyName: string;
  company?: string;
  whatsapp: string;
  email: string;
  eventDate: string;
  participantCount: number;
  participants?: string;
  validUntil: string;
  currentVersion: number;
  status: 'PROPOSAL_SENT' | 'REVISION_REQUESTED' | 'APPROVED' | 'REJECTED';
  subtotal: number;
  discount: number;
  additionalCost: number;
  grandTotal: number;
  pricePerPaxIDR?: number;
  totalPriceIDR?: number;
  currency: string;
  bookingId?: string;
  packageSnapshot?: PackageSnapshot | null;
  secureToken?: string;
  terms?: string[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
  versions?: GatheringQuotationVersion[];
}

function safeParseJson(val: any, fallback: any): any {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function mapPackageFromDoc(doc: any): GatheringPackage {
  const isPublished = Boolean(doc.isPublished);
  const isArchived = Boolean(doc.isArchived);
  const title = String(doc.title || doc.name || 'Untitled Gathering Package');
  const image = String(doc.image || doc.featuredImage || '/bromo.png');
  const included = safeParseJson(doc.included ?? doc.includes, []);
  const excluded = safeParseJson(doc.excluded ?? doc.excludes, []);
  const p60 = Number(doc.price60Pax || 0);
  const p70 = Number(doc.price70Pax || 0);
  const p80 = Number(doc.price80Pax || 0);
  const p90 = Number(doc.price90Pax || 0);
  const p90Plus = String(doc.price90PlusText || 'Hubungi Admin');
  const rawItinerary = safeParseJson(doc.itinerary, []);
  const itinerary: GatheringItineraryDay[] = rawItinerary.map((it: any) => ({
    day: Number(it.day || 1),
    title: String(it.title || ''),
    desc: it.desc || (Array.isArray(it.activities) ? it.activities.join('\n') : ''),
    activities: Array.isArray(it.activities) ? it.activities : it.desc ? [it.desc] : [],
  }));

  const durationStr = String(doc.duration || '2 Days 1 Night');
  let days = 2;
  let nights = 1;
  const dMatch = durationStr.match(/(\d+)\s*(?:Day|Hari|D)/i);
  if (dMatch) days = parseInt(dMatch[1], 10);
  const nMatch = durationStr.match(/(\d+)\s*(?:Night|Malam|N)/i);
  if (nMatch) nights = parseInt(nMatch[1], 10);

  return {
    id: String(doc.id),
    title,
    name: title,
    slug: String(doc.slug),
    destination: String(doc.destination || ''),
    duration: durationStr,
    days,
    nights,
    image,
    featuredImage: image,
    gallery: safeParseJson(doc.gallery, []),
    description: String(doc.description || ''),
    itinerary,
    included,
    includes: included,
    excluded,
    excludes: excluded,
    facilities: safeParseJson(doc.facilities, []),
    notes: String(doc.notes || ''),
    faq: safeParseJson(doc.faq, []),
    price60Pax: p60,
    price70Pax: p70,
    price80Pax: p80,
    price90Pax: p90,
    price90PlusText: p90Plus,
    estimatedPrices: {
      pax60: p60,
      pax70: p70,
      pax80: p80,
      pax90: p90,
      pax90PlusNote: p90Plus,
    },
    isPublished,
    isArchived,
    status: isArchived ? 'archived' : isPublished ? 'published' : 'draft',
    createdAt: String(doc.createdAt || ''),
    updatedAt: String(doc.updatedAt || ''),
  };
}

function mapRequestFromDoc(doc: any): GatheringRequest {
  const customerName = String(doc.customerName || doc.picName || 'PIC');
  const companyName = String(doc.companyName || doc.company || '-');
  const participants = String(doc.estimatedParticipants || doc.participants || '60');

  return {
    id: String(doc.id),
    packageId: String(doc.packageId || ''),
    packageName: String(doc.packageName || ''),
    duration: doc.duration ? String(doc.duration) : undefined,
    customerName,
    picName: customerName,
    companyName,
    company: companyName,
    whatsapp: String(doc.whatsapp || ''),
    email: String(doc.email || ''),
    estimatedParticipants: participants,
    participants,
    requestedDate: String(doc.requestedDate || ''),
    notes: doc.notes ? String(doc.notes) : undefined,
    status: doc.status as GatheringRequest['status'],
    secureToken: String(doc.secureToken || ''),
    createdAt: String(doc.createdAt || ''),
    updatedAt: String(doc.updatedAt || ''),
  };
}

function mapQuotationFromDoc(doc: any): GatheringQuotation {
  const customerName = String(doc.customerName || doc.picName || 'PIC');
  const companyName = String(doc.companyName || doc.company || '-');
  const count = Number(doc.participantCount || 60);
  const grandTotal = Number(doc.grandTotal || 0);

  return {
    id: String(doc.id),
    quotationNumber: String(doc.quotationNumber || ''),
    requestId: String(doc.requestId || ''),
    packageId: String(doc.packageId || ''),
    packageName: doc.packageName ? String(doc.packageName) : undefined,
    customerName,
    picName: customerName,
    companyName,
    company: companyName,
    whatsapp: String(doc.whatsapp || ''),
    email: String(doc.email || ''),
    eventDate: String(doc.eventDate || ''),
    participantCount: count,
    participants: `${count} Pax`,
    validUntil: String(doc.validUntil || ''),
    currentVersion: Number(doc.currentVersion || 1),
    status: doc.status as GatheringQuotation['status'],
    subtotal: Number(doc.subtotal || 0),
    discount: Number(doc.discount || 0),
    additionalCost: Number(doc.additionalCost || 0),
    grandTotal,
    pricePerPaxIDR: count > 0 ? Math.round(grandTotal / count) : 0,
    totalPriceIDR: grandTotal,
    currency: String(doc.currency || 'IDR'),
    bookingId: doc.bookingId ? String(doc.bookingId) : undefined,
    packageSnapshot: safeParseJson(doc.packageSnapshot, null),
    secureToken: doc.secureToken ? String(doc.secureToken) : undefined,
    terms: safeParseJson(doc.terms, []),
    notes: doc.notes ? String(doc.notes) : '',
    createdAt: String(doc.createdAt || ''),
    updatedAt: String(doc.updatedAt || ''),
  };
}

function mapVersionFromDoc(doc: any): GatheringQuotationVersion {
  const rawItinerary = safeParseJson(doc.itinerary, []);
  const itinerary: GatheringItineraryDay[] = rawItinerary.map((it: any) => ({
    day: Number(it.day || 1),
    title: String(it.title || ''),
    desc: it.desc || (Array.isArray(it.activities) ? it.activities.join('\n') : ''),
    activities: Array.isArray(it.activities) ? it.activities : it.desc ? [it.desc] : [],
  }));
  const included = safeParseJson(doc.included ?? doc.includes, []);
  const excluded = safeParseJson(doc.excluded ?? doc.excludes, []);
  const grandTotal = Number(doc.grandTotal || 0);

  return {
    id: String(doc.id),
    quotationId: String(doc.quotationId),
    versionNumber: Number(doc.versionNumber),
    itinerary,
    included,
    includes: included,
    excluded,
    excludes: excluded,
    notes: String(doc.notes || ''),
    lineItems: safeParseJson(doc.lineItems, []),
    subtotal: Number(doc.subtotal || 0),
    discount: Number(doc.discount || 0),
    additionalCost: Number(doc.additionalCost || 0),
    grandTotal,
    pricePerPaxIDR: grandTotal,
    packageSnapshot: safeParseJson(doc.packageSnapshot, null),
    revisionNotes: doc.revisionNotes ? String(doc.revisionNotes) : undefined,
    createdBy: String(doc.createdBy || 'admin'),
    createdAt: String(doc.createdAt || ''),
  };
}

export class GatheringRepository {
  private async packagesCol() {
    return getCollection<GatheringPackage>(COLLECTIONS.EVENT_GATHERING_PACKAGES);
  }
  private async requestsCol() {
    return getCollection<GatheringRequest>(COLLECTIONS.EVENT_GATHERING_REQUESTS);
  }
  private async quotationsCol() {
    return getCollection<GatheringQuotation>(COLLECTIONS.EVENT_GATHERING_QUOTATIONS);
  }
  private async versionsCol() {
    return getCollection<GatheringQuotationVersion>(COLLECTIONS.EVENT_GATHERING_QUOTATION_VERSIONS);
  }

  async seedDefaultPackages(): Promise<void> {
    const col = await this.packagesCol();
    const count = await col.countDocuments({});
    if (count > 0) return;

    const now = new Date().toISOString();
    const defaultPackages: GatheringPackage[] = [
      {
        id: 'pkg-bromo-gathering-2d1n',
        title: 'Bromo Corporate Gathering & Teambuilding',
        name: 'Bromo Corporate Gathering & Teambuilding',
        slug: 'bromo-gathering-2d1n',
        destination: 'Bromo - Pasuruan - Probolinggo, Jawa Timur',
        duration: '2 Hari 1 Malam (2D1N)',
        days: 2,
        nights: 1,
        image: 'https://images.unsplash.com/photo-1588668214407-6ea9a6d8c272?auto=format&fit=crop&w=1200&q=80',
        featuredImage: 'https://images.unsplash.com/photo-1588668214407-6ea9a6d8c272?auto=format&fit=crop&w=1200&q=80',
        gallery: [
          'https://images.unsplash.com/photo-1588668214407-6ea9a6d8c272?auto=format&fit=crop&w=1000&q=80',
          'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1000&q=80',
          'https://images.unsplash.com/photo-1519741497674-611481863552?auto=format&fit=crop&w=1000&q=80',
          '/bromo.png',
        ],
        description: 'Paket eksklusif corporate gathering dan outbound di kawasan Bromo. Dirancang khusus untuk perusahaan, instansi, BUMN, dan komunitas besar yang mengutamakan kenyamanan, kekompakan tim, dan panorama sunrise spektakuler kaldera Bromo dengan armada 4x4 Jeep Hardtop.',
        itinerary: [
          {
            day: 1,
            title: 'Penjemputan & Ice Breaking Outbound di Lautan Pasir',
            desc: 'Penjemputan rombongan di Meeting Point (Surabaya/Malang) dengan Bus Pariwisata Executive AC. Tiba di resort Bromo, makan siang prasmanan nusantara, dilanjutkan Fun Teambuilding Games di Lautan Pasir Bromo bersama Fasilitator Profesional, dan Gala Dinner BBQ malam keakraban.',
            activities: [
              '08.00 - Penjemputan rombongan di Meeting Point (Surabaya / Malang) dengan Bus Pariwisata Executive AC.',
              '11.30 - Tiba di Kawasan Bromo, Welcome Drink & Makan Siang Prasmanan Khas Tengger.',
              '13.30 - Program Fun Games & Teambuilding Outbound bersama Fasilitator Profesional.',
              '16.30 - Check-in Hotel / Resort Bromo & Waktu santai pribadi.',
              '19.00 - Gala Dinner Perusahaan, Hiburan Musik Akustik & Api Unggun Hangat.',
            ],
          },
          {
            day: 2,
            title: 'Jeep Convoy Sunrise, Kawah Bromo & Pelepasan Rombongan',
            desc: 'Morning call, konvoi Jeep 4x4 menuju Sunrise Point Penanjakan 1. Eksplorasi Kawah Aktif Bromo, Pura Luhur Poten, Pasir Berbisik, dan Savana Bukit Teletubbies. Kembali ke hotel, sarapan prasmanan, evaluasi program, penyerahan kenang-kenangan dan transfer kepulangan.',
            activities: [
              '03.00 - Morning Call & Persiapan Petualangan 4x4 Jeep Hardtop.',
              '04.30 - Menyaksikan Golden Sunrise spektakuler di Penanjakan 1 / Kingkong Hill.',
              '06.30 - Eksplorasi Kawah Aktif Bromo, Pura Luhur Poten, & Pasir Berbisik.',
              '08.30 - Photo Session Rombongan di Bukit Teletubbies & Savana Hijau.',
              '10.00 - Kembali ke hotel, Mandi & Sarapan pagi prasmanan.',
              '12.00 - Check-out & Perjalanan kembali ke Surabaya/Malang dengan singgah di pusat oleh-oleh khas.',
            ],
          },
        ],
        included: [
          'Transportasi Bus Pariwisata Executive AC PP dari Surabaya / Malang',
          'Konvoi Armada Jeep 4x4 Bromo Resmi (kapasitas 5-6 orang per jeep)',
          'Akomodasi 1 Malam di Hotel Resort Bromo Bintang 3-4 (Twin / Triple share)',
          'Konsumsi lengkap: 1x Welcome Snack, 2x Lunch Buffet, 1x Gala Dinner BBQ, 1x Breakfast',
          'Fasilitator outbound profesional, games master & outbound equipment',
          'Tiket masuk seluruh kawasan TNBTS Bromo & asuransi rombongan',
          'Dokumentasi foto & video cinematic drone profesional',
          'Spanduk / Banner Gathering Perusahaan custom nama & logo',
          'Air mineral flow selama acara & P3K standar korporat',
        ],
        excluded: [
          'Tiket pesawat / kereta api menuju meeting point',
          'Pengeluaran pribadi & room service hotel',
          'Sewa kuda di kawah Bromo (opsional)',
          'Tipping kru & driver (sukarela)',
        ],
        facilities: [
          'Bus Pariwisata Eksekutif AC',
          'Konvoi Jeep 4x4 Hardtop Resmi',
          'Hotel Resort & Hall Ballroom Pertemuan',
          'Sound System & Stage Gala Dinner Outdoor/Indoor',
          'Tim Dokumentasi Drone & Kamera Profesional',
          'Dedicated Event Manager & On-ground Crew',
        ],
        notes: 'Dapat dikustomisasi dengan sesi workshop internal, pembagian doorprize perusahaan, atau penyesuaian tema kaos rombongan.',
        price60Pax: 1450000,
        price70Pax: 1380000,
        price80Pax: 1320000,
        price90Pax: 1250000,
        price90PlusText: 'Hubungi Admin',
        isPublished: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pkg-ijen-banyuwangi-retreat-3d2n',
        title: 'Ijen Blue Flame & Banyuwangi Executive Retreat',
        name: 'Ijen Blue Flame & Banyuwangi Executive Retreat',
        slug: 'ijen-baluran-retreat-3d2n',
        destination: 'Kawah Ijen, Baluran & Banyuwangi, Jawa Timur',
        duration: '3 Hari 2 Malam (3D2N)',
        days: 3,
        nights: 2,
        image: 'https://images.unsplash.com/photo-1544644181-1484b3fdfc62?auto=format&fit=crop&w=1200&q=80',
        featuredImage: 'https://images.unsplash.com/photo-1544644181-1484b3fdfc62?auto=format&fit=crop&w=1200&q=80',
        gallery: [
          'https://images.unsplash.com/photo-1544644181-1484b3fdfc62?auto=format&fit=crop&w=1000&q=80',
          'https://images.unsplash.com/photo-1518548419970-58e3b4079ab2?auto=format&fit=crop&w=1000&q=80',
          '/kawah-ijen.png',
        ],
        description: 'Program corporate retreat premium yang memadukan keajaiban alam api biru Kawah Ijen, eksotisme savana Taman Nasional Baluran ("Little Africa in Java"), dan gala dinner tepi pantai Selat Bali untuk merekatkan soliditas manajemen.',
        itinerary: [
          {
            day: 1,
            title: 'Meet & Greet Banyuwangi & Eksplorasi Savana Baluran',
            desc: 'Tiba di Banyuwangi, welcoming seafood lunch di pesisir pantai. Perjalanan ke Savana Bekol dan Pantai Bama Baluran. Check-in resort pantai bintang 4 dan sunset cocktail briefing.',
            activities: [
              '09.00 - Penjemputan di Bandara Banyuwangi (BWX) / Stasiun Ketapang.',
              '11.30 - Welcoming Seafood Lunch di Pesisir Pantai Banyuwangi.',
              '13.30 - Safari petualangan di Savana Bekol Taman Nasional Baluran & Pantai Bama.',
              '17.00 - Check-in Resort Pantai Bintang 4 & Sunset Cocktail.',
              '19.30 - Dinner keakraban & briefing pendakian Ijen.',
            ],
          },
          {
            day: 2,
            title: 'Midnight Trekking Ijen Blue Fire & Restorative Spa',
            desc: 'Pemberangkatan dini hari menuju Paltuding. Pendakian Kawah Ijen dengan masker gas standar & pemandu berlisensi. Menyaksikan fenomena langka Blue Fire dan danau kawah toska. Siang restorative spa & santai di resort. Malam Gala Dinner & Awarding Night.',
            activities: [
              '00.30 - Morning Call & Perjalanan menuju Pos Paltuding Kawah Ijen.',
              '02.00 - Mulai pendakian didampingi Ranger Berlisensi & Tim Medis.',
              '04.00 - Menyaksikan fenomena spektakuler Blue Fire & Golden Sunrise Kawah Ijen.',
              '07.30 - Kembali ke Paltuding & Sarapan pagi hangat.',
              '10.30 - Kembali ke hotel, Istirahat & Spa Relaksasi.',
              '19.00 - Corporate Awarding Night & Gala Dinner Seafood Tepi Pantai.',
            ],
          },
          {
            day: 3,
            title: 'Wisata Budaya Desa Osing & Transfer Kepulangan',
            desc: 'Sarapan santai di tepi pantai, kunjungan ke Desa Adat Kemiren, berbelanja kopi Osing & batik Banyuwangi, diantar kembali menuju Bandara Banyuwangi.',
            activities: [
              '08.00 - Sarapan santai di tepi pantai & waktu bebas.',
              '10.30 - Check-out hotel & kunjungan ke Desa Adat Osing Kemiren.',
              '12.00 - Makan Siang Pecel Pitik khas suku Osing.',
              '14.00 - Belanja oleh-oleh khas Banyuwangi & Transfer kembali ke Bandara Banyuwangi / Stasiun.',
            ],
          },
        ],
        included: [
          'Transportasi Bus Pariwisata AC Executive & Driver berlisensi',
          'Akomodasi 2 malam di Resort Bintang 4 Tepi Pantai (Twin share)',
          'Makan 7x lengkap termasuk Gala Dinner Awarding Night',
          'Tiket masuk resmi Kawah Ijen & TN Baluran',
          'Masker gas respiratori & headlamp senter kepala per peserta',
          'Pemandu lokal berlisensi (1 guide per 15 pax) & tim logistik medis',
          'Dokumentasi lengkap foto & video liputan drone',
          'Asuransi perjalanan wisata rombongan',
        ],
        excluded: [
          'Tiket pesawat PP ke Banyuwangi',
          'Troli gerobak dorong Ijen (opsional untuk peserta tertentu)',
          'Keperluan pribadi di luar paket',
        ],
        facilities: [
          'Hotel Resort Bintang 4 Tepi Pantai',
          'Transportasi Bus Eksekutif AC',
          'Alat Safety & Respirator Ijen Lengkap',
          'Ballroom & Audio Visual Awarding Night',
          'Pemandu Medis & Tour Leader Dedicated',
        ],
        notes: 'Aktivitas fisik moderat. Bagi pimpinan yang menghendaki tanpa jalan kaki, tersedia fasilitas taksi troli dorong lokal di lokasi.',
        price60Pax: 2250000,
        price70Pax: 2150000,
        price80Pax: 2050000,
        price90Pax: 1950000,
        price90PlusText: 'Hubungi Admin',
        isPublished: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'pkg-batu-malang-leadership-2d1n',
        title: 'Batu Malang Highland Leadership Outing',
        name: 'Batu Malang Highland Leadership Outing',
        slug: 'batu-malang-leadership-2d1n',
        destination: 'Kota Wisata Batu & Malang, Jawa Timur',
        duration: '2 Hari 1 Malam (2D1N)',
        days: 2,
        nights: 1,
        image: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1200&q=80',
        featuredImage: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1200&q=80',
        gallery: [
          'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1000&q=80',
          'https://images.unsplash.com/photo-1511632765486-a01980e01a18?auto=format&fit=crop&w=1000&q=80',
          '/tumpak-sewu.png',
        ],
        description: 'Paket gathering berhawa sejuk di dataran tinggi Kota Batu Malang. Mengkombinasikan aktivitas team building interaktif di lapangan hijau luas, petik apel organik, kunjungan destinasi ikonik, dan gala dinner berlatar pemandangan lampu kota Malang.',
        itinerary: [
          {
            day: 1,
            title: 'Outbound Experiential Learning & Gala Dinner Akustik',
            desc: 'Penjemputan di Malang/Surabaya, tiba di Batu Highland Resort. Sesi ice breaking & team challenge bersama master trainer. Sore petik apel langsung di kebun petani. Malam Gala Dinner & hiburan akustik.',
            activities: [
              '08.30 - Penjemputan di Surabaya / Malang dengan Bus Pariwisata.',
              '11.00 - Tiba di Kota Batu & Makan Siang Khas Jawa Timur.',
              '13.00 - Program Experiential Team Building Outbound di lapangan resort.',
              '16.00 - Check-in Hotel Resort Bintang 4 di kaki Gunung Panderman.',
              '19.00 - Gala Dinner Indoor/Outdoor Ballroom dengan Live Acoustic & Doorprize.',
            ],
          },
          {
            day: 2,
            title: 'Wisata Edukasi, Pusat Oleh-Oleh & Kepulangan',
            desc: 'Sarapan pagi prasmanan, checkout, mengunjungi Museum Angkut atau Jatim Park. Belanja oleh-oleh khas apel dan strudel Batu, pengantaran kembali ke stasiun/bandara.',
            activities: [
              '07.30 - Sarapan prasmanan di resort.',
              '09.00 - Kunjungan wisata petik apel organik segar langsung dari pohon.',
              '11.00 - Menjelajah Museum Angkut / Destinasi tematik Batu.',
              '13.00 - Farewell Lunch & Berbelanja oleh-oleh khas Malang Batu.',
              '15.30 - Pengantaran kembali ke Stasiun Malang / Bandara Juanda Surabaya.',
            ],
          },
        ],
        included: [
          'Bus pariwisata eksekutif AC, audio sistem & reclining seats',
          'Hotel Resort Bintang 4 Kota Batu (Twin share)',
          'Makan 4x lengkap (Welcome Lunch, Gala Dinner, Breakfast, Closing Lunch)',
          'Instruktur & trainer outbound bersertifikat',
          'Sound system, panggung & MC profesional untuk gala dinner',
          'Tiket masuk kebun apel & objek wisata pilihan',
          'Dokumentasi foto & video cinematic drone',
          'Spanduk rombongan, P3K & air mineral flow',
        ],
        excluded: [
          'Transportasi luar kota ke titik kumpul',
          'Pengeluaran pribadi di luar program yang disepakati',
        ],
        facilities: [
          'Resort Pegunungan Hawa Sejuk',
          'Lapangan Outbound Luas Berumput',
          'Ballroom Indoor & Outdoor Panoramic Terrace',
          'Bus Pariwisata Terawat & Crew Ramah',
        ],
        notes: 'Sangat cocok untuk rombongan keluarga besar karyawan dengan rentang usia beragam karena ritme aktivitasnya ringan dan santai.',
        price60Pax: 1280000,
        price70Pax: 1220000,
        price80Pax: 1160000,
        price90Pax: 1100000,
        price90PlusText: 'Hubungi Admin',
        isPublished: true,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      },
    ];

    for (const p of defaultPackages) {
      await col.updateOne({ id: p.id }, { $setOnInsert: p }, { upsert: true });
    }
    console.log('[GatheringRepo] ✅ Seeded 3 default event gathering packages');
  }

  // -------------------------------------------------------------
  // PACKAGES
  // -------------------------------------------------------------
  async getPackages(includeUnpublished = false): Promise<GatheringPackage[]> {
    const col = await this.packagesCol();
    const filter: Record<string, any> = { isArchived: { $ne: true } };
    if (!includeUnpublished) filter.isPublished = true;
    const docs = await col.find(filter, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(mapPackageFromDoc);
  }

  async getPackageById(idOrSlug: string): Promise<GatheringPackage | null> {
    const cleanVal = assertSafeString(idOrSlug, 'packageId');
    if (!cleanVal) return null;
    const col = await this.packagesCol();
    const doc = await col.findOne(
      { $or: [{ id: cleanVal }, { slug: cleanVal }], isArchived: { $ne: true } },
      { projection: { _id: 0 } }
    );
    return doc ? mapPackageFromDoc(doc) : null;
  }

  async createPackage(pkg: Partial<GatheringPackage>): Promise<GatheringPackage> {
    const col = await this.packagesCol();
    const id =
      assertSafeString(pkg.id, 'id') ||
      `pkg-eg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const title = pkg.title || pkg.name || 'Untitled Gathering Package';
    let slug =
      pkg.slug ||
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      id;

    let attempts = 0;
    while (attempts < 5) {
      const exists = await col.findOne({ slug }, { projection: { _id: 0, id: 1 } });
      if (exists) {
        slug = `${slug.replace(/-\d+$/, '')}-${Math.floor(1000 + Math.random() * 9000)}`;
        attempts++;
      } else {
        break;
      }
    }

    const now = new Date().toISOString();
    const isPublished = pkg.status ? pkg.status === 'published' : pkg.isPublished !== false;

    const doc: GatheringPackage = {
      id,
      title,
      name: title,
      slug,
      destination: pkg.destination || 'Jawa Timur',
      duration: pkg.duration || '2 Days 1 Night',
      image: pkg.image || pkg.featuredImage || '/bromo.png',
      gallery: Array.isArray(pkg.gallery) ? pkg.gallery : [],
      description: pkg.description || '',
      itinerary: Array.isArray(pkg.itinerary) ? pkg.itinerary : [],
      included: Array.isArray(pkg.included || pkg.includes) ? pkg.included || pkg.includes || [] : [],
      excluded: Array.isArray(pkg.excluded || pkg.excludes) ? pkg.excluded || pkg.excludes || [] : [],
      facilities: Array.isArray(pkg.facilities) ? pkg.facilities : [],
      notes:
        typeof pkg.notes === 'string'
          ? pkg.notes
          : Array.isArray(pkg.notes)
            ? (pkg.notes as any).join('\n')
            : '',
      faq: Array.isArray(pkg.faq) ? pkg.faq : [],
      price60Pax: Number(pkg.price60Pax ?? pkg.estimatedPrices?.pax60 ?? 0),
      price70Pax: Number(pkg.price70Pax ?? pkg.estimatedPrices?.pax70 ?? 0),
      price80Pax: Number(pkg.price80Pax ?? pkg.estimatedPrices?.pax80 ?? 0),
      price90Pax: Number(pkg.price90Pax ?? pkg.estimatedPrices?.pax90 ?? 0),
      price90PlusText: pkg.price90PlusText ?? pkg.estimatedPrices?.pax90PlusNote ?? 'Hubungi Admin',
      isPublished,
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    };

    await col.insertOne(doc as any);
    return (await this.getPackageById(id))!;
  }

  async updatePackage(id: string, pkg: Partial<GatheringPackage>): Promise<GatheringPackage | null> {
    const cleanId = assertSafeString(id, 'id');
    const existing = await this.getPackageById(cleanId);
    if (!existing) return null;

    let isPublished = existing.isPublished;
    if (pkg.status) isPublished = pkg.status === 'published';
    else if (pkg.isPublished !== undefined) isPublished = pkg.isPublished;

    const notesStr =
      typeof pkg.notes === 'string'
        ? pkg.notes
        : Array.isArray(pkg.notes)
          ? (pkg.notes as any).join('\n')
          : existing.notes;

    const col = await this.packagesCol();
    await col.updateOne(
      { id: existing.id },
      {
        $set: {
          title: pkg.title ?? pkg.name ?? existing.title,
          name: pkg.title ?? pkg.name ?? existing.title,
          slug: pkg.slug ?? existing.slug,
          destination: pkg.destination ?? existing.destination,
          duration: pkg.duration ?? existing.duration,
          image: pkg.image ?? pkg.featuredImage ?? existing.image,
          featuredImage: pkg.image ?? pkg.featuredImage ?? existing.image,
          gallery: pkg.gallery ?? existing.gallery,
          description: pkg.description ?? existing.description,
          itinerary: pkg.itinerary ?? existing.itinerary,
          included: pkg.included ?? pkg.includes ?? existing.included,
          excluded: pkg.excluded ?? pkg.excludes ?? existing.excluded,
          facilities: pkg.facilities ?? existing.facilities,
          notes: notesStr,
          faq: pkg.faq ?? existing.faq ?? [],
          price60Pax: Number(pkg.price60Pax ?? pkg.estimatedPrices?.pax60 ?? existing.price60Pax),
          price70Pax: Number(pkg.price70Pax ?? pkg.estimatedPrices?.pax70 ?? existing.price70Pax),
          price80Pax: Number(pkg.price80Pax ?? pkg.estimatedPrices?.pax80 ?? existing.price80Pax),
          price90Pax: Number(pkg.price90Pax ?? pkg.estimatedPrices?.pax90 ?? existing.price90Pax),
          price90PlusText:
            pkg.price90PlusText ?? pkg.estimatedPrices?.pax90PlusNote ?? existing.price90PlusText,
          isPublished,
          updatedAt: new Date().toISOString(),
        },
      }
    );

    return this.getPackageById(existing.id);
  }

  async togglePublishPackage(id: string): Promise<boolean> {
    const pkg = await this.getPackageById(id);
    if (!pkg) return false;
    const col = await this.packagesCol();
    await col.updateOne(
      { id: pkg.id },
      { $set: { isPublished: !pkg.isPublished, updatedAt: new Date().toISOString() } }
    );
    return true;
  }

  async archivePackage(id: string): Promise<boolean> {
    const cleanId = assertSafeString(id, 'id');
    const col = await this.packagesCol();
    await col.updateOne(
      { id: cleanId },
      { $set: { isArchived: true, updatedAt: new Date().toISOString() } }
    );
    return true;
  }

  async deletePackage(id: string): Promise<boolean> {
    return this.archivePackage(id);
  }

  // -------------------------------------------------------------
  // REQUESTS
  // -------------------------------------------------------------
  async getRequests(): Promise<GatheringRequest[]> {
    const col = await this.requestsCol();
    const docs = await col.find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(mapRequestFromDoc);
  }

  async getRequestById(id: string): Promise<GatheringRequest | null> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return null;
    const col = await this.requestsCol();
    const doc = await col.findOne({ id: cleanId }, { projection: { _id: 0 } });
    return doc ? mapRequestFromDoc(doc) : null;
  }

  async getRequestByToken(token: string): Promise<GatheringRequest | null> {
    const cleanToken = assertSafeString(token, 'token');
    if (!cleanToken) return null;
    const col = await this.requestsCol();
    const doc = await col.findOne(
      { $or: [{ secureToken: cleanToken }, { id: cleanToken }] },
      { projection: { _id: 0 } }
    );
    return doc ? mapRequestFromDoc(doc) : null;
  }

  async createRequest(reqData: Partial<GatheringRequest>): Promise<GatheringRequest> {
    const id = `EGR-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
    const secureToken = `tok_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const now = new Date().toISOString();

    const doc: GatheringRequest = {
      id,
      packageId: reqData.packageId || '',
      packageName: reqData.packageName || 'Event & Gathering',
      duration: reqData.duration || '2 Days 1 Night',
      customerName: reqData.customerName || reqData.picName || 'PIC',
      companyName: reqData.companyName || reqData.company || '-',
      whatsapp: reqData.whatsapp || '',
      email: reqData.email || '',
      estimatedParticipants: reqData.estimatedParticipants || reqData.participants || '60',
      requestedDate: reqData.requestedDate || '',
      notes: reqData.notes || '',
      status: 'REQUESTED',
      secureToken,
      createdAt: now,
      updatedAt: now,
    };

    const col = await this.requestsCol();
    await col.insertOne(doc as any);
    return (await this.getRequestById(id))!;
  }

  async updateRequestStatus(id: string, status: GatheringRequest['status']): Promise<boolean> {
    const cleanId = assertSafeString(id, 'id');
    const col = await this.requestsCol();
    await col.updateOne(
      { id: cleanId },
      { $set: { status, updatedAt: new Date().toISOString() } }
    );
    return true;
  }

  // -------------------------------------------------------------
  // QUOTATIONS
  // -------------------------------------------------------------
  async getQuotations(): Promise<GatheringQuotation[]> {
    const col = await this.quotationsCol();
    const docs = await col.find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    const quotations: GatheringQuotation[] = [];
    for (const d of docs) {
      const q = mapQuotationFromDoc(d);
      q.versions = await this.getQuotationVersions(q.id);
      quotations.push(q);
    }
    return quotations;
  }

  async getQuotationById(idOrNumber: string): Promise<GatheringQuotation | null> {
    const cleanVal = assertSafeString(idOrNumber, 'quotationId');
    if (!cleanVal) return null;
    const col = await this.quotationsCol();
    const docs = await col
      .find(
        { $or: [{ id: cleanVal }, { quotationNumber: cleanVal }, { requestId: cleanVal }] },
        { projection: { _id: 0 } }
      )
      .sort({ createdAt: -1 })
      .limit(1)
      .toArray();
    if (!docs.length) return null;
    const q = mapQuotationFromDoc(docs[0]);
    q.versions = await this.getQuotationVersions(q.id);
    return q;
  }

  async getQuotationByRequestId(requestId: string): Promise<GatheringQuotation | null> {
    const cleanReqId = assertSafeString(requestId, 'requestId');
    if (!cleanReqId) return null;
    const col = await this.quotationsCol();
    const docs = await col
      .find({ requestId: cleanReqId }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(1)
      .toArray();
    if (!docs.length) return null;
    const q = mapQuotationFromDoc(docs[0]);
    q.versions = await this.getQuotationVersions(q.id);
    return q;
  }

  async getQuotationVersions(quotationId: string): Promise<GatheringQuotationVersion[]> {
    const cleanId = assertSafeString(quotationId, 'quotationId');
    if (!cleanId) return [];
    const col = await this.versionsCol();
    const docs = await col
      .find({ quotationId: cleanId }, { projection: { _id: 0 } })
      .sort({ versionNumber: 1 })
      .toArray();
    return docs.map(mapVersionFromDoc);
  }

  async createQuotation(data: {
    requestId: string;
    packageId: string;
    packageName?: string;
    customerName: string;
    companyName?: string;
    whatsapp: string;
    email: string;
    eventDate: string;
    participantCount: number;
    validUntil: string;
    itinerary?: GatheringItineraryDay[];
    included?: string[];
    excluded?: string[];
    notes?: string;
    lineItems: QuotationLineItem[];
    discount?: number;
    additionalCost?: number;
    terms?: string[];
  }): Promise<GatheringQuotation> {
    const id = `EGQ-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
    const randomSeq = Math.floor(1000 + Math.random() * 9000);
    const quotationNumber = `QUO-EG-${new Date().getFullYear()}-${randomSeq}`;
    const now = new Date().toISOString();

    let items = Array.isArray(data.lineItems) ? [...data.lineItems] : [];
    let subtotal = 0;
    if (items.length > 0) {
      for (const item of items) {
        subtotal += Number(item.subtotal || (item.quantity || 1) * (item.unitPrice || 0) || 0);
      }
    } else {
      const pax = data.participantCount || 60;
      const unit =
        (data as any).pricePerPaxIDR ||
        ((data as any).totalPriceIDR ? Math.round((data as any).totalPriceIDR / pax) : 0);
      const total = (data as any).totalPriceIDR || pax * unit;
      subtotal = total;
      items = [
        {
          id: `item-${Date.now()}-1`,
          name: `Paket ${data.packageName || 'Corporate Gathering'} (${pax} Pax)`,
          quantity: pax,
          unitPrice: unit,
          subtotal: total,
        },
      ];
    }
    const discount = Number(data.discount || 0);
    const additionalCost = Number(data.additionalCost || 0);
    const grandTotal = Math.max(0, subtotal - discount + additionalCost);

    const linkedReq = data.requestId ? await this.getRequestById(data.requestId) : null;
    const secureToken =
      linkedReq?.secureToken || `tok_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    const masterPkg = await this.getPackageById(data.packageId);
    const snapshot: PackageSnapshot = {
      packageId: data.packageId,
      packageName: data.packageName || masterPkg?.title || masterPkg?.name || 'Event & Gathering',
      destination: masterPkg?.destination || 'Jawa Timur',
      duration: masterPkg?.duration || '2 Days 1 Night',
      itinerary: data.itinerary || masterPkg?.itinerary || [],
      included: data.included || masterPkg?.included || masterPkg?.includes || [],
      excluded: data.excluded || masterPkg?.excluded || masterPkg?.excludes || [],
      facilities: masterPkg?.facilities || [],
      notes: data.notes || masterPkg?.notes || '',
      participantCount: data.participantCount || 60,
      eventDate: data.eventDate,
      pricing: {
        price60Pax: masterPkg?.price60Pax,
        price70Pax: masterPkg?.price70Pax,
        price80Pax: masterPkg?.price80Pax,
        price90Pax: masterPkg?.price90Pax,
        price90PlusText: masterPkg?.price90PlusText,
      },
      lineItems: items,
      subtotal,
      discount,
      additionalCost,
      grandTotal,
    };

    const quotationsCol = await this.quotationsCol();
    const versionsCol = await this.versionsCol();

    await quotationsCol.insertOne({
      id,
      quotationNumber,
      requestId: data.requestId,
      packageId: data.packageId,
      packageName: snapshot.packageName,
      customerName: data.customerName,
      companyName: data.companyName || '-',
      whatsapp: data.whatsapp,
      email: data.email,
      eventDate: data.eventDate,
      participantCount: data.participantCount || 60,
      validUntil: data.validUntil,
      currentVersion: 1,
      status: 'PROPOSAL_SENT',
      subtotal,
      discount,
      additionalCost,
      grandTotal,
      currency: 'IDR',
      packageSnapshot: snapshot,
      secureToken,
      terms: data.terms || [],
      notes: snapshot.notes,
      createdAt: now,
      updatedAt: now,
    } as any);

    await versionsCol.insertOne({
      id: `EQV-${Date.now()}-1`,
      quotationId: id,
      versionNumber: 1,
      itinerary: snapshot.itinerary,
      included: snapshot.included,
      excluded: snapshot.excluded,
      notes: snapshot.notes,
      lineItems: items,
      subtotal,
      discount,
      additionalCost,
      grandTotal,
      packageSnapshot: snapshot,
      createdBy: 'admin',
      createdAt: now,
    } as any);

    if (data.requestId) {
      await this.updateRequestStatus(data.requestId, 'PROPOSAL_SENT');
    }

    return (await this.getQuotationById(id))!;
  }

  async createQuotationVersion(
    quotationId: string,
    data: {
      lineItems: QuotationLineItem[];
      discount?: number;
      additionalCost?: number;
      itinerary?: GatheringItineraryDay[];
      included?: string[];
      excluded?: string[];
      notes?: string;
      revisionNotes?: string;
      eventDate?: string;
      participantCount?: number;
      validUntil?: string;
    }
  ): Promise<GatheringQuotation> {
    const cleanId = assertSafeString(quotationId, 'quotationId');
    const existing = await this.getQuotationById(cleanId);
    if (!existing) throw new Error('Quotation tidak ditemukan.');

    const nextVersionNumber = (existing.currentVersion || 1) + 1;
    const now = new Date().toISOString();

    let subtotal = 0;
    for (const item of data.lineItems || []) {
      subtotal += Number(item.subtotal || item.quantity * item.unitPrice || 0);
    }
    const discount = Number(data.discount !== undefined ? data.discount : existing.discount);
    const additionalCost = Number(
      data.additionalCost !== undefined ? data.additionalCost : existing.additionalCost
    );
    const grandTotal = Math.max(0, subtotal - discount + additionalCost);
    const eventDate = data.eventDate || existing.eventDate;
    const participantCount = data.participantCount || existing.participantCount;

    const prevSnapshot = existing.packageSnapshot;
    const snapshot: PackageSnapshot = {
      packageId: existing.packageId,
      packageName: prevSnapshot?.packageName || 'Event & Gathering',
      destination: prevSnapshot?.destination || '',
      duration: prevSnapshot?.duration || '',
      itinerary: data.itinerary || prevSnapshot?.itinerary || [],
      included: data.included || prevSnapshot?.included || [],
      excluded: data.excluded || prevSnapshot?.excluded || [],
      facilities: prevSnapshot?.facilities || [],
      notes: data.notes || prevSnapshot?.notes || '',
      participantCount,
      eventDate,
      pricing: prevSnapshot?.pricing,
      lineItems: data.lineItems || [],
      subtotal,
      discount,
      additionalCost,
      grandTotal,
    };

    const versionsCol = await this.versionsCol();
    const quotationsCol = await this.quotationsCol();

    await versionsCol.insertOne({
      id: `EQV-${Date.now()}-${nextVersionNumber}`,
      quotationId: existing.id,
      versionNumber: nextVersionNumber,
      itinerary: snapshot.itinerary,
      included: snapshot.included,
      excluded: snapshot.excluded,
      notes: snapshot.notes,
      lineItems: data.lineItems || [],
      subtotal,
      discount,
      additionalCost,
      grandTotal,
      packageSnapshot: snapshot,
      revisionNotes: data.revisionNotes || '',
      createdBy: 'admin',
      createdAt: now,
    } as any);

    await quotationsCol.updateOne(
      { id: existing.id },
      {
        $set: {
          currentVersion: nextVersionNumber,
          status: 'PROPOSAL_SENT',
          subtotal,
          discount,
          additionalCost,
          grandTotal,
          eventDate,
          participantCount,
          validUntil: data.validUntil || existing.validUntil,
          packageSnapshot: snapshot,
          updatedAt: now,
        },
      }
    );

    if (existing.requestId) {
      await this.updateRequestStatus(existing.requestId, 'PROPOSAL_SENT');
    }

    return (await this.getQuotationById(existing.id))!;
  }

  async requestRevision(quotationId: string, revisionNotes: string): Promise<boolean> {
    const q = await this.getQuotationById(quotationId);
    if (!q) return false;

    const now = new Date().toISOString();
    const quotationsCol = await this.quotationsCol();
    await quotationsCol.updateOne(
      { id: q.id },
      { $set: { status: 'REVISION_REQUESTED', updatedAt: now } }
    );

    if (q.requestId) {
      await this.updateRequestStatus(q.requestId, 'REVISION_REQUESTED');
    }

    const versions = await this.getQuotationVersions(q.id);
    if (versions.length > 0) {
      const latest = versions[versions.length - 1];
      const versionsCol = await this.versionsCol();
      await versionsCol.updateOne({ id: latest.id }, { $set: { revisionNotes } });
    }

    return true;
  }

  async setQuotationBookingId(quotationId: string, bookingId: string): Promise<void> {
    const cleanQId = assertSafeString(quotationId, 'quotationId');
    const cleanBId = assertSafeString(bookingId, 'bookingId');
    const now = new Date().toISOString();
    const quotationsCol = await this.quotationsCol();
    await quotationsCol.updateOne(
      { id: cleanQId },
      { $set: { bookingId: cleanBId, status: 'APPROVED', updatedAt: now } }
    );

    const q = await this.getQuotationById(cleanQId);
    if (q?.requestId) {
      await this.updateRequestStatus(q.requestId, 'APPROVED');
    }
  }
}

export const gatheringRepo = new GatheringRepository();

export function createGatheringRepo(_unused?: unknown) {
  return {
    seedDefaultPackages: () => gatheringRepo.seedDefaultPackages(),
    getPackages: (includeUnpublished?: boolean) => gatheringRepo.getPackages(includeUnpublished),
    getPackageById: (id: string) => gatheringRepo.getPackageById(id),
    createPackage: (pkg: any) => gatheringRepo.createPackage(pkg),
    updatePackage: (id: string, pkg: any) => gatheringRepo.updatePackage(id, pkg),
    togglePublishPackage: (id: string) => gatheringRepo.togglePublishPackage(id),
    archivePackage: (id: string) => gatheringRepo.archivePackage(id),
    deletePackage: (id: string) => gatheringRepo.deletePackage(id),
    getRequests: () => gatheringRepo.getRequests(),
    getRequestById: (id: string) => gatheringRepo.getRequestById(id),
    getRequestByToken: (t: string) => gatheringRepo.getRequestByToken(t),
    createRequest: (req: any) => gatheringRepo.createRequest(req),
    updateRequestStatus: (id: string, s: any) => gatheringRepo.updateRequestStatus(id, s),
    getQuotations: () => gatheringRepo.getQuotations(),
    getQuotationById: (id: string) => gatheringRepo.getQuotationById(id),
    getQuotationByRequestId: (rId: string) => gatheringRepo.getQuotationByRequestId(rId),
    getQuotationVersions: (qId: string) => gatheringRepo.getQuotationVersions(qId),
    createQuotation: (d: any) => gatheringRepo.createQuotation(d),
    createQuotationVersion: (id: string, d: any) => gatheringRepo.createQuotationVersion(id, d),
    requestRevision: (id: string, n: string) => gatheringRepo.requestRevision(id, n),
    setQuotationBookingId: (id: string, bId: string) => gatheringRepo.setQuotationBookingId(id, bId),
  };
}
