// ==============================================================================
// SMART JOURNEY SHARE TOURS & BATCHES REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';
import type { ServicePricingConfig } from '../../../src/utils/servicePricingEngine';

export interface ShareTourEntity {
  id: string;
  title: string;
  slug: string;
  location: string;
  category: string;
  subcategory?: string;
  duration: string;
  days: number;
  nights: number;
  description: string;
  coverImage: string;
  gallery: string[];
  highlight: string[];
  included: string[];
  excluded: string[];
  facilities?: string[];
  pickupLocation?: string;
  departureInfo?: string;
  additionalInfo?: string;
  bookingInfo?: string;
  pricingConfig?: ServicePricingConfig | null;
  faq: any[];
  status: string;
  startingPrice: number;
  price: number;
  startingPriceIDR: number;
  wniPrice?: number;
  wnaPrice?: number;
  wnaPriceIDR?: number;
  itinerary: any[];
  createdAt: string;
  updatedAt: string;
}

export interface BatchEntity {
  id: string;
  tripId: string;
  departureDate: string;
  quota: number;
  availableSeats: number;
  price: number;
  wnaPriceIDR?: number;
  status: string;
  createdAt?: string;
  updatedAt?: string;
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

function docToShareTour(doc: any): ShareTourEntity {
  let highlightArr = asArray<string>(doc.highlight);
  if (highlightArr.length === 0 && doc.highlight && typeof doc.highlight === 'string') {
    highlightArr = [doc.highlight];
  }
  const startingPriceIDR = Number(doc.startingPriceIDR ?? doc.wniPrice ?? doc.price) || 0;
  const startingPrice = Number(doc.startingPrice ?? doc.wnaPrice) || 0;
  const wnaPriceIDR = Number(doc.wnaPriceIDR) || 0;

  return {
    id: doc.id,
    title: doc.title || '',
    slug: doc.slug || doc.id,
    location: doc.location || '',
    category: doc.category || 'Open Trip',
    subcategory: doc.subcategory || undefined,
    duration: doc.duration || '1D',
    days: Number(doc.days) || 1,
    nights: Number(doc.nights) || 0,
    description: doc.description || '',
    coverImage: doc.coverImage || '',
    gallery: asArray<string>(doc.gallery),
    highlight: highlightArr,
    included: asArray<string>(doc.included),
    excluded: asArray<string>(doc.excluded),
    facilities: asArray<string>(doc.facilities),
    pickupLocation: doc.pickupLocation || undefined,
    departureInfo: doc.departureInfo || undefined,
    additionalInfo: doc.additionalInfo || undefined,
    bookingInfo: doc.bookingInfo || undefined,
    pricingConfig: asObject<ServicePricingConfig>(doc.pricingConfig),
    faq: asArray<any>(doc.faq),
    status: doc.status || 'published',
    startingPrice,
    price: startingPriceIDR,
    startingPriceIDR,
    wniPrice: startingPriceIDR,
    wnaPrice: startingPrice,
    wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
    itinerary: asArray<any>(doc.itinerary),
    createdAt: doc.createdAt || new Date().toISOString(),
    updatedAt: doc.updatedAt || new Date().toISOString(),
  };
}

function docToBatch(doc: any): BatchEntity {
  const wnaPriceIDR = Number(doc.wnaPriceIDR) || 0;
  return {
    id: doc.id,
    tripId: doc.tripId,
    departureDate: doc.departureDate || '',
    quota: Number(doc.quota) || 10,
    availableSeats: Number(doc.availableSeats) || 0,
    price: Number(doc.price) || 0,
    wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
    status: doc.status || 'open',
  };
}

export class ShareToursRepository {
  private async tripsCol() {
    return getCollection<ShareTourEntity>(COLLECTIONS.SHARE_TOURS);
  }

  private async batchesCol() {
    return getCollection<BatchEntity>(COLLECTIONS.BATCHES);
  }

  async getAllTrips(options: { all?: boolean; includeArchived?: boolean } = {}): Promise<ShareTourEntity[]> {
    const col = await this.tripsCol();
    const filter: Record<string, any> = {};
    if (!options.all) {
      filter.status = 'published';
    } else if (!options.includeArchived) {
      filter.status = { $ne: 'archived' };
    }
    const docs = await col.find(filter, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(docToShareTour);
  }

  async getTripById(idOrSlug: string): Promise<ShareTourEntity | null> {
    const cleanId = assertSafeString(idOrSlug, 'tripId');
    if (!cleanId) return null;
    const col = await this.tripsCol();
    const byId = await col.findOne({ id: cleanId }, { projection: { _id: 0 } });
    if (byId) return docToShareTour(byId);
    const bySlug = await col.findOne({ slug: cleanId }, { projection: { _id: 0 } });
    return bySlug ? docToShareTour(bySlug) : null;
  }

  async createTrip(trip: Partial<ShareTourEntity>): Promise<ShareTourEntity> {
    const col = await this.tripsCol();
    const now = new Date().toISOString();
    const id = assertSafeString(trip.id, 'id') || `trip-${Date.now()}`;
    const slug = assertSafeString(trip.slug, 'slug') || id;

    const wnaPriceIDR = Number(trip.wnaPriceIDR) || 0;
    const rawWni = Number(trip.startingPriceIDR ?? trip.wniPrice);
    const wniPriceIDR =
      rawWni && rawWni >= 10000 ? rawWni : Number(trip.price) >= 10000 ? Number(trip.price) : 0;
    const derivedUSD =
      wnaPriceIDR > 0
        ? Math.round(wnaPriceIDR / 16000)
        : wniPriceIDR > 0
          ? Math.round(wniPriceIDR / 16000)
          : Number(trip.startingPrice) || 0;

    const doc: ShareTourEntity = {
      id,
      title: trip.title || '',
      slug,
      location: trip.location || '',
      category: trip.category || 'Open Trip',
      subcategory: trip.subcategory || undefined,
      duration: trip.duration || '1D',
      days: Number(trip.days) || 1,
      nights: Number(trip.nights) || 0,
      description: trip.description || '',
      coverImage: trip.coverImage || '',
      gallery: asArray<string>(trip.gallery),
      highlight: asArray<string>(trip.highlight),
      included: asArray<string>(trip.included),
      excluded: asArray<string>(trip.excluded),
      facilities: asArray<string>(trip.facilities),
      pickupLocation: trip.pickupLocation || undefined,
      departureInfo: trip.departureInfo || undefined,
      additionalInfo: trip.additionalInfo || undefined,
      bookingInfo: trip.bookingInfo || undefined,
      pricingConfig: trip.pricingConfig ?? null,
      faq: asArray<any>(trip.faq),
      status: trip.status || 'published',
      startingPrice: derivedUSD,
      price: wniPriceIDR,
      startingPriceIDR: wniPriceIDR,
      wniPrice: wniPriceIDR,
      wnaPrice: derivedUSD,
      wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
      itinerary: asArray<any>(trip.itinerary),
      createdAt: trip.createdAt || now,
      updatedAt: now,
    };

    await col.insertOne(doc as any);
    const created = await this.getTripById(id);
    if (!created) throw new Error(`Failed to retrieve created share tour: ${id}`);
    return created;
  }

  async updateTrip(id: string, trip: Partial<ShareTourEntity>): Promise<ShareTourEntity | null> {
    const existing = await this.getTripById(id);
    if (!existing) return null;

    const col = await this.tripsCol();
    const now = new Date().toISOString();
    const wnaPriceIDR =
      trip.wnaPriceIDR !== undefined ? Number(trip.wnaPriceIDR) : existing.wnaPriceIDR || 0;
    const wniPriceIDR =
      trip.startingPriceIDR !== undefined
        ? Number(trip.startingPriceIDR)
        : trip.wniPrice !== undefined
          ? Number(trip.wniPrice)
          : Number(trip.price) >= 10000
            ? Number(trip.price)
            : existing.startingPriceIDR;
    const derivedUSD =
      wnaPriceIDR > 0
        ? Math.round(wnaPriceIDR / 16000)
        : wniPriceIDR > 0
          ? Math.round(wniPriceIDR / 16000)
          : existing.startingPrice;

    const nextPricingConfig =
      trip.pricingConfig !== undefined ? trip.pricingConfig : existing.pricingConfig;

    const updateDoc: Partial<ShareTourEntity> = {
      title: trip.title !== undefined ? trip.title : existing.title,
      slug: trip.slug !== undefined ? trip.slug : existing.slug,
      location: trip.location !== undefined ? trip.location : existing.location,
      category: trip.category !== undefined ? trip.category : existing.category,
      subcategory: trip.subcategory !== undefined ? trip.subcategory : existing.subcategory,
      duration: trip.duration !== undefined ? trip.duration : existing.duration,
      days: trip.days !== undefined ? Number(trip.days) : existing.days,
      nights: trip.nights !== undefined ? Number(trip.nights) : existing.nights,
      description: trip.description !== undefined ? trip.description : existing.description,
      coverImage: trip.coverImage !== undefined ? trip.coverImage : existing.coverImage,
      gallery: trip.gallery !== undefined ? asArray(trip.gallery) : existing.gallery,
      highlight: trip.highlight !== undefined ? asArray(trip.highlight) : existing.highlight,
      included: trip.included !== undefined ? asArray(trip.included) : existing.included,
      excluded: trip.excluded !== undefined ? asArray(trip.excluded) : existing.excluded,
      facilities:
        trip.facilities !== undefined ? asArray(trip.facilities) : existing.facilities || [],
      pickupLocation:
        trip.pickupLocation !== undefined ? trip.pickupLocation : existing.pickupLocation,
      departureInfo: trip.departureInfo !== undefined ? trip.departureInfo : existing.departureInfo,
      additionalInfo:
        trip.additionalInfo !== undefined ? trip.additionalInfo : existing.additionalInfo,
      bookingInfo: trip.bookingInfo !== undefined ? trip.bookingInfo : existing.bookingInfo,
      pricingConfig: nextPricingConfig ?? null,
      faq: trip.faq !== undefined ? asArray(trip.faq) : existing.faq,
      status: trip.status !== undefined ? trip.status : existing.status,
      startingPriceIDR: wniPriceIDR,
      price: wniPriceIDR,
      wniPrice: wniPriceIDR,
      startingPrice: derivedUSD,
      wnaPrice: derivedUSD,
      wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
      itinerary: trip.itinerary !== undefined ? asArray(trip.itinerary) : existing.itinerary,
      updatedAt: now,
    };

    await col.updateOne({ id: existing.id }, { $set: updateDoc });
    return this.getTripById(existing.id);
  }

  async duplicateTrip(id: string): Promise<ShareTourEntity | null> {
    const existing = await this.getTripById(id);
    if (!existing) return null;
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    return this.createTrip({
      ...existing,
      id: `trip-${suffix}`,
      slug: `${existing.slug}-copy-${suffix}`,
      title: `${existing.title} (Salinan)`,
      status: 'draft',
      createdAt: new Date().toISOString(),
    });
  }

  async getTripBookingCount(id: string): Promise<number> {
    const cleanId = assertSafeString(id, 'id');
    const batches = await this.getAllBatches(cleanId);
    const batchIds = batches.map((b) => b.id);
    const bookingsCol = await getCollection(COLLECTIONS.BOOKINGS);

    const orClauses: Record<string, any>[] = [
      { serviceId: cleanId },
      { 'details.tripId': cleanId },
    ];
    if (batchIds.length > 0) {
      orClauses.push({ serviceId: { $in: batchIds } });
      orClauses.push({ 'details.batchId': { $in: batchIds } });
    }
    return bookingsCol.countDocuments({ $or: orClauses });
  }

  async deleteTrip(
    id: string
  ): Promise<{ success: boolean; mode: 'archived' | 'deleted'; bookingCount: number }> {
    const existing = await this.getTripById(id);
    if (!existing) return { success: false, mode: 'deleted', bookingCount: 0 };

    const tripsCol = await this.tripsCol();
    const batchesCol = await this.batchesCol();
    const bookingCount = await this.getTripBookingCount(existing.id);
    const now = new Date().toISOString();

    if (bookingCount > 0) {
      await tripsCol.updateOne(
        { id: existing.id },
        { $set: { status: 'archived', updatedAt: now } }
      );
      await batchesCol.updateMany(
        { tripId: existing.id },
        { $set: { status: 'archived', updatedAt: now } }
      );
      return { success: true, mode: 'archived', bookingCount };
    }

    await batchesCol.deleteMany({ tripId: existing.id });
    const res = await tripsCol.deleteOne({ id: existing.id });
    return { success: res.deletedCount > 0, mode: 'deleted', bookingCount: 0 };
  }

  // Batches
  async getAllBatches(tripId?: string): Promise<BatchEntity[]> {
    const col = await this.batchesCol();
    const filter: Record<string, any> = {};
    if (tripId && tripId.trim()) {
      const cleanParam = assertSafeString(tripId, 'tripId');
      const trip = await this.getTripById(cleanParam);
      if (trip) {
        if (trip.slug && trip.slug !== trip.id) {
          filter.tripId = { $in: [trip.id, trip.slug] };
        } else {
          filter.tripId = trip.id;
        }
      } else {
        filter.tripId = cleanParam;
      }
    }
    const docs = await col.find(filter, { projection: { _id: 0 } }).sort({ departureDate: 1 }).toArray();
    return docs.map(docToBatch);
  }

  async getBatchById(id: string): Promise<BatchEntity | null> {
    const cleanId = assertSafeString(id, 'batchId');
    if (!cleanId) return null;
    const col = await this.batchesCol();
    const doc = await col.findOne({ id: cleanId }, { projection: { _id: 0 } });
    return doc ? docToBatch(doc) : null;
  }

  async createBatch(batch: Partial<BatchEntity>): Promise<BatchEntity> {
    const col = await this.batchesCol();
    const now = new Date().toISOString();
    const id = assertSafeString(batch.id, 'id') || `batch-${Date.now()}`;

    let canonicalTripId = assertSafeString(batch.tripId, 'tripId');
    if (canonicalTripId) {
      const matchedTrip = await this.getTripById(canonicalTripId);
      if (matchedTrip) canonicalTripId = matchedTrip.id;
    }

    const wnaPriceIDR = Number(batch.wnaPriceIDR) || 0;
    const quota = Number(batch.quota) || 10;
    const availableSeats =
      batch.availableSeats !== undefined ? Number(batch.availableSeats) : quota;

    const doc: BatchEntity = {
      id,
      tripId: canonicalTripId,
      departureDate: batch.departureDate || '',
      quota,
      availableSeats,
      price: Number(batch.price) || 0,
      wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
      status: batch.status || 'open',
      createdAt: now,
      updatedAt: now,
    };

    await col.insertOne(doc as any);
    const created = await this.getBatchById(id);
    if (!created) throw new Error(`Failed to retrieve batch ${id}`);
    return created;
  }

  async updateBatch(id: string, batch: Partial<BatchEntity>): Promise<BatchEntity | null> {
    const cleanId = assertSafeString(id, 'batchId');
    const existing = await this.getBatchById(cleanId);
    if (!existing) return null;

    let targetTripId =
      batch.tripId !== undefined ? assertSafeString(batch.tripId, 'tripId') : existing.tripId;
    if (targetTripId) {
      const matchedTrip = await this.getTripById(targetTripId);
      if (matchedTrip) targetTripId = matchedTrip.id;
    }

    const wnaPriceIDR =
      batch.wnaPriceIDR !== undefined ? Number(batch.wnaPriceIDR) : existing.wnaPriceIDR || 0;

    const col = await this.batchesCol();
    await col.updateOne(
      { id: cleanId },
      {
        $set: {
          tripId: targetTripId,
          departureDate:
            batch.departureDate !== undefined ? batch.departureDate : existing.departureDate,
          quota: batch.quota !== undefined ? Number(batch.quota) : existing.quota,
          availableSeats:
            batch.availableSeats !== undefined
              ? Number(batch.availableSeats)
              : existing.availableSeats,
          price: batch.price !== undefined ? Number(batch.price) : existing.price,
          wnaPriceIDR: wnaPriceIDR > 0 ? wnaPriceIDR : undefined,
          status: batch.status !== undefined ? batch.status : existing.status,
          updatedAt: new Date().toISOString(),
        },
      }
    );

    return this.getBatchById(cleanId);
  }

  async deleteBatch(id: string): Promise<boolean> {
    const cleanId = assertSafeString(id, 'batchId');
    if (!cleanId) return false;
    const col = await this.batchesCol();
    const res = await col.deleteOne({ id: cleanId });
    return res.deletedCount > 0;
  }

  async decrementBatchSeats(batchId: string, count: number): Promise<BatchEntity | null> {
    const batch = await this.getBatchById(batchId);
    if (!batch) return null;
    const newSeats = Math.max(0, batch.availableSeats - count);
    const newStatus = newSeats <= 0 ? 'Closed' : batch.status;
    const col = await this.batchesCol();
    await col.updateOne(
      { id: batch.id },
      { $set: { availableSeats: newSeats, status: newStatus, updatedAt: new Date().toISOString() } }
    );
    return this.getBatchById(batch.id);
  }

  async incrementBatchSeats(batchId: string, count: number): Promise<BatchEntity | null> {
    const batch = await this.getBatchById(batchId);
    if (!batch) return null;
    const newSeats = Math.min(batch.quota, batch.availableSeats + count);
    const newStatus = newSeats > 0 && batch.status === 'Closed' ? 'open' : batch.status;
    const col = await this.batchesCol();
    await col.updateOne(
      { id: batch.id },
      { $set: { availableSeats: newSeats, status: newStatus, updatedAt: new Date().toISOString() } }
    );
    return this.getBatchById(batch.id);
  }

  async recalculateBatchSeats(batchId?: string): Promise<void> {
    const batchesCol = await this.batchesCol();
    const bookingsCol = await getCollection<any>(COLLECTIONS.BOOKINGS);
    const batchFilter: Record<string, any> = batchId
      ? { id: assertSafeString(batchId, 'batchId') }
      : {};
    const batches = await batchesCol
      .find(batchFilter, { projection: { _id: 0, id: 1, quota: 1, status: 1 } })
      .toArray();

    const inactiveStatusRegex = /^(cancelled|canceled|rejected|failed|expired)$/i;
    const inactivePaymentRegex = /^(failed|expired)$/i;

    for (const b of batches) {
      const activeBookings = await bookingsCol
        .find(
          {
            $or: [{ serviceId: b.id }, { 'details.batchId': b.id }],
            status: { $not: inactiveStatusRegex },
            paymentStatus: { $not: inactivePaymentRegex },
          },
          { projection: { _id: 0, participantsCount: 1 } }
        )
        .toArray();

      const totalBooked = activeBookings.reduce(
        (sum, bk) => sum + (Number(bk.participantsCount) || 0),
        0
      );
      const quota = Number(b.quota) || 10;
      const available = Math.max(0, quota - totalBooked);
      let newStatus = b.status;
      if (available <= 0 && b.status !== 'archived') {
        newStatus = 'Closed';
      } else if (b.status === 'Closed' && available > 0) {
        newStatus = 'open';
      }
      await batchesCol.updateOne(
        { id: b.id },
        {
          $set: {
            availableSeats: available,
            status: newStatus,
            updatedAt: new Date().toISOString(),
          },
        }
      );
    }
  }

  async resetAllBatchQuotas(): Promise<void> {
    const col = await this.batchesCol();
    await col.updateMany({}, [
      {
        $set: {
          availableSeats: '$quota',
          status: 'open',
          updatedAt: new Date().toISOString(),
        },
      },
    ]);
  }
}

export const shareToursRepo = new ShareToursRepository();
