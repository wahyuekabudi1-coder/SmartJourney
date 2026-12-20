#!/usr/bin/env node
/**
 * Safe, Backup-First Production CRUD Sync Script for:
 *   ID:     tour-ts-one-day-amazing-sunrise-promo-bromo
 *   Title:  TS — One Day Amazing Sunrise Point Promo Bromo
 *
 * SAFETY GUARANTEES:
 * 1. Dry-run by default (read-only audit + backup). Pass `--apply` to create the record.
 * 2. Verifies target `/api/health` returns HTTP 200 and `"engine": "mysql"` before any write.
 * 3. Downloads a timestamped backup of all existing tours before creating the record.
 * 4. Idempotent: never overwrites or deletes existing products, services, bookings, invoices,
 *    payments, or customers.
 * 5. Preserves exact Preview data (description, highlights, itinerary, includes, excludes,
 *    and 7 Dynamic Pricing draft cost components with marginValue = 0 and selling prices = 0).
 *
 * USAGE (Dry-run audit first):
 *   TARGET_URL=https://smartjourney.id \
 *   ADMIN_EMAIL=your-admin@smartjourney.id \
 *   ADMIN_PASSWORD=your-password \
 *   node scripts/sync-ts-tour-production.mjs
 *
 * USAGE (Backup + create via official CRUD after confirming target DB):
 *   TARGET_URL=https://smartjourney.id \
 *   ADMIN_EMAIL=your-admin@smartjourney.id \
 *   ADMIN_PASSWORD=your-password \
 *   node scripts/sync-ts-tour-production.mjs --apply
 */

import fs from 'fs';
import path from 'path';

const TARGET_URL = (process.env.TARGET_URL || 'https://smartjourney.id').replace(/\/+$/, '');
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const APPLY = process.argv.includes('--apply');
const ALLOW_NON_MYSQL = process.argv.includes('--allow-non-mysql');

const TS_TOUR_PAYLOAD = {
  id: 'tour-ts-one-day-amazing-sunrise-promo-bromo',
  name: 'TS — One Day Amazing Sunrise Point Promo Bromo',
  description:
    'Experience the breathtaking beauty of Mount Bromo on an unforgettable one-day adventure. Begin your journey by witnessing the spectacular sunrise from Amazing Sunrise Point, surrounded by magnificent mountain scenery and a sea of clouds.\n\nContinue exploring the iconic landscapes of Mount Bromo, enjoy panoramic mountain views, and experience the adventure of visiting the famous Bromo Crater.\n\nA perfect one-day escape for travelers who want to discover the natural beauty of Bromo.',
  category: 'Private Tour',
  subcategory: 'One Day Trip',
  days: 1,
  nights: 0,
  duration: '1 Day / One Day Trip',
  startingPrice: 0,
  startingPriceIDR: 0,
  wniPrice: 0,
  wnaPrice: 0,
  wnaPriceIDR: 0,
  rating: 5,
  reviewCount: 0,
  image: '/bromo.png',
  gallery: ['/bromo.png'],
  highlights: [
    'Amazing Sunrise Point',
    'Spectacular Bromo Sunrise',
    'Mount Bromo Panoramic View',
    'Bromo Crater Experience',
    'One Day Bromo Adventure',
  ],
  itinerary: [
    {
      day: 1,
      title: '1 Day / One Day Trip — Amazing Sunrise Point Promo Bromo',
      activities: [
        {
          time: 'Early Morning',
          title: 'Early Morning — Pick-up & Departure',
          description: 'Pick-up at the agreed meeting point. Travel to the Mount Bromo area.',
        },
        {
          time: 'Sunrise',
          title: 'Sunrise Experience',
          description:
            'Transfer by 4WD Jeep to Amazing Sunrise Point. Enjoy the sunrise and mountain panorama. Photo and documentation opportunity.',
        },
        {
          time: 'Explore',
          title: 'Explore Mount Bromo',
          description: 'Continue exploring the Bromo landscape. Enjoy the panoramic views. Visit the Bromo Crater.',
        },
        {
          time: 'Return',
          title: 'Return',
          description: 'Return journey. Drop-off at the agreed location.',
        },
      ],
    },
  ],
  includes: [
    'Transportation according to the selected package.',
    'Bromo 4WD Jeep.',
    'Bromo entrance ticket.',
    'Village contribution.',
    'Toll fee.',
  ],
  excludes: [
    'Personal expenses.',
    'Meals and beverages.',
    'Additional activities outside the itinerary.',
    'Other expenses not specifically listed as included.',
  ],
  facilities: [],
  whatToBring: [],
  pickupLocation: 'Agreed meeting point',
  departureInfo: 'Destinasi: Gunung Bromo, Jawa Timur',
  additionalInfo: 'Destinasi: Gunung Bromo, Jawa Timur | Durasi: 1 Day / One Day Trip',
  bookingInfo: 'Pricing configuration saved as draft (selling price pending owner decision).',
  faq: [],
  status: 'published',
  pricingConfig: {
    method: 'automatic',
    isPricingDraft: true,
    manualPriceWNI: 0,
    manualPriceWNA: 0,
    manualPriceType: 'per_person',
    costComponents: [
      {
        id: 'cc-jeep-bromo',
        name: 'Jeep Bromo',
        amount: 550000,
        unitType: 'by_capacity',
        capacity: 5,
        quantity: 1,
        participantCategory: 'all',
        notes: 'Maximum 5 pax per Jeep',
      },
      {
        id: 'cc-entrance-wni',
        name: 'Entrance Ticket (WNI)',
        amount: 79000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNI',
        notes: 'Per person (WNI)',
      },
      {
        id: 'cc-village-wni',
        name: 'Village Contribution (WNI)',
        amount: 25000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNI',
        notes: 'Per person (WNI)',
      },
      {
        id: 'cc-entrance-wna',
        name: 'Entrance Ticket (WNA)',
        amount: 255000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNA',
        notes: 'Per person (WNA)',
      },
      {
        id: 'cc-village-wna',
        name: 'Village Contribution (WNA)',
        amount: 35000,
        unitType: 'per_person',
        quantity: 1,
        participantCategory: 'WNA',
        notes: 'Per person (WNA)',
      },
      {
        id: 'cc-shuttle',
        name: 'Shuttle',
        amount: 950000,
        unitType: 'per_booking',
        quantity: 1,
        participantCategory: 'all',
        notes: 'Per group',
      },
      {
        id: 'cc-toll',
        name: 'Toll',
        amount: 200000,
        unitType: 'per_booking',
        quantity: 1,
        participantCategory: 'all',
        notes: 'Per group',
      },
    ],
    marginType: 'percentage',
    marginValue: 0,
    roundingStep: 0,
    tiers: [],
    supportsWNA: true,
    maxPax: 100,
  },
};

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON response (e.g. Vercel 500 text)
  }
  return { status: res.status, ok: res.ok, json, text };
}

async function main() {
  console.log(`=== SMART JOURNEY TS TOUR PRODUCTION AUDIT / SYNC ===`);
  console.log(`Target URL : ${TARGET_URL}`);
  console.log(`Mode       : ${APPLY ? 'APPLY (backup + official CRUD POST)' : 'DRY-RUN (read-only audit)'}`);
  console.log('');

  // 1. Check /api/health
  const health = await fetchJson(`${TARGET_URL}/api/health`);
  if (!health.ok || !health.json) {
    console.error(`[ABORT] GET ${TARGET_URL}/api/health failed (HTTP ${health.status}):`);
    console.error(health.text.slice(0, 400));
    process.exit(1);
  }

  console.log(`[1/5] Health Check OK: engine=${health.json.engine} (${health.json.engineDetails || ''}), runtime=${health.json.runtime}, env=${health.json.environment}`);

  if (APPLY && health.json.engine !== 'mysql' && !ALLOW_NON_MYSQL) {
    console.error(`[ABORT] Refusing to write because target engine is "${health.json.engine}" instead of "mysql".`);
    console.error(`        Pass --allow-non-mysql only if intentionally targeting a non-MySQL staging instance.`);
    process.exit(1);
  }

  // 2. Check public /api/main-tours
  const pubCatalog = await fetchJson(`${TARGET_URL}/api/main-tours`);
  if (!pubCatalog.ok || !Array.isArray(pubCatalog.json)) {
    console.error(`[ABORT] GET ${TARGET_URL}/api/main-tours failed (HTTP ${pubCatalog.status})`);
    process.exit(1);
  }
  const existingPublic = pubCatalog.json.find((t) => t.id === TS_TOUR_PAYLOAD.id);
  console.log(`[2/5] Public Catalog: ${pubCatalog.json.length} published tours. TS record in public catalog: ${existingPublic ? 'FOUND' : 'NOT FOUND'}`);

  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.log('');
    console.log('[INFO] ADMIN_EMAIL / ADMIN_PASSWORD not provided; skipping admin check, backup, and write.');
    if (APPLY) {
      console.error('[ABORT] --apply requires ADMIN_EMAIL and ADMIN_PASSWORD environment variables.');
      process.exit(1);
    }
    return;
  }

  // 3. Admin Login
  const login = await fetchJson(`${TARGET_URL}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  if (!login.ok || !login.json?.token) {
    console.error(`[ABORT] Admin login failed (HTTP ${login.status}): ${login.json?.error || login.text.slice(0, 200)}`);
    process.exit(1);
  }
  const token = login.json.token;
  console.log(`[3/5] Admin Login OK (role=${login.json.role})`);

  // 4. Backup all existing tours before ANY write
  const allToursRes = await fetchJson(`${TARGET_URL}/api/main-tours?all=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!allToursRes.ok || !Array.isArray(allToursRes.json)) {
    console.error(`[ABORT] Could not fetch full tours list for backup (HTTP ${allToursRes.status}).`);
    process.exit(1);
  }

  const backupsDir = path.resolve(process.cwd(), 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(backupsDir, `production-tours-backup-${stamp}.json`);
  fs.writeFileSync(
    backupFile,
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        targetUrl: TARGET_URL,
        engine: health.json.engine,
        count: allToursRes.json.length,
        tours: allToursRes.json,
      },
      null,
      2
    ),
    'utf8'
  );
  console.log(`[4/5] Backup saved: ${backupFile} (${allToursRes.json.length} tours preserved)`);

  const existingAny = allToursRes.json.find((t) => t.id === TS_TOUR_PAYLOAD.id);
  if (existingAny) {
    console.log(`[5/5] TS record ALREADY EXISTS on target (status=${existingAny.status}). No duplicate created.`);
    return;
  }

  if (!APPLY) {
    console.log('[5/5] DRY-RUN complete. TS record is NOT on target yet. Re-run with --apply to create it via official POST /api/main-tours.');
    return;
  }

  // 5. Create via official CRUD endpoint (never deletes or modifies other records)
  const created = await fetchJson(`${TARGET_URL}/api/main-tours`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(TS_TOUR_PAYLOAD),
  });
  if (!created.ok) {
    console.error(`[ABORT] POST ${TARGET_URL}/api/main-tours failed (HTTP ${created.status}): ${created.json?.error || created.text.slice(0, 300)}`);
    process.exit(1);
  }
  console.log(`[5/5] Created TS record via official CRUD (HTTP ${created.status}). Verifying public endpoints...`);

  const verifyList = await fetchJson(`${TARGET_URL}/api/main-tours`);
  const verifyDetail = await fetchJson(`${TARGET_URL}/api/main-tours/${encodeURIComponent(TS_TOUR_PAYLOAD.id)}`);
  const inList = Array.isArray(verifyList.json) && verifyList.json.some((t) => t.id === TS_TOUR_PAYLOAD.id);
  console.log(`      Public catalog contains TS : ${inList}`);
  console.log(`      Detail endpoint HTTP       : ${verifyDetail.status} (name="${verifyDetail.json?.name}", status="${verifyDetail.json?.status}")`);
  if (!inList || !verifyDetail.ok) {
    console.error('[ERROR] Post-create verification failed!');
    process.exit(1);
  }
  console.log('✅ Verified on target deployment.');
}

main().catch((err) => {
  console.error('[FATAL]', err?.message || err);
  process.exit(1);
});
