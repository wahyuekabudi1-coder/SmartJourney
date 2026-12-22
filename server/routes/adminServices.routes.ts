import express, { type RequestHandler } from 'express';
import { COLLECTIONS } from '../db/collections';
import { getCollection } from '../db/database';
import { toursRepo } from '../db/repositories/tours.repository';
import { shareToursRepo } from '../db/repositories/shareTours.repository';
import { transportRepo } from '../db/repositories/transport.repository';
import { schedulesRepo } from '../db/repositories/schedules.repository';
import { servicePricingRepo } from '../db/repositories/servicePricing.repository';
import { gatheringRepo } from '../db/gatheringRepo';
import { pricingAvailabilityRepo } from '../db/repositories/pricingAvailability.repository';
import {
  calculateMixedPrivateTourPricing,
  calculateMixedShareTourPricing
} from '../../src/utils/pricingUtils';
import {
  calculateServicePricing,
  detectVehicleCapacityConflicts,
  generatePricingSimulation,
  validatePricingConfig
} from '../../src/utils/servicePricingEngine';
import {
  applySeasonalPriceToMixedQuote,
  getTodayJakartaISO,
  normalizeJakartaDate
} from '../../src/utils/seasonalPricingEngine';

type AdminPermissionKey =
  | 'manageTours'
  | 'manageFleet'
  | 'manageCMS'
  | 'manageBookings'
  | 'manageSettings'
  | 'manageFinance';

interface AdminServicesRouterDeps {
  requireAdminAuth: RequestHandler;
  requirePermission: (required: AdminPermissionKey | AdminPermissionKey[]) => RequestHandler;
}

const SERVICE_TYPE_ALIASES: Record<string, string[]> = {
  'event-gathering': ['event-gathering', 'event_gathering', 'gathering'],
  event_gathering: ['event-gathering', 'event_gathering', 'gathering'],
  gathering: ['event-gathering', 'event_gathering', 'gathering'],
  airport: ['airport', 'airport_transfer', 'airport-transfer'],
  airport_transfer: ['airport', 'airport_transfer', 'airport-transfer'],
  'airport-transfer': ['airport', 'airport_transfer', 'airport-transfer'],
  taxi: ['taxi', 'taxi_service', 'taxi-service'],
  taxi_service: ['taxi', 'taxi_service', 'taxi-service'],
  'taxi-service': ['taxi', 'taxi_service', 'taxi-service'],
  rental: ['rental', 'car_rental', 'car-rental'],
  car_rental: ['rental', 'car_rental', 'car-rental'],
  'car-rental': ['rental', 'car_rental', 'car-rental']
};

function normalizeServiceTypeKey(raw: string): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'event_gathering' || clean === 'gathering') return 'event-gathering';
  if (clean === 'airport_transfer' || clean === 'airport-transfer') return 'airport';
  if (clean === 'taxi_service' || clean === 'taxi-service') return 'taxi';
  if (clean === 'car_rental' || clean === 'car-rental') return 'rental';
  return clean;
}

export function createAdminServicesRouter({
  requireAdminAuth,
  requirePermission
}: AdminServicesRouterDeps) {
  const router = express.Router();

  // ---------------------------------------------------------------------------
  // 1. UNIFIED 6-SERVICE OVERVIEW METRICS FOR ADMIN SERVICE HUB
  // ---------------------------------------------------------------------------
  router.get('/api/admin/services/overview', requireAdminAuth, async (_req, res) => {
    try {
      const [tours, trips, batches, gatheringPackages, pricingConfigs, rentalsData, airportData, taxiData, bookingsCol] =
        await Promise.all([
          toursRepo.getAll({ all: true }),
          shareToursRepo.getAllTrips(),
          shareToursRepo.getAllBatches(),
          gatheringRepo.getPackages(false).catch(() => []),
          servicePricingRepo.getAll(),
          transportRepo.getCategoryData<any>('rentals').catch(() => null),
          transportRepo.getCategoryData<any>('airportTransfers').catch(() => null),
          transportRepo.getCategoryData<any>('taxiServices').catch(() => null),
          getCollection<any>(COLLECTIONS.BOOKINGS)
        ]);

      const bookingRows = await bookingsCol
        .aggregate<{ _id: string | null; total: number }>([
          { $group: { _id: '$serviceType', total: { $sum: 1 } } }
        ])
        .toArray();
      const bookingsByService: Record<string, number> = {};
      for (const row of bookingRows) {
        bookingsByService[String(row._id || 'other')] = Number(row.total) || 0;
      }

      const publishedTours = tours.filter((t) => !t.isArchived && !t.isDeleted && t.status !== 'draft' && t.status !== 'archived').length;
      const dynamicTours = tours.filter((t) => Boolean(t.pricingConfig)).length;

      const publishedTrips = trips.filter((t: any) => !t.isArchived && !t.isDeleted && t.status !== 'draft' && t.status !== 'archived').length;
      const dynamicTrips = trips.filter((t) => Boolean(t.pricingConfig)).length;

      const airportRoutesCount = Array.isArray(airportData?.routes)
        ? airportData.routes.length
        : Array.isArray(airportData)
          ? airportData.length
          : 0;
      const taxiRulesCount = Array.isArray(taxiData?.pricingRules)
        ? taxiData.pricingRules.length
        : Array.isArray(taxiData?.routes)
          ? taxiData.routes.length
          : 0;
      const rentalVehiclesCount = Array.isArray(rentalsData?.vehicles)
        ? rentalsData.vehicles.length
        : 0;

      const configByService: Record<string, number> = {};
      for (const cfg of pricingConfigs) {
        const key = normalizeServiceTypeKey(cfg.serviceType);
        configByService[key] = (configByService[key] || 0) + 1;
      }

      return res.json({
        services: {
          privateTour: {
            total: tours.length,
            published: publishedTours,
            dynamicConfigured: dynamicTours,
            bookings: bookingsByService['tour'] || 0
          },
          openTrip: {
            total: trips.length,
            published: publishedTrips,
            batches: batches.length,
            dynamicConfigured: dynamicTrips,
            bookings: bookingsByService['shared'] || 0
          },
          eventGathering: {
            total: gatheringPackages.length,
            dynamicConfigured: configByService['event-gathering'] || 0,
            bookings: bookingsByService['gathering'] || 0
          },
          airportTransfer: {
            total: airportRoutesCount,
            dynamicConfigured: configByService['airport'] || 0,
            bookings: bookingsByService['airport'] || 0
          },
          taxiService: {
            total: taxiRulesCount,
            dynamicConfigured: configByService['taxi'] || 0,
            bookings: bookingsByService['taxi'] || 0
          },
          carRental: {
            total: rentalVehiclesCount,
            dynamicConfigured: configByService['rental'] || 0,
            bookings: (bookingsByService['rental'] || 0) + (bookingsByService['car-rental'] || 0)
          }
        },
        totalDynamicConfigs: dynamicTours + dynamicTrips + pricingConfigs.length,
        servicePricingCount: pricingConfigs.length
      });
    } catch (error: any) {
      console.error('Error building admin services overview:', error);
      return res.status(500).json({ error: 'Gagal memuat ringkasan enam layanan.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 2. SERVICE BOOKING COUNTS FOR PROTECTED DELETE
  // ---------------------------------------------------------------------------
  router.get('/api/admin/services/booking-counts', requireAdminAuth, async (_req, res) => {
    try {
      const bookingsCol = await getCollection<any>(COLLECTIONS.BOOKINGS);
      const rows = await bookingsCol
        .find({}, { projection: { _id: 0, serviceId: 1, details: 1 } })
        .toArray();
      const counts: Record<string, number> = {};
      for (const row of rows) {
        const sid = row.serviceId ? String(row.serviceId) : '';
        if (sid) counts[sid] = (counts[sid] || 0) + 1;
        if (row.details) {
          try {
            const parsed = typeof row.details === 'string' ? JSON.parse(row.details) : row.details;
            const tid = parsed?.tripId ? String(parsed.tripId) : '';
            if (tid && tid !== sid) {
              counts[tid] = (counts[tid] || 0) + 1;
            }
          } catch {
            // ignore malformed legacy details JSON
          }
        }
      }
      return res.json({ counts });
    } catch (error: any) {
      console.error('Error fetching service booking counts:', error);
      return res.status(500).json({ error: 'Gagal menghitung riwayat booking layanan.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 3. UNIVERSAL DYNAMIC PRICING CONFIG CRUD (6 SERVICES)
  // ---------------------------------------------------------------------------
  router.get(
    '/api/admin/service-pricing',
    requireAdminAuth,
    requirePermission(['manageTours', 'manageFleet']),
    async (_req, res) => {
      try {
        const records = await servicePricingRepo.getAll();
        return res.json(records);
      } catch (error: any) {
        console.error('Error fetching service pricing configs:', error);
        return res.status(500).json({ error: 'Gagal mengambil konfigurasi harga layanan.' });
      }
    }
  );

  router.put(
    '/api/admin/service-pricing/:serviceType/:serviceId',
    requireAdminAuth,
    requirePermission(['manageTours', 'manageFleet']),
    async (req, res) => {
      try {
        const serviceType = normalizeServiceTypeKey(String(req.params.serviceType || ''));
        const serviceId = String(req.params.serviceId || '').trim();
        const pricingConfig = req.body?.pricingConfig || req.body;

        if (!serviceType || !serviceId) {
          return res.status(400).json({ error: 'serviceType dan serviceId wajib diisi.' });
        }
        const validation = validatePricingConfig(pricingConfig);
        if (!validation.valid) {
          return res.status(400).json({
            error: validation.errors[0] || 'Konfigurasi harga tidak valid.',
            errors: validation.errors
          });
        }

        const serviceName = String(req.body?.serviceName || serviceId).trim();
        const saved = await servicePricingRepo.save(serviceType, serviceId, serviceName, pricingConfig);
        return res.json(saved);
      } catch (error: any) {
        console.error('Error saving service pricing config:', error);
        return res.status(500).json({ error: error?.message || 'Gagal menyimpan konfigurasi harga layanan.' });
      }
    }
  );

  router.delete(
    '/api/admin/service-pricing/:serviceType/:serviceId',
    requireAdminAuth,
    requirePermission(['manageTours', 'manageFleet']),
    async (req, res) => {
      try {
        const rawType = String(req.params.serviceType || '').trim();
        const serviceId = String(req.params.serviceId || '').trim();
        const candidates = SERVICE_TYPE_ALIASES[rawType.toLowerCase()] || [rawType];
        for (const candidate of candidates) {
          await servicePricingRepo.remove(candidate, serviceId);
        }
        return res.json({ success: true });
      } catch (error: any) {
        console.error('Error deleting service pricing config:', error);
        return res.status(500).json({ error: 'Gagal menghapus konfigurasi harga layanan.' });
      }
    }
  );

  // ---------------------------------------------------------------------------
  // 4. AUTHORITATIVE ADMIN PRICING SIMULATION (1-100 PAX, WNI/WNA)
  // ---------------------------------------------------------------------------
  router.post('/api/admin/pricing/simulate', requireAdminAuth, async (req, res) => {
    try {
      const pricingConfig = req.body?.pricingConfig || req.body;
      const surchargeMultiplier = Math.max(1.0, Number(req.body?.surchargeMultiplier) || 1.0);
      const departureDate = normalizeJakartaDate(String(req.body?.departureDate || '').trim()) || null;
      const customPaxList = Array.isArray(req.body?.paxList)
        ? req.body.paxList.map((n: any) => Math.max(1, Math.min(500, Math.floor(Number(n) || 1))))
        : undefined;

      const validation = validatePricingConfig(pricingConfig, { requireConfirmedVehicleRanges: false });
      if (!validation.valid) {
        return res.status(400).json({
          error: validation.errors[0] || 'Konfigurasi harga tidak valid.',
          errors: validation.errors
        });
      }

      const rawSelectedVehicles = req.body?.selectedVehiclesByPax;
      const wniSelectedVehicles = rawSelectedVehicles?.wni || (rawSelectedVehicles && !rawSelectedVehicles.wni && !rawSelectedVehicles.wna ? rawSelectedVehicles : undefined);
      const wnaSelectedVehicles = rawSelectedVehicles?.wna || (rawSelectedVehicles && !rawSelectedVehicles.wni && !rawSelectedVehicles.wna ? rawSelectedVehicles : undefined);

      const vehicleConflictReport = detectVehicleCapacityConflicts(pricingConfig?.vehicleCapacityRules);
      const wniRows = generatePricingSimulation(pricingConfig, 'WNI', customPaxList, surchargeMultiplier, departureDate, wniSelectedVehicles);
      const wnaRows = generatePricingSimulation(pricingConfig, 'WNA', customPaxList, surchargeMultiplier, departureDate, wnaSelectedVehicles);

      return res.json({
        valid: true,
        method: pricingConfig.method,
        surchargeMultiplier,
        departureDate,
        warnings: validation.warnings || [],
        vehicleConflictReport,
        wni: wniRows,
        wna: wnaRows
      });
    } catch (error: any) {
      console.error('Error simulating service pricing:', error);
      return res.status(500).json({ error: 'Gagal menjalankan simulasi harga.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 5. PUBLIC AUTHORITATIVE PRICING CALCULATION (ZERO COST/MARGIN LEAK)
  // ---------------------------------------------------------------------------
  router.post('/api/pricing/calculate', async (req, res) => {
    try {
      const rawServiceType = String(req.body?.serviceType || 'private_tour').trim();
      const serviceTypeLower = rawServiceType.toLowerCase();
      const serviceId = String(req.body?.serviceId || '').trim();
      const batchId = req.body?.batchId ? String(req.body.batchId).trim() : '';
      const selectedVehicleRuleId = typeof req.body?.selectedVehicleRuleId === 'string' && req.body.selectedVehicleRuleId.trim()
        ? req.body.selectedVehicleRuleId.trim()
        : null;
      const rawNatInput = String(req.body?.nationalityType || req.body?.category || '').trim().toUpperCase();
      if (rawNatInput === 'MIXED') {
        return res.status(400).json({
          error: 'Satu booking hanya boleh memilih satu kategori kewarganegaraan (WNI atau WNA).',
          code: 'MIXED_NATIONALITY_NOT_ALLOWED'
        });
      }
      const rawNat = rawNatInput || 'WNI';
      const nationalityType: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' =
        rawNat === 'WNA_CHINA'
          ? 'WNA_CHINA'
          : rawNat === 'WNA_EUROPE'
            ? 'WNA_EUROPE'
            : rawNat === 'WNA'
              ? 'WNA'
              : 'WNI';

      const hasSplitCounts =
        req.body?.wniCount !== undefined || req.body?.wnaCount !== undefined;
      const legacyPax = Math.max(1, Math.min(200, Math.floor(Number(req.body?.pax) || 1)));
      const wniCount = hasSplitCounts
        ? Math.max(0, Math.min(200, Math.floor(Number(req.body?.wniCount) || 0)))
        : (nationalityType === 'WNI' ? legacyPax : 0);
      const wnaCount = hasSplitCounts
        ? Math.max(0, Math.min(200, Math.floor(Number(req.body?.wnaCount) || 0)))
        : (nationalityType === 'WNI' ? 0 : legacyPax);

      if (hasSplitCounts && wniCount > 0 && wnaCount > 0) {
        return res.status(400).json({
          error: 'Satu booking hanya boleh memilih satu kategori kewarganegaraan (WNI atau WNA).',
          code: 'MIXED_NATIONALITY_NOT_ALLOWED'
        });
      }

      if (hasSplitCounts && rawNatInput) {
        const isExplicitWni = rawNatInput === 'WNI';
        const isExplicitWna = rawNatInput === 'WNA' || rawNatInput === 'WNA_CHINA' || rawNatInput === 'WNA_EUROPE';
        if ((isExplicitWni && wnaCount > 0) || (isExplicitWna && wniCount > 0)) {
          return res.status(400).json({
            error: 'Kategori kewarganegaraan tidak sesuai dengan jumlah peserta yang dikirim.',
            code: 'NATIONALITY_CATEGORY_MISMATCH'
          });
        }
      }

      const resolvedNatLabel: 'WNI' | 'WNA' | 'WNA_CHINA' | 'WNA_EUROPE' =
        wnaCount > 0 ? (nationalityType === 'WNI' ? 'WNA' : nationalityType) : 'WNI';
      const totalPax = wniCount + wnaCount;
      const effectivePax = Math.max(1, totalPax);

      const selectedDate = String(req.body?.date || '').trim();

      if (!serviceId) {
        return res.status(400).json({ error: 'serviceId wajib diisi.' });
      }

      const todayIso = getTodayJakartaISO();
      const normalizedSelectedDate = normalizeJakartaDate(selectedDate) || '';

      let surchargeMultiplier = 1.0;
      if (normalizedSelectedDate) {
        const allSchedules = await schedulesRepo.getAll();
        const peakSch = allSchedules.find((s: any) => {
          const sDate = s.startDate || s.date;
          const sType = String(s.category || s.type || '').toLowerCase();
          const isPeak = sType.includes('peak') || sType.includes('high') || s.type === 'peak';
          if (isPeak && sDate === normalizedSelectedDate) return true;
          if (isPeak && s.startDate && s.endDate && normalizedSelectedDate >= s.startDate && normalizedSelectedDate <= s.endDate) return true;
          return false;
        });
        if (peakSch) {
          const peakSurcharge = Number((peakSch as any).surcharge || 0);
          surchargeMultiplier = peakSurcharge > 0 ? 1 + peakSurcharge / 100 : 1.15;
        } else {
          const [y, m, d] = normalizedSelectedDate.split('-').map(Number);
          const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
          if (dayOfWeek === 0 || dayOfWeek === 6) surchargeMultiplier = 1.15;
        }
      }

      if (serviceTypeLower === 'private_tour' || serviceTypeLower === 'private-tour' || serviceTypeLower === 'tour' || serviceTypeLower === 'main_tour') {
        const tour = await toursRepo.getById(serviceId);
        if (!tour || tour.status !== 'published' || tour.isArchived || tour.isDeleted) {
          return res.status(404).json({ error: 'Layanan tidak ditemukan.' });
        }
        const sanitizedTour = tour.pricingConfig?.isPricingDraft
          ? { ...tour, pricingConfig: undefined }
          : tour;

        if (
          sanitizedTour.pricingConfig?.vehicleCapacityRules &&
          sanitizedTour.pricingConfig.vehicleCapacityRules.length > 0
        ) {
          const vehicleReport = detectVehicleCapacityConflicts(sanitizedTour.pricingConfig.vehicleCapacityRules);
          if (vehicleReport.hasConflicts || vehicleReport.hasUnconfirmed || vehicleReport.invalidRules.length > 0) {
            return res.status(400).json({
              error: 'Konfigurasi rentang kapasitas kendaraan untuk paket ini belum dikonfirmasi Admin.',
              code: 'VEHICLE_RANGE_UNCONFIRMED'
            });
          }
        }

        let seasonalData: Awaited<ReturnType<typeof pricingAvailabilityRepo.resolveProductDatePricing>> | null = null;
        if (normalizedSelectedDate) {
          const catalogNormalWNI = Math.round(Number(sanitizedTour.startingPriceIDR || sanitizedTour.wniPrice) || 0);
          const catalogNormalWNA = Math.round(Number(sanitizedTour.wnaPriceIDR || (sanitizedTour.wnaPrice ? sanitizedTour.wnaPrice * 16000 : 0)) || 0);
          seasonalData = await pricingAvailabilityRepo.resolveProductDatePricing({
            productType: 'private_tour',
            productId: tour.id,
            departureDate: normalizedSelectedDate,
            fallbackNormalWNI: catalogNormalWNI,
            fallbackNormalWNA: catalogNormalWNA,
          });
        }

        const useSeasonalEngine = Boolean(
          seasonalData &&
            (seasonalData.config?.seasonalPricingEnabled || seasonalData.seasonal.isSeasonalOverride)
        );
        const hasProductHighSeason = Boolean(
          sanitizedTour.pricingConfig?.highSeasonRules &&
            sanitizedTour.pricingConfig.highSeasonRules.length > 0
        );

        // CRITICAL: Never double-stack legacy 1.15x weekend/schedule surcharge when seasonal or High Season rules exist
        const effectiveMultiplier = (useSeasonalEngine || hasProductHighSeason) ? 1.0 : surchargeMultiplier;
        const baseMixed = calculateMixedPrivateTourPricing(
          sanitizedTour,
          wniCount,
          wnaCount,
          effectiveMultiplier,
          normalizedSelectedDate || null,
          selectedVehicleRuleId
        );

        let mixed = baseMixed;
        if (useSeasonalEngine && seasonalData && seasonalData.seasonal.isSeasonalOverride) {
          const seasonalVehicleOptions = Array.isArray(baseMixed.availableVehicleOptions)
            ? baseMixed.availableVehicleOptions.map(opt => {
                const appliedOpt = applySeasonalPriceToMixedQuote({
                  baseWniUnitIDR: wniCount > 0 ? opt.pricePerPersonIDR : 0,
                  baseWnaUnitIDR: wnaCount > 0 ? opt.pricePerPersonIDR : 0,
                  baseWniSubtotalIDR: wniCount > 0 ? opt.totalSellingIDR : 0,
                  baseWnaSubtotalIDR: wnaCount > 0 ? opt.totalSellingIDR : 0,
                  wniCount,
                  wnaCount,
                  seasonal: seasonalData!.seasonal,
                });
                const optUnit = wniCount > 0 ? appliedOpt.wniUnitPriceIDR : appliedOpt.wnaUnitPriceIDR;
                return {
                  ...opt,
                  totalSellingIDR: appliedOpt.totalPriceIDR,
                  pricePerPersonIDR: optUnit,
                };
              })
            : undefined;

          if (!baseMixed.requiresVehicleSelection) {
            const applied = applySeasonalPriceToMixedQuote({
              baseWniUnitIDR: baseMixed.wniUnitPriceIDR,
              baseWnaUnitIDR: baseMixed.wnaUnitPriceIDR,
              baseWniSubtotalIDR: baseMixed.wniSubtotalIDR,
              baseWnaSubtotalIDR: baseMixed.wnaSubtotalIDR,
              wniCount: baseMixed.wniCount,
              wnaCount: baseMixed.wnaCount,
              seasonal: seasonalData.seasonal,
            });
            mixed = {
              ...baseMixed,
              wniUnitPriceIDR: applied.wniUnitPriceIDR,
              wnaUnitPriceIDR: applied.wnaUnitPriceIDR,
              wniSubtotalIDR: applied.wniSubtotalIDR,
              wnaSubtotalIDR: applied.wnaSubtotalIDR,
              totalPriceIDR: applied.totalPriceIDR,
              totalPriceUSD: Math.round(applied.totalPriceIDR / 16000),
              surchargeMultiplier: 1.0,
              availableVehicleOptions: seasonalVehicleOptions,
            };
          } else {
            mixed = {
              ...baseMixed,
              surchargeMultiplier: 1.0,
              availableVehicleOptions: seasonalVehicleOptions,
            };
          }
        }

        const legacyUnitIDR = nationalityType === 'WNI' ? mixed.wniUnitPriceIDR : mixed.wnaUnitPriceIDR;
        const resolvedUnitIDR = hasSplitCounts
          ? (mixed.wniCount > 0 && mixed.wnaCount === 0 ? mixed.wniUnitPriceIDR : mixed.wnaCount > 0 && mixed.wniCount === 0 ? mixed.wnaUnitPriceIDR : 0)
          : legacyUnitIDR;

        return res.json({
          serviceType: 'private_tour',
          serviceId: tour.id,
          pax: effectivePax,
          nationalityType: resolvedNatLabel,
          wniCount: mixed.wniCount,
          wnaCount: mixed.wnaCount,
          totalPax: mixed.totalPax,
          wniAvailable: mixed.wniAvailable,
          wnaAvailable: mixed.wnaAvailable,
          wniUnitPriceIDR: mixed.wniUnitPriceIDR,
          wnaUnitPriceIDR: mixed.wnaUnitPriceIDR,
          wniSubtotalIDR: mixed.wniSubtotalIDR,
          wnaSubtotalIDR: mixed.wnaSubtotalIDR,
          unitPriceIDR: resolvedUnitIDR,
          unitPriceUSD: Math.round(resolvedUnitIDR / 16000),
          totalPriceIDR: mixed.totalPriceIDR,
          totalPriceUSD: mixed.totalPriceUSD,
          surchargeMultiplier: mixed.surchargeMultiplier,
          pricingPublished: mixed.pricingPublished,
          unavailableReasons: mixed.unavailableReasons,
          highSeasonInfo: mixed.highSeasonInfo || null,
          selectedVehicleRuleId: mixed.selectedVehicleRuleId || null,
          selectedVehicleName: mixed.selectedVehicleName || null,
          requiresVehicleSelection: Boolean(mixed.requiresVehicleSelection),
          availableVehicleOptions: mixed.availableVehicleOptions || [],
          seasonalPricing: seasonalData ? seasonalData.seasonal : null,
          dateAvailability: seasonalData ? seasonalData.availability : null
        });
      }

      if (serviceTypeLower === 'share_tour' || serviceTypeLower === 'share-tour' || serviceTypeLower === 'open-trip' || serviceTypeLower === 'shared') {
        const trip = await shareToursRepo.getTripById(serviceId);
        if (!trip || trip.status === 'archived' || trip.status === 'draft' || (trip as any).isArchived || (trip as any).isDeleted) {
          return res.status(404).json({ error: 'Open Trip tidak ditemukan.' });
        }
        let batch: any = null;
        if (batchId) {
          batch = await shareToursRepo.getBatchById(batchId);
          if (
            !batch ||
            (batch.tripId !== trip.id && (!trip.slug || batch.tripId !== trip.slug)) ||
            batch.isArchived ||
            batch.isDeleted ||
            String(batch.status || '').toLowerCase() !== 'open' ||
            Number(batch.availableSeats || 0) <= 0 ||
            (batch.departureDate && String(batch.departureDate).slice(0, 10) < todayIso)
          ) {
            return res.status(400).json({ error: 'Jadwal batch tidak tersedia atau sudah berakhir.', code: 'BATCH_UNAVAILABLE' });
          }
        }
        const sanitizedTrip = trip.pricingConfig?.isPricingDraft
          ? { ...trip, pricingConfig: undefined }
          : trip;
        const baseMixed = calculateMixedShareTourPricing(
          sanitizedTrip,
          batch,
          wniCount,
          wnaCount
        );

        const shareDepartureDate = normalizeJakartaDate(batch?.departureDate || normalizedSelectedDate) || '';
        let seasonalData: Awaited<ReturnType<typeof pricingAvailabilityRepo.resolveProductDatePricing>> | null = null;
        if (shareDepartureDate) {
          const fallbackNormalWNI = Math.round(
            Number(batch?.price || sanitizedTrip.startingPriceIDR || sanitizedTrip.wniPrice || sanitizedTrip.price) || 0
          );
          const fallbackNormalWNA = Math.round(
            Number(batch?.wnaPriceIDR || sanitizedTrip.wnaPriceIDR || (sanitizedTrip.startingPrice ? sanitizedTrip.startingPrice * 16000 : 0)) || 0
          );
          seasonalData = await pricingAvailabilityRepo.resolveProductDatePricing({
            productType: 'share_tour',
            productId: trip.id,
            departureDate: shareDepartureDate,
            fallbackNormalWNI,
            fallbackNormalWNA,
          });
        }

        let mixed = baseMixed;
        if (
          seasonalData &&
          (seasonalData.config?.seasonalPricingEnabled || seasonalData.seasonal.isSeasonalOverride) &&
          seasonalData.seasonal.isSeasonalOverride
        ) {
          const applied = applySeasonalPriceToMixedQuote({
            baseWniUnitIDR: baseMixed.wniUnitPriceIDR,
            baseWnaUnitIDR: baseMixed.wnaUnitPriceIDR,
            baseWniSubtotalIDR: baseMixed.wniSubtotalIDR,
            baseWnaSubtotalIDR: baseMixed.wnaSubtotalIDR,
            wniCount: baseMixed.wniCount,
            wnaCount: baseMixed.wnaCount,
            seasonal: seasonalData.seasonal,
          });
          mixed = {
            ...baseMixed,
            wniUnitPriceIDR: applied.wniUnitPriceIDR,
            wnaUnitPriceIDR: applied.wnaUnitPriceIDR,
            wniSubtotalIDR: applied.wniSubtotalIDR,
            wnaSubtotalIDR: applied.wnaSubtotalIDR,
            totalPriceIDR: applied.totalPriceIDR,
            totalPriceUSD: Math.round(applied.totalPriceIDR / 16000),
          };
        }

        const legacyUnitIDR = nationalityType === 'WNI' ? mixed.wniUnitPriceIDR : mixed.wnaUnitPriceIDR;
        const resolvedUnitIDR = hasSplitCounts
          ? (mixed.wniCount > 0 && mixed.wnaCount === 0 ? mixed.wniUnitPriceIDR : mixed.wnaCount > 0 && mixed.wniCount === 0 ? mixed.wnaUnitPriceIDR : 0)
          : legacyUnitIDR;

        return res.json({
          serviceType: 'share_tour',
          serviceId: trip.id,
          batchId: batch?.id || null,
          pax: effectivePax,
          nationalityType: resolvedNatLabel,
          wniCount: mixed.wniCount,
          wnaCount: mixed.wnaCount,
          totalPax: mixed.totalPax,
          wniAvailable: mixed.wniAvailable,
          wnaAvailable: mixed.wnaAvailable,
          wniUnitPriceIDR: mixed.wniUnitPriceIDR,
          wnaUnitPriceIDR: mixed.wnaUnitPriceIDR,
          wniSubtotalIDR: mixed.wniSubtotalIDR,
          wnaSubtotalIDR: mixed.wnaSubtotalIDR,
          unitPriceIDR: resolvedUnitIDR,
          unitPriceUSD: Math.round(resolvedUnitIDR / 16000),
          totalPriceIDR: mixed.totalPriceIDR,
          totalPriceUSD: mixed.totalPriceUSD,
          surchargeMultiplier: 1.0,
          pricingPublished: mixed.pricingPublished,
          unavailableReasons: mixed.unavailableReasons,
          seasonalPricing: seasonalData ? seasonalData.seasonal : null,
          dateAvailability: seasonalData ? seasonalData.availability : null
        });
      }

      // Universal 6-service lookup (Event & Gathering, Airport Transfer, Taxi Service, Car Rental)
      const aliasList = SERVICE_TYPE_ALIASES[serviceTypeLower] || [rawServiceType];
      let storedConfig = null;
      for (const candidate of aliasList) {
        storedConfig = await servicePricingRepo.getByService(candidate, serviceId);
        if (storedConfig) break;
      }

      if (!storedConfig || storedConfig.pricingConfig?.isPricingDraft) {
        return res.status(404).json({ error: 'Konfigurasi harga layanan belum dipublikasikan atau tidak ditemukan.', pricingPublished: false });
      }

      const calc = calculateServicePricing(storedConfig.pricingConfig, effectivePax, nationalityType, surchargeMultiplier);
      const unitPriceIDR = Math.round(calc.pricePerPersonIDR);
      const totalPriceIDR = Math.round(calc.totalSellingIDR);
      return res.json({
        serviceType: normalizeServiceTypeKey(rawServiceType),
        serviceId,
        pax: effectivePax,
        nationalityType,
        surchargeMultiplier,
        unitPriceIDR,
        unitPriceUSD: Math.round(unitPriceIDR / 16000),
        totalPriceIDR,
        totalPriceUSD: Math.round(totalPriceIDR / 16000),
        pricingPublished: totalPriceIDR > 0
      });
    } catch (error: any) {
      console.error('Error calculating public service price:', error);
      return res.status(500).json({ error: 'Gagal menghitung harga layanan.' });
    }
  });

  return router;
}
