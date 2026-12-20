// ==============================================================================
// SMART JOURNEY ADMIN SESSIONS REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';

export interface AdminSessionEntity {
  token: string;
  email: string;
  role: string;
  expiresAt: string;
  createdAt: string;
}

export class SessionsRepository {
  private async col() {
    return getCollection<AdminSessionEntity>(COLLECTIONS.ADMIN_SESSIONS);
  }

  async createSession(
    token: string,
    emailOrHours: string | number = 'admin',
    role: string = 'superadmin',
    hoursValid: number = 72
  ): Promise<AdminSessionEntity> {
    const cleanToken = assertSafeString(token, 'token');
    if (!cleanToken) throw new Error('Session token is required');
    const col = await this.col();
    const now = new Date();
    const effectiveHours =
      typeof emailOrHours === 'number'
        ? emailOrHours > 1000
          ? emailOrHours / (3600 * 1000)
          : emailOrHours
        : hoursValid;
    const effectiveEmail = typeof emailOrHours === 'string' ? emailOrHours : 'admin';
    const expires = new Date(now.getTime() + effectiveHours * 60 * 60 * 1000);

    const session: AdminSessionEntity = {
      token: cleanToken,
      email: effectiveEmail,
      role,
      expiresAt: expires.toISOString(),
      createdAt: now.toISOString(),
    };

    await col.updateOne({ token: cleanToken }, { $set: session }, { upsert: true });
    return session;
  }

  async getAllActive(): Promise<AdminSessionEntity[]> {
    const col = await this.col();
    const nowIso = new Date().toISOString();
    const docs = await col
      .find({ expiresAt: { $gt: nowIso } }, { projection: { _id: 0 } })
      .toArray();
    return docs.map((r) => ({
      token: r.token,
      email: r.email,
      role: r.role,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }));
  }

  async getSession(token: string): Promise<AdminSessionEntity | null> {
    const cleanToken = assertSafeString(token, 'token');
    if (!cleanToken) return null;
    const col = await this.col();
    const doc = await col.findOne({ token: cleanToken }, { projection: { _id: 0 } });
    if (!doc) return null;

    if (new Date(doc.expiresAt) < new Date()) {
      await this.deleteSession(cleanToken);
      return null;
    }

    return {
      token: doc.token,
      email: doc.email,
      role: doc.role,
      expiresAt: doc.expiresAt,
      createdAt: doc.createdAt,
    };
  }

  async deleteSession(token: string): Promise<boolean> {
    const cleanToken = assertSafeString(token, 'token');
    if (!cleanToken) return false;
    const col = await this.col();
    const res = await col.deleteOne({ token: cleanToken });
    return res.deletedCount > 0;
  }

  async pruneExpiredSessions(): Promise<number> {
    const col = await this.col();
    const nowIso = new Date().toISOString();
    const res = await col.deleteMany({ expiresAt: { $lte: nowIso } });
    return res.deletedCount || 0;
  }
}

export const sessionsRepo = new SessionsRepository();
