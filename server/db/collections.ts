// ==============================================================================
// SMART JOURNEY — MONGODB COLLECTIONS REGISTRY
// Single source of truth for all 21 native MongoDB collection names.
// Maps cleanly from the 21 legacy SQL tables (4 legacy SQL views gathering_*
// are consolidated onto event_gathering_* collections).
// ==============================================================================

export const COLLECTIONS = {
  TOURS: 'tours',
  SHARE_TOURS: 'share_tours',
  BATCHES: 'batches',
  BOOKINGS: 'bookings',
  PAYMENTS: 'payments',
  INVOICES: 'invoices',
  ADMIN_SESSIONS: 'admin_sessions',
  ADMIN_DRAFTS: 'admin_drafts',
  SCHEDULES: 'schedules',
  REVIEWS: 'reviews',
  SERVICE_LIMITS: 'service_limits',
  TRANSPORT_DATA: 'transport_data',
  SYSTEM_META: 'system_meta',
  OPERATIONAL_ASSIGNMENTS: 'operational_assignments',
  ARTICLES: 'articles',
  PROMO_CODES: 'promo_codes',
  EVENT_GATHERING_PACKAGES: 'event_gathering_packages',
  EVENT_GATHERING_REQUESTS: 'event_gathering_requests',
  EVENT_GATHERING_QUOTATIONS: 'event_gathering_quotations',
  EVENT_GATHERING_QUOTATION_VERSIONS: 'event_gathering_quotation_versions',
  SERVICE_PRICING_CONFIGS: 'service_pricing_configs',
  PRODUCT_INVENTORY_CONFIGS: 'product_inventory_configs',
  SEASONAL_PRICING_RULES: 'seasonal_pricing_rules',
  DATE_INVENTORY: 'date_inventory',
  INVENTORY_HOLDS: 'inventory_holds',
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

export const ALL_COLLECTION_NAMES: CollectionName[] = Object.values(COLLECTIONS);
