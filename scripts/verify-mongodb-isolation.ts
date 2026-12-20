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

console.log(`[Verify] ✅ ${passed}/${passed} checks passed.`);
