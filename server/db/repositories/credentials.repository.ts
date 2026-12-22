// ==============================================================================
// SMART JOURNEY ADMIN CREDENTIALS & SECURITY REPOSITORY
// Native MongoDB Atlas implementation (stored in system_meta collection)
//
// Authoritative single source of truth for Super Administrator credentials:
//   - metaKey: 'admin_account_email'         (normalized lowercase email)
//   - metaKey: 'admin_password_hash'         (scrypt:<16-byte-salt>:<64-byte-hash>)
//   - metaKey: 'admin_account_role'          ('Super Administrator')
//   - metaKey: 'admin_env_sync_fingerprint'  (one-way SHA-256 of env email+password)
//
// Automatic provisioning & safe sync:
//   - Reads ADMIN_EMAIL and ADMIN_PASSWORD from server environment only.
//   - Creates Super Administrator account automatically if absent (atomic $setOnInsert).
//   - Leaves existing account untouched when env credentials match OR have not changed
//     since the last sync (preserving in-dashboard password changes across restarts).
//   - Safely updates email/hash when operator intentionally updates ADMIN_EMAIL or
//     ADMIN_PASSWORD in environment variables.
//   - Never creates duplicates, never stores plaintext passwords, never logs secrets.
// ==============================================================================

import crypto from 'crypto';
import type { Db } from 'mongodb';
import { COLLECTIONS } from '../collections';
import { getCollection } from '../database';
import type { SystemMetaDocument } from '../types';

export const SUPER_ADMIN_ROLE = 'Super Administrator' as const;

export const META_KEY_EMAIL = 'admin_account_email' as const;
export const META_KEY_PASSWORD_HASH = 'admin_password_hash' as const;
export const META_KEY_ROLE = 'admin_account_role' as const;
export const META_KEY_ENV_FINGERPRINT = 'admin_env_sync_fingerprint' as const;

export type AdminSyncAction = 'created' | 'updated' | 'unchanged' | 'skipped';

export interface AdminSyncResult {
  action: AdminSyncAction;
  reason?: string;
}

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

export function safeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeEmail(raw?: string | null): string {
  return String(raw || '').trim().toLowerCase();
}

function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function computeEnvSyncFingerprint(email: string, password: string): string {
  return crypto.createHash('sha256').update(`sj-admin-env-v1:${email}\0${password}`).digest('hex');
}

export class CredentialsRepository {
  private async col(dbOverride?: Pick<Db, 'collection'>) {
    if (dbOverride) {
      return dbOverride.collection<SystemMetaDocument>(COLLECTIONS.SYSTEM_META);
    }
    return getCollection<SystemMetaDocument>(COLLECTIONS.SYSTEM_META);
  }

  async getStoredPasswordHash(dbOverride?: Pick<Db, 'collection'>): Promise<string | null> {
    const col = await this.col(dbOverride);
    const doc = await col.findOne(
      { metaKey: META_KEY_PASSWORD_HASH },
      { projection: { _id: 0, metaValue: 1 } }
    );
    if (!doc) return null;
    return doc.metaValue || null;
  }

  async getStoredAdminEmail(dbOverride?: Pick<Db, 'collection'>): Promise<string | null> {
    const col = await this.col(dbOverride);
    const doc = await col.findOne(
      { metaKey: META_KEY_EMAIL },
      { projection: { _id: 0, metaValue: 1 } }
    );
    if (!doc || !doc.metaValue) return null;
    return normalizeEmail(doc.metaValue) || null;
  }

  async getStoredEnvFingerprint(dbOverride?: Pick<Db, 'collection'>): Promise<string | null> {
    const col = await this.col(dbOverride);
    const doc = await col.findOne(
      { metaKey: META_KEY_ENV_FINGERPRINT },
      { projection: { _id: 0, metaValue: 1 } }
    );
    if (!doc || !doc.metaValue) return null;
    return String(doc.metaValue).trim() || null;
  }

  async savePasswordHash(hashStr: string, dbOverride?: Pick<Db, 'collection'>): Promise<void> {
    const col = await this.col(dbOverride);
    const now = new Date().toISOString();
    await col.updateOne(
      { metaKey: META_KEY_PASSWORD_HASH },
      {
        $set: {
          metaKey: META_KEY_PASSWORD_HASH,
          metaValue: hashStr,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
  }

  /**
   * Automatically provisions or safely syncs the Super Administrator account
   * from server-side ADMIN_EMAIL and ADMIN_PASSWORD environment variables into
   * MongoDB system_meta.
   *
   * Idempotent and race-safe across concurrent Vercel Serverless cold starts.
   * Never logs, prints, or returns passwords, hashes, or raw credentials.
   */
  async syncAdminAccountFromEnv(options: {
    env?: NodeJS.ProcessEnv;
    db?: Pick<Db, 'collection'>;
  } = {}): Promise<AdminSyncResult> {
    const env = options.env ?? process.env;
    const envEmail = normalizeEmail(env.ADMIN_EMAIL);
    const envPassword = String(env.ADMIN_PASSWORD || '').trim();

    if (!envEmail || !envPassword) {
      return { action: 'skipped', reason: 'env_not_configured' };
    }
    if (!isValidEmailFormat(envEmail)) {
      return { action: 'skipped', reason: 'invalid_email_format' };
    }
    if (envPassword.length < 6) {
      return { action: 'skipped', reason: 'password_too_short' };
    }

    const col = await this.col(options.db);
    const now = new Date().toISOString();
    const envFingerprint = computeEnvSyncFingerprint(envEmail, envPassword);

    const [storedEmail, storedHash, storedFingerprint] = await Promise.all([
      this.getStoredAdminEmail(options.db),
      this.getStoredPasswordHash(options.db),
      this.getStoredEnvFingerprint(options.db),
    ]);

    // Case 1: Initial provisioning — no stored password hash yet
    if (!storedHash) {
      const newHash = hashPassword(envPassword);
      const hashInsert = await col.updateOne(
        { metaKey: META_KEY_PASSWORD_HASH },
        {
          $setOnInsert: {
            metaKey: META_KEY_PASSWORD_HASH,
            metaValue: newHash,
            updatedAt: now,
          },
        },
        { upsert: true }
      );

      // Ensure email, role, and env fingerprint exist (if we won the insert, set them atomically)
      if (hashInsert.upsertedCount > 0) {
        await Promise.all([
          col.updateOne(
            { metaKey: META_KEY_EMAIL },
            { $set: { metaKey: META_KEY_EMAIL, metaValue: envEmail, updatedAt: now } },
            { upsert: true }
          ),
          col.updateOne(
            { metaKey: META_KEY_ROLE },
            { $set: { metaKey: META_KEY_ROLE, metaValue: SUPER_ADMIN_ROLE, updatedAt: now } },
            { upsert: true }
          ),
          col.updateOne(
            { metaKey: META_KEY_ENV_FINGERPRINT },
            { $set: { metaKey: META_KEY_ENV_FINGERPRINT, metaValue: envFingerprint, updatedAt: now } },
            { upsert: true }
          ),
        ]);
        return { action: 'created' };
      }

      // Lost a concurrent cold-start race — account was just created by another instance
      return { action: 'unchanged', reason: 'created_concurrently' };
    }

    // Ensure role metadata is always present
    await col.updateOne(
      { metaKey: META_KEY_ROLE },
      { $setOnInsert: { metaKey: META_KEY_ROLE, metaValue: SUPER_ADMIN_ROLE, updatedAt: now } },
      { upsert: true }
    );

    // Case 2: Existing account matches environment credentials exactly
    const emailMatches = storedEmail ? safeEqualStrings(storedEmail, envEmail) : false;
    const passwordMatches = verifyPasswordHash(envPassword, storedHash);
    if (emailMatches && passwordMatches) {
      if (!storedFingerprint || !safeEqualStrings(storedFingerprint, envFingerprint)) {
        await col.updateOne(
          { metaKey: META_KEY_ENV_FINGERPRINT },
          { $set: { metaKey: META_KEY_ENV_FINGERPRINT, metaValue: envFingerprint, updatedAt: now } },
          { upsert: true }
        );
      }
      return { action: 'unchanged' };
    }

    // Case 3: Environment fingerprint is unchanged since last sync — preserve in-app password updates
    if (storedFingerprint && safeEqualStrings(storedFingerprint, envFingerprint)) {
      return { action: 'unchanged', reason: 'preserved_dashboard_password' };
    }

    // Case 4: Operator intentionally updated ADMIN_EMAIL or ADMIN_PASSWORD in environment variables
    const newHash = passwordMatches ? storedHash : hashPassword(envPassword);
    await Promise.all([
      col.updateOne(
        { metaKey: META_KEY_EMAIL },
        { $set: { metaKey: META_KEY_EMAIL, metaValue: envEmail, updatedAt: now } },
        { upsert: true }
      ),
      ...(passwordMatches
        ? []
        : [
            col.updateOne(
              { metaKey: META_KEY_PASSWORD_HASH },
              { $set: { metaKey: META_KEY_PASSWORD_HASH, metaValue: newHash, updatedAt: now } },
              { upsert: true }
            ),
          ]),
      col.updateOne(
        { metaKey: META_KEY_ROLE },
        { $set: { metaKey: META_KEY_ROLE, metaValue: SUPER_ADMIN_ROLE, updatedAt: now } },
        { upsert: true }
      ),
      col.updateOne(
        { metaKey: META_KEY_ENV_FINGERPRINT },
        { $set: { metaKey: META_KEY_ENV_FINGERPRINT, metaValue: envFingerprint, updatedAt: now } },
        { upsert: true }
      ),
    ]);

    return { action: 'updated' };
  }

  /**
   * Authoritative credential verification for email + password login.
   * Uses constant-time comparisons and never reveals whether email or password failed.
   */
  async verifyCredentials(
    inputEmail: string,
    inputPassword: string,
    options: { env?: NodeJS.ProcessEnv; db?: Pick<Db, 'collection'> } = {}
  ): Promise<{ valid: boolean; email: string | null; role: string }> {
    const cleanEmail = normalizeEmail(inputEmail);
    const cleanPassword = String(inputPassword || '').trim();

    if (!cleanEmail || !cleanPassword) {
      return { valid: false, email: null, role: SUPER_ADMIN_ROLE };
    }

    // Ensure lazy env sync if no account exists yet in MongoDB (safe & idempotent)
    let [storedEmail, storedHash] = await Promise.all([
      this.getStoredAdminEmail(options.db),
      this.getStoredPasswordHash(options.db),
    ]);

    if (!storedHash || !storedEmail) {
      await this.syncAdminAccountFromEnv(options).catch(() => {});
      [storedEmail, storedHash] = await Promise.all([
        this.getStoredAdminEmail(options.db),
        this.getStoredPasswordHash(options.db),
      ]);
    }

    if (!storedHash) {
      return { valid: false, email: null, role: SUPER_ADMIN_ROLE };
    }

    // Verify password with scrypt + timingSafeEqual
    const passwordOk = verifyPasswordHash(cleanPassword, storedHash);

    // If storedEmail exists, compare strictly in constant time; otherwise require ADMIN_EMAIL match
    const env = options.env ?? process.env;
    const expectedEmail = storedEmail || normalizeEmail(env.ADMIN_EMAIL);
    const emailOk = expectedEmail ? safeEqualStrings(cleanEmail, expectedEmail) : false;

    if (passwordOk && emailOk) {
      return { valid: true, email: expectedEmail, role: SUPER_ADMIN_ROLE };
    }

    return { valid: false, email: null, role: SUPER_ADMIN_ROLE };
  }

  async verifyPassword(
    inputPassword: string,
    options: { db?: Pick<Db, 'collection'> } = {}
  ): Promise<boolean> {
    const cleanInput = String(inputPassword || '').trim();
    if (!cleanInput) return false;

    const storedHash = await this.getStoredPasswordHash(options.db);
    if (!storedHash) return false;
    return verifyPasswordHash(cleanInput, storedHash);
  }

  async changePassword(
    currentPassword: string,
    newPassword: string,
    confirmPassword?: string,
    options: { db?: Pick<Db, 'collection'> } = {}
  ): Promise<{ success: boolean; message: string; httpStatus: number }> {
    const cleanCurrent = String(currentPassword || '').trim();
    const cleanNew = String(newPassword || '').trim();
    const cleanConfirm = confirmPassword !== undefined ? String(confirmPassword).trim() : cleanNew;

    if (!cleanCurrent) {
      return { success: false, message: 'Kata sandi saat ini wajib diisi.', httpStatus: 400 };
    }

    const isCurrentValid = await this.verifyPassword(cleanCurrent, options);
    if (!isCurrentValid) {
      return { success: false, message: 'Kata sandi saat ini tidak valid.', httpStatus: 401 };
    }

    if (!cleanNew || cleanNew.length < 8) {
      return { success: false, message: 'Kata sandi baru minimal 8 karakter.', httpStatus: 400 };
    }

    if (cleanNew !== cleanConfirm) {
      return { success: false, message: 'Konfirmasi kata sandi baru tidak cocok.', httpStatus: 400 };
    }

    // Preserve admin_env_sync_fingerprint so the next cold start does NOT revert
    // the password the administrator deliberately updated in the Dashboard.
    const newHash = hashPassword(cleanNew);
    await this.savePasswordHash(newHash, options.db);

    return {
      success: true,
      message: 'Kata sandi operasional admin berhasil diperbarui secara permanen.',
      httpStatus: 200,
    };
  }
}

export const credentialsRepo = new CredentialsRepository();
