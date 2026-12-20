// ==============================================================================
// SMART JOURNEY — SINGLE PRIVATE TOUR RESTORE SEED (SERVER-ONLY)
// Extracted strictly from data/legacy_sqlite_export.json (tours table ONLY).
// Contains ONLY ONE catalog document: tour-ts-one-day-amazing-sunrise-promo-bromo.
// Contains ZERO bookings, payments, invoices, sessions, credentials, system_meta,
// password hashes, or personal data.
// ==============================================================================

import type { TourEntity } from '../repositories/tours.repository';

export const RESTORE_BROMO_TOUR_ID = 'tour-ts-one-day-amazing-sunrise-promo-bromo' as const;
export const RESTORE_BROMO_COLLECTION = 'tours' as const;
export const RESTORE_BROMO_TARGET_DB = 'smartjourney_production' as const;

export const RESTORE_BROMO_EXPECTED = Object.freeze({
  id: RESTORE_BROMO_TOUR_ID,
  name: 'TS — One Day Amazing Sunrise Point Promo Bromo',
  collection: RESTORE_BROMO_COLLECTION,
  targetDatabase: RESTORE_BROMO_TARGET_DB,
  status: 'published' as const,
  wniPrice: 2580000,
  wnaPriceIDR: 2845000,
});

const BROMO_TOUR_DOCUMENT: TourEntity = {
  id: 'tour-ts-one-day-amazing-sunrise-promo-bromo',
  slug: 'tour-ts-one-day-amazing-sunrise-promo-bromo',
  name: 'TS — One Day Amazing Sunrise Point Promo Bromo',
  description:
    'Experience the breathtaking beauty of Mount Bromo on an unforgettable one-day adventure. Begin your journey by witnessing the spectacular sunrise from Amazing Sunrise Point, surrounded by magnificent mountain scenery and a sea of clouds.\n\nContinue exploring the iconic landscapes of Mount Bromo, enjoy panoramic mountain views, and experience the adventure of visiting the famous Bromo Crater.\n\nA perfect one-day escape for travelers who want to discover the natural beauty of Bromo.',
  category: 'Private Tour',
  subcategory: 'One Day Trip',
  days: 1,
  nights: 0,
  duration: '1 Day / One Day Trip',
  startingPrice: 178,
  startingPriceIDR: 2580000,
  wniPrice: 2580000,
  wnaPrice: 178,
  wnaPriceIDR: 2845000,
  rating: 5,
  reviewCount: 0,
  image: '/bromo.png',
  gallery: ['/bromo.png'],
  highlights: [
    'Amazing Sunrise Point',
    'Spectacular Bromo Sunrise',
    'Mount Bromo Panoramic View',
    'Bromo Crater Experience',
    'One Day Bromo Adventure',
  ],
  itinerary: [
    {
      day: 1,
      title: '1 Day / One Day Trip — Amazing Sunrise Point Promo Bromo',
      activities: [
        {
          time: 'Early Morning',
          title: 'Early Morning — Pick-up & Departure',
          description: 'Pick-up at the agreed meeting point. Travel to the Mount Bromo area.',
        },
        {
          time: 'Sunrise',
          title: 'Sunrise Experience',
          description:
            'Transfer by 4WD Jeep to Amazing Sunrise Point. Enjoy the sunrise and mountain panorama. Photo and documentation opportunity.',
        },
        {
          time: 'Explore',
          title: 'Explore Mount Bromo',
          description: 'Continue exploring the Bromo landscape. Enjoy the panoramic views. Visit the Bromo Crater.',
        },
        {
          time: 'Return',
          title: 'Return',
          description: 'Return journey. Drop-off at the agreed location.',
        },
      ],
    },
  ],
  includes: [
    'Transportation according to the selected package.',
    'Bromo 4WD Jeep.',
    'Bromo entrance ticket.',
    'Village contribution.',
    'Toll fee.',
  ],
  excludes: [
    'Personal expenses.',
    'Meals and beverages.',
    'Additional activities outside the itinerary.',
    'Other expenses not specifically listed as included.',
  ],
  facilities: [],
  whatToBring: [],
  pickupLocation: 'Agreed meeting point',
  departureInfo: 'Destinasi: Gunung Bromo, Jawa Timur',
  additionalInfo: 'Destinasi: Gunung Bromo, Jawa Timur | Durasi: 1 Day / One Day Trip',
  bookingInfo:
    'Dynamic pricing dipublikasikan (target gross margin 30% dari harga jual, pembulatan naik ke Rp5.000).',
  faq: [],
  pricingConfig: {
    method: 'automatic',
    isPricingDraft: false,
    manualPriceWNI: 0,
    manualPriceWNA: 0,
    manualPriceType: 'per_person',
    costComponents: [
      {
        id: 'cc-jeep-bromo',
        name: 'Jeep Bromo',
        amount: 550000,
        unitType: 'by_capacity',
        capacity: 5,
        quantity: 1,
        participantCategory: 'all',
        notes: 'Maksimal 5 peserta per Jeep',
      },
      {
        id: 'cc-entrance-wni',
        name: 'Tiket Masuk TNBTS',
        amount: 79000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNI',
        notes: 'Per orang (WNI)',
      },
      {
        id: 'cc-village-wni',
        name: 'Kontribusi Desa',
        amount: 25000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNI',
        notes: 'Per orang (WNI)',
      },
      {
        id: 'cc-entrance-wna',
        name: 'Tiket Masuk TNBTS',
        amount: 255000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNA',
        notes: 'Per orang (WNA)',
      },
      {
        id: 'cc-village-wna',
        name: 'Kontribusi Desa',
        amount: 35000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNA',
        notes: 'Per orang (WNA)',
      },
      {
        id: 'cc-shuttle',
        name: 'Shuttle',
        amount: 950000,
        unitType: 'per_booking',
        quantity: 1,
        participantCategory: 'all',
        notes: 'Per booking/grup',
      },
      {
        id: 'cc-toll',
        name: 'Tol',
        amount: 200000,
        unitType: 'per_booking',
        quantity: 1,
        participantCategory: 'all',
        notes: 'Per booking/grup',
      },
    ],
    marginType: 'percentage',
    marginCalculationBasis: 'gross_margin_on_selling_price',
    marginValue: 30,
    roundingStep: 5000,
    tiers: [],
    supportsWNA: true,
    maxPax: 100,
  },
  status: 'published',
  isDeleted: false,
  isArchived: false,
  createdAt: '2026-12-20T10:12:17.384Z',
  updatedAt: '2026-12-20T14:55:07.121Z',
};

export function cloneBromoTourSeed(): TourEntity {
  return JSON.parse(JSON.stringify(BROMO_TOUR_DOCUMENT)) as TourEntity;
}
