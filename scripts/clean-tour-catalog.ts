// ==============================================================================
// SMART JOURNEY — CLI TOUR CATALOG CLEANUP (BACKUP-FIRST + VERIFIED)
//
// Usage:
//   1. Audit / Dry-run (default, safe read-only + verified backup):
//      VERCEL_ENV=production STORAGE_MONGODB_URI="..." \
//        npm run clean:tour-catalog -- --target=production --dry-run
//
//   2. Live Execution on Public Website Database (smartjourney_production):
//      VERCEL_ENV=production STORAGE_MONGODB_URI="..." \
//        npm run clean:tour-catalog -- --target=production --execute --confirm=CLEAN-TOUR-CATALOG
//
//   3. Live Execution on Preview Database (smartjourney_preview):
//      VERCEL_ENV=preview STORAGE_MONGODB_URI="..." \
//        npm run clean:tour-catalog -- --target=preview --execute --confirm=CLEAN-TOUR-CATALOG
//
// Safety Guarantees:
//   - Never touches Production and Preview simultaneously.
//   - Always writes and read-back-verifies JSON backup (SHA-256) before deletion.
//   - Aborts immediately with zero deletions if backup fails.
//   - Never modifies bookings, invoices, payments, customers, auth, media, or non-tour services.
// ==============================================================================

import path from 'node:path';
import {
  CLEAN_CONFIRMATION_PHRASE,
  executeCleanTourCatalog,
} from '../server/db/migrations/cleanTourCatalog';
import { closeMongoConnection } from '../server/db/mongodb';
import {
  getAppEnvironment,
  getExpectedMongoDbName,
  redactMongoSecrets,
  type AppEnvironment,
} from '../server/env';

function parseArgs(argv: string[]) {
  const args = new Map<string, string | boolean>();
  for (const raw of argv) {
    if (!raw.startsWith('--')) continue;
    const eq = raw.indexOf('=');
    if (eq > 0) {
      args.set(raw.slice(2, eq), raw.slice(eq + 1));
    } else {
      args.set(raw.slice(2), true);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rawTarget = String(args.get('target') || '').trim().toLowerCase();

  if (rawTarget !== 'production' && rawTarget !== 'preview' && rawTarget !== 'development') {
    console.error(
      'Error: Parameter --target wajib diisi ("production" untuk smartjourney_production, atau "preview" untuk smartjourney_preview).'
    );
    console.error(
      'Contoh dry-run: npm run clean:tour-catalog -- --target=production --dry-run'
    );
    process.exit(1);
  }

  const targetEnv = rawTarget as AppEnvironment;
  const activeEnv = getAppEnvironment();
  const expectedDb = getExpectedMongoDbName(targetEnv);

  if (targetEnv === 'production' && activeEnv !== 'production') {
    console.error(
      `[Isolation Guard] --target=production memerlukan VERCEL_ENV=production atau NODE_ENV=production (saat ini: "${activeEnv}").`
    );
    process.exit(1);
  }
  if (targetEnv !== 'production' && activeEnv === 'production') {
    console.error(
      `[Isolation Guard] Environment saat ini adalah production, tidak boleh menjalankan --target=${targetEnv}.`
    );
    process.exit(1);
  }

  const isExecute = Boolean(args.get('execute')) && !Boolean(args.get('dry-run'));
  const confirmPhrase = String(args.get('confirm') || '').trim();
  const backupDirArg = typeof args.get('backup-dir') === 'string' ? String(args.get('backup-dir')) : '';
  const backupDir = backupDirArg
    ? path.resolve(process.cwd(), backupDirArg)
    : path.resolve(process.cwd(), 'backups');

  if (isExecute && confirmPhrase !== CLEAN_CONFIRMATION_PHRASE) {
    console.error(
      `Error: Eksekusi penghapusan memerlukan --confirm=${CLEAN_CONFIRMATION_PHRASE}.`
    );
    process.exit(1);
  }

  console.log('\n====================================================================');
  console.log('SMART JOURNEY — CLEAN TOUR CATALOG (BACKUP-FIRST)');
  console.log('====================================================================');
  console.log(`Mode        : ${isExecute ? 'LIVE EXECUTION (DELETE AFTER VERIFIED BACKUP)' : 'DRY-RUN (AUDIT + VERIFIED BACKUP ONLY)'}`);
  console.log(`Environment : ${targetEnv}`);
  console.log(`Target DB   : ${expectedDb}`);
  console.log(`Backup Dir  : ${backupDir}`);
  console.log('--------------------------------------------------------------------\n');

  try {
    const result = await executeCleanTourCatalog({
      targetEnvironment: targetEnv,
      dryRun: !isExecute,
      confirmationPhrase: isExecute ? confirmPhrase : undefined,
      backupDir,
    });

    console.log('1. Environment & Database :', `${result.environment} (${result.databaseName})`);
    console.log('2. Collections Diperiksa  :', result.collectionsInspected.join(', '));
    console.log('3. Jumlah Tour Sebelum    :', `tours=${result.before.tours}, share_tours=${result.before.share_tours}, batches=${result.before.batches} (total targeted=${result.before.totalTargetedDocuments})`);
    console.log('4. Jumlah Dihapus         :', `tours=${result.deleted.tours}, share_tours=${result.deleted.share_tours}, batches=${result.deleted.batches} (total deleted=${result.deleted.totalDeletedDocuments})`);
    console.log('5. Jumlah Tour Tersisa    :', `tours=${result.after.tours}, share_tours=${result.after.share_tours}, batches=${result.after.batches}`);
    console.log('6. Lokasi File Backup     :', result.backup.backupFilePath || result.backup.fileName);
    console.log('   Backup SHA-256         :', result.backup.sha256);
    console.log('   Read-Back Verified     :', result.backup.verifiedReadBack ? 'YES' : 'NO');
    console.log('7. Integritas Data Terlindungi:');
    for (const item of result.protectedIntegrity.collections) {
      const fpNote = item.sampleFingerprintBefore
        ? ` [checksum: ${item.sampleFingerprintBefore} -> ${item.sampleFingerprintAfter}]`
        : '';
      console.log(
        `   - ${item.collection}: before=${item.countBefore}, after=${item.countAfter}, unchanged=${item.unchanged}${fpNote}`
      );
    }
    console.log('8. Status Katalog Publik  :', result.publicCatalogStatus);
    console.log('\nRingkasan:', result.message, '\n');

    if (!result.ok) {
      process.exitCode = 1;
    }
  } catch (err: any) {
    console.error('\n[Clean Tour Catalog FAILED]', redactMongoSecrets(err?.message || String(err)));
    process.exitCode = 1;
  } finally {
    await closeMongoConnection();
  }
}

main();
