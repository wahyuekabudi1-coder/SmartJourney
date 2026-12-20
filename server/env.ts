// ==============================================================================
// ENVIRONMENT INITIALIZATION MODULE (Load Before Any DB or App Modules)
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
  } catch (e) {
    // Ignore JSON parse errors in container env
  }
}

export function isVercelRuntime(): boolean {
  return process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
}

export function isProductionRuntime(): boolean {
  if (process.env.VERCEL_ENV) {
    return process.env.VERCEL_ENV === 'production';
  }
  return process.env.NODE_ENV === 'production';
}

export function getDatabaseEnv() {
  const vercel = isVercelRuntime();
  const isProd = isProductionRuntime();
  const rawPoolLimit = parseInt(process.env.DB_POOL_LIMIT || '', 10);
  const poolLimit = Number.isFinite(rawPoolLimit) && rawPoolLimit > 0
    ? Math.min(rawPoolLimit, 25)
    : (vercel ? 3 : 10);

  const rawConnectTimeout = parseInt(process.env.DB_CONNECT_TIMEOUT_MS || '', 10);
  const connectTimeoutMs = Number.isFinite(rawConnectTimeout) && rawConnectTimeout >= 1000
    ? rawConnectTimeout
    : 10000;

  let host = (process.env.DB_HOST || '').trim();
  let port = parseInt(process.env.DB_PORT || '3306', 10);
  let database = (process.env.DB_NAME || '').trim();
  let user = (process.env.DB_USER || '').trim();
  let password = process.env.DB_PASSWORD || '';
  let ssl = (process.env.DB_SSL || '').trim().toLowerCase() === 'true';

  // Fallback: parse MYSQL_URL or DATABASE_URL (mysql://user:pass@host:port/db) when DB_HOST is not explicitly set
  const rawUrl = (process.env.MYSQL_URL || process.env.DATABASE_URL || '').trim();
  if (!host && rawUrl && /^mysql2?:\/\//i.test(rawUrl)) {
    try {
      const parsed = new URL(rawUrl.replace(/^mysql2:\/\//i, 'mysql://'));
      host = parsed.hostname || '';
      if (parsed.port) {
        const parsedPort = parseInt(parsed.port, 10);
        if (Number.isFinite(parsedPort) && parsedPort > 0) port = parsedPort;
      }
      if (!database) {
        database = decodeURIComponent((parsed.pathname || '').replace(/^\/+/, ''));
      }
      if (!user) {
        user = decodeURIComponent(parsed.username || '');
      }
      if (!password && parsed.password) {
        password = decodeURIComponent(parsed.password);
      }
      const sslParam = (parsed.searchParams.get('ssl') || parsed.searchParams.get('ssl-mode') || '').toLowerCase();
      if (!ssl && (sslParam === 'true' || sslParam === 'required' || sslParam === 'verify_ca' || sslParam === 'verify_identity')) {
        ssl = true;
      }
    } catch {
      // Ignore malformed URL; pool validation will emit a clear fatal error in production
    }
  }

  return {
    isProduction: isProd,
    isVercel: vercel,
    vercelEnv: (process.env.VERCEL_ENV || '').trim() || null,
    host,
    port,
    database,
    user,
    password,
    ssl,
    sslRejectUnauthorized: (process.env.DB_SSL_REJECT_UNAUTHORIZED || 'true').trim().toLowerCase() !== 'false',
    poolLimit,
    connectTimeoutMs,
    autoMigrate: vercel && isProd
      ? (process.env.DB_AUTO_MIGRATE || '').trim().toLowerCase() === 'true'
      : (process.env.DB_AUTO_MIGRATE || 'true').trim().toLowerCase() !== 'false'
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

