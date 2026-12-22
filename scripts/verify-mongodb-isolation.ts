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
  CredentialsRepository,
  META_KEY_EMAIL,
  META_KEY_ENV_FINGERPRINT,
  META_KEY_PASSWORD_HASH,
  META_KEY_ROLE,
  SUPER_ADMIN_ROLE,
  verifyPasswordHash,
} from '../server/db/repositories/credentials.repository';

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

  // Automatic Super Administrator Provisioning, Verification & Safe Sync Tests
  const makeSystemMetaDb = () => {
    const docs: any[] = [];
    const byKey = (key: string) => docs.find((d) => d.metaKey === key);
    return {
      getDocs: () => docs,
      getByKey: (key: string) => byKey(key),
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
            update: { $setOnInsert?: Record<string, any>; $set?: Record<string, any> },
            options?: { upsert?: boolean }
          ) => {
            const existing = docs.find((d) =>
              Object.entries(filter).every(([k, v]) => d[k] === v)
            );
            if (existing) {
              if (update.$set) {
                Object.assign(existing, update.$set);
                return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
              }
              return { matchedCount: 1, modifiedCount: 0, upsertedCount: 0 };
            }
            if (options?.upsert) {
              const newDoc = {
                ...(update.$setOnInsert || {}),
                ...(update.$set || {}),
              };
              docs.push(newDoc);
              return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
            }
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
          },
        }),
      } as any,
    };
  };

  const creds = new CredentialsRepository();
  const baseEnv: NodeJS.ProcessEnv = {
    ADMIN_EMAIL: 'Owner@SmartJourney.Example',
    ADMIN_PASSWORD: 'StrongAdminPassword#2026!',
  };

  await asyncTest('syncAdminAccountFromEnv skips cleanly when env vars missing or invalid', async () => {
    const mock = makeSystemMetaDb();
    const missing = await creds.syncAdminAccountFromEnv({ env: {}, db: mock.db });
    assert.equal(missing.action, 'skipped');
    assert.equal(missing.reason, 'env_not_configured');

    const badEmail = await creds.syncAdminAccountFromEnv({
      env: { ADMIN_EMAIL: 'not-an-email', ADMIN_PASSWORD: 'ValidPassword#123' },
      db: mock.db,
    });
    assert.equal(badEmail.action, 'skipped');
    assert.equal(badEmail.reason, 'invalid_email_format');

    const shortPwd = await creds.syncAdminAccountFromEnv({
      env: { ADMIN_EMAIL: 'owner@smartjourney.example', ADMIN_PASSWORD: '123' },
      db: mock.db,
    });
    assert.equal(shortPwd.action, 'skipped');
    assert.equal(shortPwd.reason, 'password_too_short');
    assert.equal(mock.getDocs().length, 0);
  });

  await asyncTest('syncAdminAccountFromEnv auto-creates hashed Super Administrator once with no duplicates', async () => {
    const mock = makeSystemMetaDb();
    const first = await creds.syncAdminAccountFromEnv({ env: baseEnv, db: mock.db });
    assert.equal(first.action, 'created');

    const emailDoc = mock.getByKey(META_KEY_EMAIL);
    const hashDoc = mock.getByKey(META_KEY_PASSWORD_HASH);
    const roleDoc = mock.getByKey(META_KEY_ROLE);
    const fpDoc = mock.getByKey(META_KEY_ENV_FINGERPRINT);

    assert.equal(emailDoc?.metaValue, 'owner@smartjourney.example');
    assert.equal(roleDoc?.metaValue, SUPER_ADMIN_ROLE);
    assert.ok(String(hashDoc?.metaValue || '').startsWith('scrypt:'));
    assert.ok(!String(hashDoc?.metaValue || '').includes(baseEnv.ADMIN_PASSWORD!));
    assert.ok(fpDoc?.metaValue && !String(fpDoc.metaValue).includes(baseEnv.ADMIN_PASSWORD!));
    assert.equal(verifyPasswordHash(baseEnv.ADMIN_PASSWORD!, hashDoc.metaValue), true);
    assert.equal(mock.getDocs().length, 4);

    // Repeating with the same env leaves hash untouched and creates zero duplicates
    const savedHash = hashDoc.metaValue;
    const second = await creds.syncAdminAccountFromEnv({ env: baseEnv, db: mock.db });
    assert.equal(second.action, 'unchanged');
    assert.equal(mock.getByKey(META_KEY_PASSWORD_HASH)?.metaValue, savedHash);
    assert.equal(mock.getDocs().length, 4);
  });

  await asyncTest('verifyCredentials validates email (case-insensitive) + password and rejects invalid/empty inputs', async () => {
    const mock = makeSystemMetaDb();
    await creds.syncAdminAccountFromEnv({ env: baseEnv, db: mock.db });

    const okExact = await creds.verifyCredentials('owner@smartjourney.example', baseEnv.ADMIN_PASSWORD!, {
      env: baseEnv,
      db: mock.db,
    });
    assert.equal(okExact.valid, true);
    assert.equal(okExact.email, 'owner@smartjourney.example');
    assert.equal(okExact.role, SUPER_ADMIN_ROLE);

    const okMixed = await creds.verifyCredentials('  OWNER@SmartJourney.Example ', baseEnv.ADMIN_PASSWORD!, {
      env: baseEnv,
      db: mock.db,
    });
    assert.equal(okMixed.valid, true);

    const badEmail = await creds.verifyCredentials('wrong@smartjourney.example', baseEnv.ADMIN_PASSWORD!, {
      env: baseEnv,
      db: mock.db,
    });
    assert.equal(badEmail.valid, false);
    assert.equal(badEmail.email, null);

    const badPwd = await creds.verifyCredentials('owner@smartjourney.example', 'WrongPassword#999', {
      env: baseEnv,
      db: mock.db,
    });
    assert.equal(badPwd.valid, false);
    assert.equal(badPwd.email, null);

    const emptyBoth = await creds.verifyCredentials('', '', { env: baseEnv, db: mock.db });
    assert.equal(emptyBoth.valid, false);
    const emptyPwd = await creds.verifyCredentials('owner@smartjourney.example', '   ', { env: baseEnv, db: mock.db });
    assert.equal(emptyPwd.valid, false);
    const emptyEmail = await creds.verifyCredentials('   ', baseEnv.ADMIN_PASSWORD!, { env: baseEnv, db: mock.db });
    assert.equal(emptyEmail.valid, false);
  });

  await asyncTest('changePassword preserves dashboard password across restarts until env intentionally changes', async () => {
    const mock = makeSystemMetaDb();
    await creds.syncAdminAccountFromEnv({ env: baseEnv, db: mock.db });

    const tooShort = await creds.changePassword(baseEnv.ADMIN_PASSWORD!, 'short', 'short', { db: mock.db });
    assert.equal(tooShort.success, false);
    assert.equal(tooShort.httpStatus, 400);

    const newDashPwd = 'DashboardChanged#2027!';
    const changed = await creds.changePassword(baseEnv.ADMIN_PASSWORD!, newDashPwd, newDashPwd, { db: mock.db });
    assert.equal(changed.success, true);
    assert.equal(changed.httpStatus, 200);

    // Cold start with UNCHANGED env must preserve the dashboard password
    const restart = await creds.syncAdminAccountFromEnv({ env: baseEnv, db: mock.db });
    assert.equal(restart.action, 'unchanged');
    assert.equal(restart.reason, 'preserved_dashboard_password');

    const oldEnvLogin = await creds.verifyCredentials('owner@smartjourney.example', baseEnv.ADMIN_PASSWORD!, {
      env: baseEnv,
      db: mock.db,
    });
    assert.equal(oldEnvLogin.valid, false);

    const dashLogin = await creds.verifyCredentials('owner@smartjourney.example', newDashPwd, {
      env: baseEnv,
      db: mock.db,
    });
    assert.equal(dashLogin.valid, true);

    // Operator intentionally rotates ADMIN_PASSWORD & ADMIN_EMAIL in env -> safely syncs
    const rotatedEnv: NodeJS.ProcessEnv = {
      ADMIN_EMAIL: 'newowner@smartjourney.example',
      ADMIN_PASSWORD: 'RotatedProdPassword#2028!',
    };
    const rotated = await creds.syncAdminAccountFromEnv({ env: rotatedEnv, db: mock.db });
    assert.equal(rotated.action, 'updated');
    assert.equal(mock.getDocs().length, 4);

    const oldDashLogin = await creds.verifyCredentials('owner@smartjourney.example', newDashPwd, {
      env: rotatedEnv,
      db: mock.db,
    });
    assert.equal(oldDashLogin.valid, false);

    const newEnvLogin = await creds.verifyCredentials('newowner@smartjourney.example', rotatedEnv.ADMIN_PASSWORD!, {
      env: rotatedEnv,
      db: mock.db,
    });
    assert.equal(newEnvLogin.valid, true);
    assert.equal(newEnvLogin.role, SUPER_ADMIN_ROLE);
  });

  await asyncTest('verifyCredentials auto-provisions lazily if system_meta is initially empty', async () => {
    const mock = makeSystemMetaDb();
    const res = await creds.verifyCredentials('owner@smartjourney.example', baseEnv.ADMIN_PASSWORD!, {
      env: baseEnv,
      db: mock.db,
    });
    assert.equal(res.valid, true);
    assert.equal(res.role, SUPER_ADMIN_ROLE);
    assert.ok(String(mock.getByKey(META_KEY_PASSWORD_HASH)?.metaValue || '').startsWith('scrypt:'));
  });

  // Verify compiled Vercel server bundle (api/_server.cjs) removes old bootstrap & keeps login + restore
  await asyncTest('Vercel bundle api/_server.cjs removes bootstrap route, exposes login & restore before 404, and enforces auth', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const http = await import('node:http');
    const { createRequire } = await import('node:module');
    const bundlePath = path.resolve(process.cwd(), 'api', '_server.cjs');
    assert.ok(fs.existsSync(bundlePath), 'api/_server.cjs must exist after npm run build:vercel');

    const bundleSource = fs.readFileSync(bundlePath, 'utf8');
    assert.equal(bundleSource.includes('/api/admin/auth/bootstrap-superadmin'), false, 'bootstrap route must be removed');
    assert.equal(bundleSource.includes('ADMIN_BOOTSTRAP_TOKEN'), false, 'ADMIN_BOOTSTRAP_TOKEN must be removed');
    assert.equal(bundleSource.includes('ADMIN_SECRET_KEY'), false, 'ADMIN_SECRET_KEY login bypass must be removed');

    const idxLogin = bundleSource.indexOf('/api/auth/login');
    const idxRestore = bundleSource.indexOf('/api/admin/migrations/restore-bromo-tour');
    const idx404 = bundleSource.indexOf('API_ROUTE_NOT_FOUND');
    assert.ok(idxLogin > 0 && idx404 > idxLogin, 'login route must be bundled BEFORE API_ROUTE_NOT_FOUND');
    assert.ok(idxRestore > 0 && idx404 > idxRestore, 'restore route must be bundled BEFORE API_ROUTE_NOT_FOUND');

    const prevVercel = process.env.VERCEL;
    const prevVercelEnv = process.env.VERCEL_ENV;
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'production';
    const req = createRequire(import.meta.url);
    const serverMod = req(bundlePath);
    const app = serverMod.default || serverMod;
    assert.equal(typeof app, 'function');

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // Removed bootstrap endpoint must now return 404 API_ROUTE_NOT_FOUND
      const bootstrapGone = await fetch(`${base}/api/admin/auth/bootstrap-superadmin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.1' },
        body: '{}',
      });
      assert.equal(bootstrapGone.status, 404);
      const goneJson = (await bootstrapGone.json()) as { code?: string };
      assert.equal(goneJson.code, 'API_ROUTE_NOT_FOUND');

      // Login with empty credentials must return 401 with generic Indonesian error and no leaked secrets
      const emptyLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.2' },
        body: JSON.stringify({ email: '', password: '' }),
      });
      assert.equal(emptyLogin.status, 401);
      const emptyLoginText = await emptyLogin.text();
      assert.ok(emptyLoginText.includes('Email atau kata sandi tidak valid'));
      assert.ok(!emptyLoginText.includes('scrypt:'));

      // Unauthenticated restore endpoint must return 401
      const unauthRestore = await fetch(`${base}/api/admin/migrations/restore-bromo-tour`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.3' },
        body: '{}',
      });
      assert.equal(unauthRestore.status, 401);

      // Unauthenticated auth verify must return 401
      const unauthVerify = await fetch(`${base}/api/auth/verify`, {
        headers: { 'x-forwarded-for': '198.51.100.4' },
      });
      assert.equal(unauthVerify.status, 401);

      // Brute-force / rate-limit enforcement on login (15 allowed attempts in prod, 16th -> 429)
      let hitRateLimit = false;
      for (let i = 0; i < 17; i++) {
        const rlRes = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.99' },
          body: JSON.stringify({ email: '', password: '' }),
        });
        if (rlRes.status === 429) {
          hitRateLimit = true;
          break;
        }
      }
      assert.equal(hitRateLimit, true, 'loginLimiter must return HTTP 429 after exceeding max attempts');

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
    }
  });

  console.log(`[Verify] ✅ ${passed}/${passed} checks passed.`);
}

runRestoreTests().catch((err) => {
  console.error('[Verify FAILED]', err);
  process.exit(1);
});
