// ==============================================================================
// SMART JOURNEY UNIFIED DATABASE CONNECTION POOL & ACCESS LAYER
// Single Source of Truth for Production (Niagahoster MySQL 8.0) & Dev (sql.js)
// ==============================================================================

import '../env';
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import type { Database as SqlJsDatabase } from 'sql.js';
import { DatabaseClient } from './types';
import { getDatabaseEnv } from '../env';

// Path for SQLite file fallback when running in dev/sandbox
const DATA_DIR = path.resolve(process.cwd(), 'data');
const SQLITE_FILE = path.join(DATA_DIR, 'smartjourney.sqlite');

function getDbConfig() {
  return getDatabaseEnv();
}

class MySqlDatabaseClient implements DatabaseClient {
  private pool: mysql.Pool;

  constructor(pool: mysql.Pool) {
    this.pool = pool;
  }

  isMySQL(): boolean {
    return true;
  }

  engineName(): string {
    return 'MySQL 8.0 (Niagahoster Production)';
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    const [rows] = await this.pool.execute(sql, params);
    return rows as T[];
  }

  async execute(sql: string, params: any[] = []): Promise<{ affectedRows: number; insertId?: number | string }> {
    const [result] = await this.pool.execute(sql, params);
    const header = result as mysql.ResultSetHeader;
    return {
      affectedRows: header.affectedRows,
      insertId: header.insertId
    };
  }

  async transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T> {
    const connection = await this.pool.getConnection();
    await connection.beginTransaction();
    try {
      const clientWrapper: DatabaseClient = {
        isMySQL: () => true,
        engineName: () => 'MySQL Transaction Connection',
        query: async <R = any>(sql: string, params: any[] = []): Promise<R[]> => {
          const [rows] = await connection.execute(sql, params);
          return rows as R[];
        },
        execute: async (sql: string, params: any[] = []): Promise<{ affectedRows: number; insertId?: number | string }> => {
          const [result] = await connection.execute(sql, params);
          const header = result as mysql.ResultSetHeader;
          return { affectedRows: header.affectedRows, insertId: header.insertId };
        },
        transaction: async <SubT>(subFn: (c: DatabaseClient) => Promise<SubT>): Promise<SubT> => {
          return await subFn(clientWrapper);
        },
        close: async () => {},
      };
      const result = await fn(clientWrapper);
      await connection.commit();
      return result;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class SqlJsDatabaseClient implements DatabaseClient {
  private db: SqlJsDatabase;
  private filePath: string;
  private inTransaction = false;

  constructor(db: SqlJsDatabase, filePath: string) {
    this.db = db;
    this.filePath = filePath;
  }

  isMySQL(): boolean {
    return false;
  }

  engineName(): string {
    return 'SQLite 3 (Development Sandbox Engine)';
  }

  private persist() {
    if (this.inTransaction) return;
    try {
      if (!fs.existsSync(path.dirname(this.filePath))) {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      }
      const data = this.db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(this.filePath, buffer);
    } catch (err) {
      console.error('[DB Error] Failed to persist SQLite data to disk:', err);
    }
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    try {
      const stmt = this.db.prepare(sql);
      if (params && params.length > 0) {
        stmt.bind(params);
      }
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      stmt.free();
      return rows;
    } catch (err: any) {
      console.error(`[DB Query Error] SQL: ${sql} | Params: ${JSON.stringify(params)} | Error:`, err);
      throw err;
    }
  }

  async execute(sql: string, params: any[] = []): Promise<{ affectedRows: number; insertId?: number | string }> {
    try {
      if (!params || params.length === 0) {
        this.db.run(sql);
      } else {
        const stmt = this.db.prepare(sql);
        stmt.run(params);
        stmt.free();
      }
      const affectedRows = this.db.getRowsModified();
      this.persist();
      return { affectedRows };
    } catch (err: any) {
      console.error(`[DB Execute Error] SQL: ${sql} | Params: ${JSON.stringify(params)} | Error:`, err);
      throw err;
    }
  }

  async transaction<T>(fn: (client: DatabaseClient) => Promise<T>): Promise<T> {
    this.inTransaction = true;
    this.db.run('BEGIN TRANSACTION;');
    try {
      const res = await fn(this);
      this.db.run('COMMIT;');
      this.inTransaction = false;
      this.persist();
      return res;
    } catch (err) {
      this.db.run('ROLLBACK;');
      this.inTransaction = false;
      throw err;
    }
  }

  async close(): Promise<void> {
    this.persist();
    this.db.close();
  }
}

const globalDbCache = globalThis as unknown as {
  __smartJourneyDbInstance?: DatabaseClient | null;
  __smartJourneyDbInitPromise?: Promise<DatabaseClient> | null;
};

function createMySqlPool(config: ReturnType<typeof getDbConfig>): mysql.Pool {
  const poolOptions: mysql.PoolOptions = {
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    waitForConnections: true,
    connectionLimit: config.poolLimit,
    maxIdle: Math.min(config.poolLimit, config.isVercel ? 2 : 5),
    idleTimeout: 30000,
    queueLimit: 0,
    connectTimeout: config.connectTimeoutMs,
    enableKeepAlive: !config.isVercel,
    keepAliveInitialDelay: 10000,
    multipleStatements: false,
    dateStrings: true,
    charset: 'utf8mb4',
  };

  if (config.ssl) {
    poolOptions.ssl = {
      rejectUnauthorized: config.sslRejectUnauthorized,
    };
  }

  return mysql.createPool(poolOptions);
}

export async function getDB(): Promise<DatabaseClient> {
  if (globalDbCache.__smartJourneyDbInstance) {
    return globalDbCache.__smartJourneyDbInstance;
  }
  if (globalDbCache.__smartJourneyDbInitPromise) {
    return globalDbCache.__smartJourneyDbInitPromise;
  }

  const initPromise = (async () => {
    const config = getDbConfig();

    // 1. Production Mode: MySQL 8 is strictly mandatory (never silently fall back to SQLite)
    if (config.isProduction) {
      if (!config.host || !config.database || !config.user) {
        throw new Error(
          '[DB Production Fatal] Missing required MySQL environment variables (DB_HOST, DB_NAME, DB_USER, DB_PASSWORD). SQLite fallback is prohibited in production.'
        );
      }

      console.log(
        `[DB Production] Connecting to MySQL at ${config.host}:${config.port} (DB: ${config.database}, poolLimit=${config.poolLimit}, ssl=${config.ssl})...`
      );
      const pool = createMySqlPool(config);
      try {
        const conn = await pool.getConnection();
        await conn.ping();
        conn.release();
      } catch (err: any) {
        await pool.end().catch(() => {});
        throw new Error(`[DB Production Fatal] Failed to connect to MySQL: ${err?.message || err}`);
      }

      console.log('[DB Production] ✅ Successfully connected to MySQL Pool.');
      const client = new MySqlDatabaseClient(pool);
      globalDbCache.__smartJourneyDbInstance = client;

      if (config.autoMigrate) {
        await initSchema(client);
      } else {
        console.log('[DB Production] Skipping automatic schema DDL on serverless cold start (DB_AUTO_MIGRATE is disabled).');
      }
      return client;
    }

    // 2. Preview / Development Mode: Connect to MySQL if credentials provided, else use SQLite sandbox
    if (config.host && config.user && config.database) {
      try {
        console.log(
          `[DB Development] Connecting to MySQL at ${config.host}:${config.port} (DB: ${config.database}, poolLimit=${config.poolLimit})...`
        );
        const pool = createMySqlPool(config);
        const conn = await pool.getConnection();
        await conn.ping();
        conn.release();

        console.log('[DB Development] ✅ Successfully connected to MySQL Pool.');
        const client = new MySqlDatabaseClient(pool);
        globalDbCache.__smartJourneyDbInstance = client;
        if (config.autoMigrate) {
          await initSchema(client);
        }
        return client;
      } catch (err: any) {
        console.error('[DB Development] ⚠️ Could not connect to configured MySQL host:', err.message);
        console.log('[DB Development] Switching to SQLite development engine...');
      }
    } else {
      console.log('[DB Development] Notice: DB_HOST not specified in environment. Using SQLite Development Engine.');
    }

    // 3. Initialize SQL.js Engine for local development / Vercel Preview without MySQL
    try {
      const sqlJsMod = await import('sql.js');
      const initSqlJs = (sqlJsMod as any).default || sqlJsMod;
      const SQL = await initSqlJs();
      let db: SqlJsDatabase;

      // On Vercel Preview (read-only /var/task), store mutable SQLite file in /tmp
      const targetSqliteFile = config.isVercel
        ? path.join('/tmp', 'smartjourney.sqlite')
        : SQLITE_FILE;
      const targetDataDir = path.dirname(targetSqliteFile);

      if (!fs.existsSync(targetDataDir)) {
        fs.mkdirSync(targetDataDir, { recursive: true });
      }

      if (fs.existsSync(targetSqliteFile)) {
        const filebuffer = fs.readFileSync(targetSqliteFile);
        db = new SQL.Database(filebuffer);
        console.log(`[DB] ✅ Loaded existing database from ${targetSqliteFile}`);
      } else if (config.isVercel && fs.existsSync(SQLITE_FILE)) {
        const filebuffer = fs.readFileSync(SQLITE_FILE);
        db = new SQL.Database(filebuffer);
        console.log(`[DB] ✅ Bootstrapped Preview SQLite from bundled seed into ${targetSqliteFile}`);
      } else {
        db = new SQL.Database();
        console.log(`[DB] ✅ Initialized new SQLite database in memory, will persist to ${targetSqliteFile}`);
      }

      const client = new SqlJsDatabaseClient(db, targetSqliteFile);
      globalDbCache.__smartJourneyDbInstance = client;
      await initSchema(client);
      return client;
    } catch (err: any) {
      console.error('[DB Fatal] Failed to initialize Database Access Layer:', err);
      throw err;
    }
  })();

  globalDbCache.__smartJourneyDbInitPromise = initPromise;

  try {
    return await initPromise;
  } catch (err) {
    // Never poison a warm serverless container with a permanently rejected initPromise
    globalDbCache.__smartJourneyDbInitPromise = null;
    globalDbCache.__smartJourneyDbInstance = null;
    throw err;
  }
}

export interface IndexDefinition {
  name: string;
  table: string;
  columns: string[];
}

export const REQUIRED_INDEXES: IndexDefinition[] = [
  { name: 'idx_tours_status', table: 'tours', columns: ['status'] },
  { name: 'idx_tours_deleted', table: 'tours', columns: ['is_deleted'] },
  { name: 'idx_share_tours_slug', table: 'share_tours', columns: ['slug'] },
  { name: 'idx_share_tours_status', table: 'share_tours', columns: ['status'] },
  { name: 'idx_batches_trip', table: 'batches', columns: ['trip_id'] },
  { name: 'idx_batches_date', table: 'batches', columns: ['departure_date'] },
  { name: 'idx_bookings_code', table: 'bookings', columns: ['booking_code'] },
  { name: 'idx_bookings_intent', table: 'bookings', columns: ['payment_intent_id'] },
  { name: 'idx_bookings_status', table: 'bookings', columns: ['status'] },
  { name: 'idx_bookings_payment_status', table: 'bookings', columns: ['payment_status'] },
  { name: 'idx_bookings_email', table: 'bookings', columns: ['email'] },
  { name: 'idx_payments_order', table: 'payments', columns: ['order_id'] },
  { name: 'idx_payments_booking', table: 'payments', columns: ['booking_id'] },
  { name: 'idx_invoices_number', table: 'invoices', columns: ['invoice_number'] },
  { name: 'idx_reviews_status', table: 'reviews', columns: ['status'] },
  { name: 'idx_assignments_code', table: 'operational_assignments', columns: ['booking_code'] },
  { name: 'idx_assignments_booking', table: 'operational_assignments', columns: ['booking_id'] },
  { name: 'idx_articles_slug', table: 'articles', columns: ['slug'] },
  { name: 'idx_articles_status', table: 'articles', columns: ['status'] },
  { name: 'idx_promos_code', table: 'promo_codes', columns: ['code'] },
  { name: 'idx_eg_packages_slug', table: 'event_gathering_packages', columns: ['slug'] },
  { name: 'idx_eg_requests_token', table: 'event_gathering_requests', columns: ['secure_token'] },
  { name: 'idx_eg_quotations_req', table: 'event_gathering_quotations', columns: ['request_id'] },
  { name: 'idx_bookings_gath_quo', table: 'bookings', columns: ['gathering_quotation_id'] },
  { name: 'idx_service_pricing_lookup', table: 'service_pricing_configs', columns: ['service_type', 'service_id'] }
];

export const REQUIRED_TABLES = [
  'tours',
  'share_tours',
  'batches',
  'bookings',
  'payments',
  'invoices',
  'admin_sessions',
  'admin_drafts',
  'schedules',
  'reviews',
  'service_limits',
  'transport_data',
  'system_meta',
  'operational_assignments',
  'articles',
  'promo_codes',
  'event_gathering_packages',
  'event_gathering_requests',
  'event_gathering_quotations',
  'event_gathering_quotation_versions',
  'gathering_packages',
  'gathering_requests',
  'gathering_quotations',
  'gathering_quotation_versions',
  'service_pricing_configs'
];

export async function initSchema(client: DatabaseClient): Promise<void> {
  const schemaPath = path.resolve(process.cwd(), 'server', 'db', 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`[DB Schema Fatal] Schema file not found at ${schemaPath}`);
  }
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  // Clean comments and split by semicolon
  const cleanSql = schemaSql
    .split('\n')
    .filter(line => !line.trim().startsWith('--'))
    .join('\n');
  const statements = cleanSql
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0);

  const isMySQL = client.isMySQL();

  for (const rawStmt of statements) {
    // MySQL 8.0 does NOT support "CREATE VIEW IF NOT EXISTS"; translate safely to "CREATE OR REPLACE VIEW"
    const stmt = isMySQL
      ? rawStmt.replace(/^CREATE\s+VIEW\s+IF\s+NOT\s+EXISTS\s+/i, 'CREATE OR REPLACE VIEW ')
      : rawStmt;

    try {
      await client.execute(stmt);
    } catch (err: any) {
      if (!err.message?.includes('already exists') && !err.message?.includes('duplicate')) {
        console.error(`[DB Schema Error] DDL statement failed: ${stmt.slice(0, 80)}... Error: ${err.message}`);
        if (process.env.NODE_ENV === 'production') {
          throw new Error(`Database table creation failed in production: ${err.message}`);
        }
      }
    }
  }

  // Automatic column migration for existing tables that may lack recently added columns
  const columnMigrations = [
    { table: 'bookings', column: 'verification_hash', type: 'TEXT' },
    { table: 'bookings', column: 'confirmed_at', type: 'VARCHAR(64)' },
    { table: 'bookings', column: 'reject_reason', type: 'TEXT' },
    { table: 'bookings', column: 'paid_at', type: 'VARCHAR(64)' },
    { table: 'bookings', column: 'payment_id', type: 'VARCHAR(128)' },
    { table: 'bookings', column: 'payment_intent_id', type: 'VARCHAR(128)' },
    { table: 'bookings', column: 'checkout_url', type: 'TEXT' },
    { table: 'bookings', column: 'payment_status', type: "VARCHAR(64) DEFAULT 'Pending'" },
    { table: 'bookings', column: 'status', type: "VARCHAR(64) DEFAULT 'Pending Payment'" },
    { table: 'bookings', column: 'promo_code', type: 'VARCHAR(64)' },
    { table: 'payments', column: 'payment_status', type: "VARCHAR(32) DEFAULT 'Pending'" },
    { table: 'payments', column: 'order_id', type: 'VARCHAR(64)' },
    { table: 'tours', column: 'wna_price_idr', type: 'DECIMAL(14,2) DEFAULT 0' },
    { table: 'tours', column: 'gallery', type: 'TEXT' },
    { table: 'tours', column: 'subcategory', type: 'VARCHAR(128)' },
    { table: 'tours', column: 'pickup_location', type: 'TEXT' },
    { table: 'tours', column: 'departure_info', type: 'TEXT' },
    { table: 'tours', column: 'additional_info', type: 'TEXT' },
    { table: 'tours', column: 'booking_info', type: 'TEXT' },
    { table: 'tours', column: 'facilities', type: 'TEXT' },
    { table: 'tours', column: 'pricing_config', type: 'TEXT' },
    { table: 'share_tours', column: 'wna_price_idr', type: 'DECIMAL(14,2) DEFAULT 0' },
    { table: 'share_tours', column: 'subcategory', type: 'VARCHAR(128)' },
    { table: 'share_tours', column: 'facilities', type: 'TEXT' },
    { table: 'share_tours', column: 'pickup_location', type: 'TEXT' },
    { table: 'share_tours', column: 'departure_info', type: 'TEXT' },
    { table: 'share_tours', column: 'additional_info', type: 'TEXT' },
    { table: 'share_tours', column: 'booking_info', type: 'TEXT' },
    { table: 'share_tours', column: 'pricing_config', type: 'TEXT' },
    { table: 'batches', column: 'wna_price_idr', type: 'DECIMAL(14,2) DEFAULT 0' },
    { table: 'bookings', column: 'quotation_id', type: 'VARCHAR(64)' },
    { table: 'bookings', column: 'request_id', type: 'VARCHAR(64)' },
    { table: 'bookings', column: 'package_id', type: 'VARCHAR(64)' },
    { table: 'bookings', column: 'gathering_quotation_id', type: 'VARCHAR(64)' },
    { table: 'bookings', column: 'gathering_request_id', type: 'VARCHAR(64)' },
    { table: 'bookings', column: 'gathering_quotation_version', type: 'INT' },
    { table: 'event_gathering_quotation_versions', column: 'package_snapshot', type: 'TEXT' },
    { table: 'event_gathering_quotations', column: 'package_snapshot', type: 'TEXT' },
    { table: 'event_gathering_quotations', column: 'secure_token', type: 'VARCHAR(128)' },
    { table: 'tours', column: 'faq', type: 'TEXT' },
    { table: 'event_gathering_packages', column: 'faq', type: 'TEXT' },
    { table: 'reviews', column: 'service_id', type: 'VARCHAR(128)' },
    { table: 'reviews', column: 'service_name', type: 'VARCHAR(255)' },
    { table: 'reviews', column: 'booking_code', type: 'VARCHAR(64)' },
    { table: 'reviews', column: 'country', type: 'VARCHAR(64)' }
  ];

  for (const col of columnMigrations) {
    try {
      let colExists = false;
      if (isMySQL) {
        const rows = await client.query(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
          [col.table, col.column]
        );
        colExists = rows.length > 0;
      } else {
        const rows = await client.query(`PRAGMA table_info(\`${col.table}\`)`);
        colExists = rows.some((r: any) => r.name === col.column);
      }

      if (!colExists) {
        await client.execute(`ALTER TABLE \`${col.table}\` ADD COLUMN \`${col.column}\` ${col.type}`);
        console.log(`[DB Migration] Added missing column ${col.table}.${col.column}`);
      }
    } catch (migErr: any) {
      console.warn(`[DB Migration Warning] Column migration notice for ${col.table}.${col.column}:`, migErr.message);
    }
  }

  // Ensure and verify all required indexes
  for (const idx of REQUIRED_INDEXES) {
    try {
      if (isMySQL) {
        // Query INFORMATION_SCHEMA.STATISTICS to prevent duplicate index error
        const existing = await client.query<{ INDEX_NAME: string }>(
          `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS 
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
          [idx.table, idx.name]
        );
        if (!existing || existing.length === 0) {
          const cols = idx.columns.map(c => `\`${c}\``).join(', ');
          await client.execute(`CREATE INDEX \`${idx.name}\` ON \`${idx.table}\` (${cols})`);
          console.log(`[DB Schema MySQL] Created index ${idx.name} on ${idx.table}(${idx.columns.join(', ')})`);
        }
      } else {
        // SQLite supports CREATE INDEX IF NOT EXISTS
        const cols = idx.columns.join(', ');
        await client.execute(`CREATE INDEX IF NOT EXISTS \`${idx.name}\` ON \`${idx.table}\` (${cols})`);
      }
    } catch (err: any) {
      console.error(`[DB Index Error] Failed to create index ${idx.name} on ${idx.table}:`, err.message);
      throw new Error(`Critical index creation failed on ${idx.table} (${idx.name}): ${err.message}`);
    }
  }

  console.log(`[DB Schema] ✅ Database schema and indexes verified on ${client.engineName()}`);
}

export async function validateSchema(client: DatabaseClient): Promise<void> {
  const isMySQL = client.isMySQL();

  // 1. Verify all 13 required tables
  let existingTables: string[] = [];
  if (isMySQL) {
    const rows = await client.query<{ TABLE_NAME: string }>(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()`
    );
    existingTables = rows.map(r => r.TABLE_NAME.toLowerCase());
  } else {
    const rows = await client.query<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type IN ('table', 'view')`
    );
    existingTables = rows.map(r => r.name.toLowerCase());
  }

  const missingTables = REQUIRED_TABLES.filter(t => !existingTables.includes(t.toLowerCase()));
  if (missingTables.length > 0) {
    const err = `[DB Validation Fatal] Missing required database tables: ${missingTables.join(', ')}`;
    console.error(err);
    throw new Error(err);
  }

  // 2. Verify key columns
  const checkColumn = async (table: string, column: string): Promise<boolean> => {
    if (isMySQL) {
      const rows = await client.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
        [table, column]
      );
      return rows.length > 0;
    } else {
      const rows = await client.query(`PRAGMA table_info(\`${table}\`)`);
      return rows.some((r: any) => r.name === column);
    }
  };

  const requiredColumns = [
    { table: 'bookings', column: 'verification_hash' },
    { table: 'bookings', column: 'confirmed_at' },
    { table: 'bookings', column: 'payment_status' },
    { table: 'bookings', column: 'status' },
    { table: 'payments', column: 'payment_status' },
    { table: 'payments', column: 'order_id' }
  ];

  for (const rc of requiredColumns) {
    const exists = await checkColumn(rc.table, rc.column);
    if (!exists) {
      const err = `[DB Validation Fatal] Missing required column: ${rc.table}.${rc.column}`;
      console.error(err);
      throw new Error(err);
    }
  }

  // 3. Verify indexes on key tables
  for (const idx of REQUIRED_INDEXES) {
    let indexExists = false;
    if (isMySQL) {
      const rows = await client.query(
        `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
        [idx.table, idx.name]
      );
      indexExists = rows.length > 0;
    } else {
      const rows = await client.query(
        `SELECT 1 FROM sqlite_master WHERE type='index' AND name = ? LIMIT 1`,
        [idx.name]
      );
      indexExists = rows.length > 0;
    }

    if (!indexExists) {
      const msg = `[DB Validation Fatal] Required index missing: ${idx.name} on ${idx.table}`;
      console.error(msg);
      throw new Error(msg);
    }
  }

  console.log(`[DB Validation] ✅ All ${REQUIRED_TABLES.length} tables, required columns, and indexes verified successfully.`);
}
