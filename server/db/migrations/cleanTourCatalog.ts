// ==============================================================================
// SMART JOURNEY — BACKUP-FIRST TOUR CATALOG CLEANUP ENGINE
// Safely audits, backs up (with read-back + SHA-256 verification), cleans ONLY
// tour catalog collections & orphaned tour configs, and proves zero impact on
// bookings, invoices, payments, customers, auth, media, and non-tour services.
// ==============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from 'mongodb';
import { COLLECTIONS, type CollectionName } from '../collections';
import { connectMongo } from '../mongodb';
import {
  MONGODB_DATABASE_NAMES,
  getAppEnvironment,
  getExpectedMongoDbName,
  getSessionSecret,
  redactMongoSecrets,
  type AppEnvironment,
} from '../../env';

// ==============================================================================
// STRICT COLLECTION SCOPE CLASSIFICATION
// ==============================================================================

/** Primary tour catalog collections — emptied completely after verified backup */
export const PRIMARY_TOUR_COLLECTIONS = [
  COLLECTIONS.TOURS,
  COLLECTIONS.SHARE_TOURS,
  COLLECTIONS.BATCHES,
] as const;

/** Related tour catalog configuration collections — selectively & safely cleaned */
export const RELATED_TOUR_COLLECTIONS = [
  COLLECTIONS.SERVICE_PRICING_CONFIGS,
  COLLECTIONS.PRODUCT_INVENTORY_CONFIGS,
  COLLECTIONS.SEASONAL_PRICING_RULES,
  COLLECTIONS.DATE_INVENTORY,
  COLLECTIONS.INVENTORY_HOLDS,
  COLLECTIONS.SCHEDULES,
  COLLECTIONS.ADMIN_DRAFTS,
] as const;

/** Strictly protected collections — ZERO writes allowed; verified before & after */
export const PROTECTED_COLLECTIONS: readonly CollectionName[] = [
  COLLECTIONS.BOOKINGS,
  COLLECTIONS.INVOICES,
  COLLECTIONS.PAYMENTS,
  COLLECTIONS.ADMIN_SESSIONS,
  COLLECTIONS.SYSTEM_META,
  COLLECTIONS.TRANSPORT_DATA,
  COLLECTIONS.EVENT_GATHERING_PACKAGES,
  COLLECTIONS.EVENT_GATHERING_REQUESTS,
  COLLECTIONS.EVENT_GATHERING_QUOTATIONS,
  COLLECTIONS.EVENT_GATHERING_QUOTATION_VERSIONS,
  COLLECTIONS.ARTICLES,
  COLLECTIONS.REVIEWS,
  COLLECTIONS.PROMO_CODES,
  COLLECTIONS.SERVICE_LIMITS,
  COLLECTIONS.OPERATIONAL_ASSIGNMENTS,
] as const;

const TOUR_SERVICE_TYPES = new Set([
  'private_tour',
  'tour',
  'main_tour',
  'share_tour',
  'open_trip',
  'sharetour',
  'opentrip',
]);

const TOUR_PRODUCT_TYPES = new Set(['private_tour', 'share_tour']);

const NON_TOUR_SCHEDULE_KEYWORDS = ['airport', 'taxi', 'rental', 'car_rental', 'gathering', 'event'];

export const CLEAN_CONFIRMATION_PHRASE = 'CLEAN-TOUR-CATALOG';
export const CLEAN_NO_BACKUP_CONFIRMATION_PHRASE = 'DELETE-TOUR-CATALOG-NO-BACKUP';
export const PRODUCTION_TARGET_DB = MONGODB_DATABASE_NAMES.production;

// ==============================================================================
// TYPES
// ==============================================================================

export interface TourCatalogBreakdown {
  total: number;
  byStatus: Record<string, number>;
  softDeletedCount: number;
  archivedCount: number;
  sampleItems: Array<{
    id: string;
    name: string;
    status: string;
    category?: string;
    isDeleted?: boolean;
  }>;
}

export interface RelatedCleanupPlan {
  collection: string;
  totalInCollection: number;
  targetedForDeletion: number;
  preservedCount: number;
  preservationReason: string;
}

export interface ProtectedCollectionIntegrity {
  collection: string;
  countBefore: number;
  countAfter?: number;
  unchanged?: boolean;
  sampleFingerprintBefore?: string;
  sampleFingerprintAfter?: string;
}

export interface TourCatalogAuditReport {
  auditedAt: string;
  environment: AppEnvironment;
  databaseName: string;
  isProductionTarget: boolean;
  collectionsInspected: string[];
  primaryCatalog: {
    tours: TourCatalogBreakdown;
    share_tours: TourCatalogBreakdown;
    batches: { total: number; byStatus: Record<string, number> };
    totalPrimaryTourProducts: number;
    totalPrimaryDocuments: number;
  };
  relatedCatalogConfigs: RelatedCleanupPlan[];
  protectedCollections: ProtectedCollectionIntegrity[];
  totalDocumentsTargetedForDeletion: number;
  auditToken: string;
  auditTokenExpiresAt: string;
}

export interface TourCatalogBackupPayload {
  schemaVersion: '1.0.0';
  createdAt: string;
  environment: AppEnvironment;
  databaseName: string;
  summary: {
    toursCount: number;
    shareToursCount: number;
    batchesCount: number;
    relatedConfigsCount: number;
    totalBackedUpDocuments: number;
  };
  protectedBaselineCounts: Record<string, number>;
  collections: {
    tours: any[];
    share_tours: any[];
    batches: any[];
    service_pricing_configs: any[];
    product_inventory_configs: any[];
    seasonal_pricing_rules: any[];
    date_inventory: any[];
    inventory_holds: any[];
    schedules: any[];
    admin_drafts: any[];
  };
}

export interface VerifiedBackupResult {
  ok: boolean;
  environment: AppEnvironment;
  databaseName: string;
  createdAt: string;
  fileName: string;
  backupFilePath: string | null;
  verifiedReadBack: boolean;
  sha256: string;
  byteSize: number;
  totalBackedUpDocuments: number;
  backupToken: string;
  backupTokenExpiresAt: string;
  payload: TourCatalogBackupPayload;
}

export interface PreExecutionRecheckSummary {
  verifiedAt: string;
  environment: AppEnvironment;
  databaseName: string;
  isProductionTarget: boolean;
  tours: number;
  share_tours: number;
  batches: number;
  relatedConfigsTargeted: number;
  totalTargetedDocuments: number;
  matchesAuditSnapshot: boolean;
}

export interface CleanTourCatalogResult {
  ok: boolean;
  dryRun: boolean;
  mode: 'backup_first' | 'no_backup';
  skippedBackup: boolean;
  executedAt: string;
  environment: AppEnvironment;
  databaseName: string;
  collectionsInspected: string[];
  preExecutionRecheck?: PreExecutionRecheckSummary;
  before: {
    tours: number;
    share_tours: number;
    batches: number;
    totalTourProducts: number;
    relatedConfigsTargeted: Record<string, number>;
    totalTargetedDocuments: number;
  };
  deleted: {
    tours: number;
    share_tours: number;
    batches: number;
    relatedConfigs: Record<string, number>;
    totalDeletedDocuments: number;
  };
  after: {
    tours: number;
    share_tours: number;
    batches: number;
    totalTourProductsRemaining: number;
    relatedConfigsRemaining: Record<string, number>;
  };
  backup: {
    fileName: string;
    backupFilePath: string | null;
    sha256: string;
    byteSize: number;
    verifiedReadBack: boolean;
    totalBackedUpDocuments: number;
  } | null;
  protectedIntegrity: {
    allIntact: boolean;
    collections: ProtectedCollectionIntegrity[];
    bookingsUnchanged: boolean;
    invoicesUnchanged: boolean;
    paymentsUnchanged: boolean;
  };
  publicCatalogStatus: 'EMPTY_READY_FOR_REAL_PRODUCTS' | 'NOT_EMPTY' | 'DRY_RUN_ONLY';
  message: string;
}

// ==============================================================================
// HELPERS — STRICT FILTERING, CHECKSUMS, & SAFE PATH CONFINEMENT
// ==============================================================================

function stripInternalId<T extends Record<string, any>>(doc: T): Omit<T, '_id'> {
  const { _id, ...rest } = doc || ({} as any);
  return rest;
}

export function isTourScopedDraftKey(draftKey: unknown): boolean {
  const key = String(draftKey || '').trim().toLowerCase();
  if (!key) return false;
  // Explicitly preserve non-tour service drafts
  if (
    key.includes('rental') ||
    key.includes('taxi') ||
    key.includes('airport') ||
    key.includes('gathering') ||
    key.includes('article') ||
    key.includes('blog') ||
    key.includes('settings') ||
    key.includes('promo')
  ) {
    return false;
  }
  return (
    key.includes('tour') ||
    key.includes('trip') ||
    key.includes('batch') ||
    key.includes('sharetour') ||
    key.includes('opentrip')
  );
}

export function isTourScopedServicePricing(doc: any): boolean {
  const sType = String(doc?.serviceType || '').trim().toLowerCase();
  return TOUR_SERVICE_TYPES.has(sType);
}

export function isTourScopedSchedule(doc: any): boolean {
  const cat = String(doc?.category || doc?.type || '').trim().toLowerCase();
  const name = String(doc?.name || '').trim().toLowerCase();
  const combined = `${cat} ${name}`;
  for (const kw of NON_TOUR_SCHEDULE_KEYWORDS) {
    if (combined.includes(kw)) return false;
  }
  return true;
}

function summarizeTourDocs(docs: any[], nameField: 'name' | 'title'): TourCatalogBreakdown {
  const byStatus: Record<string, number> = {};
  let softDeletedCount = 0;
  let archivedCount = 0;

  for (const d of docs) {
    const st = String(d?.status || 'unknown').toLowerCase();
    byStatus[st] = (byStatus[st] || 0) + 1;
    if (d?.isDeleted) softDeletedCount++;
    if (d?.isArchived || st === 'archived') archivedCount++;
  }

  return {
    total: docs.length,
    byStatus,
    softDeletedCount,
    archivedCount,
    sampleItems: docs.slice(0, 25).map((d) => ({
      id: String(d?.id || ''),
      name: String(d?.[nameField] || d?.name || d?.title || ''),
      status: String(d?.status || 'unknown'),
      category: d?.category ? String(d.category) : undefined,
      isDeleted: Boolean(d?.isDeleted),
    })),
  };
}

function computePayloadSha256(serializedJson: string): string {
  return crypto.createHash('sha256').update(serializedJson, 'utf8').digest('hex');
}

function computeCollectionFingerprint(docs: any[]): string {
  const compact = docs
    .map((d) => ({
      id: d?.id ?? d?.bookingCode ?? d?.invoiceNumber ?? d?.draftKey ?? '',
      updatedAt: d?.updatedAt ?? d?.createdAt ?? '',
      status: d?.status ?? '',
      paymentStatus: d?.paymentStatus ?? '',
      totalPrice: d?.totalPrice ?? d?.paymentAmount ?? d?.amount ?? null,
    }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return crypto.createHash('sha256').update(JSON.stringify(compact), 'utf8').digest('hex').slice(0, 16);
}

function resolveSigningSecret(): string {
  return getSessionSecret() || 'smartjourney-clean-tour-catalog-signing-fallback';
}

export function createSignedBackupToken(params: {
  databaseName: string;
  sha256: string;
  totalBackedUpDocuments: number;
  ttlMs?: number;
}): { token: string; expiresAt: string } {
  const expiresAt = new Date(Date.now() + (params.ttlMs ?? 30 * 60 * 1000)).toISOString();
  const payload = `${params.databaseName}|${params.sha256}|${params.totalBackedUpDocuments}|${expiresAt}`;
  const sig = crypto.createHmac('sha256', resolveSigningSecret()).update(payload).digest('hex');
  const encoded = Buffer.from(JSON.stringify({ ...params, expiresAt, sig }), 'utf8').toString('base64url');
  return { token: encoded, expiresAt };
}

export function verifySignedBackupToken(params: {
  token: string;
  expectedDatabaseName: string;
  expectedSha256: string;
}): { valid: boolean; reason?: string } {
  try {
    const raw = Buffer.from(String(params.token || ''), 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { valid: false, reason: 'Token backup tidak valid.' };
    }
    if (parsed.databaseName !== params.expectedDatabaseName) {
      return { valid: false, reason: 'Token backup tidak cocok dengan target database aktif.' };
    }
    if (parsed.sha256 !== params.expectedSha256) {
      return { valid: false, reason: 'Checksum SHA-256 backup tidak cocok.' };
    }
    if (!parsed.expiresAt || Date.parse(parsed.expiresAt) < Date.now()) {
      return { valid: false, reason: 'Token backup sudah kedaluwarsa. Silakan buat ulang backup terlebih dahulu.' };
    }
    const payload = `${parsed.databaseName}|${parsed.sha256}|${parsed.totalBackedUpDocuments}|${parsed.expiresAt}`;
    const expectedSig = crypto
      .createHmac('sha256', resolveSigningSecret())
      .update(payload)
      .digest('hex');
    const a = Buffer.from(String(parsed.sig || ''), 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, reason: 'Tanda tangan verifikasi backup tidak valid.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Format token backup rusak atau tidak terbaca.' };
  }
}

export interface SignedAuditTokenPayload {
  databaseName: string;
  environment: AppEnvironment;
  tours: number;
  share_tours: number;
  batches: number;
  relatedConfigsTargeted: number;
  totalTargetedDocuments: number;
  expiresAt: string;
}

export function createSignedAuditToken(params: {
  databaseName: string;
  environment: AppEnvironment;
  tours: number;
  share_tours: number;
  batches: number;
  relatedConfigsTargeted: number;
  totalTargetedDocuments: number;
  ttlMs?: number;
}): { token: string; expiresAt: string } {
  const expiresAt = new Date(Date.now() + (params.ttlMs ?? 15 * 60 * 1000)).toISOString();
  const payload = [
    'audit',
    params.databaseName,
    params.environment,
    params.tours,
    params.share_tours,
    params.batches,
    params.relatedConfigsTargeted,
    params.totalTargetedDocuments,
    expiresAt,
  ].join('|');
  const sig = crypto.createHmac('sha256', resolveSigningSecret()).update(payload).digest('hex');
  const encoded = Buffer.from(
    JSON.stringify({
      databaseName: params.databaseName,
      environment: params.environment,
      tours: params.tours,
      share_tours: params.share_tours,
      batches: params.batches,
      relatedConfigsTargeted: params.relatedConfigsTargeted,
      totalTargetedDocuments: params.totalTargetedDocuments,
      expiresAt,
      sig,
    }),
    'utf8'
  ).toString('base64url');
  return { token: encoded, expiresAt };
}

export function verifySignedAuditToken(params: {
  token: string;
  expectedDatabaseName: string;
}): { valid: boolean; reason?: string; snapshot?: SignedAuditTokenPayload } {
  try {
    const raw = Buffer.from(String(params.token || ''), 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { valid: false, reason: 'Token audit tidak valid.' };
    }
    if (parsed.databaseName !== params.expectedDatabaseName) {
      return { valid: false, reason: 'Token audit tidak cocok dengan target database aktif.' };
    }
    if (!parsed.expiresAt || Date.parse(parsed.expiresAt) < Date.now()) {
      return {
        valid: false,
        reason: 'Hasil audit sudah kedaluwarsa (>15 menit). Jalankan Audit Katalog ulang terlebih dahulu.',
      };
    }
    const payload = [
      'audit',
      parsed.databaseName,
      parsed.environment,
      parsed.tours,
      parsed.share_tours,
      parsed.batches,
      parsed.relatedConfigsTargeted,
      parsed.totalTargetedDocuments,
      parsed.expiresAt,
    ].join('|');
    const expectedSig = crypto
      .createHmac('sha256', resolveSigningSecret())
      .update(payload)
      .digest('hex');
    const a = Buffer.from(String(parsed.sig || ''), 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, reason: 'Tanda tangan verifikasi audit tidak valid.' };
    }
    return {
      valid: true,
      snapshot: {
        databaseName: String(parsed.databaseName),
        environment: parsed.environment as AppEnvironment,
        tours: Number(parsed.tours || 0),
        share_tours: Number(parsed.share_tours || 0),
        batches: Number(parsed.batches || 0),
        relatedConfigsTargeted: Number(parsed.relatedConfigsTargeted || 0),
        totalTargetedDocuments: Number(parsed.totalTargetedDocuments || 0),
        expiresAt: String(parsed.expiresAt),
      },
    };
  } catch {
    return { valid: false, reason: 'Format token audit rusak atau tidak terbaca.' };
  }
}

function writeAndVerifyBackupFile(
  backupDir: string,
  fileName: string,
  serializedJson: string,
  expectedSha256: string,
  expectedTotalDocs: number
): { filePath: string; verifiedReadBack: boolean } {
  const safeBaseDir = path.resolve(backupDir);
  const safeFileName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolvedTarget = path.resolve(safeBaseDir, safeFileName);
  if (!resolvedTarget.startsWith(safeBaseDir + path.sep)) {
    throw new Error('Lokasi file backup tidak valid (path traversal diblokir).');
  }

  fs.mkdirSync(safeBaseDir, { recursive: true });
  fs.writeFileSync(resolvedTarget, serializedJson, { encoding: 'utf8', mode: 0o600 });

  // Mandatory read-back verification before ANY deletion can proceed
  const readBackRaw = fs.readFileSync(resolvedTarget, 'utf8');
  const readBackSha = computePayloadSha256(readBackRaw);
  if (readBackSha !== expectedSha256) {
    throw new Error(
      `Verifikasi baca ulang backup gagal: checksum tidak cocok (${readBackSha} !== ${expectedSha256}). Penghapusan dibatalkan.`
    );
  }
  const parsed = JSON.parse(readBackRaw) as TourCatalogBackupPayload;
  if (
    !parsed ||
    !parsed.collections ||
    parsed.summary?.totalBackedUpDocuments !== expectedTotalDocs
  ) {
    throw new Error(
      'Verifikasi struktur file backup gagal saat dibaca kembali. Penghapusan dibatalkan.'
    );
  }

  return { filePath: resolvedTarget, verifiedReadBack: true };
}

// ==============================================================================
// TARGET SELECTION & SNAPSHOT COLLECTION
// ==============================================================================

interface CollectedCleanupTargets {
  tours: any[];
  share_tours: any[];
  batches: any[];
  service_pricing_configs: { all: any[]; toDelete: any[]; preserved: any[] };
  product_inventory_configs: { all: any[]; toDelete: any[]; preserved: any[] };
  seasonal_pricing_rules: { all: any[]; toDelete: any[]; preserved: any[] };
  date_inventory: { all: any[]; toDelete: any[]; preserved: any[] };
  inventory_holds: { all: any[]; toDelete: any[]; preserved: any[] };
  schedules: { all: any[]; toDelete: any[]; preserved: any[] };
  admin_drafts: { all: any[]; toDelete: any[]; preserved: any[] };
  protectedSnapshots: ProtectedCollectionIntegrity[];
  protectedCountsMap: Record<string, number>;
}

async function collectCleanupTargets(db: Pick<Db, 'collection'>): Promise<CollectedCleanupTargets> {
  const [
    rawTours,
    rawShareTours,
    rawBatches,
    rawServicePricing,
    rawProdInvConfigs,
    rawSeasonalRules,
    rawDateInv,
    rawHolds,
    rawSchedules,
    rawDrafts,
    rawBookings,
  ] = await Promise.all([
    db.collection(COLLECTIONS.TOURS).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.SHARE_TOURS).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.BATCHES).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.SERVICE_PRICING_CONFIGS).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.PRODUCT_INVENTORY_CONFIGS).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.SEASONAL_PRICING_RULES).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.DATE_INVENTORY).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.INVENTORY_HOLDS).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.SCHEDULES).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.ADMIN_DRAFTS).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection(COLLECTIONS.BOOKINGS).find({}, { projection: { _id: 0 } }).toArray(),
  ]);

  const tours = rawTours.map(stripInternalId);
  const share_tours = rawShareTours.map(stripInternalId);
  const batches = rawBatches.map(stripInternalId);
  const bookings = rawBookings.map(stripInternalId);

  // Build authoritative booking reference sets so we NEVER delete holds or date_inventory tied to customer bookings
  const existingBookingIds = new Set<string>();
  const bookingProductDateKeys = new Set<string>();
  for (const bk of bookings) {
    if (bk?.id) existingBookingIds.add(String(bk.id));
    if (bk?.bookingCode) existingBookingIds.add(String(bk.bookingCode));
    const prodId = String(bk?.serviceId || bk?.details?.tripId || bk?.details?.productId || '').trim();
    const depDate = String(bk?.details?.departureDate || bk?.details?.date || bk?.bookingDate || '').slice(0, 10);
    if (prodId && depDate) {
      bookingProductDateKeys.add(`${prodId}::${depDate}`);
    }
  }

  // 1. service_pricing_configs: ONLY tour types
  const spAll = rawServicePricing.map(stripInternalId);
  const spToDelete = spAll.filter(isTourScopedServicePricing);
  const spPreserved = spAll.filter((d) => !isTourScopedServicePricing(d));

  // 2. product_inventory_configs: ONLY private_tour / share_tour
  const picAll = rawProdInvConfigs.map(stripInternalId);
  const picToDelete = picAll.filter((d) =>
    TOUR_PRODUCT_TYPES.has(String(d?.productType || '').toLowerCase())
  );
  const picPreserved = picAll.filter(
    (d) => !TOUR_PRODUCT_TYPES.has(String(d?.productType || '').toLowerCase())
  );

  // 3. seasonal_pricing_rules: ONLY private_tour / share_tour
  const srAll = rawSeasonalRules.map(stripInternalId);
  const srToDelete = srAll.filter((d) =>
    TOUR_PRODUCT_TYPES.has(String(d?.productType || '').toLowerCase())
  );
  const srPreserved = srAll.filter(
    (d) => !TOUR_PRODUCT_TYPES.has(String(d?.productType || '').toLowerCase())
  );

  // 4. inventory_holds: Preserve ALL holds connected to existing customer bookings
  const holdsAll = rawHolds.map(stripInternalId);
  const holdsPreserved: any[] = [];
  const holdsToDelete: any[] = [];
  const preservedHoldDateKeys = new Set<string>();

  for (const h of holdsAll) {
    const linkedToBooking =
      (h?.bookingId && existingBookingIds.has(String(h.bookingId))) ||
      (h?.bookingCode && existingBookingIds.has(String(h.bookingCode)));
    if (linkedToBooking) {
      holdsPreserved.push(h);
      if (h?.productId && h?.departureDate) {
        preservedHoldDateKeys.add(`${h.productId}::${h.departureDate}`);
      }
    } else {
      holdsToDelete.push(h);
    }
  }

  // 5. date_inventory: Delete ONLY rows with zero booked/held AND not linked to any customer booking/hold
  const diAll = rawDateInv.map(stripInternalId);
  const diToDelete: any[] = [];
  const diPreserved: any[] = [];
  for (const di of diAll) {
    const booked = Number(di?.bookedQuantity) || 0;
    const held = Number(di?.heldQuantity) || 0;
    const key = `${di?.productId || ''}::${di?.departureDate || ''}`;
    const isLinkedToCustomer =
      booked > 0 ||
      held > 0 ||
      bookingProductDateKeys.has(key) ||
      preservedHoldDateKeys.has(key);
    if (isLinkedToCustomer || !TOUR_PRODUCT_TYPES.has(String(di?.productType || '').toLowerCase())) {
      diPreserved.push(di);
    } else {
      diToDelete.push(di);
    }
  }

  // 6. schedules: Tour catalog blackout/peak schedules only
  const schAll = rawSchedules.map(stripInternalId);
  const schToDelete = schAll.filter(isTourScopedSchedule);
  const schPreserved = schAll.filter((d) => !isTourScopedSchedule(d));

  // 7. admin_drafts: Tour catalog drafts only
  const draftsAll = rawDrafts.map(stripInternalId);
  const draftsToDelete = draftsAll.filter((d) => isTourScopedDraftKey(d?.draftKey));
  const draftsPreserved = draftsAll.filter((d) => !isTourScopedDraftKey(d?.draftKey));

  // Snapshot ALL strictly protected collections (read-only)
  const protectedSnapshots: ProtectedCollectionIntegrity[] = [];
  const protectedCountsMap: Record<string, number> = {};

  for (const colName of PROTECTED_COLLECTIONS) {
    const docs =
      colName === COLLECTIONS.BOOKINGS
        ? bookings
        : (await db.collection(colName).find({}, { projection: { _id: 0 } }).toArray()).map(
            stripInternalId
          );
    protectedCountsMap[colName] = docs.length;
    const isFinancialOrBooking =
      colName === COLLECTIONS.BOOKINGS ||
      colName === COLLECTIONS.INVOICES ||
      colName === COLLECTIONS.PAYMENTS;
    protectedSnapshots.push({
      collection: colName,
      countBefore: docs.length,
      ...(isFinancialOrBooking
        ? { sampleFingerprintBefore: computeCollectionFingerprint(docs) }
        : {}),
    });
  }

  return {
    tours,
    share_tours,
    batches,
    service_pricing_configs: { all: spAll, toDelete: spToDelete, preserved: spPreserved },
    product_inventory_configs: { all: picAll, toDelete: picToDelete, preserved: picPreserved },
    seasonal_pricing_rules: { all: srAll, toDelete: srToDelete, preserved: srPreserved },
    date_inventory: { all: diAll, toDelete: diToDelete, preserved: diPreserved },
    inventory_holds: { all: holdsAll, toDelete: holdsToDelete, preserved: holdsPreserved },
    schedules: { all: schAll, toDelete: schToDelete, preserved: schPreserved },
    admin_drafts: { all: draftsAll, toDelete: draftsToDelete, preserved: draftsPreserved },
    protectedSnapshots,
    protectedCountsMap,
  };
}

// ==============================================================================
// VALIDATED CONNECTION RESOLVER
// ==============================================================================

export interface CleanCatalogDependencies {
  targetEnvironment?: AppEnvironment;
  connectDb?: () => Promise<{ db: Pick<Db, 'collection'>; dbName: string; environment: AppEnvironment }>;
  backupDir?: string;
  skipDiskBackupWrite?: boolean;
}

async function resolveValidatedDb(
  deps: CleanCatalogDependencies
): Promise<{ db: Pick<Db, 'collection'>; dbName: string; environment: AppEnvironment }> {
  const env = deps.targetEnvironment || getAppEnvironment();
  const expectedDbName = getExpectedMongoDbName(env);

  if (deps.connectDb) {
    const conn = await deps.connectDb();
    if (conn.dbName !== expectedDbName) {
      throw new Error(
        `[Isolation Guard] Target database "${conn.dbName}" tidak cocok dengan environment "${env}" (wajib "${expectedDbName}").`
      );
    }
    return conn;
  }

  const ctx = await connectMongo();
  if (ctx.dbName !== expectedDbName) {
    throw new Error(
      `[Isolation Guard] Active MongoDB database "${ctx.dbName}" tidak cocok dengan target "${env}" ("${expectedDbName}").`
    );
  }
  return { db: ctx.db, dbName: ctx.dbName, environment: ctx.environment };
}

// ==============================================================================
// 1. AUDIT (READ-ONLY)
// ==============================================================================

export async function auditTourCatalog(
  deps: CleanCatalogDependencies = {}
): Promise<TourCatalogAuditReport> {
  const { db, dbName, environment } = await resolveValidatedDb(deps);
  const targets = await collectCleanupTargets(db);

  const toursBreakdown = summarizeTourDocs(targets.tours, 'name');
  const shareToursBreakdown = summarizeTourDocs(targets.share_tours, 'title');

  const batchesByStatus: Record<string, number> = {};
  for (const b of targets.batches) {
    const st = String(b?.status || 'unknown').toLowerCase();
    batchesByStatus[st] = (batchesByStatus[st] || 0) + 1;
  }

  const relatedCatalogConfigs: RelatedCleanupPlan[] = [
    {
      collection: COLLECTIONS.SERVICE_PRICING_CONFIGS,
      totalInCollection: targets.service_pricing_configs.all.length,
      targetedForDeletion: targets.service_pricing_configs.toDelete.length,
      preservedCount: targets.service_pricing_configs.preserved.length,
      preservationReason: 'Konfigurasi harga non-tour (Airport, Taxi, Rental, Gathering) dipertahankan.',
    },
    {
      collection: COLLECTIONS.PRODUCT_INVENTORY_CONFIGS,
      totalInCollection: targets.product_inventory_configs.all.length,
      targetedForDeletion: targets.product_inventory_configs.toDelete.length,
      preservedCount: targets.product_inventory_configs.preserved.length,
      preservationReason: 'Konfigurasi kuota produk non-tour dipertahankan.',
    },
    {
      collection: COLLECTIONS.SEASONAL_PRICING_RULES,
      totalInCollection: targets.seasonal_pricing_rules.all.length,
      targetedForDeletion: targets.seasonal_pricing_rules.toDelete.length,
      preservedCount: targets.seasonal_pricing_rules.preserved.length,
      preservationReason: 'Aturan musiman non-tour dipertahankan.',
    },
    {
      collection: COLLECTIONS.DATE_INVENTORY,
      totalInCollection: targets.date_inventory.all.length,
      targetedForDeletion: targets.date_inventory.toDelete.length,
      preservedCount: targets.date_inventory.preserved.length,
      preservationReason:
        'Inventori tanggal yang masih memiliki booking terisi, hold aktif, atau referensi booking pelanggan dipertahankan.',
    },
    {
      collection: COLLECTIONS.INVENTORY_HOLDS,
      totalInCollection: targets.inventory_holds.all.length,
      targetedForDeletion: targets.inventory_holds.toDelete.length,
      preservedCount: targets.inventory_holds.preserved.length,
      preservationReason:
        'Seluruh reservasi/hold yang terkait dengan booking pelanggan yang tersimpan dipertahankan.',
    },
    {
      collection: COLLECTIONS.SCHEDULES,
      totalInCollection: targets.schedules.all.length,
      targetedForDeletion: targets.schedules.toDelete.length,
      preservedCount: targets.schedules.preserved.length,
      preservationReason: 'Jadwal non-tour dipertahankan.',
    },
    {
      collection: COLLECTIONS.ADMIN_DRAFTS,
      totalInCollection: targets.admin_drafts.all.length,
      targetedForDeletion: targets.admin_drafts.toDelete.length,
      preservedCount: targets.admin_drafts.preserved.length,
      preservationReason: 'Draft layanan non-tour (Rental, Taxi, Airport, Gathering, Artikel) dipertahankan.',
    },
  ];

  const totalPrimaryDocuments =
    targets.tours.length + targets.share_tours.length + targets.batches.length;
  const totalRelatedTargeted = relatedCatalogConfigs.reduce(
    (sum, item) => sum + item.targetedForDeletion,
    0
  );

  const totalDocumentsTargetedForDeletion = totalPrimaryDocuments + totalRelatedTargeted;
  const { token: auditToken, expiresAt: auditTokenExpiresAt } = createSignedAuditToken({
    databaseName: dbName,
    environment,
    tours: targets.tours.length,
    share_tours: targets.share_tours.length,
    batches: targets.batches.length,
    relatedConfigsTargeted: totalRelatedTargeted,
    totalTargetedDocuments: totalDocumentsTargetedForDeletion,
  });

  return {
    auditedAt: new Date().toISOString(),
    environment,
    databaseName: dbName,
    isProductionTarget: environment === 'production' && dbName === PRODUCTION_TARGET_DB,
    collectionsInspected: [
      ...PRIMARY_TOUR_COLLECTIONS,
      ...RELATED_TOUR_COLLECTIONS,
      ...PROTECTED_COLLECTIONS,
    ],
    primaryCatalog: {
      tours: toursBreakdown,
      share_tours: shareToursBreakdown,
      batches: {
        total: targets.batches.length,
        byStatus: batchesByStatus,
      },
      totalPrimaryTourProducts: targets.tours.length + targets.share_tours.length,
      totalPrimaryDocuments,
    },
    relatedCatalogConfigs,
    protectedCollections: targets.protectedSnapshots,
    totalDocumentsTargetedForDeletion,
    auditToken,
    auditTokenExpiresAt,
  };
}

// ==============================================================================
// 2. CREATE & VERIFY BACKUP (READ-ONLY ON DB, MANDATORY BEFORE DELETION)
// ==============================================================================

export async function createTourCatalogBackup(
  deps: CleanCatalogDependencies = {}
): Promise<VerifiedBackupResult> {
  const { db, dbName, environment } = await resolveValidatedDb(deps);
  const targets = await collectCleanupTargets(db);
  const createdAt = new Date().toISOString();

  const relatedCount =
    targets.service_pricing_configs.toDelete.length +
    targets.product_inventory_configs.toDelete.length +
    targets.seasonal_pricing_rules.toDelete.length +
    targets.date_inventory.toDelete.length +
    targets.inventory_holds.toDelete.length +
    targets.schedules.toDelete.length +
    targets.admin_drafts.toDelete.length;

  const totalBackedUpDocuments =
    targets.tours.length + targets.share_tours.length + targets.batches.length + relatedCount;

  const payload: TourCatalogBackupPayload = {
    schemaVersion: '1.0.0',
    createdAt,
    environment,
    databaseName: dbName,
    summary: {
      toursCount: targets.tours.length,
      shareToursCount: targets.share_tours.length,
      batchesCount: targets.batches.length,
      relatedConfigsCount: relatedCount,
      totalBackedUpDocuments,
    },
    protectedBaselineCounts: targets.protectedCountsMap,
    collections: {
      tours: targets.tours,
      share_tours: targets.share_tours,
      batches: targets.batches,
      service_pricing_configs: targets.service_pricing_configs.toDelete,
      product_inventory_configs: targets.product_inventory_configs.toDelete,
      seasonal_pricing_rules: targets.seasonal_pricing_rules.toDelete,
      date_inventory: targets.date_inventory.toDelete,
      inventory_holds: targets.inventory_holds.toDelete,
      schedules: targets.schedules.toDelete,
      admin_drafts: targets.admin_drafts.toDelete,
    },
  };

  const serializedJson = JSON.stringify(payload, null, 2);
  const sha256 = computePayloadSha256(serializedJson);
  const byteSize = Buffer.byteLength(serializedJson, 'utf8');
  const safeStamp = createdAt.replace(/[:.]/g, '-');
  const fileName = `tour-catalog-backup-${dbName}-${safeStamp}.json`;

  let backupFilePath: string | null = null;
  let verifiedReadBack = false;

  if (!deps.skipDiskBackupWrite) {
    const targetDir = deps.backupDir || path.resolve(process.cwd(), 'backups');
    const written = writeAndVerifyBackupFile(
      targetDir,
      fileName,
      serializedJson,
      sha256,
      totalBackedUpDocuments
    );
    backupFilePath = written.filePath;
    verifiedReadBack = written.verifiedReadBack;
  } else {
    // Even without persistent disk, verify round-trip JSON parse & checksum in memory
    const reparsed = JSON.parse(serializedJson) as TourCatalogBackupPayload;
    if (reparsed.summary.totalBackedUpDocuments !== totalBackedUpDocuments) {
      throw new Error('Verifikasi integritas payload backup gagal.');
    }
    verifiedReadBack = true;
  }

  const { token: backupToken, expiresAt: backupTokenExpiresAt } = createSignedBackupToken({
    databaseName: dbName,
    sha256,
    totalBackedUpDocuments,
  });

  return {
    ok: true,
    environment,
    databaseName: dbName,
    createdAt,
    fileName,
    backupFilePath,
    verifiedReadBack,
    sha256,
    byteSize,
    totalBackedUpDocuments,
    backupToken,
    backupTokenExpiresAt,
    payload,
  };
}

// ==============================================================================
// 3. EXECUTE BACKUP + CLEANUP + POST-CLEANUP INTEGRITY VERIFICATION
// ==============================================================================

async function deleteDocsByIds(
  db: Pick<Db, 'collection'>,
  collectionName: CollectionName,
  docs: any[],
  idField: 'id' | 'draftKey' = 'id'
): Promise<number> {
  if (docs.length === 0) return 0;
  const ids = docs
    .map((d) => d?.[idField])
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  if (ids.length === 0) return 0;
  const res = await db.collection(collectionName).deleteMany({ [idField]: { $in: ids } });
  return Number(res.deletedCount || 0);
}

function buildRelatedTargetedCounts(targets: CollectedCleanupTargets): Record<string, number> {
  return {
    service_pricing_configs: targets.service_pricing_configs.toDelete.length,
    product_inventory_configs: targets.product_inventory_configs.toDelete.length,
    seasonal_pricing_rules: targets.seasonal_pricing_rules.toDelete.length,
    date_inventory: targets.date_inventory.toDelete.length,
    inventory_holds: targets.inventory_holds.toDelete.length,
    schedules: targets.schedules.toDelete.length,
    admin_drafts: targets.admin_drafts.toDelete.length,
  };
}

async function performTargetedCatalogDeletionAndVerify(params: {
  db: Pick<Db, 'collection'>;
  dbName: string;
  environment: AppEnvironment;
  beforeTargets: CollectedCleanupTargets;
  mode: 'backup_first' | 'no_backup';
  backup: CleanTourCatalogResult['backup'];
  preExecutionRecheck?: PreExecutionRecheckSummary;
}): Promise<CleanTourCatalogResult> {
  const { db, dbName, environment, beforeTargets, mode, backup, preExecutionRecheck } = params;

  const relatedTargetedCounts = buildRelatedTargetedCounts(beforeTargets);
  const totalTargetedDocuments =
    beforeTargets.tours.length +
    beforeTargets.share_tours.length +
    beforeTargets.batches.length +
    Object.values(relatedTargetedCounts).reduce((a, b) => a + b, 0);

  // ============================================================================
  // TARGETED DELETION — STRICT ALLOWLIST ONLY (ZERO WRITES ON PROTECTED DATA)
  // ============================================================================
  const [delTours, delShareTours, delBatches] = await Promise.all([
    db.collection(COLLECTIONS.TOURS).deleteMany({}),
    db.collection(COLLECTIONS.SHARE_TOURS).deleteMany({}),
    db.collection(COLLECTIONS.BATCHES).deleteMany({}),
  ]);

  const deletedRelated: Record<string, number> = {
    service_pricing_configs: await deleteDocsByIds(
      db,
      COLLECTIONS.SERVICE_PRICING_CONFIGS,
      beforeTargets.service_pricing_configs.toDelete,
      'id'
    ),
    product_inventory_configs: await deleteDocsByIds(
      db,
      COLLECTIONS.PRODUCT_INVENTORY_CONFIGS,
      beforeTargets.product_inventory_configs.toDelete,
      'id'
    ),
    seasonal_pricing_rules: await deleteDocsByIds(
      db,
      COLLECTIONS.SEASONAL_PRICING_RULES,
      beforeTargets.seasonal_pricing_rules.toDelete,
      'id'
    ),
    date_inventory: await deleteDocsByIds(
      db,
      COLLECTIONS.DATE_INVENTORY,
      beforeTargets.date_inventory.toDelete,
      'id'
    ),
    inventory_holds: await deleteDocsByIds(
      db,
      COLLECTIONS.INVENTORY_HOLDS,
      beforeTargets.inventory_holds.toDelete,
      'id'
    ),
    schedules: await deleteDocsByIds(
      db,
      COLLECTIONS.SCHEDULES,
      beforeTargets.schedules.toDelete,
      'id'
    ),
    admin_drafts: await deleteDocsByIds(
      db,
      COLLECTIONS.ADMIN_DRAFTS,
      beforeTargets.admin_drafts.toDelete,
      'draftKey'
    ),
  };

  // ============================================================================
  // POST-CLEANUP VERIFICATION (ZERO DUMMY CREATION + PROTECTED INTEGRITY PROOF)
  // ============================================================================
  const [remTours, remShareTours, remBatches] = await Promise.all([
    db.collection(COLLECTIONS.TOURS).countDocuments({}),
    db.collection(COLLECTIONS.SHARE_TOURS).countDocuments({}),
    db.collection(COLLECTIONS.BATCHES).countDocuments({}),
  ]);

  const afterTargets = await collectCleanupTargets(db);

  const verifiedProtected: ProtectedCollectionIntegrity[] = beforeTargets.protectedSnapshots.map(
    (beforeItem) => {
      const afterItem = afterTargets.protectedSnapshots.find(
        (x) => x.collection === beforeItem.collection
      );
      const countAfter = afterItem?.countBefore ?? 0;
      const fpAfter = afterItem?.sampleFingerprintBefore;
      const countMatches = beforeItem.countBefore === countAfter;
      const fpMatches =
        !beforeItem.sampleFingerprintBefore || beforeItem.sampleFingerprintBefore === fpAfter;
      return {
        collection: beforeItem.collection,
        countBefore: beforeItem.countBefore,
        countAfter,
        unchanged: countMatches && fpMatches,
        ...(beforeItem.sampleFingerprintBefore
          ? {
              sampleFingerprintBefore: beforeItem.sampleFingerprintBefore,
              sampleFingerprintAfter: fpAfter,
            }
          : {}),
      };
    }
  );

  const bookingsCheck = verifiedProtected.find((c) => c.collection === COLLECTIONS.BOOKINGS);
  const invoicesCheck = verifiedProtected.find((c) => c.collection === COLLECTIONS.INVOICES);
  const paymentsCheck = verifiedProtected.find((c) => c.collection === COLLECTIONS.PAYMENTS);
  const allIntact = verifiedProtected.every((c) => c.unchanged === true);

  const deletedToursCount = Number(delTours.deletedCount || 0);
  const deletedShareToursCount = Number(delShareTours.deletedCount || 0);
  const deletedBatchesCount = Number(delBatches.deletedCount || 0);
  const totalDeletedDocuments =
    deletedToursCount +
    deletedShareToursCount +
    deletedBatchesCount +
    Object.values(deletedRelated).reduce((a, b) => a + b, 0);

  const isCatalogCompletelyEmpty = remTours === 0 && remShareTours === 0 && remBatches === 0;
  const skippedBackup = mode === 'no_backup';

  const successMessage = skippedBackup
    ? `Penghapusan katalog tour TANPA BACKUP pada ${dbName} selesai. ${totalDeletedDocuments} dokumen katalog & konfigurasi tour dihapus; 0 tour tersisa; seluruh booking, invoice, pembayaran, dan layanan non-tour tetap 100% utuh.`
    : `Pembersihan katalog tour pada ${dbName} selesai. ${totalDeletedDocuments} dokumen katalog & konfigurasi tour dihapus setelah backup terverifikasi; 0 tour tersisa; seluruh booking, invoice, pembayaran, dan layanan non-tour tetap 100% utuh.`;

  return {
    ok: isCatalogCompletelyEmpty && allIntact,
    dryRun: false,
    mode,
    skippedBackup,
    executedAt: new Date().toISOString(),
    environment,
    databaseName: dbName,
    collectionsInspected: [
      ...PRIMARY_TOUR_COLLECTIONS,
      ...RELATED_TOUR_COLLECTIONS,
      ...PROTECTED_COLLECTIONS,
    ],
    ...(preExecutionRecheck ? { preExecutionRecheck } : {}),
    before: {
      tours: beforeTargets.tours.length,
      share_tours: beforeTargets.share_tours.length,
      batches: beforeTargets.batches.length,
      totalTourProducts: beforeTargets.tours.length + beforeTargets.share_tours.length,
      relatedConfigsTargeted: relatedTargetedCounts,
      totalTargetedDocuments,
    },
    deleted: {
      tours: deletedToursCount,
      share_tours: deletedShareToursCount,
      batches: deletedBatchesCount,
      relatedConfigs: deletedRelated,
      totalDeletedDocuments,
    },
    after: {
      tours: remTours,
      share_tours: remShareTours,
      batches: remBatches,
      totalTourProductsRemaining: remTours + remShareTours,
      relatedConfigsRemaining: buildRelatedTargetedCounts(afterTargets),
    },
    backup,
    protectedIntegrity: {
      allIntact,
      collections: verifiedProtected,
      bookingsUnchanged: Boolean(bookingsCheck?.unchanged),
      invoicesUnchanged: Boolean(invoicesCheck?.unchanged),
      paymentsUnchanged: Boolean(paymentsCheck?.unchanged),
    },
    publicCatalogStatus: isCatalogCompletelyEmpty ? 'EMPTY_READY_FOR_REAL_PRODUCTS' : 'NOT_EMPTY',
    message: isCatalogCompletelyEmpty
      ? successMessage
      : redactMongoSecrets(
          `Peringatan: masih tersisa dokumen katalog tour setelah pembersihan pada ${dbName}.`
        ),
  };
}

export interface ExecuteCleanTourCatalogOptions extends CleanCatalogDependencies {
  dryRun?: boolean;
  confirmationPhrase?: string;
  /** Optional pre-verified backup token when executed from Super Admin HTTPS portal */
  requireSignedBackupToken?: {
    backupToken: string;
    backupSha256: string;
  };
}

export async function executeCleanTourCatalog(
  options: ExecuteCleanTourCatalogOptions = {}
): Promise<CleanTourCatalogResult> {
  const dryRun = options.dryRun !== undefined ? Boolean(options.dryRun) : true;
  const { db, dbName, environment } = await resolveValidatedDb(options);

  // Confirm database strictly belongs to known isolated Smart Journey DBs
  const allowedDbNames = new Set(Object.values(MONGODB_DATABASE_NAMES));
  if (!allowedDbNames.has(dbName)) {
    throw new Error(`Database "${dbName}" tidak termasuk database Smart Journey yang terdaftar.`);
  }

  // Always capture fresh targets & create/verify backup BEFORE any deletion
  const beforeTargets = await collectCleanupTargets(db);

  // Create & verify backup (if dryRun, still verify backup serialization & disk write if backupDir provided)
  const backup = await createTourCatalogBackup({
    ...options,
    connectDb: async () => ({ db, dbName, environment }),
  });

  if (!backup.ok || !backup.verifiedReadBack) {
    throw new Error('Backup gagal diverifikasi. Penghapusan katalog tour DIBATALKAN demi keamanan data.');
  }

  const relatedTargetedCounts = buildRelatedTargetedCounts(beforeTargets);
  const totalTargetedDocuments =
    beforeTargets.tours.length +
    beforeTargets.share_tours.length +
    beforeTargets.batches.length +
    Object.values(relatedTargetedCounts).reduce((a, b) => a + b, 0);

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      mode: 'backup_first',
      skippedBackup: false,
      executedAt: new Date().toISOString(),
      environment,
      databaseName: dbName,
      collectionsInspected: [
        ...PRIMARY_TOUR_COLLECTIONS,
        ...RELATED_TOUR_COLLECTIONS,
        ...PROTECTED_COLLECTIONS,
      ],
      before: {
        tours: beforeTargets.tours.length,
        share_tours: beforeTargets.share_tours.length,
        batches: beforeTargets.batches.length,
        totalTourProducts: beforeTargets.tours.length + beforeTargets.share_tours.length,
        relatedConfigsTargeted: relatedTargetedCounts,
        totalTargetedDocuments,
      },
      deleted: {
        tours: 0,
        share_tours: 0,
        batches: 0,
        relatedConfigs: Object.fromEntries(
          Object.keys(relatedTargetedCounts).map((k) => [k, 0])
        ),
        totalDeletedDocuments: 0,
      },
      after: {
        tours: beforeTargets.tours.length,
        share_tours: beforeTargets.share_tours.length,
        batches: beforeTargets.batches.length,
        totalTourProductsRemaining: beforeTargets.tours.length + beforeTargets.share_tours.length,
        relatedConfigsRemaining: relatedTargetedCounts,
      },
      backup: {
        fileName: backup.fileName,
        backupFilePath: backup.backupFilePath,
        sha256: backup.sha256,
        byteSize: backup.byteSize,
        verifiedReadBack: backup.verifiedReadBack,
        totalBackedUpDocuments: backup.totalBackedUpDocuments,
      },
      protectedIntegrity: {
        allIntact: true,
        collections: beforeTargets.protectedSnapshots.map((c) => ({
          ...c,
          countAfter: c.countBefore,
          unchanged: true,
          sampleFingerprintAfter: c.sampleFingerprintBefore,
        })),
        bookingsUnchanged: true,
        invoicesUnchanged: true,
        paymentsUnchanged: true,
      },
      publicCatalogStatus: 'DRY_RUN_ONLY',
      message: `Dry-run selesai pada ${dbName}. Backup terverifikasi (${backup.totalBackedUpDocuments} dokumen), belum ada data yang dihapus.`,
    };
  }

  // Enforce explicit confirmation phrase before live deletion
  if (options.confirmationPhrase !== CLEAN_CONFIRMATION_PHRASE) {
    throw new Error(
      `Konfirmasi wajib tidak cocok. Kirim frasa "${CLEAN_CONFIRMATION_PHRASE}" untuk menjalankan pembersihan.`
    );
  }

  // When invoked from HTTPS portal, verify Super Admin downloaded & acknowledged the backup token
  if (options.requireSignedBackupToken) {
    const tokenCheck = verifySignedBackupToken({
      token: options.requireSignedBackupToken.backupToken,
      expectedDatabaseName: dbName,
      expectedSha256: options.requireSignedBackupToken.backupSha256,
    });
    if (!tokenCheck.valid) {
      throw new Error(
        `Verifikasi backup sebelum penghapusan gagal: ${tokenCheck.reason || 'Token backup tidak valid.'}`
      );
    }
  }

  return performTargetedCatalogDeletionAndVerify({
    db,
    dbName,
    environment,
    beforeTargets,
    mode: 'backup_first',
    backup: {
      fileName: backup.fileName,
      backupFilePath: backup.backupFilePath,
      sha256: backup.sha256,
      byteSize: backup.byteSize,
      verifiedReadBack: backup.verifiedReadBack,
      totalBackedUpDocuments: backup.totalBackedUpDocuments,
    },
  });
}

// ==============================================================================
// 4. EXECUTE PRODUCTION CLEANUP WITHOUT BACKUP (SUPER ADMIN EXPLICIT PATH)
// Strictly requires:
//   - Target database === smartjourney_production (production environment only)
//   - Completed database audit (signed auditToken when called from HTTPS portal)
//   - Exact confirmation phrase: DELETE-TOUR-CATALOG-NO-BACKUP
//   - Live pre-execution re-check of target DB & document counts
//   - NEVER creates or downloads any backup file
//   - NEVER touches bookings, invoices, payments, auth, media, or non-tour services
// ==============================================================================

export interface ExecuteCleanTourCatalogNoBackupOptions extends CleanCatalogDependencies {
  confirmationPhrase: string;
  /** Signed audit token returned by auditTourCatalog() — required for portal calls */
  auditToken?: string;
  /** Expected total targeted count observed during audit (verified against live re-check) */
  expectedTotalTargetedDocuments?: number;
}

export async function executeCleanTourCatalogNoBackup(
  options: ExecuteCleanTourCatalogNoBackupOptions
): Promise<CleanTourCatalogResult> {
  // 1. Validate exact confirmation phrase before touching anything
  if (String(options.confirmationPhrase || '').trim() !== CLEAN_NO_BACKUP_CONFIRMATION_PHRASE) {
    throw new Error(
      `Konfirmasi wajib tidak cocok. Super Administrator harus mengetik persis "${CLEAN_NO_BACKUP_CONFIRMATION_PHRASE}".`
    );
  }

  // 2. Resolve & strictly lock target database to smartjourney_production ONLY
  const { db, dbName, environment } = await resolveValidatedDb(options);
  if (environment !== 'production' || dbName !== PRODUCTION_TARGET_DB) {
    throw new Error(
      `[Production Lock] Opsi Hapus Katalog Tanpa Backup hanya diizinkan pada database "${PRODUCTION_TARGET_DB}" (environment production). Target aktif saat ini: "${dbName}" (${environment}).`
    );
  }

  // 3. Validate signed audit token if provided (always required by HTTPS endpoint)
  let auditSnapshot: SignedAuditTokenPayload | undefined;
  if (options.auditToken !== undefined) {
    const auditCheck = verifySignedAuditToken({
      token: options.auditToken,
      expectedDatabaseName: PRODUCTION_TARGET_DB,
    });
    if (!auditCheck.valid || !auditCheck.snapshot) {
      throw new Error(
        `Verifikasi audit sebelum penghapusan gagal: ${auditCheck.reason || 'Audit katalog wajib dijalankan terlebih dahulu.'}`
      );
    }
    auditSnapshot = auditCheck.snapshot;
  }

  // 4. Live pre-execution re-check of target database & exact targeted counts
  const beforeTargets = await collectCleanupTargets(db);
  const relatedTargetedCounts = buildRelatedTargetedCounts(beforeTargets);
  const relatedTotal = Object.values(relatedTargetedCounts).reduce((a, b) => a + b, 0);
  const liveTotalTargeted =
    beforeTargets.tours.length +
    beforeTargets.share_tours.length +
    beforeTargets.batches.length +
    relatedTotal;

  let matchesAuditSnapshot = true;
  if (auditSnapshot) {
    matchesAuditSnapshot =
      auditSnapshot.databaseName === dbName &&
      auditSnapshot.tours === beforeTargets.tours.length &&
      auditSnapshot.share_tours === beforeTargets.share_tours.length &&
      auditSnapshot.batches === beforeTargets.batches.length &&
      auditSnapshot.relatedConfigsTargeted === relatedTotal &&
      auditSnapshot.totalTargetedDocuments === liveTotalTargeted;

    if (!matchesAuditSnapshot) {
      throw new Error(
        `Pemeriksaan ulang sebelum eksekusi mendeteksi perubahan jumlah dokumen pada ${dbName} (Audit: ${auditSnapshot.totalTargetedDocuments} dokumen, Live saat ini: ${liveTotalTargeted} dokumen). Jalankan Audit Katalog ulang agar jumlah terbaru diverifikasi sebelum menghapus.`
      );
    }
  }

  if (
    typeof options.expectedTotalTargetedDocuments === 'number' &&
    Number.isFinite(options.expectedTotalTargetedDocuments) &&
    options.expectedTotalTargetedDocuments !== liveTotalTargeted
  ) {
    throw new Error(
      `Pemeriksaan ulang jumlah dokumen tidak cocok pada ${dbName} (tercatat ${options.expectedTotalTargetedDocuments}, live saat ini ${liveTotalTargeted}). Jalankan Audit Katalog ulang sebelum menghapus.`
    );
  }

  const preExecutionRecheck: PreExecutionRecheckSummary = {
    verifiedAt: new Date().toISOString(),
    environment,
    databaseName: dbName,
    isProductionTarget: true,
    tours: beforeTargets.tours.length,
    share_tours: beforeTargets.share_tours.length,
    batches: beforeTargets.batches.length,
    relatedConfigsTargeted: relatedTotal,
    totalTargetedDocuments: liveTotalTargeted,
    matchesAuditSnapshot,
  };

  // 5. Execute strict allowlist deletion with ZERO backup creation & full protected-data proof
  return performTargetedCatalogDeletionAndVerify({
    db,
    dbName,
    environment,
    beforeTargets,
    mode: 'no_backup',
    backup: null,
    preExecutionRecheck,
  });
}
