// ==============================================================================
// SMART JOURNEY TOURS REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';
import type { ServicePricingConfig } from '../../../src/utils/servicePricingEngine';

export interface TourEntity {
  id: string;
  name: string;
  description: string;
  category: string;
  subcategory?: string;
  location?: string;
  days: number;
  nights: number;
  durationDays?: number;
  durationNights?: number;
  duration: string;
  startingPrice: number;
  startingPriceIDR: number;
  wniPrice: number;
  wnaPrice: number;
  wnaPriceIDR?: number;
  rating: number;
  reviewCount: number;
  image: string;
  gallery?: string[];
  galleryChecklist?: string[];
  highlights: string[];
  itinerary: any[];
  includes?: string[];
  excludes?: string[];
  facilities?: string[];
  whatToBring?: string[];
  pickupLocation?: string;
  departureInfo?: string;
  additionalInfo?: string;
  bookingInfo?: string;
  faq?: Array<{ question: string; answer: string; q?: string; a?: string }>;
  translations?: Partial<Record<'id' | 'en' | 'zh', {
    name?: string;
    description?: string;
    duration?: string;
    category?: string;
    highlights?: string[];
    itinerary?: any[];
    includes?: string[];
    excludes?: string[];
    facilities?: string[];
    faq?: Array<{ question: string; answer: string; q?: string; a?: string }>;
  }>>;
  pricingConfig?: ServicePricingConfig | null;
  status: 'published' | 'draft' | 'unpublished' | 'archived';
  slug?: string;
  isDeleted?: boolean;
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
}

function asArray<T = any>(val: any): T[] {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function asObject<T = any>(val: any): T | null {
  if (!val) return null;
  if (typeof val === 'object') return val as T;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeTourNameForDuplicateCheck(name: string): string {
  return String(name || '')
    .normalize('NFKC')
    .replace(/[–—-]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function docToTour(doc: any): TourEntity {
  const statusStr = String(doc.status || 'published').toLowerCase();
  const normalizedStatus =
    statusStr === 'published' ||
    statusStr === 'draft' ||
    statusStr === 'archived' ||
    statusStr === 'unpublished'
      ? (statusStr as 'published' | 'draft' | 'archived' | 'unpublished')
      : 'published';

  const wniPrice = Number(doc.wniPrice ?? doc.startingPriceIDR) || 0;
  const wnaPriceIDR = Number(doc.wnaPriceIDR) || 0;
  const wnaPrice = Number(doc.wnaPrice ?? doc.startingPrice) || 0;
  const days = Number(doc.days ?? doc.durationDays) || 1;
  const nights = doc.nights !== undefined ? Number(doc.nights) : Number(doc.durationNights) || 0;

  return {
    id: doc.id,
    name: doc.name || '',
    description: doc.description || '',
    category: doc.category || 'Private Tour',
    subcategory: doc.subcategory || undefined,
    location: doc.location || undefined,
    days,
    nights,
    durationDays: days,
    durationNights: nights,
    duration: doc.duration || `${days}D`,
    startingPrice: Number(doc.startingPrice) || wnaPrice || 0,
    startingPriceIDR: Number(doc.startingPriceIDR) || wniPrice || 0,
    wniPrice,
    wnaPrice,
    wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
    rating: Number(doc.rating) || 5.0,
    reviewCount: Number(doc.reviewCount) || 0,
    image: doc.image || '',
    gallery: asArray<string>(doc.gallery),
    galleryChecklist: asArray<string>(doc.galleryChecklist),
    highlights: asArray<string>(doc.highlights),
    itinerary: asArray<any>(doc.itinerary),
    includes: asArray<string>(doc.includes),
    excludes: asArray<string>(doc.excludes),
    facilities: asArray<string>(doc.facilities),
    whatToBring: asArray<string>(doc.whatToBring),
    pickupLocation: doc.pickupLocation || undefined,
    departureInfo: doc.departureInfo || undefined,
    additionalInfo: doc.additionalInfo || undefined,
    bookingInfo: doc.bookingInfo || undefined,
    faq: asArray<any>(doc.faq),
    translations: asObject(doc.translations) || undefined,
    pricingConfig: asObject<ServicePricingConfig>(doc.pricingConfig),
    status: normalizedStatus,
    slug: doc.slug || doc.id,
    isDeleted: Boolean(doc.isDeleted),
    isArchived: Boolean(doc.isArchived || normalizedStatus === 'archived'),
    createdAt: doc.createdAt || new Date().toISOString(),
    updatedAt: doc.updatedAt || new Date().toISOString(),
  };
}

export class ToursRepository {
  private async col() {
    return getCollection<TourEntity>(COLLECTIONS.TOURS);
  }

  async getAll(options: { all?: boolean; status?: string } = {}): Promise<TourEntity[]> {
    const col = await this.col();
    const filter: Record<string, any> = { isDeleted: { $ne: true } };

    if (!options.all) {
      filter.status = 'published';
    } else if (options.status) {
      filter.status = assertSafeString(options.status, 'status');
    }

    const docs = await col.find(filter, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(docToTour);
  }

  async getById(id: string): Promise<TourEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return null;
    const col = await this.col();
    const doc = await col.findOne({ id: cleanId }, { projection: { _id: 0 } });
    return doc ? docToTour(doc) : null;
  }

  async findDuplicateByNameOrId(id?: string, name?: string, excludeId?: string): Promise<TourEntity | null> {
    const col = await this.col();
    const docs = await col.find({ isDeleted: { $ne: true } }, { projection: { _id: 0 } }).toArray();
    const targetId = id ? assertSafeString(id, 'id') : '';
    const targetNameNorm = name ? normalizeTourNameForDuplicateCheck(name) : '';
    const skipId = excludeId ? assertSafeString(excludeId, 'excludeId') : '';

    for (const doc of docs) {
      if (skipId && doc.id === skipId) continue;
      if (targetId && doc.id === targetId) return docToTour(doc);
      if (targetNameNorm && normalizeTourNameForDuplicateCheck(doc.name || '') === targetNameNorm) {
        return docToTour(doc);
      }
    }
    return null;
  }

  async create(tour: Partial<TourEntity>): Promise<TourEntity> {
    const col = await this.col();
    const now = new Date().toISOString();
    const id = assertSafeString(tour.id, 'id') || `tour-${Date.now()}`;
    const status = tour.status || 'published';

    const wnaPriceIDR = Number(tour.wnaPriceIDR) || 0;
    const wniPriceIDR = Number(tour.startingPriceIDR) || Number(tour.wniPrice) || 0;
    const derivedUSD =
      wnaPriceIDR > 0
        ? Math.round(wnaPriceIDR / 16000)
        : wniPriceIDR > 0
          ? Math.round(wniPriceIDR / 16000)
          : Number(tour.startingPrice) || Number(tour.wnaPrice) || 0;
    const days = Number(tour.days ?? tour.durationDays) || 1;
    const nights = tour.nights !== undefined ? Number(tour.nights) : Number(tour.durationNights) || 0;

    const doc: TourEntity = {
      id,
      slug: tour.slug || id,
      name: tour.name || '',
      description: tour.description || '',
      category: tour.category || 'Private Tour',
      subcategory: tour.subcategory || undefined,
      location: tour.location || undefined,
      days,
      nights,
      durationDays: days,
      durationNights: nights,
      duration: tour.duration || `${days}D`,
      startingPrice: derivedUSD,
      startingPriceIDR: wniPriceIDR,
      wniPrice: wniPriceIDR,
      wnaPrice: derivedUSD,
      wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
      rating: Number(tour.rating) || 5.0,
      reviewCount: Number(tour.reviewCount) || 0,
      image: tour.image || '',
      gallery: asArray<string>(tour.gallery),
      galleryChecklist: asArray<string>(tour.galleryChecklist),
      highlights: asArray<string>(tour.highlights),
      itinerary: asArray<any>(tour.itinerary),
      includes: asArray<string>(tour.includes),
      excludes: asArray<string>(tour.excludes),
      facilities: asArray<string>(tour.facilities),
      whatToBring: asArray<string>(tour.whatToBring),
      pickupLocation: tour.pickupLocation || undefined,
      departureInfo: tour.departureInfo || undefined,
      additionalInfo: tour.additionalInfo || undefined,
      bookingInfo: tour.bookingInfo || undefined,
      faq: asArray<any>(tour.faq),
      translations: asObject(tour.translations) || undefined,
      pricingConfig: tour.pricingConfig ?? null,
      status,
      isDeleted: Boolean(tour.isDeleted),
      isArchived: status === 'archived' || Boolean(tour.isArchived),
      createdAt: tour.createdAt || now,
      updatedAt: now,
    };

    await col.insertOne(doc as any);
    const created = await this.getById(id);
    if (!created) {
      throw new Error(`Failed to retrieve tour ${id} immediately after insert.`);
    }
    return created;
  }

  async update(id: string, tour: Partial<TourEntity>): Promise<TourEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    const existing = await this.getById(cleanId);
    if (!existing) return null;

    const col = await this.col();
    const now = new Date().toISOString();
    const status = tour.status || existing.status;
    const wnaPriceIDR =
      tour.wnaPriceIDR !== undefined ? Number(tour.wnaPriceIDR) : existing.wnaPriceIDR || 0;
    const wniPriceIDR =
      tour.startingPriceIDR !== undefined
        ? Number(tour.startingPriceIDR)
        : tour.wniPrice !== undefined
          ? Number(tour.wniPrice)
          : existing.startingPriceIDR;
    const derivedUSD =
      wnaPriceIDR > 0
        ? Math.round(wnaPriceIDR / 16000)
        : wniPriceIDR > 0
          ? Math.round(wniPriceIDR / 16000)
          : tour.startingPrice !== undefined
            ? Number(tour.startingPrice)
            : existing.startingPrice;

    const nextPricingConfig =
      tour.pricingConfig !== undefined ? tour.pricingConfig : existing.pricingConfig;
    const nextDays =
      tour.days !== undefined
        ? Number(tour.days)
        : tour.durationDays !== undefined
          ? Number(tour.durationDays)
          : existing.days;
    const nextNights =
      tour.nights !== undefined
        ? Number(tour.nights)
        : tour.durationNights !== undefined
          ? Number(tour.durationNights)
          : existing.nights;

    const updateDoc: Partial<TourEntity> = {
      name: tour.name !== undefined ? tour.name : existing.name,
      slug: tour.slug !== undefined ? tour.slug : existing.slug || existing.id,
      description: tour.description !== undefined ? tour.description : existing.description,
      category: tour.category !== undefined ? tour.category : existing.category,
      subcategory: tour.subcategory !== undefined ? tour.subcategory : existing.subcategory,
      location: tour.location !== undefined ? tour.location : existing.location,
      days: nextDays,
      nights: nextNights,
      durationDays: nextDays,
      durationNights: nextNights,
      duration: tour.duration !== undefined ? tour.duration : existing.duration,
      startingPrice: derivedUSD,
      startingPriceIDR: wniPriceIDR,
      wniPrice: wniPriceIDR,
      wnaPrice: derivedUSD,
      wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
      rating: tour.rating !== undefined ? Number(tour.rating) : existing.rating,
      reviewCount: tour.reviewCount !== undefined ? Number(tour.reviewCount) : existing.reviewCount,
      image: tour.image !== undefined ? tour.image : existing.image,
      gallery: tour.gallery !== undefined ? asArray(tour.gallery) : existing.gallery || [],
      galleryChecklist:
        tour.galleryChecklist !== undefined
          ? asArray(tour.galleryChecklist)
          : existing.galleryChecklist || [],
      highlights: tour.highlights !== undefined ? asArray(tour.highlights) : existing.highlights,
      itinerary: tour.itinerary !== undefined ? asArray(tour.itinerary) : existing.itinerary,
      includes: tour.includes !== undefined ? asArray(tour.includes) : existing.includes || [],
      excludes: tour.excludes !== undefined ? asArray(tour.excludes) : existing.excludes || [],
      facilities:
        tour.facilities !== undefined ? asArray(tour.facilities) : existing.facilities || [],
      whatToBring:
        tour.whatToBring !== undefined ? asArray(tour.whatToBring) : existing.whatToBring || [],
      pickupLocation:
        tour.pickupLocation !== undefined ? tour.pickupLocation : existing.pickupLocation,
      departureInfo: tour.departureInfo !== undefined ? tour.departureInfo : existing.departureInfo,
      additionalInfo:
        tour.additionalInfo !== undefined ? tour.additionalInfo : existing.additionalInfo,
      bookingInfo: tour.bookingInfo !== undefined ? tour.bookingInfo : existing.bookingInfo,
      faq: tour.faq !== undefined ? asArray(tour.faq) : existing.faq || [],
      translations:
        tour.translations !== undefined
          ? asObject(tour.translations) || undefined
          : existing.translations,
      pricingConfig: nextPricingConfig ?? null,
      status,
      isArchived: status === 'archived' || (tour.isArchived !== undefined ? Boolean(tour.isArchived) : existing.isArchived),
      isDeleted: tour.isDeleted !== undefined ? Boolean(tour.isDeleted) : Boolean(existing.isDeleted),
      updatedAt: now,
    };

    await col.updateOne({ id: cleanId }, { $set: updateDoc });
    return this.getById(cleanId);
  }

  async duplicate(id: string): Promise<TourEntity | null> {
    const existing = await this.getById(id);
    if (!existing) return null;
    const newId = `tour-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    return this.create({
      ...existing,
      id: newId,
      slug: newId,
      name: `${existing.name} (Salinan)`,
      status: 'draft',
      isDeleted: false,
      isArchived: false,
      createdAt: new Date().toISOString(),
    });
  }

  async getBookingCount(id: string): Promise<number> {
    const cleanId = assertSafeString(id, 'id');
    const bookingsCol = await getCollection(COLLECTIONS.BOOKINGS);
    return bookingsCol.countDocuments({ serviceId: cleanId });
  }

  async delete(
    id: string
  ): Promise<{ success: boolean; id: string; mode: 'archived' | 'deleted'; bookingCount: number }> {
    const cleanId = assertSafeString(id, 'id');
    const existing = await this.getById(cleanId);
    if (!existing) {
      return { success: false, id: cleanId, mode: 'deleted', bookingCount: 0 };
    }

    const col = await this.col();
    const bookingCount = await this.getBookingCount(cleanId);
    if (bookingCount > 0) {
      await col.updateOne(
        { id: cleanId },
        {
          $set: {
            status: 'archived',
            isArchived: true,
            isDeleted: true,
            updatedAt: new Date().toISOString(),
          },
        }
      );
      return { success: true, id: cleanId, mode: 'archived', bookingCount };
    }

    await col.deleteOne({ id: cleanId });
    return { success: true, id: cleanId, mode: 'deleted', bookingCount: 0 };
  }

  async setStatus(
    id: string,
    status: 'published' | 'draft' | 'archived' | 'unpublished'
  ): Promise<TourEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    const col = await this.col();
    await col.updateOne(
      { id: cleanId },
      {
        $set: {
          status,
          isArchived: status === 'archived',
          updatedAt: new Date().toISOString(),
        },
      }
    );
    return this.getById(cleanId);
  }
}

export const toursRepo = new ToursRepository();
