// ==============================================================================
// SMART JOURNEY — MONGODB ATLAS CONNECTION MANAGER
// Serverless-safe singleton connection pool using the official MongoDB Node.js
// driver with strict environment isolation (smartjourney_production vs
// smartjourney_preview) and zero silent fallback to local/SQL storage.
// ==============================================================================

import { MongoClient, type Db, type ClientSession, type TransactionOptions } from 'mongodb';
import { getMongoEnv, redactMongoSecrets, type AppEnvironment } from '../env';

interface MongoGlobalCache {
  __smartJourneyMongoClient?: MongoClient | null;
  __smartJourneyMongoDb?: Db | null;
  __smartJourneyMongoDbName?: string | null;
  __smartJourneyMongoEnv?: AppEnvironment | null;
  __smartJourneyMongoInitPromise?: Promise<{ client: MongoClient; db: Db; dbName: string; environment: AppEnvironment }> | null;
  __smartJourneyMongoIndexesReadyFor?: string | null;
}

const mongoCache = globalThis as unknown as MongoGlobalCache;

export interface MongoConnectionContext {
  client: MongoClient;
  db: Db;
  dbName: string;
  environment: AppEnvironment;
}

export function sanitizeMongoError(err: unknown): Error {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const safeMessage = redactMongoSecrets(rawMessage);
  const sanitized = new Error(safeMessage);
  if (err && typeof err === 'object' && 'code' in err) {
    (sanitized as any).code = (err as any).code;
  }
  return sanitized;
}

/**
 * Returns the cached pooled MongoDB Atlas connection for the active environment.
 * Strictly validates STORAGE_MONGODB_URI / MONGODB_URI and MONGODB_DB_NAME isolation rules.
 * Never logs or exposes credentials or connection strings.
 */
export async function connectMongo(): Promise<MongoConnectionContext> {
  const config = getMongoEnv();

  // Reuse warm connection if it strictly matches the active environment & database
  if (
    mongoCache.__smartJourneyMongoClient &&
    mongoCache.__smartJourneyMongoDb &&
    mongoCache.__smartJourneyMongoDbName === config.dbName &&
    mongoCache.__smartJourneyMongoEnv === config.environment
  ) {
    return {
      client: mongoCache.__smartJourneyMongoClient,
      db: mongoCache.__smartJourneyMongoDb,
      dbName: config.dbName,
      environment: config.environment,
    };
  }

  // If environment or target DB changed mid-process, close old client cleanly
  if (
    mongoCache.__smartJourneyMongoClient &&
    (mongoCache.__smartJourneyMongoDbName !== config.dbName ||
      mongoCache.__smartJourneyMongoEnv !== config.environment)
  ) {
    try {
      await mongoCache.__smartJourneyMongoClient.close();
    } catch {
      // Ignore close error during environment transition
    }
    mongoCache.__smartJourneyMongoClient = null;
    mongoCache.__smartJourneyMongoDb = null;
    mongoCache.__smartJourneyMongoDbName = null;
    mongoCache.__smartJourneyMongoEnv = null;
    mongoCache.__smartJourneyMongoInitPromise = null;
    mongoCache.__smartJourneyMongoIndexesReadyFor = null;
  }

  if (mongoCache.__smartJourneyMongoInitPromise) {
    return mongoCache.__smartJourneyMongoInitPromise;
  }

  const initPromise = (async (): Promise<MongoConnectionContext> => {
    const client = new MongoClient(config.uri, {
      maxPoolSize: config.maxPoolSize,
      minPoolSize: 0,
      connectTimeoutMS: config.connectTimeoutMs,
      serverSelectionTimeoutMS: config.serverSelectionTimeoutMs,
      socketTimeoutMS: 30000,
      retryWrites: true,
      w: 'majority',
      appName: `smart-journey-${config.environment}`,
    });

    try {
      await client.connect();
      const db = client.db(config.dbName);
      // Verify connectivity and database access with a lightweight ping
      await db.command({ ping: 1 });

      mongoCache.__smartJourneyMongoClient = client;
      mongoCache.__smartJourneyMongoDb = db;
      mongoCache.__smartJourneyMongoDbName = config.dbName;
      mongoCache.__smartJourneyMongoEnv = config.environment;

      console.log(
        `[MongoDB] ✅ Connected to Atlas database "${config.dbName}" (env=${config.environment}, source=${config.uriSource}, runtime=${config.isVercel ? 'vercel-serverless' : 'node-server'}, maxPoolSize=${config.maxPoolSize})`
      );

      return {
        client,
        db,
        dbName: config.dbName,
        environment: config.environment,
      };
    } catch (err) {
      await client.close().catch(() => {});
      const safeErr = sanitizeMongoError(err);
      console.error(
        `[MongoDB Fatal] Failed to connect to database "${config.dbName}" (env=${config.environment}): ${safeErr.message}`
      );
      throw new Error(
        `[MongoDB Connection Fatal] Unable to connect to "${config.dbName}" (${config.environment}): ${safeErr.message}`
      );
    }
  })();

  mongoCache.__smartJourneyMongoInitPromise = initPromise;

  try {
    return await initPromise;
  } catch (err) {
    // Never poison a warm serverless container with a permanently rejected initPromise
    mongoCache.__smartJourneyMongoInitPromise = null;
    mongoCache.__smartJourneyMongoClient = null;
    mongoCache.__smartJourneyMongoDb = null;
    mongoCache.__smartJourneyMongoDbName = null;
    mongoCache.__smartJourneyMongoEnv = null;
    mongoCache.__smartJourneyMongoIndexesReadyFor = null;
    throw err;
  }
}

/**
 * Executes a callback inside a MongoDB multi-document transaction when supported
 * by the connected Atlas replica set.
 */
export async function runWithMongoTransaction<T>(
  fn: (session: ClientSession, ctx: MongoConnectionContext) => Promise<T>,
  options?: TransactionOptions
): Promise<T> {
  const ctx = await connectMongo();
  const session = ctx.client.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session, ctx);
    }, options);
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Closes the shared MongoDB client cleanly (for CLI scripts and graceful shutdown).
 */
export async function closeMongoConnection(): Promise<void> {
  const client = mongoCache.__smartJourneyMongoClient;
  mongoCache.__smartJourneyMongoClient = null;
  mongoCache.__smartJourneyMongoDb = null;
  mongoCache.__smartJourneyMongoDbName = null;
  mongoCache.__smartJourneyMongoEnv = null;
  mongoCache.__smartJourneyMongoInitPromise = null;
  mongoCache.__smartJourneyMongoIndexesReadyFor = null;
  if (client) {
    await client.close();
  }
}

export function getIndexesCacheState(): string | null {
  return mongoCache.__smartJourneyMongoIndexesReadyFor || null;
}

export function markIndexesReady(dbName: string): void {
  mongoCache.__smartJourneyMongoIndexesReadyFor = dbName;
}
