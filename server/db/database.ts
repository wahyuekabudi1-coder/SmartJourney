// ==============================================================================
// SMART JOURNEY — CENTRALIZED MONGODB DATABASE ACCESS & SECURITY HELPERS
// Single access point for typed collections, health checks, and NoSQL injection
// guards across all repositories and API routes.
// ==============================================================================

import type { Collection, Db, Document } from 'mongodb';
import {
  connectMongo,
  closeMongoConnection,
  runWithMongoTransaction,
  sanitizeMongoError,
  type MongoConnectionContext,
} from './mongodb';
import type { CollectionName } from './collections';
import { getAppEnvironment, getExpectedMongoDbName } from '../env';

export { connectMongo, closeMongoConnection, runWithMongoTransaction, sanitizeMongoError };
export type { MongoConnectionContext };

/**
 * Returns the active MongoDB Db instance for the validated environment.
 */
export async function getDatabase(): Promise<Db> {
  const { db } = await connectMongo();
  return db;
}

/**
 * Returns a strongly-typed native MongoDB collection.
 */
export async function getCollection<TSchema extends Document = Document>(
  name: CollectionName
): Promise<Collection<TSchema>> {
  const db = await getDatabase();
  return db.collection<TSchema>(name);
}

/**
 * Escapes user input before constructing RegExp filters to prevent ReDoS and
 * regex/NoSQL operator injection.
 */
export function safeEscapeRegex(input: string): string {
  return String(input || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Validates that an untrusted identifier/filter value is a plain string
 * (blocking MongoDB query operator objects such as { $gt: "" } or { $ne: null }).
 */
export function assertSafeString(value: unknown, fieldName = 'value'): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    throw new TypeError(`Invalid ${fieldName}: expected a string.`);
  }
  return value.trim();
}

/**
 * Strips MongoDB internal `_id` field from returned API domain objects.
 */
export function stripMongoId<T extends Record<string, any>>(doc: T | null): Omit<T, '_id'> | null {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return rest;
}

/**
 * Verifies live MongoDB Atlas connectivity and strict environment database binding.
 * Never exposes URI, username, password, or cluster secrets.
 */
export async function checkMongoHealth(): Promise<{
  connected: boolean;
  engine: 'mongodb';
  engineDetails: string;
  databaseName: string;
  environment: string;
}> {
  const ctx = await connectMongo();
  await ctx.db.command({ ping: 1 });
  const expected = getExpectedMongoDbName(getAppEnvironment());
  if (ctx.dbName !== expected) {
    throw new Error(
      `[MongoDB Isolation Fatal] Active database "${ctx.dbName}" does not match expected "${expected}".`
    );
  }
  return {
    connected: true,
    engine: 'mongodb',
    engineDetails: ctx.isInMemory ? `In-Memory Preview (${ctx.dbName})` : `MongoDB Atlas (${ctx.dbName})`,
    databaseName: ctx.dbName,
    environment: ctx.environment,
  };
}
