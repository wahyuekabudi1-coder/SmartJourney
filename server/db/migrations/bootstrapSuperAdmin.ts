// ==============================================================================
// SMART JOURNEY — ONE-TIME PRODUCTION SUPER ADMINISTRATOR BOOTSTRAP
// Strictly guarded:
//   - Vercel Production ONLY (VERCEL_ENV === 'production')
//   - Target database smartjourney_production ONLY
//   - Disabled unless ADMIN_BOOTSTRAP_TOKEN, ADMIN_BOOTSTRAP_EMAIL, and
//     ADMIN_BOOTSTRAP_PASSWORD are explicitly configured in server env
//   - Constant-time token verification (no backdoor, no default password)
//   - Atomic $setOnInsert — NEVER overwrites/resets/deletes an existing account
//   - Permanently locks itself once initialized (admin_bootstrap_completed=true)
//   - Never logs or returns passwords, password hashes, tokens, or URIs
// ==============================================================================

import crypto from 'crypto';
import type { Db } from 'mongodb';
import { getMongoEnv, redactMongoSecrets, resolveMongoUri } from '../../env';
import { COLLECTIONS } from '../collections';
import { connectMongo } from '../mongodb';
import { hashPassword, verifyPasswordHash } from '../repositories/credentials.repository';

export const BOOTSTRAP_TARGET_DB = 'smartjourney_production' as const;
export const BOOTSTRAP_SUPERADMIN_ROLE = 'Super Administrator' as const;

export type BootstrapResultCode = 'INITIALIZED' | 'ALREADY_INITIALIZED' | 'FAILED';

export interface BootstrapOutcome {
  httpStatus: number;
  body: {
    result: BootstrapResultCode;
    targetDatabase: string;
    role?: string;
    emailMasked?: string;
    message: string;
  };
}

export interface BootstrapDependencies {
  vercelEnv?: string;
  env?: NodeJS.ProcessEnv;
  providedToken?: string;
  resolveUri?: () => { uri: string; source: 'STORAGE_MONGODB_URI' | 'MONGODB_URI' } | null;
  connectDb?: () => Promise<{ db: Pick<Db, 'collection'>; dbName: string }>;
}

function safeEqual(input: string, expected: string): boolean {
  if (!input || !expected) return false;
  const bufA = Buffer.from(input, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export async function executeBootstrapSuperAdmin(
  deps: BootstrapDependencies = {}
): Promise<BootstrapOutcome> {
  const env = deps.env ?? process.env;
  const fail = (httpStatus: number, message: string): BootstrapOutcome => ({
    httpStatus,
    body: {
      result: 'FAILED',
      targetDatabase: BOOTSTRAP_TARGET_DB,
      message: redactMongoSecrets(message),
    },
  });

  // 1. Strict Vercel Production environment guard
  const vercelEnv = (deps.vercelEnv ?? env.VERCEL_ENV ?? '').trim().toLowerCase();
  if (vercelEnv !== 'production') {
    return fail(
      403,
      `Bootstrap dinonaktifkan: hanya diizinkan pada Vercel Production (VERCEL_ENV="production"). Environment saat ini: "${vercelEnv || 'non-production'}".`
    );
  }

  // 2. Validate required server-only bootstrap environment variables
  const configuredToken = (env.ADMIN_BOOTSTRAP_TOKEN || '').trim();
  const configuredEmail = (env.ADMIN_BOOTSTRAP_EMAIL || env.ADMIN_EMAIL || '').trim().toLowerCase();
  const configuredPassword = (env.ADMIN_BOOTSTRAP_PASSWORD || '').trim();

  if (!configuredToken || !configuredEmail || !configuredPassword) {
    return fail(
      403,
      'Bootstrap dinonaktifkan: ADMIN_BOOTSTRAP_TOKEN, ADMIN_BOOTSTRAP_EMAIL, dan ADMIN_BOOTSTRAP_PASSWORD wajib dikonfigurasi di environment server Production.'
    );
  }

  if (configuredToken.length < 16) {
    return fail(403, 'ADMIN_BOOTSTRAP_TOKEN minimal 16 karakter.');
  }
  if (!isValidEmailFormat(configuredEmail)) {
    return fail(400, 'Format ADMIN_BOOTSTRAP_EMAIL tidak valid.');
  }
  if (configuredPassword.length < 12) {
    return fail(400, 'ADMIN_BOOTSTRAP_PASSWORD minimal 12 karakter untuk Super Administrator Production.');
  }

  // 3. Constant-time bootstrap token verification (never log token value)
  const providedToken = String(deps.providedToken || '').trim();
  if (!providedToken || !safeEqual(providedToken, configuredToken)) {
    return fail(401, 'Token bootstrap tidak valid.');
  }

  // 4. Verify MongoDB URI resolution and target DB isolation
  const resolvedUri = (deps.resolveUri ?? resolveMongoUri)();
  if (!resolvedUri || !/^mongodb(\+srv)?:\/\//i.test(resolvedUri.uri)) {
    return fail(503, 'Koneksi MongoDB Production belum dikonfigurasi.');
  }

  if (!deps.connectDb) {
    try {
      const cfg = getMongoEnv();
      if (cfg.dbName !== BOOTSTRAP_TARGET_DB) {
        return fail(
          403,
          `Isolation Guard: database target "${cfg.dbName}" bukan "${BOOTSTRAP_TARGET_DB}".`
        );
      }
    } catch (err) {
      return fail(503, err instanceof Error ? err.message : 'Konfigurasi MongoDB Production tidak valid.');
    }
  }

  let dbCtx: { db: Pick<Db, 'collection'>; dbName: string };
  try {
    dbCtx = deps.connectDb ? await deps.connectDb() : await connectMongo();
  } catch (err) {
    return fail(
      503,
      err instanceof Error ? `Gagal terhubung ke MongoDB Production: ${err.message}` : 'Gagal terhubung ke MongoDB Production.'
    );
  }

  if (dbCtx.dbName !== BOOTSTRAP_TARGET_DB) {
    return fail(
      403,
      `Isolation Guard: database aktif "${dbCtx.dbName}" bukan "${BOOTSTRAP_TARGET_DB}".`
    );
  }

  try {
    const col = dbCtx.db.collection(COLLECTIONS.SYSTEM_META);

    // 5. Refuse to overwrite, reset, or re-run if account already exists OR bootstrap already completed
    const [existingHash, existingCompleted] = await Promise.all([
      col.findOne({ metaKey: 'admin_password_hash' }, { projection: { _id: 0, metaKey: 1, metaValue: 1 } }),
      col.findOne(
        { metaKey: 'admin_bootstrap_completed' },
        { projection: { _id: 0, metaKey: 1, metaValue: 1 } }
      ),
    ]);

    const hasExistingHash = Boolean(existingHash && typeof existingHash.metaValue === 'string' && existingHash.metaValue.trim().length > 0);
    const isCompleted = Boolean(existingCompleted && existingCompleted.metaValue === 'true');

    if (hasExistingHash || isCompleted) {
      return {
        httpStatus: 409,
        body: {
          result: 'ALREADY_INITIALIZED',
          targetDatabase: BOOTSTRAP_TARGET_DB,
          message:
            'Akun Super Administrator sudah tersedia di smartjourney_production. Mekanisme bootstrap dinonaktifkan otomatis dan akun yang ada tidak diubah.',
        },
      };
    }

    // 6. Hash password using existing scrypt algorithm and insert atomically with $setOnInsert
    const now = new Date().toISOString();
    const passwordHash = hashPassword(configuredPassword);

    const hashUpsert = await col.updateOne(
      { metaKey: 'admin_password_hash' },
      {
        $setOnInsert: {
          metaKey: 'admin_password_hash',
          metaValue: passwordHash,
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    if (hashUpsert.upsertedCount === 0) {
      // Lost a concurrent race — never overwrite winner
      return {
        httpStatus: 409,
        body: {
          result: 'ALREADY_INITIALIZED',
          targetDatabase: BOOTSTRAP_TARGET_DB,
          message:
            'Akun Super Administrator baru saja diinisialisasi oleh permintaan lain. Data tidak ditimpa.',
        },
      };
    }

    await col.updateOne(
      { metaKey: 'admin_account_email' },
      {
        $setOnInsert: {
          metaKey: 'admin_account_email',
          metaValue: configuredEmail,
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    await col.updateOne(
      { metaKey: 'admin_account_role' },
      {
        $setOnInsert: {
          metaKey: 'admin_account_role',
          metaValue: BOOTSTRAP_SUPERADMIN_ROLE,
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    await col.updateOne(
      { metaKey: 'admin_bootstrap_completed' },
      {
        $setOnInsert: {
          metaKey: 'admin_bootstrap_completed',
          metaValue: 'true',
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    // 7. Read back and verify integrity without exposing hash or password
    const savedDocs = await col
      .find({ metaKey: 'admin_password_hash' }, { projection: { _id: 0, metaValue: 1 } })
      .toArray();
    if (
      savedDocs.length !== 1 ||
      typeof savedDocs[0].metaValue !== 'string' ||
      !verifyPasswordHash(configuredPassword, savedDocs[0].metaValue)
    ) {
      return fail(500, 'Verifikasi hash akun Super Administrator gagal setelah bootstrap.');
    }

    return {
      httpStatus: 201,
      body: {
        result: 'INITIALIZED',
        targetDatabase: BOOTSTRAP_TARGET_DB,
        role: BOOTSTRAP_SUPERADMIN_ROLE,
        emailMasked: maskEmail(configuredEmail),
        message:
          'Akun Super Administrator berhasil dibuat di smartjourney_production menggunakan scrypt hash. Mekanisme bootstrap kini dinonaktifkan otomatis. Segera hapus ADMIN_BOOTSTRAP_TOKEN dan ADMIN_BOOTSTRAP_PASSWORD dari Environment Variables Vercel.',
      },
    };
  } catch (err) {
    return fail(
      500,
      err instanceof Error ? `Gagal menjalankan bootstrap Super Administrator: ${err.message}` : 'Gagal menjalankan bootstrap Super Administrator.'
    );
  }
}
