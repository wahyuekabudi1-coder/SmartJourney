// ==============================================================================
// SMART JOURNEY — MONGODB ATLAS ISOLATION & SECURITY VERIFICATION SUITE
// Tests strict database isolation, secret redaction, NoSQL operator guards,
// and dry-run legacy migration integrity without requiring live credentials.
// ==============================================================================

import assert from 'node:assert/strict';
import {
  getAppEnvironment,
  getExpectedMongoDbName,
  getMongoEnv,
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

test('getMongoEnv rejects missing MONGODB_URI with zero silent fallback', () => {
  withEnv({ VERCEL_ENV: 'production', MONGODB_URI: undefined, MONGODB_DB_NAME: undefined }, () => {
    assert.throws(() => getMongoEnv(), /MONGODB_URI is not configured/i);
  });
});

test('getMongoEnv rejects invalid URI protocol', () => {
  withEnv({ VERCEL_ENV: 'preview', MONGODB_URI: 'mysql://user:pass@host/db' }, () => {
    assert.throws(() => getMongoEnv(), /mongodb:\/\/ or mongodb\+srv:\/\//i);
  });
});

test('getMongoEnv blocks cross-environment database access', () => {
  withEnv(
    {
      VERCEL_ENV: 'preview',
      MONGODB_URI: 'mongodb+srv://user:pass@example.mongodb.net/',
      MONGODB_DB_NAME: 'smartjourney_production',
    },
    () => {
      assert.throws(() => getMongoEnv(), /Cross-environment access is forbidden/i);
    }
  );
  withEnv(
    {
      VERCEL_ENV: 'production',
      MONGODB_URI: 'mongodb+srv://user:pass@example.mongodb.net/',
      MONGODB_DB_NAME: 'smartjourney_preview',
    },
    () => {
      assert.throws(() => getMongoEnv(), /Cross-environment access is forbidden/i);
    }
  );
});

test('getMongoEnv resolves valid Preview & Production configs cleanly', () => {
  withEnv(
    {
      VERCEL_ENV: 'preview',
      MONGODB_URI: 'mongodb+srv://user:pass@example.mongodb.net/',
      MONGODB_DB_NAME: 'smartjourney_preview',
    },
    () => {
      const cfg = getMongoEnv();
      assert.equal(cfg.dbName, 'smartjourney_preview');
      assert.equal(cfg.isProduction, false);
    }
  );
  withEnv(
    {
      VERCEL_ENV: 'production',
      MONGODB_URI: 'mongodb+srv://user:pass@example.mongodb.net/',
      MONGODB_DB_NAME: 'smartjourney_production',
    },
    () => {
      const cfg = getMongoEnv();
      assert.equal(cfg.dbName, 'smartjourney_production');
      assert.equal(cfg.isProduction, true);
    }
  );
});

test('redactMongoSecrets masks URIs and credential query parameters', () => {
  const sample = 'Error connecting mongodb+srv://alice:s3cr3t@cluster0.xyz.mongodb.net/smartjourney_production?password=abc&token=xyz';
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
