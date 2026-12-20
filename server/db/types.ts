// ==============================================================================
// SMART JOURNEY — MONGODB DOMAIN & DOCUMENT TYPES
// Replaces legacy SQL Row / DatabaseClient types with native MongoDB documents.
// ==============================================================================

export interface MongoDocumentBase {
  _id?: unknown;
}

export interface PromoCodeEntity {
  id: string;
  code: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  minSpendIDR: number;
  maxDiscount?: number | null;
  validUntil: string;
  maxUsage?: number | null;
  usageCount: number;
  isActive: boolean;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SystemMetaDocument extends MongoDocumentBase {
  metaKey: string;
  metaValue: string;
  updatedAt: string;
}

export interface ServiceLimitDocument extends MongoDocumentBase {
  serviceType: string;
  dailyLimit: number;
  updatedAt: string;
}

export interface TransportDataDocument extends MongoDocumentBase {
  category: string;
  data: any;
  updatedAt: string;
}

export interface AdminDraftDocument extends MongoDocumentBase {
  draftKey: string;
  title: string;
  content: any;
  updatedAt: string;
}

export interface OperationalAssignmentDocument extends MongoDocumentBase {
  id: string;
  bookingId: string;
  bookingCode: string;
  vehicleName: string;
  plateNumber: string;
  driverName: string;
  driverPhone: string;
  guideName?: string | null;
  guidePhone?: string | null;
  status: string;
  note?: string;
  assignedAt: string;
  updatedAt: string;
}
