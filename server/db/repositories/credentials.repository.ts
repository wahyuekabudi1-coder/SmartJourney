// ==============================================================================
// SMART JOURNEY ADMIN CREDENTIALS & SECURITY REPOSITORY
// Native MongoDB Atlas implementation
// Authoritative Single Source of Truth for Staff & Admin Passwords
// ==============================================================================

import crypto from 'crypto';
import { COLLECTIONS } from '../collections';
import { getCollection } from '../database';
import type { SystemMetaDocument } from '../types';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPasswordHash(password: string, stored: string): boolean {
  try {
    if (!stored || !password) return false;
    const parts = stored.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') {
      return false;
    }
    const salt = parts[1];
    const originalHash = parts[2];
    const computedHash = crypto.scryptSync(password, salt, 64).toString('hex');
    const bufA = Buffer.from(computedHash, 'hex');
    const bufB = Buffer.from(originalHash, 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function safeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class CredentialsRepository {
  private async col() {
    return getCollection<SystemMetaDocument>(COLLECTIONS.SYSTEM_META);
  }

  async getStoredPasswordHash(): Promise<string | null> {
    const col = await this.col();
    const doc = await col.findOne(
      { metaKey: 'admin_password_hash' },
      { projection: { _id: 0, metaValue: 1 } }
    );
    if (!doc) return null;
    return doc.metaValue || null;
  }

  async getStoredAdminEmail(): Promise<string | null> {
    const col = await this.col();
    const doc = await col.findOne(
      { metaKey: 'admin_account_email' },
      { projection: { _id: 0, metaValue: 1 } }
    );
    if (!doc || !doc.metaValue) return null;
    return String(doc.metaValue).trim().toLowerCase() || null;
  }

  async savePasswordHash(hashStr: string): Promise<void> {
    const col = await this.col();
    const now = new Date().toISOString();
    await col.updateOne(
      { metaKey: 'admin_password_hash' },
      {
        $set: {
          metaKey: 'admin_password_hash',
          metaValue: hashStr,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
  }

  async verifyPassword(inputPassword: string): Promise<boolean> {
    const cleanInput = String(inputPassword || '').trim();
    if (!cleanInput) return false;

    const storedHash = await this.getStoredPasswordHash();
    if (storedHash) {
      return verifyPasswordHash(cleanInput, storedHash);
    }

    const configuredPassword = (
      process.env.ADMIN_PASSWORD ||
      (process.env.NODE_ENV !== 'production' ? 'admin123' : '')
    ).trim();
    if (configuredPassword.length > 0 && safeEqualStrings(cleanInput, configuredPassword)) {
      return true;
    }

    const configuredSecret = (process.env.ADMIN_SECRET_KEY || '').trim();
    if (configuredSecret.length > 0 && safeEqualStrings(cleanInput, configuredSecret)) {
      return true;
    }

    return false;
  }

  async changePassword(
    currentPassword: string,
    newPassword: string,
    confirmPassword?: string
  ): Promise<{ success: boolean; message: string; httpStatus: number }> {
    const cleanCurrent = String(currentPassword || '').trim();
    const cleanNew = String(newPassword || '').trim();
    const cleanConfirm = confirmPassword !== undefined ? String(confirmPassword).trim() : cleanNew;

    if (!cleanCurrent) {
      return { success: false, message: 'Kata sandi saat ini wajib diisi.', httpStatus: 400 };
    }

    const isCurrentValid = await this.verifyPassword(cleanCurrent);
    if (!isCurrentValid) {
      return { success: false, message: 'Kata sandi saat ini tidak valid.', httpStatus: 401 };
    }

    if (!cleanNew || cleanNew.length < 6) {
      return { success: false, message: 'Kata sandi baru minimal 6 karakter.', httpStatus: 400 };
    }

    if (cleanNew !== cleanConfirm) {
      return { success: false, message: 'Konfirmasi kata sandi baru tidak cocok.', httpStatus: 400 };
    }

    const newHash = hashPassword(cleanNew);
    await this.savePasswordHash(newHash);

    return {
      success: true,
      message: 'Kata sandi operasional admin berhasil diperbarui secara permanen.',
      httpStatus: 200,
    };
  }
}

export const credentialsRepo = new CredentialsRepository();
