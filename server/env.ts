// ==============================================================================
// ENVIRONMENT INITIALIZATION MODULE (Load Before Any DB or App Modules)
// Strict MongoDB Atlas environment isolation:
//   - production  -> smartjourney_production
//   - preview     -> smartjourney_preview
//   - development -> smartjourney_preview
// Never prints credentials or connection strings to logs.
// ==============================================================================

import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

// 1. Load primary .env file from root
dotenv.config();

// 2. Load secondary .env.local if present
const localEnvPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath, override: true });
}

// 3. Ensure any Google AI Studio container settings are loaded
if (fs.existsSync('/app/.dev.env.json')) {
  try {
    const devEnv = JSON.parse(fs.readFileSync('/app/.dev.env.json', 'utf8'));
    for (const [key, value] of Object.entries(devEnv)) {
      if (!process.env[key] && typeof value === 'string') {
        process.env[key] = value;
      }
    }
  } catch {
    // Ignore JSON parse errors in container env
  }
}

export type AppEnvironment = 'production' | 'preview' | 'development';

export const MONGODB_DATABASE_NAMES: Record<AppEnvironment, string> = {
  production: 'smartjourney_production',
  preview: 'smartjourney_preview',
  development: 'smartjourney_preview',
};

export function isVercelRuntime(): boolean {
  return process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
}

export function isProductionRuntime(): boolean {
  if (process.env.VERCEL_ENV) {
    return process.env.VERCEL_ENV === 'production';
  }
  return process.env.NODE_ENV === 'production';
}

export function getAppEnvironment(): AppEnvironment {
  const vercelEnv = (process.env.VERCEL_ENV || '').trim().toLowerCase();
  if (vercelEnv === 'production') return 'production';
  if (vercelEnv === 'preview') return 'preview';
  if (vercelEnv === 'development') return 'development';
  if (process.env.NODE_ENV === 'production') return 'production';
  return 'development';
}

export function getExpectedMongoDbName(env: AppEnvironment = getAppEnvironment()): string {
  return MONGODB_DATABASE_NAMES[env];
}

export function redactMongoSecrets(message: string): string {
  if (!message || typeof message !== 'string') return '';
  return message
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, 'mongodb://[REDACTED]')
    .replace(/(password|pwd|secret|token)=([^&\s]+)/gi, '$1=[REDACTED]');
}

export type MongoUriSource = 'STORAGE_MONGODB_URI' | 'MONGODB_URI';

export function resolveMongoUri(): { uri: string; source: MongoUriSource } | null {
  const storageUri = (process.env.STORAGE_MONGODB_URI || '').trim();
  if (storageUri) {
    return { uri: storageUri, source: 'STORAGE_MONGODB_URI' };
  }
  const standardUri = (process.env.MONGODB_URI || '').trim();
  if (standardUri) {
    return { uri: standardUri, source: 'MONGODB_URI' };
  }
  return null;
}

export interface MongoEnvConfig {
  environment: AppEnvironment;
  isProduction: boolean;
  isVercel: boolean;
  vercelEnv: string | null;
  uri: string;
  uriSource: MongoUriSource;
  dbName: string;
  expectedDbName: string;
  maxPoolSize: number;
  connectTimeoutMs: number;
  serverSelectionTimeoutMs: number;
}

export function getMongoEnv(): MongoEnvConfig {
  const environment = getAppEnvironment();
  const isProd = environment === 'production';
  const vercel = isVercelRuntime();
  const expectedDbName = getExpectedMongoDbName(environment);

  const resolved = resolveMongoUri();
  if (!resolved) {
    throw new Error(
      `[MongoDB Config Error] Neither STORAGE_MONGODB_URI nor MONGODB_URI is configured for environment "${environment}". ` +
        `No silent fallback database is allowed.`
    );
  }

  const { uri, source: uriSource } = resolved;

  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new Error(
      `[MongoDB Config Error] ${uriSource} must use the mongodb:// or mongodb+srv:// protocol.`
    );
  }

  const configuredDbName = (process.env.MONGODB_DB_NAME || '').trim();
  if (configuredDbName && configuredDbName !== expectedDbName) {
    throw new Error(
      `[MongoDB Isolation Error] Environment "${environment}" must use database "${expectedDbName}", ` +
        `but MONGODB_DB_NAME is set to "${configuredDbName}". Cross-environment access is forbidden.`
    );
  }

  const dbName = configuredDbName || expectedDbName;

  const rawMaxPool = parseInt(process.env.MONGODB_MAX_POOL_SIZE || '', 10);
  const maxPoolSize =
    Number.isFinite(rawMaxPool) && rawMaxPool > 0
      ? Math.min(rawMaxPool, 50)
      : vercel
        ? 10
        : 20;

  const rawConnectTimeout = parseInt(process.env.MONGODB_CONNECT_TIMEOUT_MS || '', 10);
  const connectTimeoutMs =
    Number.isFinite(rawConnectTimeout) && rawConnectTimeout >= 1000
      ? rawConnectTimeout
      : 10000;

  const rawSelectionTimeout = parseInt(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS || '', 10);
  const serverSelectionTimeoutMs =
    Number.isFinite(rawSelectionTimeout) && rawSelectionTimeout >= 1000
      ? rawSelectionTimeout
      : 10000;

  return {
    environment,
    isProduction: isProd,
    isVercel: vercel,
    vercelEnv: (process.env.VERCEL_ENV || '').trim() || null,
    uri,
    uriSource,
    dbName,
    expectedDbName,
    maxPoolSize,
    connectTimeoutMs,
    serverSelectionTimeoutMs,
  };
}

export function getSessionSecret(): string {
  const explicit = (process.env.SESSION_SECRET || '').trim();
  if (explicit.length >= 16) {
    return explicit;
  }
  // Never silently fabricate a random per-request secret in Vercel production
  if (isVercelRuntime() && isProductionRuntime()) {
    const adminSecret = (process.env.ADMIN_SECRET_KEY || '').trim();
    if (adminSecret.length >= 16) {
      return adminSecret;
    }
    return '';
  }
  // Deterministic non-production fallback derived from configured env or dev constant (never changes per request)
  return (process.env.ADMIN_SECRET_KEY || process.env.ADMIN_PASSWORD || 'smartjourney-dev-session-secret-key').trim();
}
