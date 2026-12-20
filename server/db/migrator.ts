// ==============================================================================
// SMART JOURNEY — MONGODB MIGRATION NOTICE & STARTUP HOOK
// Replaces legacy SQLite / db.json automatic startup migration.
// Legacy data migration is executed explicitly and idempotently via:
//   npm run migrate:mongo -- --source=sqlite-export --target=preview
//   npm run migrate:mongo -- --source=db-json --target=production --confirm-production
// ==============================================================================

export async function runDbJsonMigration(): Promise<void> {
  // Intentionally disabled in runtime startup to guarantee strict database
  // isolation between smartjourney_preview and smartjourney_production and
  // eliminate any filesystem SQL/JSON fallback dependency in serverless runtime.
}
