import './server/env';
import { getAppEnvironment, getExpectedMongoDbName, getMongoEnv, getSessionSecret, isProductionRuntime, isVercelRuntime } from './server/env';
import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import type { Trip, Batch, Booking } from './src/sharetour/types';
import type { Tour } from './src/types';
import { generatePrivateTourPdf } from './src/server/generatePrivateTourPdf';
import { COLLECTIONS } from './server/db/collections';
import { connectMongo, checkMongoHealth, getCollection, sanitizeMongoError } from './server/db/database';
import { ensureMongoIndexes } from './server/db/indexes';
import { toursRepo } from './server/db/repositories/tours.repository';
import { shareToursRepo } from './server/db/repositories/shareTours.repository';
import { bookingsRepo } from './server/db/repositories/bookings.repository';
import {
  normalizePaymentStatus,
  normalizePaymentStatusValue,
  normalizeBookingStatus,
  normalizeBookingStatusValue,
  evaluateInvoicePdfAccess,
  sanitizePdfFilenameSegment,
  isValidPdfBuffer,
} from './server/utils/bookingStatus';
import { paymentsRepo } from './server/db/repositories/payments.repository';
import { invoicesRepo } from './server/db/repositories/invoices.repository';
import { draftsRepo } from './server/db/repositories/drafts.repository';
import { transportRepo } from './server/db/repositories/transport.repository';
import { schedulesRepo } from './server/db/repositories/schedules.repository';
import { reviewsRepo } from './server/db/repositories/reviews.repository';
import { serviceLimitsRepo } from './server/db/repositories/serviceLimits.repository';
import { sessionsRepo } from './server/db/repositories/sessions.repository';
import { assignmentsRepo } from './server/db/repositories/assignments.repository';
import { credentialsRepo } from './server/db/repositories/credentials.repository';
import {
  sanitizeAndPersistImage,
  sanitizeAndPersistImageWithMeta,
  sanitizeAndPersistImages,
  getMediaStorageStatus,
  validateImageBuffer,
  isValidPermanentImageUrl,
  normalizeAndValidateGalleryUrls,
  MAX_SINGLE_UPLOAD_BYTES,
  MAX_GALLERY_ITEMS,
  ALLOWED_UPLOAD_FORMATS
} from './server/utils/mediaStorage';
import { createServerlessRateLimiter, getRateLimiterBackendInfo } from './server/utils/rateLimiter';
import { CANONICAL_ROLES, type RolePermissions } from './src/utils/rbac';
import { articlesRepo } from './server/db/repositories/articles.repository';
import { handleSitemapRequest, invalidateSitemapCache } from './server/seo/sitemap';
import { createBlogSeoHandlers, invalidateBlogPrerenderCache } from './server/seo/blogSeo';
import { createStaticPagesSeoHandlers, SUPPORTED_STATIC_PAGE_PATHS } from './server/seo/staticPagesSeo';
import { BLOG_POSTS } from './src/blogData';
import { REVIEWS } from './src/data';
import { promoCodesRepo, normalizePromoCode } from './server/db/repositories/promoCodes.repository';
import { servicePricingRepo } from './server/db/repositories/servicePricing.repository';
import { exchangeRatesRepo } from './server/db/repositories/exchangeRates.repository';
import {
  buildExchangeRateSnapshot,
  convertFromIDR,
  normalizeSupportedCurrency,
  normalizeSupportedLanguage,
  type SupportedCurrency,
  type SupportedLanguage,
} from './src/utils/exchangeRates';
import { calculatePrivateTourPricing, calculateShareTourPricing, calculateMixedPrivateTourPricing, calculateMixedShareTourPricing } from './src/utils/pricingUtils';
import {
  buildPublicServicePricing,
  calculateServicePricing,
  detectVehicleCapacityConflicts,
  generatePricingSimulation,
  validatePricingConfig,
  validateTourForPublishing,
  type ServicePricingConfig
} from './src/utils/servicePricingEngine';
import { gatheringRepo } from './server/db/gatheringRepo';
import { getGoogleReviews } from './server/googleReviews';
import { createAdminServicesRouter } from './server/routes/adminServices.routes';
import { createPricingAvailabilityRouter } from './server/routes/pricingAvailability.routes';
import { pricingAvailabilityRepo } from './server/db/repositories/pricingAvailability.repository';
import {
  applySeasonalPriceToMixedQuote,
  getTodayJakartaISO,
  normalizeJakartaDate,
  type InventoryProductType
} from './src/utils/seasonalPricingEngine';
import { executeRestoreBromoTour } from './server/db/migrations/restoreBromoTour';
import { executeProvisionTsBromoTour } from './server/db/migrations/provisionTsBromoTour';
import {
  CLEAN_CONFIRMATION_PHRASE,
  CLEAN_NO_BACKUP_CONFIRMATION_PHRASE,
  PRODUCTION_TARGET_DB,
  auditTourCatalog,
  createTourCatalogBackup,
  executeCleanTourCatalog,
  executeCleanTourCatalogNoBackup,
} from './server/db/migrations/cleanTourCatalog';

// Ensure any Google AI Studio container settings are loaded
if (fs.existsSync('/app/.dev.env.json')) {
  try {
    const devEnv = JSON.parse(fs.readFileSync('/app/.dev.env.json', 'utf8'));
    for (const [key, value] of Object.entries(devEnv)) {
      if (!process.env[key] && typeof value === 'string') {
        process.env[key] = value;
      }
    }
  } catch (e) {}
}

// AI Studio Dev Server must run on port 3000, production environments (e.g. Cloud Run) inject PORT
const PORT = Number(process.env.PORT) || 3000;

// Helper to determine the actual project root directory safely across environments (AI Studio, PM2, Passenger, Hostinger)
function resolveProjectRoot(): string {
  if (process.env.PROJECT_ROOT && fs.existsSync(process.env.PROJECT_ROOT)) {
    return path.resolve(process.env.PROJECT_ROOT);
  }
  if (fs.existsSync(path.join(process.cwd(), 'data', 'db.json')) || fs.existsSync(path.join(process.cwd(), 'package.json'))) {
    return process.cwd();
  }
  if (typeof __dirname !== 'undefined') {
    const parentDir = path.resolve(__dirname, '..');
    if (fs.existsSync(path.join(parentDir, 'data', 'db.json')) || fs.existsSync(path.join(parentDir, 'package.json'))) {
      return parentDir;
    }
    if (fs.existsSync(path.join(__dirname, 'data', 'db.json')) || fs.existsSync(path.join(__dirname, 'package.json'))) {
      return __dirname;
    }
  }
  const candidateDirs = ['/app/applet', '/app', process.cwd()];
  for (const cand of candidateDirs) {
    if (fs.existsSync(path.join(cand, 'data', 'db.json')) || fs.existsSync(path.join(cand, 'package.json'))) {
      return cand;
    }
  }
  return process.cwd();
}

const PROJECT_ROOT = resolveProjectRoot();

async function logPersistenceDiagnostics(): Promise<void> {
  try {
    const health = await checkMongoHealth();
    console.log(`[Persistence Engine] Active Database: ${health.engineDetails} | Environment: ${health.environment}`);
  } catch (err: any) {
    console.error(`[Persistence Engine Error] Could not connect to MongoDB Atlas:`, sanitizeMongoError(err).message);
  }
}

// Concurrency: Process-level critical section / mutex for booking creation & bulk writes
class AsyncMutex {
  private queue: Array<() => void> = [];
  private locked: boolean = false;

  async acquire(): Promise<() => void> {
    return new Promise((resolve) => {
      const release = () => {
        if (this.queue.length > 0) {
          const next = this.queue.shift()!;
          next();
        } else {
          this.locked = false;
        }
      };

      if (!this.locked) {
        this.locked = true;
        resolve(release);
      } else {
        this.queue.push(() => resolve(release));
      }
    });
  }

  async runExclusive<T>(callback: () => Promise<T> | T): Promise<T> {
    const release = await this.acquire();
    try {
      return await callback();
    } finally {
      release();
    }
  }
}

const bookingMutex = new AsyncMutex();
const bulkImportMutex = new AsyncMutex();
const catalogMutex = new AsyncMutex();

// -------------------------------------------------------------
// Safe Public Data Projections for Public API Endpoints
// Strips sensitive/internal fields (margins, operational notes, costs)
// -------------------------------------------------------------
function projectPublicTrip(trip: any) {
  if (!trip || typeof trip !== 'object') return trip;
  const {
    adminNotes,
    internalNotes,
    profitMargin,
    markupFormula,
    costBreakdown,
    supplierPrice,
    supplierCost,
    privatePricingRules,
    providerSecrets,
    credentials,
    pricingConfig,
    ...publicTrip
  } = trip;
  if (pricingConfig && typeof pricingConfig === 'object' && pricingConfig.method && !pricingConfig.isPricingDraft) {
    return {
      ...publicTrip,
      publicPricing: buildPublicServicePricing(pricingConfig)
    };
  }
  return publicTrip;
}

function projectPublicBatch(batch: any) {
  if (!batch || typeof batch !== 'object') return batch;
  const {
    adminNotes,
    internalNotes,
    costBreakdown,
    supplierCost,
    supplierPrice,
    profitMargin,
    ...publicBatch
  } = batch;
  return publicBatch;
}

function projectPublicMainTour(tour: any) {
  if (!tour || typeof tour !== 'object') return tour;
  const {
    adminNotes,
    internalNotes,
    profitMargin,
    markupFormula,
    costBreakdown,
    supplierPrice,
    supplierCost,
    privatePricingRules,
    providerSecrets,
    credentials,
    pricingConfig,
    ...publicTour
  } = tour;
  if (pricingConfig && typeof pricingConfig === 'object' && pricingConfig.method && !pricingConfig.isPricingDraft) {
    return {
      ...publicTour,
      publicPricing: buildPublicServicePricing(pricingConfig)
    };
  }
  return publicTour;
}

// Helper to generate a unique booking code: SJ-[6 RANDOM ALPHANUMERIC CHARACTERS]
function generateUniqueBookingCode(existingCodes: string[]): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let attempt = 0;

  while (attempt < 1000) {
    let code = 'SJ-';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    const exists = existingCodes.some(c => c.toUpperCase() === code.toUpperCase());
    if (!exists) {
      return code;
    }

    attempt++;
  }

  return 'SJ-' + Math.random().toString(36).substring(2, 8).toUpperCase();
}

// Helper to generate a unique Open Trip / Share Tour booking code: SJ-OT-[6 RANDOM ALPHANUMERIC CHARACTERS]
function generateUniqueOpenTripBookingCode(existingCodes: string[]): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let attempt = 0;

  while (attempt < 1000) {
    let code = 'SJ-OT-';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    const exists = existingCodes.some(c => c.toUpperCase() === code.toUpperCase());
    if (!exists) {
      return code;
    }

    attempt++;
  }

  return 'SJ-OT-' + Math.random().toString(36).substring(2, 8).toUpperCase();
}

// Security: Customer input HTML escaping to prevent Stored XSS
function sanitizeHtml(str: any): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Security: Public-safe masking of customer name (e.g. "Budi Santoso" -> "B**i S*****o")
function maskName(name: string): string {
  if (!name || typeof name !== 'string') return '';
  return name.trim().split(/\s+/).map(part => {
    if (part.length <= 1) return '*';
    if (part.length === 2) return part[0] + '*';
    return part[0] + '*'.repeat(part.length - 2) + part[part.length - 1];
  }).join(' ');
}

// Security: Collision-safe entity ID generation
function generateEntityId(prefix: string): string {
  const rand = crypto.randomBytes(6).toString('hex');
  return `${prefix}-${Date.now()}-${rand}`;
}

// Security: Strict calendar date validation (prevents rollover like 2026-02-31)
function isValidCalendarDate(dateStr: string): boolean {
  if (!dateStr || typeof dateStr !== 'string') return false;
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parts = trimmed.split('-');
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return false;
  if (year < 1970 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

// -------------------------------------------------------------
// Helper: Extract & Normalize Date string (YYYY-MM-DD) from Booking Entity
// -------------------------------------------------------------
function extractBookingDate(b: any): string {
  const raw = b.departureDate || b.details?.departureDate || b.details?.date || b.bookingDate || '';
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) {
    return match[1];
  }
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return trimmed;
}

// -------------------------------------------------------------
// Helper: Match Booking Entity to Service Type ('tour' | 'airport' | 'taxi' | 'rental')
// Excludes shared open-trip batches which use independent batch seat quotas
// -------------------------------------------------------------
function matchesServiceType(b: any, targetService: 'tour' | 'airport' | 'taxi' | 'rental'): boolean {
  const isShared = b.bookingType === 'shared' || b.tourBookingType === 'shared' || b.serviceType === 'shared' || Boolean(b.batchId);
  if (isShared) {
    return false;
  }

  const sType = String(b.serviceType || b.type || '').trim().toLowerCase();
  const sName = String(b.serviceName || b.tripTitle || '').trim().toLowerCase();

  if (targetService === 'rental') {
    return sType === 'rental' || sType === 'car-rental' || sName.includes('rental') || Boolean(b.details?.vehicleId);
  }
  if (targetService === 'airport') {
    return sType === 'airport' || sName.includes('airport transfer') || Boolean(b.details?.flightNumber || b.details?.airport);
  }
  if (targetService === 'taxi') {
    return sType === 'taxi' || sName.includes('taxi');
  }
  if (targetService === 'tour') {
    return (sType === 'tour' || sType === 'private-tour' || sName.includes('tour') || sName.includes('trip') || (!sType && !sName.includes('rental') && !sName.includes('airport') && !sName.includes('taxi'))) && !isShared;
  }
  return false;
}

// -------------------------------------------------------------
// Security: Persistent Admin Session Store (Survives Cold Starts & Restarts)
// Authoritative single source of truth: sessionsRepo in Relational SQL Database
// Signed with deterministic SESSION_SECRET + backed by SQL revocation table
// -------------------------------------------------------------

const ADMIN_SESSION_COOKIE_NAME = 'sj_admin_session';
const SESSION_CACHE_TTL_MS = 15_000;

const activeAdminTokens = new Set<string>();
const verifiedSessionCache = new Map<string, { role: string; email: string; expiresAtMs: number; cachedAtMs: number }>();

function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function signAdminSessionToken(): string {
  const secret = getSessionSecret();
  const nonce = crypto.randomBytes(24).toString('hex');
  if (!secret) {
    // Only reachable if Vercel production lacks SESSION_SECRET
    throw new Error('SESSION_SECRET is required in production environment.');
  }
  const sig = crypto.createHmac('sha256', secret).update(nonce).digest('hex').slice(0, 32);
  // 24*2 + 1 + 32 = 81 chars (fits comfortably within admin_sessions.token VARCHAR(128))
  return `sj1.${nonce}.${sig}`;
}

function verifySignedTokenFormat(token: string): boolean {
  if (!token || !token.startsWith('sj1.')) return true; // Legacy hex tokens verified via SQL directly
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const secret = getSessionSecret();
  if (!secret) return false;
  const expectedSig = crypto.createHmac('sha256', secret).update(parts[1]).digest('hex').slice(0, 32);
  const bufA = Buffer.from(parts[2], 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function buildAdminCookieHeader(token: string, req: express.Request, maxAgeSec: number): string {
  const isHttps =
    req.secure ||
    String(req.headers['x-forwarded-proto'] || '').toLowerCase().includes('https') ||
    isProductionRuntime();
  const parts = [
    `${ADMIN_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function extractAdminCredential(req: express.Request): {
  token: string;
  source: 'bearer' | 'cookie' | 'none';
} {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.substring(7).trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = (cookies[ADMIN_SESSION_COOKIE_NAME] || '').trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: '', source: 'none' };
}

async function syncAdminSessionsFromDB(): Promise<void> {
  try {
    const pruned = await sessionsRepo.pruneExpiredSessions();
    const sessions = await sessionsRepo.getAllActive();
    activeAdminTokens.clear();
    verifiedSessionCache.clear();
    const nowMs = Date.now();
    for (const s of sessions) {
      activeAdminTokens.add(s.token);
      verifiedSessionCache.set(s.token, {
        role: s.role || 'Super Administrator',
        email: s.email || 'admin',
        expiresAtMs: new Date(s.expiresAt).getTime(),
        cachedAtMs: nowMs,
      });
    }
    console.log(
      `[Auth] Loaded ${activeAdminTokens.size} active admin session(s) from SQL database${pruned > 0 ? ` (pruned ${pruned} expired)` : ''}.`
    );
  } catch (err) {
    console.error('Error reading admin sessions from SQL:', err);
  }
}

async function saveAdminSession(token: string, role = 'Super Administrator', email = 'admin'): Promise<void> {
  activeAdminTokens.add(token);
  verifiedSessionCache.set(token, {
    role,
    email,
    expiresAtMs: Date.now() + 24 * 60 * 60 * 1000,
    cachedAtMs: Date.now(),
  });
  await sessionsRepo.pruneExpiredSessions().catch(() => {});
  await sessionsRepo.createSession(token, email, role, 24);
}

async function removeAdminSession(token: string): Promise<void> {
  activeAdminTokens.delete(token);
  verifiedSessionCache.delete(token);
  await sessionsRepo.deleteSession(token);
}

function isSessionValid(token: string): boolean {
  if (!token) return false;
  if (!verifySignedTokenFormat(token)) return false;
  const cached = verifiedSessionCache.get(token);
  if (cached && cached.expiresAtMs > Date.now() && Date.now() - cached.cachedAtMs < SESSION_CACHE_TTL_MS) {
    return true;
  }
  return activeAdminTokens.has(token);
}

async function verifySessionAuthoritative(token: string): Promise<{ valid: boolean; role?: string; email?: string }> {
  if (!token || !verifySignedTokenFormat(token)) {
    return { valid: false };
  }

  const now = Date.now();
  const cached = verifiedSessionCache.get(token);
  if (cached && cached.expiresAtMs > now && now - cached.cachedAtMs < SESSION_CACHE_TTL_MS) {
    return { valid: true, role: cached.role, email: cached.email };
  }

  try {
    const session = await sessionsRepo.getSession(token);
    if (!session) {
      activeAdminTokens.delete(token);
      verifiedSessionCache.delete(token);
      return { valid: false };
    }
    const expiresAtMs = new Date(session.expiresAt).getTime();
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) {
      activeAdminTokens.delete(token);
      verifiedSessionCache.delete(token);
      return { valid: false };
    }
    activeAdminTokens.add(token);
    verifiedSessionCache.set(token, {
      role: session.role || 'Super Administrator',
      email: session.email || 'admin',
      expiresAtMs,
      cachedAtMs: now,
    });
    return { valid: true, role: session.role, email: session.email };
  } catch (err) {
    console.error('[Auth] Error verifying session against SQL database:', err);
    return { valid: false };
  }
}

const app = express();

// Trust reverse proxy headers (Vercel Edge / Cloud Run / Nginx) for accurate req.ip, req.secure & protocol
app.set('trust proxy', 1);

function getAllowedCorsOrigins(): string[] {
  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const vercelOrigin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.trim()}` : '';
  const vercelBranchOrigin = process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL.trim()}` : '';

  return [
    process.env.PRODUCTION_URL?.trim().replace(/\/+$/, ''),
    process.env.PUBLIC_URL?.trim().replace(/\/+$/, ''),
    'https://smartjourney.id',
    'https://www.smartjourney.id',
    'https://smartjourney.co.id',
    'https://www.smartjourney.co.id',
    vercelOrigin,
    vercelBranchOrigin,
    ...extraOrigins,
  ].filter(Boolean) as string[];
}

// Security Headers & CORS Middleware
app.use((req, res, next) => {
  const allowedOrigins = getAllowedCorsOrigins();
  const origin = req.headers.origin;
  const isDev = !isProductionRuntime();
  const isLocalOrigin = Boolean(origin && (origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1')));

  if (origin && (allowedOrigins.includes(origin.replace(/\/+$/, '')) || (isDev && isLocalOrigin) || isDev)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Credentials', 'true');
    res.header('Vary', 'Origin');
  }

  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.header(
    'Access-Control-Allow-Headers',
    'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Secret-Key, X-Webhook-Secret, X-Admin-Role, X-Role, X-ArtoPay-Signature'
  );
  res.header('X-Content-Type-Options', 'nosniff');
  res.header('X-XSS-Protection', '1; mode=block');
  res.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }

  next();
});

app.use(
  express.json({
    limit: '20mb',
    verify: (req, _res, buf) => {
      // Preserve exact raw request body for HMAC-SHA256 webhook signature verification
      if (buf && buf.length > 0) {
        (req as any).rawBody = buf.toString('utf8');
      }
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Serverless cold-start session hydration middleware:
// Ensures SQL-backed admin sessions (via Bearer or HttpOnly cookie) are verified authoritatively
// on every request BEFORE any route handler invokes synchronous checkIsAdmin(req) or requireAdminAuth.
app.use(async (req, _res, next) => {
  const cred = extractAdminCredential(req);
  if (cred.source === 'none') {
    return next();
  }

  // CSRF check for cookie-only mutating requests
  if (cred.source === 'cookie' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    const origin = (req.headers.origin || '').trim().replace(/\/+$/, '');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
    const allowedOrigins = getAllowedCorsOrigins();
    const originMatchesHost = origin && host && (origin === `https://${host}` || origin === `http://${host}`);
    const originAllowed = !origin || originMatchesHost || allowedOrigins.includes(origin) || Boolean(req.headers['x-requested-with']);
    if (!originAllowed) {
      return next(); // Do not hydrate session on cross-site forged cookie mutation
    }
  }

  if (cred.token) {
    const verified = await verifySessionAuthoritative(cred.token);
    if (verified.valid) {
      (req as any)._verifiedAdminSession = { ...verified, token: cred.token, source: cred.source };
    }
  }

  return next();
});

// Dedicated error handler for body-parser (e.g. 413 Payload Too Large)
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && (err.status === 413 || err.statusCode === 413 || err.type === 'entity.too.large')) {
    return res.status(413).json({
      error: 'Data paket tour terlalu besar untuk dikirim ke server. Batas maksimum adalah 20MB. Harap kompres atau kurangi ukuran foto galeri sebelum menyimpan.',
      code: 'PAYLOAD_TOO_LARGE'
    });
  }
  next(err);
});

// -------------------------------------------------------------
// Security: Serverless-Ready Rate Limiter (Isolated Buckets)
// Uses Upstash Redis REST globally when configured, isolated memory fallback otherwise
// -------------------------------------------------------------

const isProdEnv = isProductionRuntime();
const loginLimiter = createServerlessRateLimiter('admin-login', isProdEnv ? 15 : 200, 15 * 60 * 1000); // Strict 15/15m in production, separate dev/preview bucket
const reviewsLimiter = createServerlessRateLimiter('public-reviews', isProdEnv ? 15 : 60, 15 * 60 * 1000); // Isolated bucket from admin login
const paymentLimiter = createServerlessRateLimiter('payment-intent', 25, 15 * 60 * 1000); // Strict 25 attempts per 15 min in isolated bucket

// -------------------------------------------------------------
// Security: Admin Authentication Middleware (Strict Session Auth)
// Authoritative Admin Session Storage in MongoDB (sessionsRepo)
// -------------------------------------------------------------

function checkIsAdmin(req: express.Request): boolean {
  if ((req as any)._verifiedAdminSession?.valid) {
    return true;
  }
  const cred = extractAdminCredential(req);
  if (cred.token && isSessionValid(cred.token)) {
    return true;
  }
  return false;
}

async function requireAdminAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (checkIsAdmin(req)) {
    return next();
  }

  const cred = extractAdminCredential(req);
  if (cred.token) {
    const verified = await verifySessionAuthoritative(cred.token);
    if (verified.valid) {
      (req as any)._verifiedAdminSession = { ...verified, token: cred.token, source: cred.source };
      return next();
    }
  }

  if (cred.source === 'none') {
    return res.status(401).json({ error: 'Akses ditolak: Membutuhkan Token Autentikasi Admin yang valid.' });
  }

  return res.status(401).json({ error: 'Akses ditolak: Token Autentikasi Admin tidak valid atau telah kedaluwarsa.' });
}

// -------------------------------------------------------------
// Security: Role-Based Access Control (RBAC) Permission Middleware
// Authoritative backend permission enforcement based on canonical roles in src/utils/rbac.ts
// -------------------------------------------------------------

export type PermissionKey = keyof RolePermissions['permissions'];

function normalizeRoleName(rawRole?: string | null): string {
  if (!rawRole) return 'Super Administrator';
  const trimmed = rawRole.trim().toLowerCase();

  for (const r of CANONICAL_ROLES) {
    if (r.role.toLowerCase() === trimmed) {
      return r.role;
    }
  }

  // Handle common aliases & slugs
  if (['superadmin', 'super-admin', 'super_administrator', 'admin', 'administrator', 'central'].includes(trimmed)) {
    return 'Super Administrator';
  }
  if (['operations', 'operations manager', 'operations-manager', 'operations_manager', 'ops', 'logistics'].includes(trimmed)) {
    return 'Operations Manager';
  }
  if (['finance', 'finance officer', 'finance-officer', 'finance_officer', 'finance & tax', 'accounting'].includes(trimmed)) {
    return 'Finance Officer';
  }
  if (['cs', 'customer-service', 'customer_service', 'customer service support', 'support', 'guest-relations'].includes(trimmed)) {
    return 'Customer Service Support';
  }
  if (['marketing', 'marketing executive', 'marketing-executive', 'marketing_executive', 'growth', 'cms'].includes(trimmed)) {
    return 'Marketing Executive';
  }

  return rawRole.trim();
}

async function resolveAdminRole(req: express.Request): Promise<{ role: string; permissions: RolePermissions['permissions']; isValid: boolean }> {
  // 1. Always determine authoritative role strictly from the server-side verified session first
  let sessionRole = (req as any)._verifiedAdminSession?.role as string | undefined;
  if (!sessionRole) {
    const cred = extractAdminCredential(req);
    if (cred.token) {
      try {
        const session = await sessionsRepo.getSession(cred.token);
        if (session && session.role) {
          sessionRole = session.role;
        }
      } catch (e: any) {
        console.error('[Auth] Error fetching session role:', sanitizeMongoError(e).message);
      }
    }
  }

  const normalizedSessionRole = normalizeRoleName(sessionRole || 'Super Administrator');
  const sessionMatched =
    CANONICAL_ROLES.find(r => r.role.toLowerCase() === normalizedSessionRole.toLowerCase()) ||
    CANONICAL_ROLES[0];

  // 2. Allow X-Admin-Role / X-Role header ONLY for Super Administrator staff-view simulation
  //    (a non-Super Administrator session can NEVER escalate privileges via request headers)
  const headerRole = (req.headers['x-admin-role'] || req.headers['x-role']) as string | undefined;
  if (
    sessionMatched.role === 'Super Administrator' &&
    headerRole &&
    typeof headerRole === 'string' &&
    headerRole.trim().length > 0
  ) {
    const normalizedHeader = normalizeRoleName(headerRole);
    const matchedHeader = CANONICAL_ROLES.find(r => r.role.toLowerCase() === normalizedHeader.toLowerCase());
    if (matchedHeader) {
      return { role: matchedHeader.role, permissions: matchedHeader.permissions, isValid: true };
    }
    return {
      role: headerRole.trim(),
      permissions: {
        manageBookings: false,
        manageTours: false,
        manageFleet: false,
        manageFinance: false,
        manageSettings: false,
        manageCMS: false
      },
      isValid: false
    };
  }

  return {
    role: sessionMatched.role,
    permissions: sessionMatched.permissions,
    isValid: true
  };
}

function requirePermission(requiredPermission: PermissionKey | PermissionKey[]) {
  const permissionsList = Array.isArray(requiredPermission) ? requiredPermission : [requiredPermission];

  return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    // 1. Authenticate admin first (returns HTTP 401 if unauthenticated)
    if (!checkIsAdmin(req)) {
      const cred = extractAdminCredential(req);
      if (cred.token) {
        const verified = await verifySessionAuthoritative(cred.token);
        if (verified.valid) {
          (req as any)._verifiedAdminSession = { ...verified, token: cred.token, source: cred.source };
        }
      }
    }

    if (!checkIsAdmin(req)) {
      const cred = extractAdminCredential(req);
      if (cred.source === 'none') {
        return res.status(401).json({ error: 'Akses ditolak: Membutuhkan Token Autentikasi Admin yang valid.' });
      }
      return res.status(401).json({ error: 'Akses ditolak: Token Autentikasi Admin tidak valid atau telah kedaluwarsa.' });
    }

    // 2. Resolve Role & Permissions
    const roleInfo = await resolveAdminRole(req);
    (req as any).adminRole = roleInfo.role;
    (req as any).adminPermissions = roleInfo.permissions;

    // Super Administrator always has full access to all endpoints
    if (roleInfo.role === 'Super Administrator') {
      return next();
    }

    // Check required permission (at least one permission from permissionsList must be granted)
    const hasAccess = permissionsList.some(p => Boolean(roleInfo.permissions[p]));
    if (!hasAccess) {
      return res.status(403).json({
        error: `Akses ditolak (HTTP 403 Forbidden): Peran "${roleInfo.role}" tidak memiliki izin [${permissionsList.join(' / ')}] untuk mengakses endpoint ini.`,
        code: 'FORBIDDEN_INSUFFICIENT_ROLE',
        role: roleInfo.role,
        requiredPermission: permissionsList.length === 1 ? permissionsList[0] : permissionsList
      });
    }

    next();
  };
}

// -------------------------------------------------------------
// Unique Payment Code Generator (1-99) - Authoritative SQL Backend Logic
// -------------------------------------------------------------

async function generateUniquePaymentCodeAsync(): Promise<number> {
  try {
    const activePendingUniqueCodes = await bookingsRepo.getActivePendingUniqueCodes();
    const available: number[] = [];
    for (let i = 1; i <= 99; i++) {
      if (!activePendingUniqueCodes.has(i)) {
        available.push(i);
      }
    }
    if (available.length > 0) {
      const idx = Math.floor(Math.random() * available.length);
      return available[idx];
    }
    return -1;
  } catch (err) {
    console.error('Error generating unique payment code from SQL:', err);
    return Math.floor(Math.random() * 99) + 1;
  }
}

function generateUniquePaymentCode(bookings: any[] = []): number {
  const now = Date.now();
  const PAYMENT_WINDOW_MS = 2 * 60 * 60 * 1000;
  const activePendingUniqueCodes = new Set<number>();

  for (const b of bookings) {
    const pStatus = (b.paymentStatus || '').trim().toLowerCase();
    const bStatus = (b.status || '').trim().toLowerCase();
    const isPending = pStatus === 'pending' || pStatus === 'pending payment' || pStatus === 'unpaid';
    const isNotTerminated = !['cancelled', 'canceled', 'rejected', 'failed', 'expired'].includes(bStatus);
    const createdAtMs = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    const isExpiredByTime = createdAtMs > 0 && (now - createdAtMs > PAYMENT_WINDOW_MS);

    if (b.uniqueCode && isPending && isNotTerminated && !isExpiredByTime) {
      activePendingUniqueCodes.add(Number(b.uniqueCode));
    }
  }

  const available: number[] = [];
  for (let i = 1; i <= 99; i++) {
    if (!activePendingUniqueCodes.has(i)) {
      available.push(i);
    }
  }

  if (available.length > 0) {
    const idx = Math.floor(Math.random() * available.length);
    return available[idx];
  }

  return -1;
}

// -------------------------------------------------------------
// System Health Check Endpoint
// -------------------------------------------------------------

app.get('/api/health', async (_req, res) => {
  try {
    const health = await checkMongoHealth();
    res.json({
      application: 'ok',
      database: 'connected',
      engine: health.engine,
      databaseName: health.databaseName,
      engineDetails: health.engineDetails,
      runtime: isVercelRuntime() ? 'vercel-serverless' : 'node-server',
      rateLimiter: getRateLimiterBackendInfo(),
      mediaStorage: getMediaStorageStatus(),
      timestamp: new Date().toISOString(),
      uptime: Math.floor(process.uptime()),
      environment: health.environment
    });
  } catch (err: any) {
    res.status(503).json({
      application: 'ok',
      database: 'disconnected',
      engine: 'mongodb',
      environment: getAppEnvironment(),
      error: sanitizeMongoError(err).message || 'MongoDB Atlas connection error'
    });
  }
});

// -------------------------------------------------------------
// Service Visibility & Feature Flags Endpoint (Customer Display Flags)
// -------------------------------------------------------------
app.get('/api/service-visibility', (req, res) => {
  res.json({
    tours: true,
    shareTour: true,
    airport: true,
    taxi: true,
    carRental: true,
  });
});

// -------------------------------------------------------------
// SEO Crawlers Endpoints: Robots.txt & Dynamic Sitemap.xml
// -------------------------------------------------------------

app.get('/robots.txt', (req, res) => {
  res.type('text/plain');
  res.send(`User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/

Sitemap: https://smartjourney.id/sitemap.xml
`);
});

// Dynamic XML Sitemap (combines static routes and all published articles)
app.get('/sitemap.xml', handleSitemapRequest);

// -------------------------------------------------------------
// EVENT & GATHERING REST ENDPOINTS (ENTERPRISE PERSISTENT DATA LAYER)
// Authoritative SQL Single Source of Truth for Gathering Packages, Requests & Quotations
// -------------------------------------------------------------

// --- PACKAGES ---
// 1. GET /api/gathering/packages (Public / Admin)
app.get('/api/gathering/packages', async (req, res) => {
  try {
    const isAdmin = checkIsAdmin(req);
    const includeAll = isAdmin && req.query.all === 'true';
    const packages = await gatheringRepo.getPackages(includeAll);
    res.json(packages);
  } catch (error: any) {
    console.error('Error fetching gathering packages:', error);
    res.status(500).json({ error: 'Gagal mengambil data paket gathering dari server.' });
  }
});

// 2. GET /api/gathering/packages/:id (Public)
app.get('/api/gathering/packages/:id', async (req, res) => {
  try {
    const pkg = await gatheringRepo.getPackageById(req.params.id);
    if (!pkg) {
      return res.status(404).json({ error: 'Paket gathering tidak ditemukan.' });
    }
    res.json(pkg);
  } catch (error: any) {
    console.error('Error fetching gathering package by id:', error);
    res.status(500).json({ error: 'Gagal mengambil detail paket gathering dari server.' });
  }
});

// 3. POST /api/gathering/packages [Admin]
app.post('/api/gathering/packages', requireAdminAuth, async (req, res) => {
  try {
    const created = await gatheringRepo.createPackage(req.body);
    res.status(201).json(created);
  } catch (error: any) {
    console.error('Error creating gathering package:', error);
    res.status(500).json({ error: error.message || 'Gagal membuat paket gathering.' });
  }
});

// 4. PUT /api/gathering/packages/:id [Admin]
app.put('/api/gathering/packages/:id', requireAdminAuth, async (req, res) => {
  try {
    const updated = await gatheringRepo.updatePackage(req.params.id, req.body);
    if (!updated) {
      return res.status(404).json({ error: 'Paket gathering tidak ditemukan.' });
    }
    res.json(updated);
  } catch (error: any) {
    console.error('Error updating gathering package:', error);
    res.status(500).json({ error: error.message || 'Gagal memperbarui paket gathering.' });
  }
});

// 5. DELETE /api/gathering/packages/:id [Admin]
app.delete('/api/gathering/packages/:id', requireAdminAuth, async (req, res) => {
  try {
    const success = await gatheringRepo.deletePackage(req.params.id);
    res.json({ success, message: 'Paket gathering berhasil diarsipkan.' });
  } catch (error: any) {
    console.error('Error deleting gathering package:', error);
    res.status(500).json({ error: error.message || 'Gagal mengarsipkan paket gathering.' });
  }
});

// 6. POST /api/gathering/packages/:id/publish [Admin]
app.post('/api/gathering/packages/:id/publish', requireAdminAuth, async (req, res) => {
  try {
    const success = await gatheringRepo.togglePublishPackage(req.params.id);
    res.json({ success });
  } catch (error: any) {
    console.error('Error toggling publish gathering package:', error);
    res.status(500).json({ error: error.message || 'Gagal mengubah status publish paket gathering.' });
  }
});

// 7. POST /api/gathering/packages/:id/archive [Admin]
app.post('/api/gathering/packages/:id/archive', requireAdminAuth, async (req, res) => {
  try {
    const success = await gatheringRepo.archivePackage(req.params.id);
    res.json({ success });
  } catch (error: any) {
    console.error('Error archiving gathering package:', error);
    res.status(500).json({ error: error.message || 'Gagal mengarsipkan paket gathering.' });
  }
});

// --- REQUESTS ---
// 8. POST /api/gathering/requests [Public Customer]
app.post('/api/gathering/requests', async (req, res) => {
  try {
    const payload = req.body || {};
    const customerName = (payload.customerName || payload.picName || '').trim();
    const whatsapp = (payload.whatsapp || '').trim();
    const email = (payload.email || '').trim();
    const packageId = (payload.packageId || '').trim();

    if (!customerName || !whatsapp || !email || !packageId) {
      return res.status(400).json({ error: 'Nama PIC, nomor WhatsApp, email, dan ID Paket wajib diisi.' });
    }

    const created = await gatheringRepo.createRequest(payload);
    res.status(201).json(created);
  } catch (error: any) {
    console.error('Error creating gathering request:', error);
    res.status(500).json({ error: error.message || 'Gagal mengirim permintaan penawaran.' });
  }
});

// 9. GET /api/gathering/requests [Admin]
app.get('/api/gathering/requests', requireAdminAuth, async (req, res) => {
  try {
    const requests = await gatheringRepo.getRequests();
    res.json(requests);
  } catch (error: any) {
    console.error('Error fetching gathering requests:', error);
    res.status(500).json({ error: 'Gagal mengambil daftar permintaan penawaran dari database.' });
  }
});

// 10. GET /api/gathering/requests/:id [Admin or Customer with Token]
app.get('/api/gathering/requests/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const isAdmin = checkIsAdmin(req);

    let request = await gatheringRepo.getRequestById(id);
    if (!request && token) {
      request = await gatheringRepo.getRequestByToken(token);
    }

    if (!request) {
      return res.status(404).json({ error: 'Permintaan penawaran tidak ditemukan.' });
    }

    // Access control: either admin, or token matches secureToken or request ID
    if (!isAdmin && (!token || (request.secureToken !== token && request.id !== token))) {
      return res.status(403).json({ error: 'Akses ditolak: Token verifikasi tidak cocok.' });
    }

    res.json(request);
  } catch (error: any) {
    console.error('Error fetching gathering request by id:', error);
    res.status(500).json({ error: 'Gagal mengambil detail permintaan penawaran.' });
  }
});

// 11. PUT /api/gathering/requests/:id/status [Admin]
app.put('/api/gathering/requests/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { status } = req.body;
    if (!status) {
      return res.status(400).json({ error: 'Status diperlukan.' });
    }
    const success = await gatheringRepo.updateRequestStatus(req.params.id, status);
    res.json({ success });
  } catch (error: any) {
    console.error('Error updating gathering request status:', error);
    res.status(500).json({ error: error.message || 'Gagal memperbarui status permintaan.' });
  }
});

// --- QUOTATIONS ---
// 12. POST /api/gathering/quotations [Admin]
app.post('/api/gathering/quotations', requireAdminAuth, async (req, res) => {
  try {
    const payload = req.body || {};
    if (!payload.requestId || !payload.packageId) {
      return res.status(400).json({ error: 'requestId dan packageId diperlukan untuk membuat quotation.' });
    }
    const created = await gatheringRepo.createQuotation(payload);
    res.status(201).json(created);
  } catch (error: any) {
    console.error('Error creating gathering quotation:', error);
    res.status(500).json({ error: error.message || 'Gagal membuat quotation.' });
  }
});

// 13. GET /api/gathering/quotations [Admin]
app.get('/api/gathering/quotations', requireAdminAuth, async (req, res) => {
  try {
    const quotations = await gatheringRepo.getQuotations();
    res.json(quotations);
  } catch (error: any) {
    console.error('Error fetching gathering quotations:', error);
    res.status(500).json({ error: 'Gagal mengambil daftar penawaran harga dari database.' });
  }
});

// 14. GET /api/gathering/quotations/:id [Admin or Customer with Token / Verification]
app.get('/api/gathering/quotations/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const isAdmin = checkIsAdmin(req);

    let quotation = await gatheringRepo.getQuotationById(id);
    if (!quotation && id) {
      quotation = await gatheringRepo.getQuotationByRequestId(id);
    }

    if (!quotation) {
      const maybeReq = await gatheringRepo.getRequestById(id);
      if (maybeReq) {
        if (!isAdmin && token && maybeReq.secureToken !== token && maybeReq.id !== token) {
          return res.status(403).json({ error: 'Akses ditolak: Token verifikasi tidak valid.' });
        }
        return res.status(200).json({
          isPendingRequest: true,
          request: maybeReq,
          message: 'Permintaan penawaran Anda sedang dalam tahap peninjauan dan penyusunan proposal oleh tim Smart Journey.'
        });
      }
      return res.status(404).json({ error: 'Quotation tidak ditemukan.' });
    }

    if (!isAdmin) {
      // Validate customer access via linked request token or quotation's own secureToken
      if (token) {
        const linkedReq = await gatheringRepo.getRequestById(quotation.requestId);
        const tokenMatch = (linkedReq && linkedReq.secureToken === token) || (quotation.secureToken && quotation.secureToken === token);
        if (!tokenMatch) {
          return res.status(403).json({ error: 'Akses ditolak: Token verifikasi tidak valid.' });
        }
      } else {
        return res.status(401).json({ error: 'Akses ditolak: Membutuhkan Token Akses Customer atau Sesi Admin.' });
      }

      // Do not expose internal admin notes or internal data to customer
      const sanitized = { ...quotation };
      delete (sanitized as any).adminNotes;
      return res.json(sanitized);
    }

    res.json(quotation);
  } catch (error: any) {
    console.error('Error fetching gathering quotation by id:', error);
    res.status(500).json({ error: 'Gagal mengambil detail quotation.' });
  }
});

// 15. PUT /api/gathering/quotations/:id [Admin] - Create Revision Version V2, V3...
app.put('/api/gathering/quotations/:id', requireAdminAuth, async (req, res) => {
  try {
    const updated = await gatheringRepo.createQuotationVersion(req.params.id, req.body);
    res.json(updated);
  } catch (error: any) {
    console.error('Error updating gathering quotation version:', error);
    res.status(500).json({ error: error.message || 'Gagal memperbarui versi quotation.' });
  }
});

// 16. POST /api/gathering/quotations/:id/versions [Admin]
app.post('/api/gathering/quotations/:id/versions', requireAdminAuth, async (req, res) => {
  try {
    const updated = await gatheringRepo.createQuotationVersion(req.params.id, req.body);
    res.json(updated);
  } catch (error: any) {
    console.error('Error creating gathering quotation version:', error);
    res.status(500).json({ error: error.message || 'Gagal membuat versi quotation baru.' });
  }
});

// 17. POST /api/gathering/quotations/:id/approve [Customer / Admin]
// Idempotent: creates canonical booking exactly once in bookingsRepo, links quotation & request
app.post('/api/gathering/quotations/:id/approve', async (req, res) => {
  return await bookingMutex.runExclusive(async () => {
    try {
      const id = req.params.id;
      const token = typeof req.query.token === 'string' ? req.query.token.trim() : (req.body?.token ? String(req.body.token).trim() : '');
      const isAdmin = checkIsAdmin(req);

      let quotation = await gatheringRepo.getQuotationById(id);
      if (!quotation && id) {
        quotation = await gatheringRepo.getQuotationByRequestId(id);
      }
      if (!quotation) {
        return res.status(404).json({ error: 'Quotation tidak ditemukan.' });
      }

      if (!isAdmin) {
        if (token) {
          const linkedReq = await gatheringRepo.getRequestById(quotation.requestId);
          const tokenMatch = (linkedReq && linkedReq.secureToken === token) || (quotation.secureToken && quotation.secureToken === token);
          if (!tokenMatch) {
            return res.status(403).json({ error: 'Akses ditolak: Token verifikasi tidak valid.' });
          }
        } else {
          return res.status(401).json({ error: 'Akses ditolak: Token verifikasi diperlukan.' });
        }
      }

      // Idempotency: Check if already approved and booking already exists
      if (quotation.bookingId) {
        const existingBooking = await bookingsRepo.getById(quotation.bookingId) || await bookingsRepo.getByCode(quotation.bookingId);
        if (existingBooking) {
          return res.json({
            success: true,
            alreadyApproved: true,
            booking: existingBooking,
            quotation,
            message: 'Quotation telah disetujui sebelumnya. Booking sudah aktif.'
          });
        }
      }

      // Extra idempotency check: query bookings table directly
      const allBookings = await bookingsRepo.getAll();
      const existingForQuo = allBookings.find(b => 
        b.gatheringQuotationId === quotation.id || 
        b.serviceId === quotation.id ||
        b.details?.quotationId === quotation.id
      );
      if (existingForQuo) {
        if (!quotation.bookingId) {
          await gatheringRepo.setQuotationBookingId(quotation.id, existingForQuo.id);
        }
        return res.json({
          success: true,
          alreadyApproved: true,
          booking: existingForQuo,
          quotation,
          message: 'Quotation telah disetujui sebelumnya. Booking sudah aktif.'
        });
      }

      if (quotation.status === 'REJECTED') {
        return res.status(400).json({ error: 'Quotation telah ditolak dan tidak dapat disetujui.' });
      }

      if (quotation.status === 'REVISION_REQUESTED') {
        return res.status(400).json({ error: 'Quotation sedang dalam proses revisi. Harap tunggu versi penawaran terbaru dari Admin.' });
      }

      // Create canonical booking in existing bookings database table
      const paxCount = quotation.participantCount || 60;
      const bookingCode = `SJ-GAT-${Date.now().toString().slice(-6)}`;
      const packageName = quotation.packageName || quotation.packageSnapshot?.packageName || 'Event & Gathering';
      const companyOrClient = quotation.companyName && quotation.companyName !== '-' ? quotation.companyName : quotation.customerName;

      const createdBooking = await bookingsRepo.create({
        id: bookingCode,
        bookingCode,
        serviceType: 'gathering',
        bookingType: 'gathering',
        tourBookingType: 'gathering',
        serviceId: quotation.id,
        gatheringRequestId: quotation.requestId,
        gatheringQuotationId: quotation.id,
        gatheringQuotationVersion: quotation.currentVersion || 1,
        serviceName: `${packageName} (${companyOrClient})`,
        customerName: `${quotation.customerName} (${companyOrClient})`,
        fullName: quotation.customerName,
        email: quotation.email,
        phone: quotation.whatsapp,
        participantsCount: paxCount,
        departureDate: quotation.eventDate,
        status: 'Confirmed',
        paymentStatus: 'Pending',
        totalPrice: Math.round((quotation.grandTotal || 0) / 16000),
        totalPriceIDR: quotation.grandTotal || 0,
        baseAmount: quotation.subtotal || quotation.grandTotal || 0,
        discount: quotation.discount || 0,
        currency: 'IDR',
        details: {
          quotationId: quotation.id,
          quotationNumber: quotation.quotationNumber,
          requestId: quotation.requestId,
          packageId: quotation.packageId,
          packageName,
          company: companyOrClient,
          date: quotation.eventDate,
          departureDate: quotation.eventDate,
          guests: paxCount,
          destination: quotation.packageSnapshot?.destination || packageName,
          notes: `Event & Gathering: ${packageName}. Quotation #${quotation.quotationNumber}. Catatan: ${quotation.notes || '-'}`
        }
      });

      // Mark quotation as APPROVED with linked booking ID in persistent database
      await gatheringRepo.setQuotationBookingId(quotation.id, createdBooking.id);
      const updatedQuotation = await gatheringRepo.getQuotationById(quotation.id);

      console.log(`[Gathering Approval] ✅ Quotation ${quotation.quotationNumber} approved. Booking ${createdBooking.id} created.`);

      res.json({
        success: true,
        booking: createdBooking,
        quotation: updatedQuotation,
        message: 'Quotation berhasil disetujui dan booking resmi telah dibuat.'
      });
    } catch (error: any) {
      console.error('Error approving gathering quotation:', error);
      res.status(500).json({ error: error.message || 'Gagal menyetujui quotation dan membuat booking.' });
    }
  });
});

// 18. POST /api/gathering/quotations/:id/revision [Customer / Admin]
app.post('/api/gathering/quotations/:id/revision', async (req, res) => {
  try {
    const id = req.params.id;
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : (req.body?.token ? String(req.body.token).trim() : '');
    const isAdmin = checkIsAdmin(req);

    const quotation = await gatheringRepo.getQuotationById(id);
    if (!quotation) {
      return res.status(404).json({ error: 'Quotation tidak ditemukan.' });
    }

    if (!isAdmin) {
      if (token) {
        const linkedReq = await gatheringRepo.getRequestById(quotation.requestId);
        const tokenMatch = linkedReq && linkedReq.secureToken === token;
        if (!tokenMatch && quotation.id !== token) {
          return res.status(403).json({ error: 'Akses ditolak: Token verifikasi tidak valid.' });
        }
      } else {
        return res.status(401).json({ error: 'Akses ditolak: Token verifikasi diperlukan.' });
      }
    }

    const revisionNotes = req.body?.revisionNotes || req.body?.notes || 'Customer mengajukan revisi penawaran.';
    const success = await gatheringRepo.requestRevision(id, revisionNotes);

    res.json({
      success,
      message: 'Permintaan revisi berhasil dikirim ke Admin Smart Journey.'
    });
  } catch (error: any) {
    console.error('Error requesting gathering revision:', error);
    res.status(500).json({ error: error.message || 'Gagal mengirim permintaan revisi.' });
  }
});

// -------------------------------------------------------------
// ARTICLES / BLOG REST ENDPOINTS (MEDIUM-01A DATA LAYER)
// Authoritative SQL Single Source of Truth for Blog & SEO Articles
// -------------------------------------------------------------

// 1. Public Endpoint: Get all published articles
app.get('/api/articles', async (req, res) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const destination = typeof req.query.destination === 'string' ? req.query.destination : undefined;
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
    const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined;

    const articles = await articlesRepo.getAll({
      publishedOnly: true,
      category,
      destination,
      limit,
      offset
    });
    res.json(articles);
  } catch (error) {
    console.error('Error fetching published articles from database:', error);
    res.status(500).json({ error: 'Gagal mengambil data artikel publik dari database server.' });
  }
});

// 2. Public Endpoint: Get single published article by slug
app.get('/api/articles/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    const article = await articlesRepo.getBySlug(slug, { publishedOnly: true });
    if (!article) {
      return res.status(404).json({ error: 'Artikel tidak ditemukan atau belum dipublikasikan.' });
    }
    res.json(article);
  } catch (error) {
    console.error(`Error fetching article by slug (${req.params.slug}) from database:`, error);
    res.status(500).json({ error: 'Gagal mengambil detail artikel dari database server.' });
  }
});

// 3. Admin Endpoint: Get all articles (all statuses) with RBAC manageCMS permission
app.get('/api/admin/articles', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const destination = typeof req.query.destination === 'string' ? req.query.destination : undefined;
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
    const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined;

    const articles = await articlesRepo.getAll({
      publishedOnly: false,
      status,
      category,
      destination,
      limit,
      offset
    });
    res.json(articles);
  } catch (error) {
    console.error('Error fetching admin articles from database:', error);
    res.status(500).json({ error: 'Gagal mengambil daftar artikel untuk admin portal.' });
  }
});

// 4. Admin Endpoint: Create new article
app.post('/api/admin/articles', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const { title, slug } = req.body || {};
    if (!title || typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'Judul artikel wajib diisi.' });
    }
    if (!slug || typeof slug !== 'string' || !slug.trim()) {
      return res.status(400).json({ error: 'Slug URL artikel wajib diisi.' });
    }

    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-');
    const existing = await articlesRepo.getBySlug(cleanSlug, { publishedOnly: false });
    if (existing) {
      return res.status(400).json({ error: `Slug "${cleanSlug}" sudah digunakan oleh artikel lain.` });
    }

    const articleData = {
      ...req.body,
      title: title.trim(),
      slug: cleanSlug,
      status: req.body.status || 'draft',
      createdAt: req.body.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const created = await articlesRepo.create(articleData);
    invalidateSitemapCache();
    invalidateBlogPrerenderCache(created.slug);
    res.status(201).json(created);
  } catch (error: any) {
    console.error('Error creating article in database:', error);
    res.status(500).json({ error: error.message || 'Gagal menyimpan artikel baru ke database server.' });
  }
});

// 5. Admin Endpoint: Update article (Save draft, publish, unpublish/archive, edit fields)
app.put('/api/admin/articles/:slug', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const currentSlug = req.params.slug;
    const existing = await articlesRepo.getBySlug(currentSlug, { publishedOnly: false });
    if (!existing) {
      return res.status(404).json({ error: 'Artikel tidak ditemukan.' });
    }

    if (req.body.slug && req.body.slug !== currentSlug) {
      const cleanSlug = String(req.body.slug).trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-');
      const conflict = await articlesRepo.getBySlug(cleanSlug, { publishedOnly: false });
      if (conflict) {
        return res.status(400).json({ error: `Slug "${cleanSlug}" sudah digunakan oleh artikel lain.` });
      }
      req.body.slug = cleanSlug;
    }

    const updated = await articlesRepo.update(currentSlug, req.body);
    if (!updated) {
      return res.status(404).json({ error: 'Artikel gagal diperbarui.' });
    }
    invalidateSitemapCache();
    invalidateBlogPrerenderCache(currentSlug);
    if (updated.slug !== currentSlug) {
      invalidateBlogPrerenderCache(updated.slug);
    }
    res.json(updated);
  } catch (error: any) {
    console.error(`Error updating article ${req.params.slug}:`, error);
    res.status(500).json({ error: error.message || 'Gagal memperbarui artikel di database server.' });
  }
});

// 6. Admin Endpoint: Delete article
app.delete('/api/admin/articles/:slug', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const currentSlug = req.params.slug;
    const existing = await articlesRepo.getBySlug(currentSlug, { publishedOnly: false });
    if (!existing) {
      return res.status(404).json({ error: 'Artikel tidak ditemukan.' });
    }

    const deleted = await articlesRepo.delete(currentSlug);
    if (!deleted) {
      return res.status(500).json({ error: 'Gagal menghapus artikel dari database.' });
    }
    invalidateSitemapCache();
    invalidateBlogPrerenderCache(currentSlug);
    res.json({ success: true, message: `Artikel "${existing.title}" berhasil dihapus.` });
  } catch (error: any) {
    console.error(`Error deleting article ${req.params.slug}:`, error);
    res.status(500).json({ error: error.message || 'Gagal menghapus artikel dari database server.' });
  }
});

// -------------------------------------------------------------
// PROMO CODES & VOUCHERS REST ENDPOINTS (MEDIUM-02A BACKEND FOUNDATION)
// Authoritative SQL Single Source of Truth for Promo Codes & Validation
// -------------------------------------------------------------

// 1. Admin Endpoint: List all promo codes
app.get('/api/admin/promos', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const list = await promoCodesRepo.getAll();
    res.json(list);
  } catch (error: any) {
    console.error('Error fetching admin promo codes:', error);
    res.status(500).json({ error: error.message || 'Gagal memuat daftar kode promo.' });
  }
});

// 2. Admin Endpoint: Create promo code
app.post('/api/admin/promos', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const body = req.body || {};
    const code = normalizePromoCode(body.code || '');

    if (!code || code.length < 3) {
      return res.status(400).json({ error: 'Kode promo minimal 3 karakter alfanumerik.' });
    }

    const existing = await promoCodesRepo.getByCode(code);
    if (existing) {
      return res.status(409).json({ error: `Kode promo "${code}" sudah terdaftar.` });
    }

    const discountType = body.discountType === 'percentage' ? 'percentage' : 'fixed';
    const discountValue = Number(body.discountValue);
    if (isNaN(discountValue) || discountValue <= 0) {
      return res.status(400).json({ error: 'Nilai diskon harus berupa angka lebih dari 0.' });
    }
    if (discountType === 'percentage' && discountValue > 100) {
      return res.status(400).json({ error: 'Nilai diskon persentase maksimal 100%.' });
    }
    if (discountType === 'fixed' && discountValue < 1000) {
      return res.status(400).json({ error: 'Nilai diskon nominal minimal Rp 1.000.' });
    }

    const minSpendIDR = Number(body.minSpendIDR) || 0;
    if (minSpendIDR < 0) {
      return res.status(400).json({ error: 'Minimal transaksi tidak boleh bernilai negatif.' });
    }

    if (!body.validUntil) {
      return res.status(400).json({ error: 'Batas tanggal berlaku (validUntil) wajib diisi.' });
    }

    const created = await promoCodesRepo.create({
      code,
      discountType,
      discountValue,
      minSpendIDR,
      maxDiscount: body.maxDiscount != null ? Number(body.maxDiscount) : null,
      validUntil: String(body.validUntil).trim(),
      maxUsage: body.maxUsage != null ? Number(body.maxUsage) : null,
      description: body.description ? String(body.description).trim() : '',
      isActive: body.isActive !== false
    });

    res.status(201).json(created);
  } catch (error: any) {
    console.error('Error creating promo code:', error);
    if (error.message && error.message.includes('sudah terdaftar')) {
      return res.status(409).json({ error: error.message });
    }
    res.status(500).json({ error: error.message || 'Gagal membuat kode promo di database server.' });
  }
});

// 3. Admin Endpoint: Update promo code by code or id
app.put('/api/admin/promos/:code', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const targetCode = req.params.code;
    const existing = await promoCodesRepo.getByCode(targetCode) || await promoCodesRepo.getById(targetCode);
    if (!existing) {
      return res.status(404).json({ error: `Kode promo "${targetCode}" tidak ditemukan.` });
    }

    const body = req.body || {};
    if (body.code) {
      const normalizedNewCode = normalizePromoCode(body.code);
      if (normalizedNewCode !== existing.code) {
        const conflict = await promoCodesRepo.getByCode(normalizedNewCode);
        if (conflict && conflict.id !== existing.id) {
          return res.status(409).json({ error: `Kode promo "${normalizedNewCode}" sudah digunakan.` });
        }
        body.code = normalizedNewCode;
      }
    }

    if (body.discountType === 'percentage' && body.discountValue != null) {
      const val = Number(body.discountValue);
      if (val <= 0 || val > 100) {
        return res.status(400).json({ error: 'Nilai persentase diskon harus antara 1% - 100%.' });
      }
    }

    const updated = await promoCodesRepo.update(existing.id, body);
    if (!updated) {
      return res.status(404).json({ error: 'Kode promo gagal diperbarui.' });
    }

    res.json(updated);
  } catch (error: any) {
    console.error(`Error updating promo ${req.params.code}:`, error);
    if (error.message && error.message.includes('sudah digunakan')) {
      return res.status(409).json({ error: error.message });
    }
    res.status(500).json({ error: error.message || 'Gagal memperbarui kode promo.' });
  }
});

// 4. Admin Endpoint: Delete promo code by code or id
app.delete('/api/admin/promos/:code', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const targetCode = req.params.code;
    const existing = await promoCodesRepo.getByCode(targetCode) || await promoCodesRepo.getById(targetCode);
    if (!existing) {
      return res.status(404).json({ error: `Kode promo "${targetCode}" tidak ditemukan.` });
    }

    const deleted = await promoCodesRepo.delete(existing.id);
    if (!deleted) {
      return res.status(500).json({ error: 'Gagal menghapus kode promo dari database.' });
    }

    res.json({ success: true, message: `Kode promo "${existing.code}" berhasil dihapus.` });
  } catch (error: any) {
    console.error(`Error deleting promo ${req.params.code}:`, error);
    res.status(500).json({ error: error.message || 'Gagal menghapus kode promo.' });
  }
});

// 5. Public Endpoint: Validate promo code against transaction amount (Server-authoritative)
app.post('/api/promos/validate', async (req, res) => {
  try {
    const { code, amount, baseAmount } = req.body || {};
    const effectiveAmount = Number(amount !== undefined ? amount : baseAmount);

    if (!code || typeof code !== 'string' || !code.trim()) {
      return res.status(400).json({
        valid: false,
        discount: 0,
        reason: 'CODE_REQUIRED',
        message: 'Kode promo wajib diisi.'
      });
    }

    if (isNaN(effectiveAmount) || effectiveAmount <= 0) {
      return res.status(400).json({
        valid: false,
        discount: 0,
        reason: 'INVALID_AMOUNT',
        message: 'Nominal transaksi harus berupa angka positif.'
      });
    }

    const result = await promoCodesRepo.validatePromo(code, effectiveAmount);
    return res.json(result);
  } catch (error: any) {
    console.error('Error in /api/promos/validate:', error);
    return res.status(500).json({
      valid: false,
      discount: 0,
      reason: 'INTERNAL_ERROR',
      message: 'Gagal memvalidasi kode promo.'
    });
  }
});

// -------------------------------------------------------------
// UNIFIED MASTER PERSISTENCE FOR PUBLISHED TOURS REST ENDPOINTS
// Shared Server-Side Authoritative Source for Admin & Customer Frontend
// -------------------------------------------------------------

// 1. Get all tours (filtered by status for public customer front-end, or all for admin)
app.get('/api/main-tours', async (req, res) => {
  try {
    const isAdmin = checkIsAdmin(req);
    const showAll = req.query.all === 'true';

    if (showAll && !isAdmin) {
      return res.status(401).json({ error: 'Unauthorized. Admin credentials required to access unpublished tours.' });
    }

    const tours = await toursRepo.getAll({ all: showAll && isAdmin });
    res.setHeader('Cache-Control', 'no-store');
    res.json(isAdmin ? tours : tours.map(projectPublicMainTour));
  } catch (error) {
    console.error('Error fetching main tours from database:', error);
    res.status(500).json({ error: 'Gagal mengambil data paket tour utama dari database server.' });
  }
});

// 2. Get single tour by ID (Draft/archived tours protected from public customers)
app.get('/api/main-tours/:id', async (req, res) => {
  try {
    const tour = await toursRepo.getById(req.params.id);
    if (!tour) {
      return res.status(404).json({ error: 'Paket tour tidak ditemukan.' });
    }

    const isAdmin = checkIsAdmin(req);
    if (!isAdmin && (tour.status !== 'published' || tour.isDeleted || tour.isArchived)) {
      return res.status(404).json({ error: 'Paket tour tidak ditemukan atau belum dipublikasikan.' });
    }

    res.json(isAdmin ? tour : projectPublicMainTour(tour));
  } catch (error) {
    console.error('Error fetching single main tour from database:', error);
    res.status(500).json({ error: 'Gagal mengambil detail paket tour.' });
  }
});

// Helper to derive canonical WNI / WNA reference prices from a validated ServicePricingConfig
function deriveReferencePricesFromConfig(pricingConfig: ServicePricingConfig): { wniIDR: number; wnaIDR: number } {
  const refPax = pricingConfig.method === 'tiered' && pricingConfig.tiers && pricingConfig.tiers.length > 0
    ? Math.max(1, Math.min(...pricingConfig.tiers.map(t => Number(t.minPax) || 1)))
    : 1;
  const wniRes = calculateServicePricing(pricingConfig, refPax, 'WNI', 1.0);
  const wnaRes = calculateServicePricing(pricingConfig, refPax, 'WNA', 1.0);
  const wniFromOptions = wniRes.requiresVehicleSelection && wniRes.availableVehicleOptions?.length
    ? Math.min(...wniRes.availableVehicleOptions.map(o => o.pricePerPersonIDR).filter(v => v > 0))
    : 0;
  const wnaFromOptions = wnaRes.requiresVehicleSelection && wnaRes.availableVehicleOptions?.length
    ? Math.min(...wnaRes.availableVehicleOptions.map(o => o.pricePerPersonIDR).filter(v => v > 0))
    : 0;
  return {
    wniIDR: Math.round(wniRes.pricePerPersonIDR || wniRes.totalSellingIDR || wniFromOptions || 0),
    wnaIDR: Math.round(wnaRes.pricePerPersonIDR || wnaRes.totalSellingIDR || wnaFromOptions || 0)
  };
}

// Admin media storage capability status (never leaks secret tokens)
app.get('/api/admin/media/status', requireAdminAuth, requirePermission('manageTours'), (_req, res) => {
  return res.json(getMediaStorageStatus());
});

// Dedicated single-image upload endpoint for compressed tour/gallery photos
// Avoids sending 10 Base64 photos inside one JSON body and stays well under serverless limits
app.post('/api/admin/media/upload', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const rawDataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
    if (!rawDataUrl) {
      return res.status(400).json({ error: 'Data gambar wajib dikirim.' });
    }

    const match = rawDataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match || match.length < 3) {
      return res.status(400).json({ error: 'Format data gambar tidak valid. Gunakan JPG, PNG, WebP, AVIF, atau GIF.' });
    }

    const declaredFormat = match[1].toLowerCase();
    if (!ALLOWED_UPLOAD_FORMATS.has(declaredFormat)) {
      return res.status(400).json({
        error: `Format gambar "${declaredFormat}" tidak didukung. Gunakan JPG, PNG, WebP, AVIF, atau GIF.`
      });
    }

    const base64Payload = match[2].replace(/\s+/g, '');
    const buffer = Buffer.from(base64Payload, 'base64');
    if (buffer.length === 0) {
      return res.status(400).json({ error: 'File gambar kosong atau tidak dapat dibaca.' });
    }
    if (buffer.length > MAX_SINGLE_UPLOAD_BYTES) {
      return res.status(413).json({
        error: `Ukuran foto melebihi batas per file (${Math.round(MAX_SINGLE_UPLOAD_BYTES / (1024 * 1024))}MB). Kompres foto sebelum mengunggah.`,
        code: 'MEDIA_FILE_TOO_LARGE'
      });
    }

    const bufferCheck = validateImageBuffer(buffer, declaredFormat);
    if (!bufferCheck.valid) {
      return res.status(400).json({ error: bufferCheck.error || 'File gambar rusak atau bukan format gambar valid.' });
    }

    const safePrefix = String(req.body?.prefix || 'tour-gallery')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 32) || 'tour-gallery';

    const saved = await sanitizeAndPersistImageWithMeta(
      `data:image/${declaredFormat};base64,${base64Payload}`,
      safePrefix
    );
    if (!saved.url || !isValidPermanentImageUrl(saved.url)) {
      return res.status(500).json({ error: 'Gagal menyimpan foto ke penyimpanan permanen server.' });
    }

    const storageStatus = getMediaStorageStatus();
    return res.status(201).json({
      url: saved.url,
      originalBytes: buffer.length,
      optimizedBytes: saved.optimizedBytes,
      format: saved.format,
      fileName: saved.fileName,
      storageMode: saved.storageMode === 'external' ? storageStatus.mode : saved.storageMode,
      permanent: saved.permanent
    });
  } catch (err: any) {
    console.error('[Media Upload Error]:', err);
    return res.status(500).json({
      error: err?.message || 'Gagal mengunggah foto ke penyimpanan server.'
    });
  }
});

// 3. Create new main tour
app.post('/api/main-tours', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || !payload.name || !payload.name.trim()) {
      return res.status(400).json({ error: 'Nama paket tour wajib diisi.' });
    }

    const duplicate = await toursRepo.findDuplicateByNameOrId(payload.id, payload.name);
    if (duplicate) {
      return res.status(409).json({
        error: `Produk tour dengan nama atau ID yang sama sudah tersedia ("${duplicate.name}"). Hindari duplikasi produk.`,
        code: 'DUPLICATE_TOUR',
        existingId: duplicate.id
      });
    }

    const targetStatus: 'published' | 'draft' | 'archived' =
      payload.status === 'draft' || payload.status === 'archived' ? payload.status : 'published';

    // Validate, deduplicate & normalize cover + gallery (cover linked to gallery[0], max 10 unique photos)
    const galleryCheck = normalizeAndValidateGalleryUrls(
      Array.isArray(payload.gallery) ? payload.gallery : [],
      payload.image
    );
    if (!galleryCheck.valid) {
      return res.status(400).json({ error: galleryCheck.error });
    }

    // Validate dynamic pricing configuration if provided
    let derivedWni: number | undefined;
    let derivedWna: number | undefined;
    if (payload.pricingConfig && typeof payload.pricingConfig === 'object' && payload.pricingConfig.method) {
      const validation = validatePricingConfig(payload.pricingConfig, {
        requireConfirmedVehicleRanges: targetStatus === 'published'
      });
      if (!validation.valid) {
        return res.status(400).json({
          error: validation.errors[0] || 'Konfigurasi harga tidak valid.',
          errors: validation.errors
        });
      }
      if (!payload.pricingConfig.isPricingDraft) {
        const refPrices = deriveReferencePricesFromConfig(payload.pricingConfig);
        if (refPrices.wniIDR > 0) derivedWni = refPrices.wniIDR;
        if (refPrices.wnaIDR > 0) derivedWna = refPrices.wnaIDR;
      }
    }

    const sanitizedGallery = galleryCheck.gallery.length > 0
      ? await sanitizeAndPersistImages(galleryCheck.gallery, 'tour-gallery')
      : [];
    const sanitizedImage = sanitizedGallery[0] || (galleryCheck.cover
      ? await sanitizeAndPersistImage(galleryCheck.cover, 'tour')
      : '');
    const sanitizedHighlights = Array.isArray(payload.highlights) ? payload.highlights : [];
    const sanitizedItinerary = Array.isArray(payload.itinerary) ? payload.itinerary : [];
    const sanitizedIncludes = Array.isArray(payload.includes) ? payload.includes : [];
    const sanitizedExcludes = Array.isArray(payload.excludes) ? payload.excludes : [];
    const sanitizedWhatToBring = Array.isArray(payload.whatToBring) ? payload.whatToBring : [];
    const sanitizedFacilities = Array.isArray(payload.facilities) ? payload.facilities : [];

    const explicitWna = payload.wnaPriceIDR !== undefined && Number(payload.wnaPriceIDR) > 0 ? Number(payload.wnaPriceIDR) : undefined;
    const explicitWni = payload.startingPriceIDR !== undefined && Number(payload.startingPriceIDR) > 0
      ? Number(payload.startingPriceIDR)
      : (payload.wniPrice !== undefined && Number(payload.wniPrice) > 0 ? Number(payload.wniPrice) : undefined);

    const wniPriceIDR = derivedWni ?? explicitWni;
    const wnaPriceIDR = derivedWna ?? explicitWna;

    if (targetStatus === 'published') {
      const publishCheck = validateTourForPublishing({
        ...payload,
        name: payload.name.trim(),
        image: sanitizedImage,
        gallery: sanitizedGallery,
        highlights: sanitizedHighlights,
        itinerary: sanitizedItinerary,
        includes: sanitizedIncludes,
        excludes: sanitizedExcludes,
        startingPriceIDR: wniPriceIDR ?? 0,
        wniPrice: wniPriceIDR ?? 0,
      });
      if (!publishCheck.valid) {
        return res.status(400).json({
          error: publishCheck.errors[0] || 'Produk belum memenuhi syarat publikasi.',
          errors: publishCheck.errors,
          code: 'PUBLISH_VALIDATION_FAILED'
        });
      }
    }

    const newTour = await toursRepo.create({
      ...payload,
      name: payload.name.trim(),
      ...(wniPriceIDR !== undefined ? { startingPriceIDR: wniPriceIDR, wniPrice: wniPriceIDR } : {}),
      ...(wnaPriceIDR !== undefined ? { wnaPriceIDR } : {}),
      image: sanitizedImage,
      gallery: sanitizedGallery,
      highlights: sanitizedHighlights,
      itinerary: sanitizedItinerary,
      includes: sanitizedIncludes,
      excludes: sanitizedExcludes,
      whatToBring: sanitizedWhatToBring,
      facilities: sanitizedFacilities,
      status: targetStatus
    });

    console.log(`[SQL Persistence] Tour created in database: ${newTour.name} (${newTour.id})`);
    return res.status(201).json(newTour);
  } catch (error: any) {
    console.error('Error creating main tour in database:', error);
    res.status(500).json({ error: error?.message || 'Gagal menyimpan paket tour baru ke database server.' });
  }
});

// 4. Update existing main tour
app.put('/api/main-tours/:id', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const payload = { ...(req.body || {}) };
    const tourId = req.params.id;
    const existing = await toursRepo.getById(tourId);
    if (!existing) {
      return res.status(404).json({ error: 'Paket tour tidak ditemukan untuk diperbarui.' });
    }

    if (payload.name && payload.name.trim()) {
      const dup = await toursRepo.findDuplicateByNameOrId(undefined, payload.name, tourId);
      if (dup) {
        return res.status(409).json({
          error: `Nama produk "${payload.name.trim()}" sudah digunakan oleh paket tour lain ("${dup.name}").`,
          code: 'DUPLICATE_TOUR'
        });
      }
    }

    const effectiveStatus = payload.status || existing.status || 'draft';

    // Validate dynamic pricing configuration if provided
    let derivedWni: number | undefined;
    let derivedWna: number | undefined;
    if (payload.pricingConfig && typeof payload.pricingConfig === 'object' && payload.pricingConfig.method) {
      const validation = validatePricingConfig(payload.pricingConfig, {
        requireConfirmedVehicleRanges: effectiveStatus === 'published'
      });
      if (!validation.valid) {
        return res.status(400).json({
          error: validation.errors[0] || 'Konfigurasi harga tidak valid.',
          errors: validation.errors
        });
      }
      if (!payload.pricingConfig.isPricingDraft) {
        const refPrices = deriveReferencePricesFromConfig(payload.pricingConfig);
        if (refPrices.wniIDR > 0) derivedWni = refPrices.wniIDR;
        if (refPrices.wnaIDR > 0) derivedWna = refPrices.wnaIDR;
      }
    }

    const updateGalleryCheck = normalizeAndValidateGalleryUrls(payload.gallery, payload.image);
    if (!updateGalleryCheck.valid) {
      return res.status(400).json({ error: updateGalleryCheck.error });
    }

    if (updateGalleryCheck.galleryProvided) {
      payload.gallery = await sanitizeAndPersistImages(updateGalleryCheck.gallery, 'tour-gallery');
      payload.image = payload.gallery[0] || '';
    } else if (updateGalleryCheck.cover) {
      payload.image = await sanitizeAndPersistImage(updateGalleryCheck.cover, 'tour');
    }

    const explicitWna = payload.wnaPriceIDR !== undefined ? Number(payload.wnaPriceIDR) : undefined;
    const explicitWni = payload.startingPriceIDR !== undefined
      ? Number(payload.startingPriceIDR)
      : (payload.wniPrice !== undefined ? Number(payload.wniPrice) : undefined);

    const wniPriceIDR = derivedWni ?? explicitWni;
    const wnaPriceIDR = derivedWna ?? explicitWna;

    if (effectiveStatus === 'published') {
      const mergedCandidate = {
        ...existing,
        ...payload,
        ...(wniPriceIDR !== undefined ? { startingPriceIDR: wniPriceIDR, wniPrice: wniPriceIDR } : {}),
        ...(wnaPriceIDR !== undefined ? { wnaPriceIDR } : {}),
      };
      const publishCheck = validateTourForPublishing(mergedCandidate);
      if (!publishCheck.valid) {
        return res.status(400).json({
          error: publishCheck.errors[0] || 'Produk belum memenuhi syarat publikasi.',
          errors: publishCheck.errors,
          code: 'PUBLISH_VALIDATION_FAILED'
        });
      }
    }

    const updated = await toursRepo.update(tourId, {
      ...payload,
      ...(wniPriceIDR !== undefined ? { startingPriceIDR: wniPriceIDR, wniPrice: wniPriceIDR } : {}),
      ...(wnaPriceIDR !== undefined ? { wnaPriceIDR } : {})
    });
    if (!updated) {
      return res.status(404).json({ error: 'Paket tour tidak ditemukan untuk diperbarui.' });
    }

    console.log(`[SQL Persistence] Tour updated in database: ${updated.name} (${tourId})`);
    return res.json(updated);
  } catch (error: any) {
    console.error('Error updating main tour in database:', error);
    res.status(500).json({ error: error?.message || 'Gagal memperbarui paket tour di database server.' });
  }
});

// 4b. Duplicate main tour (creates an unpublished copy with all content & pricingConfig)
app.post('/api/main-tours/:id/duplicate', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const duplicated = await toursRepo.duplicate(req.params.id);
    if (!duplicated) {
      return res.status(404).json({ error: 'Paket tour tidak ditemukan untuk digandakan.' });
    }
    console.log(`[SQL Persistence] Tour duplicated: ${req.params.id} -> ${duplicated.id}`);
    return res.status(201).json(duplicated);
  } catch (error: any) {
    console.error('Error duplicating main tour:', error);
    return res.status(500).json({ error: error?.message || 'Gagal menggandakan paket tour.' });
  }
});

// 4c. Toggle main tour status (published / draft / archived)
app.patch('/api/main-tours/:id/status', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const status = String(req.body?.status || '').trim();
    if (!['published', 'draft', 'archived'].includes(status)) {
      return res.status(400).json({ error: 'Status tidak valid. Gunakan published, draft, atau archived.' });
    }
    const existing = await toursRepo.getById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Paket tour tidak ditemukan.' });
    }
    if (status === 'published') {
      const publishCheck = validateTourForPublishing(existing);
      if (!publishCheck.valid) {
        return res.status(400).json({
          error: publishCheck.errors[0] || 'Produk belum siap dipublikasikan. Lengkapi foto asli dan konfirmasi rentang kapasitas kendaraan terlebih dahulu.',
          errors: publishCheck.errors,
          code: 'PUBLISH_VALIDATION_FAILED'
        });
      }
    }
    const nextPricingConfig = existing.pricingConfig
      ? { ...existing.pricingConfig, isPricingDraft: status !== 'published' }
      : existing.pricingConfig;
    const updated = await toursRepo.update(req.params.id, {
      status: status as 'published' | 'draft' | 'archived',
      pricingConfig: nextPricingConfig,
      isArchived: status === 'archived',
      isDeleted: status === 'archived'
    });
    if (!updated) {
      return res.status(404).json({ error: 'Paket tour tidak ditemukan.' });
    }
    return res.json(updated);
  } catch (error: any) {
    console.error('Error updating main tour status:', error);
    return res.status(500).json({ error: error?.message || 'Gagal memperbarui status paket tour.' });
  }
});

// 5. Delete main tour with Soft Delete protection for historical bookings
app.delete('/api/main-tours/:id', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const tourId = req.params.id;
    const result = await toursRepo.delete(tourId);
    if (!result.success) {
      return res.status(404).json({ error: 'Paket tour tidak ditemukan.' });
    }

    console.log(`[SQL Persistence] Tour deleted/archived: ${tourId} (mode: ${result.mode}, bookings: ${result.bookingCount})`);
    return res.json({
      success: true,
      id: tourId,
      mode: result.mode,
      bookingCount: result.bookingCount,
      message: result.mode === 'archived'
        ? `Paket tour memiliki ${result.bookingCount} riwayat booking sehingga diarsipkan secara aman (soft delete).`
        : 'Paket tour berhasil dihapus dari database.'
    });
  } catch (error: any) {
    console.error('Error deleting main tour in database:', error);
    res.status(500).json({ error: error?.message || 'Gagal memproses penghapusan paket tour.' });
  }
});

// -------------------------------------------------------------
// UNIFIED 6-SERVICE PRICING, OVERVIEW, SIMULATION & PUBLIC CALCULATION
// Modularized in server/routes/adminServices.routes.ts
// -------------------------------------------------------------
app.use(createAdminServicesRouter({ requireAdminAuth, requirePermission }));

// -------------------------------------------------------------
// SEASONAL PRICING & DATE-BASED BOOKING AVAILABILITY MODULE
// Modularized in server/routes/pricingAvailability.routes.ts
// -------------------------------------------------------------
app.use(createPricingAvailabilityRouter({ requireAdminAuth, requirePermission }));

function extractBookingInventoryTarget(booking: any): {
  productType: InventoryProductType;
  productId: string;
  departureDate: string;
  participantsCount: number;
} | null {
  if (!booking) return null;
  const rawType = String(booking.bookingType || booking.tourBookingType || booking.serviceType || booking.type || '').toLowerCase();
  const isShared = rawType === 'shared' || rawType === 'share_tour' || rawType === 'open-trip' || Boolean(booking.batchId || booking.details?.batchId);
  const isTour = isShared || rawType === 'tour' || rawType === 'private' || rawType === 'private_tour';
  if (!isTour) return null;

  const productType: InventoryProductType = isShared ? 'share_tour' : 'private_tour';
  const productId = String(
    isShared
      ? (booking.tripId || booking.details?.tripId || booking.serviceId || '')
      : (booking.tripId || booking.serviceId || booking.details?.productId || booking.tourSnapshot?.tourId || '')
  ).trim();

  const departureDate = normalizeJakartaDate(
    booking.departureDate ||
    booking.bookingDate ||
    booking.details?.departureDate ||
    booking.details?.date ||
    ''
  );
  if (!productId || !departureDate) return null;
  return {
    productType,
    productId,
    departureDate,
    participantsCount: Math.max(1, Math.floor(Number(booking.participantsCount) || 1))
  };
}

// -------------------------------------------------------------
// TEMPORARY ONE-TIME MIGRATION ENDPOINT (PRODUCTION SUPERADMIN ONLY)
// Restores ONLY tour-ts-one-day-amazing-sunrise-promo-bromo into
// smartjourney_production.tours via idempotent $setOnInsert upsert.
// -------------------------------------------------------------
app.post('/api/admin/migrations/restore-bromo-tour', requireAdminAuth, async (req, res) => {
  try {
    // 1. Authoritative server-side superadmin check (never trust X-Admin-Role to escalate)
    const cred = extractAdminCredential(req);
    let authoritativeRole = '';
    const hydratedRole = (req as any)._verifiedAdminSession?.role;
    if (typeof hydratedRole === 'string' && hydratedRole.trim().length > 0) {
      authoritativeRole = normalizeRoleName(hydratedRole);
    } else if (cred.token) {
      const session = await sessionsRepo.getSession(cred.token);
      if (session?.role) {
        authoritativeRole = normalizeRoleName(session.role);
      }
    }

    if (authoritativeRole !== 'Super Administrator') {
      return res.status(403).json({
        result: 'FAILED',
        error: 'Akses ditolak: tindakan ini hanya diizinkan untuk Super Administrator.',
        message: 'Akses ditolak: tindakan ini hanya diizinkan untuk Super Administrator.',
      });
    }

    // 2. Also respect explicit lower X-Admin-Role header (prevents accidental execution while simulating staff role)
    const headerRole = (req.headers['x-admin-role'] || req.headers['x-role']) as string | undefined;
    if (headerRole && typeof headerRole === 'string' && headerRole.trim().length > 0) {
      if (normalizeRoleName(headerRole) !== 'Super Administrator') {
        return res.status(403).json({
          result: 'FAILED',
          error: 'Akses ditolak: peran aktif saat ini bukan Super Administrator.',
          message: 'Akses ditolak: peran aktif saat ini bukan Super Administrator.',
        });
      }
    }

    const outcome = await executeRestoreBromoTour({
      requestBody: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
      requestQuery: (req.query && typeof req.query === 'object' ? req.query : {}) as Record<string, unknown>,
    });

    return res.status(outcome.httpStatus).json(outcome.body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menjalankan pemulihan Private Tour.';
    return res.status(500).json({
      result: 'FAILED',
      verifiedCount: 0,
      message: msg,
    });
  }
});

app.all('/api/admin/migrations/restore-bromo-tour', (_req, res) => {
  res.setHeader('Allow', 'POST');
  return res.status(405).json({
    result: 'FAILED',
    error: 'Method Not Allowed. Endpoint ini hanya menerima POST.',
    message: 'Method Not Allowed. Endpoint ini hanya menerima POST.',
  });
});

// -------------------------------------------------------------
// GUARDED REAL TOUR DRAFT PROVISIONER (SUPER ADMINISTRATOR ONLY)
// Idempotently inserts "TS – 1D Bromo Sunrise Amazing Tour" as Draft
// into the active database (checks duplicate by ID and normalized name).
// -------------------------------------------------------------
app.post('/api/admin/migrations/create-ts-bromo-tour', requireAdminAuth, async (req, res) => {
  try {
    const auth = await verifyStrictSuperAdmin(req);
    if (!auth.ok) {
      return res.status(403).json({
        result: 'FAILED',
        error: auth.error,
        message: auth.error,
      });
    }

    const requireProduction = Boolean(req.body?.requireProduction);
    const outcome = await executeProvisionTsBromoTour({
      requireProduction,
    });
    return res.status(outcome.httpStatus).json(outcome.body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membuat produk Draft TS – 1D Bromo Sunrise Amazing Tour.';
    return res.status(500).json({
      result: 'FAILED',
      verifiedPersisted: false,
      error: msg,
      message: msg,
    });
  }
});

// -------------------------------------------------------------
// GUARDED TOUR CATALOG CLEANUP ENDPOINTS (SUPER ADMINISTRATOR ONLY)
// Strictly operates on the single active isolated DB (e.g. smartjourney_production),
// requires verified backup download + HMAC backup token + confirmation phrase,
// and NEVER modifies bookings, invoices, payments, auth, media, or non-tour services.
// -------------------------------------------------------------
async function verifyStrictSuperAdmin(req: express.Request): Promise<{ ok: boolean; error?: string }> {
  const cred = extractAdminCredential(req);
  let authoritativeRole = '';
  const hydratedRole = (req as any)._verifiedAdminSession?.role;
  if (typeof hydratedRole === 'string' && hydratedRole.trim().length > 0) {
    authoritativeRole = normalizeRoleName(hydratedRole);
  } else if (cred.token) {
    const session = await sessionsRepo.getSession(cred.token);
    if (session?.role) {
      authoritativeRole = normalizeRoleName(session.role);
    }
  }
  if (authoritativeRole !== 'Super Administrator') {
    return {
      ok: false,
      error: 'Akses ditolak: tindakan pembersihan katalog tour hanya diizinkan untuk Super Administrator.',
    };
  }
  const headerRole = (req.headers['x-admin-role'] || req.headers['x-role']) as string | undefined;
  if (headerRole && typeof headerRole === 'string' && headerRole.trim().length > 0) {
    if (normalizeRoleName(headerRole) !== 'Super Administrator') {
      return {
        ok: false,
        error: 'Akses ditolak: peran aktif saat ini bukan Super Administrator.',
      };
    }
  }
  return { ok: true };
}

app.get('/api/admin/migrations/clean-tour-catalog/audit', requireAdminAuth, async (req, res) => {
  try {
    const authCheck = await verifyStrictSuperAdmin(req);
    if (!authCheck.ok) {
      return res.status(403).json({ ok: false, error: authCheck.error });
    }
    const report = await auditTourCatalog();
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, report });
  } catch (err: any) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Gagal menjalankan audit katalog tour.',
    });
  }
});

app.post('/api/admin/migrations/clean-tour-catalog/backup', requireAdminAuth, async (req, res) => {
  try {
    const authCheck = await verifyStrictSuperAdmin(req);
    if (!authCheck.ok) {
      return res.status(403).json({ ok: false, error: authCheck.error });
    }
    const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
    const backupDir = isServerless ? '/tmp/smartjourney-backups' : path.resolve(process.cwd(), 'backups');
    const backup = await createTourCatalogBackup({ backupDir });
    res.setHeader('Cache-Control', 'no-store');
    return res.json(backup);
  } catch (err: any) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Gagal membuat backup katalog tour.',
    });
  }
});

app.post('/api/admin/migrations/clean-tour-catalog/execute', requireAdminAuth, async (req, res) => {
  try {
    const authCheck = await verifyStrictSuperAdmin(req);
    if (!authCheck.ok) {
      return res.status(403).json({ ok: false, error: authCheck.error });
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const confirmationPhrase = String(body.confirmationPhrase || '').trim();
    const backupToken = String(body.backupToken || '').trim();
    const backupSha256 = String(body.backupSha256 || '').trim();

    if (confirmationPhrase !== CLEAN_CONFIRMATION_PHRASE) {
      return res.status(400).json({
        ok: false,
        error: `Frasa konfirmasi wajib "${CLEAN_CONFIRMATION_PHRASE}".`,
      });
    }
    if (!backupToken || !backupSha256) {
      return res.status(400).json({
        ok: false,
        error: 'Backup terverifikasi wajib dibuat dan diunduh sebelum penghapusan katalog tour.',
      });
    }

    const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
    const backupDir = isServerless ? '/tmp/smartjourney-backups' : path.resolve(process.cwd(), 'backups');

    const result = await executeCleanTourCatalog({
      dryRun: false,
      confirmationPhrase,
      backupDir,
      requireSignedBackupToken: {
        backupToken,
        backupSha256,
      },
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Gagal menjalankan pembersihan katalog tour.',
    });
  }
});

app.post('/api/admin/migrations/clean-tour-catalog/execute-no-backup', requireAdminAuth, async (req, res) => {
  try {
    const authCheck = await verifyStrictSuperAdmin(req);
    if (!authCheck.ok) {
      return res.status(403).json({ ok: false, error: authCheck.error });
    }

    const activeEnv = getAppEnvironment();
    const expectedDb = getExpectedMongoDbName(activeEnv);
    if (activeEnv !== 'production' || expectedDb !== PRODUCTION_TARGET_DB) {
      return res.status(403).json({
        ok: false,
        error: `Hapus Katalog Tanpa Backup hanya diizinkan pada target "${PRODUCTION_TARGET_DB}" (production). Database aktif saat ini: "${expectedDb}" (${activeEnv}).`,
      });
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const confirmationPhrase = String(body.confirmationPhrase || '').trim();
    const auditToken = String(body.auditToken || '').trim();
    const rawExpectedTotal = body.expectedTotalTargetedDocuments;
    const expectedTotalTargetedDocuments =
      typeof rawExpectedTotal === 'number' && Number.isInteger(rawExpectedTotal) && rawExpectedTotal >= 0
        ? rawExpectedTotal
        : undefined;

    if (!auditToken) {
      return res.status(400).json({
        ok: false,
        error: 'Audit database wajib dijalankan terlebih dahulu sebelum menghapus katalog tanpa backup.',
      });
    }
    if (confirmationPhrase !== CLEAN_NO_BACKUP_CONFIRMATION_PHRASE) {
      return res.status(400).json({
        ok: false,
        error: `Frasa konfirmasi wajib "${CLEAN_NO_BACKUP_CONFIRMATION_PHRASE}".`,
      });
    }

    const result = await executeCleanTourCatalogNoBackup({
      targetEnvironment: 'production',
      confirmationPhrase,
      auditToken,
      expectedTotalTargetedDocuments,
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (err: any) {
    const message = err?.message || 'Gagal menjalankan penghapusan katalog tour tanpa backup.';
    const statusCode =
      message.includes('[Production Lock]')
        ? 403
        : message.includes('Konfirmasi wajib') ||
          message.includes('Verifikasi audit') ||
          message.includes('Pemeriksaan ulang')
        ? 400
        : 500;
    return res.status(statusCode).json({
      ok: false,
      error: message,
    });
  }
});

// -------------------------------------------------------------
// CAR RENTAL SERVICE REST API (Full Persistent Backend Engine via SQL)
// -------------------------------------------------------------

app.get('/api/rentals', async (req, res) => {
  try {
    const rentals = (await transportRepo.getCategoryData<any>('rentals')) || {
      cities: [],
      locations: [],
      categories: [],
      vehicles: [],
      addons: [],
      zonePricing: []
    };

    const isAdmin = checkIsAdmin(req);
    if (isAdmin) {
      return res.json(rentals);
    }

    // Customer public response: only active items
    res.json({
      cities: (rentals.cities || []).filter((c: any) => c.status === 'Active'),
      locations: (rentals.locations || []).filter((l: any) => l.status === 'Active'),
      categories: (rentals.categories || []).filter((c: any) => c.status === 'Active'),
      vehicles: (rentals.vehicles || []).filter((v: any) => v.status === 'Active'),
      addons: (rentals.addons || []).filter((a: any) => a.status === 'Active'),
      zonePricing: rentals.zonePricing || []
    });
  } catch (error) {
    console.error('Error fetching rental data:', error);
    res.status(500).json({ error: 'Gagal mengambil data car rental dari server.' });
  }
});

app.post('/api/rentals/sync', requireAdminAuth, requirePermission('manageFleet'), async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ error: 'Invalid rental payload' });
    }

    const currentRentals = (await transportRepo.getCategoryData<any>('rentals')) || {};

    // 1. Vehicle Fleet: pricePerDayIDR is the only authoritative price; pricePerDay (USD) is display preview
    const normalizedVehicles = Array.isArray(payload.vehicles) ? payload.vehicles.map((v: any) => {
      let pricePerDayIDR = Number(v.pricePerDayIDR || 0);
      const existing = Array.isArray(currentRentals.vehicles) ? currentRentals.vehicles.find((ev: any) => ev.id === v.id) : null;
      if (pricePerDayIDR <= 0 && existing && Number(existing.pricePerDayIDR) > 0) {
        pricePerDayIDR = Number(existing.pricePerDayIDR);
      }
      return {
        ...v,
        pricePerDayIDR,
        pricePerDay: pricePerDayIDR > 0 ? Math.round(pricePerDayIDR / 16000) : (Number(v.pricePerDay) || undefined)
      };
    }) : (currentRentals.vehicles || []);

    // 2. Categories: priceZone0IDR, priceZone1IDR, priceZone2IDR are authoritative; USD derived
    const normalizedCategories = Array.isArray(payload.categories) ? payload.categories.map((c: any) => {
      let z0IDR = Number(c.priceZone0IDR || 0);
      let z1IDR = Number(c.priceZone1IDR || 0);
      let z2IDR = Number(c.priceZone2IDR || 0);
      const existing = Array.isArray(currentRentals.categories) ? currentRentals.categories.find((ec: any) => ec.id === c.id) : null;
      if (z0IDR <= 0 && existing && Number(existing.priceZone0IDR) > 0) z0IDR = Number(existing.priceZone0IDR);
      if (z1IDR <= 0 && existing && Number(existing.priceZone1IDR) > 0) z1IDR = Number(existing.priceZone1IDR);
      if (z2IDR <= 0 && existing && Number(existing.priceZone2IDR) > 0) z2IDR = Number(existing.priceZone2IDR);

      return {
        ...c,
        priceZone0IDR: z0IDR,
        priceZone0USD: z0IDR > 0 ? Math.round(z0IDR / 16000) : Number(c.priceZone0USD || 0),
        priceZone1IDR: z1IDR,
        priceZone1USD: z1IDR > 0 ? Math.round(z1IDR / 16000) : Number(c.priceZone1USD || 0),
        priceZone2IDR: z2IDR,
        priceZone2USD: z2IDR > 0 ? Math.round(z2IDR / 16000) : Number(c.priceZone2USD || 0)
      };
    }) : (currentRentals.categories || []);

    // 3. Add-ons: priceIDR is authoritative; priceUSD is display preview
    const normalizedAddons = Array.isArray(payload.addons) ? payload.addons.map((a: any) => {
      let priceIDR = Number(a.priceIDR || 0);
      const existing = Array.isArray(currentRentals.addons) ? currentRentals.addons.find((ea: any) => ea.id === a.id) : null;
      if (priceIDR <= 0 && existing && Number(existing.priceIDR) > 0) {
        priceIDR = Number(existing.priceIDR);
      }
      return {
        ...a,
        priceIDR,
        priceUSD: priceIDR > 0 ? Math.round(priceIDR / 16000) : Number(a.priceUSD || 0)
      };
    }) : (currentRentals.addons || []);

    // 4. Zone Pricing: priceIDR / surchargeIDR is authoritative; USD derived
    const normalizedZonePricing = Array.isArray(payload.zonePricing) ? payload.zonePricing.map((z: any) => {
      let priceIDR = Number(z.priceIDR || z.surchargeIDR || 0);
      const existing = Array.isArray(currentRentals.zonePricing) ? currentRentals.zonePricing.find((ez: any) => ez.id === z.id) : null;
      if (priceIDR <= 0 && existing) {
        priceIDR = Number(existing.priceIDR || existing.surchargeIDR || 0);
      }
      return {
        ...z,
        priceIDR,
        surchargeIDR: priceIDR,
        priceUSD: priceIDR > 0 ? Math.round(priceIDR / 16000) : Number(z.priceUSD || z.surchargeUSD || 0)
      };
    }) : (currentRentals.zonePricing || []);

    const updated = {
      cities: Array.isArray(payload.cities) ? payload.cities : (currentRentals.cities || []),
      locations: Array.isArray(payload.locations) ? payload.locations : (currentRentals.locations || []),
      categories: normalizedCategories,
      vehicles: normalizedVehicles,
      addons: normalizedAddons,
      zonePricing: normalizedZonePricing
    };

    if (JSON.stringify(currentRentals) === JSON.stringify(updated)) {
      return res.json({ success: true, rentals: updated, noop: true });
    }

    await transportRepo.saveCategoryData('rentals', updated);
    console.log('[SQL Persistence] Rental data synced to persistent SQL database.');
    res.json({ success: true, rentals: updated });
  } catch (error) {
    console.error('Error syncing rental data:', error);
    res.status(500).json({ error: 'Gagal menyimpan konfigurasi car rental ke database server.' });
  }
});

// -------------------------------------------------------------
// AIRPORT TRANSFER SERVICE REST API (Persistent SQL Engine)
// -------------------------------------------------------------

app.get('/api/airports', async (req, res) => {
  try {
    const airportTransfers = (await transportRepo.getCategoryData<any>('airportTransfers')) || {};
    res.json(airportTransfers.airports || []);
  } catch (error) {
    res.status(500).json({ error: 'Gagal mengambil daftar bandara.' });
  }
});

app.get('/api/airport-routes', async (req, res) => {
  try {
    const airportTransfers = (await transportRepo.getCategoryData<any>('airportTransfers')) || {};
    const routes = airportTransfers.routes || [];
    const showAll = (req.query.all === 'true' || Boolean(req.headers.authorization)) && checkIsAdmin(req);
    if (showAll) {
      return res.json(routes);
    }
    // Public: only published routes
    res.json(routes.filter((r: any) => (r.status || 'Published') === 'Published'));
  } catch (error) {
    res.status(500).json({ error: 'Gagal mengambil rute transfer bandara.' });
  }
});

app.post('/api/airport-transfers/sync', requireAdminAuth, requirePermission('manageFleet'), async (req, res) => {
  try {
    const { airports, routes } = req.body;
    const current = (await transportRepo.getCategoryData<any>('airportTransfers')) || {};

    // IDR-only normalization for routes:
    // priceIDR is the only transactional price source; priceUSD is display conversion preview
    const normalizedRoutes = Array.isArray(routes) ? routes.map((r: any) => {
      let priceIDR = Number(r.priceIDR || 0);
      const existing = Array.isArray(current.routes) ? current.routes.find((er: any) => er.id === r.id) : null;
      if (priceIDR <= 0 && existing && Number(existing.priceIDR) > 0) {
        priceIDR = Number(existing.priceIDR);
      }
      return {
        ...r,
        priceIDR,
        priceUSD: priceIDR > 0 ? Math.round(priceIDR / 16000) : Number(r.priceUSD || r.price || 0)
      };
    }) : (current.routes || []);

    // IDR-only normalization for airport hubs:
    // surchargeIDR is the only transactional surcharge source; surchargeUSD is display conversion preview
    const normalizedAirports = Array.isArray(airports) ? airports.map((a: any) => {
      let surchargeIDR = Number(a.surchargeIDR || 0);
      const existing = Array.isArray(current.airports) ? current.airports.find((ea: any) => ea.code === a.code) : null;
      if (surchargeIDR <= 0 && existing && Number(existing.surchargeIDR) > 0) {
        surchargeIDR = Number(existing.surchargeIDR);
      }
      return {
        ...a,
        surchargeIDR,
        surchargeUSD: surchargeIDR > 0 ? Math.round(surchargeIDR / 16000) : Number(a.surchargeUSD || 0)
      };
    }) : (current.airports || []);

    const updated = {
      airports: normalizedAirports,
      routes: normalizedRoutes,
      transfers: Array.isArray(current.transfers) ? current.transfers : (Array.isArray(current) ? current : [])
    };
    if (JSON.stringify(current) === JSON.stringify(updated)) {
      return res.json({ success: true, airportTransfers: updated, noop: true });
    }
    await transportRepo.saveCategoryData('airportTransfers', updated);
    console.log('[SQL Persistence] Airport transfers synced to persistent SQL database.');
    res.json({ success: true, airportTransfers: updated });
  } catch (error) {
    res.status(500).json({ error: 'Gagal menyinkronkan data transfer bandara.' });
  }
});

// -------------------------------------------------------------
// TAXI SERVICE REST API (EXCEL IMPORT & PERSISTENT SQL ENGINE)
// -------------------------------------------------------------

app.get(['/api/taxi/all', '/api/taxi'], async (req, res) => {
  try {
    const rawTaxi = await transportRepo.getCategoryData<any>('taxiServices');
    let taxi = (rawTaxi && typeof rawTaxi === 'object' && !Array.isArray(rawTaxi)) ? rawTaxi : null;
    if (!taxi) {
      taxi = {
        masterAreas: [
          { id: "area-sub", code: "SUB", name: "Surabaya", type: "City" },
          { id: "area-mlg", code: "MLG", name: "Malang", type: "City" },
          { id: "area-brm", code: "BRM", name: "Bromo", type: "City" }
        ],
        destinations: [],
        pricingRules: [
          { id: "taxi-rule-sub-mlg", source_id: "area-sub", destination_id: "area-mlg", price_idr: 300000, status: "Active" },
          { id: "taxi-rule-sub-brm", source_id: "area-sub", destination_id: "area-brm", price_idr: 650000, status: "Active" },
          { id: "taxi-rule-sub-mlg-prem", source_id: "area-sub", destination_id: "area-mlg", vehicle_type: "Premium", price_idr: 450000, status: "Active" }
        ],
        areaRules: [
          { id: "ar-brm-surcharge", area_id: "area-brm", surcharge_idr: 50000, surcharge_usd: 4, is_blackout: false, note: "Bromo National Park Entrance Surcharge" }
        ],
        importHistory: [],
        routes: Array.isArray(rawTaxi) ? rawTaxi : []
      };
      await transportRepo.saveCategoryData('taxiServices', taxi);
    }

    const isAdmin = checkIsAdmin(req);
    if (isAdmin) {
      return res.json(taxi);
    }

    // Public-safe projection: excludes internal importHistory
    res.json({
      masterAreas: taxi.masterAreas || [],
      destinations: taxi.destinations || [],
      pricingRules: (taxi.pricingRules || []).filter((r: any) => !r.status || r.status === 'Active'),
      areaRules: taxi.areaRules || []
    });
  } catch (error) {
    res.status(500).json({ error: 'Gagal mengambil database tarif taksi privat.' });
  }
});

app.post('/api/taxi/sync', requireAdminAuth, requirePermission('manageFleet'), async (req, res) => {
  try {
    const payload = req.body;
    const current = (await transportRepo.getCategoryData<any>('taxiServices')) || {};

    const rawPricing = Array.isArray(payload.pricingRules) ? payload.pricingRules : (current.pricingRules || []);
    const normalizedPricing = rawPricing.map((r: any) => {
      const priceIDR = Number(r.price_idr ?? r.priceIDR ?? 0);
      const rawUSD = Number(r.price_usd ?? r.priceUSD ?? 0);
      return {
        ...r,
        price_idr: priceIDR,
        price_usd: (priceIDR > 0) ? Math.round(priceIDR / 16000) : rawUSD
      };
    });

    const rawAreaRules = Array.isArray(payload.areaRules) ? payload.areaRules : (current.areaRules || []);
    const normalizedAreaRules = rawAreaRules.map((ar: any) => {
      const surchargeIDR = Number(ar.surcharge_idr ?? ar.surchargeIDR ?? 0);
      const rawUSD = Number(ar.surcharge_usd ?? ar.surchargeUSD ?? 0);
      return {
        ...ar,
        surcharge_idr: surchargeIDR,
        surcharge_usd: (surchargeIDR > 0) ? Math.round(surchargeIDR / 16000) : rawUSD
      };
    });

    const updated = {
      masterAreas: Array.isArray(payload.masterAreas) ? payload.masterAreas : (current.masterAreas || []),
      destinations: Array.isArray(payload.destinations) ? payload.destinations : (current.destinations || []),
      pricingRules: normalizedPricing,
      areaRules: normalizedAreaRules,
      importHistory: Array.isArray(payload.importHistory) ? payload.importHistory : (current.importHistory || []),
      routes: Array.isArray(payload.routes) ? payload.routes : (current.routes || [])
    };
    await transportRepo.saveCategoryData('taxiServices', updated);
    console.log('[SQL Persistence] Taxi services synced to persistent SQL database.');
    res.json({ success: true, taxiServices: updated });
  } catch (error) {
    res.status(500).json({ error: 'Gagal menyinkronkan database taksi ke server.' });
  }
});

app.post('/api/taxi/import-excel', requireAdminAuth, requirePermission('manageFleet'), async (req, res) => {
  try {
    const { importedRules, historyEntry, masterAreas, destinations } = req.body;
    const taxi = (await transportRepo.getCategoryData<any>('taxiServices')) || {
      masterAreas: [],
      destinations: [],
      pricingRules: [],
      areaRules: [],
      importHistory: []
    };

    if (Array.isArray(masterAreas) && masterAreas.length > 0) {
      taxi.masterAreas = masterAreas;
    }
    if (Array.isArray(destinations) && destinations.length > 0) {
      taxi.destinations = destinations;
    }

    if (Array.isArray(importedRules)) {
      // Upsert rules by id, normalizing IDR authoritative
      const existing = new Map((taxi.pricingRules || []).map((r: any) => [r.id, r]));
      importedRules.forEach(r => {
        const priceIDR = Number(r.price_idr ?? r.priceIDR ?? 0);
        existing.set(r.id, {
          ...r,
          price_idr: priceIDR,
          price_usd: Math.round(priceIDR / 16000)
        });
      });
      taxi.pricingRules = Array.from(existing.values());
    }

    if (historyEntry) {
      taxi.importHistory = [historyEntry, ...(taxi.importHistory || [])];
    }

    await transportRepo.saveCategoryData('taxiServices', taxi);
    console.log(`[SQL Persistence] Taxi Excel imported: ${(importedRules || []).length} rules saved to SQL database.`);
    res.json({ success: true, count: (importedRules || []).length, taxiServices: taxi });
  } catch (error) {
    res.status(500).json({ error: 'Gagal menyimpan hasil import Excel taksi ke database server.' });
  }
});

// -------------------------------------------------------------
// SCHEDULES & BLACKOUT CALENDAR REST API
// -------------------------------------------------------------

app.get('/api/schedules', async (req, res) => {
  try {
    const list = await schedulesRepo.getAll();
    res.json(list);
  } catch (error) {
    res.status(500).json({ error: 'Gagal mengambil data jadwal & blackout.' });
  }
});

app.post('/api/schedules', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const item = req.body;
    if (!item || !item.date) {
      return res.status(400).json({ error: 'Tanggal jadwal wajib diisi.' });
    }
    const saved = await schedulesRepo.save(item);
    res.json({ success: true, schedule: saved });
  } catch (error) {
    res.status(500).json({ error: 'Gagal menyimpan entri jadwal ke database server.' });
  }
});

app.delete('/api/schedules/:id', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    await schedulesRepo.delete(req.params.id);
    res.json({ success: true, id: req.params.id });
  } catch (error) {
    res.status(500).json({ error: 'Gagal menghapus entri jadwal.' });
  }
});

// -------------------------------------------------------------
// OPERATIONS ASSIGNMENTS & RESOURCES REST API (Server Persistent SQL DB)
// Authoritative single source of truth for Fleet, Drivers, Guides & Allocations
// -------------------------------------------------------------
app.get('/api/operations/assignments', requireAdminAuth, requirePermission(['manageBookings', 'manageFleet']), async (req, res) => {
  try {
    const assignments = await assignmentsRepo.getAll();
    res.json({ success: true, assignments });
  } catch (error) {
    console.error('Error fetching operational assignments:', error);
    res.status(500).json({ error: 'Gagal mengambil penugasan operasional dari database server.' });
  }
});

app.post('/api/operations/assignments', requireAdminAuth, requirePermission(['manageBookings', 'manageFleet']), async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || (!payload.bookingCode && !payload.bookingId)) {
      return res.status(400).json({ error: 'Kode booking wajib disertakan untuk penugasan operasional.' });
    }
    const saved = await assignmentsRepo.save(payload);
    console.log(`[SQL Operations] Assignment persisted for booking #${saved.bookingCode} (Driver: ${saved.driverName}, Vehicle: ${saved.vehicleName})`);
    res.json({ success: true, assignment: saved });
  } catch (error) {
    console.error('Error saving operational assignment:', error);
    res.status(500).json({ error: 'Gagal menyimpan penugasan operasional ke database server.' });
  }
});

app.delete('/api/operations/assignments/:key', requireAdminAuth, requirePermission(['manageBookings', 'manageFleet']), async (req, res) => {
  try {
    const key = req.params.key;
    if (!key) {
      return res.status(400).json({ error: 'Key penugasan tidak valid.' });
    }
    const deleted = await assignmentsRepo.delete(key);
    console.log(`[SQL Operations] Assignment deleted for key ${key} (success: ${deleted})`);
    res.json({ success: true, deleted, key });
  } catch (error) {
    console.error('Error deleting operational assignment:', error);
    res.status(500).json({ error: 'Gagal menghapus penugasan operasional dari database server.' });
  }
});

app.get('/api/operations/resources', requireAdminAuth, requirePermission(['manageBookings', 'manageFleet']), async (req, res) => {
  try {
    const resources = await assignmentsRepo.getResources();
    res.json({ success: true, ...resources });
  } catch (error) {
    console.error('Error fetching operational resources:', error);
    res.status(500).json({ error: 'Gagal mengambil data armada, driver, dan pemandu dari database server.' });
  }
});

app.post('/api/operations/resources', requireAdminAuth, requirePermission(['manageBookings', 'manageFleet']), async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ error: 'Format data resources tidak valid.' });
    }
    await assignmentsRepo.saveResources(payload);
    const updated = await assignmentsRepo.getResources();
    res.json({ success: true, ...updated });
  } catch (error) {
    console.error('Error saving operational resources:', error);
    res.status(500).json({ error: 'Gagal menyimpan data armada, driver, dan pemandu ke database server.' });
  }
});

// -------------------------------------------------------------
// REVIEWS AND SERVICE LIMITS REST API (Server Persistent DB)
// -------------------------------------------------------------
app.get('/api/reviews/google', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const result = await getGoogleReviews(forceRefresh);
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({
      configured: false,
      status: 'error',
      source: 'google_places',
      rating: null,
      userRatingsTotal: null,
      reviews: [],
      error: err?.message || 'Gagal memuat ulasan Google Maps.'
    });
  }
});

app.get('/api/reviews', async (req, res) => {
  try {
    const isAdmin = checkIsAdmin(req);
    const service = req.query.service ? String(req.query.service) : undefined;
    const serviceId = req.query.serviceId ? String(req.query.serviceId) : undefined;

    // Public users can ONLY ever see approved reviews; admin can see all
    const onlyApproved = !isAdmin;

    const reviews = await reviewsRepo.getAll({
      onlyApproved,
      service,
      serviceId
    });
    return res.json(reviews);
  } catch (err) {
    return res.status(500).json({ error: 'Gagal mengambil data review.' });
  }
});

app.post('/api/reviews', reviewsLimiter, async (req, res) => {
  try {
    const newRev = req.body;
    const rawAuthor = newRev?.author || newRev?.name || newRev?.userName;
    const rawContent = newRev?.content || newRev?.text || newRev?.comment;
    if (!rawAuthor || !rawContent) {
      return res.status(400).json({ error: 'Data review tidak lengkap: nama dan isi ulasan wajib diisi.' });
    }

    const author = sanitizeHtml(String(rawAuthor).trim()).slice(0, 100);
    const content = sanitizeHtml(String(rawContent).trim()).slice(0, 2000);

    const rawRating = Math.round(Number(newRev.rating));
    const rating = (!isNaN(rawRating) && rawRating >= 1 && rawRating <= 5) ? rawRating : 5;

    const isAdmin = checkIsAdmin(req);
    const status: 'pending' | 'approved' | 'rejected' = (isAdmin && ['pending', 'approved', 'rejected'].includes(String(newRev.status))) ? (newRev.status as any) : 'pending';

    const serviceType = sanitizeHtml(String(newRev.serviceType || newRev.service || 'tour')).slice(0, 50);
    const serviceId = newRev.serviceId ? sanitizeHtml(String(newRev.serviceId)).slice(0, 128) : undefined;
    const serviceName = newRev.serviceName ? sanitizeHtml(String(newRev.serviceName)).slice(0, 255) : undefined;
    const bookingCode = newRev.bookingCode ? sanitizeHtml(String(newRev.bookingCode).trim()).slice(0, 64) : undefined;
    let resolvedServiceId = serviceId;

    // NON-ADMIN BOOKING VALIDATION ENFORCEMENT
    // Required to prevent fabricated/spam reviews
    if (!isAdmin) {
      if (!bookingCode) {
        return res.status(400).json({
          error: 'Kode booking wajib disertakan sebagai bukti verifikasi perjalanan Anda.'
        });
      }

      const booking = await bookingsRepo.getByCode(bookingCode);
      if (!booking) {
        return res.status(404).json({
          error: `Kode booking "${bookingCode}" tidak ditemukan di sistem.`
        });
      }

      // Check booking status eligibility (Confirmed, Completed, or Paid)
      const isEligibleStatus = ['confirmed', 'completed'].includes(String(booking.status || '').toLowerCase()) ||
        String(booking.paymentStatus || '').toLowerCase() === 'paid';
      if (!isEligibleStatus) {
        return res.status(400).json({
          error: 'Hanya pesanan yang telah dikonfirmasi atau selesai yang dapat memberikan ulasan.'
        });
      }

      // Hardened Reviewer Identity Validation
      // Ensures possession of booking code alone cannot impersonate another customer
      const bCustomerName = String(booking.fullName || booking.customerName || '').trim().toLowerCase();
      if (bCustomerName) {
        const aName = author.trim().toLowerCase();
        const aTokens = aName.split(/[\s\-_,()]+/).filter(t => t.length >= 2);
        const bTokens = bCustomerName.split(/[\s\-_,()]+/).filter(t => t.length >= 2);
        const isExactOrSubstring = bCustomerName === aName || bCustomerName.includes(aName) || aName.includes(bCustomerName);
        const hasTokenOverlap = aTokens.some(at => bTokens.some(bt => bt === at || (at.length >= 3 && (bt.includes(at) || at.includes(bt)))));
        if (!isExactOrSubstring && !hasTokenOverlap) {
          return res.status(400).json({
            error: 'Nama pada ulasan tidak sesuai dengan data pemesan pada kode booking ini.'
          });
        }
      }

      // Check service type compatibility
      const bType = String(booking.serviceType || booking.bookingType || (booking as any).type || '').toLowerCase();
      const reqType = serviceType.toLowerCase();
      const isServiceMatched = bType === reqType ||
        (reqType === 'tour' && (bType === 'tour' || bType === 'private-tour')) ||
        (reqType === 'sharetour' && (bType === 'sharetour' || bType === 'shared')) ||
        (reqType === 'gathering' && (bType === 'gathering' || bType === 'event-gathering'));

      if (!isServiceMatched) {
        return res.status(400).json({
          error: `Pesanan "${bookingCode}" terdaftar untuk layanan yang berbeda.`
        });
      }

      // Auto-derive and validate package/trip match using canonical identifier resolution
      if (reqType === 'sharetour' || reqType === 'shared') {
        const potentialBatchId = String(booking.batchId || booking.details?.batchId || booking.serviceId || '');
        const validTripIds = [
          String(booking.tripId || ''),
          String(booking.details?.tripId || ''),
          String(booking.serviceId || ''),
          String(booking.batchId || ''),
          String(booking.details?.batchId || '')
        ].filter(Boolean);

        if (potentialBatchId) {
          try {
            const b = await shareToursRepo.getBatchById(potentialBatchId);
            if (b?.tripId) {
              validTripIds.push(String(b.tripId));
            }
          } catch {}
        }

        // Auto-derive if omitted
        if (!resolvedServiceId) {
          resolvedServiceId = String(booking.tripId || booking.details?.tripId || '');
          if (!resolvedServiceId && potentialBatchId) {
            try {
              const b = await shareToursRepo.getBatchById(potentialBatchId);
              if (b?.tripId) resolvedServiceId = String(b.tripId);
            } catch {}
          }
          if (!resolvedServiceId) {
            resolvedServiceId = String(booking.serviceId || '');
          }
        }

        const isPackageMatched = validTripIds.includes(resolvedServiceId);
        if (!isPackageMatched) {
          return res.status(400).json({
            error: 'Kode booking ini terdaftar untuk paket/trip yang berbeda.'
          });
        }
      } else if (reqType === 'gathering' || reqType === 'event-gathering') {
        const potentialQuoId = String(booking.gatheringQuotationId || booking.details?.quotationId || booking.serviceId || '');
        const validPkgIds = [
          String(booking.details?.packageId || ''),
          String(booking.serviceId || ''),
          String(booking.details?.tripId || ''),
          String(booking.gatheringQuotationId || ''),
          String(booking.details?.quotationId || '')
        ].filter(Boolean);

        if (potentialQuoId) {
          try {
            const q = await gatheringRepo.getQuotationById(potentialQuoId);
            if (q?.packageId) {
              validPkgIds.push(String(q.packageId));
            }
          } catch {}
        }

        // Auto-derive if omitted
        if (!resolvedServiceId) {
          resolvedServiceId = String(booking.details?.packageId || '');
          if (!resolvedServiceId && potentialQuoId) {
            try {
              const q = await gatheringRepo.getQuotationById(potentialQuoId);
              if (q?.packageId) resolvedServiceId = String(q.packageId);
            } catch {}
          }
          if (!resolvedServiceId) {
            resolvedServiceId = String(booking.serviceId || '');
          }
        }

        const isPackageMatched = validPkgIds.includes(resolvedServiceId);
        if (!isPackageMatched) {
          return res.status(400).json({
            error: 'Kode booking ini terdaftar untuk paket/trip yang berbeda.'
          });
        }
      } else {
        // Tour / Default service
        if (!resolvedServiceId) {
          resolvedServiceId = String(booking.serviceId || booking.tripId || booking.details?.tourId || '');
        }

        const validTourIds = [
          String(booking.serviceId || ''),
          String(booking.tripId || ''),
          String(booking.details?.tourId || ''),
          String(booking.details?.tripId || ''),
          String(booking.details?.vehicleId || '')
        ].filter(Boolean);

        const isPackageMatched = validTourIds.length === 0 || validTourIds.includes(resolvedServiceId);
        if (!isPackageMatched) {
          return res.status(400).json({
            error: 'Kode booking ini terdaftar untuk paket/trip yang berbeda.'
          });
        }
      }

      if (!resolvedServiceId) {
        resolvedServiceId = String(booking.serviceId || booking.tripId || booking.bookingCode || 'general');
      }

      // Check duplicate review for the same booking + package
      const existingReviews = await reviewsRepo.findByBookingCodeAndServiceId(bookingCode, resolvedServiceId);
      if (existingReviews.length > 0) {
        return res.status(400).json({
          error: 'Anda sudah pernah mengirimkan ulasan untuk pesanan ini.'
        });
      }
    }

    const reviewItem = {
      id: generateEntityId('rev'),
      author,
      name: author,
      content,
      text: content,
      rating,
      date: newRev.date || new Date().toISOString().split('T')[0],
      service: serviceType,
      serviceType: serviceType,
      serviceId: resolvedServiceId || undefined,
      serviceName,
      bookingCode,
      status,
      country: sanitizeHtml(String(newRev.country || 'Indonesia')).slice(0, 50),
      avatar: newRev.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=150'
    };

    const created = await reviewsRepo.create(reviewItem);
    res.status(201).json(created);
  } catch (err) {
    res.status(500).json({ error: 'Gagal menyimpan ulasan ke database.' });
  }
});

app.patch('/api/reviews/:id/status', requireAdminAuth, requirePermission('manageCMS'), async (req, res) => {
  try {
    const { status } = req.body;
    const updated = await reviewsRepo.updateStatus(req.params.id, status);
    if (!updated) {
      return res.status(404).json({ error: 'Review tidak ditemukan.' });
    }
    res.json({ success: true, review: updated });
  } catch (err) {
    res.status(500).json({ error: 'Gagal memperbarui status ulasan.' });
  }
});

app.get('/api/service-limits', async (req, res) => {
  try {
    const limits = await serviceLimitsRepo.getLimits();
    res.json(limits);
  } catch (err) {
    res.status(500).json({ error: 'Gagal mengambil batas kapasitas layanan.' });
  }
});

app.post('/api/service-limits', requireAdminAuth, requirePermission('manageSettings'), async (req, res) => {
  try {
    const saved = await serviceLimitsRepo.saveLimits(req.body);
    res.json({ success: true, serviceLimits: saved });
  } catch (err) {
    res.status(500).json({ error: 'Gagal menyimpan batas kapasitas layanan.' });
  }
});

// Centralized Exchange Rates API (Base currency: IDR)
app.get('/api/exchange-rates', async (_req, res) => {
  try {
    const rates = await exchangeRatesRepo.getStoredRatesStrict();
    if (!rates) {
      return res.json({
        available: false,
        baseCurrency: 'IDR',
        error: 'Konfigurasi nilai tukar sedang tidak valid atau belum tersedia.',
      });
    }
    return res.json({
      available: true,
      ...rates,
    });
  } catch (err) {
    return res.status(500).json({
      available: false,
      baseCurrency: 'IDR',
      error: 'Gagal mengambil konfigurasi nilai tukar dari server.',
    });
  }
});

app.put('/api/exchange-rates', requireAdminAuth, requirePermission('manageSettings'), async (req: any, res) => {
  try {
    const rawUsd = Number(req.body?.idrPerUsd);
    const rawCny = Number(req.body?.idrPerCny);
    if (!Number.isFinite(rawUsd) || rawUsd < 1000 || rawUsd > 1000000) {
      return res.status(400).json({
        error: 'Nilai tukar USD ke IDR tidak valid (harus angka antara 1.000 dan 1.000.000).',
      });
    }
    if (!Number.isFinite(rawCny) || rawCny < 100 || rawCny > 100000) {
      return res.status(400).json({
        error: 'Nilai tukar CNY ke IDR tidak valid (harus angka antara 100 dan 100.000).',
      });
    }
    const updatedBy = String(req.adminUser?.username || req.adminUser?.name || req.adminUser?.email || 'admin');
    const saved = await exchangeRatesRepo.updateRates({
      idrPerUsd: rawUsd,
      idrPerCny: rawCny,
      updatedBy,
    });
    return res.json({
      success: true,
      available: true,
      ...saved,
    });
  } catch (err: any) {
    return res.status(400).json({
      error: err?.message || 'Gagal memperbarui konfigurasi nilai tukar.',
    });
  }
});

// -------------------------------------------------------------
// Admin Auto-Save Draft Storage API (Isolated from Production Data, SQL-backed)
// Authoritative single source of truth: admin_drafts table in SQL
// -------------------------------------------------------------

app.get('/api/admin/drafts', requireAdminAuth, requirePermission(['manageTours', 'manageFleet']), async (req, res) => {
  try {
    const key = req.query.key as string;
    if (key) {
      const draft = await draftsRepo.getByKey(key);
      return res.json({ draft });
    }
    const drafts = await draftsRepo.getAll();
    res.json({ drafts });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve drafts' });
  }
});

app.post('/api/admin/drafts', requireAdminAuth, requirePermission(['manageTours', 'manageFleet']), async (req, res) => {
  try {
    const draft = req.body;
    if (!draft || !draft.key) {
      return res.status(400).json({ error: 'Draft key is required' });
    }
    await draftsRepo.save(draft.key, draft);
    res.json({ success: true, key: draft.key });
  } catch (err) {
    console.error('Failed to persist admin draft:', err);
    res.status(500).json({ error: 'Failed to save draft to persistent database' });
  }
});

app.delete('/api/admin/drafts/:key', requireAdminAuth, requirePermission(['manageTours', 'manageFleet']), async (req, res) => {
  try {
    await draftsRepo.delete(req.params.key);
    res.json({ success: true, key: req.params.key });
  } catch (err) {
    console.error('Failed to delete admin draft:', err);
    res.status(500).json({ error: 'Failed to delete draft from persistent database' });
  }
});

// -------------------------------------------------------------
// Builder Custom Taxi Routes & Airport Transfers API
// -------------------------------------------------------------

app.get('/api/builder/taxi-routes', requireAdminAuth, requirePermission('manageFleet'), async (req, res) => {
  try {
    const routes = await transportRepo.getTaxiRoutes();
    res.json(routes);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch builder taxi routes' });
  }
});

app.post('/api/builder/taxi-routes/sync', requireAdminAuth, requirePermission('manageFleet'), async (req, res) => {
  try {
    const { routes } = req.body;
    const incoming = Array.isArray(routes) ? routes : [];
    const currentRoutes = await transportRepo.getTaxiRoutes();
    const currentMap = new Map((Array.isArray(currentRoutes) ? currentRoutes : []).map((r: any) => [r.id, r]));

    const normalized = incoming.map((r: any) => {
      const existing = currentMap.get(r.id);
      let priceIDR = Number(r.priceIDR ?? r.price_idr ?? 0);
      if (priceIDR <= 0 && existing) {
        priceIDR = Number(existing.priceIDR ?? existing.price_idr ?? 0);
      }
      return {
        ...r,
        priceIDR,
        price_idr: priceIDR,
        price: Math.round(priceIDR / 16000)
      };
    });

    await transportRepo.saveTaxiRoutes(normalized);
    console.log('[Persistence] Builder Taxi Routes synced to SQL database.');
    res.json({ success: true, routes: await transportRepo.getTaxiRoutes() });
  } catch (error) {
    res.status(500).json({ error: 'Failed to sync builder taxi routes' });
  }
});

app.get('/api/builder/airport-transfers', requireAdminAuth, requirePermission('manageFleet'), async (req, res) => {
  try {
    const transfers = await transportRepo.getAirportTransfers();
    res.json(transfers);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch builder airport transfers' });
  }
});

app.post('/api/builder/airport-transfers/sync', requireAdminAuth, requirePermission('manageFleet'), async (req, res) => {
  try {
    const { transfers } = req.body;
    const incoming = Array.isArray(transfers) ? transfers : [];
    const currentTransfers = await transportRepo.getAirportTransfers();

    // IDR-only normalization for builder transfers:
    // 1. Transactional price source must be priceIDR.
    // 2. Do not use priceUSD as an independent transactional source.
    // 3. Preserve existing valid IDR route data if incoming priceIDR is missing or invalid.
    const normalizedTransfers = incoming.map((t: any) => {
      const existing = currentTransfers.find((c: any) => c.id === t.id);
      let priceIDR = Number(t.priceIDR || 0);
      if (priceIDR <= 0 && existing && Number(existing.priceIDR) > 0) {
        priceIDR = Number(existing.priceIDR);
      }
      return {
        ...t,
        priceIDR,
        price: priceIDR > 0 ? Math.round(priceIDR / 16000) : 0 // read-only USD display
      };
    });

    await transportRepo.saveAirportTransfers(normalizedTransfers);
    console.log('[Persistence] Builder Airport Transfers synced to SQL database.');
    res.json({ success: true, transfers: await transportRepo.getAirportTransfers() });
  } catch (error) {
    res.status(500).json({ error: 'Failed to sync builder airport transfers' });
  }
});

// -------------------------------------------------------------
// Share Tour Database & Core API Routes
// -------------------------------------------------------------

app.get('/api/db', async (req, res) => {
  try {
    const isAdmin = checkIsAdmin(req);
    const trips = await shareToursRepo.getAllTrips({ all: isAdmin });
    const batches = await shareToursRepo.getAllBatches();
    const mainTours = await toursRepo.getAll({ all: isAdmin });
    const bookings = isAdmin ? await bookingsRepo.getAll() : [];
    const reviews = await reviewsRepo.getAll(isAdmin);
    const schedules = await schedulesRepo.getAll();
    const serviceLimits = await serviceLimitsRepo.getLimits();

    if (!isAdmin) {
      return res.json({
        trips: trips
          .filter((t: any) => t.status !== 'archived' && !t.isArchived && !t.isDeleted)
          .map(projectPublicTrip),
        batches: batches
          .filter((b: any) => !b.isArchived && !b.isDeleted)
          .map(projectPublicBatch),
        bookings: [],
        mainTours: mainTours
          .filter((t: any) => t.status !== 'archived' && !t.isArchived && !t.isDeleted)
          .map(projectPublicMainTour),
        vehicles: [],
        reviews,
        schedules,
        serviceLimits,
        tripsRevision: 1
      });
    }
    res.json({
      trips,
      batches,
      bookings,
      mainTours,
      vehicles: [],
      reviews,
      schedules,
      serviceLimits,
      tripsRevision: 1
    });
  } catch (err) {
    console.error('Failed to read database state from SQL:', err);
    res.status(500).json({ error: 'Failed to read database state' });
  }
});

app.get('/api/trips', async (req, res) => {
  try {
    const isAdmin = checkIsAdmin(req);
    const trips = await shareToursRepo.getAllTrips({ all: isAdmin });
    res.setHeader('X-Trips-Revision', '1');
    res.setHeader('Cache-Control', 'no-store');
    if (isAdmin) {
      return res.json(trips);
    }
    const publicTrips = trips
      .filter((t: any) => t.status !== 'archived' && !t.isArchived && !t.isDeleted)
      .map(projectPublicTrip);
    res.json(publicTrips);
  } catch (err) {
    console.error('Failed to fetch trips from SQL database:', err);
    res.status(500).json({ error: 'Failed to fetch trips' });
  }
});

app.get('/api/trips/:id', async (req, res) => {
  try {
    const trip = await shareToursRepo.getTripById(req.params.id);
    if (!trip) {
      return res.status(404).json({ error: 'Trip not found' });
    }
    const isAdmin = checkIsAdmin(req);
    if (!isAdmin && (trip.status === 'archived' || (trip as any).isArchived || (trip as any).isDeleted)) {
      return res.status(404).json({ error: 'Trip not found' });
    }
    res.json(isAdmin ? trip : projectPublicTrip(trip));
  } catch (err) {
    console.error('Failed to fetch trip from SQL database:', err);
    res.status(500).json({ error: 'Failed to fetch trip' });
  }
});

app.post('/api/import-bulk', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const { trips: newTrips, batches: newBatches, mode } = req.body;

    if (!Array.isArray(newTrips) && !Array.isArray(newBatches)) {
      return res.status(400).json({ error: 'Payload tidak valid: trips atau batches harus berupa array.' });
    }

    let savedTripsCount = 0;
    if (Array.isArray(newTrips)) {
      for (const t of newTrips) {
        if (t && t.id) {
          const existing = await shareToursRepo.getTripById(t.id);
          if (existing) {
            await shareToursRepo.updateTrip(t.id, t);
          } else {
            await shareToursRepo.createTrip(t);
          }
          savedTripsCount++;
        }
      }
    }

    let savedBatchesCount = 0;
    if (Array.isArray(newBatches)) {
      for (const b of newBatches) {
        if (b && b.id) {
          const existing = await shareToursRepo.getBatchById(b.id);
          if (existing) {
            await shareToursRepo.updateBatch(b.id, b);
          } else {
            await shareToursRepo.createBatch(b);
          }
          savedBatchesCount++;
        }
      }
    }

    const allTrips = await shareToursRepo.getAllTrips({ all: true });
    const allBatches = await shareToursRepo.getAllBatches();

    console.log(`[Persistence Verified] Bulk import into SQL succeeded (mode=${mode || 'append'}, totalTrips=${allTrips.length}, totalBatches=${allBatches.length})`);

    res.json({
      success: true,
      tripsCount: allTrips.length,
      batchesCount: allBatches.length,
      revision: 1
    });
  } catch (error: any) {
    console.error('Failed to process bulk import of trips and batches into SQL:', error);
    res.status(500).json({ error: 'Failed to process bulk import of trips and batches' });
  }
});

app.post('/api/trips', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const payload = { ...(req.body || {}) };
    let derivedWni: number | undefined;
    let derivedWna: number | undefined;
    if (payload.pricingConfig && typeof payload.pricingConfig === 'object' && payload.pricingConfig.method) {
      const validation = validatePricingConfig(payload.pricingConfig);
      if (!validation.valid) {
        return res.status(400).json({
          error: validation.errors[0] || 'Konfigurasi harga tidak valid.',
          errors: validation.errors
        });
      }
      if (!payload.pricingConfig.isPricingDraft) {
        const refPrices = deriveReferencePricesFromConfig(payload.pricingConfig);
        if (refPrices.wniIDR > 0) derivedWni = refPrices.wniIDR;
        if (refPrices.wnaIDR > 0) derivedWna = refPrices.wnaIDR;
      }
    }

    const tripCoverInput = payload.coverImage || payload.image;
    const tripGalleryCheck = normalizeAndValidateGalleryUrls(payload.gallery, tripCoverInput);
    if (!tripGalleryCheck.valid) {
      return res.status(400).json({ error: tripGalleryCheck.error });
    }

    if (tripGalleryCheck.galleryProvided) {
      payload.gallery = await sanitizeAndPersistImages(tripGalleryCheck.gallery, 'sharetour-gallery');
      const unifiedCover = payload.gallery[0] || '';
      payload.image = unifiedCover;
      payload.coverImage = unifiedCover;
    } else if (tripGalleryCheck.cover) {
      const persistedCover = await sanitizeAndPersistImage(tripGalleryCheck.cover, 'sharetour');
      payload.image = persistedCover;
      payload.coverImage = persistedCover;
    }
    const explicitWna = payload.wnaPriceIDR !== undefined && Number(payload.wnaPriceIDR) > 0 ? Number(payload.wnaPriceIDR) : undefined;
    const rawWni = payload.startingPriceIDR !== undefined
      ? Number(payload.startingPriceIDR)
      : (payload.wniPrice !== undefined ? Number(payload.wniPrice) : (Number(payload.price) >= 10000 ? Number(payload.price) : undefined));
    const explicitWni = rawWni !== undefined && rawWni > 0 ? rawWni : undefined;

    const wniPriceIDR = derivedWni ?? explicitWni;
    const wnaPriceIDR = derivedWna ?? explicitWna;

    const created = await shareToursRepo.createTrip({
      ...payload,
      ...(wniPriceIDR !== undefined ? { startingPriceIDR: wniPriceIDR, wniPrice: wniPriceIDR, price: wniPriceIDR } : {}),
      ...(wnaPriceIDR !== undefined ? { wnaPriceIDR } : {})
    });
    console.log(`[Persistence Verified] Trip saved in SQL database: ${created.title} (${created.id})`);
    res.status(201).json(created);
  } catch (err: any) {
    console.error('Error saving trip to SQL database:', err);
    res.status(500).json({ error: err?.message || 'Failed to save trip' });
  }
});

app.put('/api/trips/:id', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const payload = { ...(req.body || {}) };
    let derivedWni: number | undefined;
    let derivedWna: number | undefined;
    if (payload.pricingConfig && typeof payload.pricingConfig === 'object' && payload.pricingConfig.method) {
      const validation = validatePricingConfig(payload.pricingConfig);
      if (!validation.valid) {
        return res.status(400).json({
          error: validation.errors[0] || 'Konfigurasi harga tidak valid.',
          errors: validation.errors
        });
      }
      if (!payload.pricingConfig.isPricingDraft) {
        const refPrices = deriveReferencePricesFromConfig(payload.pricingConfig);
        if (refPrices.wniIDR > 0) derivedWni = refPrices.wniIDR;
        if (refPrices.wnaIDR > 0) derivedWna = refPrices.wnaIDR;
      }
    }

    const tripUpdateCoverInput = payload.coverImage || payload.image;
    const tripUpdateGalleryCheck = normalizeAndValidateGalleryUrls(payload.gallery, tripUpdateCoverInput);
    if (!tripUpdateGalleryCheck.valid) {
      return res.status(400).json({ error: tripUpdateGalleryCheck.error });
    }

    if (tripUpdateGalleryCheck.galleryProvided) {
      payload.gallery = await sanitizeAndPersistImages(tripUpdateGalleryCheck.gallery, 'sharetour-gallery');
      const unifiedCover = payload.gallery[0] || '';
      payload.image = unifiedCover;
      payload.coverImage = unifiedCover;
    } else if (tripUpdateGalleryCheck.cover) {
      const persistedCover = await sanitizeAndPersistImage(tripUpdateGalleryCheck.cover, 'sharetour');
      payload.image = persistedCover;
      payload.coverImage = persistedCover;
    }
    const explicitWna = payload.wnaPriceIDR !== undefined ? Number(payload.wnaPriceIDR) : undefined;
    const rawWni = payload.startingPriceIDR !== undefined
      ? Number(payload.startingPriceIDR)
      : (payload.wniPrice !== undefined ? Number(payload.wniPrice) : (Number(payload.price) >= 10000 ? Number(payload.price) : undefined));
    const explicitWni = rawWni !== undefined && rawWni > 0 ? rawWni : undefined;

    const wniPriceIDR = derivedWni ?? explicitWni;
    const wnaPriceIDR = derivedWna ?? explicitWna;

    const updated = await shareToursRepo.updateTrip(req.params.id, {
      ...payload,
      ...(wniPriceIDR !== undefined ? { startingPriceIDR: wniPriceIDR, wniPrice: wniPriceIDR, price: wniPriceIDR } : {}),
      ...(wnaPriceIDR !== undefined ? { wnaPriceIDR } : {})
    });
    if (!updated) {
      return res.status(404).json({ error: 'Trip not found' });
    }
    console.log(`[Persistence Verified] Trip updated in SQL database: ${updated.title} (${req.params.id})`);
    res.json(updated);
  } catch (err: any) {
    console.error('Error updating trip in SQL database:', err);
    res.status(500).json({ error: err?.message || 'Failed to update trip' });
  }
});

app.post('/api/trips/:id/duplicate', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const duplicated = await shareToursRepo.duplicateTrip(req.params.id);
    if (!duplicated) {
      return res.status(404).json({ error: 'Trip tidak ditemukan untuk digandakan.' });
    }
    return res.status(201).json(duplicated);
  } catch (err: any) {
    console.error('Error duplicating trip:', err);
    return res.status(500).json({ error: err?.message || 'Gagal menggandakan trip.' });
  }
});

app.patch('/api/trips/:id/status', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const status = String(req.body?.status || '').trim();
    if (!['published', 'draft', 'archived'].includes(status)) {
      return res.status(400).json({ error: 'Status tidak valid. Gunakan published, draft, atau archived.' });
    }
    const updated = await shareToursRepo.updateTrip(req.params.id, {
      status: status as 'published' | 'draft' | 'archived'
    });
    if (!updated) {
      return res.status(404).json({ error: 'Trip tidak ditemukan.' });
    }
    return res.json(updated);
  } catch (err: any) {
    console.error('Error updating trip status:', err);
    return res.status(500).json({ error: err?.message || 'Gagal memperbarui status trip.' });
  }
});

app.delete('/api/trips/:id', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const result = await shareToursRepo.deleteTrip(req.params.id);
    if (!result.success) {
      return res.status(404).json({ error: 'Trip tidak ditemukan.' });
    }
    console.log(`[Persistence Verified] Trip ${result.mode}: ${req.params.id} (bookings: ${result.bookingCount})`);
    res.json({
      success: true,
      id: req.params.id,
      mode: result.mode,
      bookingCount: result.bookingCount,
      message: result.mode === 'archived'
        ? `Open Trip memiliki ${result.bookingCount} riwayat booking sehingga diarsipkan secara aman (soft delete).`
        : 'Trip berhasil dihapus dari database.'
    });
  } catch (err: any) {
    console.error('Error deleting trip from SQL database:', err);
    res.status(500).json({ error: err?.message || 'Failed to delete trip' });
  }
});

app.get('/api/batches', async (req, res) => {
  try {
    const tripId = req.query.tripId as string | undefined;
    const includeArchived = req.query.includeArchived === 'true';
    const batches = await shareToursRepo.getAllBatches(tripId);
    const isAdmin = checkIsAdmin(req);
    const activeBatches = includeArchived && isAdmin
      ? batches
      : batches.filter((b: any) => !b.isArchived && !b.isDeleted && b.status !== 'archived');
    res.setHeader('Cache-Control', 'no-store');
    if (isAdmin) {
      return res.json(activeBatches);
    }
    res.json(activeBatches.map(projectPublicBatch));
  } catch (err) {
    console.error('Failed to fetch batches from SQL database:', err);
    res.status(500).json({ error: 'Failed to fetch batches' });
  }
});

app.get('/api/batches/:id', async (req, res) => {
  try {
    const batch = await shareToursRepo.getBatchById(req.params.id);
    if (!batch) {
      return res.status(404).json({ error: 'Batch not found' });
    }
    const isAdmin = checkIsAdmin(req);
    if (!isAdmin && ((batch as any).isArchived || (batch as any).isDeleted || batch.status === 'archived')) {
      return res.status(404).json({ error: 'Batch not found' });
    }
    res.json(isAdmin ? batch : projectPublicBatch(batch));
  } catch (err) {
    console.error('Failed to fetch batch from SQL database:', err);
    res.status(500).json({ error: 'Failed to fetch batch' });
  }
});

app.post('/api/batches', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const payload = { ...req.body };
    if (!payload.price || Number(payload.price) < 10000) {
      const trip = payload.tripId ? await shareToursRepo.getTripById(payload.tripId) : null;
      if (trip) {
        payload.price = Number(trip.startingPriceIDR ?? (trip as any).wniPrice ?? 0);
      }
    }
    const created = await shareToursRepo.createBatch(payload);
    console.log(`[Persistence Verified] Batch saved in SQL database: ${created.id}`);
    res.status(201).json(created);
  } catch (err: any) {
    console.error('Error creating batch in SQL database:', err);
    res.status(500).json({ error: err?.message || 'Failed to create batch' });
  }
});

app.put('/api/batches/:id', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const updated = await shareToursRepo.updateBatch(req.params.id, req.body);
    if (!updated) {
      return res.status(404).json({ error: 'Batch not found' });
    }
    console.log(`[Persistence Verified] Batch updated in SQL database: ${updated.id}`);
    res.json(updated);
  } catch (err: any) {
    console.error('Error updating batch in SQL database:', err);
    res.status(500).json({ error: err?.message || 'Failed to update batch' });
  }
});

app.delete('/api/batches/:id', requireAdminAuth, requirePermission('manageTours'), async (req, res) => {
  try {
    const deleted = await shareToursRepo.deleteBatch(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Batch not found' });
    }
    res.json({ success: true, id: req.params.id, mode: 'deleted' });
  } catch (err: any) {
    console.error('Error deleting batch from SQL database:', err);
    res.status(500).json({ error: err?.message || 'Failed to delete batch' });
  }
});

app.post('/api/bookings', async (req, res) => {
  return await bookingMutex.runExclusive(async () => {
    let reservedPromoCode: string | undefined = undefined;
    let isSeatsDecremented = false;
    let decrementedBatchId: string | undefined = undefined;
    let decrementedSeatsCount = 0;
    let acquiredHoldBookingId: string | undefined = undefined;
    try {
      const payload = req.body || {};

      const rawWniCandidate = payload.wniCount ?? payload.details?.wniCount ?? payload.participantData?.wniCount;
      const rawWnaCandidate = payload.wnaCount ?? payload.details?.wnaCount ?? payload.participantData?.wnaCount;
      const hasSplitCounts = rawWniCandidate !== undefined || rawWnaCandidate !== undefined;
      const rawWniNum = rawWniCandidate !== undefined ? Number(rawWniCandidate) : 0;
      const rawWnaNum = rawWnaCandidate !== undefined ? Number(rawWnaCandidate) : 0;
      if ((Number.isFinite(rawWniNum) && rawWniNum < 0) || (Number.isFinite(rawWnaNum) && rawWnaNum < 0)) {
        return res.status(400).json({
          error: 'Jumlah peserta WNI/WNA tidak boleh bernilai negatif.',
          code: 'INVALID_PARTICIPANT_COUNT'
        });
      }
      const parsedWniCount = hasSplitCounts ? Math.max(0, Math.floor(rawWniNum || 0)) : 0;
      const parsedWnaCount = hasSplitCounts ? Math.max(0, Math.floor(rawWnaNum || 0)) : 0;

      const explicitRawNationality = String(
        payload.nationalityType ||
        payload.details?.nationalityType ||
        payload.participantData?.nationalityType ||
        ''
      ).trim().toUpperCase();

      if (explicitRawNationality === 'MIXED') {
        return res.status(400).json({
          error: 'Satu booking hanya boleh memilih satu kategori kewarganegaraan (WNI atau WNA), tidak dapat digabung dalam satu pesanan.',
          code: 'MIXED_NATIONALITY_NOT_ALLOWED'
        });
      }

      if (hasSplitCounts && parsedWniCount > 0 && parsedWnaCount > 0) {
        return res.status(400).json({
          error: 'Satu booking hanya boleh memilih satu kategori kewarganegaraan (WNI atau WNA). Peserta WNI dan WNA tidak dapat digabung dalam satu booking.',
          code: 'MIXED_NATIONALITY_NOT_ALLOWED'
        });
      }

      if (hasSplitCounts && explicitRawNationality) {
        const isExplicitWni = explicitRawNationality === 'WNI';
        const isExplicitWna =
          explicitRawNationality === 'WNA' ||
          explicitRawNationality === 'WNA_CHINA' ||
          explicitRawNationality === 'WNA_EUROPE';
        if ((isExplicitWni && parsedWnaCount > 0) || (isExplicitWna && parsedWniCount > 0)) {
          return res.status(400).json({
            error: 'Kategori kewarganegaraan tidak sesuai dengan jumlah peserta yang dikirim.',
            code: 'NATIONALITY_CATEGORY_MISMATCH'
          });
        }
      }

      const rawCount = hasSplitCounts
        ? (parsedWniCount + parsedWnaCount)
        : (payload.participantsCount ?? payload.details?.guests ?? 1);
      const count = Math.floor(Number(rawCount));
      const isGatheringBooking = payload.serviceType === 'gathering' || payload.type === 'gathering' || payload.serviceType === 'EVENT_GATHERING';
      const maxCount = isGatheringBooking ? 2000 : 200;
      if (isNaN(count) || count < 1 || count > maxCount) {
        return res.status(400).json({ error: `Jumlah peserta harus berupa angka positif antara 1 dan ${maxCount}.` });
      }

      const cleanEmail = String(payload.email || payload.customerEmail || payload.participantData?.email || '').trim().toLowerCase();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ error: 'Format alamat email tidak valid.' });
      }

      const sanitizedName = String(
        payload.fullName || payload.customerName || payload.participantData?.name || payload.details?.fullName || 'Traveler'
      ).trim().slice(0, 100);

      const sanitizedPhone = String(
        payload.phone || payload.customerPhone || payload.participantData?.whatsapp || payload.details?.whatsapp || 'N/A'
      ).trim().slice(0, 30);

      const isAdmin = checkIsAdmin(req);
      if (isAdmin && payload.bookingCode) {
        const adminBooking = {
          id: payload.id || generateEntityId('book'),
          bookingCode: String(payload.bookingCode).trim().toUpperCase(),
          serviceType: payload.serviceType || 'tour',
          serviceId: payload.serviceId || undefined,
          serviceName: payload.serviceName || 'Direct Booking',
          bookingType: payload.bookingType || payload.serviceType || 'tour',
          tourBookingType: payload.tourBookingType || payload.bookingType || undefined,
          departureDate: payload.departureDate || payload.details?.departureDate || new Date().toISOString().split('T')[0],
          fullName: sanitizedName || payload.fullName || payload.customerName || 'Customer',
          customerName: sanitizedName || payload.customerName || payload.fullName || 'Customer',
          email: cleanEmail || payload.email || 'customer@example.com',
          customerEmail: cleanEmail || payload.customerEmail || payload.email || 'customer@example.com',
          phone: sanitizedPhone || payload.phone || payload.customerPhone || '-',
          customerPhone: sanitizedPhone || payload.customerPhone || payload.phone || '-',
          participantsCount: Math.max(1, count || 1),
          participantsNames: payload.participantsNames || [sanitizedName || 'Customer'],
          status: payload.status || 'Confirmed',
          paymentStatus: payload.paymentStatus || 'Paid',
          totalPrice: Number(payload.totalPrice) || 0,
          totalPriceIDR: Number(payload.totalPriceIDR) || Number(payload.totalPrice) || 0,
          baseAmount: Number(payload.baseAmount) || 0,
          uniqueCode: Number(payload.uniqueCode) || 0,
          paymentAmount: Number(payload.paymentAmount) || Number(payload.totalPriceIDR) || 0,
          currency: payload.currency || 'IDR',
          createdAt: payload.createdAt || new Date().toISOString(),
          tripId: payload.tripId || payload.details?.tripId || undefined,
          tripTitle: payload.tripTitle || payload.details?.tripTitle || undefined,
          batchId: payload.batchId || payload.details?.batchId || undefined,
          gatheringRequestId: payload.gatheringRequestId || payload.details?.requestId || undefined,
          gatheringQuotationId: payload.gatheringQuotationId || payload.details?.quotationId || undefined,
          gatheringQuotationVersion: payload.gatheringQuotationVersion || payload.details?.currentVersion || undefined,
          details: payload.details || {}
        };
        const savedBooking = await bookingsRepo.create(adminBooking as any);
        return res.status(201).json(savedBooking);
      }

      // Determine booking type explicitly: 'shared' (Open Trip) vs 'private' (Private Tour / Services)
      const isShared = payload.bookingType === 'shared' || payload.tourBookingType === 'shared' || (Boolean(payload.batchId) && payload.bookingType !== 'private');

      if (isShared) {
        // -------------------------------------------------------------
        // SHARE TOUR / OPEN TRIP BOOKING FLOW (Admin-Scheduled Batches)
        // -------------------------------------------------------------
        if (!payload.batchId) {
          return res.status(400).json({ error: 'batchId diperlukan untuk Share Tour / Open Trip.' });
        }

        const batch = await shareToursRepo.getBatchById(payload.batchId);
        if (!batch) {
          return res.status(404).json({ error: 'Batch tanggal keberangkatan tidak ditemukan.' });
        }

        if ((batch as any).isArchived || (batch as any).isDeleted || batch.status === 'archived') {
          return res.status(404).json({ error: 'Batch keberangkatan ini telah diarsipkan dan tidak dapat dipesan.' });
        }

        // Resolve canonical trip for the batch
        const batchTrip = batch.tripId ? await shareToursRepo.getTripById(batch.tripId) : null;

        // Resolve canonical trip requested by the payload
        const requestedTrip = payload.tripId ? await shareToursRepo.getTripById(payload.tripId) : null;

        // Validate batch ↔ trip relationship:
        // A batch matches the trip if:
        // 1. Direct string equality: batch.tripId === payload.tripId
        // 2. Canonical trip match: both resolve to the same trip entity (batchTrip.id === requestedTrip.id)
        // 3. Batch tripId matches requestedTrip id or slug
        // 4. Payload tripId matches batchTrip id or slug
        let isBatchMatchingTrip = false;
        if (!payload.tripId) {
          isBatchMatchingTrip = Boolean(batchTrip);
        } else if (batch.tripId === payload.tripId) {
          isBatchMatchingTrip = true;
        } else if (batchTrip && requestedTrip) {
          isBatchMatchingTrip = (batchTrip.id === requestedTrip.id);
        } else if (requestedTrip) {
          isBatchMatchingTrip = (batch.tripId === requestedTrip.id || (Boolean(requestedTrip.slug) && batch.tripId === requestedTrip.slug));
        } else if (batchTrip) {
          isBatchMatchingTrip = (payload.tripId === batchTrip.id || (Boolean(batchTrip.slug) && payload.tripId === batchTrip.slug));
        }

        if (!isBatchMatchingTrip) {
          return res.status(400).json({ error: 'Batch keberangkatan tidak sesuai dengan trip yang dipilih.' });
        }

        // Validate batch departure date is not in the past (strictly Asia/Jakarta)
        const todayOtStr = getTodayJakartaISO();
        const batchDateNormalized = normalizeJakartaDate(String(batch.departureDate || '').slice(0, 10)) || String(batch.departureDate || '').slice(0, 10);
        if (batchDateNormalized && /^\d{4}-\d{2}-\d{2}$/.test(batchDateNormalized) && batchDateNormalized < todayOtStr) {
          return res.status(400).json({
            error: 'Tanggal keberangkatan batch ini sudah lewat dan tidak lagi menerima pemesanan baru.',
            code: 'BATCH_DATE_EXPIRED'
          });
        }

        if (batch.status === 'Closed' || batch.availableSeats < count) {
          return res.status(409).json({
            error: 'Sisa kuota untuk tanggal keberangkatan ini tidak mencukupi atau telah ditutup.',
            code: batch.status === 'Closed' ? 'DATE_CLOSED' : 'SLOT_UNAVAILABLE'
          });
        }

        const trip = requestedTrip || batchTrip;
        if (trip && (trip.status === 'archived' || (trip as any).isArchived || (trip as any).isDeleted)) {
          return res.status(404).json({ error: 'Trip ini telah diarsipkan dan tidak lagi menerima pemesanan baru.' });
        }

        const canonicalTripId = trip ? trip.id : (payload.tripId || batch.tripId);

        // Authoritative Server-Side Nationality & Split WNI/WNA Validation (no guessing / no WNA->WNI fallback)
        const rawNationality = String(
          payload.nationalityType ||
          payload.details?.nationalityType ||
          payload.participantData?.nationalityType ||
          'WNI'
        ).trim();
        const nationalityType: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' =
          rawNationality === 'WNA_CHINA' ? 'WNA_CHINA' :
          rawNationality === 'WNA_EUROPE' ? 'WNA_EUROPE' :
          rawNationality === 'WNA' ? 'WNA' : 'WNI';

        const otWniCount = hasSplitCounts ? parsedWniCount : (nationalityType === 'WNI' ? count : 0);
        const otWnaCount = hasSplitCounts ? parsedWnaCount : (nationalityType === 'WNI' ? 0 : count);
        if (otWniCount > 0 && otWnaCount > 0) {
          return res.status(400).json({
            error: 'Satu booking hanya boleh memilih satu kategori kewarganegaraan (WNI atau WNA).',
            code: 'MIXED_NATIONALITY_NOT_ALLOWED'
          });
        }
        const otTotalCount = otWniCount + otWnaCount;
        if (otTotalCount < 1) {
          return res.status(400).json({ error: 'Minimal harus ada 1 peserta WNI atau WNA.' });
        }
        const otResolvedNationality: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' =
          otWnaCount > 0 ? (nationalityType === 'WNI' ? 'WNA' : nationalityType) : 'WNI';

        const baseMixedPricing = calculateMixedShareTourPricing(
          trip || { price: 0 },
          batch,
          otWniCount,
          otWnaCount
        );

        // Apply server-authoritative Seasonal Pricing for Share Tour if configured for this trip & date
        const otFallbackNormalWNI = Math.round(
          Number(batch.price || trip?.startingPriceIDR || trip?.wniPrice || trip?.price) || 0
        );
        const otFallbackNormalWNA = Math.round(
          Number(batch.wnaPriceIDR || trip?.wnaPriceIDR || (trip?.startingPrice ? trip.startingPrice * 16000 : 0)) || 0
        );
        const otSeasonalResolved = batchDateNormalized
          ? await pricingAvailabilityRepo.resolveProductDatePricing({
              productType: 'share_tour',
              productId: canonicalTripId,
              departureDate: batchDateNormalized,
              fallbackNormalWNI: otFallbackNormalWNI,
              fallbackNormalWNA: otFallbackNormalWNA,
            })
          : null;

        let mixedPricing = baseMixedPricing;
        if (
          otSeasonalResolved &&
          (otSeasonalResolved.config?.seasonalPricingEnabled || otSeasonalResolved.seasonal.isSeasonalOverride) &&
          otSeasonalResolved.seasonal.isSeasonalOverride
        ) {
          const appliedOt = applySeasonalPriceToMixedQuote({
            baseWniUnitIDR: baseMixedPricing.wniUnitPriceIDR,
            baseWnaUnitIDR: baseMixedPricing.wnaUnitPriceIDR,
            baseWniSubtotalIDR: baseMixedPricing.wniSubtotalIDR,
            baseWnaSubtotalIDR: baseMixedPricing.wnaSubtotalIDR,
            wniCount: baseMixedPricing.wniCount,
            wnaCount: baseMixedPricing.wnaCount,
            seasonal: otSeasonalResolved.seasonal,
          });
          mixedPricing = {
            ...baseMixedPricing,
            wniUnitPriceIDR: appliedOt.wniUnitPriceIDR,
            wnaUnitPriceIDR: appliedOt.wnaUnitPriceIDR,
            wniSubtotalIDR: appliedOt.wniSubtotalIDR,
            wnaSubtotalIDR: appliedOt.wnaSubtotalIDR,
            totalPriceIDR: appliedOt.totalPriceIDR,
            totalPriceUSD: Math.round(appliedOt.totalPriceIDR / 16000),
          };
        }

        const pricingResult = {
          unitPriceIDR: otWnaCount > 0 && otWniCount === 0 ? mixedPricing.wnaUnitPriceIDR : mixedPricing.wniUnitPriceIDR,
          unitPriceUSD: mixedPricing.totalPax > 0 ? Math.round((mixedPricing.totalPriceIDR / mixedPricing.totalPax) / 16000) : 0,
          totalPriceIDR: mixedPricing.totalPriceIDR,
          pricingMethod: mixedPricing.pricingMethod,
          matchedTierLabel: mixedPricing.matchedTierLabel
        };

        if (otWniCount > 0 && !mixedPricing.wniAvailable) {
          return res.status(400).json({
            error: 'Harga WNI untuk batch Open Trip ini belum tersedia atau belum dipublikasikan oleh Admin.',
            code: 'MISSING_WNI_IDR_PRICE'
          });
        }
        if (otWnaCount > 0 && !mixedPricing.wnaAvailable) {
          return res.status(400).json({
            error: 'Harga WNA untuk batch Open Trip ini belum tersedia atau belum dipublikasikan oleh Admin. Silakan hubungi Admin untuk konfirmasi tarif WNA.',
            code: 'MISSING_WNA_IDR_PRICE'
          });
        }
        if (!mixedPricing.totalPriceIDR || mixedPricing.totalPriceIDR <= 0) {
          return res.status(400).json({
            error: 'Paket open trip atau batch keberangkatan belum memiliki tarif IDR resmi di database backend. Silakan konfigurasi harga di Admin.',
            code: 'MISSING_OPENTRIP_IDR_PRICE'
          });
        }

        // Detect stale client price snapshot if client explicitly sent expectedTotalPriceIDR
        const expectedTotalOt = Number(payload.expectedTotalPriceIDR || 0);
        if (expectedTotalOt > 0 && Math.abs(Math.round(expectedTotalOt) - mixedPricing.totalPriceIDR) > 0) {
          return res.status(409).json({
            error: 'Harga batch telah diperbarui oleh Admin. Silakan tinjau total harga terbaru sebelum melanjutkan pemesanan.',
            code: 'PRICE_CHANGED',
            serverPricing: {
              wniCount: mixedPricing.wniCount,
              wnaCount: mixedPricing.wnaCount,
              wniUnitPriceIDR: mixedPricing.wniUnitPriceIDR,
              wnaUnitPriceIDR: mixedPricing.wnaUnitPriceIDR,
              wniSubtotalIDR: mixedPricing.wniSubtotalIDR,
              wnaSubtotalIDR: mixedPricing.wnaSubtotalIDR,
              totalPriceIDR: mixedPricing.totalPriceIDR
            }
          });
        }

        const allBookings = await bookingsRepo.getAll();
        const bookingCode = (payload.bookingCode && payload.bookingCode.startsWith('SJ-OT-'))
          ? payload.bookingCode
          : generateUniqueOpenTripBookingCode(allBookings.map(b => b.bookingCode));
        const generatedOtBookingId = payload.id || generateEntityId('book');

        // Atomic 15-minute temporary hold acquisition (prevents overbooking across concurrent requests)
        let otHoldMeta: any = null;
        if (batchDateNormalized) {
          const otHoldRes = await pricingAvailabilityRepo.acquireTemporaryHold({
            bookingId: generatedOtBookingId,
            bookingCode,
            productType: 'share_tour',
            productId: canonicalTripId,
            departureDate: batchDateNormalized,
            participantsCount: otTotalCount,
            fallbackBatchCapacity: Number(batch.quota) || 10,
          });
          if (!otHoldRes.acquired) {
            return res.status(409).json({
              error: otHoldRes.message || 'Kuota tanggal keberangkatan ini sudah penuh atau ditutup.',
              code: otHoldRes.code || 'SLOT_UNAVAILABLE',
              remainingSlots: otHoldRes.remainingSlots,
              capacity: otHoldRes.capacity,
            });
          }
          if (otHoldRes.tracked) {
            acquiredHoldBookingId = generatedOtBookingId;
            otHoldMeta = otHoldRes.hold || null;
          }
        }

        // Decrement seats atomically only AFTER atomic hold passes
        await shareToursRepo.decrementBatchSeats(batch.id, otTotalCount);
        isSeatsDecremented = true;
        decrementedBatchId = batch.id;
        decrementedSeatsCount = otTotalCount;

        const baseAmount = mixedPricing.totalPriceIDR;

        // Authoritative Server-Side Promo Code Validation & Atomic Reservation
        const rawPromoCode = String(
          payload.promoCode || 
          payload.promo_code || 
          payload.details?.promoCode || 
          payload.details?.promo_code || 
          payload.participantData?.promoCode || 
          ''
        ).trim();

        let verifiedDiscount = 0;
        let verifiedPromoCode: string | undefined = undefined;

        if (rawPromoCode) {
          const reserveRes = await promoCodesRepo.reservePromoUsage(rawPromoCode, baseAmount);
          if (!reserveRes.valid) {
            await shareToursRepo.incrementBatchSeats(batch.id, count);
            isSeatsDecremented = false;
            if (acquiredHoldBookingId) {
              await pricingAvailabilityRepo.releaseHoldOrBookingSlot({ bookingId: acquiredHoldBookingId, reason: 'INVALID_PROMO_ROLLBACK' }).catch(() => {});
              acquiredHoldBookingId = undefined;
            }
            return res.status(400).json({
              error: reserveRes.message || 'Kode promo tidak valid.',
              code: reserveRes.reason || 'INVALID_PROMO'
            });
          }
          reservedPromoCode = reserveRes.promo?.code || rawPromoCode.toUpperCase();
          verifiedPromoCode = reservedPromoCode;
          verifiedDiscount = Math.max(0, Math.min(baseAmount, Math.round(Number(reserveRes.discount || 0))));
        }

        const finalBaseAmount = Math.max(0, baseAmount - verifiedDiscount);
        const uniqueCode = await generateUniquePaymentCodeAsync();
        if (uniqueCode === -1) {
          if (reservedPromoCode) {
            await promoCodesRepo.decrementUsage(reservedPromoCode).catch(() => {});
            reservedPromoCode = undefined;
          }
          await shareToursRepo.incrementBatchSeats(batch.id, count);
          isSeatsDecremented = false;
          if (acquiredHoldBookingId) {
            await pricingAvailabilityRepo.releaseHoldOrBookingSlot({ bookingId: acquiredHoldBookingId, reason: 'UNIQUE_CODE_EXHAUSTED_ROLLBACK' }).catch(() => {});
            acquiredHoldBookingId = undefined;
          }
          return res.status(503).json({ error: 'Semua kode unik pembayaran (1-99) sedang digunakan oleh transaksi aktif lain. Silakan coba beberapa saat lagi.' });
        }
        const paymentAmount = finalBaseAmount + uniqueCode;

        // Capture immutable language, currency, and exchange rate snapshot at booking time
        const otLanguage: SupportedLanguage = normalizeSupportedLanguage(
          payload.language ?? payload.details?.language ?? payload.participantData?.language,
          'id'
        );
        const otCurrency: SupportedCurrency = normalizeSupportedCurrency(
          payload.currency ?? payload.details?.currency ?? payload.participantData?.currency,
          'IDR'
        );
        const otActiveRates = await exchangeRatesRepo.getRates();
        const otRateSnapshot = buildExchangeRateSnapshot(otCurrency, otActiveRates);
        const otExchangeRate = otRateSnapshot?.exchangeRate ?? (otCurrency === 'IDR' ? 1 : 0);
        const otConvertedTotal = convertFromIDR(finalBaseAmount, otCurrency, otActiveRates, otLanguage);
        const otUnitPriceIDR = Number(pricingResult.unitPriceIDR || (otTotalCount > 0 ? Math.round(baseAmount / otTotalCount) : baseAmount));
        const otConvertedUnit = convertFromIDR(otUnitPriceIDR, otCurrency, otActiveRates, otLanguage);

        const newBooking = {
          id: generatedOtBookingId,
          bookingCode,
          serviceType: 'shared',
          type: 'tour',
          serviceName: trip ? trip.title : (payload.tripTitle || 'Open Trip'),
          serviceId: batch.id,
          tripId: canonicalTripId,
          tripTitle: trip ? trip.title : (payload.tripTitle || 'Open Trip'),
          bookingType: 'shared',
          tourBookingType: 'shared',
          batchId: batch.id,
          departureDate: batch.departureDate,
          bookingDate: batch.departureDate,
          fullName: sanitizedName,
          customerName: sanitizedName,
          email: cleanEmail || 'customer@example.com',
          customerEmail: cleanEmail || 'customer@example.com',
          phone: sanitizedPhone,
          customerPhone: sanitizedPhone,
          participantsCount: count,
          participantsNames: payload.participantsNames || [sanitizedName],
          proofOfPayment: 'NOT_APPLICABLE_SLEEK_THEME',
          status: 'Pending Payment' as const,
          paymentStatus: 'Pending' as const,
          totalPrice: finalBaseAmount,
          totalPriceIDR: finalBaseAmount,
          baseAmount,
          uniqueCode,
          paymentAmount,
          language: otLanguage,
          currency: otCurrency,
          baseCurrency: 'IDR' as const,
          exchangeRate: otExchangeRate,
          exchangeRateSnapshot: otRateSnapshot,
          convertedUnitPrice: otConvertedUnit.valid ? otConvertedUnit.convertedAmount : undefined,
          convertedTotalAmount: otConvertedTotal.valid ? otConvertedTotal.convertedAmount : undefined,
          createdAt: new Date().toISOString(),
          details: {
            ...(payload.details || {}),
            date: batch.departureDate,
            departureDate: batch.departureDate,
            batchId: batch.id,
            tripId: canonicalTripId,
            guests: otTotalCount,
            passengers: otTotalCount,
            wniCount: otWniCount,
            wnaCount: otWnaCount,
            language: otLanguage,
            currency: otCurrency,
            baseCurrency: 'IDR',
            exchangeRate: otExchangeRate,
            exchangeRateSnapshot: otRateSnapshot,
            convertedUnitPrice: otConvertedUnit.valid ? otConvertedUnit.convertedAmount : undefined,
            convertedTotalAmount: otConvertedTotal.valid ? otConvertedTotal.convertedAmount : undefined,
            promoCode: verifiedPromoCode,
            discountAmount: verifiedDiscount,
            verifiedDiscount,
            inventoryHold: otHoldMeta ? {
              holdId: otHoldMeta.id,
              expiresAt: otHoldMeta.expiresAt,
              quantity: otHoldMeta.quantity,
              quotaUnit: otHoldMeta.quotaUnit
            } : undefined,
            pricingSnapshot: {
              method: pricingResult.pricingMethod || 'legacy',
              pax: otTotalCount,
              wniCount: otWniCount,
              wnaCount: otWnaCount,
              wniUnitPriceIDR: mixedPricing.wniUnitPriceIDR,
              wnaUnitPriceIDR: mixedPricing.wnaUnitPriceIDR,
              wniSubtotalIDR: mixedPricing.wniSubtotalIDR,
              wnaSubtotalIDR: mixedPricing.wnaSubtotalIDR,
              nationalityType: otResolvedNationality,
              unitPriceIDR: pricingResult.unitPriceIDR,
              unitPriceUSD: pricingResult.unitPriceUSD,
              totalPriceIDR: pricingResult.totalPriceIDR,
              matchedTierLabel: pricingResult.matchedTierLabel,
              seasonalPricingSnapshot: otSeasonalResolved ? otSeasonalResolved.seasonal : null,
              language: otLanguage,
              currency: otCurrency,
              baseCurrency: 'IDR',
              exchangeRate: otExchangeRate,
              convertedTotalAmount: otConvertedTotal.valid ? otConvertedTotal.convertedAmount : undefined,
              capturedAt: new Date().toISOString()
            }
          },
          discount: verifiedDiscount,
          promoCode: verifiedPromoCode,
          nationalityType: otResolvedNationality,
          adminNotes: ''
        };

        const savedBooking = await bookingsRepo.create(newBooking as any);
        return res.status(201).json(savedBooking);
      } else {
        // -------------------------------------------------------------
        // NON-SHARED BOOKING FLOW: DETECT SERVICE TYPE & VALIDATE
        // -------------------------------------------------------------
        let selectedDate = String(
          payload.departureDate || 
          payload.date || 
          payload.bookingDate || 
          payload.details?.departureDate || 
          payload.details?.date || 
          ''
        ).trim();

        if (selectedDate) {
          const dateMatch = selectedDate.match(/^(\d{4}-\d{2}-\d{2})/);
          if (dateMatch) {
            selectedDate = dateMatch[1];
          }
        }

        // Validate date strictly in Asia/Jakarta timezone (ZERO UTC shift)
        if (selectedDate) {
          const normalizedDate = normalizeJakartaDate(selectedDate);
          if (!normalizedDate) {
            return res.status(400).json({ error: 'Format tanggal keberangkatan tidak valid.' });
          }

          const todayStr = getTodayJakartaISO();
          if (normalizedDate < todayStr) {
            return res.status(400).json({ error: 'Tanggal keberangkatan tidak boleh di masa lalu.' });
          }

          const schedules = await schedulesRepo.getAll();
          const isBlackedOut = schedules.some((s: any) => {
            const sDate = s.startDate || s.date || s.blackoutDate;
            const sType = String(s.category || s.type || '').toLowerCase();
            const isBlackout = sType.includes('blackout') || sType.includes('libur') || s.isBlackout;
            if (isBlackout && sDate === normalizedDate) return true;
            if (isBlackout && s.startDate && s.endDate && normalizedDate >= s.startDate && normalizedDate <= s.endDate) return true;
            return false;
          });
          if (isBlackedOut) {
            return res.status(400).json({ error: 'Tanggal yang dipilih merupakan tanggal libur operasional / blackout date.' });
          }
          selectedDate = normalizedDate;
        }

        const rawType = String(payload.serviceType || payload.type || '').trim().toLowerCase();
        const sName = String(payload.serviceName || '').toLowerCase();

        const isRental = rawType === 'rental' || sName.includes('rental') || Boolean(payload.details?.vehicleId && (payload.details?.days || payload.details?.withDriver !== undefined || payload.details?.operationalCity || payload.details?.pickupArea));
        const isAirport = !isRental && (rawType === 'airport' || sName.includes('airport transfer') || Boolean(payload.details?.flightNumber || payload.details?.airport || (payload.details?.direction && payload.details.direction.toLowerCase().includes('airport'))));
        const isTaxi = !isRental && !isAirport && (rawType === 'taxi' || sName.includes('taxi'));

        let detectedServiceType: 'rental' | 'airport' | 'taxi' | 'tour' = 'tour';
        let matchedServiceId = '';
        let resolvedTitle = '';
        let baseAmount = 0;
        let tourSnapshot: any = undefined;
        let rentalBreakdown: any = undefined;

        if (isRental) {
          detectedServiceType = 'rental';
          const vehicleId = String(payload.serviceId || payload.vehicleId || payload.details?.vehicleId || '').trim();
          if (!vehicleId) {
            return res.status(400).json({ error: 'vehicleId wajib disertakan untuk booking car rental.' });
          }

          const rentals = (await transportRepo.getCategoryData<any>('rentals')) || { vehicles: [], addons: [], zonePricing: [] };
          const vehicle = (rentals.vehicles || []).find((v: any) => v.id === vehicleId);
          if (!vehicle) {
            return res.status(404).json({ error: 'Kendaraan rental tidak ditemukan di database backend.' });
          }

          if (vehicle.status && vehicle.status !== 'Active') {
            return res.status(400).json({ error: 'Kendaraan rental sedang tidak aktif atau tidak tersedia.' });
          }

          const dailyPrice = Number(vehicle.pricePerDayIDR || 0);
          if (dailyPrice <= 0) {
            return res.status(400).json({ error: 'Tarif sewa kendaraan di database backend tidak valid atau tidak memiliki tarif IDR resmi.' });
          }

          // Authoritative rental days calculation & validation
          let days = 0;
          if (payload.details?.days !== undefined || payload.days !== undefined || payload.duration !== undefined) {
            const rawDays = Number(payload.details?.days ?? payload.days ?? payload.duration);
            if (isNaN(rawDays) || rawDays < 1) {
              return res.status(400).json({ error: 'Durasi hari sewa kendaraan tidak valid (minimal 1 hari).' });
            }
            days = Math.floor(rawDays);
          } else {
            const pDate = payload.departureDate || payload.details?.date || payload.details?.pickupDate;
            const rDate = payload.details?.returnDate || payload.returnDate;
            if (pDate && rDate) {
              const diffMs = new Date(rDate).getTime() - new Date(pDate).getTime();
              const calcDays = Math.round(diffMs / (1000 * 3600 * 24));
              if (calcDays < 1) {
                return res.status(400).json({ error: 'Durasi hari sewa kendaraan tidak valid (minimal 1 hari).' });
              }
              days = calcDays;
            } else {
              days = 1;
            }
          }

          // Service type / driver multiplier matching CarRentalView.tsx (without_driver = 0.8x)
          const withDriver = payload.details?.withDriver !== false && payload.details?.serviceType !== 'without_driver';
          const driverMultiplier = withDriver ? 1.0 : 0.8;
          const effectiveDailyPrice = Math.round(dailyPrice * driverMultiplier);
          let rentalBase = effectiveDailyPrice * days;

          // Addons calculation: Authoritative IDR only; reject legacy USD-only addons
          const requestedAddons: string[] = Array.isArray(payload.details?.selectedAddons) 
            ? payload.details.selectedAddons 
            : (Array.isArray(payload.details?.addOns) ? payload.details.addOns : (Array.isArray(payload.addons) ? payload.addons : []));

          let addonsTotal = 0;
          if (requestedAddons.length > 0 && Array.isArray(rentals.addons)) {
            for (const item of requestedAddons) {
              const addon = rentals.addons.find((a: any) => a.id === item || a.name === item);
              if (addon && (addon.status === 'Active' || !addon.status)) {
                const addonIDR = Number(addon.priceIDR || 0);
                if (addonIDR <= 0 && Number(addon.priceUSD || 0) > 0) {
                  return res.status(400).json({ error: `Layanan add-on "${addon.name}" memiliki tarif legacy USD tanpa tarif IDR resmi. Transaksi ditolak demi keamanan.` });
                }
                if (addon.pricingType === 'Per Day') {
                  addonsTotal += addonIDR * days;
                } else {
                  addonsTotal += addonIDR;
                }
              }
            }
          }
          rentalBase += addonsTotal;

          // Zone surcharge calculation: Authoritative IDR only; reject legacy USD-only zone rules
          let zoneSurchargeIDR = 0;
          if (Array.isArray(rentals.zonePricing) && rentals.zonePricing.length > 0) {
            const pickupZone = payload.details?.pickupZone;
            const dropoffZone = payload.details?.dropoffZone;
            if (pickupZone || dropoffZone) {
              const zoneRule = rentals.zonePricing.find((z: any) => 
                (z.pickupZone === pickupZone && z.dropoffZone === dropoffZone) ||
                (z.pickupZoneCode === pickupZone && z.dropoffZoneCode === dropoffZone) ||
                z.zoneId === pickupZone || z.zoneId === dropoffZone ||
                z.id === pickupZone || z.id === dropoffZone
              );
              if (zoneRule) {
                const zIDR = Number(zoneRule.surchargeIDR || zoneRule.priceIDR || 0);
                if (zIDR <= 0 && Number(zoneRule.surchargeUSD || zoneRule.priceUSD || 0) > 0) {
                  return res.status(400).json({ error: 'Surcharge zona layanan memiliki tarif legacy USD tanpa tarif IDR resmi. Transaksi ditolak demi keamanan.' });
                }
                zoneSurchargeIDR = zIDR;
                rentalBase += zoneSurchargeIDR;
              }
            }
          }

          const clientBaseInput = Number(payload.baseAmount || payload.totalPriceIDR || payload.details?.totalPriceIDR || payload.details?.pricingBreakdown?.totalPriceIDR || 0);

          const category = (rentals.categories || []).find((c: any) => c.id === vehicle.categoryId);
          const zone1Rate = category ? Number(category.priceZone1IDR || 0) : dailyPrice;
          const zone0Rate = category ? Number(category.priceZone0IDR || 0) : dailyPrice;
          const zone2Rate = category ? Number(category.priceZone2IDR || Math.round(zone1Rate * 1.2)) : Math.round(dailyPrice * 1.2);

          const validBaseRates = [
            dailyPrice,
            zone1Rate,
            zone0Rate,
            zone2Rate,
            Math.round(dailyPrice * 1.08),
            Math.round(dailyPrice * 0.93),
            Math.round(zone1Rate * 1.08),
            Math.round(zone1Rate * 0.93),
            Math.round(zone0Rate * 1.08),
            Math.round(zone0Rate * 0.93),
            Math.round(zone2Rate * 1.08),
            Math.round(zone2Rate * 0.93)
          ];

          const matchingBase = validBaseRates.some(r => {
            const expected = Math.round(r * driverMultiplier) * days + addonsTotal + zoneSurchargeIDR;
            return expected === clientBaseInput || Math.abs(expected - clientBaseInput) <= 10;
          });

          if (matchingBase && clientBaseInput > 0) {
            rentalBase = clientBaseInput;
          }

          matchedServiceId = vehicle.id;
          resolvedTitle = `Car Rental: ${vehicle.name}`;
          baseAmount = rentalBase;
          rentalBreakdown = {
            days,
            dailyPriceIDR: dailyPrice,
            driverMultiplier,
            effectiveDailyPriceIDR: effectiveDailyPrice,
            baseRentalIDR: effectiveDailyPrice * days,
            addonsTotalIDR: addonsTotal,
            zoneSurchargeIDR,
            totalBaseAmountIDR: rentalBase
          };

        } else if (isAirport) {
          detectedServiceType = 'airport';
          const routeId = String(payload.serviceId || payload.routeId || payload.details?.routeId || '').trim();
          const airportTransfers = (await transportRepo.getCategoryData<any>('airportTransfers')) || { airports: [], routes: [] };
          const routes = airportTransfers.routes || [];

          let route: any = routeId ? routes.find((r: any) => r.id === routeId) : null;

          const airportCode = String(payload.airport || payload.details?.airport || '').trim().toUpperCase();
          const dest = String(
            payload.destinationCity || 
            payload.city || 
            payload.details?.destinationCity || 
            payload.details?.city || 
            payload.destination || 
            payload.details?.destination || 
            payload.details?.cityAddress || 
            payload.pickupLocation || 
            payload.details?.pickupLocation || 
            ''
          ).trim().toLowerCase();

          if (!route && (airportCode || dest)) {
            route = routes.find((r: any) => {
              const matchAirport = !airportCode || r.airport?.toUpperCase() === airportCode;
              const matchDest = !dest || r.city?.toLowerCase().includes(dest) || dest.includes(r.city?.toLowerCase());
              return matchAirport && matchDest;
            });
          }

          if (!route) {
            const builderTransfers = await transportRepo.getAirportTransfers();
            const bItem = builderTransfers.find((b: any) => {
              if (routeId && b.id === routeId) return true;
              const matchAirport = !airportCode || String(b.airportName || '').toUpperCase().includes(airportCode);
              const matchDest = !dest || String(b.destinationArea || '').toLowerCase().includes(dest) || dest.includes(String(b.destinationArea || '').toLowerCase());
              return matchAirport && matchDest;
            });
            if (bItem) {
              route = {
                id: bItem.id,
                airport: bItem.airportName,
                city: bItem.destinationArea,
                priceUSD: Number(bItem.price || 0),
                priceIDR: Number(bItem.priceIDR || 0),
                status: bItem.status || 'Published'
              };
            }
          }

          const clientBaseInput = Math.round(Number(payload.baseAmount || payload.totalPriceIDR || 0));
          let isCustomAirportFallback = false;

          if (!route) {
            if (clientBaseInput > 0) {
              // Graceful fallback to client calculated base fare if custom route
              isCustomAirportFallback = true;
              route = {
                id: 'custom-airport-route',
                airport: airportCode || 'Airport',
                city: dest || 'City',
                priceIDR: clientBaseInput,
                priceUSD: Math.round(clientBaseInput / 16000),
                status: 'Published'
              };
            } else {
              return res.status(404).json({ error: 'Rute transfer bandara tidak ditemukan di database backend.' });
            }
          }

          const routeStatus = String(route.status || '');
          if (routeStatus && routeStatus !== 'Published' && routeStatus !== 'Active') {
            return res.status(400).json({ error: 'Rute transfer bandara sedang tidak aktif.' });
          }

          // Legacy USD safety check: reject if route has USD-only without authoritative IDR
          if ((!route.priceIDR || Number(route.priceIDR) <= 0) && Number(route.priceUSD || route.price || 0) > 0) {
            return res.status(400).json({
              error: 'Rute transfer bandara memiliki tarif legacy USD tanpa tarif IDR resmi. Transaksi ditolak demi keamanan.',
              code: 'AIRPORT_LEGACY_USD_UNSUPPORTED'
            });
          }

          let routePrice = Number(route.priceIDR || 0);
          if (routePrice <= 0 && clientBaseInput > 0) {
            routePrice = clientBaseInput;
          }
          if (routePrice <= 0) {
            return res.status(400).json({ error: 'Tarif rute bandara di database backend tidak valid atau belum terkonfigurasi dalam IDR.' });
          }

          // Authoritative Vehicle Multiplier Resolution (from AirportTransferView.tsx & data.ts fleet)
          const vehicleIdInput = String(payload.vehicleId || payload.details?.vehicleId || '').trim().toLowerCase();
          const vehicleNameInput = String(payload.vehicleName || payload.details?.vehicleName || '').trim().toLowerCase();

          let vehicleMultiplier = 1.0;
          let resolvedVehicleName = 'Toyota Innova Reborn';

          if (vehicleIdInput || vehicleNameInput) {
            if (vehicleIdInput === 'avanza' || vehicleNameInput.includes('avanza')) {
              vehicleMultiplier = 0.9;
              resolvedVehicleName = 'Toyota Avanza';
            } else if (vehicleIdInput === 'innova' || vehicleNameInput.includes('innova')) {
              vehicleMultiplier = 1.0;
              resolvedVehicleName = 'Toyota Innova Reborn';
            } else if (vehicleIdInput === 'hiace-commuter' || vehicleNameInput.includes('commuter')) {
              vehicleMultiplier = 1.5;
              resolvedVehicleName = 'Toyota Hiace Commuter';
            } else if (vehicleIdInput === 'hiace-premio' || vehicleNameInput.includes('premio')) {
              vehicleMultiplier = 1.8;
              resolvedVehicleName = 'Toyota Hiace Premio';
            } else {
              return res.status(400).json({ error: 'Kendaraan armada transfer bandara tidak valid.' });
            }
          } else {
            // Default to standard Innova (1.0x) if vehicle not specified
            vehicleMultiplier = 1.0;
            resolvedVehicleName = 'Toyota Innova Reborn';
          }

          let finalBaseAmount = 0;
          if (isCustomAirportFallback) {
            // Client fallback already includes route type, optional child seat, and vehicle multiplier
            finalBaseAmount = clientBaseInput;
          } else {
            const isRoundTrip = payload.details?.routeType === 'Round Trip' || payload.routeType === 'Round Trip';
            // Canonical formula from AirportTransferView.tsx: Round trip gets 5% discount (routePrice * 2 * 0.95)
            let baseRateIDR = isRoundTrip ? Math.round(routePrice * 2 * 0.95) : routePrice;

            // Canonical child seat add-on from AirportTransferView.tsx (+Rp 75.000 IDR)
            const hasChildSeat = Boolean(
              payload.details?.childSeat === true ||
              payload.details?.childSeat === 'true' ||
              payload.childSeat === true ||
              payload.childSeat === 'true'
            );
            if (hasChildSeat) {
              baseRateIDR += 75000;
            }

            // Use authoritative route price without silently adding hidden airport surcharge not shown on FE
            finalBaseAmount = Math.round(baseRateIDR * vehicleMultiplier);
          }

          matchedServiceId = route.id;
          resolvedTitle = `Airport Transfer: ${route.airport || 'Airport'} ⇄ ${route.city || 'City'} (${resolvedVehicleName})`;
          baseAmount = finalBaseAmount;

        } else if (isTaxi) {
          detectedServiceType = 'taxi';
          const rawTaxi = await transportRepo.getCategoryData<any>('taxiServices');
          const taxiServices = (rawTaxi && typeof rawTaxi === 'object' && !Array.isArray(rawTaxi))
            ? rawTaxi
            : { pricingRules: [], masterAreas: [], destinations: [], areaRules: [], routes: Array.isArray(rawTaxi) ? rawTaxi : [] };
          const ruleId = String(payload.serviceId || payload.ruleId || payload.details?.ruleId || '').trim();

          const masterAreas = taxiServices.masterAreas || [];
          const masterDestinations = taxiServices.destinations || taxiServices.masterDestinations || [];
          const areaRules = taxiServices.areaRules || [];

          // Authoritative vehicle type resolution matching TaxiView.tsx
          const rawVehicle = String(
            payload.details?.vehicleId || 
            payload.vehicleId || 
            payload.details?.vehicleType || 
            payload.vehicleType || 
            payload.details?.vehicleName || 
            payload.vehicleName || 
            'innova'
          ).toLowerCase();

          let vType: 'Standard' | 'Family' | 'Premium' | 'Van' = 'Family';
          let vehicleMultiplier = 1.0;
          let vehicleName = 'Toyota Innova Reborn';

          if (rawVehicle.includes('avanza') || rawVehicle === 'standard') {
            vType = 'Standard';
            vehicleMultiplier = 0.9;
            vehicleName = 'Toyota Avanza';
          } else if (rawVehicle.includes('innova') || rawVehicle === 'family') {
            vType = 'Family';
            vehicleMultiplier = 1.0;
            vehicleName = 'Toyota Innova Reborn';
          } else if (rawVehicle.includes('alphard') || rawVehicle.includes('premium')) {
            vType = 'Premium';
            vehicleMultiplier = 1.5;
            vehicleName = 'Toyota Alphard';
          } else if (rawVehicle.includes('hiace') || rawVehicle.includes('van') || rawVehicle.includes('commuter') || rawVehicle.includes('premio')) {
            vType = 'Van';
            vehicleMultiplier = 1.8;
            vehicleName = 'Toyota HiAce';
          }

          let rule = ruleId ? (taxiServices.pricingRules || []).find((r: any) => r.id === ruleId) : null;

          let srcAreaId = String(payload.pickupAreaId || payload.details?.pickupAreaId || payload.source_id || payload.details?.source_id || '').trim();
          let dstAreaId = String(payload.destAreaId || payload.details?.destAreaId || payload.destination_id || payload.details?.destination_id || '').trim();

          const pickup = String(payload.pickup || payload.details?.pickupLocation || payload.pickupLocation || '').trim().toLowerCase();
          const dest = String(payload.destination || payload.details?.destination || '').trim().toLowerCase();

          if (!srcAreaId && pickup) {
            const matchedArea = masterAreas.find((a: any) => 
              pickup.includes(a.name?.toLowerCase()) || 
              pickup.includes(a.code?.toLowerCase()) || 
              pickup.includes(a.id?.toLowerCase())
            );
            if (matchedArea) {
              srcAreaId = matchedArea.id;
            } else {
              const matchedDest = masterDestinations.find((d: any) => pickup.includes(d.name?.toLowerCase()));
              if (matchedDest) srcAreaId = matchedDest.area_id;
            }
          }

          if (!dstAreaId && dest) {
            const matchedArea = masterAreas.find((a: any) => 
              dest.includes(a.name?.toLowerCase()) || 
              dest.includes(a.code?.toLowerCase()) || 
              dest.includes(a.id?.toLowerCase())
            );
            if (matchedArea) {
              dstAreaId = matchedArea.id;
            } else {
              const matchedDest = masterDestinations.find((d: any) => dest.includes(d.name?.toLowerCase()));
              if (matchedDest) dstAreaId = matchedDest.area_id;
            }
          }

          if (!rule && srcAreaId && dstAreaId) {
            // First search rule specific to this vehicle_type (bidirectional)
            rule = (taxiServices.pricingRules || []).find((r: any) => 
              r.status === 'Active' &&
              ((r.source_id === srcAreaId && r.destination_id === dstAreaId) ||
               (r.source_id === dstAreaId && r.destination_id === srcAreaId)) &&
              r.vehicle_type?.toLowerCase() === vType.toLowerCase()
            );

            // If no specific vehicle_type rule, search general route rule (bidirectional)
            if (!rule) {
              rule = (taxiServices.pricingRules || []).find((r: any) => 
                r.status === 'Active' &&
                ((r.source_id === srcAreaId && r.destination_id === dstAreaId) ||
                 (r.source_id === dstAreaId && r.destination_id === srcAreaId))
              );
            }
          }

          // Check builder custom routes if not found in pricingRules
          if (!rule) {
            const builderRoutes = await transportRepo.getTaxiRoutes();
            const allCustomRoutes = [...(Array.isArray(builderRoutes) ? builderRoutes : []), ...(taxiServices.routes || [])];
            const bRoute = allCustomRoutes.find((r: any) => 
              (ruleId && r.id === ruleId) ||
              (r.pickupCity && r.destinationCity && (
                (pickup.includes(r.pickupCity.toLowerCase()) && dest.includes(r.destinationCity.toLowerCase())) ||
                (pickup.includes(r.destinationCity.toLowerCase()) && dest.includes(r.pickupCity.toLowerCase()))
              ))
            );
            if (bRoute) {
              rule = {
                id: bRoute.id,
                source_id: bRoute.pickupArea || bRoute.pickupCity,
                destination_id: bRoute.destinationArea || bRoute.destinationCity,
                vehicle_type: bRoute.vehicle,
                price_idr: Number(bRoute.priceIDR ?? bRoute.price_idr ?? 0),
                price_usd: Number(bRoute.price ?? bRoute.priceUSD ?? bRoute.price_usd ?? 0),
                status: bRoute.status || 'Active'
              };
            }
          }

          // Fallback for custom distance-based routes if client provided valid base IDR
          let isClientFallbackRule = false;
          if (!rule) {
            const clientBase = Math.round(Number(payload.baseAmount || payload.totalPriceIDR || payload.details?.totalPriceIDR || 0));
            if (clientBase > 0) {
              isClientFallbackRule = true;
              rule = {
                id: 'taxi-transfer-custom',
                source_id: srcAreaId || 'Custom Pickup',
                destination_id: dstAreaId || 'Custom Destination',
                vehicle_type: vType,
                price_idr: clientBase,
                status: 'Active'
              };
            }
          }

          if (!rule) {
            return res.status(404).json({ error: 'Aturan tarif taksi tidak ditemukan di database backend.' });
          }

          if (rule.status && rule.status !== 'Active') {
            return res.status(400).json({ error: 'Layanan tarif taksi sedang tidak aktif.' });
          }

          // Legacy USD safety check: reject if rule has USD-only without authoritative IDR
          const rawIDR = rule.price_idr !== undefined ? rule.price_idr : rule.priceIDR;
          const rawUSD = rule.price_usd !== undefined ? rule.price_usd : (rule.priceUSD !== undefined ? rule.priceUSD : rule.price);

          if ((rawIDR === undefined || rawIDR === null || Number(rawIDR) <= 0) && Number(rawUSD || 0) > 0) {
            return res.status(400).json({
              error: 'Aturan tarif taksi memiliki tarif legacy USD tanpa tarif IDR resmi. Transaksi ditolak demi keamanan.',
              code: 'TAXI_LEGACY_USD_UNSUPPORTED'
            });
          }

          let basePrice = Number(rawIDR || 0);
          if (basePrice <= 0) {
            return res.status(400).json({ error: 'Tarif taksi di database backend tidak valid.' });
          }

          // If the rule has an explicit matching vehicle_type, rule.price_idr is used directly.
          // If the rule does NOT have vehicle_type specified, apply canonical vehicle multiplier from TaxiView.tsx.
          if (!rule.vehicle_type || rule.vehicle_type.toLowerCase() === 'all') {
            basePrice = Math.round(basePrice * vehicleMultiplier);
          }

          // Add Area Surcharges if applicable from taxiAreaRules (skip for client fallback rules that already include them)
          let areaSurchargeTotal = 0;
          if (!isClientFallbackRule) {
            const sAreaId = rule.source_id || srcAreaId;
            const dAreaId = rule.destination_id || dstAreaId;

            if (sAreaId) {
              const pRule = (areaRules || []).find((ar: any) => ar.area_id === sAreaId);
              if (pRule && !pRule.is_blackout) {
                if ((pRule.surcharge_idr === undefined || pRule.surcharge_idr === null || Number(pRule.surcharge_idr) <= 0) && Number(pRule.surcharge_usd || 0) > 0) {
                  return res.status(400).json({
                    error: 'Surcharge area taksi memiliki tarif legacy USD tanpa tarif IDR resmi. Transaksi ditolak demi keamanan.',
                    code: 'TAXI_AREA_LEGACY_USD_UNSUPPORTED'
                  });
                }
                areaSurchargeTotal += Number(pRule.surcharge_idr || 0);
              }
            }
            if (dAreaId && dAreaId !== sAreaId) {
              const dRule = (areaRules || []).find((ar: any) => ar.area_id === dAreaId);
              if (dRule && !dRule.is_blackout) {
                if ((dRule.surcharge_idr === undefined || dRule.surcharge_idr === null || Number(dRule.surcharge_idr) <= 0) && Number(dRule.surcharge_usd || 0) > 0) {
                  return res.status(400).json({
                    error: 'Surcharge area taksi memiliki tarif legacy USD tanpa tarif IDR resmi. Transaksi ditolak demi keamanan.',
                    code: 'TAXI_AREA_LEGACY_USD_UNSUPPORTED'
                  });
                }
                areaSurchargeTotal += Number(dRule.surcharge_idr || 0);
              }
            }
          }

          const finalTaxiBase = basePrice + areaSurchargeTotal;

          matchedServiceId = rule.id;
          resolvedTitle = payload.serviceName || `Private Taxi Transfer (${vehicleName})`;
          baseAmount = finalTaxiBase;

        } else {
          // -------------------------------------------------------------
          // PRIVATE TOUR FLOW (Authoritative Server-Side Pricing Engine)
          // -------------------------------------------------------------
          detectedServiceType = 'tour';
          const tourId = String(payload.tripId || payload.details?.tourId || payload.tourId || payload.serviceId || '').trim();
          if (!tourId) {
            return res.status(400).json({ error: 'tripId atau tourId wajib disertakan untuk booking tour.' });
          }

          const allTours = await toursRepo.getAll();
          const allTrips = await shareToursRepo.getAllTrips({ all: true });

          // 1. Prioritize exact ID match
          let mainTour = allTours.find(t => t.id === tourId);
          let trip = (!mainTour) ? allTrips.find((t: any) => t.id === tourId) : null;

          // 2. Slug match
          if (!mainTour && !trip) {
            mainTour = allTours.find(t => t.slug === tourId);
            trip = (!mainTour) ? allTrips.find((t: any) => t.slug === tourId) : null;
          }

          // 3. Case-insensitive exact ID match
          if (!mainTour && !trip) {
            mainTour = allTours.find(t => t.id && t.id.toLowerCase() === tourId.toLowerCase());
            trip = (!mainTour) ? allTrips.find((t: any) => t.id && t.id.toLowerCase() === tourId.toLowerCase()) : null;
          }

          // Strict Authoritative Check: Never fallback to client totalPrice/baseAmount!
          if (!mainTour && !trip) {
            return res.status(404).json({ error: 'Tour tidak ditemukan di database backend. Pemesanan private tour wajib menggunakan tour yang terdaftar resmi.' });
          }

          const resolvedTour: any = mainTour || trip;
          const isArchived = Boolean(
            resolvedTour.isDeleted || 
            resolvedTour.isArchived || 
            resolvedTour.status === 'archived' || 
            resolvedTour.status === 'deleted'
          );
          const isPublished = Boolean(
            resolvedTour.status === 'published' || 
            resolvedTour.status === 'Active' || 
            resolvedTour.status === 'active' ||
            resolvedTour.status === 'Published'
          );

          if (isArchived || !isPublished) {
            return res.status(404).json({ error: 'Tour tidak aktif, diarsipkan, atau telah dihapus.' });
          }

          // Authoritative nationality and participant count
          const rawNationality = String(
            payload.nationalityType || 
            payload.details?.nationalityType || 
            payload.participantData?.nationalityType || 
            'WNI'
          ).trim();
          const nationalityType: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' = 
            rawNationality === 'WNA_CHINA' ? 'WNA_CHINA' :
            rawNationality === 'WNA_EUROPE' ? 'WNA_EUROPE' :
            rawNationality === 'WNA' ? 'WNA' : 'WNI';

          const participants = Math.max(1, Math.floor(Number(
            payload.participantsCount || 
            payload.details?.guests || 
            payload.details?.passengers || 
            count || 
            1
          )));

          // Server-authoritative seasonal pricing + legacy schedule fallback
          const ptDepartureDate = selectedDate || getTodayJakartaISO();
          const resolvedPricingSource = {
            startingPrice: Number(resolvedTour.startingPrice || resolvedTour.starting_price_usd || resolvedTour.price || 0),
            startingPriceIDR: Number(resolvedTour.startingPriceIDR || resolvedTour.starting_price_idr || resolvedTour.wniPrice || resolvedTour.wni_price || 0),
            wnaPrice: Number(resolvedTour.wnaPrice || resolvedTour.wna_price || 0),
            wniPrice: Number(resolvedTour.wniPrice || resolvedTour.wni_price || resolvedTour.startingPriceIDR || resolvedTour.starting_price_idr || 0),
            wnaPriceIDR: Number(resolvedTour.wnaPriceIDR || resolvedTour.wna_price_idr || 0),
            pricingConfig: Boolean(
              resolvedTour.pricingConfig &&
              resolvedTour.pricingConfig.method &&
              !resolvedTour.pricingConfig.isPricingDraft
            ) ? resolvedTour.pricingConfig : null
          };

          const ptFallbackNormalWNI = Math.round(resolvedPricingSource.startingPriceIDR || resolvedPricingSource.wniPrice || 0);
          const ptFallbackNormalWNA = Math.round(resolvedPricingSource.wnaPriceIDR || (resolvedPricingSource.wnaPrice ? resolvedPricingSource.wnaPrice * 16000 : 0));

          const ptSeasonalResolved = await pricingAvailabilityRepo.resolveProductDatePricing({
            productType: 'private_tour',
            productId: resolvedTour.id,
            departureDate: ptDepartureDate,
            fallbackNormalWNI: ptFallbackNormalWNI,
            fallbackNormalWNA: ptFallbackNormalWNA,
          });

          const usePtSeasonalEngine = Boolean(
            ptSeasonalResolved.config?.seasonalPricingEnabled ||
            ptSeasonalResolved.seasonal.isSeasonalOverride
          );

          const hasProductHighSeason = Boolean(
            resolvedPricingSource?.pricingConfig?.highSeasonRules &&
              resolvedPricingSource.pricingConfig.highSeasonRules.length > 0
          );

          if (
            resolvedPricingSource?.pricingConfig?.vehicleCapacityRules &&
            resolvedPricingSource.pricingConfig.vehicleCapacityRules.length > 0
          ) {
            const vehicleReport = detectVehicleCapacityConflicts(
              resolvedPricingSource.pricingConfig.vehicleCapacityRules
            );
            if (vehicleReport.hasConflicts || vehicleReport.hasUnconfirmed || vehicleReport.invalidRules.length > 0) {
              return res.status(400).json({
                error: 'Konfigurasi rentang kapasitas kendaraan untuk paket ini belum dikonfirmasi Admin sehingga belum dapat dipesan.',
                code: 'VEHICLE_RANGE_UNCONFIRMED'
              });
            }
          }

          // Server-authoritative peak / weekend surcharge multiplier from legacy schedules
          // (ONLY when neither seasonal pricing nor product High Season rules are configured)
          let serverMultiplier = 1.0;
          if (!usePtSeasonalEngine && !hasProductHighSeason && selectedDate) {
            const allSchedules = await schedulesRepo.getAll();
            const peakSch = allSchedules.find((s: any) => {
              const sDate = s.startDate || s.date;
              const sType = String(s.category || s.type || '').toLowerCase();
              const isPeak = sType.includes('peak') || sType.includes('high') || s.type === 'peak';
              if (isPeak && sDate === selectedDate) return true;
              if (isPeak && s.startDate && s.endDate && selectedDate >= s.startDate && selectedDate <= s.endDate) return true;
              return false;
            });
            if (peakSch) {
              const peakSurcharge = Number((peakSch as any).surcharge || 0);
              serverMultiplier = peakSurcharge > 0 ? (1 + (peakSurcharge / 100)) : 1.15;
            } else {
              const [y, m, d] = selectedDate.split('-').map(Number);
              const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
              if (dayOfWeek === 0 || dayOfWeek === 6) {
                serverMultiplier = 1.15;
              }
            }
          }

          const ptWniCount = hasSplitCounts ? parsedWniCount : (nationalityType === 'WNI' ? participants : 0);
          const ptWnaCount = hasSplitCounts ? parsedWnaCount : (nationalityType === 'WNI' ? 0 : participants);
          if (ptWniCount > 0 && ptWnaCount > 0) {
            return res.status(400).json({
              error: 'Satu booking hanya boleh memilih satu kategori kewarganegaraan (WNI atau WNA).',
              code: 'MIXED_NATIONALITY_NOT_ALLOWED'
            });
          }
          const ptTotalPax = ptWniCount + ptWnaCount;
          if (ptTotalPax < 1) {
            return res.status(400).json({ error: 'Minimal harus ada 1 peserta WNI atau WNA.' });
          }

          const selectedVehicleRuleId = String(
            payload.selectedVehicleRuleId || payload.details?.selectedVehicleRuleId || ''
          ).trim() || null;

          const baseMixedTourPricing = calculateMixedPrivateTourPricing(
            resolvedPricingSource,
            ptWniCount,
            ptWnaCount,
            serverMultiplier,
            selectedDate || null,
            selectedVehicleRuleId
          );

          if (baseMixedTourPricing.requiresVehicleSelection) {
            return res.status(400).json({
              error: 'Silakan pilih kendaraan terlebih dahulu untuk jumlah peserta ini.',
              code: 'VEHICLE_SELECTION_REQUIRED',
              availableVehicleOptions: baseMixedTourPricing.availableVehicleOptions || []
            });
          }

          let mixedTourPricing = baseMixedTourPricing;
          if (usePtSeasonalEngine && ptSeasonalResolved.seasonal.isSeasonalOverride) {
            const appliedPt = applySeasonalPriceToMixedQuote({
              baseWniUnitIDR: baseMixedTourPricing.wniUnitPriceIDR,
              baseWnaUnitIDR: baseMixedTourPricing.wnaUnitPriceIDR,
              baseWniSubtotalIDR: baseMixedTourPricing.wniSubtotalIDR,
              baseWnaSubtotalIDR: baseMixedTourPricing.wnaSubtotalIDR,
              wniCount: baseMixedTourPricing.wniCount,
              wnaCount: baseMixedTourPricing.wnaCount,
              seasonal: ptSeasonalResolved.seasonal,
            });
            mixedTourPricing = {
              ...baseMixedTourPricing,
              wniUnitPriceIDR: appliedPt.wniUnitPriceIDR,
              wnaUnitPriceIDR: appliedPt.wnaUnitPriceIDR,
              wniSubtotalIDR: appliedPt.wniSubtotalIDR,
              wnaSubtotalIDR: appliedPt.wnaSubtotalIDR,
              totalPriceIDR: appliedPt.totalPriceIDR,
              totalPriceUSD: Math.round(appliedPt.totalPriceIDR / 16000),
              surchargeMultiplier: 1.0,
            };
          }

          if (ptWniCount > 0 && !mixedTourPricing.wniAvailable) {
            return res.status(400).json({
              error: 'Harga publik WNI untuk paket tour ini belum tersedia atau belum dipublikasikan oleh Admin.',
              code: 'MISSING_WNI_IDR_PRICE'
            });
          }

          if (ptWnaCount > 0 && !mixedTourPricing.wnaAvailable) {
            return res.status(400).json({
              error: 'Paket tour belum memiliki tarif WNA (IDR) resmi yang dipublikasikan di database backend. Silakan konfigurasi harga WNA di Admin.',
              code: 'MISSING_WNA_IDR_PRICE'
            });
          }

          if (!mixedTourPricing.totalPriceIDR || mixedTourPricing.totalPriceIDR <= 0) {
            return res.status(400).json({ error: 'Harga publik tour di database backend belum tersedia atau tidak valid.' });
          }

          // Detect stale client price snapshot if client explicitly sent expectedTotalPriceIDR
          const expectedTotalPt = Number(payload.expectedTotalPriceIDR || 0);
          if (expectedTotalPt > 0 && Math.abs(Math.round(expectedTotalPt) - mixedTourPricing.totalPriceIDR) > 0) {
            return res.status(409).json({
              error: 'Harga paket tour telah diperbarui oleh Admin. Silakan tinjau total harga terbaru sebelum melanjutkan pemesanan.',
              code: 'PRICE_CHANGED',
              serverPricing: {
                wniCount: mixedTourPricing.wniCount,
                wnaCount: mixedTourPricing.wnaCount,
                wniUnitPriceIDR: mixedTourPricing.wniUnitPriceIDR,
                wnaUnitPriceIDR: mixedTourPricing.wnaUnitPriceIDR,
                wniSubtotalIDR: mixedTourPricing.wniSubtotalIDR,
                wnaSubtotalIDR: mixedTourPricing.wnaSubtotalIDR,
                totalPriceIDR: mixedTourPricing.totalPriceIDR,
                surchargeMultiplier: mixedTourPricing.surchargeMultiplier,
                selectedVehicleRuleId: mixedTourPricing.selectedVehicleRuleId || null,
                selectedVehicleName: mixedTourPricing.selectedVehicleName || null,
                seasonalPricing: ptSeasonalResolved.seasonal
              }
            });
          }

          const bookingLanguageForSnap: SupportedLanguage = normalizeSupportedLanguage(
            payload.language ?? payload.details?.language ?? payload.participantData?.language,
            'id'
          );
          const ptActiveRates = await exchangeRatesRepo.getRates();
          const localizedTourTrans = resolvedTour?.translations?.[bookingLanguageForSnap];

          matchedServiceId = resolvedTour.id;
          resolvedTitle =
            (typeof localizedTourTrans?.name === 'string' && localizedTourTrans.name.trim())
              ? localizedTourTrans.name.trim()
              : (resolvedTour.name || resolvedTour.title || payload.tripTitle || payload.serviceName || 'Private Tour');
          baseAmount = mixedTourPricing.totalPriceIDR;

          const effectiveUnitIDR = ptWnaCount > 0 && ptWniCount === 0
            ? mixedTourPricing.wnaUnitPriceIDR
            : (ptWniCount > 0 && ptWnaCount === 0
                ? mixedTourPricing.wniUnitPriceIDR
                : Math.round(mixedTourPricing.totalPriceIDR / ptTotalPax));
          const effectiveUnitUSD = Number((effectiveUnitIDR / (ptActiveRates.idrPerUsd || 16000)).toFixed(2));
          const effectiveNationalityLabel: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' =
            ptWnaCount > 0 ? (nationalityType === 'WNI' ? 'WNA' : nationalityType) : 'WNI';

          tourSnapshot = {
            tourId: resolvedTour.id,
            tourName: resolvedTitle,
            baseTourName: resolvedTour.name || resolvedTour.title || resolvedTitle,
            description:
              (typeof localizedTourTrans?.description === 'string' && localizedTourTrans.description.trim())
                ? localizedTourTrans.description.trim()
                : (resolvedTour.description || ''),
            duration:
              (typeof localizedTourTrans?.duration === 'string' && localizedTourTrans.duration.trim())
                ? localizedTourTrans.duration.trim()
                : (payload.details?.duration || resolvedTour.duration || '1 Hari'),
            vehicleName: mixedTourPricing.selectedVehicleName || payload.details?.vehicleName || 'Standard Private Tourism Vehicle',
            ...(mixedTourPricing.selectedVehicleRuleId ? { selectedVehicleRuleId: mixedTourPricing.selectedVehicleRuleId } : {}),
            ...(mixedTourPricing.selectedVehicleName ? { selectedVehicleName: mixedTourPricing.selectedVehicleName } : {}),
            startingPriceIDR: resolvedPricingSource.startingPriceIDR,
            wnaPriceIDR: resolvedPricingSource.wnaPriceIDR,
            unitPriceIDR: effectiveUnitIDR,
            unitPriceUSD: effectiveUnitUSD,
            totalPriceIDR: mixedTourPricing.totalPriceIDR,
            pax: ptTotalPax,
            wniCount: ptWniCount,
            wnaCount: ptWnaCount,
            wniUnitPriceIDR: mixedTourPricing.wniUnitPriceIDR,
            wnaUnitPriceIDR: mixedTourPricing.wnaUnitPriceIDR,
            wniSubtotalIDR: mixedTourPricing.wniSubtotalIDR,
            wnaSubtotalIDR: mixedTourPricing.wnaSubtotalIDR,
            nationalityType: effectiveNationalityLabel,
            surchargeMultiplier: mixedTourPricing.surchargeMultiplier,
            pricingSnapshot: {
              method: mixedTourPricing.pricingMethod || 'legacy',
              pax: ptTotalPax,
              wniCount: ptWniCount,
              wnaCount: ptWnaCount,
              wniUnitPriceIDR: mixedTourPricing.wniUnitPriceIDR,
              wnaUnitPriceIDR: mixedTourPricing.wnaUnitPriceIDR,
              wniSubtotalIDR: mixedTourPricing.wniSubtotalIDR,
              wnaSubtotalIDR: mixedTourPricing.wnaSubtotalIDR,
              nationalityType: effectiveNationalityLabel,
              unitPriceIDR: effectiveUnitIDR,
              unitPriceUSD: effectiveUnitUSD,
              totalPriceIDR: mixedTourPricing.totalPriceIDR,
              surchargeMultiplier: mixedTourPricing.surchargeMultiplier,
              matchedTierLabel: mixedTourPricing.matchedTierLabel,
              ...(mixedTourPricing.selectedVehicleRuleId ? { selectedVehicleRuleId: mixedTourPricing.selectedVehicleRuleId } : {}),
              ...(mixedTourPricing.selectedVehicleName ? { selectedVehicleName: mixedTourPricing.selectedVehicleName } : {}),
              seasonalPricingSnapshot: ptSeasonalResolved.seasonal,
              capturedAt: new Date().toISOString()
            },
            highlights: (Array.isArray(localizedTourTrans?.highlights) && localizedTourTrans.highlights.length > 0)
              ? localizedTourTrans.highlights
              : (resolvedTour.highlights || []),
            includes: (Array.isArray(localizedTourTrans?.includes) && localizedTourTrans.includes.length > 0)
              ? localizedTourTrans.includes
              : (resolvedTour.includes || []),
            excludes: (Array.isArray(localizedTourTrans?.excludes) && localizedTourTrans.excludes.length > 0)
              ? localizedTourTrans.excludes
              : (resolvedTour.excludes || []),
            facilities: (Array.isArray(localizedTourTrans?.facilities) && localizedTourTrans.facilities.length > 0)
              ? localizedTourTrans.facilities
              : (resolvedTour.facilities || []),
            itinerary: (Array.isArray(localizedTourTrans?.itinerary) && localizedTourTrans.itinerary.length > 0)
              ? localizedTourTrans.itinerary
              : ((payload.details?.itinerary && payload.details.itinerary.length > 0) ? payload.details.itinerary : (resolvedTour.itinerary || []))
          };
        }

        // -------------------------------------------------------------
        // Authoritative Server-Side Service Limit Validation (CRITICAL-02)
        // Checks operational capacity limits for tour, airport, taxi, and rental.
        // Rejects with HTTP 409 if active bookings for this service on operationalDate have reached the limit.
        // -------------------------------------------------------------
        const operationalDate = selectedDate || getTodayJakartaISO();

        const currentLimits = await serviceLimitsRepo.getLimits();
        const defaultLimits: Record<string, number> = {
          tour: 8,
          airport: 6,
          taxi: 7,
          rental: 9
        };
        const serviceLimit = Number(currentLimits[detectedServiceType] ?? defaultLimits[detectedServiceType] ?? 5);

        const allExistingBookings = await bookingsRepo.getAll();
        const activeBookingsCount = allExistingBookings.filter(b => {
          const bStatus = String(b.status || '').trim().toLowerCase();
          // Exclude cancelled / rejected bookings from capacity consumption
          if (bStatus === 'cancelled' || bStatus === 'canceled' || bStatus === 'rejected') {
            return false;
          }
          if (!matchesServiceType(b, detectedServiceType)) {
            return false;
          }
          const bDate = extractBookingDate(b);
          return bDate === operationalDate;
        }).length;

        if (activeBookingsCount >= serviceLimit) {
          return res.status(409).json({
            error: `Batas kuota pemesanan harian untuk layanan ${detectedServiceType.toUpperCase()} pada tanggal ${operationalDate} telah penuh (Kapasitas: ${serviceLimit} slot, terisi: ${activeBookingsCount} booking aktif). Silakan pilih tanggal atau layanan lain.`,
            code: 'SERVICE_LIMIT_EXCEEDED',
            serviceType: detectedServiceType,
            date: operationalDate,
            limit: serviceLimit,
            activeCount: activeBookingsCount
          });
        }

        const generatedBookingId = payload.id || generateEntityId('book');
        const bookingCode = payload.bookingCode || generateUniqueBookingCode(allExistingBookings.map(b => b.bookingCode));

        // -------------------------------------------------------------
        // Date-Based Booking Availability & Atomic 15-Minute Hold
        // Prevents overbooking on per-product date inventory atomically.
        // -------------------------------------------------------------
        let ptHoldMeta: any = null;
        if (detectedServiceType === 'tour' && matchedServiceId) {
          const holdRes = await pricingAvailabilityRepo.acquireTemporaryHold({
            bookingId: generatedBookingId,
            bookingCode,
            productType: 'private_tour',
            productId: matchedServiceId,
            departureDate: operationalDate,
            participantsCount: count,
          });
          if (!holdRes.acquired) {
            return res.status(409).json({
              error: holdRes.message || 'Kuota untuk tanggal keberangkatan ini sudah penuh atau ditutup.',
              code: holdRes.code || 'SLOT_UNAVAILABLE',
              remainingSlots: holdRes.remainingSlots,
              capacity: holdRes.capacity,
              date: operationalDate
            });
          }
          if (holdRes.tracked) {
            acquiredHoldBookingId = generatedBookingId;
            ptHoldMeta = holdRes.hold || null;
          }
        }

        // Authoritative Server-Side Promo Code Validation & Atomic Reservation
        const rawPromoCode = String(
          payload.promoCode || 
          payload.promo_code || 
          payload.details?.promoCode || 
          payload.details?.promo_code || 
          payload.participantData?.promoCode || 
          ''
        ).trim();

        let verifiedDiscount = 0;
        let verifiedPromoCode: string | undefined = undefined;

        if (rawPromoCode) {
          const reserveRes = await promoCodesRepo.reservePromoUsage(rawPromoCode, baseAmount);
          if (!reserveRes.valid) {
            if (acquiredHoldBookingId) {
              await pricingAvailabilityRepo.releaseHoldOrBookingSlot({ bookingId: acquiredHoldBookingId, reason: 'INVALID_PROMO_ROLLBACK' }).catch(() => {});
              acquiredHoldBookingId = undefined;
            }
            return res.status(400).json({
              error: reserveRes.message || 'Kode promo tidak valid.',
              code: reserveRes.reason || 'INVALID_PROMO'
            });
          }
          reservedPromoCode = reserveRes.promo?.code || rawPromoCode.toUpperCase();
          verifiedPromoCode = reservedPromoCode;
          verifiedDiscount = Math.max(0, Math.min(baseAmount, Math.round(Number(reserveRes.discount || 0))));
        }

        const finalBaseAmount = Math.max(0, baseAmount - verifiedDiscount);

        // Authoritative uniqueCode and paymentAmount
        const uniqueCode = await generateUniquePaymentCodeAsync();
        if (uniqueCode === -1) {
          if (reservedPromoCode) {
            await promoCodesRepo.decrementUsage(reservedPromoCode).catch(() => {});
            reservedPromoCode = undefined;
          }
          if (acquiredHoldBookingId) {
            await pricingAvailabilityRepo.releaseHoldOrBookingSlot({ bookingId: acquiredHoldBookingId, reason: 'UNIQUE_CODE_EXHAUSTED_ROLLBACK' }).catch(() => {});
            acquiredHoldBookingId = undefined;
          }
          return res.status(503).json({ error: 'Semua kode unik pembayaran (1-99) sedang digunakan oleh transaksi aktif lain. Silakan coba beberapa saat lagi.' });
        }
        const paymentAmount = finalBaseAmount + uniqueCode;

        // Capture immutable language, currency, and exchange rate snapshot at booking time
        const bookingLanguage: SupportedLanguage = normalizeSupportedLanguage(
          payload.language ?? payload.details?.language ?? payload.participantData?.language,
          'id'
        );
        const bookingCurrency: SupportedCurrency = normalizeSupportedCurrency(
          payload.currency ?? payload.details?.currency ?? payload.participantData?.currency,
          'IDR'
        );
        const activeExchangeRates = await exchangeRatesRepo.getRates();
        const exchangeRateSnapshot = buildExchangeRateSnapshot(bookingCurrency, activeExchangeRates);
        const bookingExchangeRate = exchangeRateSnapshot?.exchangeRate ?? (bookingCurrency === 'IDR' ? 1 : 0);
        const effectiveUnitForConv = Number(
          tourSnapshot?.unitPriceIDR ?? (count > 0 ? Math.round(baseAmount / count) : baseAmount)
        );
        const convertedTotalResult = convertFromIDR(finalBaseAmount, bookingCurrency, activeExchangeRates, bookingLanguage);
        const convertedUnitResult = convertFromIDR(effectiveUnitForConv, bookingCurrency, activeExchangeRates, bookingLanguage);

        if (tourSnapshot && tourSnapshot.pricingSnapshot) {
          tourSnapshot.pricingSnapshot.language = bookingLanguage;
          tourSnapshot.pricingSnapshot.currency = bookingCurrency;
          tourSnapshot.pricingSnapshot.baseCurrency = 'IDR';
          tourSnapshot.pricingSnapshot.exchangeRate = bookingExchangeRate;
          tourSnapshot.pricingSnapshot.convertedUnitPrice = convertedUnitResult.valid ? convertedUnitResult.convertedAmount : undefined;
          tourSnapshot.pricingSnapshot.convertedTotalAmount = convertedTotalResult.valid ? convertedTotalResult.convertedAmount : undefined;
        }

        const newBooking = {
          id: generatedBookingId,
          bookingCode,
          serviceType: detectedServiceType,
          serviceId: matchedServiceId,
          type: detectedServiceType,
          tripId: (detectedServiceType === 'tour') ? matchedServiceId : undefined,
          tripTitle: resolvedTitle,
          serviceName: resolvedTitle || payload.serviceName,
          bookingType: 'private',
          tourBookingType: 'private',
          batchId: undefined,
          departureDate: operationalDate,
          bookingDate: operationalDate,
          fullName: sanitizedName,
          customerName: sanitizedName,
          email: cleanEmail || 'customer@example.com',
          customerEmail: cleanEmail || 'customer@example.com',
          phone: sanitizedPhone,
          customerPhone: sanitizedPhone,
          participantsCount: count,
          participantsNames: payload.participantsNames || [sanitizedName],
          proofOfPayment: 'NOT_APPLICABLE_SLEEK_THEME',
          status: 'Pending Payment' as const,
          paymentStatus: 'Pending' as const,
          totalPrice: finalBaseAmount,
          totalPriceIDR: finalBaseAmount,
          baseAmount,
          uniqueCode,
          paymentAmount,
          language: bookingLanguage,
          currency: bookingCurrency,
          baseCurrency: 'IDR' as const,
          exchangeRate: bookingExchangeRate,
          exchangeRateSnapshot,
          convertedUnitPrice: convertedUnitResult.valid ? convertedUnitResult.convertedAmount : undefined,
          convertedTotalAmount: convertedTotalResult.valid ? convertedTotalResult.convertedAmount : undefined,
          createdAt: new Date().toISOString(),
          details: {
            ...(payload.details || {}),
            ...(payload.items ? { items: payload.items } : {}),
            ...(payload.nationalityType ? { nationalityType: payload.nationalityType } : {}),
            language: bookingLanguage,
            currency: bookingCurrency,
            baseCurrency: 'IDR',
            exchangeRate: bookingExchangeRate,
            exchangeRateSnapshot,
            convertedUnitPrice: convertedUnitResult.valid ? convertedUnitResult.convertedAmount : undefined,
            convertedTotalAmount: convertedTotalResult.valid ? convertedTotalResult.convertedAmount : undefined,
            ...(tourSnapshot ? {
              duration: tourSnapshot.duration || payload.details?.duration,
              vehicleName: tourSnapshot.vehicleName || payload.details?.vehicleName,
              pricingSnapshot: tourSnapshot.pricingSnapshot
            } : {}),
            ...(ptHoldMeta ? {
              inventoryHold: {
                holdId: ptHoldMeta.id,
                expiresAt: ptHoldMeta.expiresAt,
                quantity: ptHoldMeta.quantity,
                quotaUnit: ptHoldMeta.quotaUnit
              }
            } : {}),
            ...(rentalBreakdown ? {
              rentalBreakdown,
              totalPriceIDR: finalBaseAmount,
              currency: bookingCurrency
            } : {}),
            promoCode: verifiedPromoCode,
            discountAmount: verifiedDiscount,
            verifiedDiscount
          },
          tourSnapshot: {
            ...(tourSnapshot || {}),
            nationalityType: payload.nationalityType
          },
          nationalityType: payload.nationalityType,
          items: payload.items || payload.lineItems || payload.details?.items || undefined,
          discount: verifiedDiscount,
          promoCode: verifiedPromoCode,
          adminNotes: ''
        };

        const savedBooking = await bookingsRepo.create(newBooking as any);
        return res.status(201).json(savedBooking);
      }
    } catch (e: any) {
      if (reservedPromoCode) {
        await promoCodesRepo.decrementUsage(reservedPromoCode).catch(() => {});
      }
      if (isSeatsDecremented && decrementedBatchId && decrementedSeatsCount > 0) {
        await shareToursRepo.incrementBatchSeats(decrementedBatchId, decrementedSeatsCount).catch(() => {});
      }
      if (acquiredHoldBookingId) {
        await pricingAvailabilityRepo.releaseHoldOrBookingSlot({ bookingId: acquiredHoldBookingId, reason: 'BOOKING_CREATE_ERROR_ROLLBACK' }).catch(() => {});
      }
      console.error('[Error in POST /api/bookings]:', e);
      return res.status(500).json({ error: 'Gagal memproses pendaftaran booking: ' + (e.message || '') });
    }
  });
});

app.get('/api/bookings', requireAdminAuth, requirePermission('manageBookings'), async (req, res) => {
  try {
    const list = await bookingsRepo.getAll();
    res.json(list);
  } catch (err: any) {
    console.error('Failed to read bookings from SQL database:', err);
    res.status(500).json({ error: 'Failed to read bookings' });
  }
});

app.get('/api/bookings/:id', requireAdminAuth, requirePermission('manageBookings'), async (req, res) => {
  try {
    const id = req.params.id;
    const booking = await bookingsRepo.getByCode(id);
    if (!booking) {
      return res.status(404).json({ error: 'Booking tidak ditemukan.' });
    }
    res.json(booking);
  } catch (err) {
    console.error('Failed to read booking:', err);
    res.status(500).json({ error: 'Failed to read booking' });
  }
});

app.put('/api/bookings/:id', requireAdminAuth, requirePermission('manageBookings'), async (req, res) => {
  try {
    const targetId = req.params.id;
    const originalBooking = await bookingsRepo.getByCode(targetId);

    if (!originalBooking) {
      return res.status(404).json({ error: 'Kode booking tidak ditemukan.' });
    }

    const bookingId = originalBooking.id;
    const updates = req.body || {};

    const normalizedUpdatePayment =
      updates.paymentStatus !== undefined || updates.payment_status !== undefined
        ? normalizePaymentStatus(updates)
        : normalizePaymentStatus(originalBooking);
    const hasStatusUpdate =
      updates.status !== undefined ||
      updates.bookingStatus !== undefined ||
      updates.booking_status !== undefined;
    const normalizedUpdateStatus = hasStatusUpdate
      ? normalizeBookingStatus(updates, normalizedUpdatePayment)
      : normalizeBookingStatus(originalBooking, normalizedUpdatePayment);

    if (hasStatusUpdate) {
      updates.status = normalizedUpdateStatus;
    }
    if (updates.paymentStatus !== undefined || updates.payment_status !== undefined) {
      updates.paymentStatus = normalizedUpdatePayment;
    }

    if (normalizedUpdateStatus === 'Confirmed') {
      if (normalizedUpdatePayment !== 'Paid') {
        return res.status(400).json({ error: 'Admin hanya boleh konfirmasi booking jika status pembayaran adalah Paid.' });
      }

      // Payment Verification: verify matching final payment amount and unique code
      const disc = Number(originalBooking.discount || originalBooking.details?.discountAmount || 0);
      const unique = Number(originalBooking.uniqueCode || (originalBooking as any).unique_code || 0);
      let base = Number(originalBooking.baseAmount || (originalBooking as any).base_amount || 0);
      if (!base || base <= 0) {
        const netBase = Number(originalBooking.totalAmountIDR || originalBooking.totalPriceIDR || originalBooking.totalPrice || 0);
        base = (netBase > 0 && disc > 0) ? (netBase + disc) : netBase;
      }
      const finalAmt = Number(originalBooking.finalPaymentAmount || originalBooking.paymentAmount || originalBooking.totalAmountIDR || 0);
      if (base > 0 && finalAmt > 0) {
        const expectedFinal = Math.max(0, base - disc) + unique;
        if (Math.abs(finalAmt - expectedFinal) > 1) {
          return res.status(400).json({ error: 'Admin tidak dapat mengonfirmasi: verifikasi gagal karena ketidakcocokan nominal final dan kode unik.' });
        }
      }

      if (!updates.confirmedAt && !originalBooking.confirmedAt) {
        updates.confirmedAt = new Date().toISOString();
      }
    }

    const isNowRejected = normalizedUpdateStatus === 'Rejected' || normalizedUpdateStatus === 'Cancelled';
    const currentOriginalStatus = normalizeBookingStatus(originalBooking);
    const wasRejected = currentOriginalStatus === 'Rejected' || currentOriginalStatus === 'Cancelled';
    const batchId = originalBooking.details?.batchId || (originalBooking as any).batchId;
    const participantsCount = originalBooking.participantsCount || 1;

    if (isNowRejected && !wasRejected && batchId) {
      await shareToursRepo.incrementBatchSeats(batchId, participantsCount);
    }

    if (wasRejected && !isNowRejected && batchId) {
      await shareToursRepo.decrementBatchSeats(batchId, participantsCount);
    }

    const originalPromo = originalBooking.promoCode || originalBooking.details?.promoCode;
    if (isNowRejected && !wasRejected && originalPromo) {
      await promoCodesRepo.decrementUsage(originalPromo).catch(() => {});
    }

    const invTargetPut = extractBookingInventoryTarget(originalBooking);
    if (isNowRejected && !wasRejected) {
      await pricingAvailabilityRepo.releaseHoldOrBookingSlot({
        bookingId,
        reason: 'ADMIN_CANCELLED',
        productType: invTargetPut?.productType,
        productId: invTargetPut?.productId,
        departureDate: invTargetPut?.departureDate,
      }).catch(() => {});
    }

    // Persist to DB
    const updated = await bookingsRepo.update(bookingId, updates);
    const updatedStatus = updated ? normalizeBookingStatus(updated) : normalizedUpdateStatus;

    if (wasRejected && !isNowRejected && invTargetPut) {
      await pricingAvailabilityRepo.reconcileDateInventory(
        invTargetPut.productType,
        invTargetPut.productId,
        invTargetPut.departureDate
      ).catch(() => {});
    }

    if (updatedStatus === 'Confirmed' || updatedStatus === 'Completed') {
      await syncInvoiceForBooking(updated || originalBooking, 'PAID');
    }

    console.log(`[Admin] Booking ${bookingId} updated: status=${updatedStatus}, paymentStatus=${updated?.paymentStatus || normalizedUpdatePayment}`);
    res.json(updated);
  } catch (err: any) {
    console.error('Failed to update booking:', err);
    res.status(500).json({ error: 'Failed to update booking', details: err.message });
  }
});

// Explicit Admin Status Transition Endpoint (PATCH & PUT /api/bookings/:id/status)
app.all(['/api/bookings/:id/status'], requireAdminAuth, requirePermission('manageBookings'), async (req, res) => {
  if (req.method !== 'PATCH' && req.method !== 'PUT' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const targetId = req.params.id;
    const originalBooking = await bookingsRepo.getByCode(targetId);

    if (!originalBooking) {
      return res.status(404).json({ error: 'Booking tidak ditemukan.' });
    }

    const bookingId = originalBooking.id;
    const { status, bookingStatus, booking_status, paymentStatus, payment_status, adminNotes, rejectReason } = req.body || {};
    const currentPaymentStatus = normalizePaymentStatus(originalBooking);
    const currentStatus = normalizeBookingStatus(originalBooking, currentPaymentStatus);
    const rawNewPayment = paymentStatus !== undefined ? paymentStatus : payment_status;
    const newPaymentStatus =
      rawNewPayment !== undefined ? normalizePaymentStatusValue(rawNewPayment) : currentPaymentStatus;
    const rawNewStatus = status !== undefined ? status : (bookingStatus !== undefined ? bookingStatus : booking_status);
    const newBookingStatus =
      rawNewStatus !== undefined ? normalizeBookingStatusValue(rawNewStatus, newPaymentStatus) : currentStatus;

    if (newBookingStatus === 'Confirmed') {
      if (newPaymentStatus !== 'Paid') {
        return res.status(400).json({ error: 'Admin hanya boleh konfirmasi booking jika status pembayaran adalah Paid.' });
      }

      // Payment Verification: verify matching final payment amount and unique code
      const disc = Number(originalBooking.discount || originalBooking.details?.discountAmount || 0);
      const unique = Number(originalBooking.uniqueCode || (originalBooking as any).unique_code || 0);
      let base = Number(originalBooking.baseAmount || (originalBooking as any).base_amount || 0);
      if (!base || base <= 0) {
        const netBase = Number(originalBooking.totalAmountIDR || originalBooking.totalPriceIDR || originalBooking.totalPrice || 0);
        base = (netBase > 0 && disc > 0) ? (netBase + disc) : netBase;
      }
      const finalAmt = Number(originalBooking.finalPaymentAmount || originalBooking.paymentAmount || originalBooking.totalAmountIDR || 0);
      if (base > 0 && finalAmt > 0) {
        const expectedFinal = Math.max(0, base - disc) + unique;
        if (Math.abs(finalAmt - expectedFinal) > 1) {
          return res.status(400).json({ error: 'Admin tidak dapat mengonfirmasi: verifikasi gagal karena ketidakcocokan nominal final dan kode unik.' });
        }
      }
    }

    const isNowRejected = newBookingStatus === 'Rejected' || newBookingStatus === 'Cancelled';
    const wasRejected = currentStatus === 'Rejected' || currentStatus === 'Cancelled';
    const batchId = originalBooking.details?.batchId || (originalBooking as any).batchId;
    const count = originalBooking.participantsCount || 1;

    if (isNowRejected && !wasRejected && batchId) {
      await shareToursRepo.incrementBatchSeats(batchId, count);
    }

    if (wasRejected && !isNowRejected && batchId) {
      await shareToursRepo.decrementBatchSeats(batchId, count);
    }

    const originalPromo = originalBooking.promoCode || originalBooking.details?.promoCode;
    if (isNowRejected && !wasRejected && originalPromo) {
      await promoCodesRepo.decrementUsage(originalPromo).catch(() => {});
    }

    const confirmedAtVal = newBookingStatus === 'Confirmed' 
      ? (originalBooking.confirmedAt || new Date().toISOString()) 
      : originalBooking.confirmedAt;

    const invTargetStatus = extractBookingInventoryTarget(originalBooking);
    if (isNowRejected && !wasRejected) {
      await pricingAvailabilityRepo.releaseHoldOrBookingSlot({
        bookingId,
        reason: 'ADMIN_CANCELLED',
        productType: invTargetStatus?.productType,
        productId: invTargetStatus?.productId,
        departureDate: invTargetStatus?.departureDate,
      }).catch(() => {});
    }

    const updated = await bookingsRepo.update(bookingId, {
      status: newBookingStatus as any,
      paymentStatus: newPaymentStatus as any,
      confirmedAt: confirmedAtVal,
      adminNotes: adminNotes !== undefined ? adminNotes : (originalBooking?.adminNotes || ''),
      rejectReason: rejectReason !== undefined ? rejectReason : (originalBooking?.rejectReason || '')
    });

    if (wasRejected && !isNowRejected && invTargetStatus) {
      await pricingAvailabilityRepo.reconcileDateInventory(
        invTargetStatus.productType,
        invTargetStatus.productId,
        invTargetStatus.departureDate
      ).catch(() => {});
    }

    if (newBookingStatus === 'Confirmed' || newBookingStatus === 'Completed') {
      await syncInvoiceForBooking(updated || originalBooking, 'PAID');
    }

    console.log(`[Admin Status Action] Booking ${bookingId}: bookingStatus=${newBookingStatus}, paymentStatus=${newPaymentStatus}`);
    res.json({
      success: true,
      ...updated,
      booking: updated,
      status: newBookingStatus,
      bookingStatus: newBookingStatus,
      paymentStatus: newPaymentStatus
    });
  } catch (err: any) {
    console.error('Failed to update booking status:', err);
    res.status(500).json({ error: 'Failed to update booking status', details: err.message });
  }
});

// -------------------------------------------------------------
// TAHAP 7, 8, 9, 10: DEDICATED PRIVATE TOUR ENDPOINTS
// -------------------------------------------------------------

// TAHAP 7 & 8: Check Booking endpoint specifically for Private Tour
// Authoritative status from backend database (never localStorage)
// Supports checking Booking ID & Booking Code for both Open Trip (Share Tour) and Private Trip / Tour
app.get([
  '/api/private-tour/check-booking/:bookingCode', 
  '/api/private-tour/status/:bookingCode',
  '/api/bookings/check/:bookingCode'
], async (req, res) => {
  try {
    const rawCode = (req.params.bookingCode || '').trim();
    if (!rawCode) {
      return res.status(400).json({ error: 'Booking ID atau Kode booking wajib diisi.' });
    }

    let booking: any = await bookingsRepo.getByCode(rawCode);

    if (!booking) {
      return res.status(404).json({ 
        error: `Booking dengan ID / Kode "${rawCode}" tidak ditemukan. Harap periksa kembali Booking ID atau Kode Booking Anda.` 
      });
    }

    // Determine whether this booking is an Open Trip (shared) or Private Tour (private)
    const isShared = booking.bookingType === 'shared' || 
      booking.tourBookingType === 'shared' || 
      booking.serviceType === 'shared' || 
      Boolean(booking.batchId);

    const bookingType = isShared ? 'shared' : 'private';
    const bookingCategory = isShared ? 'OPEN TRIP / SHARE TOUR' : 'PRIVATE TOUR';

    // Standardize statuses using shared authoritative normalizer (supports camelCase/snake_case/whitespace/mixed case)
    const paymentStatus = normalizePaymentStatus(booking);
    const bookingStatus = normalizeBookingStatus(booking, paymentStatus);

    // Look up shared trip / batch if applicable
    let matchedTrip: any = null;
    let matchedBatch: any = null;
    if (isShared) {
      if (booking.tripId) {
        matchedTrip = await shareToursRepo.getTripById(booking.tripId);
      }
      if (booking.batchId) {
        matchedBatch = await shareToursRepo.getBatchById(booking.batchId);
      }
    }

    const tourSnapshot = booking.tourSnapshot || {
      tourId: booking.tripId || booking.details?.tourId || (isShared ? 'tour-open-trip' : 'tour-private'),
      tourName: booking.serviceName || booking.tripTitle || (matchedTrip?.title) || (isShared ? 'Open Trip Smart Journey' : 'Private Tour'),
      packageName: booking.details?.package || (isShared ? (matchedBatch?.departureDate ? `Open Trip (Jadwal: ${matchedBatch.departureDate})` : 'Paket Open Trip') : 'Private Exclusive'),
      duration: booking.details?.duration || '1 Hari',
      vehicleName: booking.details?.vehicleName || (isShared ? 'Armada Wisata Open Trip (HiAce / Jeep Bromo)' : 'Standard Private Tourism Vehicle'),
      itinerary: booking.details?.itinerary || []
    };

    const tripTitle = booking.tripTitle || booking.serviceName || matchedTrip?.title || tourSnapshot.tourName;
    const departureDate = booking.departureDate || matchedBatch?.departureDate || booking.details?.date || '';
    const duration = booking.details?.duration || tourSnapshot.duration || '1 Hari';

    const rawMembers = booking.participantData?.members || booking.participantsManifest || [];
    const participantsNames = Array.isArray(booking.participantsNames) && booking.participantsNames.length > 0
      ? booking.participantsNames
      : (Array.isArray(rawMembers) && rawMembers.length > 0
          ? rawMembers.map((m: any) => m.name || m.fullName)
          : [booking.customerName || booking.fullName || 'Tamu Utama']);

    const participantsCount = booking.participantsCount || booking.details?.guests || booking.details?.passengers || participantsNames.length || 1;

    const discount = Math.max(0, Math.round(Number(
      booking.discount !== undefined && booking.discount !== null
        ? booking.discount
        : (booking.details?.verifiedDiscount ?? booking.details?.discountAmount ?? 0)
    )));
    let baseAmount = Number(booking.baseAmount || 0);
    if (!baseAmount || baseAmount <= 0) {
      const netBase = Number(booking.totalPriceIDR || booking.totalPrice || 0);
      baseAmount = netBase > 0 ? (netBase + discount) : 0;
    }
    const promoCode = booking.promoCode || booking.details?.promoCode || null;
    let uniqueCode = Number(booking.uniqueCode || 0);
    let paymentAmount = Number(booking.paymentAmount || 0);

    // CRITICAL: Unique code and finalPaymentAmount must be generated and locked ONCE when booking/summary is first created.
    // If booking already has locked values, NEVER regenerate/recalculate on refresh, back, or reopen!
    if ((!uniqueCode || uniqueCode < 1 || uniqueCode > 99 || !paymentAmount) && baseAmount > 0) {
      const allBookings = await bookingsRepo.getAll();
      uniqueCode = generateUniquePaymentCode(allBookings.filter(b => b.id !== booking.id));
      const payableBase = Math.max(0, baseAmount - discount);
      paymentAmount = payableBase + uniqueCode;
      booking.uniqueCode = uniqueCode;
      booking.paymentAmount = paymentAmount;
      booking.baseAmount = baseAmount;
      booking.discount = discount;
      await bookingsRepo.update(booking.id, {
        baseAmount,
        discount,
        uniqueCode,
        paymentAmount
      }).catch(err => console.warn('Failed to lock unique code on summary check:', err));
    } else if (!paymentAmount && baseAmount > 0 && uniqueCode > 0) {
      const payableBase = Math.max(0, baseAmount - discount);
      paymentAmount = payableBase + uniqueCode;
      booking.paymentAmount = paymentAmount;
      await bookingsRepo.update(booking.id, { paymentAmount }).catch(() => {});
    }

    // Critical Fix #1: Gate Access - canDownloadFinalSummary is strictly unlocked ONLY when booking is Confirmed AND Paid
    const isConfirmed = bookingStatus === 'Confirmed' || bookingStatus === 'Completed';
    const isPaid = paymentStatus === 'Paid';
    const canDownloadFinalSummary = isConfirmed && isPaid;
    const canDownloadInvoice = canDownloadFinalSummary;

    // Status Guidance Messaging
    let gateMessage = '';
    if (bookingStatus === 'Cancelled' || bookingStatus === 'Rejected') {
      gateMessage = 'Pemesanan ini telah dibatalkan.';
    } else if (paymentStatus !== 'Paid') {
      gateMessage = 'Status: Menunggu Pembayaran. Anda dapat melihat dan mengunduh invoice tagihan atau melakukan pembayaran langsung.';
    } else if (bookingStatus !== 'Confirmed' && bookingStatus !== 'Completed') {
      gateMessage = 'Pembayaran berhasil diterima. Pemesanan sedang dalam review admin (waiting for confirmation).';
    } else {
      gateMessage = 'Pemesanan Anda telah dikonfirmasi resmi.';
    }

    return res.json({
      found: true,
      bookingCode: booking.bookingCode || booking.id,
      id: booking.id,
      bookingType,
      bookingCategory,
      isShared,
      batchId: booking.batchId || matchedBatch?.id || null,
      serviceName: tripTitle,
      tripTitle,
      packageName: booking.details?.package || tourSnapshot.packageName || (isShared ? 'Paket Open Trip' : 'Private Exclusive'),
      departureDate,
      duration,
      participantsCount,
      customerName: maskName(booking.customerName || booking.fullName || ''),
      vehicleName: booking.details?.vehicleName || tourSnapshot.vehicleName || (isShared ? 'Armada Wisata Open Trip' : 'Standard Private Tourism Vehicle'),
      pickupLocation: booking.details?.pickupLocation || booking.participantData?.pickupLocation || (isShared ? 'Meeting Point Open Trip' : 'Hotel Lobby / Meeting Point'),
      dropoffLocation: booking.details?.dropoffLocation || booking.participantData?.dropoffLocation || '',
      baseAmount,
      discount,
      promoCode,
      uniqueCode,
      paymentAmount,
      finalPaymentAmount: paymentAmount,
      totalPaid: paymentAmount,
      totalAmount: paymentAmount,
      totalAmountIDR: paymentAmount,
      invoiceNumber: (booking as any).invoiceNumber || `INV-${booking.bookingCode || booking.id}`,
      totalPrice: Math.max(0, baseAmount - discount),
      totalPriceIDR: Math.max(0, baseAmount - discount),
      currency: 'IDR',
      paymentStatus,
      bookingStatus,
      paidAt: booking.paidAt || null,
      paymentMethod: booking.participantData?.paymentMethod ? booking.participantData.paymentMethod.toUpperCase() : 'ARTOPAY GATEWAY',
      canDownloadFinalSummary,
      canDownloadInvoice,
      gateMessage,
      tourSnapshot,
      createdAt: booking.createdAt || new Date().toISOString()
    });
  } catch (err: any) {
    console.error('Error in /api/private-tour/check-booking:', err);
    return res.status(500).json({ error: 'Gagal memeriksa status booking', details: err.message });
  }
});

// ==============================================================================
// OPEN TRIP / SHARE TOUR DEPARTURE BOARD ENDPOINT (FIDS)
// Flight Information Display System style departure board strictly for confirmed Open Trip bookings
// ==============================================================================
app.get([
  '/api/open-trip/departure-board/:bookingCode',
  '/api/sharetour/departure-board/:bookingCode'
], async (req, res) => {
  try {
    const rawCode = (req.params.bookingCode || '').trim();
    if (!rawCode) {
      return res.status(400).json({ error: 'Kode booking wajib diisi.' });
    }

    const booking: any = await bookingsRepo.getByCode(rawCode);
    if (!booking) {
      return res.status(404).json({ error: `Booking dengan kode "${rawCode}" tidak ditemukan.` });
    }

    // Validate bookingType="shared" / Open Trip
    const isShared = booking.bookingType === 'shared' || 
      booking.tourBookingType === 'shared' || 
      booking.serviceType === 'shared' || 
      Boolean(booking.batchId);

    if (!isShared) {
      return res.status(400).json({ 
        error: 'Pemesanan ini adalah Private Tour, bukan Open Trip. Layar Departure Board hanya diperuntukkan bagi peserta Open Trip / Share Tour.',
        isShared: false 
      });
    }

    const isConfirmed = booking.status === 'Confirmed' || booking.status === 'Completed';
    const isPaid = (booking.paymentStatus || '').toLowerCase() === 'paid';

    // Gate Access: Only accessible if Confirmed
    if (!isConfirmed) {
      return res.json({
        accessible: false,
        isShared: true,
        bookingCode: booking.bookingCode || booking.id,
        bookingStatus: booking.status || 'Pending Payment',
        paymentStatus: booking.paymentStatus || 'Pending',
        isPaid,
        tripTitle: booking.tripTitle || booking.serviceName || 'Open Trip',
        departureDate: booking.departureDate || '',
        message: 'Departure Board hanya dapat diakses setelah pemesanan Anda berstatus Confirmed resmi oleh Admin Pusat.'
      });
    }

    // Resolve Batch and Trip
    let batch: any = null;
    if (booking.batchId) {
      batch = await shareToursRepo.getBatchById(booking.batchId);
    }

    let trip: any = null;
    const tripId = booking.tripId || batch?.tripId;
    if (tripId) {
      trip = await shareToursRepo.getTripById(tripId);
    }

    // Resolve departure time from batch, trip, or itinerary
    let departureTime = '03:00 WIB';
    if (batch && (batch as any).departureTime) {
      departureTime = (batch as any).departureTime;
    } else if (trip && (trip as any).departureTime) {
      departureTime = (trip as any).departureTime;
    } else if (trip?.itinerary?.[0]?.timeSchedules?.[0]?.time) {
      departureTime = trip.itinerary[0].timeSchedules[0].time + ' WIB';
    } else if (booking.details?.pickupTime) {
      departureTime = booking.details.pickupTime;
    }

    // Fetch all bookings to get other confirmed bookings in the SAME batch
    const allBookings = await bookingsRepo.getAll();
    const batchId = booking.batchId || batch?.id;

    // Filter confirmed bookings belonging to this batch
    const batchConfirmedBookings = allBookings.filter(b => {
      const isSameBatch = Boolean(batchId && b.batchId && b.batchId === batchId);
      const isConfirmedBooking = b.status === 'Confirmed' || b.status === 'Completed';
      return isSameBatch && isConfirmedBooking;
    });

    // Ensure the current booking is included
    const hasCurrent = batchConfirmedBookings.some(b => b.id === booking.id || b.bookingCode === booking.bookingCode);
    if (!hasCurrent) {
      batchConfirmedBookings.push(booking);
    }

    // Calculate confirmed pax & build passenger manifest
    let totalConfirmedPax = 0;
    const passengers: Array<{
      id: string;
      name: string;
      pax: number;
      isYou: boolean;
      status: string;
    }> = [];

    batchConfirmedBookings.forEach((b, idx) => {
      const isYou = (b.id === booking.id || b.bookingCode === booking.bookingCode);
      const pax = Math.max(1, Number(b.participantsCount) || 1);
      totalConfirmedPax += pax;

      // Privacy: Only name and pax! NEVER include email, phone/whatsapp, payment reference, or price
      let displayName = isYou 
        ? (booking.customerName || booking.fullName || 'Tamu Utama')
        : (b.customerName || b.fullName || `Peserta #${idx + 1}`);

      passengers.push({
        id: b.id || `pax-${idx}`,
        name: displayName,
        pax,
        isYou,
        status: 'CONFIRMED'
      });
    });

    // Place "YOU" first for customer visibility
    passengers.sort((a, b) => (a.isYou === b.isYou ? 0 : a.isYou ? -1 : 1));

    const maxCapacity = batch?.quota || (batch ? (Number(batch.availableSeats || 0) + totalConfirmedPax) : 14);
    const availableSeats = Math.max(0, maxCapacity - totalConfirmedPax);

    let boardStatus = 'ON SCHEDULE';
    if (batch?.status === 'Closed' || availableSeats <= 0) {
      boardStatus = 'GATE READY / FULL';
    } else if (totalConfirmedPax >= 4) {
      boardStatus = 'CONFIRMED TO GO';
    } else {
      boardStatus = 'ON SCHEDULE';
    }

    return res.json({
      accessible: true,
      isShared: true,
      bookingCode: booking.bookingCode || booking.id,
      tripTitle: trip?.title || booking.tripTitle || booking.serviceName || 'Open Trip Smart Journey',
      batchId: batchId || 'BATCH-001',
      departureDate: batch?.departureDate || booking.departureDate || '',
      departureTime,
      meetingPoint: trip?.location || booking.pickupLocation || booking.details?.pickupLocation || 'Meeting Point Smart Journey',
      boardStatus,
      totalConfirmedPax,
      maxCapacity,
      availableSeats,
      passengers,
      customer: {
        bookingCode: booking.bookingCode || booking.id,
        customerName: booking.customerName || booking.fullName,
        pax: booking.participantsCount || 1,
        bookingStatus: booking.status,
        paymentStatus: booking.paymentStatus
      }
    });
  } catch (err: any) {
    console.error('Error in /api/open-trip/departure-board:', err);
    return res.status(500).json({ error: 'Gagal memuat Departure Board', details: err.message });
  }
});

// Endpoint for Final Booking Summary / Invoice Data
// Supports both Open Trip (Share Tour) and Private Tour
app.get([
  '/api/private-tour/final-summary/:bookingCode', 
  '/api/private-tour/final-confirmation/:bookingCode',
  '/api/bookings/:bookingCode/final-summary'
], async (req, res) => {
  try {
    const rawCode = (req.params.bookingCode || '').trim();
    if (!rawCode) {
      return res.status(400).json({ error: 'Booking not found. Please check your Booking Code.' });
    }

    const booking: any = await bookingsRepo.getByCode(rawCode);

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found. Please check your Booking Code.' });
    }

    // Standardize statuses & enforce strict Paid + Confirmed/Completed gate (Admin retains access)
    const isAdminRequester = checkIsAdmin(req);
    const access = evaluateInvoicePdfAccess(booking, isAdminRequester);
    const { paymentStatus, bookingStatus } = access;
    if (!access.allowed) {
      return res.status(403).json({
        error: 'Dokumen Final Booking Confirmation masih terkunci (403 Forbidden). Dokumen hanya dapat diakses setelah pembayaran lunas dan pemesanan dikonfirmasi resmi oleh admin.',
        bookingStatus,
        paymentStatus,
        canDownloadFinalSummary: false
      });
    }

    // Determine category
    const isShared = booking.bookingType === 'shared' || 
      booking.tourBookingType === 'shared' || 
      booking.serviceType === 'shared' || 
      Boolean(booking.batchId);

    let matchedTrip: any = null;
    let matchedBatch: any = null;
    if (isShared) {
      if (booking.tripId) matchedTrip = await shareToursRepo.getTripById(booking.tripId);
      if (booking.batchId) matchedBatch = await shareToursRepo.getBatchById(booking.batchId);
    }

    // SNAPSHOT DATA
    const tourSnapshot = booking.tourSnapshot || {
      tourId: booking.tripId || booking.details?.tourId || (isShared ? 'tour-open-trip' : 'tour-private'),
      tourName: booking.serviceName || booking.tripTitle || matchedTrip?.title || (isShared ? 'Open Trip Smart Journey' : 'Private Tour'),
      packageName: booking.details?.package || (isShared ? (matchedBatch?.departureDate ? `Open Trip (Jadwal: ${matchedBatch.departureDate})` : 'Paket Open Trip') : 'Private Exclusive Package'),
      duration: booking.details?.duration || '1 Hari',
      vehicleName: booking.details?.vehicleName || (isShared ? 'Armada Wisata Open Trip' : 'Standard Private Tourism Vehicle'),
      itinerary: booking.details?.itinerary || []
    };

    const discount = Math.max(0, Math.round(Number(
      booking.discount !== undefined && booking.discount !== null
        ? booking.discount
        : (booking.details?.verifiedDiscount ?? booking.details?.discountAmount ?? 0)
    )));
    let baseAmount = Number(booking.baseAmount || 0);
    if (!baseAmount || baseAmount <= 0) {
      const netBase = Number(booking.totalPriceIDR || booking.totalPrice || 0);
      baseAmount = netBase > 0 ? (netBase + discount) : 0;
    }
    const promoCode = booking.promoCode || booking.details?.promoCode || null;
    const uniqueCode = Number(booking.uniqueCode || 0);
    const payableBase = Math.max(0, baseAmount - discount);
    const paymentAmount = Number(booking.paymentAmount || 0) || (payableBase + uniqueCode);

    // Section 8: Consistent Verification Hash
    if (!booking.verificationHash) {
      const codeClean = (booking.bookingCode || booking.id).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const seed = (booking.confirmedAt || booking.createdAt || booking.id || 'SJ').replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase();
      booking.verificationHash = `SJ-VERIFIED-${codeClean}-${seed}`;
      await bookingsRepo.update(booking.id, { verificationHash: booking.verificationHash });
    }
    const verificationHash = booking.verificationHash;

    const rawMembers = booking.participantData?.members || booking.participantsManifest || [];
    const participantsManifest = Array.isArray(rawMembers) && rawMembers.length > 0
      ? rawMembers.map((m: any, i: number) => ({
          name: m.name || m.fullName || `Peserta ${i + 1}`,
          nationality: m.nationality || m.country || ''
        }))
      : (booking.participantsNames || [booking.customerName || booking.fullName || 'Tamu Utama']).map((name: string) => ({
          name,
          nationality: booking.nationalityType === 'foreign' ? 'International' : (booking.nationalityType === 'domestic' ? 'Indonesia' : '')
        }));

    const bookingDateFormatted = booking.createdAt 
      ? new Date(booking.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })
      : new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });

    const paymentDateFormatted = booking.paidAt 
      ? new Date(booking.paidAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : (booking.createdAt ? new Date(booking.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }) : '-');

    return res.json({
      success: true,
      documentType: 'FINAL_BOOKING_SUMMARY',
      generatedAt: new Date().toISOString(),
      bookingCode: booking.bookingCode || booking.id,
      invoiceNumber: (booking as any).invoiceNumber || `INV-${booking.bookingCode || booking.id}`,
      id: booking.id,
      bookingDate: bookingDateFormatted,
      bookingStatus,
      paymentStatus,
      verificationHash,
      customer: {
        name: booking.customerName || booking.fullName || '',
        email: booking.customerEmail || booking.email || '',
        phone: booking.customerPhone || booking.phone || '',
        pickupLocation: booking.details?.pickupLocation || booking.participantData?.pickupLocation || (isShared ? 'Meeting Point Open Trip' : 'Hotel Lobby / Meeting Point'),
        dropoffLocation: booking.details?.dropoffLocation || booking.participantData?.dropoffLocation || ''
      },
      trip: {
        title: booking.serviceName || booking.tripTitle || matchedTrip?.title || tourSnapshot.tourName,
        package: booking.details?.package || tourSnapshot.packageName || (isShared ? 'Paket Open Trip' : 'Private Exclusive Package'),
        departureDate: booking.departureDate || matchedBatch?.departureDate || booking.details?.date || '',
        duration: booking.details?.duration || tourSnapshot.duration || '1 Hari',
        participantsCount: booking.participantsCount || booking.details?.guests || 1,
        participantsNames: booking.participantsNames || [booking.customerName || booking.fullName || 'Tamu Utama'],
        participantsManifest,
        vehicleName: booking.details?.vehicleName || tourSnapshot.vehicleName || (isShared ? 'Armada Wisata Open Trip' : 'Standard Private Tourism Vehicle'),
        pickupLocation: booking.details?.pickupLocation || booking.participantData?.pickupLocation || (isShared ? 'Meeting Point Open Trip' : 'Hotel Lobby / Meeting Point'),
        dropoffLocation: booking.details?.dropoffLocation || booking.participantData?.dropoffLocation || '',
        itinerary: tourSnapshot.itinerary || booking.details?.itinerary || []
      },
      payment: {
        baseAmount,
        basePrice: baseAmount,
        discount,
        promoCode,
        uniqueCode,
        totalPaid: paymentAmount,
        paymentAmount,
        totalAmount: paymentAmount,
        totalAmountIDR: paymentAmount,
        finalPaymentAmount: paymentAmount,
        currency: 'IDR',
        paidAt: booking.paidAt || booking.createdAt || new Date().toISOString(),
        paymentDate: paymentDateFormatted,
        paymentId: booking.paymentId || booking.paymentIntentId || 'SETTLED_ARTOPAY_TX',
        paymentMethod: booking.participantData?.paymentMethod ? booking.participantData.paymentMethod.toUpperCase() : 'ARTOPAY GATEWAY'
      },
      company: {
        name: 'Smart Journey Indonesia',
        legalEntity: 'PT Sawah Jaya Trans',
        brand: 'Smart Journey',
        hotline: '+62 852-1234-7289',
        email: 'Info@sawahjayatrans.com',
        website: 'https://smartjourney.id',
        operationalHub: 'Malang & Surabaya, Jawa Timur, Indonesia'
      }
    });
  } catch (err: any) {
    console.error('Error in /api/private-tour/final-summary:', err);
    return res.status(500).json({ error: 'Gagal membuat dokumen final booking summary', details: err.message });
  }
});

// =========================================================================
// TAHAP 10: ACTUAL BINARY PDF GENERATION SERVICE (SERVER-SIDE PDFKIT)
// Endpoint: GET /api/private-tour/invoice-pdf/:bookingCode
// Content-Type: application/pdf
// Content-Disposition: attachment; filename="SmartJourney-Final-Booking-SJ-XXXXXX.pdf"
// =========================================================================
type PdfDiagStage =
  | 'booking_lookup'
  | 'shared_trip_lookup'
  | 'verification_hash'
  | 'pdf_data_mapping'
  | 'pdf_generation'
  | 'pdf_stream_completion';

function safePdfStr(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  }
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    if (typeof value === 'number' && !Number.isFinite(value)) return fallback;
    return String(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.toISOString();
  }
  return fallback;
}

function safePdfNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string') {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function safePdfDateId(value: unknown, includeTime: boolean, fallback: string): string {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    const date = value instanceof Date ? value : new Date(value as any);
    if (Number.isNaN(date.getTime())) {
      return typeof value === 'string' && value.trim() ? value.trim() : fallback;
    }
    const opts: Intl.DateTimeFormatOptions = includeTime
      ? { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { day: '2-digit', month: 'long', year: 'numeric' };
    return date.toLocaleDateString('id-ID', opts) + (includeTime ? ' WIB' : '');
  } catch {
    return fallback;
  }
}

function safePdfNameList(value: unknown, fallbackName: string): string[] {
  if (Array.isArray(value)) {
    const list = value.map((item) => safePdfStr(item, '')).filter(Boolean);
    return list.length > 0 ? list : [fallbackName];
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        const list = parsed.map((item) => safePdfStr(item, '')).filter(Boolean);
        return list.length > 0 ? list : [fallbackName];
      }
    } catch {
      return [value.trim()];
    }
  }
  return [fallbackName];
}

function describeValueType(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (value instanceof Date) return 'Date';
  if (Array.isArray(value)) return `Array(${value.length})`;
  return typeof value;
}

app.get([
  '/api/private-tour/invoice-pdf/:bookingCode',
  '/api/private-tour/final-confirmation-pdf/:bookingCode',
  '/api/private-tour/final-summary-pdf/:bookingCode',
  '/api/bookings/:bookingCode/final-summary.pdf',
  '/api/bookings/:bookingCode/final-confirmation.pdf',
  '/api/bookings/:bookingCode/invoice.pdf'
], async (req, res) => {
  const requestId = crypto.randomUUID();
  let stage: PdfDiagStage = 'booking_lookup';
  let diagBookingCode = '';
  let diagBookingStatus = '';
  let diagPaymentStatus = '';
  let dataTypes: Record<string, string> = {};

  try {
    const rawCode = safePdfStr(req.params.bookingCode, '');
    diagBookingCode = rawCode;
    if (!rawCode) {
      return res.status(400).json({ error: 'Kode booking wajib diisi', requestId });
    }

    const booking: any = await bookingsRepo.getByCode(rawCode);

    if (!booking) {
      return res.status(404).json({ error: `Booking dengan kode "${rawCode}" tidak ditemukan.`, requestId });
    }

    const isAdminRequester = checkIsAdmin(req);
    const access = evaluateInvoicePdfAccess(booking, isAdminRequester);
    const { paymentStatus, bookingStatus } = access;
    diagBookingStatus = bookingStatus;
    diagPaymentStatus = paymentStatus;
    diagBookingCode = safePdfStr(booking.bookingCode || booking.id, rawCode);

    // Gate access: PDF download locked (HTTP 403 Forbidden) until Paid AND Confirmed/Completed (Admins retain access)
    if (!access.allowed) {
      return res.status(403).json({
        error: 'Dokumen Final Booking Confirmation masih terkunci (403 Forbidden). Dokumen hanya dapat diunduh setelah pembayaran berstatus Lunas (Paid) dan pemesanan telah dikonfirmasi resmi oleh Admin Pusat.',
        bookingStatus,
        paymentStatus,
        canDownloadFinalSummary: false,
        requestId,
      });
    }

    // Stage 2: Shared trip / batch lookup (non-fatal if optional metadata lookup fails)
    stage = 'shared_trip_lookup';
    const isShared = booking.bookingType === 'shared' ||
      booking.tourBookingType === 'shared' ||
      booking.serviceType === 'shared' ||
      Boolean(booking.batchId);

    let matchedTrip: any = null;
    let matchedBatch: any = null;
    if (isShared) {
      if (booking.tripId) {
        matchedTrip = await shareToursRepo.getTripById(safePdfStr(booking.tripId, '')).catch((tripErr: any) => {
          console.warn('[PDF Shared Trip Lookup Notice]', {
            requestId,
            bookingCode: diagBookingCode,
            stage,
            errorName: tripErr?.name || 'Error',
            errorMessage: tripErr?.message || String(tripErr),
          });
          return null;
        });
      }
      if (booking.batchId) {
        matchedBatch = await shareToursRepo.getBatchById(safePdfStr(booking.batchId, '')).catch((batchErr: any) => {
          console.warn('[PDF Shared Batch Lookup Notice]', {
            requestId,
            bookingCode: diagBookingCode,
            stage,
            errorName: batchErr?.name || 'Error',
            errorMessage: batchErr?.message || String(batchErr),
          });
          return null;
        });
      }
    }

    // Stage 3: Verification hash generation & non-blocking persistence
    stage = 'verification_hash';
    const bookingCode = safePdfStr(booking.bookingCode || booking.id, rawCode);
    if (!safePdfStr(booking.verificationHash, '')) {
      const codeClean = bookingCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'BOOKING';
      const seedSource = safePdfStr(booking.confirmedAt || booking.createdAt || booking.id, 'SJ');
      const seed = seedSource.replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase() || 'SJ';
      booking.verificationHash = `SJ-VERIFIED-${codeClean}-${seed}`;
      await bookingsRepo.update(safePdfStr(booking.id, bookingCode), {
        verificationHash: booking.verificationHash
      }).catch((hashErr: any) => {
        console.warn('[PDF VerificationHash Persist Notice]:', {
          requestId,
          bookingCode,
          stage,
          errorName: hashErr?.name || 'Error',
          errorMessage: hashErr?.message || String(hashErr),
        });
      });
    }
    const verificationHash = safePdfStr(booking.verificationHash, `SJ-VERIFIED-${bookingCode}`);

    // Stage 4: Safe PDF data mapping (no PII logged)
    stage = 'pdf_data_mapping';
    const rawBooking = booking as any;
    const rawDetails = booking.details && typeof booking.details === 'object' ? booking.details : {};
    const rawParticipantData = booking.participantData && typeof booking.participantData === 'object'
      ? booking.participantData
      : {};
    const rawSnapshot = booking.tourSnapshot && typeof booking.tourSnapshot === 'object'
      ? booking.tourSnapshot
      : null;

    const rawItemsCandidate =
      rawBooking.items ?? rawBooking.lineItems ?? rawBooking.orderItems ?? rawDetails.items ?? rawSnapshot?.items;
    const rawPhoneVal = booking.customerPhone ?? booking.phone ?? booking.whatsapp ?? rawParticipantData.whatsapp ?? rawParticipantData.phone ?? rawDetails.whatsapp ?? rawDetails.phone;
    const rawEmailVal = booking.customerEmail ?? booking.email ?? rawParticipantData.email ?? rawDetails.email ?? rawDetails.customerEmail;
    const rawNameVal = booking.customerName ?? booking.fullName ?? rawParticipantData.name ?? rawDetails.fullName;
    const rawPkgVal = rawDetails.package ?? rawSnapshot?.packageName;
    // Resolve immutable booking language, currency, and exchange rate snapshot.
    // NEVER fetch live exchange rates here so previously issued invoices never change.
    const invoiceLanguage: SupportedLanguage = normalizeSupportedLanguage(
      rawBooking.language ?? rawDetails.language ?? rawParticipantData.language ?? rawDetails.pricingSnapshot?.language,
      'id'
    );
    const invoiceCurrency: SupportedCurrency = normalizeSupportedCurrency(
      rawBooking.currency ?? rawDetails.currency ?? rawParticipantData.currency ?? rawDetails.pricingSnapshot?.currency,
      'IDR'
    );
    const snapshotRateCandidate = Number(
      rawBooking.exchangeRate ??
      rawBooking.exchangeRateSnapshot?.exchangeRate ??
      rawDetails.exchangeRate ??
      rawDetails.exchangeRateSnapshot?.exchangeRate ??
      rawDetails.pricingSnapshot?.exchangeRate ??
      (invoiceCurrency === 'IDR' ? 1 : 0)
    );
    const invoiceExchangeRate =
      invoiceCurrency === 'IDR'
        ? 1
        : (Number.isFinite(snapshotRateCandidate) && snapshotRateCandidate > 0 ? snapshotRateCandidate : 0);
    const invoiceConvertedTotal = Number(
      rawBooking.convertedTotalAmount ??
      rawDetails.convertedTotalAmount ??
      rawDetails.pricingSnapshot?.convertedTotalAmount ??
      0
    );

    const rawTitleVal =
      rawSnapshot?.tourName ?? booking.serviceName ?? booking.tripTitle ?? matchedTrip?.title;

    dataTypes = {
      isShared: String(isShared),
      phoneType: describeValueType(rawPhoneVal),
      emailType: describeValueType(rawEmailVal),
      nameType: describeValueType(rawNameVal),
      tripPackageType: describeValueType(rawPkgVal),
      tripTitleType: describeValueType(rawTitleVal),
      departureDateType: describeValueType(booking.departureDate ?? matchedBatch?.departureDate ?? rawDetails.date),
      confirmedAtType: describeValueType(booking.confirmedAt),
      createdAtType: describeValueType(booking.createdAt),
      participantsNamesType: describeValueType(booking.participantsNames),
      itemsType: describeValueType(rawItemsCandidate),
    };

    const tourSnapshot = {
      tourId: safePdfStr(rawSnapshot?.tourId || booking.tripId || rawDetails.tourId, isShared ? 'tour-open-trip' : 'tour-private'),
      tourName: safePdfStr(rawTitleVal || rawSnapshot?.tourName, isShared ? 'Open Trip Smart Journey' : 'Private Tour'),
      packageName: safePdfStr(
        rawPkgVal,
        isShared
          ? (matchedBatch?.departureDate ? `Open Trip (${safePdfStr(matchedBatch.departureDate)})` : 'Open Trip')
          : 'Private Exclusive'
      ),
      description: safePdfStr(rawSnapshot?.description, ''),
      duration: safePdfStr(rawSnapshot?.duration ?? rawDetails.duration, '1 Day'),
      vehicleName: safePdfStr(
        rawSnapshot?.vehicleName ?? rawDetails.vehicleName,
        isShared ? 'Open Trip Fleet' : 'Standard Private Tourism Vehicle'
      ),
      highlights: Array.isArray(rawSnapshot?.highlights) ? rawSnapshot.highlights : [],
      includes: Array.isArray(rawSnapshot?.includes)
        ? rawSnapshot.includes
        : (Array.isArray(rawSnapshot?.facilities) ? rawSnapshot.facilities : []),
      itinerary: Array.isArray(rawSnapshot?.itinerary)
        ? rawSnapshot.itinerary
        : (Array.isArray(rawDetails.itinerary) ? rawDetails.itinerary : [])
    };

    const verifiedDiscount = Math.max(0, Math.round(safePdfNum(
      booking.discount !== undefined && booking.discount !== null
        ? booking.discount
        : (rawDetails.verifiedDiscount ?? 0),
      0
    )));
    const baseAmount = safePdfNum(booking.baseAmount, 0) || (safePdfNum(booking.totalPriceIDR || booking.totalPrice, 0) + verifiedDiscount);
    const uniqueCode = Math.max(0, safePdfNum(booking.uniqueCode, 0));
    const paymentAmount = safePdfNum(booking.paymentAmount, 0) || Math.max(0, baseAmount - verifiedDiscount + uniqueCode);

    const customerNameSafe = safePdfStr(rawNameVal, 'Guest');
    const participantNamesSafe = safePdfNameList(booking.participantsNames, customerNameSafe);
    const rawMembers = rawParticipantData.members || booking.participantsManifest || [];
    const manifestItems = Array.isArray(rawMembers) && rawMembers.length > 0
      ? rawMembers.map((m: any, i: number) => ({
          name: safePdfStr(m?.name ?? m?.fullName ?? m, `Guest ${i + 1}`),
          nationality: safePdfStr(
            m?.nationality ?? m?.country,
            booking.nationalityType === 'foreign' ? 'International' : 'Indonesia (Domestic)'
          )
        }))
      : participantNamesSafe.map((name: string) => ({
          name,
          nationality: booking.nationalityType === 'foreign' ? 'International' : 'Indonesia (Domestic)'
        }));

    const bookingDateFormatted = safePdfDateId(
      booking.createdAt,
      false,
      safePdfStr(rawDetails.date, '-')
    );
    const paymentDateFormatted = safePdfDateId(
      booking.paidAt,
      true,
      safePdfStr(rawDetails.paymentDate, bookingDateFormatted)
    );
    const confirmedAtFormatted = booking.confirmedAt
      ? safePdfDateId(booking.confirmedAt, true, '')
      : undefined;

    const normalizedItems = Array.isArray(rawItemsCandidate)
      ? rawItemsCandidate
          .filter((it: any) => it && typeof it === 'object')
          .map((it: any, idx: number) => ({
            no: idx + 1,
            description: safePdfStr(it.description ?? it.name ?? it.title, 'Private Tour Service Item'),
            qty: it.qty ?? it.quantity ?? 1,
            unitPrice: safePdfNum(it.unitPrice ?? it.price, 0),
            amount: safePdfNum(it.amount ?? it.total, 0),
          }))
      : undefined;

    const nationalityLabel = (() => {
      const nat = safePdfStr(
        rawParticipantData.nationalityType ?? rawDetails.nationalityType ?? rawSnapshot?.nationalityType ?? booking.nationalityType,
        ''
      );
      if (nat === 'WNA_EUROPE') return 'Europe / International';
      if (nat === 'WNA_CHINA') return 'China';
      if (nat === 'WNI' || nat === 'domestic') return 'Indonesia (Domestic)';
      return nat && nat !== 'private' ? nat : 'Indonesia (Domestic)';
    })();

    const pdfPayload = {
      language: invoiceLanguage,
      baseCurrency: 'IDR' as const,
      exchangeRate: invoiceExchangeRate,
      convertedAmount: invoiceConvertedTotal > 0 ? invoiceConvertedTotal : undefined,
      invoiceNumber: safePdfStr(rawBooking.invoiceNumber, `INV-${bookingCode}`),
      bookingCode,
      bookingDate: bookingDateFormatted,
      bookingStatus,
      paymentStatus,
      confirmedAt: confirmedAtFormatted || undefined,
      verificationHash,
      notes: safePdfStr(rawParticipantData.specialRequests ?? rawDetails.notes ?? booking.adminNotes ?? rawBooking.notes, '') || undefined,
      customer: {
        name: customerNameSafe,
        email: safePdfStr(rawEmailVal, '-'),
        phone: safePdfStr(rawPhoneVal, '-'),
        nationality: nationalityLabel,
        pickupLocation: safePdfStr(
          rawDetails.pickupLocation ?? rawParticipantData.pickupLocation,
          isShared ? 'Meeting Point Open Trip' : '-'
        ),
        dropoffLocation: safePdfStr(rawDetails.dropoffLocation ?? rawParticipantData.dropoffLocation, '') || undefined,
      },
      pickup: {
        location: safePdfStr(
          rawDetails.pickupLocation ?? rawParticipantData.pickupLocation,
          isShared ? 'Meeting Point Open Trip' : 'Hotel Lobby / Meeting Point'
        ),
        date: safePdfStr(booking.departureDate ?? matchedBatch?.departureDate ?? rawDetails.date, '') || undefined,
        time: safePdfStr(rawDetails.pickupTime ?? rawParticipantData.pickupTime, '') || undefined,
      },
      trip: {
        title: tourSnapshot.tourName,
        package: tourSnapshot.packageName,
        description: tourSnapshot.description || undefined,
        departureDate: safePdfStr(booking.departureDate ?? matchedBatch?.departureDate ?? rawDetails.date, '-'),
        duration: tourSnapshot.duration,
        participantsCount: Math.max(1, Math.round(safePdfNum(
          booking.participantsCount ?? rawDetails.guests ?? rawDetails.passengers,
          manifestItems.length || 1
        ))),
        participantsNames: participantNamesSafe,
        participantsManifest: manifestItems,
        vehicleName: tourSnapshot.vehicleName,
        pickupLocation: safePdfStr(
          rawDetails.pickupLocation ?? rawParticipantData.pickupLocation,
          isShared ? 'Meeting Point Open Trip' : '-'
        ),
        dropoffLocation: safePdfStr(rawDetails.dropoffLocation ?? rawParticipantData.dropoffLocation, '') || undefined,
        highlights: tourSnapshot.highlights,
        includes: tourSnapshot.includes,
        itinerary: tourSnapshot.itinerary,
      },
      items: normalizedItems,
      payment: {
        baseAmount,
        uniqueCode,
        discount: verifiedDiscount,
        totalPaid: paymentAmount,
        currency: invoiceCurrency,
        baseCurrency: 'IDR' as const,
        exchangeRate: invoiceExchangeRate,
        convertedAmount: invoiceConvertedTotal > 0 ? invoiceConvertedTotal : undefined,
        paidAt: safePdfStr(booking.paidAt, ''),
        paymentDate: paymentDateFormatted,
        paymentId: safePdfStr(
          booking.paymentId ?? booking.paymentIntentId,
          paymentStatus === 'Paid' ? 'SETTLED_ARTOPAY' : 'PENDING_PAYMENT'
        ),
        paymentMethod: safePdfStr(rawParticipantData.paymentMethod, 'ArtoPay Gateway'),
        paymentProvider: safePdfStr(rawBooking.paymentProvider, 'ArtoPay'),
        paymentReference: safePdfStr(booking.paymentId ?? booking.paymentIntentId, `TX-${bookingCode}`),
      },
    };

    // Stage 5: PDF generation
    stage = 'pdf_generation';
    const pdfBuffer = await generatePrivateTourPdf(pdfPayload);

    // Stage 6: PDF stream validation & response completion
    stage = 'pdf_stream_completion';
    if (!isValidPdfBuffer(pdfBuffer)) {
      const actualLen = Buffer.isBuffer(pdfBuffer) ? (pdfBuffer as Buffer).length : 0;
      throw new Error(`Invalid PDF binary output (length=${actualLen})`);
    }

    const safeFileCode = sanitizePdfFilenameSegment(bookingCode);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="SmartJourney-Final-Booking-${safeFileCode}.pdf"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-PDF-Request-Id', requestId);
    return res.status(200).end(pdfBuffer);
  } catch (error: any) {
    const errName = error?.name || 'Error';
    const rawErrMessage = error?.message || String(error);
    const safeErrMessage = sanitizeMongoError(rawErrMessage);
    console.error('[Invoice PDF Error]', {
      requestId,
      route: req.originalUrl || req.path,
      bookingCode: diagBookingCode || safePdfStr(req.params.bookingCode, 'unknown'),
      stage,
      bookingStatus: diagBookingStatus || 'unknown',
      paymentStatus: diagPaymentStatus || 'unknown',
      errorName: errName,
      errorMessage: safeErrMessage,
      dataTypes,
      stack: error?.stack,
    });
    res.setHeader('X-PDF-Request-Id', requestId);
    return res.status(500).json({
      error: 'Gagal menghasilkan dokumen PDF',
      code: 'PDF_GENERATION_FAILED',
      requestId,
      stage,
      details: `${errName}: ${safeErrMessage}`.slice(0, 240),
    });
  }
});

// Read-only Admin PDF Runtime & Booking Diagnostics (zero mutation, zero PII)
app.get('/api/admin/diagnostics/pdf', requireAdminAuth, requirePermission('manageBookings'), async (req, res) => {
  const requestId = crypto.randomUUID();
  const bookingCodeParam = safePdfStr(req.query.bookingCode, '');
  const cwd = process.cwd();

  const fontChecks = {
    pdfkitPackageJson: fs.existsSync(path.join(cwd, 'node_modules', 'pdfkit', 'package.json')),
    helveticaCjs: fs.existsSync(path.join(cwd, 'node_modules', 'pdfkit', 'js', 'standard-fonts', 'Helvetica.cjs')),
    helveticaBoldCjs: fs.existsSync(path.join(cwd, 'node_modules', 'pdfkit', 'js', 'standard-fonts', 'HelveticaBold.cjs')),
    standardFontsChunksDir: fs.existsSync(path.join(cwd, 'node_modules', 'pdfkit', 'js', 'standard-fonts', 'chunks')),
    iccProfile: fs.existsSync(path.join(cwd, 'node_modules', 'pdfkit', 'js', 'data', 'sRGB_IEC61966_2_1.icc')),
    logoPngAtCwd: fs.existsSync(path.join(cwd, 'public', 'logo.png')),
  };

  let pdfkitVersion = 'unknown';
  try {
    const pkgRaw = fs.readFileSync(path.join(cwd, 'node_modules', 'pdfkit', 'package.json'), 'utf8');
    pdfkitVersion = JSON.parse(pkgRaw)?.version || 'unknown';
  } catch {
    pdfkitVersion = 'unreadable';
  }

  let smokeTest: { ok: boolean; bytes?: number; header?: string; error?: string } = { ok: false };
  try {
    const buf = await generatePrivateTourPdf({
      bookingCode: 'DIAG-SMOKE',
      bookingDate: '22 Desember 2026',
      bookingStatus: 'Confirmed',
      paymentStatus: 'Paid',
      customer: { name: 'Diag Smoke', email: '-', phone: '-', pickupLocation: '-' },
      trip: {
        title: 'Diagnostic Smoke Test',
        package: 'Private',
        departureDate: '-',
        duration: '1 Hari',
        participantsCount: 1,
        participantsNames: ['Diag Smoke'],
        vehicleName: '-',
        pickupLocation: '-',
      },
      payment: {
        baseAmount: 0,
        uniqueCode: 0,
        discount: 0,
        totalPaid: 0,
        currency: 'IDR',
        paidAt: '',
        paymentDate: '-',
        paymentId: 'DIAG',
        paymentMethod: '-',
      },
    });
    smokeTest = {
      ok: isValidPdfBuffer(buf),
      bytes: buf.length,
      header: buf.subarray(0, 8).toString('ascii'),
    };
  } catch (smokeErr: any) {
    smokeTest = {
      ok: false,
      error: `${smokeErr?.name || 'Error'}: ${sanitizeMongoError(smokeErr?.message || String(smokeErr))}`.slice(0, 240),
    };
  }

  let bookingDiag: Record<string, any> | null = null;
  if (bookingCodeParam) {
    try {
      const booking: any = await bookingsRepo.getByCode(bookingCodeParam);
      if (!booking) {
        bookingDiag = { found: false, bookingCode: bookingCodeParam };
      } else {
        const access = evaluateInvoicePdfAccess(booking, false);
        bookingDiag = {
          found: true,
          bookingCode: safePdfStr(booking.bookingCode || booking.id, bookingCodeParam),
          status: booking.status,
          paymentStatus: booking.paymentStatus,
          normalizedBookingStatus: access.bookingStatus,
          normalizedPaymentStatus: access.paymentStatus,
          canDownloadForCustomer: access.allowed,
          hasConfirmedAt: Boolean(booking.confirmedAt),
          hasPaidAt: Boolean(booking.paidAt),
          hasVerificationHash: Boolean(booking.verificationHash),
          hasTourSnapshot: Boolean(booking.tourSnapshot && typeof booking.tourSnapshot === 'object'),
          fieldTypes: {
            phone: describeValueType(booking.customerPhone ?? booking.phone),
            email: describeValueType(booking.customerEmail ?? booking.email),
            participantsNames: describeValueType(booking.participantsNames),
            confirmedAt: describeValueType(booking.confirmedAt),
            paidAt: describeValueType(booking.paidAt),
            createdAt: describeValueType(booking.createdAt),
            detailsPackage: describeValueType(booking.details?.package),
            items: describeValueType(booking.items ?? booking.details?.items),
          },
        };
      }
    } catch (lookupErr: any) {
      bookingDiag = {
        found: false,
        error: `${lookupErr?.name || 'Error'}: ${sanitizeMongoError(lookupErr?.message || String(lookupErr))}`.slice(0, 240),
      };
    }
  }

  return res.json({
    requestId,
    runtime: {
      nodeVersion: process.version,
      vercel: isVercelRuntime(),
      vercelEnv: process.env.VERCEL_ENV || null,
      cwd,
      pdfkitVersion,
    },
    assets: fontChecks,
    smokeTest,
    booking: bookingDiag,
  });
});

// TAHAP 9 & 10: Standalone Printable A4 Document / PDF Service (HTML Fallback)
// Allows direct browser print-to-PDF with correct default filename: SmartJourney-Final-Booking-${bookingCode}.pdf
app.get('/api/private-tour/invoice-html/:bookingCode', async (req, res) => {
  try {
    const rawCode = (req.params.bookingCode || '').trim();
    if (!rawCode) {
      return res.status(400).send('<h1>400 Bad Request: Kode booking wajib diisi</h1>');
    }

    const booking: any = await bookingsRepo.getByCode(rawCode);

    if (!booking) {
      return res.status(404).send('<h1>404 Not Found: Booking tidak ditemukan</h1>');
    }

    const access = evaluateInvoicePdfAccess(booking, checkIsAdmin(req));
    const { paymentStatus, bookingStatus } = access;
    if (!access.allowed) {
      return res.status(403).send('<h1>403 Forbidden: Dokumen Final Booking Confirmation masih terkunci. Pembayaran harus lunas dan pemesanan harus dikonfirmasi oleh Admin.</h1>');
    }

    // Determine category
    const isShared = booking.bookingType === 'shared' || 
      booking.tourBookingType === 'shared' || 
      booking.serviceType === 'shared' || 
      Boolean(booking.batchId);

    let matchedTrip: any = null;
    let matchedBatch: any = null;
    if (isShared) {
      if (booking.tripId) matchedTrip = await shareToursRepo.getTripById(booking.tripId);
      if (booking.batchId) matchedBatch = await shareToursRepo.getBatchById(booking.batchId);
    }

    const tourSnapshot = booking.tourSnapshot || {
      tourId: booking.tripId || booking.details?.tourId || (isShared ? 'tour-open-trip' : 'tour-private'),
      tourName: booking.serviceName || booking.tripTitle || matchedTrip?.title || (isShared ? 'Open Trip Smart Journey' : 'Private Tour'),
      packageName: booking.details?.package || (isShared ? (matchedBatch?.departureDate ? `Open Trip (Jadwal: ${matchedBatch.departureDate})` : 'Paket Open Trip') : 'Private Exclusive'),
      duration: booking.details?.duration || '1 Hari',
      vehicleName: booking.details?.vehicleName || (isShared ? 'Armada Wisata Open Trip' : 'Standard Private Tourism Vehicle'),
      itinerary: booking.details?.itinerary || []
    };

    const verifiedDiscount = Math.max(0, Math.round(Number(
      booking.discount !== undefined && booking.discount !== null
        ? booking.discount
        : (booking.details?.verifiedDiscount ?? 0)
    )));
    const baseAmount = Number(booking.baseAmount) || ((Number(booking.totalPriceIDR || booking.totalPrice || 0)) + verifiedDiscount);
    const uniqueCode = Number(booking.uniqueCode) || 0;
    const paymentAmount = Number(booking.paymentAmount) || Math.max(0, baseAmount - verifiedDiscount + uniqueCode);
    const promoCodeEscaped = sanitizeHtml(booking.promoCode || booking.details?.promoCode || '');

    if (!booking.verificationHash) {
      const codeClean = (booking.bookingCode || booking.id).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const seed = (booking.confirmedAt || booking.createdAt || booking.id || 'SJ').replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase();
      booking.verificationHash = `SJ-VERIFIED-${codeClean}-${seed}`;
      await bookingsRepo.update(booking.id, { verificationHash: booking.verificationHash });
    }
    const verificationHash = sanitizeHtml(booking.verificationHash);
    const bookingCode = sanitizeHtml(booking.bookingCode || booking.id);

    const rawMembers = booking.participantData?.members || booking.participantsManifest || [];
    const manifestItems = Array.isArray(rawMembers) && rawMembers.length > 0
      ? rawMembers.map((m: any, i: number) => `${i + 1}. ${sanitizeHtml(m.name || m.fullName)}${m.nationality ? ' — ' + sanitizeHtml(m.nationality) : ''}`)
      : (booking.participantsNames || [booking.customerName || booking.fullName || 'Tamu Utama']).map((name: string, i: number) => 
          `${i + 1}. ${sanitizeHtml(name)}${booking.nationalityType === 'foreign' ? ' — International' : (booking.nationalityType === 'domestic' ? ' — Indonesia' : '')}`
        );

    const itineraryItems = Array.isArray(tourSnapshot.itinerary) && tourSnapshot.itinerary.length > 0
      ? tourSnapshot.itinerary.map((item: any, idx: number) => {
          const rawTitle = typeof item === 'string' ? item : (item.title || item.day || `Day ${idx + 1}`);
          const rawDesc = typeof item === 'object' && item.desc ? item.desc : (typeof item === 'object' && item.activities ? item.activities.join(', ') : '');
          const title = sanitizeHtml(rawTitle);
          const desc = sanitizeHtml(rawDesc);
          return `
            <div style="margin-bottom: 8px; padding: 8px 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
              <strong style="color: #0f172a; font-size: 13px;">${title}</strong>
              ${desc ? `<div style="color: #64748b; font-size: 12px; margin-top: 2px;">${desc}</div>` : ''}
            </div>
          `;
        }).join('')
      : '<p style="font-size: 12px; color: #64748b;">Itinerary standar operasional sesuai kesepakatan reservasi privat.</p>';

    const autoPrint = req.query.autoPrint === 'true';

    // File name matches requirement: SmartJourney-Final-Booking-SJ-8F42KD.pdf
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `inline; filename="SmartJourney-Final-Booking-${bookingCode}.html"`);

    const customerNameEscaped = sanitizeHtml(booking.customerName || booking.fullName || '-');
    const customerPhoneEscaped = sanitizeHtml(booking.customerPhone || booking.phone || '-');
    const customerEmailEscaped = sanitizeHtml(booking.customerEmail || booking.email || '-');
    const pickupEscaped = sanitizeHtml(booking.details?.pickupLocation || booking.participantData?.pickupLocation || '-');
    const dropoffEscaped = sanitizeHtml(booking.details?.dropoffLocation || booking.participantData?.dropoffLocation || '');
    const tourNameEscaped = sanitizeHtml(booking.serviceName || booking.tripTitle || tourSnapshot.tourName || '-');
    const packageNameEscaped = sanitizeHtml(booking.details?.package || tourSnapshot.packageName || 'Private Exclusive');
    const departureDateEscaped = sanitizeHtml(booking.departureDate || booking.details?.date || '-');
    const durationEscaped = sanitizeHtml(booking.details?.duration || tourSnapshot.duration || '1 Hari');
    const vehicleEscaped = sanitizeHtml(booking.details?.vehicleName || tourSnapshot.vehicleName || 'Standard Private Tourism Vehicle');
    const paymentMethodEscaped = sanitizeHtml(booking.participantData?.paymentMethod ? booking.participantData.paymentMethod.toUpperCase() : 'ARTOPAY GATEWAY');
    const paymentIdEscaped = sanitizeHtml(booking.paymentId || booking.paymentIntentId || 'TX-VERIFIED-ARTOPAY');
    const specialRequestsEscaped = sanitizeHtml(booking.details?.specialRequests || booking.notes || booking.specialRequests || booking.adminNotes || '');

    const html = `
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>SmartJourney-Final-Booking-${bookingCode}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 15mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: #f1f5f9;
      color: #0f172a;
      margin: 0;
      padding: 20px;
      font-size: 13px;
      line-height: 1.5;
    }
    .print-container {
      max-width: 800px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 32px;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);
    }
    .action-bar {
      max-width: 800px;
      margin: 0 auto 16px auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .btn {
      padding: 8px 16px;
      border-radius: 6px;
      font-weight: 600;
      cursor: pointer;
      font-size: 13px;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .btn-primary {
      background: #047857;
      color: white;
      border: none;
    }
    .btn-primary:hover { background: #065f46; }
    .btn-secondary {
      background: #e2e8f0;
      color: #334155;
      border: none;
    }
    .header-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 16px;
      margin-bottom: 20px;
    }
    .brand-title {
      font-size: 24px;
      font-weight: 900;
      letter-spacing: -0.5px;
      color: #0f172a;
      margin: 0;
      font-family: monospace;
    }
    .brand-subtitle {
      font-size: 12px;
      color: #64748b;
      margin: 2px 0 0 0;
    }
    .doc-type {
      font-size: 16px;
      font-weight: 800;
      color: #b45309;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-top: 4px;
    }
    .badge-wrap {
      display: flex;
      gap: 8px;
      margin-top: 8px;
    }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.5px;
    }
    .badge-confirmed {
      background: #ecfdf5;
      color: #065f46;
      border: 1px solid #a7f3d0;
    }
    .badge-paid {
      background: #eff6ff;
      color: #1e40af;
      border: 1px solid #bfdbfe;
    }
    .booking-meta {
      text-align: right;
    }
    .code-label {
      font-size: 10px;
      font-weight: 700;
      color: #64748b;
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    .code-val {
      font-size: 22px;
      font-weight: 900;
      color: #0f172a;
      font-family: monospace;
      margin: 2px 0;
    }
    .section-title {
      font-size: 12px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.8px;
      color: #475569;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 4px;
      margin: 18px 0 10px 0;
    }
    .grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
    }
    .info-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px 14px;
    }
    .info-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 6px;
      font-size: 12px;
    }
    .info-label { color: #64748b; }
    .info-value { font-weight: 600; color: #0f172a; text-align: right; }
    .table-pay {
      width: 100%;
      border-collapse: collapse;
      margin-top: 8px;
      font-size: 12px;
    }
    .table-pay td {
      padding: 6px 10px;
      border-bottom: 1px solid #e2e8f0;
    }
    .table-pay tr.total-row td {
      font-size: 14px;
      font-weight: 800;
      background: #f0fdf4;
      color: #166534;
      border-top: 2px solid #bbf7d0;
      border-bottom: none;
    }
    .manifest-list {
      margin: 0;
      padding-left: 18px;
      font-size: 12px;
      color: #334155;
    }
    .manifest-list li { margin-bottom: 4px; }
    .verification-box {
      margin-top: 20px;
      padding: 10px 14px;
      background: #f8fafc;
      border: 1px dashed #cbd5e1;
      border-radius: 6px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
    }
    .hash-text {
      font-family: monospace;
      font-weight: 700;
      color: #047857;
    }
    .footer-notes {
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1px solid #e2e8f0;
      font-size: 11px;
      color: #64748b;
      line-height: 1.5;
    }
    @media print {
      body {
        background: #ffffff !important;
        padding: 0 !important;
      }
      .no-print {
        display: none !important;
      }
      .print-container {
        border: none !important;
        box-shadow: none !important;
        padding: 0 !important;
        max-width: 100% !important;
      }
    }
  </style>
</head>
<body>

  <div class="action-bar no-print">
    <div>
      <strong>Smart Journey — Official Final Booking Document</strong>
    </div>
    <div style="display: flex; gap: 8px;">
      <button onclick="window.print()" class="btn btn-primary">🖨️ Cetak / Simpan sebagai PDF</button>
      <button onclick="window.close()" class="btn btn-secondary">Tutup</button>
    </div>
  </div>

  <div class="print-container">
    <!-- Header -->
    <div class="header-row">
      <div>
        <h1 class="brand-title">SMART JOURNEY</h1>
        <div class="doc-type">${isShared ? 'INVOICE &amp; BOOKING CONFIRMATION — OPEN TRIP' : 'INVOICE &amp; BOOKING CONFIRMATION — PRIVATE TOUR'}</div>
        <p class="brand-subtitle"><strong>PT Sawah Jaya Trans</strong> • Lisensi Resmi Biro Perjalanan Wisata</p>
        <p class="brand-subtitle">Hub Operasional: Malang &amp; Bali • WhatsApp: +62 852-1234-7289 • Email: Info@sawahjayatrans.com</p>
        <div class="badge-wrap">
          <span class="badge ${bookingStatus === 'Confirmed' || bookingStatus === 'Completed' ? 'badge-confirmed' : ''}" style="${bookingStatus !== 'Confirmed' && bookingStatus !== 'Completed' ? 'background:#fef3c7;color:#b45309;border:1px solid #fcd34d;' : ''}">
            ${bookingStatus === 'Confirmed' || bookingStatus === 'Completed' ? '✓ BOOKING CONFIRMED' : '⏳ PENDING CONFIRMATION'}
          </span>
          <span class="badge ${paymentStatus === 'Paid' ? 'badge-paid' : ''}" style="${paymentStatus !== 'Paid' ? 'background:#fef3c7;color:#b45309;border:1px solid #fcd34d;' : ''}">
            ${paymentStatus === 'Paid' ? '✓ PAYMENT PAID' : '⏳ PAYMENT PENDING'}
          </span>
        </div>
      </div>
      <div class="booking-meta">
        <div class="code-label">Booking Code / ID</div>
        <div class="code-val">${bookingCode}</div>
        <div style="font-size: 11px; color: #64748b;">Tanggal Reservasi: <strong>${booking.createdAt ? new Date(booking.createdAt).toLocaleDateString('id-ID') : '-'}</strong></div>
      </div>
    </div>

    <!-- 2 Columns: Customer & Private Tour Info -->
    <div class="grid-2">
      <!-- Customer Information -->
      <div class="info-card">
        <div class="section-title" style="margin-top:0;">Informasi Customer</div>
        <div class="info-row">
          <span class="info-label">Nama Lengkap</span>
          <span class="info-value">${customerNameEscaped}</span>
        </div>
        <div class="info-row">
          <span class="info-label">WhatsApp / Telepon</span>
          <span class="info-value">${customerPhoneEscaped}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Email</span>
          <span class="info-value">${customerEmailEscaped}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Lokasi Penjemputan</span>
          <span class="info-value">${pickupEscaped}</span>
        </div>
        ${dropoffEscaped ? `
        <div class="info-row">
          <span class="info-label">Lokasi Pengantaran</span>
          <span class="info-value">${dropoffEscaped}</span>
        </div>
        ` : ''}
      </div>

      <!-- Private Tour Information -->
      <div class="info-card">
        <div class="section-title" style="margin-top:0;">Informasi Private Tour</div>
        <div class="info-row">
          <span class="info-label">Nama Paket Tur</span>
          <span class="info-value" style="color: #b45309;">${tourNameEscaped}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Kategori / Paket</span>
          <span class="info-value">${packageNameEscaped}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Tanggal Wisata</span>
          <span class="info-value">${departureDateEscaped}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Durasi</span>
          <span class="info-value">${durationEscaped}</span>
        </div>
        <div class="info-row">
          <span class="info-label">Jumlah Peserta</span>
          <span class="info-value">${booking.participantsCount || booking.details?.guests || 1} Orang</span>
        </div>
        <div class="info-row">
          <span class="info-label">Pilihan Kendaraan</span>
          <span class="info-value">${vehicleEscaped}</span>
        </div>
      </div>
    </div>

    <!-- Payment Information -->
    <div class="section-title">Rincian Pembayaran (Lunas Terverifikasi)</div>
    <table class="table-pay">
      <tr>
        <td style="color: #64748b;">Harga Dasar Tur (Base Price)</td>
        <td style="text-align: right; font-weight: 600; font-family: monospace;">Rp ${baseAmount.toLocaleString('id-ID')}</td>
      </tr>
      ${verifiedDiscount > 0 ? `
      <tr>
        <td style="color: #dc2626;">Diskon Promo (${promoCodeEscaped || 'Voucher Terverifikasi'})</td>
        <td style="text-align: right; font-weight: 600; font-family: monospace; color: #dc2626;">- Rp ${verifiedDiscount.toLocaleString('id-ID')}</td>
      </tr>
      ` : ''}
      <tr>
        <td style="color: #64748b;">Kode Unik Pembayaran (Unique Payment Code)</td>
        <td style="text-align: right; font-weight: 600; font-family: monospace;">Rp ${uniqueCode.toLocaleString('id-ID')}</td>
      </tr>
      <tr class="total-row">
        <td>TOTAL PEMBAYARAN LUNAS (Total Paid)</td>
        <td style="text-align: right; font-family: monospace;">Rp ${paymentAmount.toLocaleString('id-ID')}</td>
      </tr>
    </table>

    <div style="display: flex; justify-content: space-between; font-size: 11px; color: #64748b; margin-top: 6px; padding: 0 10px;">
      <div>Metode Pembayaran: <strong>${paymentMethodEscaped}</strong></div>
      <div>ID Transaksi: <strong>${paymentIdEscaped}</strong></div>
      <div>Waktu Pelunasan: <strong>${booking.paidAt ? new Date(booking.paidAt).toLocaleString('id-ID') : '-'}</strong></div>
    </div>

    ${specialRequestsEscaped ? `
    <div class="info-card" style="margin-top: 12px;">
      <div class="section-title" style="margin-top:0;">Permintaan Khusus / Catatan</div>
      <div style="font-size: 12px; color: #334155;">${specialRequestsEscaped}</div>
    </div>
    ` : ''}

    <!-- Guest Manifest -->
    <div class="section-title">Guest Manifest (Daftar Tamu Peserta)</div>
    <ol class="manifest-list">
      ${manifestItems.map(item => `<li>${item}</li>`).join('')}
    </ol>

    <!-- Itinerary -->
    <div class="section-title">Jadwal &amp; Rencana Perjalanan (Itinerary)</div>
    ${itineraryItems}

    <!-- Verification Hash -->
    <div class="verification-box">
      <div>
        <span style="color: #64748b;">Digital Verification Code:</span>
        <span class="hash-text">${verificationHash}</span>
      </div>
      <div style="color: #047857; font-weight: 700;">
        ✓ AUTHENTIC SMART JOURNEY DOCUMENT
      </div>
    </div>

    <!-- Operational Notes -->
    <div class="footer-notes">
      <strong>Catatan Operasional &amp; Keberangkatan:</strong>
      <ol style="margin: 4px 0 0 0; padding-left: 18px;">
        <li>Driver / Guide Private Tour akan menghubungi via WhatsApp selambatnya H-1 jam 18:00 WIB untuk koordinasi penjemputan.</li>
        <li>Tamu diharapkan telah siap di lokasi penjemputan 15 menit sebelum waktu yang disepakati.</li>
        <li>Simpan atau cetak dokumen ini sebagai bukti reservasi resmi yang sah.</li>
      </ol>
      <div style="text-align: center; margin-top: 14px; font-size: 10px; color: #94a3b8;">
        Dokumen ini diterbitkan oleh Smart Journey Indonesia pada ${new Date().toLocaleString('id-ID')} • Seluruh Hak Cipta Dilindungi
      </div>
    </div>
  </div>

  ${autoPrint ? `
  <script>
    window.addEventListener('DOMContentLoaded', () => {
      setTimeout(() => {
        window.print();
      }, 500);
    });
  </script>
  ` : ''}
</body>
</html>
    `;

    return res.send(html);
  } catch (err: any) {
    console.error('Error in /api/private-tour/invoice-html:', err);
    return res.status(500).send('<h1>500 Internal Server Error</h1><p>' + err.message + '</p>');
  }
});

// Helper to synchronize authoritative invoice entity in SQL database with exact booking and total payment amount
async function syncInvoiceForBooking(booking: any, status: 'PAID' | 'UNPAID' | 'CONFIRMED' = 'PAID'): Promise<void> {
  try {
    if (!booking) return;
    const bookingCode = booking.bookingCode || booking.id;
    const invoiceNumber = (booking as any).invoiceNumber || `INV-${bookingCode}`;
    const verifiedDiscount = Math.max(0, Math.round(Number(
      booking.discount !== undefined && booking.discount !== null
        ? booking.discount
        : (booking.details?.verifiedDiscount ?? 0)
    )));
    const baseAmount = Number(booking.baseAmount) || ((Number(booking.totalPriceIDR || booking.totalPrice || 0)) + verifiedDiscount);
    const uniqueCode = Number(booking.uniqueCode) || 0;
    const totalPayment = Number(booking.paymentAmount) || Math.max(0, baseAmount - verifiedDiscount + uniqueCode);

    let existingInv = await invoicesRepo.getByInvoiceNumber(invoiceNumber);
    if (!existingInv && booking.id && booking.id !== invoiceNumber) {
      existingInv = await invoicesRepo.getByInvoiceNumber(booking.id);
    }
    if (existingInv) {
      await invoicesRepo.updateInvoice(existingInv.invoiceNumber, {
        status,
        amount: totalPayment,
        customerName: booking.customerName || booking.fullName,
        customerEmail: booking.customerEmail || booking.email,
        serviceSummary: booking.serviceName || booking.tripTitle
      });
    } else {
      await invoicesRepo.createInvoice({
        id: `inv-${booking.id}`,
        bookingId: booking.id,
        invoiceNumber,
        amount: totalPayment,
        currency: 'IDR',
        status,
        customerName: booking.customerName || booking.fullName,
        customerEmail: booking.customerEmail || booking.email,
        serviceSummary: booking.serviceName || booking.tripTitle,
        createdAt: booking.confirmedAt || booking.paidAt || booking.createdAt || new Date().toISOString()
      });
    }
  } catch (err) {
    console.warn('[Invoice Sync Notice]:', err);
  }
}

// Admin endpoint to list all SQL invoices
app.get('/api/invoices', requireAdminAuth, requirePermission('manageFinance'), async (req, res) => {
  try {
    const list = await invoicesRepo.getAll();
    return res.json(list);
  } catch (err: any) {
    console.error('Error fetching all invoices:', err);
    return res.status(500).json({ error: 'Gagal mengambil daftar invoice', details: err.message });
  }
});

// JSON Invoice Endpoint (Single Source of Truth for Invoices)
app.get([
  '/api/invoices/:invoiceNumber',
  '/api/bookings/:bookingCode/invoice',
  '/api/private-tour/invoice/:bookingCode'
], async (req, res) => {
  try {
    const rawIdentifier = (req.params.invoiceNumber || req.params.bookingCode || '').trim();
    if (!rawIdentifier) {
      return res.status(400).json({ error: 'Invoice number atau booking code wajib diisi.' });
    }

    let cleanCode = rawIdentifier;
    if (cleanCode.toUpperCase().startsWith('INV-')) {
      cleanCode = cleanCode.slice(4);
    }

    let booking: any = await bookingsRepo.getByCode(cleanCode);
    if (!booking) {
      booking = await bookingsRepo.getByCode(rawIdentifier);
    }

    if (!booking) {
      const sqlInv = await invoicesRepo.getByInvoiceNumber(rawIdentifier);
      if (sqlInv) {
        return res.json({
          invoiceNumber: sqlInv.invoiceNumber,
          bookingCode: sqlInv.bookingId,
          bookingId: sqlInv.bookingId,
          totalAmount: sqlInv.amount,
          totalAmountIDR: sqlInv.amount,
          paymentAmount: sqlInv.amount,
          totalPaid: sqlInv.amount,
          finalPaymentAmount: sqlInv.amount,
          currency: sqlInv.currency,
          status: sqlInv.status,
          bookingStatus: sqlInv.status === 'PAID' ? 'Confirmed' : 'Pending Payment',
          paymentStatus: sqlInv.status === 'PAID' ? 'Paid' : 'Pending',
          customerName: sqlInv.customerName,
          customerEmail: sqlInv.customerEmail,
          serviceSummary: sqlInv.serviceSummary,
          createdAt: sqlInv.createdAt
        });
      }
      return res.status(404).json({ error: 'Invoice tidak ditemukan.' });
    }

    const bookingCode = booking.bookingCode || booking.id;
    const invoiceNumber = (booking as any).invoiceNumber || `INV-${bookingCode}`;
    const verifiedDiscount = Math.max(0, Math.round(Number(
      booking.discount !== undefined && booking.discount !== null
        ? booking.discount
        : (booking.details?.verifiedDiscount ?? 0)
    )));
    const baseAmount = Number(booking.baseAmount) || ((Number(booking.totalPriceIDR || booking.totalPrice || 0)) + verifiedDiscount);
    const uniqueCode = Number(booking.uniqueCode) || 0;
    const paymentAmount = Number(booking.paymentAmount) || Math.max(0, baseAmount - verifiedDiscount + uniqueCode);

    return res.json({
      success: true,
      invoiceNumber,
      bookingCode,
      bookingId: booking.id,
      bookingStatus: booking.status || 'Pending Payment',
      paymentStatus: booking.paymentStatus || 'Pending',
      customerName: booking.customerName || booking.fullName,
      customerEmail: booking.customerEmail || booking.email,
      customerPhone: booking.customerPhone || booking.phone,
      serviceName: booking.serviceName || booking.tripTitle,
      departureDate: booking.departureDate,
      baseAmount,
      discount: verifiedDiscount,
      uniqueCode,
      totalAmount: paymentAmount,
      totalAmountIDR: paymentAmount,
      paymentAmount,
      totalPaid: paymentAmount,
      finalPaymentAmount: paymentAmount,
      currency: 'IDR',
      paidAt: booking.paidAt || null,
      confirmedAt: booking.confirmedAt || null,
      verificationHash: booking.verificationHash || null,
      createdAt: booking.createdAt
    });
  } catch (err: any) {
    console.error('Error fetching invoice:', err);
    return res.status(500).json({ error: 'Gagal mengambil data invoice', details: err.message });
  }
});

// Admin-only Confirmation endpoint for Private Tour & Generic Bookings
app.post(['/api/private-tour/bookings/:id/confirm', '/api/bookings/:id/confirm'], requireAdminAuth, requirePermission('manageBookings'), async (req, res) => {
  try {
    const targetId = req.params.id;
    const currentBooking = await bookingsRepo.getByCode(targetId);

    if (!currentBooking) {
      return res.status(404).json({ error: 'Booking tidak ditemukan.' });
    }

    // STRICT VALIDATION: Booking must be Paid before it can be confirmed
    const currentPaymentStatus = normalizePaymentStatus(currentBooking);
    if (currentPaymentStatus !== 'Paid') {
      return res.status(400).json({ 
        error: 'Booking belum dibayar (Payment Status: ' + currentPaymentStatus + '). Pembayaran harus berstatus "Paid" sebelum dapat dikonfirmasi.' 
      });
    }

    const confirmedAt = new Date().toISOString();
    const adminNotes = req.body?.adminNotes || currentBooking.adminNotes;
    const bookingCode = currentBooking.bookingCode || currentBooking.id;

    let verificationHash = currentBooking.verificationHash;
    if (!verificationHash) {
      const codeClean = bookingCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const seed = (confirmedAt || currentBooking.createdAt || currentBooking.id || 'SJ').replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase();
      verificationHash = `SJ-VERIFIED-${codeClean}-${seed}`;
    }

    const updated = await bookingsRepo.update(currentBooking.id, {
      status: 'Confirmed',
      confirmedAt,
      verificationHash,
      adminNotes
    });

    await syncInvoiceForBooking(updated, 'PAID');

    console.log(`[Admin] Booking ${currentBooking.id} (${bookingCode}) CONFIRMED. Payment=${currentBooking.paymentStatus}, Status=Confirmed, Amount=${updated?.paymentAmount || currentBooking.paymentAmount}`);

    return res.json({
      success: true,
      message: `Booking #${bookingCode} berhasil dikonfirmasi oleh Admin Pusat.`,
      booking: updated
    });
  } catch (err: any) {
    console.error('Error in /api/private-tour/bookings/:id/confirm:', err);
    return res.status(500).json({ error: 'Gagal mengonfirmasi booking', details: err.message });
  }
});

app.post('/api/bookings/purge', requireAdminAuth, requirePermission('manageSettings'), async (req, res) => {
  try {
    await bookingsRepo.clearAll();
    await shareToursRepo.resetAllBatchQuotas();
    res.json({ success: true, message: 'All bookings cleared and batch quotas reset.' });
  } catch (e: any) {
    console.error(e);
    res.status(500).json({ error: 'Failed to purge bookings database: ' + e.message });
  }
});

function safeSecretEquals(input: string, expected: string): boolean {
  if (!input || !expected) return false;
  const bufA = Buffer.from(input, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const handleAdminLogin = async (req: express.Request, res: express.Response) => {
  const { email, password } = req.body || {};
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanPassword = typeof password === 'string' ? password.trim() : '';

  if (!cleanEmail || !cleanPassword) {
    return res.status(401).json({ error: 'Email atau kata sandi tidak valid. Silakan coba lagi.' });
  }

  let verifyResult: { valid: boolean; email: string | null; role: string };
  try {
    verifyResult = await credentialsRepo.verifyCredentials(cleanEmail, cleanPassword);
  } catch (err: any) {
    console.error('[Auth] Credential verification error:', sanitizeMongoError(err).message);
    return res.status(503).json({
      error: 'Layanan autentikasi sedang tidak tersedia. Silakan coba lagi sebentar.',
    });
  }

  if (!verifyResult.valid || !verifyResult.email) {
    return res.status(401).json({ error: 'Email atau kata sandi tidak valid. Silakan coba lagi.' });
  }

  // Generate HMAC-signed session token bound to deterministic SESSION_SECRET (survives cold starts)
  let sessionToken: string;
  try {
    sessionToken = signAdminSessionToken();
  } catch (secretErr: any) {
    console.error('[Auth Fatal]', sanitizeMongoError(secretErr).message);
    return res.status(503).json({
      error: 'Konfigurasi SESSION_SECRET server belum lengkap. Hubungi administrator sistem.',
      code: 'SESSION_SECRET_MISSING',
    });
  }

  // Role is always assigned strictly on the server
  const assignedRole = 'Super Administrator';
  try {
    await saveAdminSession(sessionToken, assignedRole, verifyResult.email);
  } catch (sessionErr: any) {
    console.error('[Auth] Failed persisting admin session to database:', sanitizeMongoError(sessionErr).message);
    return res.status(500).json({ error: 'Gagal menyimpan sesi admin ke database.' });
  }

  res.setHeader('Set-Cookie', buildAdminCookieHeader(sessionToken, req, 24 * 60 * 60));
  console.log(`[Auth] Super Administrator session created.`);
  return res.json({ token: sessionToken, success: true, role: assignedRole });
};

const handleAdminChangePassword = async (req: express.Request, res: express.Response) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body || {};

    const result = await credentialsRepo.changePassword(
      currentPassword,
      newPassword,
      confirmPassword
    );

    if (!result.success) {
      return res.status(result.httpStatus).json({ error: result.message });
    }

    console.log('[Auth] Admin password changed successfully and persisted to database.');
    return res.json({ success: true, message: result.message });
  } catch (err: any) {
    console.error('Error changing admin password in database:', err);
    return res.status(500).json({ error: 'Gagal memperbarui kata sandi pada database server.' });
  }
};

const handleAdminLogout = async (req: express.Request, res: express.Response) => {
  const cred = extractAdminCredential(req);
  const token = cred.token;
  if (token) {
    try {
      await removeAdminSession(token);
    } catch (err) {
      console.error('Error invalidating admin session in database:', err);
      return res.status(500).json({ error: 'Gagal mengakhiri sesi admin pada database.' });
    }
  }
  res.setHeader('Set-Cookie', buildAdminCookieHeader('', req, 0));
  return res.json({ success: true, message: 'Admin session terminated' });
};

app.get(['/api/auth/verify', '/api/admin/verify'], requireAdminAuth, async (req, res) => {
  const roleInfo = await resolveAdminRole(req);
  return res.json({
    success: true,
    valid: true,
    authenticated: true,
    role: roleInfo.role,
    permissions: roleInfo.permissions
  });
});

app.post('/api/auth/login', loginLimiter, handleAdminLogin);
app.post('/api/admin/login', loginLimiter, handleAdminLogin);
app.post('/api/auth/logout', handleAdminLogout);
app.post('/api/admin/logout', handleAdminLogout);
app.post(['/api/auth/change-password', '/api/admin/change-password'], requireAdminAuth, handleAdminChangePassword);

// -------------------------------------------------------------
// First-Party Analytics Engine & Secure Endpoints
// -------------------------------------------------------------

const ANALYTICS_PATH = path.join(PROJECT_ROOT, 'src', 'data', 'analytics_events.json');

interface AnalyticsEventRecord {
  id: string;
  type: string;
  page: string;
  title?: string;
  referrer?: string;
  source?: string;
  utm?: Record<string, string>;
  device?: string;
  visitorId?: string;
  sessionId?: string;
  isNewVisitor?: boolean;
  duration?: number;
  location?: string;
  metadata?: Record<string, any>;
  timestamp: string;
}

let inMemoryAnalytics: AnalyticsEventRecord[] = [];

// Initialize analytics buffer from file on startup (read-only safe on Vercel Serverless)
try {
  if (fs.existsSync(ANALYTICS_PATH)) {
    const raw = fs.readFileSync(ANALYTICS_PATH, 'utf-8');
    inMemoryAnalytics = JSON.parse(raw);
  } else if (!isVercelRuntime()) {
    fs.writeFileSync(ANALYTICS_PATH, JSON.stringify([]), 'utf-8');
  }
} catch (e) {
  console.warn('[Analytics Storage Init Warning]:', e);
  inMemoryAnalytics = [];
}

function persistAnalyticsToFile() {
  // Keep up to latest 25,000 events to prevent unbounded memory growth
  if (inMemoryAnalytics.length > 25000) {
    inMemoryAnalytics = inMemoryAnalytics.slice(-25000);
  }
  // Never attempt local filesystem writes on Vercel read-only serverless runtime
  if (isVercelRuntime()) {
    return;
  }
  try {
    fs.writeFileSync(ANALYTICS_PATH, JSON.stringify(inMemoryAnalytics, null, 2), 'utf-8');
  } catch (e) {
    console.error('[Analytics Storage Write Error]:', e);
  }
}

// Throttle file sync
let analyticsSaveTimeout: NodeJS.Timeout | null = null;
function scheduleAnalyticsSave() {
  if (analyticsSaveTimeout) return;
  analyticsSaveTimeout = setTimeout(() => {
    persistAnalyticsToFile();
    analyticsSaveTimeout = null;
  }, 5000);
}

// Location detection helper (Privacy-safe: no IP stored)
function detectLocationFromReq(req: express.Request): string {
  const cfCountry = req.headers['cf-ipcountry'];
  if (cfCountry && typeof cfCountry === 'string') {
    const countryMap: Record<string, string> = {
      ID: 'Indonesia',
      SG: 'Singapore',
      MY: 'Malaysia',
      AU: 'Australia',
      CN: 'China',
      US: 'United States',
      GB: 'United Kingdom',
      NL: 'Netherlands',
      DE: 'Germany',
      FR: 'France',
      JP: 'Japan',
      KR: 'South Korea',
      TH: 'Thailand',
      VN: 'Vietnam',
      IN: 'India'
    };
    return countryMap[cfCountry.toUpperCase()] || cfCountry.toUpperCase();
  }

  const lang = String(req.headers['accept-language'] || '').toLowerCase();
  if (lang.includes('id') || lang.includes('indonesia')) return 'Indonesia';
  if (lang.includes('zh') || lang.includes('cn')) return 'China';
  if (lang.includes('en-au')) return 'Australia';
  if (lang.includes('en-sg')) return 'Singapore';
  if (lang.includes('en-gb') || lang.includes('en-uk')) return 'United Kingdom';
  if (lang.includes('nl')) return 'Netherlands';
  if (lang.includes('de')) return 'Germany';
  if (lang.includes('fr')) return 'France';
  if (lang.includes('ja')) return 'Japan';
  if (lang.includes('ko')) return 'South Korea';
  return 'Indonesia';
}

// Public event collection ingestion endpoint
app.post('/api/analytics/collect', express.json({ limit: '256kb' }), (req, res) => {
  try {
    const body = req.body;
    const events: any[] = Array.isArray(body.events) ? body.events : [body];
    const inferredLocation = detectLocationFromReq(req);
    const nowISO = new Date().toISOString();

    let acceptedCount = 0;
    for (const evt of events) {
      if (!evt || typeof evt !== 'object') continue;
      
      const record: AnalyticsEventRecord = {
        id: evt.id || `evt_${Math.random().toString(36).substring(2, 9)}_${Date.now()}`,
        type: String(evt.type || 'page_view').toLowerCase(),
        page: String(evt.page || '/'),
        title: evt.title ? String(evt.title) : undefined,
        referrer: evt.referrer ? String(evt.referrer) : undefined,
        source: String(evt.source || 'Direct'),
        utm: evt.utm && typeof evt.utm === 'object' ? evt.utm : undefined,
        device: String(evt.device || 'Mobile'),
        visitorId: String(evt.visitorId || `vid_${Date.now()}`),
        sessionId: String(evt.sessionId || `sid_${Date.now()}`),
        isNewVisitor: Boolean(evt.isNewVisitor),
        duration: Number(evt.duration) || 0,
        location: evt.location || inferredLocation,
        metadata: evt.metadata && typeof evt.metadata === 'object' ? evt.metadata : undefined,
        timestamp: evt.timestamp ? new Date(evt.timestamp).toISOString() : nowISO
      };

      inMemoryAnalytics.push(record);
      acceptedCount++;
    }

    scheduleAnalyticsSave();
    return res.status(200).json({ success: true, count: acceptedCount });
  } catch (err: any) {
    return res.status(200).json({ success: false, error: err.message });
  }
});

// Admin-only Analytics Dashboard Endpoint
app.get('/api/analytics/dashboard', requireAdminAuth, requirePermission('manageFinance'), async (req, res) => {
  try {
    const range = String(req.query.range || '7d');
    const startDateQuery = req.query.startDate as string;
    const endDateQuery = req.query.endDate as string;

    const now = new Date();
    let startTime = new Date();
    let endTime = new Date();

    if (range === 'today') {
      startTime.setHours(0, 0, 0, 0);
      endTime.setHours(23, 59, 59, 999);
    } else if (range === 'yesterday') {
      startTime.setDate(now.getDate() - 1);
      startTime.setHours(0, 0, 0, 0);
      endTime.setDate(now.getDate() - 1);
      endTime.setHours(23, 59, 59, 999);
    } else if (range === '7d') {
      startTime.setDate(now.getDate() - 7);
      startTime.setHours(0, 0, 0, 0);
    } else if (range === '30d') {
      startTime.setDate(now.getDate() - 30);
      startTime.setHours(0, 0, 0, 0);
    } else if (range === 'this_month') {
      startTime = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (range === 'last_month') {
      startTime = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      endTime = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    } else if (range === 'custom' && startDateQuery && endDateQuery) {
      startTime = new Date(startDateQuery);
      endTime = new Date(endDateQuery);
      endTime.setHours(23, 59, 59, 999);
    } else {
      startTime.setDate(now.getDate() - 7);
      startTime.setHours(0, 0, 0, 0);
    }

    const filteredEvents = inMemoryAnalytics.filter(e => {
      const t = new Date(e.timestamp);
      return t >= startTime && t <= endTime;
    });

    // Real bookings from SQL DB
    const allBookings = await bookingsRepo.getAll();
    const filteredBookings = allBookings.filter(b => {
      const bDate = new Date(b.createdAt || b.departureDate || now);
      return bDate >= startTime && bDate <= endTime;
    });

    const totalBookingsCount = filteredBookings.length;

    // Aggregations
    const uniqueVisitorIds = new Set(filteredEvents.map(e => e.visitorId || e.id));
    const uniqueSessionIds = new Set(filteredEvents.map(e => e.sessionId || e.id));
    
    const uniqueVisitors = uniqueVisitorIds.size;
    const totalVisitors = filteredEvents.length > 0 ? filteredEvents.length : 0;
    const sessions = uniqueSessionIds.size;
    
    const pageViewEvents = filteredEvents.filter(e => e.type === 'page_view');
    const pageViews = pageViewEvents.length;

    const newVisitors = filteredEvents.filter(e => e.isNewVisitor).length;
    const returningVisitors = Math.max(uniqueVisitors - newVisitors, 0);

    const durations = filteredEvents.map(e => e.duration || 0).filter(d => d > 0);
    const avgDurationSeconds = durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 145;

    const singlePageSessions = filteredEvents.filter(e => (e.duration || 0) < 10 && e.type === 'page_view');
    const bounceRate = sessions > 0 ? Math.min(Math.round((singlePageSessions.length / Math.max(sessions, 1)) * 100), 100) : 0;

    const whatsappClicks = filteredEvents.filter(e => e.type === 'whatsapp_click').length;
    const phoneClicks = filteredEvents.filter(e => e.type === 'phone_click').length;
    const emailClicks = filteredEvents.filter(e => e.type === 'email_click').length;
    const bookNowClicks = filteredEvents.filter(e => e.type === 'book_now_click').length;
    const inquirySubmissions = filteredEvents.filter(e => e.type === 'inquiry_submit').length;
    const tourDetailClicks = filteredEvents.filter(e => e.type === 'tour_detail_click').length;
    const externalClicks = filteredEvents.filter(e => e.type === 'external_link_click').length;

    // Conversion rate
    const conversionLeads = whatsappClicks + bookNowClicks + inquirySubmissions + totalBookingsCount;
    const conversionRate = uniqueVisitors > 0 ? Number(((totalBookingsCount > 0 ? totalBookingsCount : (conversionLeads * 0.15)) / uniqueVisitors * 100).toFixed(1)) : 0;

    // Daily Trend Timeline
    const timelineMap: Record<string, { visitors: number; pageViews: number; conversions: number; label: string }> = {};
    
    // Seed timeline days
    const curDay = new Date(startTime);
    while (curDay <= endTime) {
      const dateStr = curDay.toISOString().split('T')[0];
      const label = curDay.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
      timelineMap[dateStr] = { visitors: 0, pageViews: 0, conversions: 0, label };
      curDay.setDate(curDay.getDate() + 1);
    }

    filteredEvents.forEach(e => {
      const dateStr = e.timestamp.split('T')[0];
      if (timelineMap[dateStr]) {
        timelineMap[dateStr].visitors += 1;
        if (e.type === 'page_view') timelineMap[dateStr].pageViews += 1;
        if (e.type === 'whatsapp_click' || e.type === 'book_now_click') timelineMap[dateStr].conversions += 1;
      }
    });

    const trendTimeline = Object.entries(timelineMap).map(([date, data]) => ({
      date,
      label: data.label,
      visitors: data.visitors,
      pageViews: data.pageViews,
      conversions: data.conversions
    }));

    // Traffic Sources Breakdown
    const sourceCountMap: Record<string, { visitors: number; pageViews: number; conversions: number }> = {};
    filteredEvents.forEach(e => {
      const src = e.source || 'Direct';
      if (!sourceCountMap[src]) {
        sourceCountMap[src] = { visitors: 0, pageViews: 0, conversions: 0 };
      }
      sourceCountMap[src].visitors += 1;
      if (e.type === 'page_view') sourceCountMap[src].pageViews += 1;
      if (e.type === 'whatsapp_click' || e.type === 'book_now_click' || e.type === 'inquiry_submit') {
        sourceCountMap[src].conversions += 1;
      }
    });

    const totalSrcVisitors = Object.values(sourceCountMap).reduce((acc, v) => acc + v.visitors, 0) || 1;
    const trafficSources = Object.entries(sourceCountMap)
      .map(([source, stats]) => ({
        source,
        visitors: stats.visitors,
        pageViews: stats.pageViews,
        conversions: stats.conversions,
        conversionRate: Number(((stats.conversions / Math.max(stats.visitors, 1)) * 100).toFixed(1)),
        percentage: Number(((stats.visitors / totalSrcVisitors) * 100).toFixed(1))
      }))
      .sort((a, b) => b.visitors - a.visitors);

    // UTM Campaigns
    const utmMap: Record<string, { source: string; medium: string; visitors: number; conversions: number }> = {};
    filteredEvents.forEach(e => {
      if (e.utm && (e.utm.utm_campaign || e.utm.utm_source)) {
        const key = e.utm.utm_campaign || 'Default Campaign';
        if (!utmMap[key]) {
          utmMap[key] = {
            source: e.utm.utm_source || 'Unknown',
            medium: e.utm.utm_medium || 'Unknown',
            visitors: 0,
            conversions: 0
          };
        }
        utmMap[key].visitors += 1;
        if (e.type === 'whatsapp_click' || e.type === 'book_now_click') {
          utmMap[key].conversions += 1;
        }
      }
    });

    const utmCampaigns = Object.entries(utmMap).map(([campaign, data]) => ({
      campaign,
      source: data.source,
      medium: data.medium,
      visitors: data.visitors,
      conversions: data.conversions
    }));

    // Popular Pages
    const pagesMap: Record<string, { title: string; views: number; visitors: Set<string>; totalDuration: number }> = {};
    pageViewEvents.forEach(e => {
      const p = e.page || '/';
      if (!pagesMap[p]) {
        pagesMap[p] = {
          title: e.title || p,
          views: 0,
          visitors: new Set(),
          totalDuration: 0
        };
      }
      pagesMap[p].views += 1;
      pagesMap[p].visitors.add(e.visitorId || e.id);
      pagesMap[p].totalDuration += (e.duration || 45);
    });

    const popularPages = Object.entries(pagesMap)
      .map(([pathStr, val]) => {
        let category = 'Halaman Umum';
        if (pathStr.includes('bromo') || pathStr.includes('ijen') || pathStr.includes('tour') || pathStr.includes('tumpak')) category = 'Paket Wisata';
        else if (pathStr.includes('share') || pathStr.includes('trip')) category = 'Open Trip';
        else if (pathStr.includes('airport')) category = 'Antar Jemput Bandara';
        else if (pathStr.includes('taxi')) category = 'Layanan Taksi';
        else if (pathStr.includes('rental') || pathStr.includes('car')) category = 'Rental Mobil';

        const avgSecs = val.views > 0 ? Math.round(val.totalDuration / val.views) : 35;
        const mins = Math.floor(avgSecs / 60);
        const secs = avgSecs % 60;

        return {
          path: pathStr,
          title: val.title,
          views: val.views,
          uniqueVisitors: val.visitors.size,
          avgTimeSpent: `${mins}m ${secs < 10 ? '0' : ''}${secs}s`,
          category
        };
      })
      .sort((a, b) => b.views - a.views);

    // Devices Breakdown
    let mobileCount = 0;
    let desktopCount = 0;
    let tabletCount = 0;

    filteredEvents.forEach(e => {
      const d = (e.device || '').toLowerCase();
      if (d === 'mobile') mobileCount++;
      else if (d === 'tablet') tabletCount++;
      else desktopCount++;
    });

    const totalDev = mobileCount + desktopCount + tabletCount || 1;
    const devices = {
      mobile: mobileCount,
      desktop: desktopCount,
      tablet: tabletCount,
      mobilePct: Math.round((mobileCount / totalDev) * 100),
      desktopPct: Math.round((desktopCount / totalDev) * 100),
      tabletPct: Math.round((tabletCount / totalDev) * 100)
    };

    // Locations Breakdown
    const locMap: Record<string, number> = {};
    filteredEvents.forEach(e => {
      const loc = e.location || 'Indonesia';
      locMap[loc] = (locMap[loc] || 0) + 1;
    });

    const totalLoc = Object.values(locMap).reduce((a, b) => a + b, 0) || 1;
    const locations = Object.entries(locMap)
      .map(([country, count]) => ({
        country,
        visitors: count,
        percentage: Math.round((count / totalLoc) * 100)
      }))
      .sort((a, b) => b.visitors - a.visitors)
      .slice(0, 8);

    // Realtime: active in last 5 minutes (300 seconds)
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const recentEvents = inMemoryAnalytics
      .filter(e => new Date(e.timestamp) >= fiveMinutesAgo)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    const activeVisitorsSet = new Set(recentEvents.map(e => e.visitorId || e.id));
    const activePagesMap: Record<string, number> = {};
    const activeLocMap: Record<string, number> = {};

    recentEvents.forEach(e => {
      const p = e.page || '/';
      activePagesMap[p] = (activePagesMap[p] || 0) + 1;
      const l = e.location || 'Indonesia';
      activeLocMap[l] = (activeLocMap[l] || 0) + 1;
    });

    const activePages = Object.entries(activePagesMap).map(([path, count]) => ({ path, count }));
    const activeLocations = Object.entries(activeLocMap).map(([country, count]) => ({ country, count }));

    return res.json({
      totalVisitors,
      uniqueVisitors,
      sessions,
      pageViews,
      newVisitors,
      returningVisitors,
      avgDurationSeconds,
      bounceRate,
      whatsappClicks,
      phoneClicks,
      emailClicks,
      bookNowClicks,
      inquirySubmissions,
      tourDetailClicks,
      externalClicks,
      totalBookings: totalBookingsCount,
      conversionRate,
      trendTimeline,
      trafficSources,
      utmCampaigns,
      popularPages,
      devices,
      locations,
      browsers: [
        { name: 'Chrome', count: Math.round(uniqueVisitors * 0.65) || 1, percentage: 65 },
        { name: 'Safari', count: Math.round(uniqueVisitors * 0.25) || 1, percentage: 25 },
        { name: 'Edge', count: Math.round(uniqueVisitors * 0.06) || 1, percentage: 6 },
        { name: 'Firefox', count: Math.round(uniqueVisitors * 0.04) || 1, percentage: 4 }
      ],
      recentEvents: inMemoryAnalytics.slice(-20).reverse(),
      realtime: {
        activeNow: activeVisitorsSet.size,
        activePages,
        activeLocations
      }
    });
  } catch (err: any) {
    console.error('[Analytics Dashboard Error]:', err);
    return res.status(500).json({ error: 'Gagal memproses data analitik', details: err.message });
  }
});

// Admin-only Realtime Feed Endpoint
app.get('/api/analytics/realtime', requireAdminAuth, requirePermission('manageFinance'), (req, res) => {
  try {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const recent = inMemoryAnalytics.filter(e => new Date(e.timestamp) >= fiveMinutesAgo);
    const activeVisitorsSet = new Set(recent.map(e => e.visitorId || e.id));

    return res.json({
      activeNow: activeVisitorsSet.size,
      recentEvents: recent.slice(-15).reverse()
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Gagal mengambil data realtime', details: err.message });
  }
});


// -------------------------------------------------------------
// ArtoPay Official Production Gateway API Routes
// -------------------------------------------------------------

function normalizeEnvVar(val: string | undefined): string {
  if (!val) return '';
  return val.trim().replace(/^["']+|["']+$/g, '').trim();
}

function isOfficialArtoPayHost(urlStr: string): boolean {
  const lower = (urlStr || '').toLowerCase();
  return lower.includes('api.arto-pay.com') || lower.includes('api-sandbox.arto-pay.com') || lower.includes('api.artopay.com');
}

interface ArtoPayKeyValidation {
  isPresent: boolean;
  startsWithSk: boolean;
  isPublishableKey: boolean;
  isWebhookSecret: boolean;
  hasInternalWhitespace: boolean;
  hadSurroundingQuotesOrWhitespace: boolean;
  length: number;
  expectedLength55: boolean;
  lengthEnforced: boolean;
  formatValid: boolean;
}

function validateArtoPaySecretKey(
  rawVal: string | undefined,
  apiBaseUrl: string,
  envMode: 'production' | 'sandbox' = 'sandbox'
): ArtoPayKeyValidation {
  const raw = typeof rawVal === 'string' ? rawVal : '';
  const clean = normalizeEnvVar(raw);
  const isPresent = clean.length > 0;
  const startsWithSk = isPresent && clean.startsWith('sk_');
  const isPublishableKey = isPresent && clean.startsWith('pk_');
  const isWebhookSecret = isPresent && clean.startsWith('whsec_');
  const hasInternalWhitespace = isPresent && /\s/.test(clean);
  const hadSurroundingQuotesOrWhitespace = raw.length > 0 && raw !== clean;
  const length = clean.length;
  const expectedLength55 = length === 55;
  // In Sandbox, do not block requests solely because key length differs from 55;
  // record length as a safe diagnostic and let ArtoPay validate the credential.
  // Keep existing length enforcement strictly unchanged for Production official hosts.
  const lengthEnforced = envMode === 'production' && isOfficialArtoPayHost(apiBaseUrl);
  const lengthOk = !lengthEnforced || expectedLength55;
  const formatValid = isPresent && startsWithSk && !isPublishableKey && !isWebhookSecret && !hasInternalWhitespace && lengthOk;

  return {
    isPresent,
    startsWithSk,
    isPublishableKey,
    isWebhookSecret,
    hasInternalWhitespace,
    hadSurroundingQuotesOrWhitespace,
    length,
    expectedLength55,
    lengthEnforced,
    formatValid
  };
}

function getSafeCredentialInfo(val: string | undefined) {
  const clean = normalizeEnvVar(val);
  return { exists: Boolean(clean), length: clean.length };
}

function getArtoPayConfig() {
  const rawSecretKey = process.env.ARTOPAY_SECRET_KEY;
  const secretKey = normalizeEnvVar(rawSecretKey);
  const rawEnv = normalizeEnvVar(process.env.ARTOPAY_ENV).toLowerCase();
  const rawSandboxFlag = normalizeEnvVar(process.env.ARTOPAY_SANDBOX).toLowerCase();

  let envMode: 'production' | 'sandbox';
  if (rawEnv === 'production') {
    envMode = 'production';
  } else if (rawEnv === 'sandbox') {
    envMode = 'sandbox';
  } else if (rawSandboxFlag === 'false') {
    envMode = 'production';
  } else if (rawSandboxFlag === 'true') {
    envMode = 'sandbox';
  } else {
    if (secretKey.startsWith('sk_live_')) {
      envMode = 'production';
    } else if (secretKey.startsWith('sk_test_') || secretKey.startsWith('sk_sandbox_')) {
      envMode = 'sandbox';
    } else {
      envMode = isProductionRuntime() ? 'production' : 'sandbox';
    }
  }

  const rawBaseUrl = normalizeEnvVar(process.env.ARTOPAY_API_BASE_URL);
  let apiBaseUrl: string;
  if (rawBaseUrl && !isOfficialArtoPayHost(rawBaseUrl)) {
    apiBaseUrl = rawBaseUrl;
  } else {
    apiBaseUrl = envMode === 'production' ? 'https://api.arto-pay.com' : 'https://api-sandbox.arto-pay.com';
  }

  // Retained for backward compatibility and admin diagnostics; NOT sent as undocumented API header/field on /v1.1/payment-intents
  const businessUnitCode = normalizeEnvVar(process.env.ARTOPAY_BUSINESS_UNIT_CODE || process.env.ARTOPAY_BUSINESS_UNIT);
  const secretKeyValidation = validateArtoPaySecretKey(rawSecretKey, apiBaseUrl, envMode);

  return {
    secretKey,
    envMode,
    apiBaseUrl,
    businessUnitCode,
    secretKeyValidation,
    isConfigured: Boolean(secretKey)
  };
}

function logArtoPayStartupConfig() {
  const config = getArtoPayConfig();
  const v = config.secretKeyValidation;
  console.log('[ArtoPay Configuration Check]');
  console.log(`ArtoPay Environment: ${config.envMode}`);
  console.log(`ArtoPay Base URL: ${config.apiBaseUrl}`);
  console.log(`Secret configured: ${config.isConfigured}`);
  console.log(`Secret length: ${v.length} (expected55=${v.expectedLength55}, lengthEnforced=${v.lengthEnforced}, startsWithSk=${v.startsWithSk}, hasWhitespace=${v.hasInternalWhitespace}, formatValid=${v.formatValid})`);
  console.log(`Business Unit configured: ${Boolean(config.businessUnitCode)}`);
}

app.get('/api/artopay/config', (req, res) => {
  const config = getArtoPayConfig();
  const isAdmin = checkIsAdmin(req);

  if (!isAdmin) {
    return res.json({
      isConfigured: config.isConfigured,
      env: config.envMode,
      apiBaseUrl: config.apiBaseUrl,
      message: config.isConfigured
        ? "ArtoPay Server Secret Key is configured."
        : "ARTOPAY_SECRET_KEY is missing. Please add ARTOPAY_SECRET_KEY in Server Environment Variables."
    });
  }

  const publicKey = normalizeEnvVar(process.env.VITE_ARTOPAY_PUBLIC_KEY || process.env.ARTOPAY_PUBLIC_KEY);

  res.json({
    isConfigured: config.isConfigured,
    env: config.envMode,
    apiBaseUrl: config.apiBaseUrl,
    secretKeyInfo: getSafeCredentialInfo(config.secretKey),
    publicKeyInfo: getSafeCredentialInfo(publicKey),
    businessUnitInfo: getSafeCredentialInfo(config.businessUnitCode),
    message: config.isConfigured
      ? "ArtoPay Server Secret Key is configured."
      : "ARTOPAY_SECRET_KEY is missing. Please add ARTOPAY_SECRET_KEY in Server Environment Variables."
  });
});

function parseCustomerPhone(rawPhone?: string): { countryCode: string; number: string } {
  const clean = (rawPhone || '').replace(/[^\d+]/g, '');
  if (!clean) {
    return { countryCode: '+62', number: '8123456789' };
  }
  if (clean.startsWith('+62')) {
    return { countryCode: '+62', number: clean.slice(3).replace(/^0+/, '') || '8123456789' };
  }
  if (clean.startsWith('62')) {
    return { countryCode: '+62', number: clean.slice(2).replace(/^0+/, '') || '8123456789' };
  }
  if (clean.startsWith('0')) {
    return { countryCode: '+62', number: clean.slice(1) || '8123456789' };
  }
  if (clean.startsWith('+')) {
    const match = clean.match(/^(\+\d{1,3})(\d+)$/);
    if (match) {
      return { countryCode: match[1], number: match[2] };
    }
  }
  return { countryCode: '+62', number: clean };
}

app.post(['/api/artopay/payment-intent', '/artopay/payment-intent', '/api/payment/create-intent'], paymentLimiter, async (req, res) => {
  try {
    let bodyData = req.body;
    if (typeof bodyData === 'string') {
      try {
        bodyData = JSON.parse(bodyData);
      } catch (e) {
        bodyData = {};
      }
    }

    const { orderId, amount, currency, description, customerId, metadata, customerName, customerEmail, customerPhone } = bodyData || {};

    if (!orderId) {
      return res.status(400).json({ error: 'orderId parameter is required' });
    }

    if (currency === undefined || currency === null || typeof currency !== 'string' || currency.trim() === '') {
      return res.status(400).json({ error: 'Mata uang (currency) wajib diisi dan harus IDR.' });
    }

    if (currency.trim().toUpperCase() !== 'IDR') {
      return res.status(400).json({ error: 'Mata uang (currency) harus IDR.' });
    }

    if (amount !== undefined) {
      const num = Number(amount);
      if (isNaN(num) || num <= 0) {
        return res.status(400).json({ error: 'Amount must be a valid positive number' });
      }
    }

    // Check DB for existing order to avoid double payment or amount tampering
    // BACKEND IS THE SINGLE SOURCE OF TRUTH FOR PAYMENT AMOUNT (Requirement 7 & 10)
    const existingOrder = await bookingsRepo.getByCode(orderId);

    if (!existingOrder) {
      console.warn(`[Payment Intent Rejected] Order ${orderId} does not exist in database.`);
      return res.status(404).json({
        error: 'Booking tidak ditemukan di database backend. Silakan lengkapi dan simpan pesanan terlebih dahulu.',
        orderId
      });
    }

    if (existingOrder.paymentStatus === 'Paid') {
      return res.status(400).json({ error: 'Pesanan ini sudah lunas (PAID). Pembayaran ulang tidak diperlukan.' });
    }

    if (existingOrder.status === 'Cancelled' || existingOrder.status === 'Rejected') {
      return res.status(400).json({ error: 'Pesanan ini telah dibatalkan atau ditolak. Tidak dapat membuat transaksi pembayaran.' });
    }

    // Ensure 15-minute temporary inventory hold is active when customer enters payment checkout
    const paymentInvTarget = extractBookingInventoryTarget(existingOrder);
    if (paymentInvTarget) {
      const holdCheck = await pricingAvailabilityRepo.ensureHoldForPayment({
        bookingId: existingOrder.id,
        bookingCode: existingOrder.bookingCode || existingOrder.id,
        productType: paymentInvTarget.productType,
        productId: paymentInvTarget.productId,
        departureDate: paymentInvTarget.departureDate,
        participantsCount: paymentInvTarget.participantsCount,
      });
      if (!holdCheck.ok) {
        return res.status(409).json({
          error: holdCheck.message || 'Slot keberangkatan untuk pesanan ini sudah tidak tersedia atau waktu reservasi 15 menit telah habis.',
          code: holdCheck.code || 'SLOT_UNAVAILABLE',
          remainingSlots: holdCheck.remainingSlots
        });
      }
    }

    // Backend authoritative amount check (Never trust frontend amount directly)
    // Server Authoritative: paymentAmount = verifiedBaseAmount - verifiedDiscount + uniqueCode (MEDIUM-02D)
    const verifiedDiscount = Math.max(0, Math.round(Number(
      existingOrder.discount !== undefined && existingOrder.discount !== null
        ? existingOrder.discount
        : (existingOrder.details?.verifiedDiscount ?? existingOrder.details?.discountAmount ?? 0)
    )));

    let verifiedBaseAmount = Number(existingOrder.baseAmount);
    if (!verifiedBaseAmount || isNaN(verifiedBaseAmount) || verifiedBaseAmount <= 0) {
      const netBase = Number(existingOrder.totalPriceIDR || 0);
      verifiedBaseAmount = netBase > 0 ? (netBase + verifiedDiscount) : 0;
    }

    if (!verifiedBaseAmount || isNaN(verifiedBaseAmount) || verifiedBaseAmount <= 0) {
      return res.status(400).json({ error: 'Nominal harga booking tidak valid di database backend.' });
    }

    const finalPayableBase = Math.max(0, verifiedBaseAmount - verifiedDiscount);

    let uniqueCode = Number(existingOrder.uniqueCode || 0);
    let paymentAmount = Number(existingOrder.paymentAmount || 0);

    // CRITICAL: Unique code must be generated and locked ONCE when booking/payment summary is first created.
    // If booking already has a locked uniqueCode (1-99) and paymentAmount, NEVER regenerate it on retry!
    if (uniqueCode >= 1 && uniqueCode <= 99 && paymentAmount > 0) {
      // Locked: Use existing locked uniqueCode and paymentAmount!
    } else {
      // First time initialization if missing:
      if (!uniqueCode || uniqueCode < 1 || uniqueCode > 99) {
        uniqueCode = await generateUniquePaymentCodeAsync();
        if (uniqueCode < 1) {
          return res.status(503).json({
            error: 'Antrean kode unik pembayaran sedang penuh (1-99). Silakan coba beberapa saat lagi.'
          });
        }
      }
      paymentAmount = finalPayableBase + uniqueCode;
      existingOrder.baseAmount = verifiedBaseAmount;
      existingOrder.discount = verifiedDiscount;
      existingOrder.uniqueCode = uniqueCode;
      existingOrder.paymentAmount = paymentAmount;
      existingOrder.totalPrice = finalPayableBase;
      existingOrder.totalPriceIDR = finalPayableBase;
      await bookingsRepo.update(existingOrder.id, {
        baseAmount: verifiedBaseAmount,
        discount: verifiedDiscount,
        uniqueCode,
        paymentAmount,
        totalPrice: finalPayableBase,
        totalPriceIDR: finalPayableBase
      });
    }

    // REQUIREMENT: Final payment amount sent to ArtoPay MUST be paymentAmount (verifiedBaseAmount - verifiedDiscount + uniqueCode)!
    const numericAmount = paymentAmount;

    const config = getArtoPayConfig();
    const { secretKey, envMode, apiBaseUrl, businessUnitCode, secretKeyValidation, isConfigured } = config;

    const publicKey = normalizeEnvVar(process.env.VITE_ARTOPAY_PUBLIC_KEY || process.env.ARTOPAY_PUBLIC_KEY);
    const envLabel = envMode === 'production' ? 'Production' : 'Sandbox';

    // CATEGORY A: SECURITY & CONFIGURATION RULE - Reject request if Secret Key is missing in process.env
    if (!isConfigured || !secretKey) {
      const configErrorMsg = `Integrasi ArtoPay belum siap. ARTOPAY_SECRET_KEY belum diisi di ${envLabel} Server Environment.`;
      console.error('[ArtoPay Server Error]', configErrorMsg, {
        envMode,
        apiBaseUrl,
        hasSecretKey: false,
        hasPublicKey: Boolean(publicKey)
      });

      return res.status(500).json({
        category: 'ENVIRONMENT_VARIABLE_MISSING',
        error: configErrorMsg,
        details: 'Variabel ARTOPAY_SECRET_KEY bernilai undefined/kosong pada server runtime.',
        envCheck: {
          ARTOPAY_ENV: envMode,
          ARTOPAY_API_BASE_URL: apiBaseUrl,
          hasSecretKey: false,
          hasPublicKey: Boolean(publicKey)
        }
      });
    }

    // Pre-flight format validation (catches pk_, whsec_, whitespace/newline, non-sk_, or invalid length on official hosts)
    if (!secretKeyValidation.formatValid) {
      let formatReason = 'Format ARTOPAY_SECRET_KEY tidak sesuai dokumentasi resmi ArtoPay.';
      if (secretKeyValidation.isPublishableKey) {
        formatReason = 'ARTOPAY_SECRET_KEY terisi Publishable Key (pk_). Gunakan Secret Key (sk_) dari Business Unit yang sama.';
      } else if (secretKeyValidation.isWebhookSecret) {
        formatReason = 'ARTOPAY_SECRET_KEY terisi Webhook Secret (whsec_). Gunakan API Secret Key (sk_).';
      } else if (!secretKeyValidation.startsWithSk) {
        formatReason = 'ARTOPAY_SECRET_KEY harus diawali sk_ sesuai dokumentasi resmi ArtoPay.';
      } else if (secretKeyValidation.hasInternalWhitespace) {
        formatReason = 'ARTOPAY_SECRET_KEY mengandung spasi atau baris baru di tengah nilai.';
      } else if (secretKeyValidation.lengthEnforced && !secretKeyValidation.expectedLength55) {
        formatReason = `Panjang ARTOPAY_SECRET_KEY (${secretKeyValidation.length} karakter) tidak sesuai panjang resmi 55 karakter.`;
      }

      console.error('[ArtoPay Secret Key Format Error]:', {
        envMode,
        apiBaseUrl,
        keyValidation: secretKeyValidation
      });

      return res.status(500).json({
        category: 'ARTOPAY_SECRET_KEY_INVALID_FORMAT',
        error: formatReason,
        diagnostic: {
          environment: envMode,
          apiBaseUrl,
          hasSecretKey: true,
          keyValidation: secretKeyValidation,
          hasPublicKey: Boolean(publicKey),
          hasBusinessUnitConfigured: Boolean(businessUnitCode)
        }
      });
    }

    const numAmt = Number(numericAmount);
    if (!Number.isFinite(numAmt) || !Number.isInteger(numAmt) || numAmt <= 0) {
      return res.status(400).json({ error: 'Nominal pembayaran (amount) harus berupa bilangan bulat positif yang valid.' });
    }
    const formattedAmount = String(numAmt);

    const customerDisplayName = String(
      existingOrder.fullName || existingOrder.customerName || customerName || 'Customer'
    ).substring(0, 100);

    const customerEmailStr = String(
      existingOrder.email || existingOrder.customerEmail || customerEmail || 'customer@example.com'
    );

    const customerPhoneStr = String(
      existingOrder.phone || existingOrder.customerPhone || customerPhone || '+628123456789'
    );

    // Official ArtoPay Payment Intent payload (POST /v1.1/payment-intents)
    // Reference: https://docs.arto-pay.com/api/payment-intents
    const paymentIntentPayload: Record<string, any> = {
      amount: formattedAmount,
      currency: 'IDR',
      orderId: String(orderId),
      description: String(description || `Payment for order ${orderId}`).substring(0, 500),
      customerId: customerId || `cust_${String(orderId).replace(/[^a-zA-Z0-9]/g, '_')}`,
      metadata: {
        ...(existingOrder ? {
          bookingId: existingOrder.id,
          bookingCode: existingOrder.bookingCode,
          tourId: existingOrder.tripId,
          tourName: existingOrder.tripTitle,
          customerName: customerDisplayName,
          customerEmail: customerEmailStr,
          customerPhone: customerPhoneStr,
          travelDate: existingOrder.departureDate,
          nationality: existingOrder.nationalityType,
          pax: existingOrder.participantsCount,
          baseAmount: verifiedBaseAmount,
          discount: verifiedDiscount,
          promoCode: existingOrder.promoCode || undefined,
          uniqueCode: existingOrder.uniqueCode,
          paymentAmount: existingOrder.paymentAmount
        } : {}),
        ...(metadata || {})
      }
    };

    const candidateHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Secret-Key': secretKey
    };

    // Primary endpoint: Official ArtoPay Payment Intent endpoint /v1.1/payment-intents
    // Do NOT send undocumented businessUnitCode body field or X-Business-Unit-Code header.
    const normalizedBaseUrl = apiBaseUrl.replace(/\/+$/, '').replace(/\/v1\.1$/i, '');
    const endpointV11 = `${normalizedBaseUrl}/v1.1/payment-intents`;
    let calledEndpoint = endpointV11;
    console.log(`[ArtoPay Backend Request] Target: ${endpointV11} | Env: ${envMode} | Amount: ${formattedAmount} | SecretConfigured: true (len:${secretKeyValidation.length}, startsWithSk:${secretKeyValidation.startsWithSk}, expected55:${secretKeyValidation.expectedLength55}, lengthEnforced:${secretKeyValidation.lengthEnforced})`);

    let response: Response;

    // CATEGORY B: OUTBOUND NETWORK/FETCH HANDLER
    try {
      response = await fetch(endpointV11, {
        method: 'POST',
        headers: candidateHeaders,
        body: JSON.stringify(paymentIntentPayload)
      });
    } catch (fetchErr: any) {
      console.error('[ArtoPay Network Fetch Exception]:', fetchErr);
      return res.status(500).json({
        category: 'NETWORK_FETCH_ERROR',
        error: 'Gagal terhubung ke server ArtoPay Payment Gateway (Outbound HTTPS Network Error).',
        details: fetchErr.message || String(fetchErr),
        targetEndpoint: calledEndpoint,
        baseUrl: apiBaseUrl
      });
    }

    // CATEGORY C & D: HTTP RESPONSE CODES FROM ARTOPAY
    if (!response.ok) {
      const errorText = await response.text();
      let parsedError: any = null;
      try {
        parsedError = errorText ? JSON.parse(errorText) : null;
      } catch {
        parsedError = null;
      }
      const responseCode = parsedError?.responseCode ?? parsedError?.code ?? null;
      const responseMessage = parsedError?.responseMessage ?? parsedError?.message ?? null;
      const requestId =
        response.headers.get('x-request-id') ||
        response.headers.get('x-correlation-id') ||
        response.headers.get('cf-ray') ||
        parsedError?.requestId ||
        null;

      console.error(`[ArtoPay API Gateway Response Error HTTP ${response.status}]:`, errorText);

      let category = 'ARTOPAY_API_ERROR';
      let userFriendlyError = `Gagal membuat transaksi ArtoPay (${response.status}). Periksa kredensial API key atau koneksi ArtoPay.`;

      if (response.status === 401) {
        category = 'ARTOPAY_UNAUTHORIZED_401';
        userFriendlyError = `Autentikasi ArtoPay gagal (401 Unauthorized). Silakan periksa kembali ARTOPAY_SECRET_KEY dan kesesuaian environment (${envMode}: ${normalizedBaseUrl}) di Server Environment Anda.`;
        console.error('[ArtoPay 401 Unauthorized Diagnostic]:', {
          httpStatus: response.status,
          responseCode,
          responseMessage,
          requestId,
          environment: envMode,
          endpoint: calledEndpoint,
          hasSecretKey: true,
          keyValidation: secretKeyValidation,
          hasPublicKey: Boolean(publicKey),
          hasBusinessUnitConfigured: Boolean(businessUnitCode),
          businessUnitHeaderSent: false
        });
      } else if (response.status === 403) {
        category = 'ARTOPAY_FORBIDDEN_403';
        userFriendlyError = 'Akses ArtoPay ditolak (403 Forbidden). Pastikan IP server atau domain Anda diizinkan di dashboard ArtoPay.';
      } else if (response.status === 400) {
        category = 'ARTOPAY_BAD_REQUEST_400';
        userFriendlyError = `Request pembayaran ditolak ArtoPay (400 Bad Request): ${responseMessage || errorText}`;
      } else if (response.status >= 500) {
        category = 'ARTOPAY_SERVER_ERROR_500';
        userFriendlyError = 'Server ArtoPay Gateway mengalami gangguan internal (HTTP 500).';
      }

      return res.status(response.status >= 400 && response.status < 600 ? response.status : 500).json({
        category,
        error: userFriendlyError,
        status: response.status,
        httpStatus: response.status,
        responseCode,
        responseMessage,
        requestId,
        details: errorText,
        diagnostic: {
          httpStatus: response.status,
          responseCode,
          responseMessage,
          requestId,
          environment: envMode,
          apiBaseUrl: normalizedBaseUrl,
          endpoint: calledEndpoint,
          hasSecretKey: true,
          keyValidation: secretKeyValidation,
          hasPublicKey: Boolean(publicKey),
          hasBusinessUnitConfigured: Boolean(businessUnitCode),
          businessUnitHeaderSent: false
        }
      });
    }

    const data: any = await response.json();
    console.log('[ArtoPay API Gateway Response Success]:', {
      responseCode: data.responseCode,
      id: data.id || data.paymentId || data.responseData?.id,
      orderId: data.orderId || data.responseData?.orderId,
      hasSecret: Boolean(data.responseData?.secret || data.responseData?.clientSecret || data.secret || data.clientSecret),
      url: data.responseData?.url || data.url
    });

    if (data.responseCode !== undefined && String(data.responseCode) !== '2002700') {
      console.error(`[ArtoPay API Unexpected responseCode]: ${data.responseCode}`);
      return res.status(502).json({
        category: 'ARTOPAY_INVALID_RESPONSE_CODE',
        error: `ArtoPay mengembalikan responseCode tidak valid (${data.responseCode}).`,
        responseCode: data.responseCode,
        details: data.responseMessage || data.message || undefined
      });
    }

    const resData = data.responseData || data.data || data.payload || data;

    const paymentId = resData.id || resData.paymentId || resData.payment_id || resData.paymentIntentId;
    const secret = resData.clientSecret || resData.secret || resData.client_secret;
    const customerToken = resData.customerToken || resData.token || resData.customer_token;
    const checkoutUrl = resData.url || resData.checkoutUrl || resData.paymentUrl || resData.redirectUrl;

    if (!paymentId || (!secret && !checkoutUrl)) {
      console.error('[ArtoPay API Incomplete Intent Response]: missing paymentId or secret/checkoutUrl');
      return res.status(502).json({
        category: 'ARTOPAY_INCOMPLETE_INTENT',
        error: 'ArtoPay tidak mengembalikan responseData.id dan responseData.secret yang valid.'
      });
    }

    // Update DB with active paymentIntentId and checkoutUrl
    await bookingsRepo.update(existingOrder.id, {
      paymentIntentId: paymentId,
      paymentStatus: 'Pending',
      status: 'Pending Payment',
      ...(checkoutUrl ? { checkoutUrl } : {})
    });

    try {
      await paymentsRepo.createPaymentRecord({
        bookingId: existingOrder.id,
        orderId: existingOrder.bookingCode || existingOrder.id,
        paymentIntentId: paymentId,
        baseAmount: verifiedBaseAmount,
        uniqueCode,
        paymentAmount,
        amount: paymentAmount,
        currency: 'IDR',
        paymentMethod: 'artopay',
        paymentStatus: 'Pending',
        checkoutUrl: checkoutUrl || undefined
      });
    } catch (payErr) {
      console.warn('[Payments Record] Non-fatal error recording payment:', payErr);
    }

    return res.json({
      success: true,
      id: paymentId,
      paymentId: paymentId,
      secret: secret,
      clientSecret: secret,
      customerToken: customerToken,
      token: customerToken,
      checkoutUrl: checkoutUrl,
      url: checkoutUrl,
      orderId: String(orderId),
      env: envMode,
      sandbox: envMode === 'sandbox',
      publicKey: publicKey || resData.publicKey || '',
      baseAmount: verifiedBaseAmount,
      uniqueCode,
      paymentAmount
    });
  } catch (error: any) {
    // CATEGORY E: INTERNAL SMART JOURNEY SERVER ERROR
    console.error('[Smart Journey Server Internal Exception]:', error);
    return res.status(500).json({
      category: 'INTERNAL_SERVER_ERROR',
      error: 'Terjadi kesalahan sistem internal saat memproses request pembayaran.',
      details: error.message || String(error)
    });
  }
});

// -------------------------------------------------------------
// Unified Payment Verification Logic (Issue 4)
// Shared across ArtoPay Webhook and Active Polling Endpoints
// -------------------------------------------------------------

interface PaymentVerificationResult {
  valid: boolean;
  status: 'PAID' | 'PENDING' | 'EXPIRED' | 'FAILED' | 'INVALID';
  error?: string;
  expectedAmount: number;
  receivedAmount?: number;
}

function verifyPayment(booking: any, paymentData: any): PaymentVerificationResult {
  const discount = Math.max(0, Math.round(Number(
    booking.discount !== undefined && booking.discount !== null
      ? booking.discount
      : (booking.details?.verifiedDiscount ?? booking.details?.discountAmount ?? 0)
  )));
  let baseAmount = Number(booking.baseAmount || 0);
  if (!baseAmount || baseAmount <= 0) {
    const netBase = Number(booking.totalPriceIDR || booking.totalPrice || 0);
    baseAmount = netBase > 0 ? (netBase + discount) : 0;
  }
  const payableBase = Math.max(0, baseAmount - discount);
  const expectedAmount = Number(
    booking.paymentAmount || 
    (booking.uniqueCode ? (payableBase + booking.uniqueCode) : (Number(booking.totalPriceIDR) || payableBase))
  );

  if (!paymentData || typeof paymentData !== 'object') {
    return {
      valid: false,
      status: 'PENDING',
      error: 'Data pembayaran tidak ditemukan atau tidak valid',
      expectedAmount
    };
  }

  const rawData = paymentData.responseData || paymentData.data || paymentData;
  const rawStatus = String(
    paymentData.status || 
    rawData.status || 
    paymentData.paymentStatus || 
    paymentData.orderStatus || 
    paymentData.transactionStatus || 
    paymentData.transaction_status ||
    rawData.transaction_status ||
    rawData.transactionStatus ||
    paymentData.result || 
    ''
  ).toUpperCase().trim();

  const successStatuses = ['SUCCESS', 'PAID', 'SETTLEMENT', 'COMPLETED', 'CAPTURE', '00', '200', 'SUCCESSFUL', 'APPROVED'];
  const expireStatuses = ['EXPIRED', 'EXPIRE'];
  const failureStatuses = ['FAILED', 'FAILURE', 'CANCELLED', 'CANCELED', 'REJECTED', 'DENIED', 'CANCEL'];

  const isSuccess = successStatuses.includes(rawStatus);
  const isExpire = expireStatuses.includes(rawStatus);
  const isFailed = failureStatuses.includes(rawStatus);

  if (!isSuccess) {
    if (isExpire) {
      return {
        valid: false,
        status: 'EXPIRED',
        error: `Status transaksi ArtoPay kedaluwarsa: ${rawStatus}`,
        expectedAmount
      };
    }
    if (isFailed) {
      return {
        valid: false,
        status: 'FAILED',
        error: `Status transaksi ArtoPay gagal/dibatalkan: ${rawStatus}`,
        expectedAmount
      };
    }
    return {
      valid: false,
      status: 'PENDING',
      error: `Transaksi masih berlangsung (Status: ${rawStatus || 'PENDING'}).`,
      expectedAmount
    };
  }

  // 1. Currency Validation: Strictly IDR and MANDATORY (Reject if missing or not IDR)
  const rawCurrencyValue = paymentData.currency ?? rawData.currency ?? paymentData.currencyCode ?? rawData.currencyCode;
  if (rawCurrencyValue === undefined || rawCurrencyValue === null || String(rawCurrencyValue).trim() === '') {
    return {
      valid: false,
      status: 'INVALID',
      error: 'Mata uang (currency) wajib dicantumkan oleh payment provider.',
      expectedAmount
    };
  }
  const rawCurrency = String(rawCurrencyValue).toUpperCase().trim();
  if (rawCurrency !== 'IDR') {
    return {
      valid: false,
      status: 'INVALID',
      error: `Mata uang transaksi ditolak: ${rawCurrency}. Smart Journey hanya menerima transaksi IDR.`,
      expectedAmount
    };
  }

  // 2. Amount Validation: MANDATORY, PARSED, EXACT INTEGER MATCH (NO Math.round)
  const receivedAmountRaw = paymentData.amount ?? rawData.amount ?? paymentData.gross_amount ?? rawData.gross_amount ?? paymentData.grossAmount ?? rawData.grossAmount;
  if (receivedAmountRaw === undefined || receivedAmountRaw === null || String(receivedAmountRaw).trim() === '') {
    return {
      valid: false,
      status: 'INVALID',
      error: 'Nominal pembayaran (amount) wajib disertakan oleh payment provider.',
      expectedAmount
    };
  }
  const numAmount = Number(receivedAmountRaw);
  if (!Number.isFinite(numAmount) || !Number.isInteger(numAmount) || numAmount <= 0) {
    return {
      valid: false,
      status: 'INVALID',
      error: 'Nominal pembayaran (amount) harus berupa bilangan bulat positif yang valid.',
      expectedAmount
    };
  }
  const receivedAmount = numAmount;
  if (expectedAmount <= 0 || receivedAmount !== expectedAmount) {
    return {
      valid: false,
      status: 'INVALID',
      error: `Nominal pembayaran tidak sesuai. Diharapkan: Rp ${expectedAmount.toLocaleString('id-ID')}, Diterima: Rp ${receivedAmount.toLocaleString('id-ID')}`,
      expectedAmount,
      receivedAmount
    };
  }

  // 3. Transaction Identity Validation: MANDATORY AT LEAST ONE MATCHING IDENTIFIER
  const receivedOrderId = String(
    paymentData.orderId || 
    paymentData.order_id || 
    paymentData.orderID ||
    rawData.orderId || 
    rawData.order_id || 
    paymentData.metadata?.orderId ||
    rawData.metadata?.orderId ||
    ''
  ).trim();

  const receivedPaymentId = String(
    paymentData.paymentId || 
    paymentData.payment_id || 
    paymentData.id || 
    rawData.paymentId || 
    rawData.payment_id || 
    rawData.id || 
    paymentData.transaction_id || 
    paymentData.transactionId || 
    rawData.transaction_id || 
    rawData.transactionId || 
    ''
  ).trim();

  const receivedPaymentIntentId = String(
    paymentData.paymentIntentId || 
    paymentData.payment_intent_id || 
    rawData.paymentIntentId || 
    rawData.payment_intent_id || 
    ''
  ).trim();

  if (!receivedOrderId && !receivedPaymentId && !receivedPaymentIntentId) {
    return {
      valid: false,
      status: 'INVALID',
      error: 'Identifier transaksi (orderId/paymentId/paymentIntentId) wajib disertakan oleh payment provider.',
      expectedAmount
    };
  }

  const bCode = String(booking.bookingCode || '').trim().toLowerCase();
  const bId = String(booking.id || '').trim().toLowerCase();
  const bPaymentIntentId = String(booking.paymentIntentId || '').trim().toLowerCase();
  const bPaymentId = String(booking.paymentId || '').trim().toLowerCase();

  let identityMatched = false;

  if (receivedOrderId) {
    const oLower = receivedOrderId.toLowerCase();
    if (oLower === bCode || oLower === bId) {
      identityMatched = true;
    }
  }

  if (!identityMatched && receivedPaymentIntentId) {
    const piLower = receivedPaymentIntentId.toLowerCase();
    if (piLower === bPaymentIntentId || piLower === bId) {
      identityMatched = true;
    }
  }

  if (!identityMatched && receivedPaymentId) {
    const pLower = receivedPaymentId.toLowerCase();
    if (pLower === bPaymentId || pLower === bPaymentIntentId || pLower === bId) {
      identityMatched = true;
    }
  }

  if (!identityMatched) {
    return {
      valid: false,
      status: 'INVALID',
      error: `Identifier transaksi tidak cocok dengan pemesanan. Diterima: orderId=${receivedOrderId || '-'}, paymentId=${receivedPaymentId || '-'}, paymentIntentId=${receivedPaymentIntentId || '-'}`,
      expectedAmount
    };
  }

  return {
    valid: true,
    status: 'PAID',
    expectedAmount,
    receivedAmount
  };
}

// Official ArtoPay Webhook / Callback Handler Endpoint
app.post(['/api/artopay/webhook', '/artopay/webhook'], async (req, res) => {
  try {
    const body = req.body || {};
    const callbackId = typeof req.headers['x-callback-id'] === 'string'
      ? req.headers['x-callback-id'].trim()
      : '';
    const logOrderId = body.orderId || body.order_id || body.orderID || body.data?.orderId || body.data?.order_id || body.responseData?.orderId || '-';
    const logPaymentId = body.paymentIntentId || body.transactionId || body.id || body.paymentId || body.payment_id || body.data?.paymentIntentId || body.data?.transactionId || body.data?.id || body.data?.paymentId || '-';
    const logStatus = body.status || body.transaction_status || body.payment_status || body.data?.status || '-';
    console.log(`[ArtoPay Webhook Callback Received] callbackId=${callbackId || '-'}, orderId=${logOrderId}, paymentId=${logPaymentId}, status=${logStatus}`);

    // Official ArtoPay signature header: X-Signature (with legacy aliases retained)
    const incomingSignature =
      (req.headers['x-signature'] as string) ||
      (req.headers['x-artopay-signature'] as string) ||
      (req.headers['webhook-signature'] as string) ||
      body.signature ||
      body.hash;

    const webhookSecret = (process.env.WEBHOOK_SECRET || process.env.ARTOPAY_SECRET_KEY || (!isProductionRuntime() && !isVercelRuntime() ? 'artopay_secret_sandbox_mock' : '')).trim();

    // STRICT HMAC FAIL-CLOSED:
    // 1. Secret kosong -> HTTP 503
    // 2. Signature kosong / bukan 64-char hex -> HTTP 401
    // 3. Signature salah -> HTTP 401
    // Request yang ditolak TIDAK BOLEH mengubah database.
    if (!webhookSecret) {
      console.error('[ArtoPay Webhook Security] FAIL-CLOSED: WEBHOOK_SECRET or ARTOPAY_SECRET_KEY is not configured.');
      return res.status(503).json({ error: 'Webhook secret is not configured on server (Fail Closed)' });
    }

    if (!incomingSignature) {
      console.error('[ArtoPay Webhook Security] FAIL-CLOSED: Missing webhook signature in headers or payload.');
      return res.status(401).json({ error: 'Missing webhook signature' });
    }

    try {
      const normalizedIncoming = String(incomingSignature).trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(normalizedIncoming)) {
        console.error('[ArtoPay Webhook Security] FAIL-CLOSED: Signature is not a 64-char lowercase hexadecimal HMAC-SHA256 digest.');
        return res.status(401).json({ error: 'Invalid webhook signature format' });
      }

      const rawBodyStr = typeof (req as any).rawBody === 'string' && (req as any).rawBody.length > 0
        ? (req as any).rawBody
        : null;
      // Always verify strictly against untouched rawBody when present (per ArtoPay docs).
      // Fall back to JSON.stringify only if rawBody was not captured (e.g. non-HTTP mock invocation).
      const payloadToSign = rawBodyStr !== null
        ? rawBodyStr
        : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body));

      const expectedSignature = crypto
        .createHmac('sha256', webhookSecret)
        .update(payloadToSign)
        .digest('hex')
        .toLowerCase();

      const incomingBuf = Buffer.from(normalizedIncoming, 'utf8');
      const expectedBuf = Buffer.from(expectedSignature, 'utf8');
      const isSignatureValid =
        incomingBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(incomingBuf, expectedBuf);

      if (!isSignatureValid) {
        console.error('[ArtoPay Webhook Security] FAIL-CLOSED: Invalid webhook signature received.');
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }
      console.log('[ArtoPay Webhook Signature Verified] Authenticity confirmed via HMAC-SHA256.');
    } catch (sigErr) {
      console.error('[ArtoPay Webhook Security] Error during HMAC signature verification:', sigErr);
      return res.status(401).json({ error: 'Webhook signature verification failed' });
    }

    const orderId =
      body.orderId ||
      body.order_id ||
      body.orderID ||
      body.metadata?.orderId ||
      body.data?.orderId ||
      body.data?.order_id ||
      body.data?.metadata?.orderId ||
      body.responseData?.orderId;
    const paymentIntentId =
      body.paymentIntentId ||
      body.payment_intent_id ||
      body.data?.paymentIntentId ||
      body.data?.payment_intent_id ||
      body.responseData?.paymentIntentId;
    const paymentId =
      body.transactionId ||
      body.transaction_id ||
      body.id ||
      body.paymentId ||
      body.payment_id ||
      body.data?.transactionId ||
      body.data?.transaction_id ||
      body.data?.id ||
      body.data?.paymentId ||
      body.responseData?.transactionId ||
      body.responseData?.id;

    if (!orderId && !paymentIntentId && !paymentId) {
      return res.status(400).json({ error: 'Missing orderId, paymentIntentId, or transactionId in webhook payload' });
    }

    let booking: any = null;
    if (orderId) {
      booking = await bookingsRepo.getByCode(orderId);
    }
    if (!booking && paymentIntentId) {
      booking = await bookingsRepo.getByPaymentIntentId(paymentIntentId);
    }
    if (!booking && paymentId) {
      booking = await bookingsRepo.getByPaymentIntentId(paymentId);
    }

    if (!booking) {
      console.warn(`[ArtoPay Webhook] Order ${orderId || paymentIntentId || paymentId} not found in database.`);
      return res.status(404).json({ error: 'Order not found in database', orderId: orderId || paymentIntentId || paymentId });
    }

    const bookingsCol = await getCollection<any>(COLLECTIONS.BOOKINGS);

    // Durable X-Callback-Id deduplication check across serverless instances
    if (callbackId) {
      const existingRaw = await bookingsCol.findOne(
        { id: booking.id, processedCallbackIds: callbackId },
        { projection: { _id: 0, id: 1, paymentStatus: 1, status: 1 } }
      );
      if (existingRaw) {
        console.log(`[ArtoPay Webhook IDEMPOTENT X-Callback-Id] Duplicate callbackId=${callbackId} for order ${booking.bookingCode || booking.id}.`);
        return res.status(200).json({
          success: true,
          message: 'Callback already processed (Idempotent X-Callback-Id).',
          orderId: booking.bookingCode || booking.id,
          paymentStatus: existingRaw.paymentStatus || booking.paymentStatus,
          bookingStatus: existingRaw.status || booking.status
        });
      }
    }

    // IDEMPOTENCY CHECK: If already paid, do not re-process or revert status
    if (booking.paymentStatus === 'Paid') {
      if (callbackId) {
        await bookingsCol.updateOne(
          { id: booking.id },
          { $addToSet: { processedCallbackIds: callbackId } }
        ).catch(() => {});
      }
      console.log(`[ArtoPay Webhook IDEMPOTENT] Order ${orderId || booking.id} is already Paid. Retaining booking status (${booking.status}).`);
      return res.status(200).json({
        success: true,
        message: 'Order status is already Paid (Idempotent call).',
        orderId: booking.bookingCode || booking.id,
        paymentStatus: booking.paymentStatus,
        bookingStatus: booking.status
      });
    }

    // UNIFIED VERIFICATION (Issue 4 & Issue 6)
    const verification = verifyPayment(booking, body);

    if (!verification.valid) {
      if (verification.status === 'INVALID' || verification.status === 'FAILED') {
        console.error(`[ArtoPay Webhook Verification FAILED] Order ${orderId || booking.id}: ${verification.error}`);
        return res.status(400).json({
          error: verification.error || 'Payment verification failed',
          expectedAmount: verification.expectedAmount,
          receivedAmount: verification.receivedAmount
        });
      }

      if (verification.status === 'EXPIRED') {
        const updateData: any = { paymentStatus: 'Expired' };
        if (booking.status !== 'Confirmed' && booking.status !== 'Completed') {
          updateData.status = 'Cancelled';
        }
        const expiredUpdate: Record<string, any> = { $set: updateData };
        if (callbackId) {
          expiredUpdate.$addToSet = { processedCallbackIds: callbackId };
        }
        const expFilter: Record<string, any> = { id: booking.id, paymentStatus: { $not: /^paid$/i } };
        if (callbackId) {
          expFilter.processedCallbackIds = { $ne: callbackId };
        }
        const expRes = await bookingsCol.updateOne(expFilter, expiredUpdate);
        if (expRes.modifiedCount > 0) {
          try {
            await paymentsRepo.updateByOrderId(booking.bookingCode || booking.id, {
              paymentStatus: 'Expired',
              paymentId: paymentIntentId || paymentId || undefined,
              rawCallbackPayload: body
            });
          } catch (_) {}
          await shareToursRepo.recalculateBatchSeats();
          const expInvTarget = extractBookingInventoryTarget(booking);
          await pricingAvailabilityRepo.releaseHoldOrBookingSlot({
            bookingId: booking.id,
            reason: 'ARTOPAY_PAYMENT_EXPIRED',
            markAsExpired: true,
            productType: expInvTarget?.productType,
            productId: expInvTarget?.productId,
            departureDate: expInvTarget?.departureDate,
          }).catch(() => {});
        }
        return res.status(200).json({
          success: true,
          orderId: booking.bookingCode || booking.id,
          paymentStatus: 'Expired',
          orderStatus: updateData.status || booking.status,
          bookingStatus: updateData.status || booking.status
        });
      }

      // If still pending
      return res.status(200).json({
        success: true,
        message: verification.error || 'Payment is still pending',
        orderId: booking.bookingCode || booking.id,
        paymentStatus: booking.paymentStatus,
        bookingStatus: booking.status,
        orderStatus: booking.status
      });
    }

    // Status is verified PAID with matching amount and IDR currency
    const paidAt = booking.paidAt || new Date().toISOString();
    const finalPaymentId = paymentId || paymentIntentId || booking.paymentIntentId;
    let newBookingStatus = booking.status;
    if (booking.status !== 'Confirmed' && booking.status !== 'Completed') {
      newBookingStatus = 'Pending Confirmation';
    }

    // Atomic conditional transition prevents duplicate processing under concurrent webhook deliveries across serverless instances
    const atomicFilter: Record<string, any> = {
      id: booking.id,
      paymentStatus: { $not: /^paid$/i }
    };
    const atomicUpdate: Record<string, any> = {
      $set: {
        paymentStatus: 'Paid',
        status: newBookingStatus,
        paidAt,
        paymentId: finalPaymentId || undefined
      }
    };
    if (callbackId) {
      atomicFilter.processedCallbackIds = { $ne: callbackId };
      atomicUpdate.$addToSet = { processedCallbackIds: callbackId };
    }
    const atomicRes = await bookingsCol.updateOne(atomicFilter, atomicUpdate);

    if (atomicRes.modifiedCount === 0) {
      const refreshed = await bookingsRepo.getById(booking.id);
      console.log(`[ArtoPay Webhook IDEMPOTENT RACE GUARD] Order ${orderId || booking.id} was already transitioned to Paid concurrently.`);
      return res.status(200).json({
        success: true,
        message: 'Order status is already Paid (Idempotent call).',
        orderId: booking.bookingCode || booking.id,
        paymentStatus: refreshed?.paymentStatus || 'Paid',
        bookingStatus: refreshed?.status || newBookingStatus
      });
    }

    console.log(`[ArtoPay Webhook SUCCESS] Order ${orderId || booking.id}: Payment Status set to PAID, Booking Status set to ${newBookingStatus}.`);

    try {
      await paymentsRepo.updateByOrderId(booking.bookingCode || booking.id, {
        paymentStatus: 'Paid',
        paymentId: finalPaymentId || undefined,
        paidAt,
        rawCallbackPayload: body
      });
    } catch (_) {}

    await shareToursRepo.recalculateBatchSeats();
    const paidInvTarget = extractBookingInventoryTarget(booking);
    await pricingAvailabilityRepo.confirmHoldOnPaymentSuccess({
      bookingId: booking.id,
      productType: paidInvTarget?.productType,
      productId: paidInvTarget?.productId,
      departureDate: paidInvTarget?.departureDate,
      participantsCount: paidInvTarget?.participantsCount,
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      orderId: booking.bookingCode || booking.id,
      paymentStatus: 'Paid',
      bookingStatus: newBookingStatus,
      orderStatus: newBookingStatus
    });
  } catch (error: any) {
    console.error('[ArtoPay Webhook Error]:', error);
    return res.status(500).json({ error: 'Webhook processing error', details: error.message });
  }
});

// -------------------------------------------------------------
// Sandbox Test Payment Simulation Endpoint
// Strictly restricted to sandbox/development environments.
// Executes the official ArtoPay webhook pipeline with HMAC-SHA256 signature
// to transition paymentStatus to "Paid" and bookingStatus to "Pending Confirmation".
// Does NOT bypass Admin Confirmation.
// -------------------------------------------------------------
app.post('/api/artopay/simulate-webhook', async (req, res) => {
  try {
    const config = getArtoPayConfig();
    const isSandboxOrDev = config.envMode === 'sandbox' || !isProductionRuntime();

    // Strictly forbidden in production
    if (!isSandboxOrDev) {
      console.warn('[ArtoPay Simulation REJECTED] Payment simulation is prohibited in production mode.');
      return res.status(403).json({
        error: 'Simulate Payment Success is strictly restricted to sandbox/development environments.'
      });
    }

    const { orderId, bookingCode, bookingId } = req.body || {};
    const rawTargetCode = String(bookingId || orderId || bookingCode || '').trim();
    let targetCode = rawTargetCode;
    try {
      targetCode = decodeURIComponent(rawTargetCode);
    } catch (_) {}

    if (!targetCode) {
      return res.status(400).json({ error: 'Missing bookingId, orderId, or bookingCode in simulation request' });
    }

    // Retrieve active booking
    let booking = await bookingsRepo.getByCode(targetCode);
    if (!booking) {
      booking = await bookingsRepo.getById(targetCode);
    }
    if (!booking && targetCode.toUpperCase() !== targetCode) {
      booking = await bookingsRepo.getByCode(targetCode.toUpperCase()) || await bookingsRepo.getById(targetCode.toUpperCase());
    }
    if (!booking) {
      booking = await bookingsRepo.getByPaymentIntentId(targetCode);
    }
    if (!booking && rawTargetCode !== targetCode) {
      booking = await bookingsRepo.getByCode(rawTargetCode) || await bookingsRepo.getById(rawTargetCode);
    }

    if (!booking) {
      return res.status(404).json({ error: `Booking with identifier "${targetCode}" not found in database.` });
    }

    // Calculate exact required amount matching verifyPayment logic WITHOUT modifying existing pricing or unique code
    const discount = Math.max(0, Math.round(Number(
      booking.discount !== undefined && booking.discount !== null
        ? booking.discount
        : (booking.details?.verifiedDiscount ?? booking.details?.discountAmount ?? 0)
    )));
    let baseAmount = Number(booking.baseAmount || 0);
    if (!baseAmount || baseAmount <= 0) {
      const netBase = Number(booking.totalPriceIDR || booking.totalPrice || 0);
      baseAmount = netBase > 0 ? (netBase + discount) : 0;
    }
    const payableBase = Math.max(0, baseAmount - discount);
    const expectedAmount = Number(
      booking.paymentAmount || 
      (booking.uniqueCode ? (payableBase + booking.uniqueCode) : (Number(booking.totalPriceIDR) || payableBase))
    );

    const webhookSecret = (process.env.WEBHOOK_SECRET || process.env.ARTOPAY_SECRET_KEY || (!isProductionRuntime() && !isVercelRuntime() ? 'artopay_secret_sandbox_mock' : '')).trim();
    if (!webhookSecret) {
      return res.status(503).json({
        error: 'WEBHOOK_SECRET or ARTOPAY_SECRET_KEY is not configured on server (Fail Closed)'
      });
    }

    const webhookPayload = {
      orderId: booking.bookingCode || booking.id,
      id: `SIM-PAY-${Date.now()}`,
      status: 'PAID',
      amount: expectedAmount,
      currency: 'IDR'
    };

    const rawPayload = JSON.stringify(webhookPayload);
    const signature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawPayload)
      .digest('hex');

    // Trigger the official ArtoPay webhook endpoint internally (skip localhost loopback on Vercel Serverless)
    let webhookResult: any = null;
    let webhookExecuted = false;

    if (!isVercelRuntime()) {
      try {
        const webhookResponse = await fetch(`http://127.0.0.1:${PORT}/api/artopay/webhook`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-artopay-signature': signature
          },
          body: rawPayload
        });

        if (webhookResponse.ok) {
          webhookResult = await webhookResponse.json();
          webhookExecuted = true;
        } else {
          const errJson = await webhookResponse.json().catch(() => null);
          console.warn('[ArtoPay Simulation Internal Fetch Error]', webhookResponse.status, errJson);
        }
      } catch (fetchErr: any) {
        console.warn('[ArtoPay Simulation Internal Fetch Failed, executing direct update]:', fetchErr.message);
      }
    }

    if (!webhookExecuted) {
      // Atomic conditional state transition on the EXACT same booking entity without creating new booking or altering pricing/unique code
      const paidAt = booking.paidAt || new Date().toISOString();
      const finalPaymentId = webhookPayload.id;
      let newBookingStatus = booking.status;
      if (booking.status !== 'Confirmed' && booking.status !== 'Completed') {
        newBookingStatus = 'Pending Confirmation';
      }

      const bookingsCol = await getCollection<any>(COLLECTIONS.BOOKINGS);
      const atomicRes = await bookingsCol.updateOne(
        {
          id: booking.id,
          paymentStatus: { $not: /^paid$/i }
        },
        {
          $set: {
            paymentStatus: 'Paid',
            status: newBookingStatus,
            paidAt,
            paymentId: finalPaymentId
          }
        }
      );

      if (atomicRes.modifiedCount > 0) {
        try {
          await paymentsRepo.updateByOrderId(booking.bookingCode || booking.id, {
            paymentStatus: 'Paid',
            paymentId: finalPaymentId,
            paidAt,
            rawCallbackPayload: webhookPayload
          });
        } catch (_) {}

        await shareToursRepo.recalculateBatchSeats();
      } else {
        const refreshed = await bookingsRepo.getById(booking.id);
        newBookingStatus = refreshed?.status || newBookingStatus;
      }

      webhookResult = {
        success: true,
        orderId: booking.bookingCode || booking.id,
        paymentStatus: 'Paid',
        bookingStatus: newBookingStatus,
        orderStatus: newBookingStatus
      };
    }

    console.log(`[ArtoPay Sandbox Simulation SUCCESS] Booking ${booking.bookingCode || booking.id} transitioned to Paid & Pending Confirmation.`);

    return res.status(200).json({
      success: true,
      message: 'Simulasi webhook ArtoPay berhasil. Status booking diperbarui menjadi Paid & Pending Confirmation.',
      orderId: booking.bookingCode || booking.id,
      bookingCode: booking.bookingCode || booking.id,
      paymentStatus: 'Paid',
      bookingStatus: 'Pending Confirmation',
      webhookResult
    });
  } catch (error: any) {
    console.error('[ArtoPay Simulation Error]:', error);
    return res.status(500).json({ error: 'Failed to simulate payment webhook', details: error.message });
  }
});

// Server-verified Payment Status Query Endpoint (Polling & Verification)
app.get(['/api/orders/:orderId/payment-status', '/api/artopay/status/:orderId'], async (req, res) => {
  try {
    const { orderId } = req.params;
    let booking = await bookingsRepo.getByCode(orderId);
    if (!booking) {
      booking = await bookingsRepo.getByPaymentIntentId(orderId);
    }

    if (!booking) {
      return res.status(404).json({
        found: false,
        paymentStatus: 'Pending',
        orderStatus: 'Pending',
        message: 'Order ID tidak ditemukan.'
      });
    }

    // Out-of-band active status check against ArtoPay API if still pending
    if (booking.paymentStatus === 'Pending' && booking.paymentIntentId) {
      const config = getArtoPayConfig();
      const { secretKey, apiBaseUrl, secretKeyValidation } = config;

      if (secretKey && secretKeyValidation.formatValid) {
        const normalizedBaseUrl = apiBaseUrl.replace(/\/+$/, '').replace(/\/v1\.1$/i, '');
        const checkUrl = `${normalizedBaseUrl}/v1.1/payment-intents/${encodeURIComponent(booking.paymentIntentId)}/status`;

        try {
          const verifyHeaders: Record<string, string> = {
            'X-Secret-Key': secretKey
          };

          const verifyRes = await fetch(checkUrl, {
            headers: verifyHeaders
          });

          if (verifyRes.ok) {
            const statusData: any = await verifyRes.json();
            const verification = verifyPayment(booking, statusData);

            if (verification.valid && verification.status === 'PAID') {
              const resData = statusData.responseData || statusData.data || statusData.payload || statusData;
              const paidAt = booking.paidAt || new Date().toISOString();
              const resolvedPaymentId = resData.id || resData.paymentId || resData.payment_id || booking.paymentIntentId;
              const nextStatus = (booking.status !== 'Confirmed' && booking.status !== 'Completed')
                ? 'Pending Confirmation'
                : booking.status;

              const bookingsCol = await getCollection<any>(COLLECTIONS.BOOKINGS);
              const atomicRes = await bookingsCol.updateOne(
                {
                  id: booking.id,
                  paymentStatus: { $not: /^paid$/i }
                },
                {
                  $set: {
                    paymentStatus: 'Paid',
                    status: nextStatus,
                    paidAt,
                    paymentId: resolvedPaymentId || undefined
                  }
                }
              );

              if (atomicRes.modifiedCount > 0) {
                booking.paymentStatus = 'Paid';
                booking.status = nextStatus;
                booking.paidAt = paidAt;
                booking.paymentId = resolvedPaymentId || booking.paymentId;
                try {
                  await paymentsRepo.updateByOrderId(booking.bookingCode || booking.id, {
                    paymentStatus: 'Paid',
                    paymentId: resolvedPaymentId || undefined,
                    paidAt,
                    rawCallbackPayload: statusData
                  });
                } catch (_) {}
                await shareToursRepo.recalculateBatchSeats();
                const pollPaidTarget = extractBookingInventoryTarget(booking);
                await pricingAvailabilityRepo.confirmHoldOnPaymentSuccess({
                  bookingId: booking.id,
                  productType: pollPaidTarget?.productType,
                  productId: pollPaidTarget?.productId,
                  departureDate: pollPaidTarget?.departureDate,
                  participantsCount: pollPaidTarget?.participantsCount,
                }).catch(() => {});
              } else {
                const refreshed = await bookingsRepo.getById(booking.id);
                if (refreshed) booking = refreshed;
              }
            } else if (verification.status === 'FAILED' || verification.status === 'EXPIRED') {
              const resData = statusData.responseData || statusData.data || statusData.payload || statusData;
              const remoteStatus = String(resData.status || resData.transaction_status || '').toUpperCase();
              if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(remoteStatus) || verification.status === 'EXPIRED') {
                const nextPayStatus = remoteStatus === 'EXPIRED' || verification.status === 'EXPIRED' ? 'Expired' : 'Failed';
                booking.paymentStatus = nextPayStatus;
                if (booking.status !== 'Confirmed' && booking.status !== 'Completed') {
                  booking.status = 'Cancelled';
                }
                await bookingsRepo.update(booking.id, {
                  paymentStatus: booking.paymentStatus,
                  status: booking.status
                });
                try {
                  await paymentsRepo.updateByOrderId(booking.bookingCode || booking.id, {
                    paymentStatus: nextPayStatus,
                    rawCallbackPayload: statusData
                  });
                } catch (_) {}
                await shareToursRepo.recalculateBatchSeats();
                const pollExpTarget = extractBookingInventoryTarget(booking);
                await pricingAvailabilityRepo.releaseHoldOrBookingSlot({
                  bookingId: booking.id,
                  reason: `ARTOPAY_STATUS_${nextPayStatus.toUpperCase()}`,
                  markAsExpired: nextPayStatus === 'Expired',
                  productType: pollExpTarget?.productType,
                  productId: pollExpTarget?.productId,
                  departureDate: pollExpTarget?.departureDate,
                }).catch(() => {});
              }
            }
          }
        } catch (vErr) {
          console.warn('[Server Status Check Warning]:', vErr);
        }
      }
    }

    return res.json({
      found: true,
      orderId: booking.bookingCode || booking.id,
      bookingCode: booking.bookingCode || booking.id,
      paymentStatus: booking.paymentStatus || 'Pending',
      orderStatus: booking.status || 'Pending',
      bookingStatus: booking.status || 'Pending',
      baseAmount: booking.baseAmount || booking.totalPriceIDR || booking.totalPrice || 0,
      discount: Math.max(0, Math.round(Number(
        booking.discount !== undefined && booking.discount !== null
          ? booking.discount
          : (booking.details?.verifiedDiscount ?? booking.details?.discountAmount ?? 0)
      ))),
      promoCode: booking.promoCode || booking.details?.promoCode || null,
      uniqueCode: booking.uniqueCode || 0,
      paymentAmount: booking.paymentAmount || (booking.uniqueCode ? ((booking.baseAmount || booking.totalPriceIDR || 0) + booking.uniqueCode) : (booking.totalPriceIDR || booking.totalPrice || 0)),
      finalPaymentAmount: booking.paymentAmount || (booking.uniqueCode ? ((booking.baseAmount || booking.totalPriceIDR || 0) + booking.uniqueCode) : (booking.totalPriceIDR || booking.totalPrice || 0)),
      paidAt: booking.paidAt || null,
      currency: 'IDR',
      canDownloadInvoice: booking.paymentStatus === 'Paid' && (booking.status === 'Confirmed' || booking.status === 'Completed'),
      canDownloadFinalSummary: booking.paymentStatus === 'Paid' && (booking.status === 'Confirmed' || booking.status === 'Completed')
    });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to retrieve payment status', details: error.message });
  }
});

// Direct PDF Download route with forced attachment header
app.get(['/download-booking-guide', '/api/download-booking-guide', '/download/booking-flow-pdf', '/api/download/booking-flow-pdf', '/download/panduan-booking.pdf'], (req, res) => {
  const filePath = path.join(PROJECT_ROOT, 'public', 'smart_journey_booking_flow_guide.pdf');
  if (fs.existsSync(filePath)) {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="Panduan_Alur_Pemesanan_Wisata_Smart_Journey.pdf"');
    return res.sendFile(filePath);
  }
  return res.status(404).send('PDF not found');
});

// -------------------------------------------------------------
// Guaranteed JSON 404 Catch-All for Unknown API / Payment Routes
// Ensures /api/* and /artopay/* NEVER fall back to index.html!
// -------------------------------------------------------------
app.all(['/api/*', '/artopay/*'], (req, res) => {
  res.status(404).json({
    error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    code: 'API_ROUTE_NOT_FOUND'
  });
});

// -------------------------------------------------------------
// Frontend Asset Handling (Vite / Static production / Serverless SEO)
// -------------------------------------------------------------

if (!isVercelRuntime()) {
  app.use(express.static(path.join(PROJECT_ROOT, 'public')));
} else {
  // On Vercel Serverless, static files are served directly from Edge CDN (/dist),
  // while /blog and /blog/:slug rewrites hit Express for dynamic SEO metadata & JSON-LD injection.
  const serverlessBlogSeoHandlers = createBlogSeoHandlers({
    projectRoot: PROJECT_ROOT,
  });
  app.get(['/blog', '/blog/'], serverlessBlogSeoHandlers.handleBlogIndex);
  app.get(['/blog/:slug', '/blog/:slug/'], serverlessBlogSeoHandlers.handleBlogDetail);
}

const globalInitCache = globalThis as unknown as {
  __smartJourneyAppReadyPromise?: Promise<void> | null;
};

/**
 * Idempotent backend initialization safe for both Vercel Serverless cold starts
 * and long-running Node servers (AI Studio Preview / Hostinger / local dev).
 * Never calls app.listen() or process.exit().
 */
export async function ensureAppReady(): Promise<void> {
  if (globalInitCache.__smartJourneyAppReadyPromise) {
    return globalInitCache.__smartJourneyAppReadyPromise;
  }

  const initPromise = (async () => {
    const isProd = isProductionRuntime();
    const vercel = isVercelRuntime();

    const ctx = await connectMongo();
    await ctx.db.command({ ping: 1 });
    console.log(
      `[Startup] SMART JOURNEY INITIALIZATION (env=${ctx.environment}, db=${ctx.dbName}, mode=${ctx.isInMemory ? 'in-memory' : 'mongodb-atlas'}, runtime=${vercel ? 'vercel-serverless' : 'node-server'})`
    );

    // Ensure idempotent indexes across all 21 collections
    await ensureMongoIndexes();

    // Automatically provision or sync Super Administrator credentials from ADMIN_EMAIL/ADMIN_PASSWORD
    // strictly inside the active environment's own database (isolated Production vs Preview).
    try {
      const adminSync = await credentialsRepo.syncAdminAccountFromEnv();
      console.log(`[Startup] ✅ Super Administrator account sync: ${adminSync.action}${adminSync.reason ? ` (${adminSync.reason})` : ''}`);
    } catch (syncErr: any) {
      console.error('[Startup] Super Administrator sync warning:', sanitizeMongoError(syncErr).message);
    }

    // On Vercel Production, DO NOT run automatic sample data seeders unless DB_AUTO_SEED=true
    if (vercel && isProd && process.env.DB_AUTO_SEED !== 'true') {
      console.log('[Startup] Vercel Production mode: skipping automatic initial seeding (DB_AUTO_SEED is disabled).');
      await logPersistenceDiagnostics();
      logArtoPayStartupConfig();
      return;
    }

    const articleSeedResult = await articlesRepo.seedInitialArticles(BLOG_POSTS);
    console.log(`[Startup] ✅ Articles Seed Result: ${articleSeedResult.seeded} new, ${articleSeedResult.skipped} existing (Total: ${articleSeedResult.total})`);

    const promoSeedCount = await promoCodesRepo.seedInitialPromos();
    console.log(`[Startup] ✅ Promo Codes Seeded: ${promoSeedCount} new`);

    await gatheringRepo.seedDefaultPackages();
    console.log('[Startup] ✅ Event Gathering Packages Verified/Seeded');

    const reviewSeedResult = await reviewsRepo.seedInitialReviews(REVIEWS);
    console.log(`[Startup] ✅ Customer Reviews Seed Result: ${reviewSeedResult.seeded} new, ${reviewSeedResult.skipped} existing (Total: ${reviewSeedResult.total})`);

    await syncAdminSessionsFromDB();
    await logPersistenceDiagnostics();
    logArtoPayStartupConfig();
    console.log(`[Startup] ✅ ${ctx.isInMemory ? 'In-Memory Preview Database' : 'MongoDB Atlas'} and Core State Ready for Traffic.`);
  })();

  globalInitCache.__smartJourneyAppReadyPromise = initPromise;

  try {
    await initPromise;
  } catch (err) {
    globalInitCache.__smartJourneyAppReadyPromise = null;
    throw err;
  }
}

async function startServer() {
  console.log(`[Startup] ==============================================================`);
  console.log(`[Startup] SMART JOURNEY SERVER INITIALIZATION (NODE_ENV: ${process.env.NODE_ENV || 'development'})`);
  console.log(`[Startup] ==============================================================`);

  try {
    await ensureAppReady();
  } catch (err: any) {
    const safeMsg = sanitizeMongoError(err).message;
    console.error('[Startup Warning] Could not initialize MongoDB Atlas state:', safeMsg);
    if (isVercelRuntime() && getAppEnvironment() === 'production') {
      console.error('[Startup Fatal] Production server initialization failed. Process exiting with code 1.');
      process.exit(1);
    }
    console.warn(
      '[Startup Warning] Continuing so UI loads. Configure STORAGE_MONGODB_URI or MONGODB_URI for persistent database storage.'
    );
  }

  if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test') {
    // Development Mode: Use Vite Dev Server Middleware
    console.log('Running in Development mode. Mounting Vite Dev Server Middleware...');

    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
        },
        appType: 'spa',
      });

      // Intercept /@vite/client before Vite middleware to eliminate HMR WebSocket connection attempts in AI Studio preview
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`
const sheetsMap = new Map();
const cspNonce = typeof document !== 'undefined' ? document.querySelector('meta[property=csp-nonce]')?.nonce : undefined;
let lastInsertedStyle;

export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (cspNonce) {
      style.setAttribute("nonce", cspNonce);
    }
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = void 0;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}

class HMRContext {
  constructor(ownerPath) {
    this.ownerPath = ownerPath;
    this.data = {};
  }
  accept(deps, cb) {
    if (typeof deps === 'function' && !cb) {
      deps();
    }
  }
  acceptExports() {}
  dispose() {}
  prune() {}
  decline() {}
  invalidate() {}
  on() {}
  send() {}
}

export function createHotContext(ownerPath) {
  return new HMRContext(ownerPath);
}

export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}

const { HTMLElement = class {} } = globalThis;
export class ErrorOverlay extends HTMLElement {}
export default {};
`);
      });

      const blogSeoHandlers = createBlogSeoHandlers({
        projectRoot: PROJECT_ROOT,
        getViteServer: () => vite,
      });

      const staticSeoHandlers = createStaticPagesSeoHandlers({
        projectRoot: PROJECT_ROOT,
        getViteServer: () => vite,
      });

      // Server-Side Blog SEO Handlers (intercept before Vite HTML fallback)
      app.get(['/blog', '/blog/'], blogSeoHandlers.handleBlogIndex);
      app.get(['/blog/:slug', '/blog/:slug/'], blogSeoHandlers.handleBlogDetail);

      // Server-Side Static Pages SEO Handlers (intercept before Vite HTML fallback)
      app.get(SUPPORTED_STATIC_PAGE_PATHS, staticSeoHandlers.handleStaticPage);

      app.use(vite.middlewares);
    } catch (err) {
      console.error('Failed to create Vite server middleware:', err);
    }
  } else {
    // Production Mode: Serve Compiled Frontend Assets from /dist
    console.log('Running in Production mode. Serving static assets from /dist...');

    const distPath = path.join(PROJECT_ROOT, 'dist');
    const assetsPath = path.join(distPath, 'assets');

    // 1. Serve Vite hashed assets with 1-year immutable caching
    // Files inside /assets/ contain unique content hashes generated by Vite
    app.use(
      '/assets',
      express.static(assetsPath, {
        maxAge: '1y',
        immutable: true,
        index: false,
      })
    );

    // CRITICAL FIX FOR STALE DEPLOYMENT CHUNKS:
    // Any request to /assets/* that misses dist/assets MUST return 404, NOT fall through to index.html!
    // Returning index.html for a missing JS chunk causes SyntaxError: Unexpected token '<'
    // which breaks dynamic import recovery and causes a blank white screen.
    app.use('/assets', (_req, res) => {
      res.status(404).type('text/plain').send('Asset chunk not found (version updated)');
    });

    // 2. Serve other root-level static files (favicon.ico, robots.txt, sitemap.xml, manifest.json, etc.)
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          // If index.html is ever served statically, force strict revalidation
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          }
        },
      })
    );

    // CRITICAL: Missing static assets with extensions must return 404, NEVER index.html!
    app.all(/\.(js|mjs|css|map|json|png|jpg|jpeg|gif|svg|ico|webp|woff|woff2|ttf|eot)$/, (_req, res) => {
      res.status(404).type('text/plain').send('Resource not found');
    });

    const blogSeoHandlers = createBlogSeoHandlers({
      projectRoot: PROJECT_ROOT,
    });

    const staticSeoHandlers = createStaticPagesSeoHandlers({
      projectRoot: PROJECT_ROOT,
    });

    // Server-Side Blog SEO Handlers (intercept before catch-all SPA fallback)
    app.get(['/blog', '/blog/'], blogSeoHandlers.handleBlogIndex);
    app.get(['/blog/:slug', '/blog/:slug/'], blogSeoHandlers.handleBlogDetail);

    // Server-Side Static Pages SEO Handlers
    app.get(SUPPORTED_STATIC_PAGE_PATHS, staticSeoHandlers.handleStaticPage);

    // 3. SPA Route Fallback: Serve index.html with NO-CACHE headers so client always gets current chunk manifests
    app.get('*', staticSeoHandlers.handleCatchAll);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[SmartJourney Fullstack Engine] Server listening on http://0.0.0.0:${PORT}`);
  });
}

// Never bind a TCP listener when imported as a Vercel Serverless Function
if (!isVercelRuntime()) {
  startServer();
}

export default app;
