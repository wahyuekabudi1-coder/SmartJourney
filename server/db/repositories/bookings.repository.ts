// ==============================================================================
// SMART JOURNEY BOOKINGS & PAYMENTS REPOSITORY
// Native MongoDB Atlas implementation with Strict Status Separation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString, safeEscapeRegex } from '../database';
import { normalizeBookingStatus, normalizePaymentStatus } from '../../utils/bookingStatus';

export interface BookingEntity {
  id: string;
  bookingCode: string;
  serviceType: string;
  serviceId?: string;
  serviceName?: string;
  bookingType?: string;
  tourBookingType?: string;
  departureDate?: string;
  fullName: string;
  customerName?: string;
  email: string;
  customerEmail?: string;
  phone: string;
  customerPhone?: string;
  participantsCount: number;
  participantsNames?: string[];
  proofOfPayment?: string;
  status: 'Pending Payment' | 'Pending Confirmation' | 'Confirmed' | 'Completed' | 'Cancelled' | 'Rejected';
  paymentStatus: 'Pending' | 'Paid' | 'Expired' | 'Failed';
  totalPrice: number;
  totalPriceIDR: number;
  baseAmount: number;
  uniqueCode: number;
  paymentAmount: number;
  currency: string;
  language?: 'id' | 'en' | 'zh' | string;
  baseCurrency?: 'IDR';
  exchangeRate?: number;
  exchangeRateSnapshot?: any;
  convertedUnitPrice?: number;
  convertedTotalAmount?: number;
  createdAt: string;
  details?: any;
  tourSnapshot?: any;
  discount?: number;
  promoCode?: string;
  adminNotes?: string;
  paidAt?: string;
  paymentId?: string;
  paymentIntentId?: string;
  checkoutUrl?: string;
  confirmedAt?: string;
  rejectReason?: string;
  verificationHash?: string;
  tripId?: string;
  tripTitle?: string;
  batchId?: string;
  nationalityType?: string;
  totalAmount?: number;
  totalAmountIDR?: number;
  totalAmountUSD?: number;
  finalPaymentAmount?: number;
  totalPaid?: number;
  invoiceNumber?: string;
  gatheringRequestId?: string;
  gatheringQuotationId?: string;
  gatheringQuotationVersion?: number;
}

function asObject<T = any>(val: any, fallback: T = {} as T): T {
  if (val && typeof val === 'object') return val as T;
  if (!val || typeof val !== 'string') return fallback;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

export function parseDiscountNumber(val: any): number {
  if (typeof val === 'number') return Number.isNaN(val) ? 0 : val;
  if (!val) return 0;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (typeof parsed === 'number') return Number.isNaN(parsed) ? 0 : parsed;
      if (parsed && typeof parsed.discount === 'number') return parsed.discount;
      if (parsed && typeof parsed.amount === 'number') return parsed.amount;
    } catch {
      const n = Number(val);
      if (!Number.isNaN(n)) return n;
    }
  }
  if (typeof val === 'object') {
    if (typeof val.discount === 'number') return val.discount;
    if (typeof val.amount === 'number') return val.amount;
  }
  return 0;
}

export function docToBooking(doc: any): BookingEntity {
  const parsedDetails = asObject<any>(doc.details, {});
  const verifiedDiscount = parseDiscountNumber(doc.discount);
  const baseAmount = Number(doc.baseAmount) || 0;
  const uniqueCode = Number(doc.uniqueCode) || 0;
  const totalPriceIDR = Number(doc.totalPriceIDR) || 0;
  const rawPaymentAmount = Number(doc.paymentAmount) || 0;
  const normalizedPaymentStatus = normalizePaymentStatus(doc);
  const normalizedBookingStatus = normalizeBookingStatus(doc, normalizedPaymentStatus);
  const effectiveTotalPayment =
    rawPaymentAmount > 0
      ? rawPaymentAmount
      : baseAmount > 0
        ? Math.max(0, baseAmount - verifiedDiscount + uniqueCode)
        : totalPriceIDR > 0
          ? totalPriceIDR + uniqueCode
          : Number(doc.totalPrice) || 0;

  const toIsoOrStr = (val: any): string | undefined => {
    if (val === null || val === undefined || val === '') return undefined;
    if (val instanceof Date) return Number.isNaN(val.getTime()) ? undefined : val.toISOString();
    return String(val);
  };
  const toOptStr = (val: any): string | undefined => {
    if (val === null || val === undefined || val === '') return undefined;
    return typeof val === 'string' ? val : String(val);
  };

  return {
    id: String(doc.id ?? ''),
    bookingCode: String(doc.bookingCode ?? doc.id ?? ''),
    serviceType: doc.serviceType,
    serviceId: doc.serviceId || undefined,
    serviceName: doc.serviceName || undefined,
    bookingType: doc.bookingType || undefined,
    tourBookingType: doc.tourBookingType || undefined,
    departureDate: toIsoOrStr(doc.departureDate),
    fullName: toOptStr(doc.fullName || doc.customerName) || 'Customer',
    customerName: toOptStr(doc.customerName || doc.fullName) || 'Customer',
    email: toOptStr(doc.email || doc.customerEmail) || '',
    customerEmail: toOptStr(doc.customerEmail || doc.email) || '',
    phone: toOptStr(doc.phone || doc.customerPhone) || '',
    customerPhone: toOptStr(doc.customerPhone || doc.phone) || '',
    participantsCount: Number(doc.participantsCount) || 1,
    participantsNames: asObject<string[]>(doc.participantsNames, []),
    proofOfPayment: doc.proofOfPayment || undefined,
    status: normalizedBookingStatus,
    paymentStatus: normalizedPaymentStatus,
    totalPrice: Number(doc.totalPrice) || 0,
    totalPriceIDR,
    baseAmount:
      baseAmount ||
      (totalPriceIDR > 0 && verifiedDiscount > 0 ? totalPriceIDR + verifiedDiscount : totalPriceIDR),
    uniqueCode,
    paymentAmount: effectiveTotalPayment,
    totalAmount: effectiveTotalPayment,
    totalAmountIDR: effectiveTotalPayment,
    totalAmountUSD: Math.round(effectiveTotalPayment / 15500),
    finalPaymentAmount: effectiveTotalPayment,
    totalPaid: effectiveTotalPayment,
    invoiceNumber: `INV-${String(doc.bookingCode ?? doc.id ?? '')}`,
    currency: doc.currency || parsedDetails.currency || 'IDR',
    language: doc.language || parsedDetails.language || undefined,
    baseCurrency: (doc.baseCurrency || parsedDetails.baseCurrency || 'IDR') as 'IDR',
    exchangeRate:
      doc.exchangeRate !== undefined && Number.isFinite(Number(doc.exchangeRate))
        ? Number(doc.exchangeRate)
        : (parsedDetails.exchangeRate !== undefined && Number.isFinite(Number(parsedDetails.exchangeRate))
            ? Number(parsedDetails.exchangeRate)
            : undefined),
    exchangeRateSnapshot: doc.exchangeRateSnapshot || parsedDetails.exchangeRateSnapshot || undefined,
    convertedUnitPrice:
      doc.convertedUnitPrice !== undefined && Number.isFinite(Number(doc.convertedUnitPrice))
        ? Number(doc.convertedUnitPrice)
        : (parsedDetails.convertedUnitPrice !== undefined && Number.isFinite(Number(parsedDetails.convertedUnitPrice))
            ? Number(parsedDetails.convertedUnitPrice)
            : undefined),
    convertedTotalAmount:
      doc.convertedTotalAmount !== undefined && Number.isFinite(Number(doc.convertedTotalAmount))
        ? Number(doc.convertedTotalAmount)
        : (parsedDetails.convertedTotalAmount !== undefined && Number.isFinite(Number(parsedDetails.convertedTotalAmount))
            ? Number(parsedDetails.convertedTotalAmount)
            : undefined),
    createdAt: toIsoOrStr(doc.createdAt) || new Date().toISOString(),
    details: parsedDetails,
    tourSnapshot: asObject<any>(doc.tourSnapshot, {}),
    discount: verifiedDiscount,
    promoCode: doc.promoCode || undefined,
    adminNotes: doc.adminNotes || undefined,
    paidAt: toIsoOrStr(doc.paidAt),
    paymentId: toOptStr(doc.paymentId),
    paymentIntentId: toOptStr(doc.paymentIntentId),
    checkoutUrl: doc.checkoutUrl || undefined,
    confirmedAt: toIsoOrStr(doc.confirmedAt),
    rejectReason: doc.rejectReason || undefined,
    verificationHash: toOptStr(doc.verificationHash),
    tripId: parsedDetails.tripId || doc.serviceId || undefined,
    tripTitle: parsedDetails.tripTitle || doc.serviceName || undefined,
    batchId: parsedDetails.batchId || undefined,
    nationalityType: parsedDetails.nationalityType || doc.tourBookingType || undefined,
    gatheringRequestId:
      doc.gatheringRequestId ||
      parsedDetails.gatheringRequestId ||
      parsedDetails.requestId ||
      undefined,
    gatheringQuotationId:
      doc.gatheringQuotationId ||
      parsedDetails.gatheringQuotationId ||
      parsedDetails.quotationId ||
      undefined,
    gatheringQuotationVersion:
      doc.gatheringQuotationVersion !== undefined && doc.gatheringQuotationVersion !== null
        ? Number(doc.gatheringQuotationVersion)
        : parsedDetails.gatheringQuotationVersion || parsedDetails.currentVersion || undefined,
  };
}

export class BookingsRepository {
  private async col() {
    return getCollection<BookingEntity>(COLLECTIONS.BOOKINGS);
  }

  async getAll(): Promise<BookingEntity[]> {
    const col = await this.col();
    const docs = await col.find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(docToBooking);
  }

  async getById(id: string): Promise<BookingEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return null;
    const col = await this.col();
    const doc = await col.findOne({ id: cleanId }, { projection: { _id: 0 } });
    return doc ? docToBooking(doc) : null;
  }

  async getByCode(code: string): Promise<BookingEntity | null> {
    const cleanCode = assertSafeString(code, 'bookingCode');
    if (!cleanCode) return null;
    const col = await this.col();
    const exactRegex = { $regex: `^${safeEscapeRegex(cleanCode)}$`, $options: 'i' };
    const doc = await col.findOne(
      {
        $or: [
          { bookingCode: cleanCode },
          { id: cleanCode },
          { bookingCode: exactRegex },
          { id: exactRegex },
        ],
      },
      { projection: { _id: 0 } }
    );
    return doc ? docToBooking(doc) : null;
  }

  async create(booking: Partial<BookingEntity>): Promise<BookingEntity> {
    const col = await this.col();
    const now = new Date().toISOString();
    const id = assertSafeString(booking.id, 'id') || `bk-${Date.now()}`;
    const code =
      assertSafeString(booking.bookingCode, 'bookingCode') ||
      `SJ-${Date.now().toString().slice(-6)}`;

    const details = booking.details || {};
    const gReqId =
      booking.gatheringRequestId ||
      (details as any)?.gatheringRequestId ||
      (details as any)?.requestId ||
      undefined;
    const gQuoId =
      booking.gatheringQuotationId ||
      (details as any)?.gatheringQuotationId ||
      (details as any)?.quotationId ||
      undefined;
    const gQuoVer =
      booking.gatheringQuotationVersion !== undefined
        ? booking.gatheringQuotationVersion
        : (details as any)?.gatheringQuotationVersion ?? undefined;

    const doc: BookingEntity = {
      id,
      bookingCode: code,
      serviceType: booking.serviceType || 'tour',
      serviceId: booking.serviceId || undefined,
      serviceName: booking.serviceName || undefined,
      bookingType: booking.bookingType || undefined,
      tourBookingType: booking.tourBookingType || undefined,
      departureDate: booking.departureDate || undefined,
      fullName: booking.fullName || booking.customerName || 'Customer',
      customerName: booking.customerName || booking.fullName || 'Customer',
      email: booking.email || booking.customerEmail || '',
      customerEmail: booking.customerEmail || booking.email || '',
      phone: booking.phone || booking.customerPhone || '',
      customerPhone: booking.customerPhone || booking.phone || '',
      participantsCount: Number(booking.participantsCount) || 1,
      participantsNames: Array.isArray(booking.participantsNames) ? booking.participantsNames : [],
      proofOfPayment: booking.proofOfPayment || undefined,
      status: booking.status || 'Pending Payment',
      paymentStatus: booking.paymentStatus || 'Pending',
      totalPrice: Number(booking.totalPrice) || 0,
      totalPriceIDR: Number(booking.totalPriceIDR || booking.totalPrice) || 0,
      baseAmount: Number(booking.baseAmount || booking.totalPrice) || 0,
      uniqueCode: Number(booking.uniqueCode) || 0,
      paymentAmount: Number(booking.paymentAmount || booking.totalPrice) || 0,
      currency: booking.currency || 'IDR',
      language: booking.language || details.language || undefined,
      baseCurrency: (booking.baseCurrency || details.baseCurrency || 'IDR') as 'IDR',
      exchangeRate:
        booking.exchangeRate !== undefined && Number.isFinite(Number(booking.exchangeRate))
          ? Number(booking.exchangeRate)
          : (details.exchangeRate !== undefined && Number.isFinite(Number(details.exchangeRate))
              ? Number(details.exchangeRate)
              : undefined),
      exchangeRateSnapshot: booking.exchangeRateSnapshot || details.exchangeRateSnapshot || undefined,
      convertedUnitPrice:
        booking.convertedUnitPrice !== undefined && Number.isFinite(Number(booking.convertedUnitPrice))
          ? Number(booking.convertedUnitPrice)
          : (details.convertedUnitPrice !== undefined && Number.isFinite(Number(details.convertedUnitPrice))
              ? Number(details.convertedUnitPrice)
              : undefined),
      convertedTotalAmount:
        booking.convertedTotalAmount !== undefined && Number.isFinite(Number(booking.convertedTotalAmount))
          ? Number(booking.convertedTotalAmount)
          : (details.convertedTotalAmount !== undefined && Number.isFinite(Number(details.convertedTotalAmount))
              ? Number(details.convertedTotalAmount)
              : undefined),
      createdAt: booking.createdAt || now,
      details,
      tourSnapshot: booking.tourSnapshot || {},
      discount: parseDiscountNumber(booking.discount),
      promoCode: booking.promoCode || undefined,
      adminNotes: booking.adminNotes || undefined,
      paidAt: booking.paidAt || undefined,
      paymentId: booking.paymentId || undefined,
      paymentIntentId: booking.paymentIntentId || undefined,
      checkoutUrl: booking.checkoutUrl || undefined,
      confirmedAt: booking.confirmedAt || undefined,
      rejectReason: booking.rejectReason || undefined,
      verificationHash: booking.verificationHash || undefined,
      gatheringRequestId: gReqId,
      gatheringQuotationId: gQuoId,
      gatheringQuotationVersion: gQuoVer,
    };

    await col.insertOne(doc as any);
    const created = await this.getById(id);
    if (!created) throw new Error(`Failed to retrieve newly created booking ${id}`);
    return created;
  }

  async update(id: string, updates: Partial<BookingEntity>): Promise<BookingEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    const existing = await this.getById(cleanId);
    if (!existing) return null;

    const col = await this.col();
    const updateDoc: Partial<BookingEntity> = {
      serviceType: updates.serviceType !== undefined ? updates.serviceType : existing.serviceType,
      serviceId: updates.serviceId !== undefined ? updates.serviceId : existing.serviceId,
      serviceName: updates.serviceName !== undefined ? updates.serviceName : existing.serviceName,
      departureDate:
        updates.departureDate !== undefined ? updates.departureDate : existing.departureDate,
      fullName: updates.fullName !== undefined ? updates.fullName : existing.fullName,
      customerName:
        updates.customerName !== undefined ? updates.customerName : existing.customerName,
      email: updates.email !== undefined ? updates.email : existing.email,
      customerEmail:
        updates.customerEmail !== undefined ? updates.customerEmail : existing.customerEmail,
      phone: updates.phone !== undefined ? updates.phone : existing.phone,
      customerPhone:
        updates.customerPhone !== undefined ? updates.customerPhone : existing.customerPhone,
      participantsCount:
        updates.participantsCount !== undefined
          ? Number(updates.participantsCount)
          : existing.participantsCount,
      participantsNames:
        updates.participantsNames !== undefined
          ? updates.participantsNames
          : existing.participantsNames || [],
      proofOfPayment:
        updates.proofOfPayment !== undefined ? updates.proofOfPayment : existing.proofOfPayment,
      status: updates.status !== undefined ? updates.status : existing.status,
      paymentStatus:
        updates.paymentStatus !== undefined ? updates.paymentStatus : existing.paymentStatus,
      totalPrice:
        updates.totalPrice !== undefined ? Number(updates.totalPrice) : existing.totalPrice,
      totalPriceIDR:
        updates.totalPriceIDR !== undefined
          ? Number(updates.totalPriceIDR)
          : existing.totalPriceIDR,
      baseAmount:
        updates.baseAmount !== undefined ? Number(updates.baseAmount) : existing.baseAmount,
      uniqueCode:
        updates.uniqueCode !== undefined ? Number(updates.uniqueCode) : existing.uniqueCode,
      paymentAmount:
        updates.paymentAmount !== undefined
          ? Number(updates.paymentAmount)
          : existing.paymentAmount,
      details: updates.details !== undefined ? updates.details : existing.details || {},
      tourSnapshot:
        updates.tourSnapshot !== undefined ? updates.tourSnapshot : existing.tourSnapshot || {},
      discount:
        updates.discount !== undefined
          ? parseDiscountNumber(updates.discount)
          : parseDiscountNumber(existing.discount),
      adminNotes: updates.adminNotes !== undefined ? updates.adminNotes : existing.adminNotes,
      paidAt: updates.paidAt !== undefined ? updates.paidAt : existing.paidAt,
      paymentId: updates.paymentId !== undefined ? updates.paymentId : existing.paymentId,
      paymentIntentId:
        updates.paymentIntentId !== undefined ? updates.paymentIntentId : existing.paymentIntentId,
      checkoutUrl: updates.checkoutUrl !== undefined ? updates.checkoutUrl : existing.checkoutUrl,
      confirmedAt: updates.confirmedAt !== undefined ? updates.confirmedAt : existing.confirmedAt,
      rejectReason: updates.rejectReason !== undefined ? updates.rejectReason : existing.rejectReason,
      verificationHash:
        updates.verificationHash !== undefined
          ? updates.verificationHash
          : existing.verificationHash,
      promoCode: updates.promoCode !== undefined ? updates.promoCode : existing.promoCode,
    };

    await col.updateOne({ id: cleanId }, { $set: updateDoc });
    return this.getById(cleanId);
  }

  async getByPaymentIntentId(intentId: string): Promise<BookingEntity | null> {
    const cleanIntent = assertSafeString(intentId, 'intentId');
    if (!cleanIntent) return null;
    const col = await this.col();
    const doc = await col.findOne(
      { $or: [{ paymentIntentId: cleanIntent }, { paymentId: cleanIntent }] },
      { projection: { _id: 0 } }
    );
    return doc ? docToBooking(doc) : null;
  }

  async updatePaymentIntent(
    idOrCode: string,
    paymentIntentId: string,
    checkoutUrl?: string
  ): Promise<BookingEntity | null> {
    const existing = await this.getByCode(idOrCode);
    if (!existing) return null;

    const col = await this.col();
    await col.updateOne(
      { id: existing.id },
      {
        $set: {
          paymentIntentId,
          checkoutUrl: checkoutUrl || undefined,
          paymentStatus: 'Pending',
          status: 'Pending Payment',
        },
      }
    );
    return this.getById(existing.id);
  }

  async markPaidByWebhook(orderIdOrCode: string, paymentId?: string): Promise<BookingEntity | null> {
    const booking = await this.getByCode(orderIdOrCode);
    if (!booking) return null;

    const col = await this.col();
    const now = new Date().toISOString();
    // CRITICAL BUSINESS RULE: Payment status becomes 'Paid', booking status becomes 'Pending Confirmation' (NEVER auto-confirmed)
    await col.updateOne(
      { id: booking.id },
      {
        $set: {
          paymentStatus: 'Paid',
          status: 'Pending Confirmation',
          paidAt: now,
          paymentId: paymentId || booking.paymentId || undefined,
        },
      }
    );

    return this.getById(booking.id);
  }

  async confirmByAdmin(id: string): Promise<BookingEntity | null> {
    const cleanId = assertSafeString(id, 'id');
    const col = await this.col();
    const existing = await this.getById(cleanId);
    const confirmedAt = existing?.confirmedAt || new Date().toISOString();
    await col.updateOne({ id: cleanId }, { $set: { status: 'Confirmed', confirmedAt } });
    return this.getById(cleanId);
  }

  async getActivePendingUniqueCodes(): Promise<Set<number>> {
    const col = await this.col();
    const now = Date.now();
    const PAYMENT_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours
    const docs = await col
      .find(
        {
          paymentStatus: { $regex: /^(pending|pending payment|unpaid)$/i },
          status: { $not: /^(cancelled|canceled|rejected|failed|expired)$/i },
          uniqueCode: { $gt: 0 },
        },
        { projection: { _id: 0, uniqueCode: 1, createdAt: 1 } }
      )
      .toArray();

    const set = new Set<number>();
    for (const r of docs) {
      const code = Number(r.uniqueCode);
      if (code > 0) {
        const createdAtMs = r.createdAt ? new Date(r.createdAt).getTime() : 0;
        const elapsed = now - createdAtMs;
        const isWithinPaymentWindow =
          createdAtMs > 0 && elapsed >= -60000 && elapsed <= PAYMENT_WINDOW_MS;
        if (isWithinPaymentWindow) {
          set.add(code);
        }
      }
    }
    return set;
  }

  async delete(id: string): Promise<boolean> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return false;
    const col = await this.col();
    const res = await col.deleteOne({ id: cleanId });
    return res.deletedCount > 0;
  }

  async clearAll(): Promise<void> {
    const col = await this.col();
    await col.deleteMany({});
  }
}

export const bookingsRepo = new BookingsRepository();
