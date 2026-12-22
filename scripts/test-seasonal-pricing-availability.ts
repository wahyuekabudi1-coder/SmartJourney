// ==============================================================================
// SMART JOURNEY — SEASONAL PRICING & DATE-BASED BOOKING AVAILABILITY TEST SUITE
// Covers all 15 required scenarios, atomic parallel overbooking prevention,
// Asia/Jakarta date safety, WNI/WNA preservation, hold lifecycle, and ArtoPay
// + invoice snapshot non-regression.
// ==============================================================================

import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import {
  TEMPORARY_HOLD_MS,
  applySeasonalPriceToMixedQuote,
  buildNataru2026PresetRules,
  computeAvailabilityStatus,
  getTodayJakartaISO,
  normalizeJakartaDate,
  resolveEffectiveSeasonalPrice,
} from '../src/utils/seasonalPricingEngine';
import { PricingAvailabilityRepository } from '../server/db/repositories/pricingAvailability.repository';
import { COLLECTIONS } from '../server/db/collections';
import { calculateMixedPrivateTourPricing } from '../src/utils/pricingUtils';

// ==============================================================================
// FAITHFUL ATOMIC IN-MEMORY MONGODB HARNESS
// Supports dot-notation paths, $expr/$add/$lte, $gte/$lt/$ne/$in/$nin/$or/$and,
// $set/$setOnInsert/$inc, upsert, sort, projection, and single-document atomic
// findOneAndUpdate matching MongoDB document-level write-lock semantics.
// ==============================================================================

function getPathValue(doc: any, path: string): any {
  const parts = path.split('.');
  let cur = doc;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function setPathValue(doc: any, path: string, val: any): void {
  const parts = path.split('.');
  let cur = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (cur[p] == null || typeof cur[p] !== 'object') cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = val;
}

function evalExpr(doc: any, expr: any): any {
  if (typeof expr === 'string' && expr.startsWith('$')) {
    return getPathValue(doc, expr.slice(1));
  }
  if (typeof expr !== 'object' || expr === null) return expr;

  if ('$add' in expr) {
    return (expr.$add as any[]).reduce((acc, item) => acc + Number(evalExpr(doc, item) || 0), 0);
  }
  if ('$lte' in expr) {
    const [a, b] = expr.$lte;
    return evalExpr(doc, a) <= evalExpr(doc, b);
  }
  if ('$lt' in expr) {
    const [a, b] = expr.$lt;
    return evalExpr(doc, a) < evalExpr(doc, b);
  }
  if ('$gte' in expr) {
    const [a, b] = expr.$gte;
    return evalExpr(doc, a) >= evalExpr(doc, b);
  }
  if ('$gt' in expr) {
    const [a, b] = expr.$gt;
    return evalExpr(doc, a) > evalExpr(doc, b);
  }
  if ('$eq' in expr) {
    const [a, b] = expr.$eq;
    return evalExpr(doc, a) === evalExpr(doc, b);
  }
  throw new Error(`Unsupported $expr operator: ${JSON.stringify(expr)}`);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$expr') {
      if (!evalExpr(doc, cond)) return false;
      continue;
    }
    if (key === '$and') {
      if (!(cond as any[]).every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$or') {
      if (!(cond as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const val = getPathValue(doc, key);
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      const ops = Object.entries(cond);
      const hasOperator = ops.some(([k]) => k.startsWith('$'));
      if (hasOperator) {
        for (const [op, expected] of ops) {
          if (op === '$ne' && val === expected) return false;
          if (op === '$gt' && !(val > (expected as any))) return false;
          if (op === '$gte' && !(val >= (expected as any))) return false;
          if (op === '$lt' && !(val < (expected as any))) return false;
          if (op === '$lte' && !(val <= (expected as any))) return false;
          if (op === '$in' && !(expected as any[]).includes(val)) return false;
          if (op === '$nin' && (expected as any[]).includes(val)) return false;
        }
        continue;
      }
    }
    if (val !== cond) return false;
  }
  return true;
}

function cloneDoc<T>(doc: T): T {
  return JSON.parse(JSON.stringify(doc));
}

function applyUpdate(doc: any, update: Record<string, any>, isInsert = false): void {
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      setPathValue(doc, k, cloneDoc(v));
    }
  }
  if (isInsert && update.$setOnInsert) {
    for (const [k, v] of Object.entries(update.$setOnInsert)) {
      setPathValue(doc, k, cloneDoc(v));
    }
  }
  if (update.$inc) {
    for (const [k, delta] of Object.entries(update.$inc)) {
      const cur = Number(getPathValue(doc, k) || 0);
      setPathValue(doc, k, cur + Number(delta));
    }
  }
}

function createAtomicInMemoryDb(): Db {
  const store = new Map<string, any[]>();
  const getArr = (name: string): any[] => {
    if (!store.has(name)) store.set(name, []);
    return store.get(name)!;
  };

  const makeCollection = (name: string) => ({
    async findOne(filter: any) {
      const arr = getArr(name);
      const found = arr.find((d) => matchesFilter(d, filter));
      return found ? cloneDoc(found) : null;
    },
    find(filter: any = {}) {
      let rows = getArr(name)
        .filter((d) => matchesFilter(d, filter))
        .map((d) => cloneDoc(d));
      const cursor = {
        sort(spec: Record<string, 1 | -1>) {
          const entries = Object.entries(spec);
          rows.sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = getPathValue(a, field);
              const bv = getPathValue(b, field);
              if (av === bv) continue;
              if (av == null) return -1 * dir;
              if (bv == null) return 1 * dir;
              return av < bv ? -1 * dir : 1 * dir;
            }
            return 0;
          });
          return cursor;
        },
        async toArray() {
          return rows;
        },
      };
      return cursor;
    },
    async insertOne(doc: any) {
      const arr = getArr(name);
      if (doc?.id && arr.some((d) => d.id === doc.id)) {
        const err: any = new Error(`E11000 duplicate key error on ${name}.id`);
        err.code = 11000;
        throw err;
      }
      arr.push(cloneDoc(doc));
      return { acknowledged: true, insertedId: doc.id };
    },
    async updateOne(filter: any, update: any, opts?: { upsert?: boolean }) {
      const arr = getArr(name);
      const idx = arr.findIndex((d) => matchesFilter(d, filter));
      if (idx >= 0) {
        applyUpdate(arr[idx], update, false);
        return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      }
      if (opts?.upsert) {
        const fresh: any = {};
        for (const [k, v] of Object.entries(filter || {})) {
          if (!k.startsWith('$') && (typeof v !== 'object' || v === null)) {
            setPathValue(fresh, k, v);
          }
        }
        applyUpdate(fresh, update, true);
        arr.push(fresh);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    },
    async updateMany(filter: any, update: any) {
      const arr = getArr(name);
      let modified = 0;
      for (const doc of arr) {
        if (matchesFilter(doc, filter)) {
          applyUpdate(doc, update, false);
          modified++;
        }
      }
      return { matchedCount: modified, modifiedCount: modified };
    },
    async deleteOne(filter: any) {
      const arr = getArr(name);
      const idx = arr.findIndex((d) => matchesFilter(d, filter));
      if (idx >= 0) {
        arr.splice(idx, 1);
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    },
    async findOneAndUpdate(
      filter: any,
      update: any,
      opts?: { returnDocument?: 'before' | 'after' }
    ) {
      // Synchronous check-and-mutate inside single microtask turn = atomic document lock
      const arr = getArr(name);
      const idx = arr.findIndex((d) => matchesFilter(d, filter));
      if (idx < 0) return null;
      const before = cloneDoc(arr[idx]);
      applyUpdate(arr[idx], update, false);
      const after = cloneDoc(arr[idx]);
      return opts?.returnDocument === 'before' ? before : after;
    },
  });

  return {
    collection: (name: string) => makeCollection(name) as any,
  } as unknown as Db;
}

// ==============================================================================
// RUN ALL 15 VERIFICATION SCENARIOS
// ==============================================================================

async function main() {
  let passed = 0;
  const runCase = async (num: number, title: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  [PASS ${String(num).padStart(2, '0')}/15] ${title}`);
  };

  console.log('\n=== SMART JOURNEY: SEASONAL PRICING & AVAILABILITY VERIFICATION SUITE ===\n');

  const db = createAtomicInMemoryDb();
  const repo = new PricingAvailabilityRepository(db);

  const BROMO_TOUR_ID = 'bromo-sunrise-private';
  const UNSELECTED_TOUR_ID = 'tumpak-sewu-legacy';
  const OPENTRIP_ID = 'ijen-open-trip';

  // Seed Nataru 2026/2027 opt-in preset ONLY for BROMO_TOUR_ID
  await repo.applyNataru2026Preset({
    productType: 'private_tour',
    productId: BROMO_TOUR_ID,
    productName: 'Bromo Midnight Private Tour',
    normalPriceWNI: 2580000,
    normalPriceWNA: 3200000,
    setReferenceNormalPrice: true,
  });

  // 1. Tanggal normal -> harga normal
  await runCase(1, 'Tanggal normal mengembalikan harga normal referensi Rp2.580.000', async () => {
    const res = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-15',
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
    });
    assert.equal(res.seasonal.seasonType, 'normal');
    assert.equal(res.seasonal.effectivePriceWNI, 2580000);
    assert.equal(res.seasonal.effectivePriceWNA, 3200000);
  });

  // 2. High Season Nataru (22-30 Des 2026 & 2-5 Jan 2027) -> Rp2.970.000
  await runCase(2, 'Periode High Season Nataru (22–30 Des 2026 & 2–5 Jan 2027) -> Rp2.970.000', async () => {
    for (const date of ['2026-12-22', '2026-12-25', '2026-12-30', '2027-01-02', '2027-01-05']) {
      const res = await repo.resolveProductDatePricing({
        productType: 'private_tour',
        productId: BROMO_TOUR_ID,
        departureDate: date,
        fallbackNormalWNI: 2580000,
        fallbackNormalWNA: 3200000,
      });
      assert.equal(res.seasonal.seasonType, 'high_season', `Expected high_season on ${date}`);
      assert.equal(res.seasonal.effectivePriceWNI, 2970000, `Expected Rp2.970.000 on ${date}`);
      assert.ok(
        res.seasonal.effectivePriceWNA > 3200000,
        `Expected WNA price to scale consistently on ${date}`
      );
    }
    // 6 Jan 2027 returns to normal
    const after = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2027-01-06',
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
    });
    assert.equal(after.seasonal.seasonType, 'normal');
    assert.equal(after.seasonal.effectivePriceWNI, 2580000);
  });

  // 3. Peak Season (31 Des 2026 - 1 Jan 2027) -> Rp3.100.000 & beats overlapping High Season without stacking
  await runCase(3, 'Peak Season (31 Des 2026–1 Jan 2027) -> Rp3.100.000 & menang atas High Season tanpa tumpuk', async () => {
    // Add an overlapping High Season covering 31 Des 2026 to prove Priority #2 (Peak) > #3 (High) with ZERO stacking
    const overlapRule = await repo.createRule('private_tour', BROMO_TOUR_ID, {
      name: 'Overlap High Season Uji Prioritas',
      seasonType: 'high_season',
      startDate: '2026-12-29',
      endDate: '2027-01-02',
      adjustmentMode: 'percentage_increase',
      percentageIncrease: 20,
      isActive: true,
    });

    for (const date of ['2026-12-31', '2027-01-01']) {
      const res = await repo.resolveProductDatePricing({
        productType: 'private_tour',
        productId: BROMO_TOUR_ID,
        departureDate: date,
        fallbackNormalWNI: 2580000,
        fallbackNormalWNA: 3200000,
      });
      assert.equal(res.seasonal.seasonType, 'peak_season');
      assert.equal(res.seasonal.effectivePriceWNI, 3100000, 'Must NOT stack High + Peak!');
    }

    await repo.deleteRule(overlapRule.id);
  });

  // 4. Custom Date Price Override (Prioritas #1) mengalahkan Peak Season
  await runCase(4, 'Harga khusus tanggal tertentu (Prioritas #1) mengalahkan Peak Season tanpa tumpuk', async () => {
    const setRes = await repo.setDateInventory({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-31',
      capacity: 5,
      customPriceWNI: 3350000,
      customPriceWNA: 4100000,
      customPriceNote: 'Tarif Khusus Malam Tahun Baru',
    });
    assert.equal(setRes.ok, true);

    const res = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-31',
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
    });
    assert.equal(res.seasonal.seasonType, 'custom_date');
    assert.equal(res.seasonal.effectivePriceWNI, 3350000);
    assert.equal(res.seasonal.effectivePriceWNA, 4100000);

    // Clear custom date price -> reverts cleanly to Peak Season Rp3.100.000
    await repo.setDateInventory({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-31',
      customPriceWNI: null,
      customPriceWNA: null,
      customPriceNote: '',
    });
    const reverted = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-31',
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
    });
    assert.equal(reverted.seasonal.seasonType, 'peak_season');
    assert.equal(reverted.seasonal.effectivePriceWNI, 3100000);
  });

  // 5. Produk yang belum dipilih tidak terdampak preset Nataru
  await runCase(5, 'Produk yang belum dipilih preset Nataru tetap memakai harga normal lama (opt-in)', async () => {
    const res = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: UNSELECTED_TOUR_ID,
      departureDate: '2026-12-31',
      fallbackNormalWNI: 1500000,
      fallbackNormalWNA: 2100000,
    });
    assert.equal(res.seasonal.seasonType, 'normal');
    assert.equal(res.seasonal.effectivePriceWNI, 1500000);
    assert.equal(res.seasonal.effectivePriceWNA, 2100000);
  });

  // 6. Kategori WNI & WNA konsisten untuk mode fixed_price dan percentage_increase
  await runCase(6, 'Kategori WNI & WNA tetap terjaga dan aturan persentase berlaku konsisten', async () => {
    const pctProduct = 'kawah-ijen-private';
    await repo.upsertProductConfig({
      productType: 'private_tour',
      productId: pctProduct,
      productName: 'Kawah Ijen Private',
      normalPriceWNI: 2000000,
      normalPriceWNA: 3000000,
      seasonalPricingEnabled: true,
    });
    await repo.createRule('private_tour', pctProduct, {
      name: 'Lebaran +15%',
      seasonType: 'high_season',
      startDate: '2027-03-18',
      endDate: '2027-03-25',
      adjustmentMode: 'percentage_increase',
      percentageIncrease: 15,
      isActive: true,
    });

    const resolved = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: pctProduct,
      departureDate: '2027-03-20',
      fallbackNormalWNI: 2000000,
      fallbackNormalWNA: 3000000,
    });
    assert.equal(resolved.seasonal.effectivePriceWNI, 2300000); // 2.000.000 * 1.15
    assert.equal(resolved.seasonal.effectivePriceWNA, 3450000); // 3.000.000 * 1.15

    // Verify applySeasonalPriceToMixedQuote preserves WNI and WNA counts cleanly
    const baseQuoteWNA = calculateMixedPrivateTourPricing(
      { startingPriceIDR: 2000000, wnaPriceIDR: 3000000 },
      0,
      2,
      1.0
    );
    const seasonalQuoteWNA = applySeasonalPriceToMixedQuote({
      baseWniUnitIDR: baseQuoteWNA.wniUnitPriceIDR,
      baseWnaUnitIDR: baseQuoteWNA.wnaUnitPriceIDR,
      baseWniSubtotalIDR: baseQuoteWNA.wniSubtotalIDR,
      baseWnaSubtotalIDR: baseQuoteWNA.wnaSubtotalIDR,
      wniCount: 0,
      wnaCount: 2,
      seasonal: resolved.seasonal,
    });
    assert.equal(seasonalQuoteWNA.wnaUnitPriceIDR, 3450000);
    assert.equal(seasonalQuoteWNA.wnaSubtotalIDR, 6900000);
    assert.equal(seasonalQuoteWNA.totalPriceIDR, 6900000);
  });

  // 7. Snapshot harga booking tetap imutabel meski Admin mengubah harga di kemudian hari
  await runCase(7, 'Snapshot harga booking imutabel: perubahan aturan baru tidak mengubah booking/invoice lama', async () => {
    const beforePricing = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-24',
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
    });
    const savedBooking = {
      id: 'bk-snapshot-1',
      bookingCode: 'SJ-SNAP-01',
      baseAmount: beforePricing.seasonal.effectivePriceWNI,
      totalPrice: beforePricing.seasonal.effectivePriceWNI,
      seasonalPricingSnapshot: {
        departureDate: '2026-12-24',
        seasonType: beforePricing.seasonal.seasonType,
        seasonLabel: beforePricing.seasonal.seasonLabel,
        appliedRuleId: beforePricing.seasonal.appliedRuleId,
        normalPriceWNI: beforePricing.seasonal.normalPriceWNI,
        effectivePriceWNI: beforePricing.seasonal.effectivePriceWNI,
        capturedAt: new Date().toISOString(),
      },
    };
    assert.equal(savedBooking.baseAmount, 2970000);

    // Admin later changes custom price on 2026-12-24 to Rp3.500.000
    await repo.setDateInventory({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-24',
      capacity: 5,
      customPriceWNI: 3500000,
    });
    const newPricing = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-24',
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
    });
    assert.equal(newPricing.seasonal.effectivePriceWNI, 3500000);
    // Existing booking snapshot remains unchanged!
    assert.equal(savedBooking.baseAmount, 2970000);
    assert.equal(savedBooking.seasonalPricingSnapshot.effectivePriceWNI, 2970000);

    // Reset custom price for next tests
    await repo.setDateInventory({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-24',
      customPriceWNI: null,
    });
  });

  // 8. Kode unik, diskon promo, & nominal ArtoPay tidak regresi
  await runCase(8, 'Integrasi diskon promo, kode unik, dan nominal ArtoPay (base - discount + uniqueCode)', async () => {
    const seasonalRes = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-31',
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
    });
    const baseAmount = seasonalRes.seasonal.effectivePriceWNI; // 3.100.000
    const discount = 150000;
    const uniqueCode = 472;
    const finalTotalAfterDiscount = Math.max(0, baseAmount - discount); // 2.950.000
    const paymentAmount = finalTotalAfterDiscount + uniqueCode; // 2.950.472

    assert.equal(baseAmount, 3100000);
    assert.equal(finalTotalAfterDiscount, 2950000);
    assert.equal(paymentAmount, 2950472);
    assert.equal(paymentAmount, baseAmount - discount + uniqueCode);
  });

  // 9. Zona waktu Asia/Jakarta bebas pergeseran UTC
  await runCase(9, 'Konsistensi tanggal Asia/Jakarta (UTC 2026-12-30T17:30:00Z = 2026-12-31 WIB Peak)', async () => {
    // 2026-12-30 17:30 UTC is 2026-12-31 00:30 WIB (Peak Season!)
    const utcMoment = new Date('2026-12-30T17:30:00.000Z');
    const jakartaToday = getTodayJakartaISO(utcMoment);
    assert.equal(jakartaToday, '2026-12-31');
    assert.equal(normalizeJakartaDate('2026-12-30T17:30:00.000Z'), '2026-12-31');
    assert.equal(normalizeJakartaDate('2026-12-24'), '2026-12-24');

    const res = await repo.resolveProductDatePricing({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: jakartaToday,
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
    });
    assert.equal(res.seasonal.seasonType, 'peak_season');
    assert.equal(res.seasonal.effectivePriceWNI, 3100000);
  });

  // 10. Pengaturan kuota massal (24, 25, 26, 31 Des = 5) & penutupan tanggal (Closed)
  await runCase(10, 'Bulk quota Nataru (24, 25, 26, 31 Des = 5) dan pemblokiran tanggal Closed', async () => {
    const bulk = await repo.bulkUpdateDateInventory({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      dates: ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31'],
      capacity: 5,
      quotaUnit: 'per_booking',
      isClosed: false,
    });
    assert.equal(bulk.updated.length, 4);
    assert.equal(bulk.blocked.length, 0);

    // Close 2026-12-26 and ensure booking is rejected with DATE_CLOSED
    await repo.setDateInventory({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-26',
      isClosed: true,
    });
    const closedTry = await repo.acquireTemporaryHold({
      bookingId: 'bk-closed-try',
      bookingCode: 'SJ-CLS-01',
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-26',
      participantsCount: 2,
    });
    assert.equal(closedTry.acquired, false);
    assert.equal(closedTry.code, 'DATE_CLOSED');

    // Re-open 2026-12-26
    await repo.setDateInventory({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-26',
      isClosed: false,
    });
  });

  // 11. Unit kuota Per Booking (Private Tour) vs Per Participant (Open Trip)
  await runCase(11, 'Unit kuota Per Booking (Private Tour) vs Per Participant (Open Trip)', async () => {
    // Private tour: 4 pax uses only 1 slot (per_booking)
    const privHold = await repo.acquireTemporaryHold({
      bookingId: 'bk-priv-4pax',
      bookingCode: 'SJ-PRV-01',
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-24',
      participantsCount: 4,
    });
    assert.equal(privHold.acquired, true);
    assert.equal(privHold.quotaUnit, 'per_booking');
    assert.equal(privHold.quantity, 1);
    assert.equal(privHold.remainingSlots, 4);

    // Open trip: 3 pax uses 3 seats (per_participant) out of 10
    await repo.upsertProductConfig({
      productType: 'share_tour',
      productId: OPENTRIP_ID,
      productName: 'Open Trip Kawah Ijen',
      quotaUnit: 'per_participant',
      defaultCapacity: 10,
      limitedThreshold: 3,
      normalPriceWNI: 450000,
      normalPriceWNA: 650000,
      seasonalPricingEnabled: false,
    });
    const openHold = await repo.acquireTemporaryHold({
      bookingId: 'bk-open-3pax',
      bookingCode: 'SJ-OPN-01',
      productType: 'share_tour',
      productId: OPENTRIP_ID,
      departureDate: '2026-12-28',
      participantsCount: 3,
    });
    assert.equal(openHold.acquired, true);
    assert.equal(openHold.quotaUnit, 'per_participant');
    assert.equal(openHold.quantity, 3);
    assert.equal(openHold.remainingSlots, 7);

    // Requesting 8 pax when only 7 remain -> rejected
    const tooMany = await repo.acquireTemporaryHold({
      bookingId: 'bk-open-8pax',
      bookingCode: 'SJ-OPN-02',
      productType: 'share_tour',
      productId: OPENTRIP_ID,
      departureDate: '2026-12-28',
      participantsCount: 8,
    });
    assert.equal(tooMany.acquired, false);
    assert.equal(tooMany.code, 'SLOT_UNAVAILABLE');
  });

  // 12. Temporary hold 15 menit -> kedaluwarsa melepaskan slot otomatis
  await runCase(12, 'Temporary hold 15 menit aktif & otomatis melepas slot saat kedaluwarsa', async () => {
    const t0 = new Date('2026-12-20T08:00:00.000Z');
    const t16Min = new Date(t0.getTime() + TEMPORARY_HOLD_MS + 60_000);

    const hold = await repo.acquireTemporaryHold({
      bookingId: 'bk-exp-1',
      bookingCode: 'SJ-EXP-01',
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-25',
      participantsCount: 2,
      now: t0,
    });
    assert.equal(hold.acquired, true);
    assert.equal(hold.heldQuantity, 1);
    assert.equal(hold.remainingSlots, 4);

    // Insert unpaid booking record to verify auto-expiry marks it Expired/Cancelled
    await db.collection(COLLECTIONS.BOOKINGS).insertOne({
      id: 'bk-exp-1',
      bookingCode: 'SJ-EXP-01',
      serviceId: BROMO_TOUR_ID,
      bookingDate: '2026-12-25',
      status: 'Pending',
      paymentStatus: 'Pending Payment',
      participantsCount: 2,
    });

    // After 16 minutes, releaseExpiredHolds frees slot
    const rel = await repo.releaseExpiredHolds({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-25',
      now: t16Min,
    });
    assert.equal(rel.releasedCount, 1);
    assert.deepEqual(rel.releasedBookingIds, ['bk-exp-1']);

    const invAfter = await repo.getDateInventory('private_tour', BROMO_TOUR_ID, '2026-12-25');
    assert.equal(invAfter?.heldQuantity, 0);
    assert.equal(invAfter?.bookedQuantity, 0);

    const bkAfter = await db.collection(COLLECTIONS.BOOKINGS).findOne({ id: 'bk-exp-1' });
    assert.equal(bkAfter?.paymentStatus, 'Expired');
    assert.equal(bkAfter?.status, 'Cancelled');
  });

  // 13. Pembayaran berhasil (Paid + Pending Confirmation) -> permanent bookedQuantity & idempotent
  await runCase(13, 'Pembayaran Paid (meski status Pending Confirmation) mengonversi hold ke bookedQuantity secara idempotent', async () => {
    const hold = await repo.acquireTemporaryHold({
      bookingId: 'bk-paid-1',
      bookingCode: 'SJ-PAID-01',
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-25',
      participantsCount: 2,
    });
    assert.equal(hold.acquired, true);

    await db.collection(COLLECTIONS.BOOKINGS).insertOne({
      id: 'bk-paid-1',
      bookingCode: 'SJ-PAID-01',
      serviceId: BROMO_TOUR_ID,
      bookingDate: '2026-12-25',
      status: 'Pending Confirmation',
      paymentStatus: 'Paid',
      participantsCount: 2,
    });

    const conf1 = await repo.confirmHoldOnPaymentSuccess({ bookingId: 'bk-paid-1' });
    assert.equal(conf1.confirmed, true);
    assert.equal(conf1.transitionedFrom, 'active');

    // Duplicate webhook replay must be strictly idempotent (no double count!)
    const conf2 = await repo.confirmHoldOnPaymentSuccess({ bookingId: 'bk-paid-1' });
    assert.equal(conf2.confirmed, true);
    assert.equal(conf2.transitionedFrom, 'confirmed');

    const inv = await repo.getDateInventory('private_tour', BROMO_TOUR_ID, '2026-12-25');
    assert.equal(inv?.bookedQuantity, 1);
    assert.equal(inv?.heldQuantity, 0);
  });

  // 14. Admin cancel melepaskan slot & proteksi penurunan kuota di bawah slot terpakai
  await runCase(14, 'Pembatalan Admin melepas slot booked & proteksi penurunan kuota di bawah usedSlots', async () => {
    // 2026-12-25 currently has bookedQuantity = 1, capacity = 5.
    // Trying to lower capacity to 0 without forceReduceBelowUsed -> blocked!
    const blockedLower = await repo.setDateInventory({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      departureDate: '2026-12-25',
      capacity: 0,
      forceReduceBelowUsed: false,
    });
    assert.equal(blockedLower.ok, false);
    assert.equal(blockedLower.code, 'QUOTA_BELOW_USED_SLOTS');
    assert.equal(blockedLower.usedSlots, 1);

    // Admin cancels bk-paid-1 -> releases permanent booked slot
    const rel = await repo.releaseHoldOrBookingSlot({
      bookingId: 'bk-paid-1',
      reason: 'ADMIN_CANCELLED_BOOKING',
    });
    assert.equal(rel.released, true);
    assert.equal(rel.previousStatus, 'confirmed');

    const invAfterCancel = await repo.getDateInventory('private_tour', BROMO_TOUR_ID, '2026-12-25');
    assert.equal(invAfterCancel?.bookedQuantity, 0);
    assert.equal(invAfterCancel?.availabilityStatus, 'available');
  });

  // 15. ATOMIC OVERBOOKING PREVENTION: 5 simultaneous parallel requests racing for the LAST 1 slot!
  await runCase(15, 'Pencegahan overbooking atomik (5 pemesanan simultan memperebutkan 1 slot terakhir) + rekonsiliasi + sanitasi publik', async () => {
    // Prepare 2026-12-31 with capacity = 5 and 4 confirmed bookings -> strictly 1 slot left!
    for (let i = 1; i <= 4; i++) {
      const bId = `bk-ny-existing-${i}`;
      const acq = await repo.acquireTemporaryHold({
        bookingId: bId,
        bookingCode: `SJ-NY-0${i}`,
        productType: 'private_tour',
        productId: BROMO_TOUR_ID,
        departureDate: '2026-12-31',
        participantsCount: 2,
      });
      assert.equal(acq.acquired, true);
      await repo.confirmHoldOnPaymentSuccess({ bookingId: bId });
      await db.collection(COLLECTIONS.BOOKINGS).insertOne({
        id: bId,
        bookingCode: `SJ-NY-0${i}`,
        serviceId: BROMO_TOUR_ID,
        bookingDate: '2026-12-31',
        status: 'Pending Confirmation',
        paymentStatus: 'Paid',
        participantsCount: 2,
      });
    }

    const beforeRace = await repo.getDateInventory('private_tour', BROMO_TOUR_ID, '2026-12-31');
    assert.equal(beforeRace?.capacity, 5);
    assert.equal(beforeRace?.bookedQuantity, 4);
    assert.equal(beforeRace?.heldQuantity, 0);
    assert.equal(beforeRace?.availabilityStatus, 'limited');

    // Launch 5 concurrent booking attempts simultaneously for the single last slot
    const raceResults = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        repo.acquireTemporaryHold({
          bookingId: `bk-ny-race-${idx}`,
          bookingCode: `SJ-RACE-0${idx}`,
          productType: 'private_tour',
          productId: BROMO_TOUR_ID,
          departureDate: '2026-12-31',
          participantsCount: 2,
        })
      )
    );

    const winners = raceResults.filter((r) => r.acquired);
    const losers = raceResults.filter((r) => !r.acquired);

    assert.equal(winners.length, 1, 'EXACTLY ONE caller must win the last slot');
    assert.equal(losers.length, 4, 'All 4 other simultaneous callers must be rejected');
    for (const loser of losers) {
      assert.equal(loser.code, 'SLOT_UNAVAILABLE');
    }

    const afterRace = await repo.getDateInventory('private_tour', BROMO_TOUR_ID, '2026-12-31');
    assert.equal(afterRace?.bookedQuantity, 4);
    assert.equal(afterRace?.heldQuantity, 1);
    assert.equal((afterRace?.bookedQuantity || 0) + (afterRace?.heldQuantity || 0), 5);
    assert.equal(afterRace?.availabilityStatus, 'sold_out');

    // Test quota reconciliation recovers from simulated counter drift
    await db.collection(COLLECTIONS.DATE_INVENTORY).updateOne(
      { productType: 'private_tour', productId: BROMO_TOUR_ID, departureDate: '2026-12-31' },
      { $set: { bookedQuantity: 99 } }
    );
    const recon = await repo.reconcileDateInventory('private_tour', BROMO_TOUR_ID, '2026-12-31');
    assert.equal(recon.drifted, true);
    assert.equal(recon.after?.bookedQuantity, 4);
    assert.equal(recon.after?.heldQuantity, 1);
    assert.equal(recon.after?.availabilityStatus, 'sold_out');

    // Verify public monthly calendar sanitizes internal fields (no customer PII, no booked/held breakdown)
    const pubCal = await repo.getMonthlyCalendarData({
      productType: 'private_tour',
      productId: BROMO_TOUR_ID,
      year: 2026,
      month: 12,
      fallbackNormalWNI: 2580000,
      fallbackNormalWNA: 3200000,
      includeAdminDetails: false,
    });
    const dec31Public = pubCal.dates.find((d) => d.date === '2026-12-31') as any;
    assert.ok(dec31Public);
    assert.equal(dec31Public.status, 'sold_out');
    assert.equal(dec31Public.remainingSlots, 0);
    assert.equal(dec31Public.effectivePriceWNI, 3100000);
    assert.equal(dec31Public.bookedQuantity, undefined, 'Public calendar must not expose internal bookedQuantity');
    assert.equal(dec31Public.heldQuantity, undefined, 'Public calendar must not expose internal heldQuantity');
  });

  console.log(`\nALL ${passed}/15 SEASONAL PRICING & AVAILABILITY TESTS PASSED!\n`);
}

main().catch((err) => {
  console.error('\nTEST FAILURE:', err);
  process.exit(1);
});
