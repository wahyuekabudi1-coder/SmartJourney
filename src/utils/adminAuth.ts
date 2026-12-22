/**
 * SMART JOURNEY — AUTHORITATIVE ADMIN AUTHENTICATION & ERROR HANDLER
 * 
 * Provides consistent admin session management, request headers,
 * automatic 401/403 session expiration detection, and safe server error reporting.
 */

import { fetchWithBackoff, recordRateLimitCooldown } from './rateLimitFetch';

export const ADMIN_AUTH_EXPIRED_EVENT = 'sj:admin-auth-expired';

const memoryStorage = new Map<string, string>();

function safeGetStorage(key: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const val = window.localStorage.getItem(key);
    if (val !== null) return val;
  } catch {
    // Fallback to in-memory storage when localStorage is blocked in sandboxed/third-party iframe
  }
  return memoryStorage.get(key) || '';
}

function safeSetStorage(key: string, value: string): void {
  memoryStorage.set(key, value);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Keep in-memory fallback active
  }
}

function safeRemoveStorage(key: string): void {
  memoryStorage.delete(key);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage restriction errors
  }
}

export function getAdminToken(): string {
  if (typeof window === 'undefined') return '';
  return (
    safeGetStorage('smart_journey_admin_token') ||
    safeGetStorage('smartjourney_admin_token') ||
    ''
  );
}

export function clearAdminSession(): void {
  if (typeof window === 'undefined') return;
  safeRemoveStorage('smartjourney_admin_unlocked');
  safeRemoveStorage('smart_journey_admin_token');
  safeRemoveStorage('smartjourney_admin_token');
  try {
    window.dispatchEvent(new CustomEvent(ADMIN_AUTH_EXPIRED_EVENT));
  } catch {
    // Ignore event dispatch issues
  }
}

export function saveAdminSessionToken(token: string): void {
  if (typeof window === 'undefined' || !token) return;
  safeSetStorage('smartjourney_admin_unlocked', 'true');
  safeSetStorage('smart_journey_admin_token', token);
  safeSetStorage('smartjourney_admin_token', token);
}

export function getAdminHeaders(): Record<string, string> {
  const token = getAdminToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (typeof window !== 'undefined') {
    const role = safeGetStorage('smartjourney_active_role');
    if (role) {
      headers['X-Admin-Role'] = role;
    }
  }
  return headers;
}

/**
 * Validates the admin session against the authoritative server endpoint.
 * Returns true if valid, false if expired or invalid (and clears client tokens only on 401/403).
 * Uses bounded exponential backoff respecting Retry-After on HTTP 429 and an 8-second timeout.
 */
export async function verifyAdminSession(): Promise<boolean> {
  const token = getAdminToken();

  try {
    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const res = await fetchWithBackoff('/api/auth/verify', {
      method: 'GET',
      credentials: 'same-origin',
      headers,
      timeoutMs: 8000,
      maxRetries: 2,
      baseDelayMs: 1200,
      dedupe: true
    });

    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data && (data.valid || data.authenticated)) {
        return true;
      }
    }

    // Do NOT wipe a valid token on transient HTTP 429 rate-limit from proxy
    if (res.status === 429) {
      recordRateLimitCooldown(res, 5000);
      console.warn('[AdminAuth] Session verification temporarily rate-limited (HTTP 429).');
      return true;
    }

    clearAdminSession();
    return false;
  } catch (err) {
    console.error('[AdminAuth] Session verification error:', err);
    clearAdminSession();
    return false;
  }
}

/**
 * Consistent response handler for all Admin CRUD operations.
 * - On 401: clears stale session and throws 'Session admin telah berakhir. Silakan login kembali.'
 * - On 403: throws HTTP 403 Forbidden role permission error without terminating session.
 * - On 429: records cooldown honoring Retry-After and surfaces friendly wait message.
 * - On 400: throws specific server validation error message.
 * - On 500: throws safe server error message.
 * - On 2xx: returns parsed JSON response.
 */
export async function handleAdminResponse<T = any>(
  res: Response,
  defaultErrorMsg = 'Gagal memproses data pada database server.'
): Promise<T> {
  if (res.ok) {
    return (await res.json()) as T;
  }

  // Handle Rate Limit (429) without terminating valid admin session
  if (res.status === 429) {
    const waitMs = recordRateLimitCooldown(res, 5000);
    const waitSec = Math.max(1, Math.ceil(waitMs / 1000));
    throw new Error(`Permintaan terlalu cepat (HTTP 429). Silakan tunggu ${waitSec} detik lalu coba lagi.`);
  }

  // Handle Authentication Failure (401: Invalid/Expired Session)
  if (res.status === 401) {
    clearAdminSession();
    throw new Error('Session admin telah berakhir. Silakan login kembali.');
  }

  // Handle Authorization Failure (403: Forbidden - Role lacks permission)
  if (res.status === 403) {
    let forbiddenMessage = 'Akses ditolak (HTTP 403 Forbidden): Peran admin Anda tidak memiliki izin untuk tindakan ini.';
    try {
      const errorJson = await res.json();
      forbiddenMessage = errorJson?.error || errorJson?.message || forbiddenMessage;
    } catch {
      try {
        forbiddenMessage = await res.text() || forbiddenMessage;
      } catch {}
    }
    throw new Error(forbiddenMessage);
  }

  // Extract server error details safely
  let serverMessage = '';
  try {
    const errorJson = await res.json();
    serverMessage = errorJson?.error || errorJson?.message || '';
  } catch {
    try {
      serverMessage = await res.text();
    } catch {
      serverMessage = '';
    }
  }

  if (res.status === 400) {
    throw new Error(serverMessage || 'Permintaan data tidak valid (HTTP 400).');
  }

  if (res.status === 413) {
    throw new Error(serverMessage || 'Data paket tour terlalu besar untuk dikirim ke server (maksimal 20MB). Kurangi ukuran atau jumlah foto galeri.');
  }

  if (res.status >= 500) {
    throw new Error(serverMessage || 'Terjadi kesalahan pada database server (HTTP 500).');
  }

  throw new Error(serverMessage || defaultErrorMsg);
}
