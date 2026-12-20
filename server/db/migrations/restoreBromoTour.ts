// ==============================================================================
// SMART JOURNEY — GUARDED ONE-TIME RESTORE SERVICE (PRODUCTION ONLY)
// Safely upserts ONLY tour-ts-one-day-amazing-sunrise-promo-bromo into
// smartjourney_production.tours using $setOnInsert (non-destructive, idempotent).
// Rejects non-Production environments, mismatched databases, arbitrary IDs/collections,
// and never logs connection strings or secrets.
// ==============================================================================

import type { Db } from 'mongodb';
import { getMongoEnv, redactMongoSecrets, resolveMongoUri } from '../../env';
import { connectMongo } from '../mongodb';
import {
  RESTORE_BROMO_COLLECTION,
  RESTORE_BROMO_EXPECTED,
  RESTORE_BROMO_TARGET_DB,
  RESTORE_BROMO_TOUR_ID,
  cloneBromoTourSeed,
} from './bromoTourSeed';

export type RestoreBromoStatus = 'INSERTED' | 'SKIPPED_ALREADY_EXISTS' | 'FAILED';

export interface RestoreBromoVerification {
  idValid: boolean;
  statusValid: boolean;
  wniPriceValid: boolean;
  wnaPriceValid: boolean;
  noDuplicates: boolean;
  status: string | null;
  wniPrice: number | null;
  wnaPriceIDR: number | null;
  hasPricingConfig: boolean;
}

export interface RestoreBromoOutcome {
  httpStatus: number;
  body: {
    result: RestoreBromoStatus;
    targetDatabase: string;
    collection: string;
    tourId: string;
    tourName: string;
    verifiedCount: number;
    verification?: RestoreBromoVerification;
    message: string;
  };
}

export interface RestoreBromoDependencies {
  vercelEnv?: string;
  env?: NodeJS.ProcessEnv;
  requestBody?: Record<string, unknown> | null;
  requestQuery?: Record<string, unknown> | null;
  resolveUri?: () => { uri: string; source: 'STORAGE_MONGODB_URI' | 'MONGODB_URI' } | null;
  connectDb?: () => Promise<{ db: Pick<Db, 'collection'>; dbName: string }>;
}

const DISALLOWED_OVERRIDE_KEYS = ['collection', 'collections', 'id', 'ids', 'tourId', 'tourIds', 'dbName', 'database'];

function validateNoArbitraryOverrides(
  body?: Record<string, unknown> | null,
  query?: Record<string, unknown> | null
): string | null {
  const sources = [body, query];
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const key of DISALLOWED_OVERRIDE_KEYS) {
      if (src[key] === undefined || src[key] === null || src[key] === '') continue;
      if (key === 'collection' && src[key] === RESTORE_BROMO_COLLECTION) continue;
      if ((key === 'id' || key === 'tourId') && src[key] === RESTORE_BROMO_TOUR_ID) continue;
      if (
        (key === 'dbName' || key === 'database') &&
        src[key] === RESTORE_BROMO_TARGET_DB
      ) {
        continue;
      }
      return `Parameter "${key}" tidak diizinkan. Endpoint ini hanya memulihkan "${RESTORE_BROMO_TOUR_ID}" pada koleksi "${RESTORE_BROMO_COLLECTION}".`;
    }
  }
  return null;
}

export async function executeRestoreBromoTour(
  deps: RestoreBromoDependencies = {}
): Promise<RestoreBromoOutcome> {
  const fail = (httpStatus: number, message: string, verifiedCount = 0, verification?: RestoreBromoVerification): RestoreBromoOutcome => ({
    httpStatus,
    body: {
      result: 'FAILED',
      targetDatabase: RESTORE_BROMO_TARGET_DB,
      collection: RESTORE_BROMO_COLLECTION,
      tourId: RESTORE_BROMO_TOUR_ID,
      tourName: RESTORE_BROMO_EXPECTED.name,
      verifiedCount,
      ...(verification ? { verification } : {}),
      message: redactMongoSecrets(message),
    },
  });

  // 1. Strict Production-only guard: must be Vercel Production runtime
  const vercelEnv = (deps.vercelEnv ?? process.env.VERCEL_ENV ?? '').trim().toLowerCase();
  if (vercelEnv !== 'production') {
    return fail(
      403,
      `Akses ditolak: pemulihan data ini hanya diizinkan pada lingkungan Vercel Production (VERCEL_ENV="production"). Environment saat ini: "${vercelEnv || 'non-production'}".`
    );
  }

  // 2. Reject any arbitrary collection, database, or tour ID overrides
  const overrideError = validateNoArbitraryOverrides(deps.requestBody, deps.requestQuery);
  if (overrideError) {
    return fail(400, overrideError);
  }

  // 3. Resolve MongoDB URI using STORAGE_MONGODB_URI || MONGODB_URI without logging credentials
  const resolvedUri = (deps.resolveUri ?? resolveMongoUri)();
  if (!resolvedUri || !/^mongodb(\+srv)?:\/\//i.test(resolvedUri.uri)) {
    return fail(
      503,
      'Koneksi MongoDB Production belum dikonfigurasi (STORAGE_MONGODB_URI / MONGODB_URI tidak tersedia).'
    );
  }

  // 4. Verify database configuration targets smartjourney_production ONLY
  if (!deps.connectDb) {
    try {
      const cfg = getMongoEnv();
      if (cfg.dbName !== RESTORE_BROMO_TARGET_DB) {
        return fail(
          403,
          `Isolation Guard: target database "${cfg.dbName}" bukan "${RESTORE_BROMO_TARGET_DB}". Operasi dibatalkan.`
        );
      }
    } catch (err) {
      return fail(503, err instanceof Error ? err.message : 'Konfigurasi MongoDB Production tidak valid.');
    }
  }

  // 5. Connect to target MongoDB database and double-check active dbName
  let dbCtx: { db: Pick<Db, 'collection'>; dbName: string };
  try {
    dbCtx = deps.connectDb ? await deps.connectDb() : await connectMongo();
  } catch (err) {
    return fail(
      503,
      err instanceof Error ? `Gagal terhubung ke MongoDB Production: ${err.message}` : 'Gagal terhubung ke MongoDB Production.'
    );
  }

  if (dbCtx.dbName !== RESTORE_BROMO_TARGET_DB) {
    return fail(
      403,
      `Isolation Guard: database aktif "${dbCtx.dbName}" bukan "${RESTORE_BROMO_TARGET_DB}". Operasi dibatalkan tanpa menulis data.`
    );
  }

  try {
    const col = dbCtx.db.collection(RESTORE_BROMO_COLLECTION);
    const filter = { id: RESTORE_BROMO_TOUR_ID };

    // Pre-check duplicates before upserting
    const existingCount = await col.countDocuments(filter);
    if (existingCount > 1) {
      return fail(
        409,
        `Ditemukan ${existingCount} dokumen duplikat untuk "${RESTORE_BROMO_TOUR_ID}" di ${RESTORE_BROMO_TARGET_DB}.${RESTORE_BROMO_COLLECTION}. Operasi dihentikan untuk mencegah kerusakan data.`,
        existingCount
      );
    }

    // Non-destructive, idempotent upsert using $setOnInsert
    const seedDoc = cloneBromoTourSeed();
    const upsertRes = await col.updateOne(filter, { $setOnInsert: seedDoc }, { upsert: true });
    const status: RestoreBromoStatus =
      upsertRes.upsertedCount > 0 ? 'INSERTED' : 'SKIPPED_ALREADY_EXISTS';

    // Re-read & verify exact document state from Production database
    const matches = await col.find(filter, { projection: { _id: 0 } }).toArray();
    const verifiedDoc = matches[0] as Record<string, any> | undefined;

    const wniPrice =
      verifiedDoc && verifiedDoc.wniPrice !== undefined ? Number(verifiedDoc.wniPrice) : null;
    const startingPriceIDR =
      verifiedDoc && verifiedDoc.startingPriceIDR !== undefined
        ? Number(verifiedDoc.startingPriceIDR)
        : null;
    const wnaPriceIDR =
      verifiedDoc && verifiedDoc.wnaPriceIDR !== undefined ? Number(verifiedDoc.wnaPriceIDR) : null;

    const verification: RestoreBromoVerification = {
      idValid: verifiedDoc?.id === RESTORE_BROMO_EXPECTED.id,
      statusValid: verifiedDoc?.status === RESTORE_BROMO_EXPECTED.status,
      wniPriceValid:
        wniPrice === RESTORE_BROMO_EXPECTED.wniPrice &&
        startingPriceIDR === RESTORE_BROMO_EXPECTED.wniPrice,
      wnaPriceValid: wnaPriceIDR === RESTORE_BROMO_EXPECTED.wnaPriceIDR,
      noDuplicates: matches.length === 1,
      status: verifiedDoc?.status ?? null,
      wniPrice,
      wnaPriceIDR,
      hasPricingConfig: Boolean(verifiedDoc?.pricingConfig),
    };

    const allValid =
      verification.idValid &&
      verification.statusValid &&
      verification.wniPriceValid &&
      verification.wnaPriceValid &&
      verification.noDuplicates;

    if (!allValid) {
      return fail(
        status === 'INSERTED' ? 500 : 409,
        `Dokumen "${RESTORE_BROMO_TOUR_ID}" (${status}) gagal memenuhi validasi integritas (status/harga/duplikasi). Periksa hasil verifikasi.`,
        matches.length,
        verification
      );
    }

    return {
      httpStatus: status === 'INSERTED' ? 201 : 200,
      body: {
        result: status,
        targetDatabase: RESTORE_BROMO_TARGET_DB,
        collection: RESTORE_BROMO_COLLECTION,
        tourId: RESTORE_BROMO_TOUR_ID,
        tourName: RESTORE_BROMO_EXPECTED.name,
        verifiedCount: matches.length,
        verification,
        message:
          status === 'INSERTED'
            ? 'Private Tour berhasil dipulihkan ke smartjourney_production.tours dan seluruh validasi (ID, status published, harga WNI/WNA, bebas duplikasi) lulus.'
            : 'Private Tour sudah ada di smartjourney_production.tours (tidak ditimpa). Seluruh validasi (ID, status published, harga WNI/WNA, bebas duplikasi) lulus.',
      },
    };
  } catch (err) {
    return fail(
      500,
      err instanceof Error ? `Operasi pemulihan gagal: ${err.message}` : 'Operasi pemulihan gagal.'
    );
  }
}
