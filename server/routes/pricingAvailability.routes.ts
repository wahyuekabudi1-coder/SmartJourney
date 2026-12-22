// ==============================================================================
// SMART JOURNEY — SEASONAL PRICING & DATE-BASED AVAILABILITY ROUTES
// Public read-only sanitized availability endpoint + RBAC-protected Admin APIs.
// ==============================================================================

import express, { type RequestHandler } from 'express';
import { toursRepo } from '../db/repositories/tours.repository';
import { shareToursRepo } from '../db/repositories/shareTours.repository';
import { pricingAvailabilityRepo } from '../db/repositories/pricingAvailability.repository';
import { assertSafeString } from '../db/database';
import {
  getDefaultQuotaUnit,
  listDatesInRange,
  normalizeInventoryProductType,
  normalizeJakartaDate,
  type InventoryProductType,
} from '../../src/utils/seasonalPricingEngine';

type AdminPermissionKey =
  | 'manageTours'
  | 'manageFleet'
  | 'manageCMS'
  | 'manageBookings'
  | 'manageSettings'
  | 'manageFinance';

interface PricingAvailabilityRouterDeps {
  requireAdminAuth: RequestHandler;
  requirePermission: (required: AdminPermissionKey | AdminPermissionKey[]) => RequestHandler;
}

async function resolveProductCatalogFallback(
  productType: InventoryProductType,
  productId: string,
  allowUnpublished = false
): Promise<{
  found: boolean;
  canonicalId: string;
  name: string;
  normalPriceWNI: number;
  normalPriceWNA: number;
  status: string;
  batches?: Array<{
    id: string;
    departureDate: string;
    quota: number;
    availableSeats: number;
    price: number;
    wnaPriceIDR?: number;
    status: string;
  }>;
}> {
  if (productType === 'share_tour') {
    const trip = await shareToursRepo.getTripById(productId);
    if (!trip) {
      return { found: false, canonicalId: productId, name: '', normalPriceWNI: 0, normalPriceWNA: 0, status: '' };
    }
    if (!allowUnpublished && (trip.status === 'archived' || trip.status === 'draft')) {
      return { found: false, canonicalId: trip.id, name: trip.title, normalPriceWNI: 0, normalPriceWNA: 0, status: trip.status };
    }
    const batches = await shareToursRepo.getAllBatches(trip.id);
    const wni = Math.round(Number(trip.startingPriceIDR || trip.wniPrice || trip.price) || 0);
    const wna = Math.round(
      Number(trip.wnaPriceIDR || (trip.startingPrice ? trip.startingPrice * 16000 : 0)) || 0
    );
    return {
      found: true,
      canonicalId: trip.id,
      name: trip.title,
      normalPriceWNI: wni,
      normalPriceWNA: wna,
      status: trip.status || 'published',
      batches,
    };
  }

  const tour = await toursRepo.getById(productId);
  if (!tour || tour.isDeleted) {
    return { found: false, canonicalId: productId, name: '', normalPriceWNI: 0, normalPriceWNA: 0, status: '' };
  }
  if (!allowUnpublished && (tour.status !== 'published' || tour.isArchived)) {
    return { found: false, canonicalId: tour.id, name: tour.name, normalPriceWNI: 0, normalPriceWNA: 0, status: tour.status };
  }
  const wni = Math.round(Number(tour.startingPriceIDR || tour.wniPrice) || 0);
  const wna = Math.round(
    Number(tour.wnaPriceIDR || (tour.wnaPrice ? tour.wnaPrice * 16000 : 0)) || 0
  );
  return {
    found: true,
    canonicalId: tour.id,
    name: tour.name,
    normalPriceWNI: wni,
    normalPriceWNA: wna,
    status: tour.status,
  };
}

export function createPricingAvailabilityRouter({
  requireAdminAuth,
  requirePermission,
}: PricingAvailabilityRouterDeps) {
  const router = express.Router();
  const adminGuard = [
    requireAdminAuth,
    requirePermission(['manageTours', 'manageBookings', 'manageSettings']),
  ];

  // ============================================================================
  // PUBLIC ENDPOINT: SANITIZED DATE AVAILABILITY & EFFECTIVE PRICE CALENDAR
  // Never exposes customer PII, internal costs, margins, or hold holder identity.
  // ============================================================================
  router.get('/api/availability/:productType/:productId', async (req, res) => {
    try {
      const productType = normalizeInventoryProductType(req.params.productType);
      const rawId = assertSafeString(req.params.productId, 'productId');
      if (!rawId) {
        return res.status(400).json({ error: 'ID produk tidak valid.' });
      }

      const catalog = await resolveProductCatalogFallback(productType, rawId, false);
      if (!catalog.found) {
        return res.status(404).json({ error: 'Produk tidak ditemukan atau tidak aktif.' });
      }

      const year = req.query.year ? Number(req.query.year) : undefined;
      const month = req.query.month ? Number(req.query.month) : undefined;
      const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
      const endDate = req.query.endDate ? String(req.query.endDate) : undefined;

      const calendar = await pricingAvailabilityRepo.getMonthlyCalendarData({
        productType,
        productId: catalog.canonicalId,
        year,
        month,
        startDate,
        endDate,
        fallbackNormalWNI: catalog.normalPriceWNI,
        fallbackNormalWNA: catalog.normalPriceWNA,
        includeAdminDetails: false,
        batches: catalog.batches,
      });

      res.json(calendar);
    } catch (err: any) {
      console.error('[GET /api/availability] Error:', err);
      res.status(500).json({ error: 'Gagal memuat kalender ketersediaan dan harga.' });
    }
  });

  // ============================================================================
  // ADMIN ENDPOINT: LIST ALL PRODUCTS WITH PRICING/QUOTA SUMMARY
  // ============================================================================
  router.get('/api/admin/pricing-availability/products', ...adminGuard, async (_req, res) => {
    try {
      const [tours, shareTours, configs] = await Promise.all([
        toursRepo.getAll({ all: true }),
        shareToursRepo.getAllTrips({ all: true, includeArchived: false }),
        pricingAvailabilityRepo.listAllProductConfigs(),
      ]);

      const cfgMap = new Map<string, (typeof configs)[number]>();
      for (const c of configs) {
        cfgMap.set(`${c.productType}::${c.productId}`, c);
      }

      const items = [
        ...tours
          .filter((t) => !t.isDeleted && t.status !== 'archived')
          .map((t) => {
            const cfg = cfgMap.get(`private_tour::${t.id}`) || null;
            const catalogWNI = Math.round(Number(t.startingPriceIDR || t.wniPrice) || 0);
            const catalogWNA = Math.round(
              Number(t.wnaPriceIDR || (t.wnaPrice ? t.wnaPrice * 16000 : 0)) || 0
            );
            return {
              productType: 'private_tour' as const,
              productId: t.id,
              productName: t.name,
              category: t.category || 'Private Tour',
              status: t.status,
              catalogNormalPriceWNI: catalogWNI,
              catalogNormalPriceWNA: catalogWNA,
              normalPriceWNI: cfg?.normalPriceWNI || catalogWNI,
              normalPriceWNA: cfg?.normalPriceWNA || catalogWNA,
              quotaUnit: cfg?.quotaUnit || getDefaultQuotaUnit('private_tour'),
              defaultCapacity: cfg?.defaultCapacity ?? null,
              limitedThreshold: cfg?.limitedThreshold || 2,
              seasonalPricingEnabled: Boolean(cfg?.seasonalPricingEnabled),
              configured: Boolean(cfg),
            };
          }),
        ...shareTours
          .filter((st) => st.status !== 'archived')
          .map((st) => {
            const cfg = cfgMap.get(`share_tour::${st.id}`) || null;
            const catalogWNI = Math.round(
              Number(st.startingPriceIDR || st.wniPrice || st.price) || 0
            );
            const catalogWNA = Math.round(
              Number(st.wnaPriceIDR || (st.startingPrice ? st.startingPrice * 16000 : 0)) || 0
            );
            return {
              productType: 'share_tour' as const,
              productId: st.id,
              productName: st.title,
              category: st.category || 'Open Trip',
              status: st.status,
              catalogNormalPriceWNI: catalogWNI,
              catalogNormalPriceWNA: catalogWNA,
              normalPriceWNI: cfg?.normalPriceWNI || catalogWNI,
              normalPriceWNA: cfg?.normalPriceWNA || catalogWNA,
              quotaUnit: cfg?.quotaUnit || getDefaultQuotaUnit('share_tour'),
              defaultCapacity: cfg?.defaultCapacity ?? null,
              limitedThreshold: cfg?.limitedThreshold || 2,
              seasonalPricingEnabled: Boolean(cfg?.seasonalPricingEnabled),
              configured: Boolean(cfg),
            };
          }),
      ];

      res.json({ products: items });
    } catch (err: any) {
      console.error('[GET /api/admin/pricing-availability/products] Error:', err);
      res.status(500).json({ error: 'Gagal memuat daftar produk.' });
    }
  });

  // ============================================================================
  // ADMIN ENDPOINT: GET PRODUCT CONFIG + SEASONAL RULES
  // ============================================================================
  router.get(
    '/api/admin/pricing-availability/product/:productType/:productId',
    ...adminGuard,
    async (req, res) => {
      try {
        const productType = normalizeInventoryProductType(req.params.productType);
        const rawId = assertSafeString(req.params.productId, 'productId');
        const catalog = await resolveProductCatalogFallback(productType, rawId, true);
        if (!catalog.found) {
          return res.status(404).json({ error: 'Produk tidak ditemukan.' });
        }

        const [config, rules] = await Promise.all([
          pricingAvailabilityRepo.getProductConfig(productType, catalog.canonicalId),
          pricingAvailabilityRepo.getRulesForProduct(productType, catalog.canonicalId, false),
        ]);

        res.json({
          product: {
            productType,
            productId: catalog.canonicalId,
            productName: catalog.name,
            catalogNormalPriceWNI: catalog.normalPriceWNI,
            catalogNormalPriceWNA: catalog.normalPriceWNA,
            status: catalog.status,
          },
          config: config || {
            id: `${productType}::${catalog.canonicalId}`,
            productId: catalog.canonicalId,
            productType,
            productName: catalog.name,
            quotaUnit: getDefaultQuotaUnit(productType),
            defaultCapacity: null,
            limitedThreshold: 2,
            normalPriceWNI: catalog.normalPriceWNI || null,
            normalPriceWNA: catalog.normalPriceWNA || null,
            seasonalPricingEnabled: false,
            createdAt: '',
            updatedAt: '',
          },
          rules,
        });
      } catch (err: any) {
        console.error('[GET /api/admin/pricing-availability/product] Error:', err);
        res.status(500).json({ error: 'Gagal memuat konfigurasi harga & ketersediaan produk.' });
      }
    }
  );

  // ============================================================================
  // ADMIN ENDPOINT: UPSERT PRODUCT INVENTORY & NORMAL PRICE CONFIG
  // ============================================================================
  router.put(
    '/api/admin/pricing-availability/product/:productType/:productId/config',
    ...adminGuard,
    async (req, res) => {
      try {
        const productType = normalizeInventoryProductType(req.params.productType);
        const rawId = assertSafeString(req.params.productId, 'productId');
        const catalog = await resolveProductCatalogFallback(productType, rawId, true);
        if (!catalog.found) {
          return res.status(404).json({ error: 'Produk tidak ditemukan.' });
        }

        const config = await pricingAvailabilityRepo.upsertProductConfig({
          productType,
          productId: catalog.canonicalId,
          productName: catalog.name,
          quotaUnit: req.body?.quotaUnit,
          defaultCapacity: req.body?.defaultCapacity,
          limitedThreshold: req.body?.limitedThreshold,
          normalPriceWNI: req.body?.normalPriceWNI,
          normalPriceWNA: req.body?.normalPriceWNA,
          seasonalPricingEnabled: req.body?.seasonalPricingEnabled,
        });

        res.json({ config });
      } catch (err: any) {
        console.error('[PUT /api/admin/pricing-availability/config] Error:', err);
        res.status(400).json({ error: err?.message || 'Gagal menyimpan konfigurasi produk.' });
      }
    }
  );

  // ============================================================================
  // ADMIN ENDPOINT: CREATE / UPDATE / DELETE SEASONAL PRICING RULE
  // ============================================================================
  router.post(
    '/api/admin/pricing-availability/product/:productType/:productId/rules',
    ...adminGuard,
    async (req, res) => {
      try {
        const productType = normalizeInventoryProductType(req.params.productType);
        const rawId = assertSafeString(req.params.productId, 'productId');
        const catalog = await resolveProductCatalogFallback(productType, rawId, true);
        if (!catalog.found) {
          return res.status(404).json({ error: 'Produk tidak ditemukan.' });
        }

        const rule = await pricingAvailabilityRepo.createRule(
          productType,
          catalog.canonicalId,
          req.body || {}
        );
        res.status(201).json({ rule });
      } catch (err: any) {
        console.error('[POST /api/admin/pricing-availability/rules] Error:', err);
        res.status(400).json({ error: err?.message || 'Gagal menambahkan aturan harga musiman.' });
      }
    }
  );

  router.put('/api/admin/pricing-availability/rules/:ruleId', ...adminGuard, async (req, res) => {
    try {
      const ruleId = assertSafeString(req.params.ruleId, 'ruleId');
      const updated = await pricingAvailabilityRepo.updateRule(ruleId, req.body || {});
      if (!updated) {
        return res.status(404).json({ error: 'Aturan harga musiman tidak ditemukan.' });
      }
      res.json({ rule: updated });
    } catch (err: any) {
      console.error('[PUT /api/admin/pricing-availability/rules] Error:', err);
      res.status(400).json({ error: err?.message || 'Gagal memperbarui aturan harga musiman.' });
    }
  });

  router.delete('/api/admin/pricing-availability/rules/:ruleId', ...adminGuard, async (req, res) => {
    try {
      const ruleId = assertSafeString(req.params.ruleId, 'ruleId');
      const deleted = await pricingAvailabilityRepo.deleteRule(ruleId);
      if (!deleted) {
        return res.status(404).json({ error: 'Aturan harga musiman tidak ditemukan.' });
      }
      res.json({ success: true, id: ruleId });
    } catch (err: any) {
      console.error('[DELETE /api/admin/pricing-availability/rules] Error:', err);
      res.status(500).json({ error: 'Gagal menghapus aturan harga musiman.' });
    }
  });

  // ============================================================================
  // ADMIN ENDPOINT: OPT-IN NATARU 2026/2027 PRESET FOR SELECTED PRODUCT ONLY
  // ============================================================================
  router.post(
    '/api/admin/pricing-availability/product/:productType/:productId/apply-nataru-preset',
    ...adminGuard,
    async (req, res) => {
      try {
        const productType = normalizeInventoryProductType(req.params.productType);
        const rawId = assertSafeString(req.params.productId, 'productId');
        const catalog = await resolveProductCatalogFallback(productType, rawId, true);
        if (!catalog.found) {
          return res.status(404).json({ error: 'Produk tidak ditemukan.' });
        }

        const result = await pricingAvailabilityRepo.applyNataru2026Preset({
          productType,
          productId: catalog.canonicalId,
          productName: catalog.name,
          normalPriceWNI:
            req.body?.normalPriceWNI !== undefined
              ? Number(req.body.normalPriceWNI)
              : catalog.normalPriceWNI || 2580000,
          normalPriceWNA:
            req.body?.normalPriceWNA !== undefined
              ? Number(req.body.normalPriceWNA)
              : catalog.normalPriceWNA || null,
          setReferenceNormalPrice: Boolean(req.body?.setReferenceNormalPrice),
        });

        res.json(result);
      } catch (err: any) {
        console.error('[POST /api/admin/pricing-availability/apply-nataru-preset] Error:', err);
        res.status(400).json({ error: err?.message || 'Gagal menerapkan preset Nataru 2026/2027.' });
      }
    }
  );

  // ============================================================================
  // ADMIN ENDPOINT: MONTHLY CALENDAR (WITH BOOKED / HELD / CUSTOM PRICE / RULES)
  // ============================================================================
  router.get(
    '/api/admin/pricing-availability/calendar/:productType/:productId',
    ...adminGuard,
    async (req, res) => {
      try {
        const productType = normalizeInventoryProductType(req.params.productType);
        const rawId = assertSafeString(req.params.productId, 'productId');
        const catalog = await resolveProductCatalogFallback(productType, rawId, true);
        if (!catalog.found) {
          return res.status(404).json({ error: 'Produk tidak ditemukan.' });
        }

        const year = req.query.year ? Number(req.query.year) : undefined;
        const month = req.query.month ? Number(req.query.month) : undefined;
        const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
        const endDate = req.query.endDate ? String(req.query.endDate) : undefined;

        const calendar = await pricingAvailabilityRepo.getMonthlyCalendarData({
          productType,
          productId: catalog.canonicalId,
          year,
          month,
          startDate,
          endDate,
          fallbackNormalWNI: catalog.normalPriceWNI,
          fallbackNormalWNA: catalog.normalPriceWNA,
          includeAdminDetails: true,
          batches: catalog.batches,
        });

        res.json(calendar);
      } catch (err: any) {
        console.error('[GET /api/admin/pricing-availability/calendar] Error:', err);
        res.status(500).json({ error: 'Gagal memuat kalender Admin.' });
      }
    }
  );

  // ============================================================================
  // ADMIN ENDPOINT: SET SINGLE DATE INVENTORY (QUOTA / CUSTOM PRICE / OPEN-CLOSE)
  // ============================================================================
  router.put('/api/admin/pricing-availability/date-inventory', ...adminGuard, async (req, res) => {
    try {
      const productType = normalizeInventoryProductType(req.body?.productType);
      const rawId = assertSafeString(req.body?.productId, 'productId');
      const catalog = await resolveProductCatalogFallback(productType, rawId, true);
      if (!catalog.found) {
        return res.status(404).json({ error: 'Produk tidak ditemukan.' });
      }

      const result = await pricingAvailabilityRepo.setDateInventory({
        productType,
        productId: catalog.canonicalId,
        departureDate: String(req.body?.departureDate || ''),
        capacity: req.body?.capacity !== undefined ? Number(req.body.capacity) : undefined,
        quotaUnit: req.body?.quotaUnit,
        isClosed: req.body?.isClosed !== undefined ? Boolean(req.body.isClosed) : undefined,
        customPriceWNI:
          req.body?.customPriceWNI !== undefined
            ? req.body.customPriceWNI === null || req.body.customPriceWNI === ''
              ? null
              : Number(req.body.customPriceWNI)
            : undefined,
        customPriceWNA:
          req.body?.customPriceWNA !== undefined
            ? req.body.customPriceWNA === null || req.body.customPriceWNA === ''
              ? null
              : Number(req.body.customPriceWNA)
            : undefined,
        customPriceNote: req.body?.customPriceNote,
        forceReduceBelowUsed: Boolean(req.body?.forceReduceBelowUsed),
      });

      if (!result.ok) {
        const statusCode = result.code === 'QUOTA_BELOW_USED_SLOTS' ? 409 : 400;
        return res.status(statusCode).json({
          error: result.message,
          code: result.code,
          bookedQuantity: result.bookedQuantity,
          heldQuantity: result.heldQuantity,
          usedSlots: result.usedSlots,
          requestedCapacity: result.requestedCapacity,
        });
      }

      res.json({ record: result.record });
    } catch (err: any) {
      console.error('[PUT /api/admin/pricing-availability/date-inventory] Error:', err);
      res.status(500).json({ error: 'Gagal menyimpan kuota/harga tanggal.' });
    }
  });

  // ============================================================================
  // ADMIN ENDPOINT: BULK UPDATE MULTIPLE DATES OR DATE RANGE
  // ============================================================================
  router.put(
    '/api/admin/pricing-availability/date-inventory/bulk',
    ...adminGuard,
    async (req, res) => {
      try {
        const productType = normalizeInventoryProductType(req.body?.productType);
        const rawId = assertSafeString(req.body?.productId, 'productId');
        const catalog = await resolveProductCatalogFallback(productType, rawId, true);
        if (!catalog.found) {
          return res.status(404).json({ error: 'Produk tidak ditemukan.' });
        }

        const result = await pricingAvailabilityRepo.bulkUpdateDateInventory({
          productType,
          productId: catalog.canonicalId,
          dates: Array.isArray(req.body?.dates) ? req.body.dates : undefined,
          startDate: req.body?.startDate ? String(req.body.startDate) : undefined,
          endDate: req.body?.endDate ? String(req.body.endDate) : undefined,
          capacity: req.body?.capacity !== undefined ? Number(req.body.capacity) : undefined,
          quotaUnit: req.body?.quotaUnit,
          isClosed: req.body?.isClosed !== undefined ? Boolean(req.body.isClosed) : undefined,
          customPriceWNI:
            req.body?.customPriceWNI !== undefined
              ? req.body.customPriceWNI === null || req.body.customPriceWNI === ''
                ? null
                : Number(req.body.customPriceWNI)
              : undefined,
          customPriceWNA:
            req.body?.customPriceWNA !== undefined
              ? req.body.customPriceWNA === null || req.body.customPriceWNA === ''
                ? null
                : Number(req.body.customPriceWNA)
              : undefined,
          customPriceNote: req.body?.customPriceNote,
          forceReduceBelowUsed: Boolean(req.body?.forceReduceBelowUsed),
        });

        res.json({
          updatedCount: result.updated.length,
          blockedCount: result.blocked.length,
          updated: result.updated,
          blocked: result.blocked,
        });
      } catch (err: any) {
        console.error('[PUT /api/admin/pricing-availability/date-inventory/bulk] Error:', err);
        res.status(500).json({ error: 'Gagal memperbarui kuota massal.' });
      }
    }
  );

  // ============================================================================
  // ADMIN ENDPOINT: INSPECT BOOKINGS & ACTIVE HOLDS ON A SPECIFIC DATE
  // ============================================================================
  router.get(
    '/api/admin/pricing-availability/date-bookings/:productType/:productId/:date',
    ...adminGuard,
    async (req, res) => {
      try {
        const productType = normalizeInventoryProductType(req.params.productType);
        const rawId = assertSafeString(req.params.productId, 'productId');
        const cleanDate = normalizeJakartaDate(req.params.date);
        if (!cleanDate) {
          return res.status(400).json({ error: 'Format tanggal tidak valid (YYYY-MM-DD).' });
        }
        const catalog = await resolveProductCatalogFallback(productType, rawId, true);
        if (!catalog.found) {
          return res.status(404).json({ error: 'Produk tidak ditemukan.' });
        }

        const data = await pricingAvailabilityRepo.getDateBookingsAndHolds(
          productType,
          catalog.canonicalId,
          cleanDate
        );
        res.json({
          productType,
          productId: catalog.canonicalId,
          departureDate: cleanDate,
          ...data,
        });
      } catch (err: any) {
        console.error('[GET /api/admin/pricing-availability/date-bookings] Error:', err);
        res.status(500).json({ error: 'Gagal memuat daftar booking pada tanggal ini.' });
      }
    }
  );

  // ============================================================================
  // ADMIN ENDPOINT: RECONCILE QUOTA AGAINST BOOKINGS & ACTIVE HOLDS
  // ============================================================================
  router.post('/api/admin/pricing-availability/reconcile', ...adminGuard, async (req, res) => {
    try {
      const productType = normalizeInventoryProductType(req.body?.productType);
      const rawId = assertSafeString(req.body?.productId, 'productId');
      const catalog = await resolveProductCatalogFallback(productType, rawId, true);
      if (!catalog.found) {
        return res.status(404).json({ error: 'Produk tidak ditemukan.' });
      }

      const targetDates: string[] = [];
      if (req.body?.departureDate) {
        const d = normalizeJakartaDate(req.body.departureDate);
        if (d) targetDates.push(d);
      } else if (req.body?.startDate && req.body?.endDate) {
        targetDates.push(...listDatesInRange(String(req.body.startDate), String(req.body.endDate), 90));
      } else {
        return res.status(400).json({ error: 'Sertakan departureDate atau startDate & endDate.' });
      }

      const results = [];
      for (const date of targetDates) {
        const r = await pricingAvailabilityRepo.reconcileDateInventory(
          productType,
          catalog.canonicalId,
          date
        );
        results.push(r);
      }

      res.json({
        reconciledCount: results.filter((r) => r.hadRecord).length,
        driftedCount: results.filter((r) => r.drifted).length,
        results,
      });
    } catch (err: any) {
      console.error('[POST /api/admin/pricing-availability/reconcile] Error:', err);
      res.status(500).json({ error: 'Gagal melakukan rekonsiliasi kuota.' });
    }
  });

  return router;
}
