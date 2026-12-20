// ==============================================================================
// SMART JOURNEY REVIEWS REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString, safeEscapeRegex } from '../database';

export interface ReviewEntity {
  id: string;
  name: string;
  rating: number;
  comment: string;
  text?: string;
  date: string;
  service: string;
  serviceType?: string;
  serviceId?: string;
  serviceName?: string;
  bookingCode?: string;
  country?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

function normalizeReview(doc: any): ReviewEntity {
  const comment = doc.comment || doc.text || '';
  const service = doc.service || doc.serviceType || 'tour';
  return {
    id: doc.id,
    name: doc.name || 'Anonymous',
    rating: Number(doc.rating) || 5,
    comment,
    text: comment,
    date: doc.date || '',
    service,
    serviceType: service,
    serviceId: doc.serviceId || undefined,
    serviceName: doc.serviceName || undefined,
    bookingCode: doc.bookingCode || undefined,
    country: doc.country || 'Indonesia',
    status: (doc.status || 'pending') as 'pending' | 'approved' | 'rejected',
    createdAt: doc.createdAt || new Date().toISOString(),
  };
}

export class ReviewsRepository {
  private async col() {
    return getCollection<ReviewEntity>(COLLECTIONS.REVIEWS);
  }

  async getAll(
    options: { onlyApproved?: boolean; service?: string; serviceId?: string } | boolean = false
  ): Promise<ReviewEntity[]> {
    const col = await this.col();
    const filter: Record<string, any> = {};

    let onlyApproved = false;
    let service: string | undefined;
    let serviceId: string | undefined;

    if (typeof options === 'boolean') {
      onlyApproved = options;
    } else if (options && typeof options === 'object') {
      onlyApproved = Boolean(options.onlyApproved);
      service = options.service ? assertSafeString(options.service, 'service') : undefined;
      serviceId = options.serviceId ? assertSafeString(options.serviceId, 'serviceId') : undefined;
    }

    if (onlyApproved) filter.status = 'approved';
    if (service) filter.service = service;
    if (serviceId) filter.serviceId = serviceId;

    const docs = await col.find(filter, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(normalizeReview);
  }

  async findByBookingCodeAndServiceId(bookingCode: string, serviceId?: string): Promise<ReviewEntity[]> {
    const cleanCode = assertSafeString(bookingCode, 'bookingCode');
    if (!cleanCode) return [];
    const col = await this.col();
    const filter: Record<string, any> = {
      bookingCode: { $regex: `^${safeEscapeRegex(cleanCode)}$`, $options: 'i' },
    };
    if (serviceId) {
      filter.serviceId = assertSafeString(serviceId, 'serviceId');
    }
    const docs = await col.find(filter, { projection: { _id: 0 } }).toArray();
    return docs.map(normalizeReview);
  }

  async create(review: Partial<ReviewEntity>): Promise<ReviewEntity> {
    const col = await this.col();
    const id = assertSafeString(review.id, 'id') || `rev-${Date.now()}`;
    const now = new Date().toISOString();
    const service = review.service || review.serviceType || 'tour';
    const comment = review.comment || review.text || '';

    const doc: ReviewEntity = {
      id,
      name: review.name || 'Anonymous',
      rating: Number(review.rating) || 5,
      comment,
      text: comment,
      date: review.date || now.split('T')[0],
      service,
      serviceType: service,
      serviceId: review.serviceId || undefined,
      serviceName: review.serviceName || undefined,
      bookingCode: review.bookingCode || undefined,
      country: review.country || 'Indonesia',
      status: (review.status || 'pending') as 'pending' | 'approved' | 'rejected',
      createdAt: review.createdAt || now,
    };

    await col.insertOne(doc as any);
    return doc;
  }

  async getById(id: string): Promise<ReviewEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return null;
    const col = await this.col();
    const doc = await col.findOne({ id: cleanId }, { projection: { _id: 0 } });
    return doc ? normalizeReview(doc) : null;
  }

  async seedInitialReviews(
    initialReviews: any[]
  ): Promise<{ seeded: number; skipped: number; total: number }> {
    let seeded = 0;
    let skipped = 0;
    for (const r of initialReviews) {
      if (!r.id) continue;
      const existing = await this.getById(r.id);
      if (!existing) {
        await this.create({
          id: r.id,
          name: r.name,
          rating: Number(r.rating) || 5,
          comment: r.text || r.comment || '',
          text: r.text || r.comment || '',
          date: r.date || new Date().toISOString().split('T')[0],
          service: r.serviceType || r.service || 'tour',
          serviceType: r.serviceType || r.service || 'tour',
          serviceId: r.serviceId,
          serviceName: r.serviceName,
          bookingCode: r.bookingCode,
          country: r.country || 'Indonesia',
          status: (r.status || 'approved') as any,
        });
        seeded++;
      } else {
        skipped++;
      }
    }
    return { seeded, skipped, total: initialReviews.length };
  }

  async updateStatus(id: string, status: 'approved' | 'rejected'): Promise<boolean> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return false;
    const col = await this.col();
    const res = await col.updateOne({ id: cleanId }, { $set: { status } });
    return res.matchedCount > 0;
  }
}

export const reviewsRepo = new ReviewsRepository();
