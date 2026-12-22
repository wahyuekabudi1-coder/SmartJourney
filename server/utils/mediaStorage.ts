// ==============================================================================
// SMART JOURNEY MEDIA STORAGE UTILITY
// Eliminates Base64 Bloat by saving uploads as optimized local files and storing clean URLs
// Guaranteed synchronous disk persistence & Sharp compression
// ==============================================================================

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const UPLOADS_DIR = path.resolve(process.cwd(), 'public', 'uploads');

function isVercelEnvironment(): boolean {
  return process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
}

export function getMediaStorageStatus(): {
  mode: 'vercel-blob' | 'local-disk' | 'unconfigured-serverless';
  permanent: boolean;
} {
  if ((process.env.BLOB_READ_WRITE_TOKEN || '').trim()) {
    return { mode: 'vercel-blob', permanent: true };
  }
  if (isVercelEnvironment()) {
    return { mode: 'unconfigured-serverless', permanent: false };
  }
  return { mode: 'local-disk', permanent: true };
}

async function uploadToVercelBlob(
  fileName: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  const pathname = `uploads/${fileName}`;
  const uploadUrl = `https://blob.vercel-storage.com/${encodeURIComponent(pathname).replace(/%2F/g, '/')}`;

  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType,
      'x-api-version': '7',
      'x-content-type': contentType,
      'x-add-random-suffix': '0',
      'x-cache-control-max-age': '31536000',
    },
    body: new Uint8Array(buffer),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Vercel Blob upload failed (HTTP ${response.status}): ${errText || response.statusText}`);
  }

  const payload = (await response.json()) as { url?: string };
  if (!payload?.url) {
    throw new Error('Vercel Blob response did not return a public asset URL.');
  }

  console.log(`[Media Storage] ✅ Uploaded image (${Math.round(buffer.length / 1024)} KB) to Vercel Blob: ${payload.url}`);
  return payload.url;
}

export const MAX_SINGLE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB binary decoded limit per uploaded image
export const MAX_GALLERY_ITEMS = 20;
const SKIP_SHARP_REENCODE_MAX_BYTES = 1.5 * 1024 * 1024;

export const ALLOWED_UPLOAD_FORMATS = new Set(['jpeg', 'jpg', 'png', 'webp', 'avif', 'gif']);

export function validateImageBuffer(
  buffer: Buffer,
  declaredFormat: string
): { valid: boolean; detectedFormat?: string; error?: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return { valid: false, error: 'File gambar kosong atau rusak.' };
  }
  const normalized = (declaredFormat || '').toLowerCase().trim();
  if (normalized === 'svg' || normalized === 'svg+xml') {
    return { valid: false, error: 'Format SVG tidak diizinkan untuk upload galeri.' };
  }

  // Magic-byte signatures
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isGif =
    buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
    buffer.subarray(0, 6).toString('ascii') === 'GIF89a';
  const isWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const ftyp = buffer.subarray(4, 8).toString('ascii');
  const brand = buffer.subarray(8, 12).toString('ascii');
  const isAvif = ftyp === 'ftyp' && (brand === 'avif' || brand === 'avis' || brand === 'mif1' || brand === 'msf1');

  const detected = isJpeg
    ? 'jpeg'
    : isPng
      ? 'png'
      : isWebp
        ? 'webp'
        : isGif
          ? 'gif'
          : isAvif
            ? 'avif'
            : null;

  if (!detected) {
    return { valid: false, error: 'Isi file bukan gambar valid (JPG, PNG, WebP, AVIF, atau GIF).' };
  }
  if (!ALLOWED_UPLOAD_FORMATS.has(normalized)) {
    return { valid: false, error: `Format gambar tidak didukung: ${normalized}.` };
  }
  return { valid: true, detectedFormat: detected };
}

/**
 * Validates, decodes, resizes/optimizes and persists a Base64 data URL.
 * - Uses Vercel Blob permanent object storage when BLOB_READ_WRITE_TOKEN is configured.
 * - Uses atomic local disk storage (public/uploads) in local/VPS/Preview non-Vercel runtimes.
 * - Refuses silent ephemeral /tmp writes on Vercel when permanent object storage is not configured.
 * - Existing HTTP/HTTPS URLs and /uploads/* relative paths are preserved as-is.
 */
export async function sanitizeAndPersistImage(imageStr?: string | null, prefix: string = 'media'): Promise<string> {
  if (!imageStr || typeof imageStr !== 'string') return '';
  const trimmed = imageStr.trim();

  // If not a data URL, return as-is (preserves existing /uploads/* and external URLs)
  if (!trimmed.startsWith('data:image/')) {
    return trimmed;
  }

  try {
    const matches = trimmed.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
    if (!matches || matches.length < 3) {
      console.warn('[Media Storage Warning] Invalid Base64 data URL format.');
      return trimmed;
    }

    const format = matches[1].toLowerCase();
    const base64Data = matches[2];
    const rawBuffer = Buffer.from(base64Data, 'base64');

    if (rawBuffer.length === 0) {
      console.warn('[Media Storage Warning] Empty base64 buffer.');
      return '';
    }

    let finalBuffer: Buffer = rawBuffer;
    let fileExt = 'webp';

    // Optimize image using Sharp: resize to max 1920x1920, convert to high-performance WebP
    // Avoid redundant double-compression if the browser already produced an optimal <= 1920px <= 1.5MB WebP
    try {
      if (format === 'svg' || format === 'svg+xml') {
        finalBuffer = rawBuffer;
        fileExt = 'svg';
      } else {
        const sharpMod = await import('sharp');
        const sharpFn = (sharpMod as any).default || sharpMod;
        const meta = await sharpFn(rawBuffer).metadata();
        const isAlreadyOptimalWebp =
          format === 'webp' &&
          rawBuffer.length <= SKIP_SHARP_REENCODE_MAX_BYTES &&
          (meta.width || 0) > 0 &&
          (meta.height || 0) > 0 &&
          (meta.width || 0) <= 1920 &&
          (meta.height || 0) <= 1920;

        if (isAlreadyOptimalWebp) {
          finalBuffer = rawBuffer;
          fileExt = 'webp';
        } else {
          finalBuffer = await sharpFn(rawBuffer)
            .rotate() // Auto-orient based on EXIF
            .resize(1920, 1920, {
              fit: 'inside',
              withoutEnlargement: true
            })
            .webp({ quality: 82, effort: 4 })
            .toBuffer();
          fileExt = 'webp';
        }
      }
    } catch (sharpErr) {
      console.warn('[Media Storage Optimization Fallback] Sharp failed, using raw buffer:', sharpErr);
      finalBuffer = rawBuffer;
      fileExt = format === 'jpeg' ? 'jpg' : (format.split('+')[0] || 'png');
    }

    const safePrefix = String(prefix || 'media').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'media';
    const hash = crypto.randomBytes(8).toString('hex');
    const fileName = `${safePrefix}-${Date.now()}-${hash}.${fileExt}`;
    const contentType =
      fileExt === 'webp'
        ? 'image/webp'
        : fileExt === 'svg'
          ? 'image/svg+xml'
          : fileExt === 'jpg'
            ? 'image/jpeg'
            : `image/${fileExt}`;

    // 1. Prefer permanent Vercel Blob storage whenever configured
    if ((process.env.BLOB_READ_WRITE_TOKEN || '').trim()) {
      return await uploadToVercelBlob(fileName, finalBuffer, contentType);
    }

    // 2. On Vercel Serverless without BLOB_READ_WRITE_TOKEN, fail explicitly instead of crashing with EROFS or losing files in /tmp
    if (isVercelEnvironment()) {
      throw new Error(
        'Permanent object storage is required for image uploads on Vercel. Please configure BLOB_READ_WRITE_TOKEN (Vercel Blob) or supply an HTTPS image URL.'
      );
    }

    // 3. Local dev / AI Studio Preview / VPS writable filesystem
    if (!fs.existsSync(UPLOADS_DIR)) {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }

    const filePath = path.join(UPLOADS_DIR, fileName);

    // Reliable atomic write with fsync to flush to physical storage
    const tempPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const fd = await fs.promises.open(tempPath, 'w');
    try {
      await fd.writeFile(finalBuffer);
      await fd.sync();
    } finally {
      await fd.close();
    }
    await fs.promises.rename(tempPath, filePath);

    // Verify physical file existence
    if (!fs.existsSync(filePath)) {
      throw new Error(`File write verification failed: ${filePath} does not exist after write completion.`);
    }

    const stats = fs.statSync(filePath);
    console.log(`[Media Storage] ✅ Successfully persisted image (${Math.round(stats.size / 1024)} KB, was ${Math.round(rawBuffer.length / 1024)} KB) to /uploads/${fileName}`);
    return `/uploads/${fileName}`;
  } catch (err: any) {
    console.error('[Media Storage Error] Failed to persist image:', err.message);
    throw new Error(`Image storage failure: ${err.message}`);
  }
}

export async function sanitizeAndPersistImages(images?: (string | null | undefined)[], prefix: string = 'gallery'): Promise<string[]> {
  if (!Array.isArray(images)) return [];
  const results: string[] = [];
  for (const img of images) {
    if (img) {
      const persisted = await sanitizeAndPersistImage(img, prefix);
      if (persisted) results.push(persisted);
    }
  }
  return results;
}
