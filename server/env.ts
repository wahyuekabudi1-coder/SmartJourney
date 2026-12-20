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

  return {
    isProduction: isProd,
    isVercel: vercel,
    vercelEnv: (process.env.VERCEL_ENV || '').trim() || null,
    host: (process.env.DB_HOST || '').trim(),
    port: parseInt(process.env.DB_PORT || '3306', 10),
    database: (process.env.DB_NAME || '').trim(),
    user: (process.env.DB_USER || '').trim(),
    password: process.env.DB_PASSWORD || '',
    ssl: (process.env.DB_SSL || '').trim().toLowerCase() === 'true',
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

