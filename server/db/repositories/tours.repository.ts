// ==============================================================================
// SMART JOURNEY TOURS REPOSITORY
// Pure Relational SQL implementation (MySQL / SQLite) with Parameterized Queries
// ==============================================================================

import { DatabaseClient, TourRow } from '../types';
import { getDB } from '../pool';
import { ServicePricingConfig } from '../../../src/utils/servicePricingEngine';

export interface TourEntity {
  id: string;
  name: string;
  description: string;
  category: string;
  subcategory?: string;
  days: number;
  nights: number;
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
  pricingConfig?: ServicePricingConfig | null;
  status: 'published' | 'draft' | 'unpublished' | 'archived';
  slug?: string;
  isDeleted?: boolean;
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
}

function parseJsonArray<T = any>(val: any, fallback: T[] = []): T[] {
  if (Array.isArray(val)) return val;
  if (!val || typeof val !== 'string') return fallback;
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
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

function rowToTour(row: TourRow): TourEntity {
  const statusStr = (row.status || 'published').toLowerCase();
  const normalizedStatus = (statusStr === 'published' || statusStr === 'draft' || statusStr === 'archived' || statusStr === 'unpublished')
    ? statusStr as 'published' | 'draft' | 'archived' | 'unpublished'
    : 'published';

  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    category: row.category || 'Private Tour',
    subcategory: row.subcategory || undefined,
    days: Number(row.days) || 1,
    nights: Number(row.nights) || 0,
    duration: row.duration || `${row.days || 1}D`,
    startingPrice: Number(row.starting_price_usd) || Number(row.wna_price) || 0,
    startingPriceIDR: Number(row.starting_price_idr) || Number(row.wni_price) || 0,
    wniPrice: Number(row.wni_price) || Number(row.starting_price_idr) || 0,
    wnaPrice: Number(row.wna_price) || Number(row.starting_price_usd) || 0,
    wnaPriceIDR: (row.wna_price_idr !== null && row.wna_price_idr !== undefined && Number(row.wna_price_idr) > 0)
      ? Number(row.wna_price_idr)
      : undefined,
    rating: Number(row.rating) || 5.0,
    reviewCount: Number(row.review_count) || 0,
    image: row.image || '',
    gallery: parseJsonArray<string>(row.gallery),
    highlights: parseJsonArray<string>(row.highlights),
    itinerary: parseJsonArray<any>(row.itinerary),
    includes: parseJsonArray<string>(row.includes),
    excludes: parseJsonArray<string>(row.excludes),
    facilities: parseJsonArray<string>(row.facilities),
    whatToBring: parseJsonArray<string>(row.what_to_bring),
    pickupLocation: row.pickup_location || undefined,
    departureInfo: row.departure_info || undefined,
    additionalInfo: row.additional_info || undefined,
    bookingInfo: row.booking_info || undefined,
    faq: parseJsonArray<any>(row.faq),
    pricingConfig: parseJsonObject<ServicePricingConfig>(row.pricing_config),
    status: normalizedStatus,
    slug: (row as any).slug || row.id,
    isDeleted: Boolean(row.is_deleted),
    isArchived: Boolean(row.is_archived || normalizedStatus === 'archived'),
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString()
  };
}

export class ToursRepository {
  private async db(): Promise<DatabaseClient> {
    return await getDB();
  }

  async getAll(options: { all?: boolean; status?: string } = {}): Promise<TourEntity[]> {
    const client = await this.db();
    let sql = 'SELECT * FROM tours WHERE is_deleted = 0';
    const params: any[] = [];

    if (!options.all) {
      sql += ' AND status = ?';
      params.push('published');
    } else if (options.status) {
      sql += ' AND status = ?';
      params.push(options.status);
    }

    sql += ' ORDER BY created_at DESC';

    const rows = await client.query<TourRow>(sql, params);
    return rows.map(rowToTour);
  }

  async getById(id: string): Promise<TourEntity | null> {
    const client = await this.db();
    const rows = await client.query<TourRow>(
      'SELECT * FROM tours WHERE id = ? LIMIT 1',
      [id]
    );
    if (!rows || rows.length === 0) return null;
    return rowToTour(rows[0]);
  }

  async create(tour: Partial<TourEntity>): Promise<TourEntity> {
    const client = await this.db();
    const now = new Date().toISOString();
    const id = (tour.id && tour.id.trim() !== '') ? tour.id.trim() : `tour-${Date.now()}`;
    const status = tour.status || 'published';

    const wnaPriceIDR = Number(tour.wnaPriceIDR) || 0;
    const wniPriceIDR = Number(tour.startingPriceIDR) || Number(tour.wniPrice) || 0;
    const derivedUSD = wnaPriceIDR > 0
      ? Math.round(wnaPriceIDR / 16000)
      : (wniPriceIDR > 0 ? Math.round(wniPriceIDR / 16000) : (Number(tour.startingPrice) || Number(tour.wnaPrice) || 0));

    const sql = `
      INSERT INTO tours (
        id, name, description, category, subcategory, days, nights, duration,
        starting_price_usd, starting_price_idr, wni_price, wna_price, wna_price_idr,
        rating, review_count, image, gallery, highlights, itinerary, includes, excludes,
        facilities, what_to_bring, pickup_location, departure_info, additional_info, booking_info,
        faq, pricing_config, status, is_deleted, is_archived, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const params = [
      id,
      tour.name || '',
      tour.description || '',
      tour.category || 'Private Tour',
      tour.subcategory || null,
      Number(tour.days) || 1,
      Number(tour.nights) || 0,
      tour.duration || `${tour.days || 1}D`,
      derivedUSD,
      wniPriceIDR,
      wniPriceIDR,
      derivedUSD,
      wnaPriceIDR,
      Number(tour.rating) || 5.0,
      Number(tour.reviewCount) || 0,
      tour.image || '',
      JSON.stringify(tour.gallery || []),
      JSON.stringify(tour.highlights || []),
      JSON.stringify(tour.itinerary || []),
      JSON.stringify(tour.includes || []),
      JSON.stringify(tour.excludes || []),
      JSON.stringify(tour.facilities || []),
      JSON.stringify(tour.whatToBring || []),
      tour.pickupLocation || null,
      tour.departureInfo || null,
      tour.additionalInfo || null,
      tour.bookingInfo || null,
      JSON.stringify(tour.faq || []),
      tour.pricingConfig ? JSON.stringify(tour.pricingConfig) : null,
      status,
      0, // is_deleted
      status === 'archived' ? 1 : 0, // is_archived
      tour.createdAt || now,
      now
    ];

    await client.execute(sql, params);
    const created = await this.getById(id);
    if (!created) {
      throw new Error(`Failed to retrieve tour ${id} immediately after insert.`);
    }
    return created;
  }

  async update(id: string, tour: Partial<TourEntity>): Promise<TourEntity | null> {
    const client = await this.db();
    const existing = await this.getById(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const status = tour.status || existing.status;
    const wnaPriceIDR = tour.wnaPriceIDR !== undefined ? Number(tour.wnaPriceIDR) : (existing.wnaPriceIDR || 0);
    const wniPriceIDR = tour.startingPriceIDR !== undefined ? Number(tour.startingPriceIDR) : (tour.wniPrice !== undefined ? Number(tour.wniPrice) : existing.startingPriceIDR);
    const derivedUSD = wnaPriceIDR > 0
      ? Math.round(wnaPriceIDR / 16000)
      : (wniPriceIDR > 0 ? Math.round(wniPriceIDR / 16000) : (tour.startingPrice !== undefined ? Number(tour.startingPrice) : existing.startingPrice));

    const nextPricingConfig = tour.pricingConfig !== undefined ? tour.pricingConfig : existing.pricingConfig;

    const sql = `
      UPDATE tours SET
        name = ?,
        description = ?,
        category = ?,
        subcategory = ?,
        days = ?,
        nights = ?,
        duration = ?,
        starting_price_usd = ?,
        starting_price_idr = ?,
        wni_price = ?,
        wna_price = ?,
        wna_price_idr = ?,
        rating = ?,
        review_count = ?,
        image = ?,
        gallery = ?,
        highlights = ?,
        itinerary = ?,
        includes = ?,
        excludes = ?,
        facilities = ?,
        what_to_bring = ?,
        pickup_location = ?,
        departure_info = ?,
        additional_info = ?,
        booking_info = ?,
        faq = ?,
        pricing_config = ?,
        status = ?,
        is_archived = ?,
        updated_at = ?
      WHERE id = ?
    `;

    const params = [
      tour.name !== undefined ? tour.name : existing.name,
      tour.description !== undefined ? tour.description : existing.description,
      tour.category !== undefined ? tour.category : existing.category,
      tour.subcategory !== undefined ? (tour.subcategory || null) : (existing.subcategory || null),
      tour.days !== undefined ? Number(tour.days) : existing.days,
      tour.nights !== undefined ? Number(tour.nights) : existing.nights,
      tour.duration !== undefined ? tour.duration : existing.duration,
      derivedUSD,
      wniPriceIDR,
      wniPriceIDR,
      derivedUSD,
      wnaPriceIDR,
      tour.rating !== undefined ? Number(tour.rating) : existing.rating,
      tour.reviewCount !== undefined ? Number(tour.reviewCount) : existing.reviewCount,
      tour.image !== undefined ? tour.image : existing.image,
      JSON.stringify(tour.gallery !== undefined ? tour.gallery : (existing.gallery || [])),
      JSON.stringify(tour.highlights !== undefined ? tour.highlights : existing.highlights),
      JSON.stringify(tour.itinerary !== undefined ? tour.itinerary : existing.itinerary),
      JSON.stringify(tour.includes !== undefined ? tour.includes : existing.includes),
      JSON.stringify(tour.excludes !== undefined ? tour.excludes : existing.excludes),
      JSON.stringify(tour.facilities !== undefined ? tour.facilities : (existing.facilities || [])),
      JSON.stringify(tour.whatToBring !== undefined ? tour.whatToBring : existing.whatToBring),
      tour.pickupLocation !== undefined ? (tour.pickupLocation || null) : (existing.pickupLocation || null),
      tour.departureInfo !== undefined ? (tour.departureInfo || null) : (existing.departureInfo || null),
      tour.additionalInfo !== undefined ? (tour.additionalInfo || null) : (existing.additionalInfo || null),
      tour.bookingInfo !== undefined ? (tour.bookingInfo || null) : (existing.bookingInfo || null),
      JSON.stringify(tour.faq !== undefined ? tour.faq : (existing.faq || [])),
      nextPricingConfig ? JSON.stringify(nextPricingConfig) : null,
      status,
      status === 'archived' ? 1 : 0,
      now,
      id
    ];

    await client.execute(sql, params);
    return await this.getById(id);
  }

  async duplicate(id: string): Promise<TourEntity | null> {
    const existing = await this.getById(id);
    if (!existing) return null;
    const newId = `tour-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    return await this.create({
      ...existing,
      id: newId,
      name: `${existing.name} (Salinan)`,
      status: 'draft',
      createdAt: new Date().toISOString()
    });
  }

  async getBookingCount(id: string): Promise<number> {
    const client = await this.db();
    const rows = await client.query<{ c: number }>(
      'SELECT COUNT(*) AS c FROM bookings WHERE service_id = ?',
      [id]
    );
    return Number(rows[0]?.c || 0);
  }

  async delete(id: string): Promise<{ success: boolean; id: string; mode: 'archived' | 'deleted'; bookingCount: number }> {
    const client = await this.db();
    const existing = await this.getById(id);
    if (!existing) {
      return { success: false, id, mode: 'deleted', bookingCount: 0 };
    }

    const bookingCount = await this.getBookingCount(id);
    if (bookingCount > 0) {
      await client.execute(
        'UPDATE tours SET status = ?, is_archived = 1, is_deleted = 1, updated_at = ? WHERE id = ?',
        ['archived', new Date().toISOString(), id]
      );
      return { success: true, id, mode: 'archived', bookingCount };
    } else {
      await client.execute('DELETE FROM tours WHERE id = ?', [id]);
      return { success: true, id, mode: 'deleted', bookingCount: 0 };
    }
  }

  async setStatus(id: string, status: 'published' | 'draft' | 'archived' | 'unpublished'): Promise<TourEntity | null> {
    const client = await this.db();
    const now = new Date().toISOString();
    await client.execute(
      'UPDATE tours SET status = ?, is_archived = ?, updated_at = ? WHERE id = ?',
      [status, status === 'archived' ? 1 : 0, now, id]
    );
    return await this.getById(id);
  }
}

export const toursRepo = new ToursRepository();
