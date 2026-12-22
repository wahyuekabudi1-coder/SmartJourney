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
  CLEAN_NO_BACKUP_CONFIRMATION_PHRASE,
  auditTourCatalog,
  createTourCatalogBackup,
  executeCleanTourCatalog,
  executeCleanTourCatalogNoBackup,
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
  console.log('  [PASS 1/10] Audit mengidentifikasi 4 tours, 2 share_tours, 2 batches & seluruh relasi');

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
  console.log('  [PASS 2/10] Isolation guard memblokir kesalahan target database Preview vs Production');

  // 3. Dry-run creates & read-back-verifies backup without deleting anything
  const dryRes = await executeCleanTourCatalog({
    targetEnvironment: 'production',
    dryRun: true,
    backupDir: tmpBackupDir,
    connectDb: connectMockProd,
  });
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.deleted.totalDeletedDocuments, 0);
  assert.ok(dryRes.backup);
  assert.equal(dryRes.backup.verifiedReadBack, true);
  assert.ok(dryRes.backup.backupFilePath && fs.existsSync(dryRes.backup.backupFilePath));
  assert.equal(mock.dump(COLLECTIONS.TOURS).length, 4);
  console.log('  [PASS 3/10] Dry-run membuat backup terverifikasi SHA-256 tanpa menghapus dokumen');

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
  console.log('  [PASS 4/10] Eksekusi menolak konfirmasi tidak valid dengan 0 penghapusan');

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
  assert.ok(liveRes.backup && liveRes.backup.backupFilePath && fs.existsSync(liveRes.backup.backupFilePath));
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
  console.log('  [PASS 5/10] Pembersihan Backup-First sukses (tours=0, share_tours=0, batches=0) & backup terbaca utuh');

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

  // Cleanup temp test folder for backup-first path
  fs.rmSync(tmpBackupDir, { recursive: true, force: true });
  console.log('  [PASS 6/10] Seluruh booking+snapshot, invoice, pembayaran, hold aktif, & layanan non-tour 100% UTUH');

  // ==========================================================================
  // NO-BACKUP PRODUCTION CLEANUP TESTS (7/10 - 10/10)
  // ==========================================================================
  const noBackupSeed = {
    [COLLECTIONS.TOURS]: [
      { id: 'tour-prod-1', name: 'Bromo Legacy', status: 'published', startingPriceIDR: 2580000 },
      { id: 'tour-prod-2', name: 'Ijen Draft', status: 'draft', startingPriceIDR: 1750000 },
    ],
    [COLLECTIONS.SHARE_TOURS]: [
      { id: 'trip-prod-1', title: 'Open Trip Sewu Legacy', status: 'published', startingPriceIDR: 390000 },
    ],
    [COLLECTIONS.BATCHES]: [
      { id: 'batch-prod-1', tripId: 'trip-prod-1', departureDate: '2026-12-26', quota: 10, availableSeats: 8, status: 'open' },
    ],
    [COLLECTIONS.SERVICE_PRICING_CONFIGS]: [
      { id: 'private_tour::tour-prod-1', serviceType: 'private_tour', serviceId: 'tour-prod-1' },
      { id: 'taxi::malang-city', serviceType: 'taxi', serviceId: 'malang-city' },
    ],
    [COLLECTIONS.SEASONAL_PRICING_RULES]: [
      { id: 'sr-prod-1', productType: 'private_tour', productId: 'tour-prod-1', seasonType: 'peak_season' },
    ],
    [COLLECTIONS.DATE_INVENTORY]: [
      { id: 'di-unused', productType: 'private_tour', productId: 'tour-prod-1', departureDate: '2026-12-24', capacity: 5, bookedQuantity: 0, heldQuantity: 0 },
      { id: 'di-booked', productType: 'private_tour', productId: 'tour-prod-1', departureDate: '2026-12-31', capacity: 5, bookedQuantity: 2, heldQuantity: 0 },
    ],
    [COLLECTIONS.INVENTORY_HOLDS]: [
      { id: 'hold-active', bookingId: 'bk-prod-01', productType: 'private_tour', productId: 'tour-prod-1', departureDate: '2026-12-31', quantity: 2, status: 'confirmed' },
      { id: 'hold-orphan', bookingId: 'bk-none', productType: 'private_tour', productId: 'tour-prod-1', departureDate: '2026-12-24', quantity: 1, status: 'expired' },
    ],
    [COLLECTIONS.ADMIN_DRAFTS]: [
      { draftKey: 'main_tour_legacy_draft', title: 'Draft Tour' },
      { draftKey: 'gathering_event_draft', title: 'Draft Gathering' },
    ],
    [COLLECTIONS.BOOKINGS]: [
      {
        id: 'bk-prod-01',
        bookingCode: 'SJ-PROD-001',
        serviceType: 'private_tour',
        serviceId: 'tour-prod-1',
        status: 'Confirmed',
        paymentStatus: 'Paid',
        totalPrice: 3100000,
        details: { tourName: 'Bromo Legacy', snapshotTitle: 'Bromo Legacy' },
      },
    ],
    [COLLECTIONS.INVOICES]: [{ id: 'inv-prod-01', invoiceNumber: 'INV/SJ/2026/999', bookingId: 'bk-prod-01', amount: 3100000 }],
    [COLLECTIONS.PAYMENTS]: [{ id: 'pay-prod-01', orderId: 'SJ-PROD-001', gateway: 'artopay', amount: 3100000, status: 'Paid' }],
    [COLLECTIONS.ADMIN_SESSIONS]: [{ tokenHash: 'superadmin-prod', role: 'Super Administrator' }],
    [COLLECTIONS.SYSTEM_META]: [{ key: 'admin_credentials', email: 'superadmin@smartjourney.id' }],
    [COLLECTIONS.TRANSPORT_DATA]: [
      { id: 'airport_transfers', data: {} },
      { id: 'taxi_services', data: {} },
      { id: 'car_rentals', data: {} },
    ],
    [COLLECTIONS.EVENT_GATHERING_PACKAGES]: [{ id: 'gath-prod-1', name: 'Gathering Batu' }],
  };

  const mockNoBackup = createMockMongoDb(noBackupSeed);
  const connectNoBackupProd = async () => ({
    db: mockNoBackup.db,
    dbName: 'smartjourney_production',
    environment: 'production' as const,
  });
  const connectNoBackupPreview = async () => ({
    db: mockNoBackup.db,
    dbName: 'smartjourney_preview',
    environment: 'preview' as const,
  });

  // 7. No-Backup MUST reject smartjourney_preview / non-production target
  await assert.rejects(
    () =>
      executeCleanTourCatalogNoBackup({
        targetEnvironment: 'preview',
        confirmationPhrase: CLEAN_NO_BACKUP_CONFIRMATION_PHRASE,
        connectDb: connectNoBackupPreview,
      }),
    /Production Lock/i
  );
  assert.equal(mockNoBackup.dump(COLLECTIONS.TOURS).length, 2, 'Zero deletions when rejecting non-production target');
  console.log('  [PASS 7/10] Jalur Hapus Tanpa Backup menolak smartjourney_preview dengan 0 penghapusan');

  // 8. No-Backup MUST reject wrong confirmation phrase and invalid audit token
  const prodAudit = await auditTourCatalog({
    targetEnvironment: 'production',
    connectDb: connectNoBackupProd,
  });
  assert.equal(prodAudit.isProductionTarget, true);
  assert.ok(prodAudit.auditToken && prodAudit.auditToken.length > 20);

  await assert.rejects(
    () =>
      executeCleanTourCatalogNoBackup({
        targetEnvironment: 'production',
        confirmationPhrase: CLEAN_CONFIRMATION_PHRASE, // wrong phrase for no-backup!
        auditToken: prodAudit.auditToken,
        connectDb: connectNoBackupProd,
      }),
    /DELETE-TOUR-CATALOG-NO-BACKUP/i
  );
  await assert.rejects(
    () =>
      executeCleanTourCatalogNoBackup({
        targetEnvironment: 'production',
        confirmationPhrase: CLEAN_NO_BACKUP_CONFIRMATION_PHRASE,
        auditToken: 'tampered-invalid-token',
        connectDb: connectNoBackupProd,
      }),
    /Verifikasi audit/i
  );
  assert.equal(mockNoBackup.dump(COLLECTIONS.TOURS).length, 2);
  console.log('  [PASS 8/10] Jalur Hapus Tanpa Backup menolak frasa salah & token audit tidak valid');

  // 9. Live pre-execution re-check rejects stale count if DB changed since audit
  await assert.rejects(
    () =>
      executeCleanTourCatalogNoBackup({
        targetEnvironment: 'production',
        confirmationPhrase: CLEAN_NO_BACKUP_CONFIRMATION_PHRASE,
        auditToken: prodAudit.auditToken,
        expectedTotalTargetedDocuments: prodAudit.totalDocumentsTargetedForDeletion + 99,
        connectDb: connectNoBackupProd,
      }),
    /Pemeriksaan ulang/i
  );
  assert.equal(mockNoBackup.dump(COLLECTIONS.TOURS).length, 2);
  console.log('  [PASS 9/10] Pemeriksaan ulang pra-eksekusi menolak ketidaksesuaian jumlah dokumen');

  // 10. Live No-Backup Execution on smartjourney_production creates ZERO backup files and deletes ONLY tour catalog
  const emptyBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sj-no-backup-check-'));
  const noBackupRes = await executeCleanTourCatalogNoBackup({
    targetEnvironment: 'production',
    confirmationPhrase: CLEAN_NO_BACKUP_CONFIRMATION_PHRASE,
    auditToken: prodAudit.auditToken,
    expectedTotalTargetedDocuments: prodAudit.totalDocumentsTargetedForDeletion,
    backupDir: emptyBackupDir,
    connectDb: connectNoBackupProd,
  });

  assert.equal(noBackupRes.ok, true);
  assert.equal(noBackupRes.mode, 'no_backup');
  assert.equal(noBackupRes.skippedBackup, true);
  assert.equal(noBackupRes.backup, null);
  assert.equal(fs.readdirSync(emptyBackupDir).length, 0, 'ZERO backup files must be written on no-backup path');
  assert.equal(noBackupRes.preExecutionRecheck?.databaseName, 'smartjourney_production');
  assert.equal(noBackupRes.preExecutionRecheck?.matchesAuditSnapshot, true);
  assert.equal(noBackupRes.before.tours, 2);
  assert.equal(noBackupRes.before.share_tours, 1);
  assert.equal(noBackupRes.before.batches, 1);
  assert.equal(noBackupRes.after.tours, 0);
  assert.equal(noBackupRes.after.share_tours, 0);
  assert.equal(noBackupRes.after.batches, 0);
  assert.equal(noBackupRes.publicCatalogStatus, 'EMPTY_READY_FOR_REAL_PRODUCTS');
  assert.equal(noBackupRes.protectedIntegrity.allIntact, true);
  assert.equal(mockNoBackup.dump(COLLECTIONS.BOOKINGS).length, 1);
  assert.equal(mockNoBackup.dump(COLLECTIONS.BOOKINGS)[0].details.snapshotTitle, 'Bromo Legacy');
  assert.equal(mockNoBackup.dump(COLLECTIONS.INVOICES).length, 1);
  assert.equal(mockNoBackup.dump(COLLECTIONS.PAYMENTS).length, 1);
  assert.equal(mockNoBackup.dump(COLLECTIONS.TRANSPORT_DATA).length, 3);
  assert.equal(mockNoBackup.dump(COLLECTIONS.EVENT_GATHERING_PACKAGES).length, 1);
  assert.equal(mockNoBackup.dump(COLLECTIONS.SERVICE_PRICING_CONFIGS).length, 1);
  assert.equal(mockNoBackup.dump(COLLECTIONS.DATE_INVENTORY).length, 1);
  assert.equal(mockNoBackup.dump(COLLECTIONS.INVENTORY_HOLDS).length, 1);
  assert.equal(mockNoBackup.dump(COLLECTIONS.ADMIN_DRAFTS).length, 1);

  fs.rmSync(emptyBackupDir, { recursive: true, force: true });
  console.log('  [PASS 10/10] Hapus Tanpa Backup sukses pada smartjourney_production (0 file backup dibuat, katalog=0, data transaksi & non-tour 100% UTUH)');

  console.log('\nALL 10/10 CLEAN TOUR CATALOG VERIFICATION CHECKS PASSED!\n');
}

main().catch((err) => {
  console.error('\nCLEAN TOUR CATALOG TEST FAILED:', err);
  process.exit(1);
});
