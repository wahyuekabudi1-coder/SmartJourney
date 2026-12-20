// ==============================================================================
// SMART JOURNEY — IDEMPOTENT LEGACY -> MONGODB ATLAS MIGRATION SCRIPT
// Zero SQL driver dependency. Reads exported JSON snapshot:
//   - data/legacy_sqlite_export.json (exported from data/smartjourney.sqlite)
//   - data/db.json (legacy JSON datastore)
//   - or custom --file=/path/to/export.json
//
// Strict Environment Isolation Guards:
//   --target=preview     -> smartjourney_preview ONLY
//   --target=production  -> smartjourney_production ONLY (requires --confirm-production)
//   --dry-run            -> validates source, transforms & prints counts without writing
//
// Usage:
//   npm run migrate:mongo -- --source=sqlite-export --target=preview --dry-run
//   npm run migrate:mongo -- --source=sqlite-export --target=preview
//   npm run migrate:mongo -- --source=db-json --target=production --confirm-production
// ==============================================================================

import fs from 'fs';
import path from 'path';
import { MongoClient } from 'mongodb';
import { COLLECTIONS } from '../collections';
import { MONGODB_DATABASE_NAMES, redactMongoSecrets } from '../../env';
import { REQUIRED_MONGO_INDEXES } from '../indexes';

type TargetEnv = 'preview' | 'production';
type SourceKind = 'sqlite-export' | 'db-json';

function parseArgs(argv: string[]) {
  const args: Record<string, string | boolean> = {};
  for (const raw of argv) {
    if (raw.startsWith('--')) {
      const [k, v] = raw.slice(2).split('=');
      args[k] = v === undefined ? true : v;
    }
  }
  return args;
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
// ==============================================================================
function mapSqliteSnapshotToCollections(snapshot: Record<string, any[]>): Record<string, { keyFields: string[]; docs: any[] }> {
  const rowsOf = (name: string): any[] => (Array.isArray(snapshot[name]) ? snapshot[name] : []);

  return {
    [COLLECTIONS.TOURS]: {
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
    },
    [COLLECTIONS.SHARE_TOURS]: {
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
    },
    [COLLECTIONS.BATCHES]: {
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
    },
    [COLLECTIONS.BOOKINGS]: {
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
    },
    [COLLECTIONS.PAYMENTS]: {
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
    },
    [COLLECTIONS.INVOICES]: {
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
    },
    [COLLECTIONS.ADMIN_SESSIONS]: {
      keyFields: ['token'],
      docs: rowsOf('admin_sessions').map((r) => ({
        token: r.token,
        email: r.email || 'admin',
        role: r.role || 'superadmin',
        expiresAt: r.expires_at,
        createdAt: r.created_at || new Date().toISOString(),
      })),
    },
    [COLLECTIONS.ADMIN_DRAFTS]: {
      keyFields: ['draftKey'],
      docs: rowsOf('admin_drafts').map((r) => ({
        draftKey: r.draft_key,
        title: r.title || r.draft_key,
        content: safeJsonParse<any>(r.content, {}),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    },
    [COLLECTIONS.SCHEDULES]: {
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
    },
    [COLLECTIONS.REVIEWS]: {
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
    },
    [COLLECTIONS.SERVICE_LIMITS]: {
      keyFields: ['serviceType'],
      docs: rowsOf('service_limits').map((r) => ({
        serviceType: r.service_type,
        dailyLimit: toNum(r.daily_limit, 0),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    },
    [COLLECTIONS.TRANSPORT_DATA]: {
      keyFields: ['category'],
      docs: rowsOf('transport_data').map((r) => ({
        category: r.category,
        data: safeJsonParse<any>(r.data, {}),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    },
    [COLLECTIONS.SYSTEM_META]: {
      keyFields: ['metaKey'],
      docs: rowsOf('system_meta').map((r) => ({
        metaKey: r.meta_key,
        metaValue: r.meta_value,
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    },
    [COLLECTIONS.OPERATIONAL_ASSIGNMENTS]: {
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
    },
    [COLLECTIONS.ARTICLES]: {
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
    },
    [COLLECTIONS.PROMO_CODES]: {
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
    },
    [COLLECTIONS.EVENT_GATHERING_PACKAGES]: {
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
    },
    [COLLECTIONS.EVENT_GATHERING_REQUESTS]: {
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
    },
    [COLLECTIONS.EVENT_GATHERING_QUOTATIONS]: {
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
    },
    [COLLECTIONS.EVENT_GATHERING_QUOTATION_VERSIONS]: {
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
    },
    [COLLECTIONS.SERVICE_PRICING_CONFIGS]: {
      keyFields: ['id'],
      docs: rowsOf('service_pricing_configs').map((r) => ({
        id: r.id,
        serviceType: r.service_type,
        serviceId: r.service_id,
        serviceName: r.service_name || '',
        pricingConfig: safeJsonParse<any>(r.pricing_config, {}),
        updatedAt: r.updated_at || new Date().toISOString(),
      })),
    },
  };
}

function mapDbJsonToCollections(data: any): Record<string, { keyFields: string[]; docs: any[] }> {
  const now = new Date().toISOString();
  const mainTours = Array.isArray(data.mainTours) ? data.mainTours : [];
  const bookings = Array.isArray(data.bookings) ? data.bookings : [];
  const reviews = Array.isArray(data.reviews) ? data.reviews : [];
  const schedules = Array.isArray(data.schedules) ? data.schedules : [];

  const transportDocs: any[] = [];
  if (data.rentals) transportDocs.push({ category: 'rentals', data: data.rentals, updatedAt: now });
  if (data.airportTransfers)
    transportDocs.push({ category: 'airportTransfers', data: data.airportTransfers, updatedAt: now });
  if (data.taxiServices)
    transportDocs.push({ category: 'taxiServices', data: data.taxiServices, updatedAt: now });

  const limitDocs: any[] = [];
  if (data.serviceLimits && typeof data.serviceLimits === 'object') {
    for (const [serviceType, dailyLimit] of Object.entries(data.serviceLimits)) {
      limitDocs.push({ serviceType, dailyLimit: toNum(dailyLimit, 0), updatedAt: now });
    }
  }

  return {
    [COLLECTIONS.TOURS]: {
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
    },
    [COLLECTIONS.BOOKINGS]: { keyFields: ['id'], docs: bookings },
    [COLLECTIONS.REVIEWS]: { keyFields: ['id'], docs: reviews },
    [COLLECTIONS.SCHEDULES]: { keyFields: ['id'], docs: schedules },
    [COLLECTIONS.TRANSPORT_DATA]: { keyFields: ['category'], docs: transportDocs },
    [COLLECTIONS.SERVICE_LIMITS]: { keyFields: ['serviceType'], docs: limitDocs },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const target = String(args.target || '').trim().toLowerCase() as TargetEnv;
  const source = String(args.source || 'sqlite-export').trim().toLowerCase() as SourceKind;
  const dryRun = Boolean(args['dry-run']);
  const confirmProduction = Boolean(args['confirm-production']);

  if (target !== 'preview' && target !== 'production') {
    throw new Error('Wajib menentukan --target=preview atau --target=production');
  }
  if (target === 'production' && !confirmProduction && !dryRun) {
    throw new Error(
      'Guard aktif: migrasi ke smartjourney_production wajib menyertakan flag --confirm-production'
    );
  }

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
      ? mapDbJsonToCollections(rawJson)
      : mapSqliteSnapshotToCollections(rawJson.tables || rawJson);

  console.log(`[Migration] Target Database: ${targetDbName} (env=${target}, dryRun=${dryRun})`);
  console.log(`[Migration] Source File: ${path.basename(filePath)} (format=${source})`);

  if (dryRun) {
    let totalDocs = 0;
    for (const [colName, payload] of Object.entries(mapped)) {
      totalDocs += payload.docs.length;
      console.log(`  - ${colName}: ${payload.docs.length} dokumen siap dimigrasi`);
    }
    console.log(`[Migration DRY-RUN] Total dokumen tervalidasi: ${totalDocs}. Tidak ada data yang ditulis.`);
    return;
  }

  const uri = (process.env.STORAGE_MONGODB_URI || process.env.MONGODB_URI || '').trim();
  if (!uri || !/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new Error(
      'STORAGE_MONGODB_URI atau MONGODB_URI wajib dikonfigurasi dengan protokol mongodb:// atau mongodb+srv://'
    );
  }

  const client = new MongoClient(uri, {
    retryWrites: true,
    w: 'majority',
    appName: `smart-journey-migration-${target}`,
  });

  try {
    await client.connect();
    const db = client.db(targetDbName);
    await db.command({ ping: 1 });

    // Ensure indexes before bulk idempotent upserts
    for (const spec of REQUIRED_MONGO_INDEXES) {
      await db.collection(spec.collection).createIndex(spec.keys, spec.options || {}).catch(() => {});
    }

    const report: Array<{ collection: string; source: number; before: number; inserted: number; after: number }> = [];
    for (const [colName, payload] of Object.entries(mapped)) {
      const col = db.collection(colName);
      const before = await col.countDocuments({});
      let inserted = 0;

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

        const res = await col.updateOne(filter, { $setOnInsert: doc }, { upsert: true });
        if (res.upsertedCount > 0) inserted++;
      }

      const after = await col.countDocuments({});
      report.push({ collection: colName, source: payload.docs.length, before, inserted, after });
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
