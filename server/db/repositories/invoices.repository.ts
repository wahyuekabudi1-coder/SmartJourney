// ==============================================================================
// SMART JOURNEY INVOICES REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';

export interface InvoiceEntity {
  id: string;
  bookingId: string;
  invoiceNumber: string;
  amount: number;
  currency: string;
  status: string;
  customerName?: string;
  customerEmail?: string;
  serviceSummary?: string;
  createdAt: string;
}

function docToInvoice(r: any): InvoiceEntity {
  return {
    id: r.id,
    bookingId: r.bookingId || '',
    invoiceNumber: r.invoiceNumber || '',
    amount: Number(r.amount) || 0,
    currency: r.currency || 'IDR',
    status: r.status || 'UNPAID',
    customerName: r.customerName || undefined,
    customerEmail: r.customerEmail || undefined,
    serviceSummary: r.serviceSummary || undefined,
    createdAt: r.createdAt || new Date().toISOString(),
  };
}

export class InvoicesRepository {
  private async col() {
    return getCollection<InvoiceEntity>(COLLECTIONS.INVOICES);
  }

  async getAll(): Promise<InvoiceEntity[]> {
    const col = await this.col();
    const docs = await col.find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray();
    return docs.map(docToInvoice);
  }

  async getByInvoiceNumber(num: string): Promise<InvoiceEntity | null> {
    const cleanNum = assertSafeString(num, 'invoiceNumber');
    if (!cleanNum) return null;
    const col = await this.col();
    const doc = await col.findOne(
      { $or: [{ invoiceNumber: cleanNum }, { bookingId: cleanNum }] },
      { projection: { _id: 0 } }
    );
    return doc ? docToInvoice(doc) : null;
  }

  async create(invoice: Partial<InvoiceEntity>): Promise<InvoiceEntity> {
    const col = await this.col();
    const now = new Date().toISOString();
    const id = assertSafeString(invoice.id, 'id') || `inv-${Date.now()}`;
    const invoiceNumber = assertSafeString(invoice.invoiceNumber, 'invoiceNumber') || `INV-${Date.now()}`;

    const doc: InvoiceEntity = {
      id,
      bookingId: invoice.bookingId || '',
      invoiceNumber,
      amount: Number(invoice.amount) || 0,
      currency: invoice.currency || 'IDR',
      status: invoice.status || 'UNPAID',
      customerName: invoice.customerName || undefined,
      customerEmail: invoice.customerEmail || undefined,
      serviceSummary: invoice.serviceSummary || undefined,
      createdAt: invoice.createdAt || now,
    };

    await col.insertOne(doc as any);
    return doc;
  }

  async createInvoice(invoice: Partial<InvoiceEntity>): Promise<InvoiceEntity> {
    return this.create(invoice);
  }

  async updateStatus(invoiceNumber: string, status: string): Promise<boolean> {
    const cleanNum = assertSafeString(invoiceNumber, 'invoiceNumber');
    if (!cleanNum) return false;
    const col = await this.col();
    const res = await col.updateMany(
      { $or: [{ invoiceNumber: cleanNum }, { bookingId: cleanNum }] },
      { $set: { status } }
    );
    return res.matchedCount > 0;
  }

  async updateInvoice(invoiceNumber: string, updates: Partial<InvoiceEntity>): Promise<boolean> {
    const cleanNum = assertSafeString(invoiceNumber, 'invoiceNumber');
    if (!cleanNum) return false;
    const setDoc: Partial<InvoiceEntity> = {};
    if (updates.status !== undefined) setDoc.status = updates.status;
    if (updates.amount !== undefined) setDoc.amount = Number(updates.amount) || 0;
    if (updates.customerName !== undefined) setDoc.customerName = updates.customerName;
    if (updates.customerEmail !== undefined) setDoc.customerEmail = updates.customerEmail;
    if (updates.serviceSummary !== undefined) setDoc.serviceSummary = updates.serviceSummary;
    if (Object.keys(setDoc).length === 0) return false;

    const col = await this.col();
    const res = await col.updateMany(
      { $or: [{ invoiceNumber: cleanNum }, { bookingId: cleanNum }] },
      { $set: setDoc }
    );
    return res.matchedCount > 0;
  }
}

export const invoicesRepo = new InvoicesRepository();
