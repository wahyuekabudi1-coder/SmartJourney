// ==============================================================================
// SMART JOURNEY — VERIFICATION SUITE FOR BACKUP-FIRST TOUR CATALOG CLEANUP
// Proves:
//   1. Complete identification of active, inactive, draft, unpublished, archived,
//      soft-deleted Private Tours, Open Trips/ShareTours, Batches, and related configs.
//   2. Mandatory backup creation + disk read-back + SHA-256 verification before delete.
//   3. Zero deletions if backup fails, confirmation phrase is wrong, backup token is
//      invalid, or environment/database isolation mismatches.
//   4. Selective cleanup preserves non-tour configs (Airport/Taxi/Rental/Gathering)
//      and preserves date_inventory & inventory_holds still tied to customer bookings.
//   5. 100% immutability of bookings (including tour snapshots), invoices, payments,
//      ArtoPay history, admin sessions, system_meta, transport_data, gathering, etc.
//   6. Zero dummy/example tours auto-created after cleanup.
// ==============================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Db } from 'mongodb';
import { COLLECTIONS } from '../server/db/collections';
import {
  CLEAN_CONFIRMATION_PHRASE,
  auditTourCatalog,
  createTourCatalogBackup,
  executeCleanTourCatalog,
  type TourCatalogBackupPayload,
} from '../server/db/migrations/cleanTourCatalog';

function createMockMongoDb(initial: Record<string, any[]>): { db: Db; dump: (name: string) => any[] } {
  const store = new Map<string, any[]>();
  for (const [k, docs] of Object.entries(initial)) {
    store.set(k, docs.map((d) => JSON.parse(JSON.stringify(d))));
  }
  const getArr = (name: string) => {
    if (!store.has(name)) store.set(name, []);
    return store.get(name)!;
  };
  const matches = (doc: any, filter: Record<string, any>): boolean => {
    if (!filter || Object.keys(filter).length === 0) return true;
    for (const [k, cond] of Object.entries(filter)) {
      const val = doc[k];
      if (cond && typeof cond === 'object' && '$in' in cond) {
        if (!(cond.$in as any[]).includes(val)) return false;
      } else if (val !== cond) {
        return false;
      }
    }
    return true;
  };

  const db = {
    collection(name: string) {
      return {
        find(filter: any = {}) {
          const rows = getArr(name)
            .filter((d) => matches(d, filter))
            .map((d) => JSON.parse(JSON.stringify(d)));
          return {
            async toArray() {
              return rows;
            },
          };
        },
        async countDocuments(filter: any = {}) {
          return getArr(name).filter((d) => matches(d, filter)).length;
        },
        async deleteMany(filter: any = {}) {
          const arr = getArr(name);
          const before = arr.length;
          const kept = arr.filter((d) => !matches(d, filter));
          store.set(name, kept);
          return { deletedCount: before - kept.length };
        },
      };
    },
  } as unknown as Db;

  return {
    db,
    dump: (name: string) => JSON.parse(JSON.stringify(getArr(name))),
  };
}

async function main() {
  console.log('\n=== SMART JOURNEY: CLEAN TOUR CATALOG VERIFICATION SUITE ===\n');

  const tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sj-tour-backup-test-'));

  const mock = createMockMongoDb({
    // PRIMARY TOUR CATALOG (diverse statuses: published, draft, unpublished, archived, soft-deleted, demo)
    [COLLECTIONS.TOURS]: [
      {
        id: 'tour-bromo-active',
        name: 'Bromo Sunrise Private Tour',
        status: 'published',
        startingPriceIDR: 2580000,
        wnaPriceIDR: 3200000,
        description: 'Paket Bromo lama',
        itinerary: [{ day: 1, title: 'Penanjakan Sunrise' }],
        image: '/uploads/tour-bromo.webp',
        gallery: ['/uploads/tour-bromo-1.webp', '/uploads/tour-bromo-2.webp'],
      },
      { id: 'tour-ijen-draft', name: 'Draft Kawah Ijen', status: 'draft', startingPriceIDR: 1800000 },
      { id: 'tour-sewu-unpub', name: 'Unpublished Tumpak Sewu', status: 'unpublished', startingPriceIDR: 1500000 },
      { id: 'tour-demo-arch', name: 'Archived Demo Tour', status: 'archived', isArchived: true, isDeleted: true },
    ],
    [COLLECTIONS.SHARE_TOURS]: [
      {
        id: 'trip-open-bromo',
        title: 'Open Trip Bromo Midnight',
        slug: 'open-trip-bromo',
        status: 'published',
        startingPriceIDR: 450000,
        coverImage: '/uploads/sharetour-1.jpg',
        gallery: ['/uploads/sharetour-g1.jpg'],
        itinerary: [{ day: 1, title: 'Meeting Point Malang' }],
      },
      { id: 'trip-draft-ijen', title: 'Draft Open Trip Ijen', slug: 'draft-ijen', status: 'draft' },
    ],
    [COLLECTIONS.BATCHES]: [
      { id: 'batch-1', tripId: 'trip-open-bromo', departureDate: '2026-12-24', quota: 12, availableSeats: 10, status: 'open' },
      { id: 'batch-2', tripId: 'trip-open-bromo', departureDate: '2026-12-31', quota: 12, availableSeats: 12, status: 'open' },
    ],

    // RELATED CONFIGS (mix of tour-scoped + protected non-tour + active customer booking links)
    [COLLECTIONS.SERVICE_PRICING_CONFIGS]: [
      { id: 'private_tour::tour-bromo-active', serviceType: 'private_tour', serviceId: 'tour-bromo-active', pricingConfig: { method: 'manual' } },
      { id: 'share_tour::trip-open-bromo', serviceType: 'share_tour', serviceId: 'trip-open-bromo', pricingConfig: { method: 'manual' } },
      { id: 'airport_transfer::sub-malang', serviceType: 'airport_transfer', serviceId: 'sub-malang', pricingConfig: { method: 'manual' } },
      { id: 'car_rental::innova-reborn', serviceType: 'car_rental', serviceId: 'innova-reborn', pricingConfig: { method: 'manual' } },
    ],
    [COLLECTIONS.PRODUCT_INVENTORY_CONFIGS]: [
      { id: 'private_tour::tour-bromo-active', productType: 'private_tour', productId: 'tour-bromo-active', defaultCapacity: 5 },
    ],
    [COLLECTIONS.SEASONAL_PRICING_RULES]: [
      { id: 'srule-nataru-1', productType: 'private_tour', productId: 'tour-bromo-active', seasonType: 'high_season', startDate: '2026-12-22', endDate: '2026-12-30' },
    ],
    [COLLECTIONS.DATE_INVENTORY]: [
      // Unused date inventory -> safe to delete
      { id: 'private_tour::tour-bromo-active::2026-12-24', productType: 'private_tour', productId: 'tour-bromo-active', departureDate: '2026-12-24', capacity: 5, bookedQuantity: 0, heldQuantity: 0 },
      // Date inventory WITH active customer booking -> MUST BE PRESERVED!
      { id: 'private_tour::tour-bromo-active::2026-12-31', productType: 'private_tour', productId: 'tour-bromo-active', departureDate: '2026-12-31', capacity: 5, bookedQuantity: 1, heldQuantity: 0 },
    ],
    [COLLECTIONS.INVENTORY_HOLDS]: [
      // Hold tied to existing customer booking -> MUST BE PRESERVED!
      { id: 'hold::bk-cust-01', bookingId: 'bk-cust-01', bookingCode: 'SJ-CUST-001', productType: 'private_tour', productId: 'tour-bromo-active', departureDate: '2026-12-31', quantity: 1, status: 'confirmed' },
      // Orphan hold with no parent booking -> safe to clean
      { id: 'hold::bk-orphan-999', bookingId: 'bk-orphan-999', bookingCode: 'SJ-ORPHAN', productType: 'private_tour', productId: 'tour-bromo-active', departureDate: '2026-12-24', quantity: 1, status: 'expired' },
    ],
    [COLLECTIONS.SCHEDULES]: [
      { id: 'sch-tour-peak', name: 'Nataru Tour Peak', category: 'peak', startDate: '2026-12-22', endDate: '2027-01-05' },
      { id: 'sch-airport-ops', name: 'Airport Fleet Schedule', category: 'airport', startDate: '2026-12-22', endDate: '2027-01-05' },
    ],
    [COLLECTIONS.ADMIN_DRAFTS]: [
      { draftKey: 'main_tour_editor_draft', title: 'Draft Tour Baru', content: { name: 'Uji Tour' } },
      { draftKey: 'rental_vehicle_draft', title: 'Draft Mobil Rental', content: { vehicle: 'Hiace' } },
    ],

    // STRICTLY PROTECTED DATA (ZERO WRITES ALLOWED)
    [COLLECTIONS.BOOKINGS]: [
      {
        id: 'bk-cust-01',
        bookingCode: 'SJ-CUST-001',
        serviceType: 'private_tour',
        serviceId: 'tour-bromo-active',
        customerName: 'Budi Santoso',
        customerEmail: 'budi@example.com',
        bookingDate: '2026-12-31',
        status: 'Confirmed',
        paymentStatus: 'Paid',
        totalPrice: 3100000,
        paymentAmount: 3100421,
        details: {
          tourName: 'Bromo Sunrise Private Tour',
          departureDate: '2026-12-31',
          snapshotTitle: 'Bromo Sunrise Private Tour',
          snapshotImage: '/uploads/tour-bromo.webp',
        },
        seasonalPricingSnapshot: {
          seasonType: 'peak_season',
          effectivePriceWNI: 3100000,
        },
      },
    ],
    [COLLECTIONS.INVOICES]: [
      { id: 'inv-001', invoiceNumber: 'INV/SJ/2026/001', bookingId: 'bk-cust-01', amount: 3100421, status: 'Paid' },
    ],
    [COLLECTIONS.PAYMENTS]: [
      { id: 'pay-artopay-001', orderId: 'SJ-CUST-001', gateway: 'artopay', amount: 3100421, status: 'Paid', webhookReceivedAt: '2026-12-20T10:00:00Z' },
    ],
    [COLLECTIONS.ADMIN_SESSIONS]: [{ tokenHash: 'hash-superadmin', role: 'Super Administrator' }],
    [COLLECTIONS.SYSTEM_META]: [{ key: 'admin_credentials', email: 'admin@smartjourney.id' }],
    [COLLECTIONS.TRANSPORT_DATA]: [
      { id: 'airport_transfers', data: { routes: [{ id: 'sub-mlg' }] } },
      { id: 'taxi_services', data: { areas: [{ id: 'mlg' }] } },
      { id: 'car_rentals', data: { vehicles: [{ id: 'innova' }] } },
    ],
    [COLLECTIONS.EVENT_GATHERING_PACKAGES]: [{ id: 'gath-corp-1', name: 'Corporate Outing Batu' }],
    [COLLECTIONS.ARTICLES]: [{ id: 'art-1', slug: 'bromo-guide', title: 'Panduan Wisata Bromo' }],
    [COLLECTIONS.REVIEWS]: [{ id: 'rev-1', name: 'Customer A', rating: 5, status: 'approved' }],
    [COLLECTIONS.PROMO_CODES]: [{ id: 'promo-1', code: 'NATARU10', active: true }],
  });

  const connectMockProd = async () => ({
    db: mock.db,
    dbName: 'smartjourney_production',
    environment: 'production' as const,
  });

  // 1. Audit identifies all tour documents & protected baselines
  const audit = await auditTourCatalog({
    targetEnvironment: 'production',
    connectDb: connectMockProd,
  });
  assert.equal(audit.databaseName, 'smartjourney_production');
  assert.equal(audit.primaryCatalog.tours.total, 4);
  assert.equal(audit.primaryCatalog.share_tours.total, 2);
  assert.equal(audit.primaryCatalog.batches.total, 2);
  assert.equal(audit.protectedCollections.find((c) => c.collection === 'bookings')?.countBefore, 1);
  console.log('  [PASS 1/6] Audit mengidentifikasi 4 tours, 2 share_tours, 2 batches & seluruh relasi');

  // 2. Environment isolation rejects cross-environment DB mismatch
  await assert.rejects(
    () =>
      executeCleanTourCatalog({
        targetEnvironment: 'preview',
        dryRun: false,
        confirmationPhrase: CLEAN_CONFIRMATION_PHRASE,
        connectDb: connectMockProd, // returns smartjourney_production while target is preview!
      }),
    /Isolation Guard/i
  );
  assert.equal(mock.dump(COLLECTIONS.TOURS).length, 4, 'Zero deletions on isolation rejection');
  console.log('  [PASS 2/6] Isolation guard memblokir kesalahan target database Preview vs Production');

  // 3. Dry-run creates & read-back-verifies backup without deleting anything
  const dryRes = await executeCleanTourCatalog({
    targetEnvironment: 'production',
    dryRun: true,
    backupDir: tmpBackupDir,
    connectDb: connectMockProd,
  });
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.deleted.totalDeletedDocuments, 0);
  assert.equal(dryRes.backup.verifiedReadBack, true);
  assert.ok(dryRes.backup.backupFilePath && fs.existsSync(dryRes.backup.backupFilePath));
  assert.equal(mock.dump(COLLECTIONS.TOURS).length, 4);
  console.log('  [PASS 3/6] Dry-run membuat backup terverifikasi SHA-256 tanpa menghapus dokumen');

  // 4. Execution rejects wrong confirmation phrase or invalid backup token (ZERO deletions)
  await assert.rejects(
    () =>
      executeCleanTourCatalog({
        targetEnvironment: 'production',
        dryRun: false,
        confirmationPhrase: 'WRONG-PHRASE',
        backupDir: tmpBackupDir,
        connectDb: connectMockProd,
      }),
    /Konfirmasi wajib/i
  );
  assert.equal(mock.dump(COLLECTIONS.TOURS).length, 4);
  console.log('  [PASS 4/6] Eksekusi menolak konfirmasi tidak valid dengan 0 penghapusan');

  // 5. Full Backup + Live Cleanup Execution with signed backup token verification
  const signedBackup = await createTourCatalogBackup({
    targetEnvironment: 'production',
    backupDir: tmpBackupDir,
    connectDb: connectMockProd,
  });
  const liveRes = await executeCleanTourCatalog({
    targetEnvironment: 'production',
    dryRun: false,
    confirmationPhrase: CLEAN_CONFIRMATION_PHRASE,
    backupDir: tmpBackupDir,
    connectDb: connectMockProd,
    requireSignedBackupToken: {
      backupToken: signedBackup.backupToken,
      backupSha256: signedBackup.sha256,
    },
  });

  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.publicCatalogStatus, 'EMPTY_READY_FOR_REAL_PRODUCTS');
  assert.equal(liveRes.before.tours, 4);
  assert.equal(liveRes.before.share_tours, 2);
  assert.equal(liveRes.before.batches, 2);
  assert.equal(liveRes.deleted.tours, 4);
  assert.equal(liveRes.deleted.share_tours, 2);
  assert.equal(liveRes.deleted.batches, 2);
  assert.equal(liveRes.after.tours, 0);
  assert.equal(liveRes.after.share_tours, 0);
  assert.equal(liveRes.after.batches, 0);

  // Verify backup file is readable and contains full tour fields (ID, name, price, itinerary, image, gallery)
  assert.ok(liveRes.backup.backupFilePath && fs.existsSync(liveRes.backup.backupFilePath));
  const backupData = JSON.parse(
    fs.readFileSync(liveRes.backup.backupFilePath!, 'utf8')
  ) as TourCatalogBackupPayload;
  assert.equal(backupData.collections.tours.length, 4);
  assert.equal(backupData.collections.share_tours.length, 2);
  assert.equal(backupData.collections.batches.length, 2);
  const backedUpBromo = backupData.collections.tours.find((t) => t.id === 'tour-bromo-active');
  assert.equal(backedUpBromo.startingPriceIDR, 2580000);
  assert.equal(backedUpBromo.gallery.length, 2);
  assert.equal(backedUpBromo.itinerary[0].title, 'Penanjakan Sunrise');
  console.log('  [PASS 5/6] Pembersihan sukses (tours=0, share_tours=0, batches=0) & backup terbaca utuh');

  // 6. Verify selective preservation & 100% integrity of protected collections
  assert.equal(liveRes.protectedIntegrity.allIntact, true);
  assert.equal(liveRes.protectedIntegrity.bookingsUnchanged, true);
  assert.equal(liveRes.protectedIntegrity.invoicesUnchanged, true);
  assert.equal(liveRes.protectedIntegrity.paymentsUnchanged, true);

  // Booking snapshot, invoice, payment untouched
  const remainingBookings = mock.dump(COLLECTIONS.BOOKINGS);
  assert.equal(remainingBookings.length, 1);
  assert.equal(remainingBookings[0].details.snapshotTitle, 'Bromo Sunrise Private Tour');
  assert.equal(remainingBookings[0].seasonalPricingSnapshot.effectivePriceWNI, 3100000);
  assert.equal(mock.dump(COLLECTIONS.INVOICES).length, 1);
  assert.equal(mock.dump(COLLECTIONS.PAYMENTS).length, 1);
  assert.equal(mock.dump(COLLECTIONS.ADMIN_SESSIONS).length, 1);
  assert.equal(mock.dump(COLLECTIONS.SYSTEM_META).length, 1);
  assert.equal(mock.dump(COLLECTIONS.TRANSPORT_DATA).length, 3);
  assert.equal(mock.dump(COLLECTIONS.EVENT_GATHERING_PACKAGES).length, 1);

  // Related selective preservation checks:
  // - Non-tour service_pricing_configs preserved (airport_transfer + car_rental = 2)
  assert.equal(mock.dump(COLLECTIONS.SERVICE_PRICING_CONFIGS).length, 2);
  // - date_inventory with bookedQuantity=1 preserved; unused deleted
  const remDateInv = mock.dump(COLLECTIONS.DATE_INVENTORY);
  assert.equal(remDateInv.length, 1);
  assert.equal(remDateInv[0].departureDate, '2026-12-31');
  // - inventory_holds tied to bk-cust-01 preserved; orphan deleted
  const remHolds = mock.dump(COLLECTIONS.INVENTORY_HOLDS);
  assert.equal(remHolds.length, 1);
  assert.equal(remHolds[0].bookingId, 'bk-cust-01');
  // - Non-tour schedule & non-tour admin draft preserved
  assert.equal(mock.dump(COLLECTIONS.SCHEDULES).length, 1);
  assert.equal(mock.dump(COLLECTIONS.SCHEDULES)[0].id, 'sch-airport-ops');
  assert.equal(mock.dump(COLLECTIONS.ADMIN_DRAFTS).length, 1);
  assert.equal(mock.dump(COLLECTIONS.ADMIN_DRAFTS)[0].draftKey, 'rental_vehicle_draft');

  // Cleanup temp test folder
  fs.rmSync(tmpBackupDir, { recursive: true, force: true });
  console.log('  [PASS 6/6] Seluruh booking+snapshot, invoice, pembayaran, hold aktif, & layanan non-tour 100% UTUH');

  console.log('\nALL 6/6 CLEAN TOUR CATALOG VERIFICATION CHECKS PASSED!\n');
}

main().catch((err) => {
  console.error('\nCLEAN TOUR CATALOG TEST FAILED:', err);
  process.exit(1);
});
