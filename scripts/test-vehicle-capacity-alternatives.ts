/**
 * Automated verification for Smart Journey Vehicle Capacity Range Validation & Alternative Vehicle Selection.
 *
 * Tests all 11 mandatory scenarios using the exact Admin-confirmed configuration:
 *   - KECIL:     Semua (all) | 1-5   | Rp 930.000
 *   - HIACE:     Khusus WNI  | 6-14  | Rp 1.300.000
 *   - HIACE WNA: Khusus WNA  | 6-12  | Rp 1.300.000
 *   - GIGA:      Khusus WNI  | 13-22 | Rp 1.600.000
 *   - GIGA WNA:  Khusus WNA  | 13-19 | Rp 1.600.000
 *
 * Plus:
 *   - Category isolation (WNI rules never compared against WNA rules)
 *   - Confirmed overlapping ranges treated as neutral alternative options (NEVER fatal red error)
 *   - Save Draft & Publish readiness PASSES when ranges are confirmed
 *   - Hard invalid configurations (min > max, min <= 0, negative cost, empty name) STILL blocked
 *   - Unconfirmed overlapping ranges STILL require Admin confirmation before Publish
 *   - Public pricing & mixed pricing sanitize internal costs/margins on availableVehicleOptions
 *   - Never silently guesses a vehicle when >1 confirmed vehicle matches (WNI 13 & WNI 14)
 */

import assert from 'node:assert/strict';
import {
  type ServicePricingConfig,
  type VehicleCapacityRule,
  detectVehicleCapacityConflicts,
  resolveVehicleCapacityRule,
  validatePricingConfig,
  validateTourForPublishing,
  calculateServicePricing,
  generatePricingSimulation,
  buildPublicServicePricing
} from '../src/utils/servicePricingEngine';
import {
  calculatePrivateTourPricing,
  calculateMixedPrivateTourPricing
} from '../src/utils/pricingUtils';

const EXACT_VEHICLE_RULES: VehicleCapacityRule[] = [
  {
    id: 'veh-kecil',
    name: 'KECIL',
    participantCategory: 'all',
    minPax: 1,
    maxPax: 5,
    costPerVehicleIDR: 930000,
    confirmed: true
  },
  {
    id: 'veh-hiace-wni',
    name: 'HIACE',
    participantCategory: 'WNI',
    minPax: 6,
    maxPax: 14,
    costPerVehicleIDR: 1300000,
    confirmed: true
  },
  {
    id: 'veh-hiace-wna',
    name: 'HIACE WNA',
    participantCategory: 'WNA',
    minPax: 6,
    maxPax: 12,
    costPerVehicleIDR: 1300000,
    confirmed: true
  },
  {
    id: 'veh-giga-wni',
    name: 'GIGA',
    participantCategory: 'WNI',
    minPax: 13,
    maxPax: 22,
    costPerVehicleIDR: 1600000,
    confirmed: true
  },
  {
    id: 'veh-giga-wna',
    name: 'GIGA WNA',
    participantCategory: 'WNA',
    minPax: 13,
    maxPax: 19,
    costPerVehicleIDR: 1600000,
    confirmed: true
  }
];

function buildTestPricingConfig(rules: VehicleCapacityRule[] = EXACT_VEHICLE_RULES): ServicePricingConfig {
  return {
    method: 'automatic',
    marginType: 'percentage',
    marginValue: 20,
    roundingStep: 1000,
    maxPax: 22,
    manualPriceWNI: 0,
    manualPriceWNA: 0,
    tiers: [],
    isPricingDraft: false,
    costComponents: [
      {
        id: 'jeep-bromo',
        name: 'Jeep 4x4 Bromo',
        unitType: 'by_capacity',
        amount: 600000,
        capacity: 5,
        quantity: 1,
        participantCategory: 'all'
      },
      {
        id: 'tiket-wni',
        name: 'Tiket Masuk Bromo (WNI)',
        unitType: 'per_person',
        amount: 79000,
        quantity: 1,
        participantCategory: 'WNI'
      },
      {
        id: 'tiket-wna',
        name: 'Tiket Masuk Bromo (WNA)',
        unitType: 'per_person',
        amount: 255000,
        quantity: 1,
        participantCategory: 'WNA'
      }
    ],
    vehicleCapacityRules: rules,
    highSeasonRules: [
      {
        id: 'hs-nataru',
        label: 'High Season Nataru',
        startDate: '2026-12-22',
        endDate: '2027-01-05',
        surchargePerPaxWNI: 100000,
        surchargePerPaxWNA: 150000,
        active: true
      }
    ]
  };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

console.log('=== Smart Journey Vehicle Capacity Range Validation & Alternative Options Test ===\n');

// 1. Validation & Category Isolation Tests
test('Validation: exact 5-vehicle confirmed config produces zero fatal conflicts and detects WNI 13-14 as neutral alternative range', () => {
  const report = detectVehicleCapacityConflicts(EXACT_VEHICLE_RULES);
  assert.equal(report.hasConflicts, false, 'Confirmed alternative range must NOT set hasConflicts=true');
  assert.equal(report.hasUnconfirmed, false, 'All 5 rules are confirmed');
  assert.equal(report.invalidRules.length, 0, 'No invalid rules');
  assert.equal(report.conflicts.length, 0, 'No unconfirmed conflicts');
  assert.equal(report.hasAlternatives, true, 'WNI 13-14 must be reported as neutral alternative range');
  assert.equal(report.alternativeRanges.length, 1, 'Only WNI 13-14 overlaps; WNA ranges do NOT overlap and WNI/WNA are never cross-compared');
  assert.equal(report.alternativeRanges[0].nationality, 'WNI');
  assert.equal(report.alternativeRanges[0].overlapStart, 13);
  assert.equal(report.alternativeRanges[0].overlapEnd, 14);
  assert.equal(report.alternativeRanges[0].isConfirmedAlternative, true);
});

test('Validation: Save Draft & Publish config validation PASS with confirmed WNI 13-14 overlap', () => {
  const cfg = buildTestPricingConfig();
  const draftCheck = validatePricingConfig(cfg, { requireConfirmedVehicleRanges: false });
  assert.equal(draftCheck.valid, true, `Draft validation failed: ${draftCheck.errors.join('; ')}`);
  assert.equal(draftCheck.errors.length, 0);

  const publishConfigCheck = validatePricingConfig(cfg, { requireConfirmedVehicleRanges: true });
  assert.equal(publishConfigCheck.valid, true, `Publish config validation failed: ${publishConfigCheck.errors.join('; ')}`);
  assert.equal(publishConfigCheck.errors.length, 0);
  assert.ok(
    (publishConfigCheck.warnings || []).some(w => w.includes('HIACE') && w.includes('GIGA') && w.includes('13')),
    'Should include neutral informational warning for HIACE/GIGA WNI 13-14'
  );
});

test('Publish readiness: tour with real gallery photo + exact 5-vehicle confirmed config PASSES validateTourForPublishing', () => {
  const cfg = buildTestPricingConfig();
  const res = validateTourForPublishing({
    name: 'TS – 1D Bromo Sunrise Amazing Tour',
    category: 'Java',
    location: 'Probolinggo, Jawa Timur',
    duration: '1 Hari 1 Malam',
    description: 'Private tour Gunung Bromo Sunrise.',
    image: '/uploads/bromo-sunrise.jpg',
    gallery: ['/uploads/bromo-sunrise.jpg'],
    highlights: ['Golden Sunrise Bromo'],
    itinerary: [{ day: 1, title: 'Sunrise Bromo', description: 'Penjemputan dan Jeep Sunrise' }],
    includes: ['Transportasi AC', 'Jeep 4x4'],
    excludes: ['Pengeluaran pribadi'],
    pricingConfig: cfg
  });
  assert.equal(res.valid, true, `validateTourForPublishing failed: ${res.errors.join('; ')}`);
  assert.equal(res.errors.length, 0);
});

// 2. Mandatory 11 Scenarios
const cfg = buildTestPricingConfig();

test('Scenario 1: WNI 5 -> KECIL (930.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 5, 'WNI');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.conflict, null);
  assert.equal(resolved.rule?.name, 'KECIL');
  assert.equal(resolved.rule?.costPerVehicleIDR, 930000);

  const quote = calculateServicePricing(cfg, 5, 'WNI', 1.0);
  assert.equal(quote.requiresVehicleSelection, false);
  assert.equal(quote.selectedVehicleName, 'KECIL');
  // Modal = 930.000 (KECIL) + 600.000 (1 Jeep) + 5*79.000 (395.000) = 1.925.000
  assert.equal(quote.totalModalIDR, 1925000);
});

test('Scenario 2: WNI 6 -> HIACE (1.300.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 6, 'WNI');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.rule?.name, 'HIACE');
  assert.equal(resolved.rule?.costPerVehicleIDR, 1300000);

  const quote = calculateServicePricing(cfg, 6, 'WNI', 1.0);
  assert.equal(quote.selectedVehicleName, 'HIACE');
  // Modal = 1.300.000 + 1.200.000 (2 Jeep) + 6*79.000 (474.000) = 2.974.000
  assert.equal(quote.totalModalIDR, 2974000);
});

test('Scenario 3: WNI 12 -> HIACE (1.300.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 12, 'WNI');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.rule?.name, 'HIACE');
  assert.equal(resolved.rule?.costPerVehicleIDR, 1300000);

  const quote = calculateServicePricing(cfg, 12, 'WNI', 1.0);
  assert.equal(quote.selectedVehicleName, 'HIACE');
  // Modal = 1.300.000 + 1.800.000 (3 Jeep) + 12*79.000 (948.000) = 4.048.000
  assert.equal(quote.totalModalIDR, 4048000);
});

test('Scenario 4: WNI 13 -> HIACE atau GIGA (requires explicit choice; NO silent guessing; exact price per chosen vehicle)', () => {
  // Without selection: MUST NOT silently guess!
  const unselected = calculateServicePricing(cfg, 13, 'WNI', 1.0);
  assert.equal(unselected.vehicleConflict, null, 'Confirmed alternatives must NOT be a conflict error');
  assert.equal(unselected.requiresVehicleSelection, true, 'Must require explicit vehicle selection');
  assert.equal(unselected.selectedVehicleRuleId, null);
  assert.equal(unselected.totalSellingIDR, 0, 'Must NOT compute a guessed selling price');
  assert.equal(unselected.availableVehicleOptions?.length, 2);
  assert.deepEqual(
    unselected.availableVehicleOptions?.map(o => o.name).sort(),
    ['GIGA', 'HIACE']
  );

  // Choose HIACE (1.300.000)
  const hiace = calculateServicePricing(cfg, 13, 'WNI', 1.0, null, 'veh-hiace-wni');
  assert.equal(hiace.requiresVehicleSelection, false);
  assert.equal(hiace.selectedVehicleRuleId, 'veh-hiace-wni');
  assert.equal(hiace.selectedVehicleName, 'HIACE');
  // Modal = 1.300.000 + 1.800.000 (3 Jeep) + 13*79.000 (1.027.000) = 4.127.000
  assert.equal(hiace.totalModalIDR, 4127000);
  assert.ok(hiace.totalSellingIDR > hiace.totalModalIDR);

  // Choose GIGA (1.600.000)
  const giga = calculateServicePricing(cfg, 13, 'WNI', 1.0, null, 'veh-giga-wni');
  assert.equal(giga.requiresVehicleSelection, false);
  assert.equal(giga.selectedVehicleRuleId, 'veh-giga-wni');
  assert.equal(giga.selectedVehicleName, 'GIGA');
  // Modal = 1.600.000 + 1.800.000 (3 Jeep) + 13*79.000 (1.027.000) = 4.427.000
  assert.equal(giga.totalModalIDR, 4427000);
  assert.ok(giga.totalSellingIDR > hiace.totalSellingIDR, 'GIGA selling price must reflect higher vehicle cost');
});

test('Scenario 5: WNI 14 -> HIACE atau GIGA (requires explicit choice; exact price per chosen vehicle)', () => {
  const unselected = calculateServicePricing(cfg, 14, 'WNI', 1.0);
  assert.equal(unselected.vehicleConflict, null);
  assert.equal(unselected.requiresVehicleSelection, true);
  assert.equal(unselected.totalSellingIDR, 0);
  assert.deepEqual(
    unselected.availableVehicleOptions?.map(o => o.name).sort(),
    ['GIGA', 'HIACE']
  );

  const hiace = calculateServicePricing(cfg, 14, 'WNI', 1.0, null, 'veh-hiace-wni');
  assert.equal(hiace.requiresVehicleSelection, false);
  assert.equal(hiace.selectedVehicleName, 'HIACE');
  // Modal = 1.300.000 + 1.800.000 (3 Jeep) + 14*79.000 (1.106.000) = 4.206.000
  assert.equal(hiace.totalModalIDR, 4206000);

  const giga = calculateServicePricing(cfg, 14, 'WNI', 1.0, null, 'veh-giga-wni');
  assert.equal(giga.requiresVehicleSelection, false);
  assert.equal(giga.selectedVehicleName, 'GIGA');
  // Modal = 1.600.000 + 1.800.000 (3 Jeep) + 14*79.000 (1.106.000) = 4.506.000
  assert.equal(giga.totalModalIDR, 4506000);

  // Also test High Season with chosen GIGA for WNI 14: +100.000/pax applied AFTER 20% markup
  const gigaHS = calculateServicePricing(cfg, 14, 'WNI', 1.0, '2026-12-28', 'veh-giga-wni');
  assert.equal(gigaHS.highSeasonApplied, true);
  assert.equal(gigaHS.highSeasonSurchargeTotalIDR, 1400000);
  assert.equal(gigaHS.totalSellingIDR - giga.totalSellingIDR, 1400000);
});

test('Scenario 6: WNI 15 -> GIGA (1.600.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 15, 'WNI');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.rule?.name, 'GIGA');
  assert.equal(resolved.rule?.costPerVehicleIDR, 1600000);

  const quote = calculateServicePricing(cfg, 15, 'WNI', 1.0);
  assert.equal(quote.selectedVehicleName, 'GIGA');
  // Modal = 1.600.000 + 1.800.000 (3 Jeep) + 15*79.000 (1.185.000) = 4.585.000
  assert.equal(quote.totalModalIDR, 4585000);
});

test('Scenario 7: WNA 5 -> KECIL (930.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 5, 'WNA');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.rule?.name, 'KECIL');
  assert.equal(resolved.rule?.costPerVehicleIDR, 930000);

  const quote = calculateServicePricing(cfg, 5, 'WNA', 1.0);
  assert.equal(quote.selectedVehicleName, 'KECIL');
  // Modal = 930.000 + 600.000 (1 Jeep) + 5*255.000 (1.275.000) = 2.805.000
  assert.equal(quote.totalModalIDR, 2805000);
});

test('Scenario 8: WNA 6 -> HIACE WNA (1.300.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 6, 'WNA');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.rule?.name, 'HIACE WNA');
  assert.equal(resolved.rule?.costPerVehicleIDR, 1300000);

  const quote = calculateServicePricing(cfg, 6, 'WNA', 1.0);
  assert.equal(quote.selectedVehicleName, 'HIACE WNA');
  // Modal = 1.300.000 + 1.200.000 (2 Jeep) + 6*255.000 (1.530.000) = 4.030.000
  assert.equal(quote.totalModalIDR, 4030000);
});

test('Scenario 9: WNA 12 -> HIACE WNA (1.300.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 12, 'WNA');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.rule?.name, 'HIACE WNA');
  assert.equal(resolved.rule?.costPerVehicleIDR, 1300000);

  const quote = calculateServicePricing(cfg, 12, 'WNA', 1.0);
  assert.equal(quote.selectedVehicleName, 'HIACE WNA');
});

test('Scenario 10: WNA 13 -> GIGA WNA (1.600.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 13, 'WNA');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.rule?.name, 'GIGA WNA');
  assert.equal(resolved.rule?.costPerVehicleIDR, 1600000);

  const quote = calculateServicePricing(cfg, 13, 'WNA', 1.0);
  assert.equal(quote.selectedVehicleName, 'GIGA WNA');
  // Modal = 1.600.000 + 1.800.000 (3 Jeep) + 13*255.000 (3.315.000) = 6.715.000
  assert.equal(quote.totalModalIDR, 6715000);
});

test('Scenario 11: WNA 19 -> GIGA WNA (1.600.000)', () => {
  const resolved = resolveVehicleCapacityRule(EXACT_VEHICLE_RULES, 19, 'WNA');
  assert.equal(resolved.requiresVehicleSelection, false);
  assert.equal(resolved.rule?.name, 'GIGA WNA');
  assert.equal(resolved.rule?.costPerVehicleIDR, 1600000);

  const quote = calculateServicePricing(cfg, 19, 'WNA', 1.0);
  assert.equal(quote.selectedVehicleName, 'GIGA WNA');
});

// 3. Hard Error Blocking & Unconfirmed Guard
test('Hard errors STILL blocked: min > max, min <= 0, negative cost, empty name', () => {
  const badMinMax = validatePricingConfig(
    buildTestPricingConfig([
      { id: 'b1', name: 'BAD', participantCategory: 'WNI', minPax: 15, maxPax: 10, costPerVehicleIDR: 1000000, confirmed: true }
    ]),
    { requireConfirmedVehicleRanges: false }
  );
  assert.equal(badMinMax.valid, false, 'minPax > maxPax must always fail validation');

  const badZero = validatePricingConfig(
    buildTestPricingConfig([
      { id: 'b2', name: 'ZERO', participantCategory: 'WNI', minPax: 0, maxPax: 5, costPerVehicleIDR: 1000000, confirmed: true }
    ]),
    { requireConfirmedVehicleRanges: false }
  );
  assert.equal(badZero.valid, false, 'minPax < 1 must always fail validation');

  const badNegCost = validatePricingConfig(
    buildTestPricingConfig([
      { id: 'b3', name: 'NEG', participantCategory: 'WNI', minPax: 1, maxPax: 5, costPerVehicleIDR: -50000, confirmed: true }
    ]),
    { requireConfirmedVehicleRanges: false }
  );
  assert.equal(badNegCost.valid, false, 'Negative cost must always fail validation');

  const badEmptyName = validatePricingConfig(
    buildTestPricingConfig([
      { id: 'b4', name: '   ', participantCategory: 'WNI', minPax: 1, maxPax: 5, costPerVehicleIDR: 930000, confirmed: true }
    ]),
    { requireConfirmedVehicleRanges: false }
  );
  assert.equal(badEmptyName.valid, false, 'Empty vehicle name must always fail validation');
});

test('Unconfirmed overlapping rules STILL blocked on Publish (allowed in Draft with warning)', () => {
  const unconfirmedRules = EXACT_VEHICLE_RULES.map(r =>
    r.id === 'veh-giga-wni' ? { ...r, confirmed: false } : r
  );
  const report = detectVehicleCapacityConflicts(unconfirmedRules);
  assert.equal(report.hasConflicts, true);
  assert.equal(report.hasUnconfirmed, true);
  assert.equal(report.conflicts.length, 1);

  const pubCheck = validatePricingConfig(buildTestPricingConfig(unconfirmedRules), {
    requireConfirmedVehicleRanges: true
  });
  assert.equal(pubCheck.valid, false, 'Unconfirmed overlap must still be blocked on Publish');
});

// 4. Simulation & Public Pricing Sanitization
test('Admin simulation supports explicit per-pax vehicle selection for WNI 13 & 14', () => {
  const rowsDefault = generatePricingSimulation(cfg, 'WNI', [5, 6, 12, 13, 14, 15], 1.0, null);
  assert.equal(rowsDefault.find(r => r.pax === 13)?.requiresVehicleSelection, true);
  assert.equal(rowsDefault.find(r => r.pax === 14)?.requiresVehicleSelection, true);
  assert.equal(rowsDefault.find(r => r.pax === 15)?.selectedVehicleName, 'GIGA');

  const rowsPicked = generatePricingSimulation(
    cfg,
    'WNI',
    [13, 14],
    1.0,
    null,
    { 13: 'veh-hiace-wni', 14: 'veh-giga-wni' }
  );
  assert.equal(rowsPicked[0].selectedVehicleName, 'HIACE');
  assert.equal(rowsPicked[0].requiresVehicleSelection, false);
  assert.equal(rowsPicked[0].totalModalIDR, 4127000);
  assert.equal(rowsPicked[1].selectedVehicleName, 'GIGA');
  assert.equal(rowsPicked[1].requiresVehicleSelection, false);
  assert.equal(rowsPicked[1].totalModalIDR, 4506000);
});

test('Public pricing utils expose sanitized PublicVehicleOption[] with ZERO internal cost/margin leak', () => {
  const tourStub = { id: 'ts-bromo-test', pricingConfig: cfg };
  const wni13Unselected = calculateMixedPrivateTourPricing(tourStub, 13, 0, 1.0, null, null);
  assert.equal(wni13Unselected.requiresVehicleSelection, true);
  assert.equal(wni13Unselected.wniAvailable, true, 'Must remain available while awaiting vehicle selection');
  assert.equal(wni13Unselected.totalPriceIDR, 0);
  assert.equal(wni13Unselected.availableVehicleOptions?.length, 2);

  for (const opt of wni13Unselected.availableVehicleOptions || []) {
    assert.equal('costPerVehicleIDR' in (opt as any), false, 'MUST NOT leak costPerVehicleIDR');
    assert.equal('totalModalIDR' in (opt as any), false, 'MUST NOT leak totalModalIDR');
    assert.equal('profitIDR' in (opt as any), false, 'MUST NOT leak profitIDR');
    assert.equal('markupAmountIDR' in (opt as any), false, 'MUST NOT leak markupAmountIDR');
    assert.ok(opt.totalSellingIDR > 0);
    assert.ok(opt.pricePerPersonIDR > 0);
  }

  const wni13Hiace = calculateMixedPrivateTourPricing(tourStub, 13, 0, 1.0, null, 'veh-hiace-wni');
  const wni13Giga = calculateMixedPrivateTourPricing(tourStub, 13, 0, 1.0, null, 'veh-giga-wni');
  assert.equal(wni13Hiace.requiresVehicleSelection, false);
  assert.equal(wni13Hiace.selectedVehicleName, 'HIACE');
  assert.equal(wni13Giga.requiresVehicleSelection, false);
  assert.equal(wni13Giga.selectedVehicleName, 'GIGA');
  assert.ok(wni13Giga.totalPriceIDR > wni13Hiace.totalPriceIDR);

  const single13 = calculatePrivateTourPricing(tourStub, 'WNI', 13, 1.0, null, 'veh-giga-wni');
  assert.equal(single13.selectedVehicleName, 'GIGA');
  assert.equal(single13.totalPriceIDR, wni13Giga.totalPriceIDR);

  const publicSummary = buildPublicServicePricing(cfg);
  assert.equal(publicSummary.hasWNIPrice, true);
  assert.equal(publicSummary.hasWNAPrice, true);
  assert.ok((publicSummary.referencePriceWNI || 0) > 0);
  assert.ok((publicSummary.referencePriceWNA || 0) > 0);
});

console.log(`\nALL ${passed} TESTS PASSED!`);
