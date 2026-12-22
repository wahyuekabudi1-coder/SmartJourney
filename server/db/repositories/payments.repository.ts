// ==============================================================================
// SMART JOURNEY PAYMENTS REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';

export interface PaymentEntity {
  id: string;
  bookingId: string;
  orderId: string;
  paymentId?: string;
  gateway: string;
  baseAmount: number;
  uniqueCode: number;
  paymentAmount: number;
  paymentMethod?: string;
  paymentStatus: 'Pending' | 'Paid' | 'Expired' | 'Failed';
  rawPayload?: any;
  paidAt?: string;
  createdAt: string;
}

function parsePayload(val: any): any {
  if (!val) return undefined;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return undefined;
    }
  }
  return val;
}

function docToPayment(r: any): PaymentEntity {
  return {
    id: r.id,
    bookingId: r.bookingId || '',
    orderId: r.orderId || '',
    paymentId: r.paymentId || undefined,
    gateway: r.gateway || 'artopay',
    baseAmount: Number(r.baseAmount) || 0,
    uniqueCode: Number(r.uniqueCode) || 0,
    paymentAmount: Number(r.paymentAmount) || 0,
    paymentMethod: r.paymentMethod || undefined,
    paymentStatus: r.paymentStatus || 'Pending',
    rawPayload: parsePayload(r.rawPayload),
    paidAt: r.paidAt || undefined,
    createdAt: r.createdAt || new Date().toISOString(),
  };
}

export class PaymentsRepository {
  private async col() {
    return getCollection<PaymentEntity>(COLLECTIONS.PAYMENTS);
  }

  async getAll(): Promise<PaymentEntity[]> {
    const col = await this.col();
    const docs = await col.find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(docToPayment);
  }

  async getByOrderId(orderId: string): Promise<PaymentEntity | null> {
    const cleanOrderId = assertSafeString(orderId, 'orderId');
    if (!cleanOrderId) return null;
    const col = await this.col();
    const docs = await col
      .find(
        { $or: [{ orderId: cleanOrderId }, { paymentId: cleanOrderId }] },
        { projection: { _id: 0 } }
      )
      .sort({ createdAt: -1 })
      .limit(1)
      .toArray();
    return docs.length > 0 ? docToPayment(docs[0]) : null;
  }

  async create(payment: Partial<PaymentEntity>): Promise<PaymentEntity> {
    const col = await this.col();
    const now = new Date().toISOString();
    const id =
      assertSafeString(payment.id, 'id') ||
      `pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const doc: PaymentEntity = {
      id,
      bookingId: payment.bookingId || '',
      orderId: payment.orderId || '',
      paymentId: payment.paymentId || undefined,
      gateway: payment.gateway || 'artopay',
      baseAmount: Number(payment.baseAmount) || 0,
      uniqueCode: Number(payment.uniqueCode) || 0,
      paymentAmount: Number(payment.paymentAmount) || 0,
      paymentMethod: payment.paymentMethod || undefined,
      paymentStatus: payment.paymentStatus || 'Pending',
      rawPayload: parsePayload(payment.rawPayload),
      paidAt: payment.paidAt || undefined,
      createdAt: payment.createdAt || now,
    };

    await col.insertOne(doc as any);
    return doc;
  }

  async createPaymentRecord(payment: any): Promise<PaymentEntity> {
    return this.create({
      id: payment.id,
      bookingId: payment.bookingId,
      orderId: payment.orderId,
      paymentId: payment.paymentId || payment.paymentIntentId,
      gateway: payment.gateway || payment.paymentMethod || 'artopay',
      baseAmount: Number(payment.baseAmount ?? payment.amount) || 0,
      uniqueCode: Number(payment.uniqueCode) || 0,
      paymentAmount: Number(payment.paymentAmount ?? payment.amount) || 0,
      paymentMethod: payment.paymentMethod,
      paymentStatus: payment.paymentStatus || 'Pending',
      rawPayload: payment.rawPayload || payment.rawCallbackPayload,
      paidAt: payment.paidAt,
      createdAt: payment.createdAt,
    });
  }

  async updateByOrderId(
    orderId: string,
    updates: Partial<PaymentEntity> & { rawCallbackPayload?: any }
  ): Promise<boolean> {
    const existing =
      (updates.paymentId ? await this.getByOrderId(updates.paymentId) : null) ||
      (await this.getByOrderId(orderId));
    if (!existing) return false;
    const now = new Date().toISOString();
    const newStatus = updates.paymentStatus || existing.paymentStatus;
    const paidAt = updates.paidAt || (newStatus === 'Paid' ? existing.paidAt || now : existing.paidAt);
    const rawPayload = updates.rawPayload || updates.rawCallbackPayload || existing.rawPayload;

    const setDoc: Record<string, any> = {
      paymentStatus: newStatus,
      rawPayload: parsePayload(rawPayload),
    };
    if (paidAt) {
      setDoc.paidAt = paidAt;
    }
    if (updates.paymentId) {
      setDoc.paymentId = updates.paymentId;
    }

    const col = await this.col();
    const res = await col.updateOne(
      { id: existing.id },
      { $set: setDoc }
    );
    return res.matchedCount > 0;
  }
}

export const paymentsRepo = new PaymentsRepository();
