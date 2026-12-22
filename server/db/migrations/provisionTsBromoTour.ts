// ==============================================================================
// SMART JOURNEY — IDEMPOTENT PRODUCT PROVISIONER
// Inserts EXACTLY ONE real Draft product: "TS – 1D Bromo Sunrise Amazing Tour"
// into the active MongoDB database (with strict Production database verification
// when requireProduction is true).
//
// Guarantees:
// 1. Checks duplicates by BOTH `id` AND normalized `name` before inserting.
// 2. Never overwrites or modifies an existing product with the same ID or name.
// 3. Always saves with `status: 'draft'` (unpublished, sales inactive).
// 4. Re-reads from MongoDB after insert to verify actual database persistence.
// 5. Never logs MongoDB connection strings or credentials.
// ==============================================================================

import type { Db } from 'mongodb';
import { getAppEnvironment, getMongoEnv, redactMongoSecrets, resolveMongoUri } from '../../env';
import { connectMongo } from '../mongodb';
import { normalizeTourNameForDuplicateCheck, type TourEntity } from '../repositories/tours.repository';
import {
  TS_BROMO_COLLECTION,
  TS_BROMO_TARGET_DB,
  TS_BROMO_TOUR_ID,
  TS_BROMO_TOUR_NAME,
  buildTsBromoTourSeed,
} from './tsBromoSunriseTourSeed';

export type ProvisionTsBromoStatus = 'INSERTED' | 'SKIPPED_ALREADY_EXISTS' | 'FAILED';

export interface ProvisionTsBromoOutcome {
  httpStatus: number;
  body: {
    result: ProvisionTsBromoStatus;
    environment: string;
    databaseName: string;
    collection: string;
    tourId: string;
    tourName: string;
    status: string | null;
    verifiedPersisted: boolean;
    tour?: TourEntity | null;
    message: string;
  };
}

export interface ProvisionTsBromoDeps {
  requireProduction?: boolean;
  vercelEnv?: string;
  env?: NodeJS.ProcessEnv;
  resolveUri?: () => { uri: string; source: 'STORAGE_MONGODB_URI' | 'MONGODB_URI' } | null;
  connectDb?: () => Promise<{ db: Pick<Db, 'collection'>; dbName: string }>;
}

export async function executeProvisionTsBromoTour(
  deps: ProvisionTsBromoDeps = {}
): Promise<ProvisionTsBromoOutcome> {
  const env = deps.env ?? process.env;
  const appEnv = deps.vercelEnv
    ? deps.vercelEnv.trim().toLowerCase()
    : getAppEnvironment();

  const fail = (httpStatus: number, message: string, dbName = ''): ProvisionTsBromoOutcome => ({
    httpStatus,
    body: {
      result: 'FAILED',
      environment: appEnv,
      databaseName: dbName || (deps.requireProduction ? TS_BROMO_TARGET_DB : ''),
      collection: TS_BROMO_COLLECTION,
      tourId: TS_BROMO_TOUR_ID,
      tourName: TS_BROMO_TOUR_NAME,
      status: null,
      verifiedPersisted: false,
      message: redactMongoSecrets(message),
    },
  });

  if (deps.requireProduction) {
    const vercelEnv = (deps.vercelEnv ?? env.VERCEL_ENV ?? '').trim().toLowerCase();
    if (vercelEnv !== 'production') {
      return fail(
        403,
        `Target wajib Production (VERCEL_ENV="production" -> ${TS_BROMO_TARGET_DB}). Environment saat ini: "${vercelEnv || appEnv}".`
      );
    }
  }

  const resolvedUri = (deps.resolveUri ?? (() => resolveMongoUri()))();
  if (!resolvedUri || !/^mongodb(\+srv)?:\/\//i.test(resolvedUri.uri)) {
    return fail(
      503,
      'Koneksi MongoDB belum dikonfigurasi (STORAGE_MONGODB_URI / MONGODB_URI tidak tersedia pada environment ini).'
    );
  }

  let db: Pick<Db, 'collection'>;
  let dbName: string;
  try {
    if (deps.connectDb) {
      const conn = await deps.connectDb();
      db = conn.db;
      dbName = conn.dbName;
    } else {
      const expectedEnv = getMongoEnv();
      const mongoCtx = await connectMongo();
      db = mongoCtx.db;
      dbName = mongoCtx.dbName || mongoCtx.db.databaseName || expectedEnv.dbName;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal terhubung ke MongoDB Atlas.';
    return fail(500, `Gagal terhubung ke database MongoDB: ${msg}`);
  }

  if (deps.requireProduction && dbName !== TS_BROMO_TARGET_DB) {
    return fail(
      403,
      `Database aktif "${dbName}" bukan "${TS_BROMO_TARGET_DB}". Operasi dibatalkan demi isolasi Production.`,
      dbName
    );
  }

  try {
    const col = db.collection<TourEntity>(TS_BROMO_COLLECTION);

    // 1. Check duplicate by BOTH id AND normalized name (non-deleted records)
    const existingDocs = await col
      .find({ isDeleted: { $ne: true } }, { projection: { _id: 0 } })
      .toArray();
    const targetNameNorm = normalizeTourNameForDuplicateCheck(TS_BROMO_TOUR_NAME);

    const existingMatch = existingDocs.find(
      (doc) =>
        doc.id === TS_BROMO_TOUR_ID ||
        normalizeTourNameForDuplicateCheck(doc.name || '') === targetNameNorm
    );

    if (existingMatch) {
      return {
        httpStatus: 200,
        body: {
          result: 'SKIPPED_ALREADY_EXISTS',
          environment: appEnv,
          databaseName: dbName,
          collection: TS_BROMO_COLLECTION,
          tourId: existingMatch.id,
          tourName: existingMatch.name,
          status: existingMatch.status || 'draft',
          verifiedPersisted: true,
          tour: existingMatch,
          message: `Produk "${existingMatch.name}" (${existingMatch.id}) sudah tersedia di ${dbName}.${TS_BROMO_COLLECTION}. Tidak membuat duplikasi.`,
        },
      };
    }

    // 2. Insert canonical Draft document
    const seedDoc = buildTsBromoTourSeed();
    await col.insertOne(seedDoc as any);

    // 3. Read back from database to verify actual persistence
    const persisted = await col.findOne(
      { id: TS_BROMO_TOUR_ID },
      { projection: { _id: 0 } }
    );

    if (!persisted || persisted.name !== TS_BROMO_TOUR_NAME || persisted.status !== 'draft') {
      return fail(
        500,
        `Gagal memverifikasi penyimpanan dokumen "${TS_BROMO_TOUR_NAME}" setelah insert pada ${dbName}.${TS_BROMO_COLLECTION}.`,
        dbName
      );
    }

    return {
      httpStatus: 201,
      body: {
        result: 'INSERTED',
        environment: appEnv,
        databaseName: dbName,
        collection: TS_BROMO_COLLECTION,
        tourId: persisted.id,
        tourName: persisted.name,
        status: persisted.status,
        verifiedPersisted: true,
        tour: persisted,
        message: `Produk "${persisted.name}" berhasil disimpan sebagai Draft di ${dbName}.${TS_BROMO_COLLECTION} (penjualan belum aktif).`,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan produk tour.';
    return fail(500, msg, dbName);
  }
}
