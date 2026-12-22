/**
 * ============================================================================
 * SMART JOURNEY — COMPREHENSIVE TEST SUITE
 * Product: TS – 1D Bromo Sunrise Amazing Tour
 *
 * Verifies:
 * 1. Canonical product specification (identity, Draft status, zero fake photos,
 *    5-item galleryChecklist, 3 highlights, 11 Day 1 itinerary items, Include,
 *    Exclude, 6 FAQs).
 * 2. Idempotent MongoDB persistence & duplicate protection (id + normalized name,
 *    strict smartjourney_production isolation guard).
 * 3. Vehicle capacity overlap detection & non-guessing guard (all 4 overlapping
 *    raw pairs + 5 unconfirmed rules blocked from silent guessing & publishing).
 * 4. Publish readiness validation (requires >=1 real uploaded photo AND
 *    confirmed non-overlapping vehicle ranges).
 * 5. Exact cost component & Jeep capacity math (WNI max 5/Jeep, WNA max 4/Jeep).
 * 6. Exact 30% markup on cost (applied ONCE) + High Season surcharge formula:
 *    Harga Akhir = (Biaya Dasar * 1.30) + (Surcharge per Peserta * Jumlah Peserta)
 *    with ZERO weekend 1.15x double-stacking.
 * 7. Full participant sweep (1..20 WNI & 1..22 WNA): zero NaN, zero Rp 0,
 *    zero negative values.
 * ============================================================================
 */

import assert from 'node:assert/strict';
import {
  TS_BROMO_COLLECTION,
  TS_BROMO_TARGET_DB,
  TS_BROMO_TOUR_ID,
  TS_BROMO_TOUR_NAME,
  buildTsBromoPricingConfig,
  buildTsBromoTourSeed
} from '../server/db/migrations/tsBromoSunriseTourSeed';
import { executeProvisionTsBromoTour } from '../server/db/migrations/provisionTsBromoTour';
import {
  calculateServicePricing,
  detectVehicleCapacityConflicts,
  generatePricingSimulation,
  resolveActiveHighSeasonRule,
  validatePricingConfig,
  validateTourForPublishing,
  type ServicePricingConfig
} from '../src/utils/servicePricingEngine';
import { calculateMixedPrivateTourPricing } from '../src/utils/pricingUtils';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error('       ', err instanceof Error ? err.message : err);
  }
}

function createInMemoryMockDb(initialDocs: Record<string, any>[] = []) {
  const store: Record<string, any>[] = initialDocs.map((d) => ({ ...d }));

  const mockDb = {
    collection: (_name: string) => ({
      find: (query: any = {}) => ({
        toArray: async () =>
          store.filter((doc) => {
            if (query?.isDeleted?.$ne === true && doc.isDeleted === true) return false;
            return true;
          })
      }),
      insertOne: async (doc: any) => {
        store.push(JSON.parse(JSON.stringify(doc)));
        return { insertedId: doc.id };
      },
      findOne: async (query: any = {}) => {
        const found = store.find((doc) => {
          if (query.id && doc.id !== query.id) return false;
          return true;
        });
        return found ? JSON.parse(JSON.stringify(found)) : null;
      }
    })
  };

  return { mockDb, store };
}

/**
 * Helper: simulates an Admin resolving and explicitly confirming clean,
 * non-overlapping vehicle capacity ranges for testing post-confirmation math.
 */
function buildConfirmedPricingConfig(): ServicePricingConfig {
  const cfg = buildTsBromoPricingConfig();
  cfg.isPricingDraft = false;
  cfg.vehicleCapacityRules = [
    {
      id: 'ts-bromo-veh-small-all',
      name: 'Transportasi Reguler (Kelompok Kecil)',
      participantCategory: 'all',
      minPax: 1,
      maxPax: 5,
      costPerVehicleIDR: 930000,
      confirmed: true
    },
    {
      id: 'ts-bromo-veh-wni-hiace',
      name: 'Hiace (Kelompok Besar WNI)',
      participantCategory: 'WNI',
      minPax: 6,
      maxPax: 14,
      costPerVehicleIDR: 1300000,
      confirmed: true
    },
    {
      id: 'ts-bromo-veh-wni-large',
      name: 'Kendaraan Kapasitas Besar (WNI)',
      participantCategory: 'WNI',
      minPax: 15,
      maxPax: 20,
      costPerVehicleIDR: 1600000,
      confirmed: true
    },
    {
      id: 'ts-bromo-veh-wna-large',
      name: 'Transportasi Kelompok Besar (WNA)',
      participantCategory: 'WNA',
      minPax: 6,
      maxPax: 12,
      costPerVehicleIDR: 1300000,
      confirmed: true
    },
    {
      id: 'ts-bromo-veh-wna-xlarge',
      name: 'Transportasi Kapasitas Besar (WNA)',
      participantCategory: 'WNA',
      minPax: 13,
      maxPax: 22,
      costPerVehicleIDR: 1600000,
      confirmed: true
    }
  ];
  return cfg;
}

async function run() {
  console.log('\n=== SMART JOURNEY: TS – 1D BROMO SUNRISE AMAZING TOUR TEST SUITE ===\n');

  await test('1. Canonical product seed matches exact identity, Draft status, zero fake photos, and content', () => {
    const seed = buildTsBromoTourSeed('2026-12-01T00:00:00.000Z');
    assert.equal(seed.id, TS_BROMO_TOUR_ID);
    assert.equal(seed.name, 'TS – 1D Bromo Sunrise Amazing Tour');
    assert.ok(seed.name.startsWith('TS '), 'Nama produk wajib memuat prefiks TS');
    assert.equal(seed.category, 'Java');
    assert.equal(seed.location, 'Probolinggo, Jawa Timur, Indonesia');
    assert.equal(seed.duration, '1 Hari 1 Malam (1D1N)');
    assert.equal(seed.days, 1);
    assert.equal(seed.nights, 1);
    assert.equal(seed.status, 'draft');
    assert.equal(seed.image, '', 'Tidak boleh ada URL foto palsu atau fallback');
    assert.deepEqual(seed.gallery, [], 'Galeri awal harus kosong sampai Admin unggah foto asli');
    assert.equal(seed.galleryChecklist?.length, 5);
    assert.deepEqual(seed.galleryChecklist, [
      'Golden Sunrise Gunung Bromo',
      'Panorama Sunrise Point',
      'Bukit Widodaren',
      'Kawah Bromo',
      'Pasir Berbisik'
    ]);
    assert.equal(seed.highlights.length, 3);
    assert.ok(seed.highlights[0].includes('Bromo Golden Sunrise'));
    assert.ok(seed.highlights[1].includes('Explore Widodaren & Bromo Crater'));
    assert.ok(seed.highlights[2].includes('Bromo Desert Adventure'));
    assert.equal(seed.itinerary.length, 11);
    assert.ok(seed.itinerary[0].includes('23:30') && seed.itinerary[0].includes('Penjemputan peserta'));
    assert.ok(
      seed.itinerary[10].includes('Setelah 11:30') &&
        seed.itinerary[10].includes('Perjalanan kembali ke titik pengantaran')
    );
    assert.equal(seed.includes?.length, 4);
    assert.equal(seed.excludes?.length, 3);
    assert.equal(seed.faq?.length, 6);
  });

  await test('2. Idempotent provisioner persists to smartjourney_production.tours and prevents duplicates', async () => {
    const { mockDb, store } = createInMemoryMockDb();
    const deps = {
      requireProduction: true,
      vercelEnv: 'production',
      resolveUri: () => ({ uri: 'mongodb+srv://redacted-host/smartjourney_production', source: 'STORAGE_MONGODB_URI' as const }),
      connectDb: async () => ({ db: mockDb as any, dbName: TS_BROMO_TARGET_DB })
    };

    const first = await executeProvisionTsBromoTour(deps);
    assert.equal(first.httpStatus, 201);
    assert.equal(first.body.result, 'INSERTED');
    assert.equal(first.body.databaseName, 'smartjourney_production');
    assert.equal(first.body.collection, TS_BROMO_COLLECTION);
    assert.equal(first.body.status, 'draft');
    assert.equal(first.body.verifiedPersisted, true);
    assert.equal(store.length, 1);
    assert.equal(store[0].name, TS_BROMO_TOUR_NAME);

    // Second run must skip without creating duplicate
    const second = await executeProvisionTsBromoTour(deps);
    assert.equal(second.httpStatus, 200);
    assert.equal(second.body.result, 'SKIPPED_ALREADY_EXISTS');
    assert.equal(store.length, 1);

    // Normalized name duplicate check (different hyphen & casing)
    const { mockDb: dupDb, store: dupStore } = createInMemoryMockDb([
      { id: 'tour-other-id', name: 'ts - 1d bromo sunrise amazing tour', status: 'draft' }
    ]);
    const third = await executeProvisionTsBromoTour({
      ...deps,
      connectDb: async () => ({ db: dupDb as any, dbName: TS_BROMO_TARGET_DB })
    });
    assert.equal(third.body.result, 'SKIPPED_ALREADY_EXISTS');
    assert.equal(dupStore.length, 1);
  });

  await test('3. Provisioner rejects non-production database when requireProduction is enabled', async () => {
    const { mockDb, store } = createInMemoryMockDb();
    const resPreviewEnv = await executeProvisionTsBromoTour({
      requireProduction: true,
      vercelEnv: 'preview',
      resolveUri: () => ({ uri: 'mongodb+srv://redacted-host/smartjourney_preview', source: 'STORAGE_MONGODB_URI' }),
      connectDb: async () => ({ db: mockDb as any, dbName: 'smartjourney_preview' })
    });
    assert.equal(resPreviewEnv.httpStatus, 403);
    assert.equal(resPreviewEnv.body.result, 'FAILED');
    assert.equal(store.length, 0);

    const resWrongDb = await executeProvisionTsBromoTour({
      requireProduction: true,
      vercelEnv: 'production',
      resolveUri: () => ({ uri: 'mongodb+srv://redacted-host/smartjourney_preview', source: 'STORAGE_MONGODB_URI' }),
      connectDb: async () => ({ db: mockDb as any, dbName: 'smartjourney_preview' })
    });
    assert.equal(resWrongDb.httpStatus, 403);
    assert.equal(resWrongDb.body.result, 'FAILED');
    assert.equal(store.length, 0);
  });

  await test('4. Raw vehicle capacity rules detect all 4 overlaps & 5 unconfirmed rules and never silently guess', () => {
    const seed = buildTsBromoTourSeed();
    const cfg = seed.pricingConfig!;
    const report = detectVehicleCapacityConflicts(cfg.vehicleCapacityRules);

    assert.equal(report.hasConflicts, true);
    assert.equal(report.hasUnconfirmed, true);
    assert.equal(report.unconfirmedRules.length, 5);
    assert.ok(report.conflicts.length >= 4, `Expected >= 4 overlaps, got ${report.conflicts.length}`);

    // Verify specific overlapping pairs are explicitly caught
    const overlapPairs = report.conflicts.map((o) => `${o.nationality}:${o.overlapStart}-${o.overlapEnd}`);
    assert.ok(overlapPairs.includes('WNI:1-5'), 'Must catch WNI 1–5 vs Hiace 1–14 overlap');
    assert.ok(overlapPairs.includes('WNI:12-14'), 'Must catch WNI Hiace 1–14 vs Large 12–20 overlap');
    assert.ok(overlapPairs.includes('WNA:1-5'), 'Must catch WNA 1–5 vs Large 1–22 overlap');
    assert.ok(overlapPairs.includes('WNA:6-12'), 'Must catch WNA 6–12 vs Large 1–22 overlap');

    // Calculation must NOT silently pick a vehicle when unconfirmed/overlapping
    const wniCalc = calculateServicePricing(cfg, 4, 'WNI', 1.0, '2026-12-10');
    assert.equal(wniCalc.totalSellingIDR, 0);
    assert.ok(wniCalc.vehicleConflict && wniCalc.vehicleConflict.length > 0);

    const wnaCalc = calculateServicePricing(cfg, 8, 'WNA', 1.0, '2026-12-10');
    assert.equal(wnaCalc.totalSellingIDR, 0);
    assert.ok(wnaCalc.vehicleConflict && wnaCalc.vehicleConflict.length > 0);

    // Draft validation allows saving with warnings; Publish validation blocks hard
    const draftVal = validatePricingConfig(cfg, { requireConfirmedVehicleRanges: false });
    assert.equal(draftVal.valid, true);
    assert.ok((draftVal.warnings || []).length > 0);

    const pubVal = validateTourForPublishing(seed);
    assert.equal(pubVal.valid, false);
    assert.ok(pubVal.errors.some((e) => e.toLowerCase().includes('foto')));
    assert.ok(
      pubVal.errors.some((e) => e.toLowerCase().includes('tumpang tindih') || e.toLowerCase().includes('konfirmasi'))
    );
  });

  await test('5. Jeep capacity scales automatically (WNI max 5/Jeep, WNA max 4/Jeep)', () => {
    const cfg = buildConfirmedPricingConfig();

    const wni5 = calculateServicePricing(cfg, 5, 'WNI', 1.0, '2026-11-10');
    const jeepWni5 = wni5.componentBreakdown.find((b) => b.id === 'ts-bromo-jeep-wni');
    assert.equal(jeepWni5?.unitsUsed, 1);
    assert.equal(jeepWni5?.subtotal, 600000);

    const wni6 = calculateServicePricing(cfg, 6, 'WNI', 1.0, '2026-11-10');
    const jeepWni6 = wni6.componentBreakdown.find((b) => b.id === 'ts-bromo-jeep-wni');
    assert.equal(jeepWni6?.unitsUsed, 2);
    assert.equal(jeepWni6?.subtotal, 1200000);

    const wna4 = calculateServicePricing(cfg, 4, 'WNA', 1.0, '2026-11-10');
    const jeepWna4 = wna4.componentBreakdown.find((b) => b.id === 'ts-bromo-jeep-wna');
    assert.equal(jeepWna4?.unitsUsed, 1);
    assert.equal(jeepWna4?.subtotal, 600000);

    const wna5 = calculateServicePricing(cfg, 5, 'WNA', 1.0, '2026-11-10');
    const jeepWna5 = wna5.componentBreakdown.find((b) => b.id === 'ts-bromo-jeep-wna');
    assert.equal(jeepWna5?.unitsUsed, 2);
    assert.equal(jeepWna5?.subtotal, 1200000);
  });

  await test('6. Exact 30% markup once + High Season post-markup surcharge (ZERO 1.15x weekend stacking)', () => {
    const cfg = buildConfirmedPricingConfig();

    // Case A: 2 WNI on Normal weekday (2026-11-10)
    // Cost = Vehicle 930,000 + 1 Jeep 600,000 + 2*79,000 + 2*25,000 + Toll 200,000 = 1,938,000
    // Markup 30% = 581,400 -> Total Selling = 2,519,400
    const wni2Normal = calculateServicePricing(cfg, 2, 'WNI', 1.0, '2026-11-10');
    assert.equal(wni2Normal.totalModalIDR, 1938000);
    assert.equal(wni2Normal.markupAmountIDR, 581400);
    assert.equal(wni2Normal.baseSellingIDR, 2519400);
    assert.equal(wni2Normal.highSeasonSurchargeTotalIDR, 0);
    assert.equal(wni2Normal.totalSellingIDR, 2519400);
    assert.equal(wni2Normal.pricePerPersonIDR, 1259700);
    assert.equal(wni2Normal.profitIDR, 581400);

    // Case B: 2 WNI on High Season (2026-12-28)
    // Harga Akhir = (1,938,000 * 1.30) + (60,000 * 2) = 2,519,400 + 120,000 = 2,639,400
    const wni2HS = calculateServicePricing(cfg, 2, 'WNI', 1.0, '2026-12-28');
    assert.equal(wni2HS.totalModalIDR, 1938000);
    assert.equal(wni2HS.baseSellingIDR, 2519400);
    assert.equal(wni2HS.highSeasonApplied, true);
    assert.equal(wni2HS.highSeasonSurchargePerPaxIDR, 60000);
    assert.equal(wni2HS.highSeasonSurchargeTotalIDR, 120000);
    assert.equal(wni2HS.totalSellingIDR, 2639400);
    assert.equal(wni2HS.pricePerPersonIDR, 1319700);
    // High Season surcharge must NOT be marked up by 30%
    assert.equal(wni2HS.totalSellingIDR - wni2Normal.totalSellingIDR, 120000);

    // Case C: 5 WNA on High Season (2027-01-01)
    // Cost = Vehicle 930,000 + 2 Jeeps 1,200,000 + 5*255,000 + 5*35,000 + Toll 200,000
    //      = 930,000 + 1,200,000 + 1,275,000 + 175,000 + 200,000 = 3,780,000
    // Base Selling (30% markup) = 3,780,000 * 1.30 = 4,914,000
    // High Season WNA = 5 * 100,000 = 500,000
    // Total Selling = 5,414,000
    const wna5HS = calculateServicePricing(cfg, 5, 'WNA', 1.0, '2027-01-01');
    assert.equal(wna5HS.totalModalIDR, 3780000);
    assert.equal(wna5HS.baseSellingIDR, 4914000);
    assert.equal(wna5HS.highSeasonApplied, true);
    assert.equal(wna5HS.highSeasonSurchargeTotalIDR, 500000);
    assert.equal(wna5HS.totalSellingIDR, 5414000);

    // Case D: Boundary dates outside High Season (2026-12-24 & 2027-01-06) + Saturday (2026-12-19)
    assert.equal(resolveActiveHighSeasonRule(cfg.highSeasonRules, '2026-12-24'), null);
    assert.equal(resolveActiveHighSeasonRule(cfg.highSeasonRules, '2027-01-06'), null);
    assert.ok(resolveActiveHighSeasonRule(cfg.highSeasonRules, '2026-12-25'));
    assert.ok(resolveActiveHighSeasonRule(cfg.highSeasonRules, '2027-01-05'));

    // Even if a legacy 1.15 multiplier is mistakenly passed while highSeasonRules exist,
    // calculateServicePricing must NOT double-stack 1.15x!
    const wni2Sat = calculateServicePricing(cfg, 2, 'WNI', 1.15, '2026-12-19');
    assert.equal(wni2Sat.highSeasonApplied, false);
    assert.equal(wni2Sat.totalSellingIDR, 2519400);

    // Verify through calculateMixedPrivateTourPricing wrapper as used by TourDetailView & checkout
    const confirmedTour = {
      ...buildTsBromoTourSeed(),
      image: '/uploads/real-bromo-sunrise.jpg',
      gallery: ['/uploads/real-bromo-sunrise.jpg'],
      pricingConfig: cfg
    };
    const mixedHS = calculateMixedPrivateTourPricing(confirmedTour, 2, 0, 1.15, '2026-12-28');
    assert.equal(mixedHS.totalPriceIDR, 2639400);
    assert.equal(mixedHS.highSeasonInfo?.applied, true);
    assert.equal(mixedHS.highSeasonInfo?.surchargeTotalIDR, 120000);
  });

  await test('7. Full participant sweep (1..20 WNI & 1..22 WNA) and Publish check after Admin confirmation', () => {
    const cfg = buildConfirmedPricingConfig();
    const readyTour = {
      ...buildTsBromoTourSeed(),
      image: '/uploads/real-bromo-sunrise.jpg',
      gallery: ['/uploads/real-bromo-sunrise.jpg'],
      pricingConfig: cfg
    };

    const publishCheck = validateTourForPublishing(readyTour);
    assert.equal(publishCheck.valid, true, `Expected valid publish check, got: ${publishCheck.errors.join('; ')}`);

    for (let pax = 1; pax <= 20; pax++) {
      const normal = calculateServicePricing(cfg, pax, 'WNI', 1.0, '2026-11-10');
      const hs = calculateServicePricing(cfg, pax, 'WNI', 1.0, '2026-12-30');
      assert.ok(Number.isFinite(normal.totalSellingIDR) && normal.totalSellingIDR > 0);
      assert.ok(Number.isFinite(normal.pricePerPersonIDR) && normal.pricePerPersonIDR > 0);
      assert.ok(normal.profitIDR > 0);
      assert.equal(hs.totalSellingIDR - normal.totalSellingIDR, pax * 60000);
    }

    for (let pax = 1; pax <= 22; pax++) {
      const normal = calculateServicePricing(cfg, pax, 'WNA', 1.0, '2026-11-10');
      const hs = calculateServicePricing(cfg, pax, 'WNA', 1.0, '2026-12-30');
      assert.ok(Number.isFinite(normal.totalSellingIDR) && normal.totalSellingIDR > 0);
      assert.ok(Number.isFinite(normal.pricePerPersonIDR) && normal.pricePerPersonIDR > 0);
      assert.ok(normal.profitIDR > 0);
      assert.equal(hs.totalSellingIDR - normal.totalSellingIDR, pax * 100000);
    }

    const sim = generatePricingSimulation(cfg, 'WNI', [1, 2, 5, 6, 14, 15, 20], 1.0, '2026-12-28');
    assert.equal(sim.length, 7);
    assert.ok(sim.every((r) => r.highSeasonApplied && r.totalSellingIDR > 0 && !r.vehicleConflict));
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Fatal test suite error:', err);
  process.exit(1);
});
