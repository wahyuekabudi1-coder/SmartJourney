// ==============================================================================
// SMART JOURNEY — SERVERLESS-READY ISOLATED BUCKET RATE LIMITER
// Uses Upstash Redis REST API globally across serverless instances when configured,
// with safe isolated per-bucket sliding-window fallback for local/preview runtimes.
// ==============================================================================

import type express from 'express';

interface RateLimitDecision {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  resetTimeMs: number;
  retryAfterSec: number;
  store: 'upstash-redis' | 'memory';
}

const memoryBucketStores = new Map<string, Map<string, { count: number; resetTime: number }>>();
let warnedProductionMemoryFallback = false;

function getUpstashConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url, token };
}

function getClientIp(req: express.Request): string {
  const vercelForwarded = req.headers['x-vercel-forwarded-for'];
  if (typeof vercelForwarded === 'string' && vercelForwarded.trim()) {
    return vercelForwarded.split(',')[0].trim();
  }
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

async function checkUpstashRateLimit(
  bucketName: string,
  clientIp: string,
  maxRequests: number,
  windowMs: number
): Promise<RateLimitDecision | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;

  const key = `sj:rl:${bucketName}:${clientIp}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);

  try {
    // Atomic Redis pipeline: INCR key, PEXPIRE key windowMs NX, PTTL key
    const response = await fetch(`${cfg.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        ['INCR', key],
        ['PEXPIRE', key, String(windowMs), 'NX'],
        ['PTTL', key],
      ]),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Upstash HTTP ${response.status}`);
    }

    const results = (await response.json()) as Array<{ result?: number; error?: string }>;
    const count = Number(results?.[0]?.result ?? 1);
    const ttlMsRaw = Number(results?.[2]?.result ?? windowMs);
    const ttlMs = ttlMsRaw > 0 ? ttlMsRaw : windowMs;
    const now = Date.now();
    const resetTimeMs = now + ttlMs;
    const retryAfterSec = Math.max(1, Math.ceil(ttlMs / 1000));
    const allowed = count <= maxRequests;

    return {
      allowed,
      count,
      limit: maxRequests,
      remaining: allowed ? Math.max(0, maxRequests - count) : 0,
      resetTimeMs,
      retryAfterSec,
      store: 'upstash-redis',
    };
  } catch (err: any) {
    console.warn(`[RateLimiter] Upstash Redis unavailable for bucket "${bucketName}", falling back to instance memory:`, err?.message || err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function checkMemoryRateLimit(
  bucketStore: Map<string, { count: number; resetTime: number }>,
  clientIp: string,
  maxRequests: number,
  windowMs: number
): RateLimitDecision {
  const now = Date.now();

  // Opportunistic pruning to prevent unbounded memory growth
  if (bucketStore.size > 500) {
    for (const [k, v] of bucketStore.entries()) {
      if (now > v.resetTime) bucketStore.delete(k);
    }
  }

  const record = bucketStore.get(clientIp);
  if (!record || now > record.resetTime) {
    const resetTime = now + windowMs;
    bucketStore.set(clientIp, { count: 1, resetTime });
    return {
      allowed: true,
      count: 1,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - 1),
      resetTimeMs: resetTime,
      retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)),
      store: 'memory',
    };
  }

  const retryAfterSec = Math.max(1, Math.ceil((record.resetTime - now) / 1000));
  if (record.count >= maxRequests) {
    return {
      allowed: false,
      count: record.count,
      limit: maxRequests,
      remaining: 0,
      resetTimeMs: record.resetTime,
      retryAfterSec,
      store: 'memory',
    };
  }

  record.count++;
  return {
    allowed: true,
    count: record.count,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - record.count),
    resetTimeMs: record.resetTime,
    retryAfterSec,
    store: 'memory',
  };
}

export function getRateLimiterBackendInfo(): { store: 'upstash-redis' | 'memory'; distributed: boolean } {
  const hasUpstash = Boolean(getUpstashConfig());
  return {
    store: hasUpstash ? 'upstash-redis' : 'memory',
    distributed: hasUpstash,
  };
}

export function createServerlessRateLimiter(bucketName: string, maxRequests: number, windowMs: number) {
  const bucketStore = new Map<string, { count: number; resetTime: number }>();
  memoryBucketStores.set(bucketName, bucketStore);

  return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const clientIp = getClientIp(req);

    if (
      !warnedProductionMemoryFallback &&
      process.env.VERCEL === '1' &&
      process.env.NODE_ENV === 'production' &&
      !getUpstashConfig()
    ) {
      warnedProductionMemoryFallback = true;
      console.warn(
        '[RateLimiter Advisory] Running on Vercel Production without UPSTASH_REDIS_REST_URL/TOKEN. ' +
          'Rate limiting falls back to per-instance memory. Configure Upstash Redis REST for global multi-instance enforcement.'
      );
    }

    const distributedDecision = await checkUpstashRateLimit(bucketName, clientIp, maxRequests, windowMs);
    const decision = distributedDecision || checkMemoryRateLimit(bucketStore, clientIp, maxRequests, windowMs);

    res.setHeader('X-RateLimit-Limit', String(decision.limit));
    res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(decision.resetTimeMs / 1000)));

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSec));
      return res.status(429).json({
        error: `Terlalu banyak permintaan pada layanan ini. Silakan coba lagi dalam ${decision.retryAfterSec} detik.`,
        code: 'RATE_LIMIT_EXCEEDED',
        bucket: bucketName,
        retryAfterSeconds: decision.retryAfterSec,
      });
    }

    return next();
  };
}
