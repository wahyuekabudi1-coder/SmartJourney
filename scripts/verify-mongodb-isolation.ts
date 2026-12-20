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
  console.log(`[Verify] ✅ ${passed}/${passed} checks passed.`);
}

runRestoreTests().catch((err) => {
  console.error('[Verify FAILED]', err);
  process.exit(1);
});
