// ==============================================================================
// SMART JOURNEY SHARE TOURS & BATCHES REPOSITORY
// Pure Relational SQL implementation (MySQL / SQLite)
// ==============================================================================

import { DatabaseClient, ShareTourRow, BatchRow } from '../types';
import { getDB } from '../pool';
import { ServicePricingConfig } from '../../../src/utils/servicePricingEngine';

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
}

function parseJsonArray<T = any>(val: any): T[] {
  if (Array.isArray(val)) return val;
  if (!val || typeof val !== 'string') return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseJsonObject<T = any>(val: any): T | null {
  if (!val) return null;
  if (typeof val === 'object') return val as T;
  if (typeof val !== 'string') return null;
  try {
    return JSON.parse(val) as T;
  } catch {
    return null;
  }
}

function rowToShareTour(row: ShareTourRow): ShareTourEntity {
  let highlightArr = parseJsonArray<string>(row.highlight);
  if (highlightArr.length === 0 && row.highlight && typeof row.highlight === 'string') {
    highlightArr = [row.highlight];
  }
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    location: row.location || '',
    category: row.category || 'Open Trip',
    subcategory: row.subcategory || undefined,
    duration: row.duration || '1D',
    days: Number(row.days) || 1,
    nights: Number(row.nights) || 0,
    description: row.description || '',
    coverImage: row.cover_image || '',
    gallery: parseJsonArray<string>(row.gallery),
    highlight: highlightArr,
    included: parseJsonArray<string>(row.included),
    excluded: parseJsonArray<string>(row.excluded),
    facilities: parseJsonArray<string>(row.facilities),
    pickupLocation: row.pickup_location || undefined,
    departureInfo: row.departure_info || undefined,
    additionalInfo: row.additional_info || undefined,
    bookingInfo: row.booking_info || undefined,
    pricingConfig: parseJsonObject<ServicePricingConfig>(row.pricing_config),
    faq: parseJsonArray<any>(row.faq),
    status: row.status || 'published',
    startingPrice: Number(row.starting_price_usd) || 0,
    price: Number(row.starting_price_idr) || 0,
    startingPriceIDR: Number(row.starting_price_idr) || 0,
    wniPrice: Number(row.starting_price_idr) || 0,
    wnaPrice: Number(row.starting_price_usd) || 0,
    wnaPriceIDR: (row.wna_price_idr !== null && row.wna_price_idr !== undefined && Number(row.wna_price_idr) > 0)
      ? Number(row.wna_price_idr)
      : undefined,
    itinerary: parseJsonArray<any>(row.itinerary),
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString()
  };
}

function rowToBatch(row: BatchRow): BatchEntity {
  return {
    id: row.id,
    tripId: row.trip_id,
    departureDate: row.departure_date,
    quota: Number(row.quota) || 10,
    availableSeats: Number(row.available_seats) || 0,
    price: Number(row.price) || 0,
    wnaPriceIDR: (row.wna_price_idr !== null && row.wna_price_idr !== undefined && Number(row.wna_price_idr) > 0)
      ? Number(row.wna_price_idr)
      : undefined,
    status: row.status || 'open'
  };
}

export class ShareToursRepository {
  private async db(): Promise<DatabaseClient> {
    return await getDB();
  }

  async getAllTrips(options: { all?: boolean; includeArchived?: boolean } = {}): Promise<ShareTourEntity[]> {
    const client = await this.db();
    let sql = 'SELECT * FROM share_tours';
    const params: any[] = [];
    if (!options.all) {
      sql += ' WHERE status = ?';
      params.push('published');
    } else if (!options.includeArchived) {
      sql += ' WHERE status != ?';
      params.push('archived');
    }
    sql += ' ORDER BY created_at DESC';
    const rows = await client.query<ShareTourRow>(sql, params);
    return rows.map(rowToShareTour);
  }

  async getTripById(idOrSlug: string): Promise<ShareTourEntity | null> {
    const client = await this.db();
    if (!idOrSlug) return null;
    const cleanId = String(idOrSlug).trim();

    const byIdRows = await client.query<ShareTourRow>(
      'SELECT * FROM share_tours WHERE id = ? LIMIT 1',
      [cleanId]
    );
    if (byIdRows && byIdRows.length > 0) {
      return rowToShareTour(byIdRows[0]);
    }

    const bySlugRows = await client.query<ShareTourRow>(
      'SELECT * FROM share_tours WHERE slug = ? LIMIT 1',
      [cleanId]
    );
    if (bySlugRows && bySlugRows.length > 0) {
      return rowToShareTour(bySlugRows[0]);
    }

    return null;
  }

  async createTrip(trip: Partial<ShareTourEntity>): Promise<ShareTourEntity> {
    const client = await this.db();
    const now = new Date().toISOString();
    const id = trip.id && trip.id.trim() !== '' ? trip.id.trim() : `trip-${Date.now()}`;
    const slug = trip.slug && trip.slug.trim() !== '' ? trip.slug.trim() : `trip-${Date.now()}`;

    const wnaPriceIDR = Number(trip.wnaPriceIDR) || 0;
    const rawWni = Number(trip.startingPriceIDR ?? trip.wniPrice);
    const wniPriceIDR = (rawWni && rawWni >= 10000) ? rawWni : (Number(trip.price) >= 10000 ? Number(trip.price) : 0);
    const derivedUSD = wnaPriceIDR > 0 
      ? Math.round(wnaPriceIDR / 16000) 
      : (wniPriceIDR > 0 ? Math.round(wniPriceIDR / 16000) : (Number(trip.startingPrice) || 0));

    const sql = `
      INSERT INTO share_tours (
        id, title, slug, location, category, subcategory, duration, days, nights, description,
        cover_image, gallery, highlight, included, excluded, facilities,
        pickup_location, departure_info, additional_info, booking_info, pricing_config,
        faq, status, starting_price_idr, starting_price_usd, wna_price_idr, itinerary, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const params = [
      id,
      trip.title || '',
      slug,
      trip.location || '',
      trip.category || 'Open Trip',
      trip.subcategory || null,
      trip.duration || '1D',
      Number(trip.days) || 1,
      Number(trip.nights) || 0,
      trip.description || '',
      trip.coverImage || '',
      JSON.stringify(trip.gallery || []),
      JSON.stringify(trip.highlight || []),
      JSON.stringify(trip.included || []),
      JSON.stringify(trip.excluded || []),
      JSON.stringify(trip.facilities || []),
      trip.pickupLocation || null,
      trip.departureInfo || null,
      trip.additionalInfo || null,
      trip.bookingInfo || null,
      trip.pricingConfig ? JSON.stringify(trip.pricingConfig) : null,
      JSON.stringify(trip.faq || []),
      trip.status || 'published',
      wniPriceIDR,
      derivedUSD,
      wnaPriceIDR,
      JSON.stringify(trip.itinerary || []),
      trip.createdAt || now,
      now
    ];

    await client.execute(sql, params);
    const created = await this.getTripById(id);
    if (!created) throw new Error(`Failed to retrieve created share tour: ${id}`);
    return created;
  }

  async updateTrip(id: string, trip: Partial<ShareTourEntity>): Promise<ShareTourEntity | null> {
    const client = await this.db();
    const existing = await this.getTripById(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const wnaPriceIDR = trip.wnaPriceIDR !== undefined ? Number(trip.wnaPriceIDR) : (existing.wnaPriceIDR || 0);
    const wniPriceIDR = trip.startingPriceIDR !== undefined 
      ? Number(trip.startingPriceIDR) 
      : (trip.wniPrice !== undefined ? Number(trip.wniPrice) : (Number(trip.price) >= 10000 ? Number(trip.price) : existing.startingPriceIDR));
    const derivedUSD = wnaPriceIDR > 0 
      ? Math.round(wnaPriceIDR / 16000) 
      : (wniPriceIDR > 0 ? Math.round(wniPriceIDR / 16000) : existing.startingPrice);

    const nextPricingConfig = trip.pricingConfig !== undefined ? trip.pricingConfig : existing.pricingConfig;

    const sql = `
      UPDATE share_tours SET
        title = ?,
        slug = ?,
        location = ?,
        category = ?,
        subcategory = ?,
        duration = ?,
        days = ?,
        nights = ?,
        description = ?,
        cover_image = ?,
        gallery = ?,
        highlight = ?,
        included = ?,
        excluded = ?,
        facilities = ?,
        pickup_location = ?,
        departure_info = ?,
        additional_info = ?,
        booking_info = ?,
        pricing_config = ?,
        faq = ?,
        status = ?,
        starting_price_idr = ?,
        starting_price_usd = ?,
        wna_price_idr = ?,
        itinerary = ?,
        updated_at = ?
      WHERE id = ?
    `;

    const params = [
      trip.title !== undefined ? trip.title : existing.title,
      trip.slug !== undefined ? trip.slug : existing.slug,
      trip.location !== undefined ? trip.location : existing.location,
      trip.category !== undefined ? trip.category : existing.category,
      trip.subcategory !== undefined ? (trip.subcategory || null) : (existing.subcategory || null),
      trip.duration !== undefined ? trip.duration : existing.duration,
      trip.days !== undefined ? Number(trip.days) : existing.days,
      trip.nights !== undefined ? Number(trip.nights) : existing.nights,
      trip.description !== undefined ? trip.description : existing.description,
      trip.coverImage !== undefined ? trip.coverImage : existing.coverImage,
      JSON.stringify(trip.gallery !== undefined ? trip.gallery : existing.gallery),
      JSON.stringify(trip.highlight !== undefined ? trip.highlight : existing.highlight),
      JSON.stringify(trip.included !== undefined ? trip.included : existing.included),
      JSON.stringify(trip.excluded !== undefined ? trip.excluded : existing.excluded),
      JSON.stringify(trip.facilities !== undefined ? trip.facilities : (existing.facilities || [])),
      trip.pickupLocation !== undefined ? (trip.pickupLocation || null) : (existing.pickupLocation || null),
      trip.departureInfo !== undefined ? (trip.departureInfo || null) : (existing.departureInfo || null),
      trip.additionalInfo !== undefined ? (trip.additionalInfo || null) : (existing.additionalInfo || null),
      trip.bookingInfo !== undefined ? (trip.bookingInfo || null) : (existing.bookingInfo || null),
      nextPricingConfig ? JSON.stringify(nextPricingConfig) : null,
      JSON.stringify(trip.faq !== undefined ? trip.faq : existing.faq),
      trip.status !== undefined ? trip.status : existing.status,
      wniPriceIDR,
      derivedUSD,
      wnaPriceIDR,
      JSON.stringify(trip.itinerary !== undefined ? trip.itinerary : existing.itinerary),
      now,
      id
    ];

    await client.execute(sql, params);
    return await this.getTripById(id);
  }

  async duplicateTrip(id: string): Promise<ShareTourEntity | null> {
    const existing = await this.getTripById(id);
    if (!existing) return null;
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    return await this.createTrip({
      ...existing,
      id: `trip-${suffix}`,
      slug: `${existing.slug}-copy-${suffix}`,
      title: `${existing.title} (Salinan)`,
      status: 'draft',
      createdAt: new Date().toISOString()
    });
  }

  async getTripBookingCount(id: string): Promise<number> {
    const client = await this.db();
    const batches = await this.getAllBatches(id);
    const batchIds = batches.map(b => b.id);
    let total = 0;
    const directRows = await client.query<{ c: number }>(
      'SELECT COUNT(*) AS c FROM bookings WHERE service_id = ? OR details LIKE ?',
      [id, `%"tripId":"${id}"%`]
    );
    total += Number(directRows[0]?.c || 0);
    for (const bid of batchIds) {
      const bRows = await client.query<{ c: number }>(
        'SELECT COUNT(*) AS c FROM bookings WHERE service_id = ?',
        [bid]
      );
      total += Number(bRows[0]?.c || 0);
    }
    return total;
  }

  async deleteTrip(id: string): Promise<{ success: boolean; mode: 'archived' | 'deleted'; bookingCount: number }> {
    const client = await this.db();
    const existing = await this.getTripById(id);
    if (!existing) return { success: false, mode: 'deleted', bookingCount: 0 };

    const bookingCount = await this.getTripBookingCount(id);
    if (bookingCount > 0) {
      // Soft-archive to protect historical bookings
      await client.execute(
        'UPDATE share_tours SET status = ?, updated_at = ? WHERE id = ?',
        ['archived', new Date().toISOString(), id]
      );
      await client.execute(
        'UPDATE batches SET status = ?, updated_at = ? WHERE trip_id = ?',
        ['archived', new Date().toISOString(), id]
      );
      return { success: true, mode: 'archived', bookingCount };
    }

    await client.execute('DELETE FROM batches WHERE trip_id = ?', [id]);
    const res = await client.execute('DELETE FROM share_tours WHERE id = ?', [id]);
    return { success: res.affectedRows > 0, mode: 'deleted', bookingCount: 0 };
  }

  // Batches
  async getAllBatches(tripId?: string): Promise<BatchEntity[]> {
    const client = await this.db();
    let sql = 'SELECT * FROM batches';
    const params: any[] = [];
    if (tripId && tripId.trim()) {
      const cleanParam = tripId.trim();
      const trip = await this.getTripById(cleanParam);
      if (trip) {
        // Support both canonical id and legacy slug for backward-compatibility
        if (trip.slug && trip.slug !== trip.id) {
          sql += ' WHERE (trip_id = ? OR trip_id = ?)';
          params.push(trip.id, trip.slug);
        } else {
          sql += ' WHERE trip_id = ?';
          params.push(trip.id);
        }
      } else {
        sql += ' WHERE trip_id = ?';
        params.push(cleanParam);
      }
    }
    sql += ' ORDER BY departure_date ASC';
    const rows = await client.query<BatchRow>(sql, params);
    return rows.map(rowToBatch);
  }

  async getBatchById(id: string): Promise<BatchEntity | null> {
    const client = await this.db();
    const rows = await client.query<BatchRow>('SELECT * FROM batches WHERE id = ? LIMIT 1', [id]);
    if (!rows || rows.length === 0) return null;
    return rowToBatch(rows[0]);
  }

  async createBatch(batch: Partial<BatchEntity>): Promise<BatchEntity> {
    const client = await this.db();
    const now = new Date().toISOString();
    const id = batch.id && batch.id.trim() !== '' ? batch.id.trim() : `batch-${Date.now()}`;

    // Resolve canonical trip.id for database consistency
    let canonicalTripId = (batch.tripId || '').trim();
    if (canonicalTripId) {
      const matchedTrip = await this.getTripById(canonicalTripId);
      if (matchedTrip) {
        canonicalTripId = matchedTrip.id;
      }
    }

    const wnaPriceIDR = Number(batch.wnaPriceIDR) || 0;

    const sql = `
      INSERT INTO batches (id, trip_id, departure_date, quota, available_seats, price, wna_price_idr, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const params = [
      id,
      canonicalTripId,
      batch.departureDate || '',
      Number(batch.quota) || 10,
      Number(batch.availableSeats !== undefined ? batch.availableSeats : batch.quota) || 10,
      Number(batch.price) || 0,
      wnaPriceIDR,
      batch.status || 'open',
      now,
      now
    ];

    await client.execute(sql, params);
    const created = await this.getBatchById(id);
    if (!created) throw new Error(`Failed to retrieve batch ${id}`);
    return created;
  }

  async updateBatch(id: string, batch: Partial<BatchEntity>): Promise<BatchEntity | null> {
    const client = await this.db();
    const existing = await this.getBatchById(id);
    if (!existing) return null;

    let targetTripId = batch.tripId !== undefined ? String(batch.tripId).trim() : existing.tripId;
    if (targetTripId) {
      const matchedTrip = await this.getTripById(targetTripId);
      if (matchedTrip) {
        targetTripId = matchedTrip.id;
      }
    }

    const wnaPriceIDR = batch.wnaPriceIDR !== undefined ? Number(batch.wnaPriceIDR) : (existing.wnaPriceIDR || 0);

    const sql = `
      UPDATE batches SET
        trip_id = ?,
        departure_date = ?,
        quota = ?,
        available_seats = ?,
        price = ?,
        wna_price_idr = ?,
        status = ?,
        updated_at = ?
      WHERE id = ?
    `;

    const params = [
      targetTripId,
      batch.departureDate !== undefined ? batch.departureDate : existing.departureDate,
      batch.quota !== undefined ? Number(batch.quota) : existing.quota,
      batch.availableSeats !== undefined ? Number(batch.availableSeats) : existing.availableSeats,
      batch.price !== undefined ? Number(batch.price) : existing.price,
      wnaPriceIDR,
      batch.status !== undefined ? batch.status : existing.status,
      new Date().toISOString(),
      id
    ];

    await client.execute(sql, params);
    return await this.getBatchById(id);
  }

  async deleteBatch(id: string): Promise<boolean> {
    const client = await this.db();
    const res = await client.execute('DELETE FROM batches WHERE id = ?', [id]);
    return res.affectedRows > 0;
  }

  async decrementBatchSeats(batchId: string, count: number): Promise<BatchEntity | null> {
    const client = await this.db();
    const batch = await this.getBatchById(batchId);
    if (!batch) return null;
    const newSeats = Math.max(0, batch.availableSeats - count);
    const newStatus = newSeats <= 0 ? 'Closed' : batch.status;
    await client.execute(
      'UPDATE batches SET available_seats = ?, status = ?, updated_at = ? WHERE id = ?',
      [newSeats, newStatus, new Date().toISOString(), batchId]
    );
    return await this.getBatchById(batchId);
  }

  async incrementBatchSeats(batchId: string, count: number): Promise<BatchEntity | null> {
    const client = await this.db();
    const batch = await this.getBatchById(batchId);
    if (!batch) return null;
    const newSeats = Math.min(batch.quota, batch.availableSeats + count);
    const newStatus = newSeats > 0 && batch.status === 'Closed' ? 'open' : batch.status;
    await client.execute(
      'UPDATE batches SET available_seats = ?, status = ?, updated_at = ? WHERE id = ?',
      [newSeats, newStatus, new Date().toISOString(), batchId]
    );
    return await this.getBatchById(batchId);
  }

  async recalculateBatchSeats(batchId?: string): Promise<void> {
    const client = await this.db();
    let batchQuery = 'SELECT id, quota, status FROM batches';
    const params: any[] = [];
    if (batchId) {
      batchQuery += ' WHERE id = ?';
      params.push(batchId);
    }
    const batches = await client.query<{ id: string; quota: number; status: string }>(batchQuery, params);
    const inactiveStatuses = "('cancelled', 'canceled', 'rejected', 'failed', 'expired')";
    const inactivePaymentStatuses = "('failed', 'expired')";

    for (const b of batches) {
      const bookedRows = await client.query<{ total: number }>(
        `SELECT SUM(participants_count) AS total FROM bookings 
         WHERE (service_id = ? OR details LIKE ?)
         AND LOWER(status) NOT IN ${inactiveStatuses}
         AND LOWER(payment_status) NOT IN ${inactivePaymentStatuses}`,
        [b.id, `%"batchId":"${b.id}"%`]
      );
      const totalBooked = Number(bookedRows[0]?.total || 0);
      const quota = Number(b.quota) || 10;
      const available = Math.max(0, quota - totalBooked);
      let newStatus = b.status;
      if (available <= 0 && b.status !== 'archived') {
        newStatus = 'Closed';
      } else if (b.status === 'Closed' && available > 0) {
        newStatus = 'open';
      }
      await client.execute(
        'UPDATE batches SET available_seats = ?, status = ?, updated_at = ? WHERE id = ?',
        [available, newStatus, new Date().toISOString(), b.id]
      );
    }
  }

  async resetAllBatchQuotas(): Promise<void> {
    const client = await this.db();
    await client.execute(
      "UPDATE batches SET available_seats = quota, status = 'open', updated_at = ?",
      [new Date().toISOString()]
    );
  }
}

export const shareToursRepo = new ShareToursRepository();
