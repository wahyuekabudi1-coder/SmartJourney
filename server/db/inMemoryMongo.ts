// ==============================================================================
// IN-MEMORY MONGODB FALLBACK ADAPTER (FOR AI STUDIO / OFFLINE PREVIEW)
// Activated ONLY when neither STORAGE_MONGODB_URI nor MONGODB_URI is configured.
// Data is ephemeral (resets when container sleeps/restarts).
// ==============================================================================

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ClientSession, Db, MongoClient } from 'mongodb';
import { COLLECTIONS } from './collections';

type Doc = Record<string, any>;

function cloneValue<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof Date) return new Date(val.getTime()) as unknown as T;
  if (val instanceof RegExp) return new RegExp(val.source, val.flags) as unknown as T;
  if (Array.isArray(val)) return val.map(cloneValue) as unknown as T;
  const out: Doc = {};
  for (const [k, v] of Object.entries(val as Doc)) {
    out[k] = cloneValue(v);
  }
  return out as T;
}

function getByPath(obj: Doc, pathStr: string): any {
  const parts = pathStr.split('.');
  let cur: any = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function setByPath(obj: Doc, pathStr: string, value: any): void {
  const parts = pathStr.split('.');
  let cur: Doc = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (cur[p] === undefined || cur[p] === null || typeof cur[p] !== 'object' || Array.isArray(cur[p])) {
      cur[p] = {};
    }
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = cloneValue(value);
}

function evalExpr(expr: any, doc: Doc): any {
  if (typeof expr === 'string') {
    return expr.startsWith('$') ? getByPath(doc, expr.slice(1)) : expr;
  }
  if (expr === null || typeof expr !== 'object' || Array.isArray(expr)) {
    return expr;
  }
  if ('$add' in expr && Array.isArray(expr.$add)) {
    return expr.$add.reduce((sum: number, item: any) => sum + (Number(evalExpr(item, doc)) || 0), 0);
  }
  if ('$subtract' in expr && Array.isArray(expr.$subtract)) {
    const a = Number(evalExpr(expr.$subtract[0], doc)) || 0;
    const b = Number(evalExpr(expr.$subtract[1], doc)) || 0;
    return a - b;
  }
  if ('$cond' in expr && Array.isArray(expr.$cond)) {
    const [cond, thenVal, elseVal] = expr.$cond;
    return evalExpr(cond, doc) ? evalExpr(thenVal, doc) : evalExpr(elseVal, doc);
  }
  if ('$lt' in expr && Array.isArray(expr.$lt)) {
    return compareValues(evalExpr(expr.$lt[0], doc), evalExpr(expr.$lt[1], doc)) < 0;
  }
  if ('$lte' in expr && Array.isArray(expr.$lte)) {
    return compareValues(evalExpr(expr.$lte[0], doc), evalExpr(expr.$lte[1], doc)) <= 0;
  }
  if ('$gt' in expr && Array.isArray(expr.$gt)) {
    return compareValues(evalExpr(expr.$gt[0], doc), evalExpr(expr.$gt[1], doc)) > 0;
  }
  if ('$gte' in expr && Array.isArray(expr.$gte)) {
    return compareValues(evalExpr(expr.$gte[0], doc), evalExpr(expr.$gte[1], doc)) >= 0;
  }
  if ('$eq' in expr && Array.isArray(expr.$eq)) {
    return valuesEqual(evalExpr(expr.$eq[0], doc), evalExpr(expr.$eq[1], doc));
  }
  if ('$ne' in expr && Array.isArray(expr.$ne)) {
    return !valuesEqual(evalExpr(expr.$ne[0], doc), evalExpr(expr.$ne[1], doc));
  }
  return false;
}

function compareValues(a: any, b: any): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

function valuesEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return false;
}

function matchCondition(val: any, cond: any): boolean {
  if (cond instanceof RegExp) {
    return typeof val === 'string' && cond.test(val);
  }
  if (cond !== null && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
    const keys = Object.keys(cond);
    const hasOperator = keys.some((k) => k.startsWith('$'));
    if (hasOperator) {
      for (const op of keys) {
        const target = cond[op];
        if (op === '$eq') {
          if (!valuesEqual(val, target)) return false;
        } else if (op === '$ne') {
          if (Array.isArray(val)) {
            if (val.some((item) => valuesEqual(item, target))) return false;
          } else if (valuesEqual(val, target)) {
            return false;
          }
        } else if (op === '$gt') {
          if (val === undefined || val === null || compareValues(val, target) <= 0) return false;
        } else if (op === '$gte') {
          if (val === undefined || val === null || compareValues(val, target) < 0) return false;
        } else if (op === '$lt') {
          if (val === undefined || val === null || compareValues(val, target) >= 0) return false;
        } else if (op === '$lte') {
          if (val === undefined || val === null || compareValues(val, target) > 0) return false;
        } else if (op === '$in') {
          const list = Array.isArray(target) ? target : [];
          if (Array.isArray(val)) {
            if (!val.some((item) => list.some((t) => (t instanceof RegExp ? t.test(String(item)) : valuesEqual(item, t))))) return false;
          } else if (!list.some((t) => (t instanceof RegExp ? t.test(String(val)) : valuesEqual(val, t)))) {
            return false;
          }
        } else if (op === '$nin') {
          const list = Array.isArray(target) ? target : [];
          if (Array.isArray(val)) {
            if (val.some((item) => list.some((t) => (t instanceof RegExp ? t.test(String(item)) : valuesEqual(item, t))))) return false;
          } else if (list.some((t) => (t instanceof RegExp ? t.test(String(val)) : valuesEqual(val, t)))) {
            return false;
          }
        } else if (op === '$exists') {
          const exists = val !== undefined;
          if (exists !== Boolean(target)) return false;
        } else if (op === '$regex') {
          const flags = typeof cond.$options === 'string' ? cond.$options : '';
          const re = target instanceof RegExp ? target : new RegExp(String(target), flags);
          if (typeof val !== 'string' || !re.test(val)) return false;
        } else if (op === '$options') {
          continue;
        } else if (op === '$not') {
          if (matchCondition(val, target)) return false;
        }
      }
      return true;
    }
  }
  if (Array.isArray(val) && !Array.isArray(cond)) {
    return val.some((item) => valuesEqual(item, cond));
  }
  return valuesEqual(val, cond);
}

function matchesFilter(doc: Doc, filter?: Doc): boolean {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$and') {
      if (!Array.isArray(cond) || !cond.every((sub) => matchesFilter(doc, sub))) return false;
    } else if (key === '$or') {
      if (!Array.isArray(cond) || !cond.some((sub) => matchesFilter(doc, sub))) return false;
    } else if (key === '$expr') {
      if (!evalExpr(cond, doc)) return false;
    } else {
      const val = getByPath(doc, key);
      if (!matchCondition(val, cond)) return false;
    }
  }
  return true;
}

function applyProjection(doc: Doc, projection?: Doc): Doc {
  const cloned = cloneValue(doc);
  if (!projection || Object.keys(projection).length === 0) return cloned;

  const entries = Object.entries(projection);
  const hasInclude = entries.some(([k, v]) => k !== '_id' && Boolean(v));
  const excludeId = projection._id === 0 || projection._id === false;

  if (hasInclude) {
    const out: Doc = {};
    if (!excludeId && '_id' in cloned) out._id = cloned._id;
    for (const [k, v] of entries) {
      if (k !== '_id' && v) {
        const val = getByPath(cloned, k);
        if (val !== undefined) setByPath(out, k, val);
      }
    }
    return out;
  }

  for (const [k, v] of entries) {
    if (!v) {
      delete cloned[k];
    }
  }
  return cloned;
}

function applyUpdate(doc: Doc, update: any, isInsert: boolean): void {
  if (Array.isArray(update)) {
    // Pipeline-style update (supports $set with $cond/$subtract expressions)
    for (const stage of update) {
      if (stage && stage.$set && typeof stage.$set === 'object') {
        for (const [k, v] of Object.entries(stage.$set)) {
          const evaluated = evalExpr(v, doc);
          setByPath(doc, k, evaluated);
        }
      }
    }
    return;
  }

  if (!update || typeof update !== 'object') return;
  if (update.$set && typeof update.$set === 'object') {
    for (const [k, v] of Object.entries(update.$set)) {
      setByPath(doc, k, v);
    }
  }
  if (isInsert && update.$setOnInsert && typeof update.$setOnInsert === 'object') {
    for (const [k, v] of Object.entries(update.$setOnInsert)) {
      setByPath(doc, k, v);
    }
  }
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, v] of Object.entries(update.$inc)) {
      const cur = Number(getByPath(doc, k)) || 0;
      setByPath(doc, k, cur + (Number(v) || 0));
    }
  }
  if (update.$addToSet && typeof update.$addToSet === 'object') {
    for (const [k, v] of Object.entries(update.$addToSet)) {
      const existing = getByPath(doc, k);
      const arr = Array.isArray(existing) ? [...existing] : [];
      if (!arr.some((item) => valuesEqual(item, v))) {
        arr.push(cloneValue(v));
      }
      setByPath(doc, k, arr);
    }
  }
}

class InMemoryCursor {
  private docs: Doc[];
  private projection?: Doc;
  private sortSpec?: Doc;
  private skipCount = 0;
  private limitCount = 0;

  constructor(docs: Doc[], projection?: Doc) {
    this.docs = docs;
    this.projection = projection;
  }

  sort(spec: Doc) {
    this.sortSpec = spec;
    return this;
  }

  skip(n: number) {
    this.skipCount = Math.max(0, Number(n) || 0);
    return this;
  }

  limit(n: number) {
    this.limitCount = Math.max(0, Number(n) || 0);
    return this;
  }

  project(spec: Doc) {
    this.projection = spec;
    return this;
  }

  async toArray(): Promise<Doc[]> {
    let result = [...this.docs];
    if (this.sortSpec) {
      const sortEntries = Object.entries(this.sortSpec);
      result.sort((a, b) => {
        for (const [k, dir] of sortEntries) {
          const cmp = compareValues(getByPath(a, k), getByPath(b, k));
          if (cmp !== 0) return dir === -1 ? -cmp : cmp;
        }
        return 0;
      });
    }
    if (this.skipCount > 0) {
      result = result.slice(this.skipCount);
    }
    if (this.limitCount > 0) {
      result = result.slice(0, this.limitCount);
    }
    return result.map((d) => applyProjection(d, this.projection));
  }
}

class InMemoryCollection {
  private store: Doc[] = [];
  public readonly collectionName: string;

  constructor(name: string) {
    this.collectionName = name;
  }

  async createIndex() {
    return 'in_memory_idx';
  }

  find(filter: Doc = {}, options?: { projection?: Doc }) {
    const matched = this.store.filter((d) => matchesFilter(d, filter));
    return new InMemoryCursor(matched, options?.projection);
  }

  async findOne(filter: Doc = {}, options?: { projection?: Doc; sort?: Doc }) {
    let matched = this.store.filter((d) => matchesFilter(d, filter));
    if (matched.length === 0) return null;
    if (options?.sort) {
      const sortEntries = Object.entries(options.sort);
      matched = [...matched].sort((a, b) => {
        for (const [k, dir] of sortEntries) {
          const cmp = compareValues(getByPath(a, k), getByPath(b, k));
          if (cmp !== 0) return dir === -1 ? -cmp : cmp;
        }
        return 0;
      });
    }
    return applyProjection(matched[0], options?.projection);
  }

  async countDocuments(filter: Doc = {}) {
    return this.store.filter((d) => matchesFilter(d, filter)).length;
  }

  async insertOne(doc: Doc) {
    const copy = cloneValue(doc);
    if (!copy._id) copy._id = crypto.randomBytes(12).toString('hex');
    this.store.push(copy);
    return { acknowledged: true, insertedId: copy._id };
  }

  async updateOne(filter: Doc, update: any, options?: { upsert?: boolean }) {
    const idx = this.store.findIndex((d) => matchesFilter(d, filter));
    if (idx === -1) {
      if (options?.upsert) {
        const newDoc: Doc = { _id: crypto.randomBytes(12).toString('hex') };
        for (const [k, v] of Object.entries(filter || {})) {
          if (!k.startsWith('$') && (v === null || typeof v !== 'object' || v instanceof Date)) {
            setByPath(newDoc, k, v);
          }
        }
        applyUpdate(newDoc, update, true);
        this.store.push(newDoc);
        return {
          acknowledged: true,
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: newDoc._id,
        };
      }
      return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null };
    }
    applyUpdate(this.store[idx], update, false);
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null };
  }

  async updateMany(filter: Doc, update: any) {
    let matchedCount = 0;
    for (const doc of this.store) {
      if (matchesFilter(doc, filter)) {
        applyUpdate(doc, update, false);
        matchedCount++;
      }
    }
    return { acknowledged: true, matchedCount, modifiedCount: matchedCount };
  }

  async findOneAndUpdate(
    filter: Doc,
    update: any,
    options?: { upsert?: boolean; returnDocument?: 'before' | 'after'; projection?: Doc }
  ) {
    const idx = this.store.findIndex((d) => matchesFilter(d, filter));
    const wantAfter = options?.returnDocument === 'after';

    if (idx === -1) {
      if (!options?.upsert) return null;
      const newDoc: Doc = { _id: crypto.randomBytes(12).toString('hex') };
      for (const [k, v] of Object.entries(filter || {})) {
        if (!k.startsWith('$') && (v === null || typeof v !== 'object' || v instanceof Date)) {
          setByPath(newDoc, k, v);
        }
      }
      applyUpdate(newDoc, update, true);
      this.store.push(newDoc);
      return wantAfter ? applyProjection(newDoc, options?.projection) : null;
    }

    const before = applyProjection(this.store[idx], options?.projection);
    applyUpdate(this.store[idx], update, false);
    return wantAfter ? applyProjection(this.store[idx], options?.projection) : before;
  }

  async deleteOne(filter: Doc) {
    const idx = this.store.findIndex((d) => matchesFilter(d, filter));
    if (idx === -1) return { acknowledged: true, deletedCount: 0 };
    this.store.splice(idx, 1);
    return { acknowledged: true, deletedCount: 1 };
  }

  async deleteMany(filter: Doc = {}) {
    const before = this.store.length;
    this.store = this.store.filter((d) => !matchesFilter(d, filter));
    return { acknowledged: true, deletedCount: before - this.store.length };
  }
}

export function createInMemoryMongoContext(dbName: string): { client: MongoClient; db: Db; isInMemory: true } {
  const collections = new Map<string, InMemoryCollection>();

  const getCol = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new InMemoryCollection(name);
      collections.set(name, col);
    }
    return col;
  };

  const db = {
    databaseName: dbName,
    collection: (name: string) => getCol(name),
    command: async () => ({ ok: 1 }),
  } as unknown as Db;

  const client = {
    db: () => db,
    close: async () => {},
    startSession: () =>
      ({
        withTransaction: async (fn: () => Promise<any>) => fn(),
        endSession: async () => {},
      }) as unknown as ClientSession,
  } as unknown as MongoClient;

  return { client, db, isInMemory: true };
}

/**
 * Seeds the in-memory database from data/db.json (if present) so the preview
 * starts with realistic tours, open trips, batches, transport data, and limits.
 */
export async function seedInMemoryFromDbJson(db: Db): Promise<void> {
  const candidates = [
    path.resolve(process.cwd(), 'data', 'db.json'),
    path.resolve(process.cwd(), '..', 'data', 'db.json'),
  ];
  const dbJsonPath = candidates.find((p) => fs.existsSync(p));
  if (!dbJsonPath) return;

  try {
    const raw = JSON.parse(fs.readFileSync(dbJsonPath, 'utf8')) as Doc;
    const now = new Date().toISOString();

    const toursCol = db.collection(COLLECTIONS.TOURS);
    if ((await toursCol.countDocuments({})) === 0 && Array.isArray(raw.mainTours)) {
      for (const t of raw.mainTours) {
        if (t && t.id) {
          await toursCol.insertOne({ ...t, isDeleted: false, createdAt: t.createdAt || now, updatedAt: t.updatedAt || now });
        }
      }
    }

    const shareToursCol = db.collection(COLLECTIONS.SHARE_TOURS);
    if ((await shareToursCol.countDocuments({})) === 0 && Array.isArray(raw.trips)) {
      for (const t of raw.trips) {
        if (t && t.id) {
          await shareToursCol.insertOne({ ...t, createdAt: t.createdAt || now, updatedAt: t.updatedAt || now });
        }
      }
    }

    const batchesCol = db.collection(COLLECTIONS.BATCHES);
    if ((await batchesCol.countDocuments({})) === 0 && Array.isArray(raw.batches)) {
      for (const b of raw.batches) {
        if (b && b.id) {
          await batchesCol.insertOne({ ...b, createdAt: b.createdAt || now, updatedAt: b.updatedAt || now });
        }
      }
    }

    const transportCol = db.collection(COLLECTIONS.TRANSPORT_DATA);
    for (const key of ['rentals', 'airportTransfers', 'taxiServices']) {
      if (raw[key]) {
        const existing = await transportCol.findOne({ category: key });
        if (!existing) {
          await transportCol.insertOne({ category: key, data: raw[key], updatedAt: now });
        }
      }
    }

    const limitsCol = db.collection(COLLECTIONS.SERVICE_LIMITS);
    if (raw.serviceLimits && typeof raw.serviceLimits === 'object') {
      for (const [serviceType, dailyLimit] of Object.entries(raw.serviceLimits)) {
        const existing = await limitsCol.findOne({ serviceType });
        if (!existing) {
          await limitsCol.insertOne({ serviceType, dailyLimit: Number(dailyLimit), updatedAt: now });
        }
      }
    }

    console.log(
      `[InMemoryMongo] Seeded local snapshot from data/db.json (tours=${raw.mainTours?.length || 0}, trips=${raw.trips?.length || 0}, batches=${raw.batches?.length || 0}).`
    );
  } catch (err: any) {
    console.warn('[InMemoryMongo] Could not seed from data/db.json:', err?.message || err);
  }
}
