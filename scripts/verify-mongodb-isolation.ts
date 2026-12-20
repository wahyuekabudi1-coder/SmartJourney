// ==============================================================================
// SMART JOURNEY — MONGODB ATLAS ISOLATION & SECURITY VERIFICATION SUITE
// Tests STORAGE_MONGODB_URI primary resolution, MONGODB_URI fallback,
// strict database isolation, fail-closed errors, secret redaction,
// NoSQL operator guards, and 21-collection index coverage.
// ==============================================================================

import assert from 'node:assert/strict';
import {
  getAppEnvironment,
  getExpectedMongoDbName,
  getMongoEnv,
  resolveMongoUri,
  redactMongoSecrets,
  MONGODB_DATABASE_NAMES,
} from '../server/env';
import { assertSafeString, safeEscapeRegex } from '../server/db/database';
import { ALL_COLLECTION_NAMES } from '../server/db/collections';
import { REQUIRED_MONGO_INDEXES } from '../server/db/indexes';
import {
  RESTORE_BROMO_COLLECTION,
  RESTORE_BROMO_EXPECTED,
  RESTORE_BROMO_TARGET_DB,
  RESTORE_BROMO_TOUR_ID,
  cloneBromoTourSeed,
} from '../server/db/migrations/bromoTourSeed';
import { executeRestoreBromoTour } from '../server/db/migrations/restoreBromoTour';
import {
  BOOTSTRAP_SUPERADMIN_ROLE,
  BOOTSTRAP_TARGET_DB,
  executeBootstrapSuperAdmin,
} from '../server/db/migrations/bootstrapSuperAdmin';
import { verifyPasswordHash } from '../server/db/repositories/credentials.repository';

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const backup: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    backup[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    fn();
  } finally {
    for (const k of Object.keys(vars)) {
      if (backup[k] === undefined) delete process.env[k];
      else process.env[k] = backup[k];
    }
  }
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('[Verify] Smart Journey MongoDB Atlas Isolation & Security Checks');

test('Database name mapping enforces strict separation', () => {
  assert.equal(MONGODB_DATABASE_NAMES.production, 'smartjourney_production');
  assert.equal(MONGODB_DATABASE_NAMES.preview, 'smartjourney_preview');
  assert.equal(MONGODB_DATABASE_NAMES.development, 'smartjourney_preview');
  assert.notEqual(MONGODB_DATABASE_NAMES.production, MONGODB_DATABASE_NAMES.preview);
});

test('Environment detection prioritizes VERCEL_ENV over NODE_ENV', () => {
  withEnv({ VERCEL_ENV: 'preview', NODE_ENV: 'production' }, () => {
    assert.equal(getAppEnvironment(), 'preview');
    assert.equal(getExpectedMongoDbName(), 'smartjourney_preview');
  });
  withEnv({ VERCEL_ENV: 'production', NODE_ENV: 'development' }, () => {
    assert.equal(getAppEnvironment(), 'production');
    assert.equal(getExpectedMongoDbName(), 'smartjourney_production');
  });
  withEnv({ VERCEL_ENV: undefined, NODE_ENV: 'development' }, () => {
    assert.equal(getAppEnvironment(), 'development');
    assert.equal(getExpectedMongoDbName(), 'smartjourney_preview');
  });
});

test('STORAGE_MONGODB_URI works as primary connection source without MONGODB_URI', () => {
  withEnv(
    {
      VERCEL_ENV: 'production',
      STORAGE_MONGODB_URI: 'mongodb+srv://vercel_user:secret@cluster.example.mongodb.net/',
      MONGODB_URI: undefined,
      MONGODB_DB_NAME: undefined,
    },
    () => {
      const resolved = resolveMongoUri();
      assert.equal(resolved?.source, 'STORAGE_MONGODB_URI');
      const cfg = getMongoEnv();
      assert.equal(cfg.uriSource, 'STORAGE_MONGODB_URI');
      assert.equal(cfg.dbName, 'smartjourney_production');
      assert.equal(cfg.isProduction, true);
    }
  );
});

test('STORAGE_MONGODB_URI takes precedence when both URI variables are present', () => {
  withEnv(
    {
      VERCEL_ENV: 'preview',
      STORAGE_MONGODB_URI: 'mongodb+srv://primary:p1@primary.example.mongodb.net/',
      MONGODB_URI: 'mongodb+srv://fallback:p2@fallback.example.mongodb.net/',
      MONGODB_DB_NAME: undefined,
    },
    () => {
      const cfg = getMongoEnv();
      assert.equal(cfg.uriSource, 'STORAGE_MONGODB_URI');
      assert.ok(cfg.uri.includes('primary.example.mongodb.net'));
      assert.equal(cfg.dbName, 'smartjourney_preview');
      assert.equal(cfg.isProduction, false);
    }
  );
});

test('MONGODB_URI works as alternative when STORAGE_MONGODB_URI is absent', () => {
  withEnv(
    {
      VERCEL_ENV: 'development',
      STORAGE_MONGODB_URI: undefined,
      MONGODB_URI: 'mongodb+srv://alt:p2@alt.example.mongodb.net/',
      MONGODB_DB_NAME: undefined,
    },
    () => {
      const cfg = getMongoEnv();
      assert.equal(cfg.uriSource, 'MONGODB_URI');
      assert.ok(cfg.uri.includes('alt.example.mongodb.net'));
      assert.equal(cfg.dbName, 'smartjourney_preview');
      assert.equal(cfg.isProduction, false);
    }
  );
});

test('getMongoEnv rejects when neither STORAGE_MONGODB_URI nor MONGODB_URI is set', () => {
  withEnv(
    {
      VERCEL_ENV: 'production',
      STORAGE_MONGODB_URI: undefined,
      MONGODB_URI: undefined,
      MONGODB_DB_NAME: undefined,
    },
    () => {
      assert.throws(() => getMongoEnv(), /Neither STORAGE_MONGODB_URI nor MONGODB_URI is configured/i);
    }
  );
});

test('getMongoEnv rejects whitespace-only connection strings', () => {
  withEnv(
    {
      VERCEL_ENV: 'preview',
      STORAGE_MONGODB_URI: '   ',
      MONGODB_URI: '',
      MONGODB_DB_NAME: undefined,
    },
    () => {
      assert.throws(() => getMongoEnv(), /Neither STORAGE_MONGODB_URI nor MONGODB_URI is configured/i);
    }
  );
});

test('getMongoEnv rejects invalid URI protocol without leaking credentials', () => {
  withEnv(
    {
      VERCEL_ENV: 'preview',
      STORAGE_MONGODB_URI: 'mysql://supersecretuser:supersecretpass@host/db',
      MONGODB_URI: undefined,
    },
    () => {
      let caught = '';
      try {
        getMongoEnv();
      } catch (err: any) {
        caught = err.message;
      }
      assert.match(caught, /STORAGE_MONGODB_URI must use the mongodb:\/\/ or mongodb\+srv:\/\//i);
      assert.ok(!caught.includes('supersecretuser'));
      assert.ok(!caught.includes('supersecretpass'));
    }
  );
  withEnv(
    {
      VERCEL_ENV: 'preview',
      STORAGE_MONGODB_URI: undefined,
      MONGODB_URI: 'postgres://altuser:altpass@host/db',
    },
    () => {
      let caught = '';
      try {
        getMongoEnv();
      } catch (err: any) {
        caught = err.message;
      }
      assert.match(caught, /MONGODB_URI must use the mongodb:\/\/ or mongodb\+srv:\/\//i);
      assert.ok(!caught.includes('altuser'));
      assert.ok(!caught.includes('altpass'));
    }
  );
});

test('getMongoEnv blocks cross-environment database access', () => {
  withEnv(
    {
      VERCEL_ENV: 'preview',
      STORAGE_MONGODB_URI: 'mongodb+srv://user:pass@example.mongodb.net/',
      MONGODB_URI: undefined,
      MONGODB_DB_NAME: 'smartjourney_production',
    },
    () => {
      assert.throws(() => getMongoEnv(), /Cross-environment access is forbidden/i);
    }
  );
  withEnv(
    {
      VERCEL_ENV: 'production',
      STORAGE_MONGODB_URI: 'mongodb+srv://user:pass@example.mongodb.net/',
      MONGODB_URI: undefined,
      MONGODB_DB_NAME: 'smartjourney_preview',
    },
    () => {
      assert.throws(() => getMongoEnv(), /Cross-environment access is forbidden/i);
    }
  );
});

test('redactMongoSecrets masks URIs and credential query parameters', () => {
  const sample =
    'Error connecting mongodb+srv://alice:s3cr3t@cluster0.xyz.mongodb.net/smartjourney_production?password=abc&token=xyz';
  const redacted = redactMongoSecrets(sample);
  assert.ok(!redacted.includes('alice'));
  assert.ok(!redacted.includes('s3cr3t'));
  assert.ok(!redacted.includes('cluster0.xyz.mongodb.net'));
  assert.ok(redacted.includes('mongodb://[REDACTED]'));
});

test('NoSQL operator injection guard blocks object inputs', () => {
  assert.equal(assertSafeString('  hello  ', 'test'), 'hello');
  assert.equal(assertSafeString(null, 'test'), '');
  assert.throws(() => assertSafeString({ $ne: null }, 'bookingCode'), /expected a string/i);
  assert.throws(() => assertSafeString({ $gt: '' }, 'id'), /expected a string/i);
  assert.equal(safeEscapeRegex('a.b*(c)+[d]?'), 'a\\.b\\*\\(c\\)\\+\\[d\\]\\?');
});

test('All 21 collections are registered with MongoDB indexes', () => {
  assert.equal(ALL_COLLECTION_NAMES.length, 21);
  const indexedCollections = new Set(REQUIRED_MONGO_INDEXES.map((i) => i.collection));
  for (const name of ALL_COLLECTION_NAMES) {
    assert.ok(indexedCollections.has(name), `Missing index spec for collection: ${name}`);
  }
});

async function runRestoreTests() {
  const asyncTest = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  };

  const makeMockDb = (dbName: string, initialDocs: any[] = []) => {
    const store = new Map<string, any[]>();
    store.set(RESTORE_BROMO_COLLECTION, initialDocs.map((d) => ({ ...d })));
    const accessedCollections: string[] = [];

    return {
      dbName,
      accessedCollections,
      getDocs: (name: string) => store.get(name) || [],
      db: {
        collection: (name: string) => {
          accessedCollections.push(name);
          if (!store.has(name)) store.set(name, []);
          const docs = store.get(name)!;
          return {
            countDocuments: async (filter: Record<string, any>) =>
              docs.filter((d) => Object.entries(filter).every(([k, v]) => d[k] === v)).length,
            updateOne: async (
              filter: Record<string, any>,
              update: { $setOnInsert?: Record<string, any> },
              options?: { upsert?: boolean }
            ) => {
              const existing = docs.find((d) =>
                Object.entries(filter).every(([k, v]) => d[k] === v)
              );
              if (existing) {
                return { matchedCount: 1, modifiedCount: 0, upsertedCount: 0 };
              }
              if (options?.upsert && update.$setOnInsert) {
                docs.push(JSON.parse(JSON.stringify(update.$setOnInsert)));
                return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
              }
              return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
            },
            find: (filter: Record<string, any>) => ({
              toArray: async () =>
                docs
                  .filter((d) => Object.entries(filter).every(([k, v]) => d[k] === v))
                  .map((d) => ({ ...d })),
            }),
          };
        },
      } as any,
    };
  };

  const fakeProdUri = () => ({
    uri: 'mongodb+srv://prod_user:prod_pass@cluster.example.mongodb.net/',
    source: 'STORAGE_MONGODB_URI' as const,
  });

  await asyncTest('Bromo seed contains strictly one sanitized Private Tour record', async () => {
    const seed = cloneBromoTourSeed();
    const raw = JSON.stringify(seed);
    assert.equal(seed.id, RESTORE_BROMO_TOUR_ID);
    assert.equal(seed.status, 'published');
    assert.equal(seed.wniPrice, 2580000);
    assert.equal(seed.startingPriceIDR, 2580000);
    assert.equal(seed.wnaPriceIDR, 2845000);
    assert.equal(seed.category, 'Private Tour');
    assert.ok(seed.pricingConfig);
    assert.ok(!/password|secret|token|mongodb|@gmail|@yahoo|booking_code|invoice/i.test(raw));
  });

  await asyncTest('Restore rejects non-Production environments (preview/development/unset)', async () => {
    for (const envName of ['preview', 'development', '']) {
      const mock = makeMockDb(RESTORE_BROMO_TARGET_DB);
      const outcome = await executeRestoreBromoTour({
        vercelEnv: envName,
        resolveUri: fakeProdUri,
        connectDb: async () => mock,
      });
      assert.equal(outcome.httpStatus, 403);
      assert.equal(outcome.body.result, 'FAILED');
      assert.equal(mock.accessedCollections.length, 0);
    }
  });

  await asyncTest('Restore rejects mismatched database name (smartjourney_preview)', async () => {
    const mock = makeMockDb('smartjourney_preview');
    const outcome = await executeRestoreBromoTour({
      vercelEnv: 'production',
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(outcome.httpStatus, 403);
    assert.equal(outcome.body.result, 'FAILED');
    assert.equal(mock.accessedCollections.length, 0);
  });

  await asyncTest('Restore rejects arbitrary collection, database, or tour ID overrides', async () => {
    const mock = makeMockDb(RESTORE_BROMO_TARGET_DB);
    const badPayloads = [
      { collection: 'bookings' },
      { collection: 'admin_sessions' },
      { id: 'tour-other-id' },
      { tourId: 'tour-other-id' },
      { ids: [RESTORE_BROMO_TOUR_ID, 'other'] },
      { database: 'smartjourney_preview' },
    ];
    for (const payload of badPayloads) {
      const outcome = await executeRestoreBromoTour({
        vercelEnv: 'production',
        requestBody: payload,
        resolveUri: fakeProdUri,
        connectDb: async () => mock,
      });
      assert.equal(outcome.httpStatus, 400);
      assert.equal(outcome.body.result, 'FAILED');
      assert.equal(mock.accessedCollections.length, 0);
    }
  });

  await asyncTest('Restore fails closed when neither STORAGE_MONGODB_URI nor MONGODB_URI is available', async () => {
    const outcome = await executeRestoreBromoTour({
      vercelEnv: 'production',
      resolveUri: () => null,
    });
    assert.equal(outcome.httpStatus, 503);
    assert.equal(outcome.body.result, 'FAILED');
    assert.equal(outcome.body.verifiedCount, 0);
  });

  await asyncTest('Restore is idempotent: inserts once, skips on retry without overwriting Production edits', async () => {
    const mock = makeMockDb(RESTORE_BROMO_TARGET_DB);

    const first = await executeRestoreBromoTour({
      vercelEnv: 'production',
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(first.httpStatus, 201);
    assert.equal(first.body.result, 'INSERTED');
    assert.equal(first.body.verifiedCount, 1);
    assert.equal(first.body.verification?.idValid, true);
    assert.equal(first.body.verification?.statusValid, true);
    assert.equal(first.body.verification?.wniPriceValid, true);
    assert.equal(first.body.verification?.wnaPriceValid, true);
    assert.equal(first.body.verification?.noDuplicates, true);
    assert.deepEqual(Array.from(new Set(mock.accessedCollections)), [RESTORE_BROMO_COLLECTION]);

    // Simulate an admin editing description in Production
    mock.getDocs(RESTORE_BROMO_COLLECTION)[0].description = 'Edited directly in Production';

    const second = await executeRestoreBromoTour({
      vercelEnv: 'production',
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(second.httpStatus, 200);
    assert.equal(second.body.result, 'SKIPPED_ALREADY_EXISTS');
    assert.equal(second.body.verifiedCount, 1);
    assert.equal(
      mock.getDocs(RESTORE_BROMO_COLLECTION)[0].description,
      'Edited directly in Production'
    );
    assert.equal(mock.getDocs(RESTORE_BROMO_COLLECTION).length, 1);
  });

  await asyncTest('Restore halts safely if duplicate documents already exist', async () => {
    const dupA = cloneBromoTourSeed();
    const dupB = cloneBromoTourSeed();
    const mock = makeMockDb(RESTORE_BROMO_TARGET_DB, [dupA, dupB]);

    const outcome = await executeRestoreBromoTour({
      vercelEnv: 'production',
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(outcome.httpStatus, 409);
    assert.equal(outcome.body.result, 'FAILED');
    assert.equal(outcome.body.verifiedCount, 2);
  });

  assert.equal(RESTORE_BROMO_EXPECTED.wniPrice, 2580000);
  assert.equal(RESTORE_BROMO_EXPECTED.wnaPriceIDR, 2845000);

  // One-time Production Super Administrator Bootstrap Tests
  const makeMetaDb = (dbName: string, initialMeta: any[] = []) => {
    const docs = initialMeta.map((d) => ({ ...d }));
    return {
      dbName,
      getDocs: () => docs,
      db: {
        collection: () => ({
          findOne: async (filter: Record<string, any>) => {
            const match = docs.find((d) =>
              Object.entries(filter).every(([k, v]) => d[k] === v)
            );
            return match ? { ...match } : null;
          },
          updateOne: async (
            filter: Record<string, any>,
            update: { $setOnInsert?: Record<string, any> },
            options?: { upsert?: boolean }
          ) => {
            const existing = docs.find((d) =>
              Object.entries(filter).every(([k, v]) => d[k] === v)
            );
            if (existing) return { matchedCount: 1, modifiedCount: 0, upsertedCount: 0 };
            if (options?.upsert && update.$setOnInsert) {
              docs.push({ ...update.$setOnInsert });
              return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
            }
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
          },
          find: (filter: Record<string, any>) => ({
            toArray: async () =>
              docs
                .filter((d) => Object.entries(filter).every(([k, v]) => d[k] === v))
                .map((d) => ({ ...d })),
          }),
        }),
      } as any,
    };
  };

  const validBootstrapEnv: NodeJS.ProcessEnv = {
    VERCEL_ENV: 'production',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-token-test-9876543210',
    ADMIN_BOOTSTRAP_EMAIL: 'owner@smartjourney.example',
    ADMIN_BOOTSTRAP_PASSWORD: 'StrongProdPassword#2026!',
  };

  await asyncTest('Bootstrap rejects non-Production environments (preview/development/unset)', async () => {
    for (const envName of ['preview', 'development', '']) {
      const mock = makeMetaDb(BOOTSTRAP_TARGET_DB);
      const outcome = await executeBootstrapSuperAdmin({
        vercelEnv: envName,
        env: validBootstrapEnv,
        providedToken: validBootstrapEnv.ADMIN_BOOTSTRAP_TOKEN,
        resolveUri: fakeProdUri,
        connectDb: async () => mock,
      });
      assert.equal(outcome.httpStatus, 403);
      assert.equal(outcome.body.result, 'FAILED');
      assert.equal(mock.getDocs().length, 0);
    }
  });

  await asyncTest('Bootstrap rejects missing or invalid token and weak credentials', async () => {
    const mock = makeMetaDb(BOOTSTRAP_TARGET_DB);
    const badToken = await executeBootstrapSuperAdmin({
      vercelEnv: 'production',
      env: validBootstrapEnv,
      providedToken: 'wrong-token-value',
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(badToken.httpStatus, 401);

    const disabled = await executeBootstrapSuperAdmin({
      vercelEnv: 'production',
      env: { VERCEL_ENV: 'production' },
      providedToken: 'anything',
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(disabled.httpStatus, 403);

    const weakPwd = await executeBootstrapSuperAdmin({
      vercelEnv: 'production',
      env: { ...validBootstrapEnv, ADMIN_BOOTSTRAP_PASSWORD: 'short' },
      providedToken: validBootstrapEnv.ADMIN_BOOTSTRAP_TOKEN,
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(weakPwd.httpStatus, 400);
    assert.equal(mock.getDocs().length, 0);
  });

  await asyncTest('Bootstrap rejects mismatched database name (smartjourney_preview)', async () => {
    const mock = makeMetaDb('smartjourney_preview');
    const outcome = await executeBootstrapSuperAdmin({
      vercelEnv: 'production',
      env: validBootstrapEnv,
      providedToken: validBootstrapEnv.ADMIN_BOOTSTRAP_TOKEN,
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(outcome.httpStatus, 403);
    assert.equal(outcome.body.result, 'FAILED');
    assert.equal(mock.getDocs().length, 0);
  });

  await asyncTest('Bootstrap creates scrypt Super Administrator once, hides secrets, and locks permanently', async () => {
    const mock = makeMetaDb(BOOTSTRAP_TARGET_DB);
    const first = await executeBootstrapSuperAdmin({
      vercelEnv: 'production',
      env: validBootstrapEnv,
      providedToken: validBootstrapEnv.ADMIN_BOOTSTRAP_TOKEN,
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(first.httpStatus, 201);
    assert.equal(first.body.result, 'INITIALIZED');
    assert.equal(first.body.role, BOOTSTRAP_SUPERADMIN_ROLE);
    const rawResp = JSON.stringify(first.body);
    assert.ok(!rawResp.includes(validBootstrapEnv.ADMIN_BOOTSTRAP_PASSWORD!));
    assert.ok(!rawResp.includes(validBootstrapEnv.ADMIN_BOOTSTRAP_TOKEN!));
    assert.ok(!rawResp.includes('scrypt:'));

    const hashDoc = mock.getDocs().find((d) => d.metaKey === 'admin_password_hash');
    assert.ok(hashDoc && String(hashDoc.metaValue).startsWith('scrypt:'));
    assert.equal(verifyPasswordHash(validBootstrapEnv.ADMIN_BOOTSTRAP_PASSWORD!, hashDoc.metaValue), true);
    assert.equal(verifyPasswordHash('WrongPassword123!', hashDoc.metaValue), false);

    // Retry must be permanently blocked without overwriting existing account
    const savedHashBeforeRetry = hashDoc.metaValue;
    const second = await executeBootstrapSuperAdmin({
      vercelEnv: 'production',
      env: { ...validBootstrapEnv, ADMIN_BOOTSTRAP_PASSWORD: 'AnotherPassword#9999!' },
      providedToken: validBootstrapEnv.ADMIN_BOOTSTRAP_TOKEN,
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(second.httpStatus, 409);
    assert.equal(second.body.result, 'ALREADY_INITIALIZED');
    const hashDocAfter = mock.getDocs().find((d) => d.metaKey === 'admin_password_hash');
    assert.equal(hashDocAfter.metaValue, savedHashBeforeRetry);
  });

  await asyncTest('Bootstrap refuses to overwrite a pre-existing admin_password_hash', async () => {
    const mock = makeMetaDb(BOOTSTRAP_TARGET_DB, [
      { metaKey: 'admin_password_hash', metaValue: 'scrypt:existing:hash', updatedAt: '2026-01-01T00:00:00.000Z' },
    ]);
    const outcome = await executeBootstrapSuperAdmin({
      vercelEnv: 'production',
      env: validBootstrapEnv,
      providedToken: validBootstrapEnv.ADMIN_BOOTSTRAP_TOKEN,
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(outcome.httpStatus, 409);
    assert.equal(outcome.body.result, 'ALREADY_INITIALIZED');
    assert.equal(mock.getDocs()[0].metaValue, 'scrypt:existing:hash');
  });

  await asyncTest('Bootstrap POST without token in Production returns 401', async () => {
    const mock = makeMetaDb(BOOTSTRAP_TARGET_DB);
    const outcome = await executeBootstrapSuperAdmin({
      vercelEnv: 'production',
      env: validBootstrapEnv,
      providedToken: '',
      resolveUri: fakeProdUri,
      connectDb: async () => mock,
    });
    assert.equal(outcome.httpStatus, 401);
    assert.equal(outcome.body.result, 'FAILED');
    assert.equal(mock.getDocs().length, 0);
  });

  // Verify compiled Vercel server bundle (api/_server.cjs) registers bootstrap & restore BEFORE API_ROUTE_NOT_FOUND
  await asyncTest('Vercel bundle api/_server.cjs exposes bootstrap endpoint before 404 and handles 401/403/405/404', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const http = await import('node:http');
    const { createRequire } = await import('node:module');
    const bundlePath = path.resolve(process.cwd(), 'api', '_server.cjs');
    assert.ok(fs.existsSync(bundlePath), 'api/_server.cjs must exist after npm run build:vercel');

    const bundleSource = fs.readFileSync(bundlePath, 'utf8');
    const idxBootstrap = bundleSource.indexOf('/api/admin/auth/bootstrap-superadmin');
    const idxRestore = bundleSource.indexOf('/api/admin/migrations/restore-bromo-tour');
    const idx404 = bundleSource.indexOf('API_ROUTE_NOT_FOUND');
    assert.ok(idxBootstrap > 0 && idx404 > idxBootstrap, 'bootstrap route must be bundled BEFORE API_ROUTE_NOT_FOUND');
    assert.ok(idxRestore > 0 && idx404 > idxRestore, 'restore route must be bundled BEFORE API_ROUTE_NOT_FOUND');

    const prevVercel = process.env.VERCEL;
    const prevVercelEnv = process.env.VERCEL_ENV;
    const prevToken = process.env.ADMIN_BOOTSTRAP_TOKEN;
    const prevEmail = process.env.ADMIN_BOOTSTRAP_EMAIL;
    const prevPwd = process.env.ADMIN_BOOTSTRAP_PASSWORD;

    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    const req = createRequire(import.meta.url);
    const serverMod = req(bundlePath);
    const app = serverMod.default || serverMod;
    assert.equal(typeof app, 'function');

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // Non-production POST -> 403 (found, NOT 404)
      const nonProd = await fetch(`${base}/api/admin/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.1' },
        body: '{}',
      });
      assert.equal(nonProd.status, 403);

      // GET -> 405 (found, NOT 404)
      const getRes = await fetch(`${base}/api/admin/auth/bootstrap-superadmin`, { method: 'GET' });
      assert.equal(getRes.status, 405);

      // Production POST without token -> 401 (found, NOT 404)
      process.env.VERCEL_ENV = 'production';
      process.env.ADMIN_BOOTSTRAP_TOKEN = 'verify-bundle-token-1234567890';
      process.env.ADMIN_BOOTSTRAP_EMAIL = 'verify@smartjourney.example';
      process.env.ADMIN_BOOTSTRAP_PASSWORD = 'VerifyStrongPassword#2026';
      const noToken = await fetch(`${base}/api/admin/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.2' },
        body: '{}',
      });
      const noTokenText = await noToken.text();
      assert.equal(noToken.status, 401);
      assert.ok(!noTokenText.includes('verify-bundle-token-1234567890'));
      assert.ok(!noTokenText.includes('VerifyStrongPassword#2026'));

      // Unknown API route still returns 404 API_ROUTE_NOT_FOUND
      const unknown = await fetch(`${base}/api/does-not-exist-verify`);
      assert.equal(unknown.status, 404);
      const unknownJson = (await unknown.json()) as { code?: string };
      assert.equal(unknownJson.code, 'API_ROUTE_NOT_FOUND');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevVercelEnv;
      if (prevToken === undefined) delete process.env.ADMIN_BOOTSTRAP_TOKEN;
      else process.env.ADMIN_BOOTSTRAP_TOKEN = prevToken;
      if (prevEmail === undefined) delete process.env.ADMIN_BOOTSTRAP_EMAIL;
      else process.env.ADMIN_BOOTSTRAP_EMAIL = prevEmail;
      if (prevPwd === undefined) delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
      else process.env.ADMIN_BOOTSTRAP_PASSWORD = prevPwd;
    }
  });

  console.log(`[Verify] ✅ ${passed}/${passed} checks passed.`);
}

runRestoreTests().catch((err) => {
  console.error('[Verify FAILED]', err);
  process.exit(1);
});
