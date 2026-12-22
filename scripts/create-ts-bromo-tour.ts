#!/usr/bin/env tsx
// ==============================================================================
// CLI: Create canonical Draft product "TS – 1D Bromo Sunrise Amazing Tour"
// Usage:
//   npm run create:ts-bromo-tour -- --target=production
//   npm run create:ts-bromo-tour            (uses active environment DB)
//
// Safe & idempotent:
// - Checks for duplicates by ID and normalized name before inserting
// - Always creates with status = 'draft' (unpublished, sales inactive)
// - Never logs MongoDB URI or credentials
// ==============================================================================

import '../server/env';
import { closeMongoConnection } from '../server/db/mongodb';
import { executeProvisionTsBromoTour } from '../server/db/migrations/provisionTsBromoTour';

async function main() {
  const args = process.argv.slice(2);
  const requireProduction =
    args.includes('--target=production') ||
    args.includes('--production') ||
    process.env.VERCEL_ENV === 'production';

  const outcome = await executeProvisionTsBromoTour({
    requireProduction,
  });

  console.log(
    JSON.stringify(
      {
        httpStatus: outcome.httpStatus,
        result: outcome.body.result,
        environment: outcome.body.environment,
        databaseName: outcome.body.databaseName,
        collection: outcome.body.collection,
        tourId: outcome.body.tourId,
        tourName: outcome.body.tourName,
        status: outcome.body.status,
        verifiedPersisted: outcome.body.verifiedPersisted,
        message: outcome.body.message,
      },
      null,
      2
    )
  );

  await closeMongoConnection().catch(() => undefined);

  if (outcome.body.result === 'FAILED') {
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error('Fatal error provisioning TS Bromo Sunrise tour:', err instanceof Error ? err.message : String(err));
  await closeMongoConnection().catch(() => undefined);
  process.exit(1);
});
