// ==============================================================================
// SMART JOURNEY — MONGODB INDEXES INITIALIZER
// Idempotently creates query-aligned indexes across all 21 collections.
// Safe to invoke on cold starts; cached per database name inside globalThis.
// ==============================================================================

import { COLLECTIONS } from './collections';
import {
  connectMongo,
  getIndexesCacheState,
  markIndexesReady,
  sanitizeMongoError,
} from './mongodb';

interface IndexSpec {
  collection: string;
  keys: Record<string, 1 | -1>;
  options?: {
    unique?: boolean;
    sparse?: boolean;
    name?: string;
  };
}

export const REQUIRED_MONGO_INDEXES: IndexSpec[] = [
  // 1. tours (Private Tours)
  { collection: COLLECTIONS.TOURS, keys: { id: 1 }, options: { unique: true, name: 'idx_tours_id_unique' } },
  { collection: COLLECTIONS.TOURS, keys: { isDeleted: 1, status: 1, createdAt: -1 }, options: { name: 'idx_tours_public_list' } },
  { collection: COLLECTIONS.TOURS, keys: { category: 1, status: 1 }, options: { name: 'idx_tours_category_status' } },
  { collection: COLLECTIONS.TOURS, keys: { slug: 1 }, options: { sparse: true, name: 'idx_tours_slug' } },

  // 2. share_tours (Open Trip blueprints)
  { collection: COLLECTIONS.SHARE_TOURS, keys: { id: 1 }, options: { unique: true, name: 'idx_share_tours_id_unique' } },
  { collection: COLLECTIONS.SHARE_TOURS, keys: { slug: 1 }, options: { unique: true, name: 'idx_share_tours_slug_unique' } },
  { collection: COLLECTIONS.SHARE_TOURS, keys: { status: 1, createdAt: -1 }, options: { name: 'idx_share_tours_status_created' } },

  // 3. batches
  { collection: COLLECTIONS.BATCHES, keys: { id: 1 }, options: { unique: true, name: 'idx_batches_id_unique' } },
  { collection: COLLECTIONS.BATCHES, keys: { tripId: 1, departureDate: 1 }, options: { name: 'idx_batches_trip_date' } },
  { collection: COLLECTIONS.BATCHES, keys: { status: 1, departureDate: 1 }, options: { name: 'idx_batches_status_date' } },

  // 4. bookings
  { collection: COLLECTIONS.BOOKINGS, keys: { id: 1 }, options: { unique: true, name: 'idx_bookings_id_unique' } },
  { collection: COLLECTIONS.BOOKINGS, keys: { bookingCode: 1 }, options: { unique: true, name: 'idx_bookings_code_unique' } },
  { collection: COLLECTIONS.BOOKINGS, keys: { paymentIntentId: 1 }, options: { sparse: true, name: 'idx_bookings_payment_intent' } },
  { collection: COLLECTIONS.BOOKINGS, keys: { paymentId: 1 }, options: { sparse: true, name: 'idx_bookings_payment_id' } },
  { collection: COLLECTIONS.BOOKINGS, keys: { serviceType: 1, serviceId: 1 }, options: { name: 'idx_bookings_service' } },
  { collection: COLLECTIONS.BOOKINGS, keys: { status: 1, paymentStatus: 1 }, options: { name: 'idx_bookings_statuses' } },
  { collection: COLLECTIONS.BOOKINGS, keys: { email: 1 }, options: { name: 'idx_bookings_email' } },
  { collection: COLLECTIONS.BOOKINGS, keys: { gatheringQuotationId: 1 }, options: { sparse: true, name: 'idx_bookings_gathering_quo' } },
  { collection: COLLECTIONS.BOOKINGS, keys: { createdAt: -1 }, options: { name: 'idx_bookings_created' } },

  // 5. payments
  { collection: COLLECTIONS.PAYMENTS, keys: { id: 1 }, options: { unique: true, name: 'idx_payments_id_unique' } },
  { collection: COLLECTIONS.PAYMENTS, keys: { orderId: 1, createdAt: -1 }, options: { name: 'idx_payments_order_created' } },
  { collection: COLLECTIONS.PAYMENTS, keys: { bookingId: 1 }, options: { name: 'idx_payments_booking' } },
  { collection: COLLECTIONS.PAYMENTS, keys: { paymentId: 1 }, options: { sparse: true, name: 'idx_payments_payment_id' } },

  // 6. invoices
  { collection: COLLECTIONS.INVOICES, keys: { id: 1 }, options: { unique: true, name: 'idx_invoices_id_unique' } },
  { collection: COLLECTIONS.INVOICES, keys: { invoiceNumber: 1 }, options: { unique: true, name: 'idx_invoices_number_unique' } },
  { collection: COLLECTIONS.INVOICES, keys: { bookingId: 1 }, options: { name: 'idx_invoices_booking' } },
  { collection: COLLECTIONS.INVOICES, keys: { createdAt: -1 }, options: { name: 'idx_invoices_created' } },

  // 7. admin_sessions
  { collection: COLLECTIONS.ADMIN_SESSIONS, keys: { token: 1 }, options: { unique: true, name: 'idx_admin_sessions_token_unique' } },
  { collection: COLLECTIONS.ADMIN_SESSIONS, keys: { expiresAt: 1 }, options: { name: 'idx_admin_sessions_expires' } },

  // 8. admin_drafts
  { collection: COLLECTIONS.ADMIN_DRAFTS, keys: { draftKey: 1 }, options: { unique: true, name: 'idx_admin_drafts_key_unique' } },
  { collection: COLLECTIONS.ADMIN_DRAFTS, keys: { updatedAt: -1 }, options: { name: 'idx_admin_drafts_updated' } },

  // 9. schedules
  { collection: COLLECTIONS.SCHEDULES, keys: { id: 1 }, options: { unique: true, name: 'idx_schedules_id_unique' } },
  { collection: COLLECTIONS.SCHEDULES, keys: { startDate: 1 }, options: { name: 'idx_schedules_start_date' } },

  // 10. reviews
  { collection: COLLECTIONS.REVIEWS, keys: { id: 1 }, options: { unique: true, name: 'idx_reviews_id_unique' } },
  { collection: COLLECTIONS.REVIEWS, keys: { status: 1, createdAt: -1 }, options: { name: 'idx_reviews_status_created' } },
  { collection: COLLECTIONS.REVIEWS, keys: { service: 1, serviceId: 1 }, options: { name: 'idx_reviews_service' } },
  { collection: COLLECTIONS.REVIEWS, keys: { bookingCode: 1 }, options: { sparse: true, name: 'idx_reviews_booking_code' } },

  // 11. service_limits
  { collection: COLLECTIONS.SERVICE_LIMITS, keys: { serviceType: 1 }, options: { unique: true, name: 'idx_service_limits_type_unique' } },

  // 12. transport_data
  { collection: COLLECTIONS.TRANSPORT_DATA, keys: { category: 1 }, options: { unique: true, name: 'idx_transport_data_category_unique' } },

  // 13. system_meta
  { collection: COLLECTIONS.SYSTEM_META, keys: { metaKey: 1 }, options: { unique: true, name: 'idx_system_meta_key_unique' } },

  // 14. operational_assignments
  { collection: COLLECTIONS.OPERATIONAL_ASSIGNMENTS, keys: { id: 1 }, options: { unique: true, name: 'idx_assignments_id_unique' } },
  { collection: COLLECTIONS.OPERATIONAL_ASSIGNMENTS, keys: { bookingCode: 1 }, options: { name: 'idx_assignments_booking_code' } },
  { collection: COLLECTIONS.OPERATIONAL_ASSIGNMENTS, keys: { bookingId: 1 }, options: { name: 'idx_assignments_booking_id' } },
  { collection: COLLECTIONS.OPERATIONAL_ASSIGNMENTS, keys: { updatedAt: -1 }, options: { name: 'idx_assignments_updated' } },

  // 15. articles
  { collection: COLLECTIONS.ARTICLES, keys: { id: 1 }, options: { unique: true, name: 'idx_articles_id_unique' } },
  { collection: COLLECTIONS.ARTICLES, keys: { slug: 1 }, options: { unique: true, name: 'idx_articles_slug_unique' } },
  { collection: COLLECTIONS.ARTICLES, keys: { status: 1, category: 1, createdAt: -1 }, options: { name: 'idx_articles_status_cat_created' } },
  { collection: COLLECTIONS.ARTICLES, keys: { destination: 1 }, options: { name: 'idx_articles_destination' } },

  // 16. promo_codes
  { collection: COLLECTIONS.PROMO_CODES, keys: { id: 1 }, options: { unique: true, name: 'idx_promo_codes_id_unique' } },
  { collection: COLLECTIONS.PROMO_CODES, keys: { code: 1 }, options: { unique: true, name: 'idx_promo_codes_code_unique' } },
  { collection: COLLECTIONS.PROMO_CODES, keys: { isActive: 1, createdAt: -1 }, options: { name: 'idx_promo_codes_active_created' } },

  // 17. event_gathering_packages
  { collection: COLLECTIONS.EVENT_GATHERING_PACKAGES, keys: { id: 1 }, options: { unique: true, name: 'idx_eg_packages_id_unique' } },
  { collection: COLLECTIONS.EVENT_GATHERING_PACKAGES, keys: { slug: 1 }, options: { unique: true, name: 'idx_eg_packages_slug_unique' } },
  { collection: COLLECTIONS.EVENT_GATHERING_PACKAGES, keys: { isArchived: 1, isPublished: 1 }, options: { name: 'idx_eg_packages_visibility' } },

  // 18. event_gathering_requests
  { collection: COLLECTIONS.EVENT_GATHERING_REQUESTS, keys: { id: 1 }, options: { unique: true, name: 'idx_eg_requests_id_unique' } },
  { collection: COLLECTIONS.EVENT_GATHERING_REQUESTS, keys: { secureToken: 1 }, options: { name: 'idx_eg_requests_token' } },
  { collection: COLLECTIONS.EVENT_GATHERING_REQUESTS, keys: { createdAt: -1 }, options: { name: 'idx_eg_requests_created' } },

  // 19. event_gathering_quotations
  { collection: COLLECTIONS.EVENT_GATHERING_QUOTATIONS, keys: { id: 1 }, options: { unique: true, name: 'idx_eg_quotations_id_unique' } },
  { collection: COLLECTIONS.EVENT_GATHERING_QUOTATIONS, keys: { quotationNumber: 1 }, options: { unique: true, name: 'idx_eg_quotations_number_unique' } },
  { collection: COLLECTIONS.EVENT_GATHERING_QUOTATIONS, keys: { requestId: 1 }, options: { name: 'idx_eg_quotations_request' } },
  { collection: COLLECTIONS.EVENT_GATHERING_QUOTATIONS, keys: { bookingId: 1 }, options: { sparse: true, name: 'idx_eg_quotations_booking' } },

  // 20. event_gathering_quotation_versions
  { collection: COLLECTIONS.EVENT_GATHERING_QUOTATION_VERSIONS, keys: { id: 1 }, options: { unique: true, name: 'idx_eg_qver_id_unique' } },
  { collection: COLLECTIONS.EVENT_GATHERING_QUOTATION_VERSIONS, keys: { quotationId: 1, versionNumber: 1 }, options: { unique: true, name: 'idx_eg_qver_quo_ver_unique' } },

  // 21. service_pricing_configs
  { collection: COLLECTIONS.SERVICE_PRICING_CONFIGS, keys: { id: 1 }, options: { unique: true, name: 'idx_service_pricing_id_unique' } },
  { collection: COLLECTIONS.SERVICE_PRICING_CONFIGS, keys: { serviceType: 1, serviceId: 1 }, options: { unique: true, name: 'idx_service_pricing_lookup_unique' } },

  // 22. product_inventory_configs
  { collection: COLLECTIONS.PRODUCT_INVENTORY_CONFIGS, keys: { id: 1 }, options: { unique: true, name: 'idx_prod_inv_cfg_id_unique' } },
  { collection: COLLECTIONS.PRODUCT_INVENTORY_CONFIGS, keys: { productType: 1, productId: 1 }, options: { unique: true, name: 'idx_prod_inv_cfg_lookup_unique' } },

  // 23. seasonal_pricing_rules
  { collection: COLLECTIONS.SEASONAL_PRICING_RULES, keys: { id: 1 }, options: { unique: true, name: 'idx_seasonal_rules_id_unique' } },
  { collection: COLLECTIONS.SEASONAL_PRICING_RULES, keys: { productType: 1, productId: 1, isActive: 1, startDate: 1, endDate: 1 }, options: { name: 'idx_seasonal_rules_product_range' } },

  // 24. date_inventory (Atomic slot lock per product & departure date)
  { collection: COLLECTIONS.DATE_INVENTORY, keys: { id: 1 }, options: { unique: true, name: 'idx_date_inventory_id_unique' } },
  { collection: COLLECTIONS.DATE_INVENTORY, keys: { productType: 1, productId: 1, departureDate: 1 }, options: { unique: true, name: 'idx_date_inventory_product_date_unique' } },
  { collection: COLLECTIONS.DATE_INVENTORY, keys: { departureDate: 1, availabilityStatus: 1 }, options: { name: 'idx_date_inventory_date_status' } },

  // 25. inventory_holds (15-minute temporary payment holds)
  { collection: COLLECTIONS.INVENTORY_HOLDS, keys: { id: 1 }, options: { unique: true, name: 'idx_inventory_holds_id_unique' } },
  { collection: COLLECTIONS.INVENTORY_HOLDS, keys: { bookingId: 1 }, options: { unique: true, name: 'idx_inventory_holds_booking_unique' } },
  { collection: COLLECTIONS.INVENTORY_HOLDS, keys: { productType: 1, productId: 1, departureDate: 1, status: 1, expiresAt: 1 }, options: { name: 'idx_inventory_holds_lookup_expiry' } },
  { collection: COLLECTIONS.INVENTORY_HOLDS, keys: { status: 1, expiresAt: 1 }, options: { name: 'idx_inventory_holds_active_expiry' } },
];

export async function ensureMongoIndexes(force = false): Promise<{ created: number; databaseName: string }> {
  const ctx = await connectMongo();
  if (!force && getIndexesCacheState() === ctx.dbName) {
    return { created: 0, databaseName: ctx.dbName };
  }

  let created = 0;
  for (const spec of REQUIRED_MONGO_INDEXES) {
    try {
      await ctx.db.collection(spec.collection).createIndex(spec.keys, spec.options || {});
      created++;
    } catch (err: any) {
      const msg = sanitizeMongoError(err).message;
      // Ignore harmless equivalent-index naming collisions
      if (err?.code === 85 || err?.code === 86 || /already exists/i.test(msg)) {
        continue;
      }
      console.error(`[MongoDB Index Error] ${spec.collection} (${spec.options?.name || 'unnamed'}): ${msg}`);
      throw new Error(`Failed to ensure MongoDB index on ${spec.collection}: ${msg}`);
    }
  }

  markIndexesReady(ctx.dbName);
  console.log(`[MongoDB Indexes] ✅ Verified ${REQUIRED_MONGO_INDEXES.length} indexes on "${ctx.dbName}".`);
  return { created, databaseName: ctx.dbName };
}
