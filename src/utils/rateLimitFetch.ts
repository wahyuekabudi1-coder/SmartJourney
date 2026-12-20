/**
 * SMART JOURNEY — RATE-LIMIT AWARE FETCH, IN-FLIGHT DEDUPLICATION & EXPONENTIAL BACKOFF
 *
 * Prevents burst storms on Preview proxy and production APIs by:
 * 1. Deduplicating concurrent identical GET requests (eliminates React StrictMode 2x bursts).
 * 2. Coalescing rapid repeated GET requests within a short TTL window (default 3s).
 * 3. Respecting HTTP 429 Retry-After headers with bounded exponential backoff + jitter.
 * 4. Tracking active rate-limit cooldowns so background pollers pause automatically.
 */

interface CachedEntry {
  data: any;
  status: number;
  ok: boolean;
  expiresAt: number;
}

const inFlightGetRequests = new Map<string, Promise<Response>>();
const recentJsonCache = new Map<string, CachedEntry>();

let globalRateLimitUntil = 0;

/**
 * Parses an HTTP Retry-After header (seconds or HTTP-date) into milliseconds.
 */
export function parseRetryAfterMs(res: Response): number | null {
  try {
    const raw = res.headers.get('Retry-After') || res.headers.get('retry-after');
    if (!raw) return null;
    const trimmed = raw.trim();
    const asSeconds = Number(trimmed);
    if (!Number.isNaN(asSeconds) && asSeconds >= 0) {
      return Math.min(Math.max(asSeconds * 1000, 1000), 60_000);
    }
    const asDate = Date.parse(trimmed);
    if (!Number.isNaN(asDate)) {
      const delta = asDate - Date.now();
      if (delta > 0) return Math.min(delta, 60_000);
    }
  } catch {
    // Ignore header parsing errors
  }
  return null;
}

/**
 * Records a rate-limit cooldown window from a 429 response.
 */
export function recordRateLimitCooldown(res: Response, fallbackMs = 5000): number {
  const retryMs = parseRetryAfterMs(res) ?? fallbackMs;
  const target = Date.now() + retryMs;
  if (target > globalRateLimitUntil) {
    globalRateLimitUntil = target;
  }
  return retryMs;
}

/**
 * Returns remaining rate-limit cooldown milliseconds (0 if none active).
 */
export function getRateLimitCooldownMs(): number {
  return Math.max(0, globalRateLimitUntil - Date.now());
}

/**
 * Clears cached GET JSON entries matching a prefix (e.g. after a mutation).
 */
export function invalidateFetchCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    recentJsonCache.clear();
    return;
  }
  for (const key of recentJsonCache.keys()) {
    if (key.includes(urlPrefix)) {
      recentJsonCache.delete(key);
    }
  }
}

export interface BackoffFetchOptions extends RequestInit {
  /** Max retries on HTTP 429 (default: 2). Never retries infinitely. */
  maxRetries?: number;
  /** Base delay in ms for exponential backoff when Retry-After is absent (default: 1000). */
  baseDelayMs?: number;
  /** Request timeout in ms (default: 15000). */
  timeoutMs?: number;
  /** Deduplicate concurrent identical GET requests (default: true for GET). */
  dedupe?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchOnceWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  if (!timeoutMs || init.signal || typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes a fetch request with bounded exponential backoff on HTTP 429
 * (honoring Retry-After headers) and optional in-flight deduplication for GETs.
 */
export async function fetchWithBackoff(
  url: string,
  options: BackoffFetchOptions = {}
): Promise<Response> {
  const {
    maxRetries = 2,
    baseDelayMs = 1000,
    timeoutMs = 15000,
    dedupe,
    ...init
  } = options;

  const method = (init.method || 'GET').toUpperCase();
  const shouldDedupe = dedupe ?? method === 'GET';
  const authHeader =
    init.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)
      ? (init.headers as Record<string, string>)['Authorization'] ||
        (init.headers as Record<string, string>)['authorization'] ||
        ''
      : '';
  const dedupeKey = `${method}:${url}:${authHeader ? 'auth' : 'pub'}`;

  if (shouldDedupe) {
    const existing = inFlightGetRequests.get(dedupeKey);
    if (existing) {
      const sharedRes = await existing;
      return sharedRes.clone();
    }
  }

  const execute = async (): Promise<Response> => {
    let attempt = 0;
    while (true) {
      const res = await fetchOnceWithTimeout(url, init, timeoutMs);
      if (res.status !== 429) {
        return res;
      }

      const fallbackDelay = Math.min(baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 250), 30_000);
      const waitMs = recordRateLimitCooldown(res, fallbackDelay);

      if (attempt >= maxRetries) {
        return res;
      }

      attempt++;
      await sleep(waitMs);
    }
  };

  if (!shouldDedupe) {
    return execute();
  }

  const promise = execute();
  inFlightGetRequests.set(dedupeKey, promise);
  try {
    const res = await promise;
    return res.clone();
  } finally {
    inFlightGetRequests.delete(dedupeKey);
  }
}

/**
 * Fetches JSON from a GET endpoint with in-flight deduplication, short TTL coalescing,
 * and automatic HTTP 429 exponential backoff honoring Retry-After.
 */
export async function fetchDedupedJson<T = any>(
  url: string,
  options: BackoffFetchOptions & { ttlMs?: number; force?: boolean } = {}
): Promise<{ ok: boolean; status: number; data: T | null; response?: Response }> {
  const { ttlMs = 3000, force = false, ...fetchOpts } = options;
  const authHeader =
    fetchOpts.headers && typeof fetchOpts.headers === 'object' && !Array.isArray(fetchOpts.headers)
      ? (fetchOpts.headers as Record<string, string>)['Authorization'] ||
        (fetchOpts.headers as Record<string, string>)['authorization'] ||
        ''
      : '';
  const cacheKey = `GET:${url}:${authHeader ? 'auth' : 'pub'}`;

  if (!force && ttlMs > 0) {
    const cached = recentJsonCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ok: cached.ok, status: cached.status, data: cached.data as T };
    }
  }

  const res = await fetchWithBackoff(url, { ...fetchOpts, method: 'GET', dedupe: true });
  let data: T | null = null;
  try {
    data = (await res.json()) as T;
  } catch {
    data = null;
  }

  if (res.ok && ttlMs > 0) {
    recentJsonCache.set(cacheKey, {
      data,
      status: res.status,
      ok: true,
      expiresAt: Date.now() + ttlMs
    });
  }

  return { ok: res.ok, status: res.status, data, response: res };
}
