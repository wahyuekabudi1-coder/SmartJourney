// ==============================================================================
// SMART JOURNEY ADMIN DRAFTS REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';
import type { AdminDraftDocument } from '../types';

export interface AdminDraftEntity {
  draftKey: string;
  title: string;
  content: any;
  updatedAt: string;
}

function parseContent(val: any): any {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
}

export class DraftsRepository {
  private async col() {
    return getCollection<AdminDraftDocument>(COLLECTIONS.ADMIN_DRAFTS);
  }

  async getAll(): Promise<Record<string, any>> {
    const col = await this.col();
    const docs = await col.find({}, { projection: { _id: 0, draftKey: 1, content: 1 } }).toArray();
    const result: Record<string, any> = {};
    for (const d of docs) {
      result[d.draftKey] = parseContent(d.content);
    }
    return result;
  }

  async getByKey(key: string): Promise<any | null> {
    const cleanKey = assertSafeString(key, 'draftKey');
    if (!cleanKey) return null;
    const col = await this.col();
    const doc = await col.findOne({ draftKey: cleanKey }, { projection: { _id: 0, content: 1 } });
    if (!doc) return null;
    return parseContent(doc.content);
  }

  async save(key: string, data: any, title?: string): Promise<void> {
    const cleanKey = assertSafeString(key, 'draftKey');
    if (!cleanKey) throw new Error('draftKey is required');
    const col = await this.col();
    const now = new Date().toISOString();

    await col.updateOne(
      { draftKey: cleanKey },
      {
        $set: {
          draftKey: cleanKey,
          title: title || cleanKey,
          content: data ?? {},
          updatedAt: now,
        },
      },
      { upsert: true }
    );
  }

  async delete(key: string): Promise<boolean> {
    const cleanKey = assertSafeString(key, 'draftKey');
    if (!cleanKey) return false;
    const col = await this.col();
    const res = await col.deleteOne({ draftKey: cleanKey });
    return res.deletedCount > 0;
  }
}

export const draftsRepo = new DraftsRepository();
