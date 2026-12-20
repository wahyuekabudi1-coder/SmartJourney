// ==============================================================================
// SMART JOURNEY — IDEMPOTENT LEGACY -> MONGODB ATLAS MIGRATION SCRIPT
// Zero SQL driver dependency. Reads exported JSON snapshot:
//   - data/legacy_sqlite_export.json (exported from data/smartjourney.sqlite)
//   - data/db.json (legacy JSON datastore)
//   - or custom --file=/path/to/export.json
//
// Strict Environment Isolation & Selective Migration Guards:
//   --target=preview     -> smartjourney_preview ONLY
//   --target=production  -> smartjourney_production ONLY (requires --confirm-production)
//   --only=tours         -> comma-separated collection allowlist (never reads unselected collections)
//   --ids=id1,id2        -> comma-separated exact document ID allowlist (requires --only)
//   --dry-run            -> validates source, transforms & prints counts without writing
//
// Usage:
//   npm run migrate:mongo -- --source=sqlite-export --target=production --only=tours --ids=tour-ts-one-day-amazing-sunrise-promo-bromo --dry-run
//   npm run migrate:mongo -- --source=sqlite-export --target=production --only=tours --ids=tour-ts-one-day-amazing-sunrise-promo-bromo --confirm-production
//   npm run migrate:mongo -- --source=sqlite-export --target=preview --dry-run
// ==============================================================================

import fs from 'fs';
import path from 'path';
import { MongoClient } from 'mongodb';
import { COLLECTIONS } from '../collections';
import { MONGODB_DATABASE_NAMES, redactMongoSecrets } from '../../env';
import { REQUIRED_MONGO_INDEXES } from '../indexes';

type TargetEnv = 'preview' | 'production';
type SourceKind = 'sqlite-export' | 'db-json';

type MappedCollection = { keyFields: string[]; docs: any[] };

const FORBIDDEN_PRODUCTION_COLLECTIONS = new Set<string>([
  COLLECTIONS.BOOKINGS,
  COLLECTIONS.PAYMENTS,
  COLLECTIONS.INVOICES,
  COLLECTIONS.ADMIN_SESSIONS,
  COLLECTIONS.ADMIN_DRAFTS,
  COLLECTIONS.SYSTEM_META,
]);

const KNOWN_COLLECTIONS = new Set<string>(Object.values(COLLECTIONS));

const TEST_ID_PATTERN = /(^|[-_])(test|dummy|mock|fixture)([-_]|$)|^tour-archived-security-test$/i;
const TEST_TEXT_PATTERN =
  /MODIFIED PACKAGE TITLE|ALTERED MASTER CATALOG TITLE|Archived Security Test Tour|@example\.com/i;

function parseArgs(argv: string[]) {
  const args: Record<string, string | boolean> = {};
  for (const raw of argv) {
    if (raw.startsWith('--')) {
      const body = raw.slice(2);
      const eqIdx = body.indexOf('=');
      if (eqIdx === -1) {
        args[body] = true;
      } else {
        const k = body.slice(0, eqIdx);
        const v = body.slice(eqIdx + 1);
        args[k] = v;
      }
    }
  }
  return args;
}

function parseCsvList(val: string | boolean | undefined): string[] {
  if (typeof val !== 'string') return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of val.split(',')) {
    const clean = part.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function isLikelyTestRecord(doc: Record<string, any>): boolean {
  const idStr = String(doc.id ?? '');
  if (idStr && TEST_ID_PATTERN.test(idStr)) return true;
  const textFields = [doc.name, doc.title, doc.email, doc.customerEmail, doc.description];
  for (const field of textFields) {
    if (typeof field === 'string' && TEST_TEXT_PATTERN.test(field)) return true;
  }
  return false;
}

function safeJsonParse<T = any>(val: any, fallback: T): T {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val !== 'string') return val as T;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

function toBool(val: any): boolean {
  return val === true || val === 1 || val === '1' || val === 'true';
}

function toNum(val: any, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function parseDiscount(val: any): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  if (typeof val === 'string') {
    const parsed = safeJsonParse<any>(val, null);
    if (typeof parsed === 'number' && Number.isFinite(parsed)) return parsed;
    if (parsed && typeof parsed.discount === 'number') return parsed.discount;
    if (parsed && typeof parsed.amount === 'number') return parsed.amount;
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }
  if (typeof val === 'object') {
    if (typeof val.discount === 'number') return val.discount;
    if (typeof val.amount === 'number') return val.amount;
  }
  return 0;
}

// ==============================================================================
// SNAKE_CASE SQL EXPORT ROW -> CANONICAL MONGODB DOCUMENT MAPPERS
// When onlyCollections is provided, unselected tables are NEVER read or mapped.
// ==============================================================================
function mapSqliteSnapshotToCollections(
  snapshot: Record<string, any[]>,
  onlyCollections?: Set<string>
): Record<string, MappedCollection> {
  const shouldInclude = (col: string): boolean => !onlyCollections || onlyCollections.has(col);
  const rowsOf = (name: string): any[] => (Array.isArray(snapshot[name]) ? snapshot[name] : []);
  const result: Record<string, MappedCollection> = {};

  if (shouldInclude(COLLECTIONS.TOURS)) {
    result[COLLECTIONS.TOURS] = {
      keyFields: ['id'],
      docs: rowsOf('tours').map((r) => ({
        id: r.id,
        slug: r.slug || r.id,
        name: r.name || '',
        description: r.description || '',
        category: r.category || 'Private Tour',
        subcategory: r.subcategory || undefined,
        days: toNum(r.days, 1),
        nights: toNum(r.nights, 0),
        duration: r.duration || `${r.days || 1}D`,
        startingPrice: toNum(r.starting_price_usd ?? r.wna_price, 0),
        startingPriceIDR: toNum(r.starting_price_idr ?? r.wni_price, 0),
        wniPrice: toNum(r.wni_price ?? r.starting_price_idr, 0),
        wnaPrice: toNum(r.wna_price ?? r.starting_price_usd, 0),
        wnaPriceIDR: toNum(r.wna_price_idr, 0) > 0 ? toNum(r.wna_price_idr, 0) : undefined,
        rating: toNum(r.rating, 5.0),
        reviewCount: toNum(r.review_count, 0),
        image: r.image || '',
        gallery: safeJsonParse<string[]>(r.gallery, []),
        highlights: safeJsonParse<string[]>(r.highlights, []),
        itinerary: safeJsonParse<any[]>(r.itinerary, []),
        includes: safeJsonParse<string[]>(r.includes, []),
        excludes: safeJsonParse<string[]>(r.excludes, []),
        facilities: safeJsonParse<string[]>(r.facilities, []),
        whatToBring: safeJsonParse<string[]>(r.what_to_bring, []),
        pickupLocation: r.pickup_location || undefined,
        departureInfo: r.departure_info || undefined,
        additionalInfo: r.additional_info || undefined,
        bookingInfo: r.booking_info || undefined,
        faq: safeJsonParse<any[]>(r.faq, []),
        pricingConfig: safeJsonParse<any>(r.pricing_config, null),
        status: r.status || 'published',
        isDeleted: toBool(r.is_deleted),
        isArchived: toBool(r.is_archived),
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.SHARE_TOURS)) {
    result[COLLECTIONS.SHARE_TOURS] = {
      keyFields: ['id'],
      docs: rowsOf('share_tours').map((r) => ({
        id: r.id,
        title: r.title || '',
        slug: r.slug || r.id,
        location: r.location || '',
        category: r.category || 'Open Trip',
        subcategory: r.subcategory || undefined,
        duration: r.duration || '1D',
        days: toNum(r.days, 1),
        nights: toNum(r.nights, 0),
        description: r.description || '',
        coverImage: r.cover_image || '',
        gallery: safeJsonParse<string[]>(r.gallery, []),
        highlight: safeJsonParse<string[]>(r.highlight, r.highlight ? [r.highlight] : []),
        included: safeJsonParse<string[]>(r.included, []),
        excluded: safeJsonParse<string[]>(r.excluded, []),
        facilities: safeJsonParse<string[]>(r.facilities, []),
        pickupLocation: r.pickup_location || undefined,
        departureInfo: r.departure_info || undefined,
        additionalInfo: r.additional_info || undefined,
        bookingInfo: r.booking_info || undefined,
        pricingConfig: safeJsonParse<any>(r.pricing_config, null),
        faq: safeJsonParse<any[]>(r.faq, []),
        status: r.status || 'published',
        startingPrice: toNum(r.starting_price_usd, 0),
        price: toNum(r.starting_price_idr, 0),
        startingPriceIDR: toNum(r.starting_price_idr, 0),
        wniPrice: toNum(r.starting_price_idr, 0),
        wnaPrice: toNum(r.starting_price_usd, 0),
        wnaPriceIDR: toNum(r.wna_price_idr, 0) > 0 ? toNum(r.wna_price_idr, 0) : undefined,
        itinerary: safeJsonParse<any[]>(r.itinerary, []),
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.BATCHES)) {
    result[COLLECTIONS.BATCHES] = {
      keyFields: ['id'],
      docs: rowsOf('batches').map((r) => ({
        id: r.id,
        tripId: r.trip_id,
        departureDate: r.departure_date || '',
        quota: toNum(r.quota, 10),
        availableSeats: toNum(r.available_seats, 0),
        price: toNum(r.price, 0),
        wnaPriceIDR: toNum(r.wna_price_idr, 0) > 0 ? toNum(r.wna_price_idr, 0) : undefined,
        status: r.status || 'open',
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.BOOKINGS)) {
    result[COLLECTIONS.BOOKINGS] = {
      keyFields: ['id'],
      docs: rowsOf('bookings').map((r) => ({
        id: r.id,
        bookingCode: r.booking_code,
        serviceType: r.service_type || 'tour',
        serviceId: r.service_id || undefined,
        serviceName: r.service_name || undefined,
        bookingType: r.booking_type || undefined,
        tourBookingType: r.tour_booking_type || undefined,
        departureDate: r.departure_date || undefined,
        fullName: r.full_name || r.customer_name || 'Customer',
        customerName: r.customer_name || r.full_name || 'Customer',
        email: r.email || r.customer_email || '',
        customerEmail: r.customer_email || r.email || '',
        phone: r.phone || r.customer_phone || '',
        customerPhone: r.customer_phone || r.phone || '',
        participantsCount: toNum(r.participants_count, 1),
        participantsNames: safeJsonParse<string[]>(r.participants_names, []),
        proofOfPayment: r.proof_of_payment || undefined,
        status: r.status === 'Pending' ? 'Pending Payment' : r.status || 'Pending Payment',
        paymentStatus:
          r.payment_status === 'Pending Payment' || r.payment_status === 'Unpaid'
            ? 'Pending'
            : r.payment_status || 'Pending',
        totalPrice: toNum(r.total_price, 0),
        totalPriceIDR: toNum(r.total_price_idr, 0),
        baseAmount: toNum(r.base_amount, 0),
        uniqueCode: toNum(r.unique_code, 0),
        paymentAmount: toNum(r.payment_amount, 0),
        currency: r.currency || 'IDR',
        createdAt: r.created_at || new Date().toISOString(),
        details: safeJsonParse<any>(r.details, {}),
        tourSnapshot: safeJsonParse<any>(r.tour_snapshot, {}),
        discount: parseDiscount(r.discount),
        promoCode: r.promo_code || undefined,
        adminNotes: r.admin_notes || undefined,
        paidAt: r.paid_at || undefined,
        paymentId: r.payment_id || undefined,
        paymentIntentId: r.payment_intent_id || undefined,
        checkoutUrl: r.checkout_url || undefined,
        confirmedAt: r.confirmed_at || undefined,
        rejectReason: r.reject_reason || undefined,
        verificationHash: r.verification_hash || undefined,
        gatheringRequestId: r.gathering_request_id || undefined,
        gatheringQuotationId: r.gathering_quotation_id || undefined,
        gatheringQuotationVersion:
          r.gathering_quotation_version != null ? toNum(r.gathering_quotation_version) : undefined,
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.PAYMENTS)) {
    result[COLLECTIONS.PAYMENTS] = {
      keyFields: ['id'],
      docs: rowsOf('payments').map((r) => ({
        id: r.id,
        bookingId: r.booking_id || '',
        orderId: r.order_id || '',
        paymentId: r.payment_id || undefined,
        gateway: r.gateway || 'artopay',
        baseAmount: toNum(r.base_amount, 0),
        uniqueCode: toNum(r.unique_code, 0),
        paymentAmount: toNum(r.payment_amount, 0),
        paymentMethod: r.payment_method || undefined,
        paymentStatus: r.payment_status || 'Pending',
        rawPayload: safeJsonParse<any>(r.raw_payload, undefined),
        paidAt: r.paid_at || undefined,
        createdAt: r.created_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.INVOICES)) {
    result[COLLECTIONS.INVOICES] = {
      keyFields: ['invoiceNumber'],
      docs: rowsOf('invoices').map((r) => ({
        id: r.id,
        bookingId: r.booking_id || '',
        invoiceNumber: r.invoice_number,
        amount: toNum(r.amount, 0),
        currency: r.currency || 'IDR',
        status: r.status || 'UNPAID',
        customerName: r.customer_name || undefined,
        customerEmail: r.customer_email || undefined,
        serviceSummary: r.service_summary || undefined,
        createdAt: r.created_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.ADMIN_SESSIONS)) {
    result[COLLECTIONS.ADMIN_SESSIONS] = {
      keyFields: ['token'],
      docs: rowsOf('admin_sessions').map((r) => ({
        token: r.token,
        email: r.email || 'admin',
        role: r.role || 'superadmin',
        expiresAt: r.expires_at,
        createdAt: r.created_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.ADMIN_DRAFTS)) {
    result[COLLECTIONS.ADMIN_DRAFTS] = {
      keyFields: ['draftKey'],
      docs: rowsOf('admin_drafts').map((r) => ({
        draftKey: r.draft_key,
        title: r.title || r.draft_key,
        content: safeJsonParse<any>(r.content, {}),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.SCHEDULES)) {
    result[COLLECTIONS.SCHEDULES] = {
      keyFields: ['id'],
      docs: rowsOf('schedules').map((r) => ({
        id: r.id,
        name: r.name || '',
        category: r.category || 'General',
        startDate: r.start_date || '',
        endDate: r.end_date || '',
        slots: toNum(r.slots, 0),
        notes: r.notes || '',
        createdAt: r.created_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.REVIEWS)) {
    result[COLLECTIONS.REVIEWS] = {
      keyFields: ['id'],
      docs: rowsOf('reviews').map((r) => ({
        id: r.id,
        name: r.name || 'Anonymous',
        rating: toNum(r.rating, 5),
        comment: r.comment || '',
        text: r.comment || '',
        date: r.date || '',
        service: r.service || 'tour',
        serviceType: r.service || 'tour',
        serviceId: r.service_id || undefined,
        serviceName: r.service_name || undefined,
        bookingCode: r.booking_code || undefined,
        country: r.country || 'Indonesia',
        status: r.status || 'pending',
        createdAt: r.created_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.SERVICE_LIMITS)) {
    result[COLLECTIONS.SERVICE_LIMITS] = {
      keyFields: ['serviceType'],
      docs: rowsOf('service_limits').map((r) => ({
        serviceType: r.service_type,
        dailyLimit: toNum(r.daily_limit, 0),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.TRANSPORT_DATA)) {
    result[COLLECTIONS.TRANSPORT_DATA] = {
      keyFields: ['category'],
      docs: rowsOf('transport_data').map((r) => ({
        category: r.category,
        data: safeJsonParse<any>(r.data, {}),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.SYSTEM_META)) {
    result[COLLECTIONS.SYSTEM_META] = {
      keyFields: ['metaKey'],
      docs: rowsOf('system_meta').map((r) => ({
        metaKey: r.meta_key,
        metaValue: r.meta_value,
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.OPERATIONAL_ASSIGNMENTS)) {
    result[COLLECTIONS.OPERATIONAL_ASSIGNMENTS] = {
      keyFields: ['id'],
      docs: rowsOf('operational_assignments').map((r) => ({
        id: r.id,
        bookingId: r.booking_id,
        bookingCode: r.booking_code,
        vehicleName: r.vehicle_name || '',
        plateNumber: r.plate_number || '',
        driverName: r.driver_name || '',
        driverPhone: r.driver_phone || '',
        guideName: r.guide_name || null,
        guidePhone: r.guide_phone || null,
        status: r.status || 'Ready',
        note: r.note || '',
        assignedAt: r.assigned_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.ARTICLES)) {
    result[COLLECTIONS.ARTICLES] = {
      keyFields: ['slug'],
      docs: rowsOf('articles').map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.title,
        seoTitle: r.seo_title || r.title,
        seoDescription: r.seo_description || r.excerpt || '',
        category: r.category || 'Travel Guide',
        destination: r.destination || 'Indonesia',
        excerpt: r.excerpt || '',
        image: r.image || '',
        readTime: r.read_time || '5 Min Read',
        date: r.date || '',
        author: r.author || 'SmartJourney Editorial Team',
        keywords: safeJsonParse<string[]>(r.keywords, []),
        featured: toBool(r.featured),
        heroImagePrompt: r.hero_image_prompt || '',
        featuredImageAltText: r.featured_image_alt_text || '',
        introduction: r.introduction || '',
        history: r.history || '',
        whyVisit: r.why_visit || '',
        bestTimeToVisit: r.best_time_to_visit || '',
        topAttractions: r.top_attractions || '',
        bestActivities: r.best_activities || '',
        travelTips: r.travel_tips || '',
        weather: r.weather || '',
        transportation: r.transportation || '',
        nearbyAttractions: r.nearby_attractions || '',
        foodToTry: r.food_to_try || '',
        localCulture: r.local_culture || '',
        suggestedItinerary: r.suggested_itinerary || '',
        faq: safeJsonParse<any[]>(r.faq, []),
        conclusion: r.conclusion || '',
        callToAction: r.call_to_action || '',
        gallery: safeJsonParse<string[]>(r.gallery, []),
        seoRequirements: safeJsonParse<any>(r.seo_requirements, null),
        content: safeJsonParse<any[]>(r.content, []),
        status: r.status || 'published',
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.PROMO_CODES)) {
    result[COLLECTIONS.PROMO_CODES] = {
      keyFields: ['code'],
      docs: rowsOf('promo_codes').map((r) => ({
        id: r.id,
        code: String(r.code || '').trim().toUpperCase().replace(/\s+/g, ''),
        discountType:
          r.discount_type === 'percentage' || r.discount_type === 'Percentage' ? 'percentage' : 'fixed',
        discountValue: toNum(r.discount_value, 0),
        minSpendIDR: toNum(r.min_spend_idr, 0),
        maxDiscount: r.max_discount != null ? toNum(r.max_discount, 0) : null,
        validUntil: r.valid_until || '',
        maxUsage: r.max_usage != null ? toNum(r.max_usage, 0) : null,
        usageCount: toNum(r.usage_count, 0),
        isActive: toBool(r.is_active),
        description: r.description || '',
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.EVENT_GATHERING_PACKAGES)) {
    result[COLLECTIONS.EVENT_GATHERING_PACKAGES] = {
      keyFields: ['id'],
      docs: rowsOf('event_gathering_packages').map((r) => ({
        id: r.id,
        title: r.title,
        name: r.title,
        slug: r.slug,
        destination: r.destination || '',
        duration: r.duration || '2 Days 1 Night',
        image: r.image || '/bromo.png',
        featuredImage: r.image || '/bromo.png',
        gallery: safeJsonParse<string[]>(r.gallery, []),
        description: r.description || '',
        itinerary: safeJsonParse<any[]>(r.itinerary, []),
        included: safeJsonParse<string[]>(r.included, []),
        excluded: safeJsonParse<string[]>(r.excluded, []),
        facilities: safeJsonParse<string[]>(r.facilities, []),
        notes: r.notes || '',
        faq: safeJsonParse<any[]>(r.faq, []),
        price60Pax: toNum(r.price_60_pax, 0),
        price70Pax: toNum(r.price_70_pax, 0),
        price80Pax: toNum(r.price_80_pax, 0),
        price90Pax: toNum(r.price_90_pax, 0),
        price90PlusText: r.price_90_plus_text || 'Hubungi Admin',
        isPublished: toBool(r.is_published),
        isArchived: toBool(r.is_archived),
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.EVENT_GATHERING_REQUESTS)) {
    result[COLLECTIONS.EVENT_GATHERING_REQUESTS] = {
      keyFields: ['id'],
      docs: rowsOf('event_gathering_requests').map((r) => ({
        id: r.id,
        packageId: r.package_id || '',
        packageName: r.package_name || '',
        duration: r.duration || undefined,
        customerName: r.customer_name || 'PIC',
        companyName: r.company_name || '-',
        whatsapp: r.whatsapp || '',
        email: r.email || '',
        estimatedParticipants: String(r.estimated_participants || '60'),
        requestedDate: r.requested_date || '',
        notes: r.notes || undefined,
        status: r.status || 'REQUESTED',
        secureToken: r.secure_token || '',
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.EVENT_GATHERING_QUOTATIONS)) {
    result[COLLECTIONS.EVENT_GATHERING_QUOTATIONS] = {
      keyFields: ['id'],
      docs: rowsOf('event_gathering_quotations').map((r) => ({
        id: r.id,
        quotationNumber: r.quotation_number,
        requestId: r.request_id || '',
        packageId: r.package_id || '',
        customerName: r.customer_name || 'PIC',
        companyName: r.company_name || '-',
        whatsapp: r.whatsapp || '',
        email: r.email || '',
        eventDate: r.event_date || '',
        participantCount: toNum(r.participant_count, 60),
        validUntil: r.valid_until || '',
        currentVersion: toNum(r.current_version, 1),
        status: r.status || 'PROPOSAL_SENT',
        subtotal: toNum(r.subtotal, 0),
        discount: toNum(r.discount, 0),
        additionalCost: toNum(r.additional_cost, 0),
        grandTotal: toNum(r.grand_total, 0),
        currency: r.currency || 'IDR',
        bookingId: r.booking_id || undefined,
        packageSnapshot: safeJsonParse<any>(r.package_snapshot, null),
        secureToken: r.secure_token || undefined,
        terms: safeJsonParse<string[]>(r.terms, []),
        notes: r.notes || '',
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.EVENT_GATHERING_QUOTATION_VERSIONS)) {
    result[COLLECTIONS.EVENT_GATHERING_QUOTATION_VERSIONS] = {
      keyFields: ['id'],
      docs: rowsOf('event_gathering_quotation_versions').map((r) => ({
        id: r.id,
        quotationId: r.quotation_id,
        versionNumber: toNum(r.version_number, 1),
        itinerary: safeJsonParse<any[]>(r.itinerary, []),
        included: safeJsonParse<string[]>(r.included, []),
        excluded: safeJsonParse<string[]>(r.excluded, []),
        notes: r.notes || '',
        lineItems: safeJsonParse<any[]>(r.line_items, []),
        subtotal: toNum(r.subtotal, 0),
        discount: toNum(r.discount, 0),
        additionalCost: toNum(r.additional_cost, 0),
        grandTotal: toNum(r.grand_total, 0),
        packageSnapshot: safeJsonParse<any>(r.package_snapshot, null),
        revisionNotes: r.revision_notes || undefined,
        createdBy: r.created_by || 'admin',
        createdAt: r.created_at || new Date().toISOString(),
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.SERVICE_PRICING_CONFIGS)) {
    result[COLLECTIONS.SERVICE_PRICING_CONFIGS] = {
      keyFields: ['id'],
      docs: rowsOf('service_pricing_configs').map((r) => ({
        id: r.id,
        serviceType: r.service_type,
        serviceId: r.service_id,
        serviceName: r.service_name || '',
        pricingConfig: safeJsonParse<any>(r.pricing_config, {}),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    };
  }

  return result;
}

function mapDbJsonToCollections(
  data: any,
  onlyCollections?: Set<string>
): Record<string, MappedCollection> {
  const shouldInclude = (col: string): boolean => !onlyCollections || onlyCollections.has(col);
  const now = new Date().toISOString();
  const result: Record<string, MappedCollection> = {};

  if (shouldInclude(COLLECTIONS.TOURS)) {
    const mainTours = Array.isArray(data.mainTours) ? data.mainTours : [];
    result[COLLECTIONS.TOURS] = {
      keyFields: ['id'],
      docs: mainTours.map((t: any) => ({
        ...t,
        id: t.id,
        slug: t.slug || t.id,
        status: t.status || 'published',
        isDeleted: toBool(t.isDeleted),
        isArchived: toBool(t.isArchived || t.status === 'archived'),
        createdAt: t.createdAt || now,
        updatedAt: t.updatedAt || now,
      })),
    };
  }

  if (shouldInclude(COLLECTIONS.BOOKINGS)) {
    result[COLLECTIONS.BOOKINGS] = {
      keyFields: ['id'],
      docs: Array.isArray(data.bookings) ? data.bookings : [],
    };
  }

  if (shouldInclude(COLLECTIONS.REVIEWS)) {
    result[COLLECTIONS.REVIEWS] = {
      keyFields: ['id'],
      docs: Array.isArray(data.reviews) ? data.reviews : [],
    };
  }

  if (shouldInclude(COLLECTIONS.SCHEDULES)) {
    result[COLLECTIONS.SCHEDULES] = {
      keyFields: ['id'],
      docs: Array.isArray(data.schedules) ? data.schedules : [],
    };
  }

  if (shouldInclude(COLLECTIONS.TRANSPORT_DATA)) {
    const transportDocs: any[] = [];
    if (data.rentals) transportDocs.push({ category: 'rentals', data: data.rentals, updatedAt: now });
    if (data.airportTransfers)
      transportDocs.push({ category: 'airportTransfers', data: data.airportTransfers, updatedAt: now });
    if (data.taxiServices)
      transportDocs.push({ category: 'taxiServices', data: data.taxiServices, updatedAt: now });
    result[COLLECTIONS.TRANSPORT_DATA] = { keyFields: ['category'], docs: transportDocs };
  }

  if (shouldInclude(COLLECTIONS.SERVICE_LIMITS)) {
    const limitDocs: any[] = [];
    if (data.serviceLimits && typeof data.serviceLimits === 'object') {
      for (const [serviceType, dailyLimit] of Object.entries(data.serviceLimits)) {
        limitDocs.push({ serviceType, dailyLimit: toNum(dailyLimit, 0), updatedAt: now });
      }
    }
    result[COLLECTIONS.SERVICE_LIMITS] = { keyFields: ['serviceType'], docs: limitDocs };
  }

  return result;
}

function summarizeDoc(colName: string, doc: Record<string, any>) {
  if (colName === COLLECTIONS.TOURS) {
    return {
      id: doc.id,
      slug: doc.slug,
      name: doc.name,
      category: doc.category,
      subcategory: doc.subcategory || null,
      status: doc.status,
      isDeleted: Boolean(doc.isDeleted),
      isArchived: Boolean(doc.isArchived),
      wniPrice: doc.wniPrice,
      startingPriceIDR: doc.startingPriceIDR,
      wnaPriceIDR: doc.wnaPriceIDR ?? null,
      wnaPrice: doc.wnaPrice,
      startingPrice: doc.startingPrice,
      duration: doc.duration,
      days: doc.days,
      nights: doc.nights,
      hasImage: Boolean(doc.image),
      galleryCount: Array.isArray(doc.gallery) ? doc.gallery.length : 0,
      highlightsCount: Array.isArray(doc.highlights) ? doc.highlights.length : 0,
      itineraryCount: Array.isArray(doc.itinerary) ? doc.itinerary.length : 0,
      includesCount: Array.isArray(doc.includes) ? doc.includes.length : 0,
      excludesCount: Array.isArray(doc.excludes) ? doc.excludes.length : 0,
      hasPricingConfig: Boolean(doc.pricingConfig),
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }
  return {
    id: doc.id ?? doc.code ?? doc.slug ?? doc.serviceType ?? doc.category ?? null,
    status: doc.status ?? null,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const target = String(args.target || '').trim().toLowerCase() as TargetEnv;
  const source = String(args.source || 'sqlite-export').trim().toLowerCase() as SourceKind;
  const dryRun = Boolean(args['dry-run']);
  const confirmProduction = Boolean(args['confirm-production']);
  const onlyList = parseCsvList(args.only);
  const idList = parseCsvList(args.ids);

  if (target !== 'preview' && target !== 'production') {
    throw new Error('Wajib menentukan --target=preview atau --target=production');
  }
  if (source !== 'sqlite-export' && source !== 'db-json') {
    throw new Error(`Sumber tidak dikenal: "${source}". Gunakan --source=sqlite-export atau --source=db-json`);
  }
  if (target === 'production' && !confirmProduction && !dryRun) {
    throw new Error(
      'Guard aktif: migrasi ke smartjourney_production wajib menyertakan flag --confirm-production'
    );
  }

  // Validate --only collections
  for (const col of onlyList) {
    if (!KNOWN_COLLECTIONS.has(col)) {
      throw new Error(`Koleksi pada --only tidak dikenal: "${col}"`);
    }
    if (target === 'production' && FORBIDDEN_PRODUCTION_COLLECTIONS.has(col)) {
      throw new Error(
        `Safety Guard: koleksi "${col}" dilarang dimigrasikan ke smartjourney_production melalui skrip migrasi legacy.`
      );
    }
  }

  // Require explicit --only when targeting production (prevents accidental full 21-table copy of Preview/test data)
  if (target === 'production' && onlyList.length === 0) {
    throw new Error(
      'Safety Guard: migrasi ke smartjourney_production wajib menggunakan --only=<koleksi> agar tidak menyalin bookings/payments/invoices/sessions/system_meta/data test secara tidak sengaja.'
    );
  }

  // Validate --ids usage
  if (idList.length > 0 && onlyList.length === 0) {
    throw new Error('Flag --ids wajib disertai flag --only=<koleksi>.');
  }

  const onlySet = onlyList.length > 0 ? new Set<string>(onlyList) : undefined;
  const allowedIdSet = idList.length > 0 ? new Set<string>(idList) : undefined;

  const targetDbName = MONGODB_DATABASE_NAMES[target];
  const configuredDbName = (process.env.MONGODB_DB_NAME || '').trim();
  if (!dryRun && configuredDbName && configuredDbName !== targetDbName) {
    throw new Error(
      `Isolation Guard: MONGODB_DB_NAME="${configuredDbName}" tidak sesuai dengan target "${targetDbName}"`
    );
  }

  const defaultFile =
    source === 'db-json'
      ? path.resolve(process.cwd(), 'data', 'db.json')
      : path.resolve(process.cwd(), 'data', 'legacy_sqlite_export.json');
  const filePath = args.file ? path.resolve(process.cwd(), String(args.file)) : defaultFile;

  if (!fs.existsSync(filePath)) {
    throw new Error(`File sumber migrasi tidak ditemukan: ${filePath}`);
  }

  const rawJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const mapped =
    source === 'db-json'
      ? mapDbJsonToCollections(rawJson, onlySet)
      : mapSqliteSnapshotToCollections(rawJson.tables || rawJson, onlySet);

  // Apply strict --ids filtering and track exact selection audit metrics
  const matchedIds = new Set<string>();
  let totalSelected = 0;
  let testRecordsSelected = 0;
  const previewRecordsSelected = 0; // Production-forbidden/preview auth collections are strictly blocked above

  for (const [colName, payload] of Object.entries(mapped)) {
    if (allowedIdSet) {
      const filteredDocs = payload.docs.filter((doc) => {
        const docId = typeof doc.id === 'string' ? doc.id.trim() : '';
        if (!docId || !allowedIdSet.has(docId)) return false;
        if (matchedIds.has(docId)) {
          throw new Error(
            `Duplicate Guard: ID "${docId}" muncul lebih dari sekali di sumber pada koleksi "${colName}". Proses dibatalkan.`
          );
        }
        matchedIds.add(docId);
        return true;
      });
      payload.docs = filteredDocs;
    }

    for (const doc of payload.docs) {
      if (isLikelyTestRecord(doc)) {
        testRecordsSelected++;
      }
    }
    totalSelected += payload.docs.length;
  }

  const selectedCollections = Object.keys(mapped);
  const otherCollectionsSelected = onlySet
    ? selectedCollections.filter((c) => !onlySet.has(c)).length
    : 0;

  if (target === 'production' && testRecordsSelected > 0) {
    throw new Error(
      `Safety Guard: terdeteksi ${testRecordsSelected} dokumen test pada seleksi Production. Proses dibatalkan.`
    );
  }

  if (allowedIdSet) {
    const missingIds = idList.filter((id) => !matchedIds.has(id));
    if (missingIds.length > 0 || totalSelected !== idList.length) {
      throw new Error(
        `Selection Guard: jumlah dokumen terpilih (${totalSelected}) tidak sesuai dengan jumlah --ids (${idList.length}). ` +
          `ID tidak ditemukan: ${missingIds.join(', ') || '-'}. Proses dibatalkan.`
      );
    }
  }

  const sourceLabel =
    source === 'db-json' ? 'Legacy db.json' : 'SQLite legacy export';

  console.log('==========================================================');
  console.log(`Source: ${sourceLabel}`);
  console.log(`Source File: ${path.basename(filePath)}`);
  console.log(`Target: ${targetDbName}`);
  console.log(`Collection: ${selectedCollections.join(', ') || '(none)'}`);
  if (allowedIdSet) {
    console.log(`Allowed ID: ${idList.join(', ')}`);
  }
  console.log(`Documents selected: ${totalSelected}`);
  console.log(`Other collections selected: ${otherCollectionsSelected}`);
  console.log(`Test records selected: ${testRecordsSelected}`);
  console.log(`Preview records selected: ${previewRecordsSelected}`);
  console.log(`Mode: ${dryRun ? 'DRY-RUN (no database writes)' : 'LIVE MIGRATION'}`);
  console.log('==========================================================');

  for (const [colName, payload] of Object.entries(mapped)) {
    console.log(`  - ${colName}: ${payload.docs.length} dokumen terpilih`);
    if (allowedIdSet || dryRun) {
      for (const doc of payload.docs) {
        console.log('    Document summary:', JSON.stringify(summarizeDoc(colName, doc)));
      }
    }
  }

  if (dryRun) {
    console.log(`[Migration DRY-RUN] Total dokumen tervalidasi: ${totalSelected}. Tidak ada data yang ditulis.`);
    return;
  }

  const uri = (process.env.STORAGE_MONGODB_URI || process.env.MONGODB_URI || '').trim();
  const uriSource = (process.env.STORAGE_MONGODB_URI || '').trim()
    ? 'STORAGE_MONGODB_URI'
    : (process.env.MONGODB_URI || '').trim()
      ? 'MONGODB_URI'
      : 'NONE';

  if (!uri || !/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new Error(
      `Kredensial koneksi MongoDB untuk "${targetDbName}" tidak tersedia (uriSource=${uriSource}). ` +
        'STORAGE_MONGODB_URI atau MONGODB_URI wajib dikonfigurasi dengan skema koneksi MongoDB yang valid (mongodb atau mongodb+srv). Tidak ada fallback ke database lain.'
    );
  }

  console.log(`[Migration] Connecting to "${targetDbName}" using ${uriSource} (URI redacted).`);

  const client = new MongoClient(uri, {
    retryWrites: true,
    w: 'majority',
    appName: `smart-journey-migration-${target}`,
  });

  try {
    await client.connect();
    const db = client.db(targetDbName);
    await db.command({ ping: 1 });

    // Ensure indexes ONLY for selected collections (never touch unselected collections)
    const indexesToEnsure = REQUIRED_MONGO_INDEXES.filter((spec) =>
      onlySet ? onlySet.has(spec.collection) : true
    );
    for (const spec of indexesToEnsure) {
      await db.collection(spec.collection).createIndex(spec.keys, spec.options || {}).catch(() => {});
    }

    const report: Array<{
      collection: string;
      selected: number;
      before: number;
      inserted: number;
      alreadyExists: number;
      after: number;
    }> = [];

    for (const [colName, payload] of Object.entries(mapped)) {
      const col = db.collection(colName);
      const before = await col.countDocuments({});
      let inserted = 0;
      let alreadyExists = 0;

      for (const doc of payload.docs) {
        const filter: Record<string, any> = {};
        let validKey = true;
        for (const k of payload.keyFields) {
          if (doc[k] === undefined || doc[k] === null || doc[k] === '') {
            validKey = false;
            break;
          }
          filter[k] = doc[k];
        }
        if (!validKey) continue;

        const existingCount = await col.countDocuments(filter);
        if (existingCount > 1) {
          throw new Error(
            `Duplicate Guard: ditemukan ${existingCount} dokumen duplikat di ${targetDbName}.${colName} untuk kunci ${JSON.stringify(filter)}.`
          );
        }

        const res = await col.updateOne(filter, { $setOnInsert: doc }, { upsert: true });
        if (res.upsertedCount > 0) {
          inserted++;
          console.log(`[Migration INSERTED] ${targetDbName}.${colName} id=${doc.id}`);
        } else {
          alreadyExists++;
          console.log(
            `[Migration SKIPPED - ALREADY EXISTS] ${targetDbName}.${colName} id=${doc.id} (tidak ditimpa)`
          );
        }
      }

      const after = await col.countDocuments({});
      report.push({
        collection: colName,
        selected: payload.docs.length,
        before,
        inserted,
        alreadyExists,
        after,
      });

      // Post-migration verification when --ids is specified
      if (allowedIdSet) {
        for (const id of idList) {
          const matches = await col.find({ id }, { projection: { _id: 0 } }).toArray();
          console.log(
            `[Migration VERIFY] ${targetDbName}.${colName} id=${id} count=${matches.length}`,
            matches.length === 1 ? JSON.stringify(summarizeDoc(colName, matches[0])) : ''
          );
          if (matches.length !== 1) {
            throw new Error(
              `Verification Failed: diharapkan tepat 1 dokumen untuk id="${id}" di ${targetDbName}.${colName}, ditemukan ${matches.length}.`
            );
          }
        }
      }
    }

    console.log(`[Migration COMPLETE] Target: ${targetDbName}`);
    console.table(report);
  } finally {
    await client.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error('[Migration FAILED]', redactMongoSecrets(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
