// ==============================================================================
// SMART JOURNEY MEDIA STORAGE UTILITY
// Persists optimized images to Vercel Blob (when BLOB_READ_WRITE_TOKEN is set)
// or atomic local disk (public/uploads) in non-Vercel runtimes.
// ==============================================================================

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const UPLOADS_DIR = path.resolve(process.cwd(), 'public', 'uploads');

function isVercelEnvironment(): boolean {
  return process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
}

export const MAX_SINGLE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB binary decoded limit per uploaded image
export const MAX_GALLERY_ITEMS = 10; // Total unique photos per product/package (1 cover + max 9 additional)
const SKIP_SHARP_REENCODE_MAX_BYTES = 1.5 * 1024 * 1024;

export const ALLOWED_UPLOAD_FORMATS = new Set(['jpeg', 'jpg', 'png', 'webp', 'avif', 'gif']);

export interface MediaStorageStatus {
  mode: 'vercel-blob' | 'local-disk' | 'unconfigured-serverless';
  permanent: boolean;
  tokenConfigured: boolean;
  maxGalleryItems: number;
  maxSingleUploadBytes: number;
  allowedFormats: string[];
  localWritable: boolean;
}

export interface PersistedImageResult {
  url: string;
  originalBytes: number;
  optimizedBytes: number;
  format: string;
  fileName: string;
  storageMode: 'vercel-blob' | 'local-disk' | 'external' | 'unconfigured-serverless';
  permanent: boolean;
}

function checkLocalUploadsWritable(): boolean {
  if (isVercelEnvironment()) return false;
  try {
    if (!fs.existsSync(UPLOADS_DIR)) {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }
    fs.accessSync(UPLOADS_DIR, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function getMediaStorageStatus(): MediaStorageStatus {
  const tokenConfigured = Boolean((process.env.BLOB_READ_WRITE_TOKEN || '').trim());
  const localWritable = checkLocalUploadsWritable();
  const base = {
    tokenConfigured,
    maxGalleryItems: MAX_GALLERY_ITEMS,
    maxSingleUploadBytes: MAX_SINGLE_UPLOAD_BYTES,
    allowedFormats: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'],
    localWritable,
  };
  if (tokenConfigured) {
    return { mode: 'vercel-blob', permanent: true, ...base };
  }
  if (isVercelEnvironment()) {
    return { mode: 'unconfigured-serverless', permanent: false, ...base };
  }
  return { mode: 'local-disk', permanent: localWritable, ...base };
}

export function isTemporaryOrUnsafeImageUrl(rawUrl: string): boolean {
  const lower = (rawUrl || '').trim().toLowerCase();
  if (!lower) return false;
  return (
    lower.startsWith('blob:') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('data:text/') ||
    lower.startsWith('data:image/svg')
  );
}

export function isValidPermanentImageUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || isTemporaryOrUnsafeImageUrl(trimmed)) return false;
  if (trimmed.startsWith('data:')) return false;
  if (trimmed.startsWith('/uploads/')) return true;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function uploadToVercelBlob(
  fileName: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  const pathname = `uploads/${fileName}`;
  const uploadUrl = `https://blob.vercel-storage.com/${encodeURIComponent(pathname).replace(/%2F/g, '/')}`;

  let response: Response;
  try {
    response = await fetch(uploadUrl, {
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
  } catch (networkErr: any) {
    throw new Error(
      `Koneksi ke Vercel Blob gagal: ${networkErr?.message || 'periksa koneksi jaringan server'}.`
    );
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `Autentikasi Vercel Blob ditolak (HTTP ${response.status}). Periksa BLOB_READ_WRITE_TOKEN di environment server.`
      );
    }
    throw new Error(
      `Upload ke Vercel Blob gagal (HTTP ${response.status}): ${errText || response.statusText}`
    );
  }

  const payload = (await response.json()) as { url?: string };
  const returnedUrl = typeof payload?.url === 'string' ? payload.url.trim() : '';
  if (!returnedUrl || !returnedUrl.startsWith('https://')) {
    throw new Error('Vercel Blob tidak mengembalikan URL HTTPS permanen yang valid.');
  }

  console.log(`[Media Storage] Uploaded image (${Math.round(buffer.length / 1024)} KB) to Vercel Blob: ${returnedUrl}`);
  return returnedUrl;
}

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
  if (normalized === 'heic' || normalized === 'heif') {
    return {
      valid: false,
      error: 'Format HEIC/HEIF belum didukung langsung. Ubah ke JPG, PNG, WebP, atau AVIF.'
    };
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
  const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
  const isExplicitHeic =
    ftyp === 'ftyp' &&
    (brand === 'heic' ||
      brand === 'heix' ||
      brand === 'hevc' ||
      brand === 'hevx' ||
      brand === 'heis' ||
      brand === 'heim' ||
      brand === 'hevm' ||
      brand === 'hevs');
  const compatBrands = ftyp === 'ftyp' && buffer.length >= 20
    ? buffer.subarray(16, Math.min(buffer.length, 64)).toString('ascii').toLowerCase()
    : '';
  const isMifHeic =
    ftyp === 'ftyp' &&
    (brand === 'mif1' || brand === 'msf1') &&
    /(heic|heix|hevc|hevx)/.test(compatBrands) &&
    !/(avif|avis)/.test(compatBrands);

  if (isExplicitHeic || isMifHeic) {
    return {
      valid: false,
      error: 'Format HEIC/HEIF mentah tidak diterima server. Konversi foto di browser ke WebP/JPEG sebelum diunggah.'
    };
  }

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
 * Normalizes and validates incoming cover + gallery values for tours/trips.
 * - Rejects temporary blob:, javascript:, vbscript:, file:, and SVG data URLs.
 * - Deduplicates URLs preserving exact order.
 * - Unifies cover with gallery[0] so the cover photo is never double-counted.
 * - Enforces MAX_GALLERY_ITEMS (10 unique photos total).
 */
export function normalizeAndValidateGalleryUrls(
  rawGallery: unknown,
  rawCover?: unknown
): {
  valid: boolean;
  error?: string;
  galleryProvided: boolean;
  gallery: string[];
  cover: string;
} {
  const galleryProvided = Array.isArray(rawGallery);
  const coverStr = typeof rawCover === 'string' ? rawCover.trim() : '';

  if (coverStr && isTemporaryOrUnsafeImageUrl(coverStr)) {
    return {
      valid: false,
      error: 'URL foto cover sementara (blob/tidak aman) tidak boleh disimpan. Unggah ulang foto terlebih dahulu.',
      galleryProvided,
      gallery: [],
      cover: ''
    };
  }

  const deduped: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    deduped.push(trimmed);
  };

  if (galleryProvided) {
    for (const item of rawGallery as unknown[]) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (isTemporaryOrUnsafeImageUrl(trimmed)) {
        return {
          valid: false,
          error: 'Terdapat URL foto sementara (blob/tidak aman) pada galeri. Tunggu upload selesai atau unggah ulang foto tersebut.',
          galleryProvided: true,
          gallery: [],
          cover: ''
        };
      }
      pushUnique(trimmed);
    }
  }

  if (coverStr && !seen.has(coverStr)) {
    if (galleryProvided) {
      deduped.unshift(coverStr);
      seen.add(coverStr);
    }
  }

  if (deduped.length > MAX_GALLERY_ITEMS) {
    return {
      valid: false,
      error: `Jumlah foto galeri melebihi batas maksimal ${MAX_GALLERY_ITEMS} foto (termasuk foto cover). Hapus ${deduped.length - MAX_GALLERY_ITEMS} foto sebelum menyimpan.`,
      galleryProvided,
      gallery: deduped,
      cover: coverStr
    };
  }

  const finalCover = galleryProvided ? (deduped[0] || coverStr || '') : coverStr;
  return {
    valid: true,
    galleryProvided,
    gallery: deduped,
    cover: finalCover
  };
}

/**
 * Validates, decodes, optimizes and persists a Base64 data URL and returns rich metadata.
 */
export async function sanitizeAndPersistImageWithMeta(
  imageStr?: string | null,
  prefix: string = 'media'
): Promise<PersistedImageResult> {
  const emptyResult: PersistedImageResult = {
    url: '',
    originalBytes: 0,
    optimizedBytes: 0,
    format: '',
    fileName: '',
    storageMode: 'external',
    permanent: true
  };

  if (!imageStr || typeof imageStr !== 'string') return emptyResult;
  const trimmed = imageStr.trim();
  if (!trimmed) return emptyResult;

  if (isTemporaryOrUnsafeImageUrl(trimmed)) {
    throw new Error('URL gambar sementara (blob) atau format SVG/tidak aman ditolak oleh server.');
  }

  // Preserve existing /uploads/* and external HTTP(S) URLs
  if (!trimmed.startsWith('data:image/')) {
    return {
      ...emptyResult,
      url: trimmed,
      storageMode: trimmed.startsWith('/uploads/') ? 'local-disk' : 'external',
      permanent: isValidPermanentImageUrl(trimmed)
    };
  }

  try {
    const matches = trimmed.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!matches || matches.length < 3) {
      throw new Error('Format data URL gambar tidak valid.');
    }

    const declaredFormat = matches[1].toLowerCase();
    if (declaredFormat === 'svg' || declaredFormat === 'svg+xml') {
      throw new Error('Format SVG tidak diizinkan untuk upload galeri.');
    }
    if (!ALLOWED_UPLOAD_FORMATS.has(declaredFormat)) {
      throw new Error(`Format gambar "${declaredFormat}" tidak didukung. Gunakan JPG, PNG, WebP, AVIF, atau GIF.`);
    }

    const base64Data = matches[2].replace(/\s+/g, '');
    const rawBuffer = Buffer.from(base64Data, 'base64');

    if (rawBuffer.length === 0) {
      throw new Error('File gambar kosong atau tidak dapat dibaca.');
    }
    if (rawBuffer.length > MAX_SINGLE_UPLOAD_BYTES) {
      throw new Error(
        `Ukuran foto melebihi batas per file (${Math.round(MAX_SINGLE_UPLOAD_BYTES / (1024 * 1024))}MB). Kompres foto sebelum mengunggah.`
      );
    }

    const bufferCheck = validateImageBuffer(rawBuffer, declaredFormat);
    if (!bufferCheck.valid) {
      throw new Error(bufferCheck.error || 'Isi file bukan gambar valid.');
    }

    let finalBuffer: Buffer = rawBuffer;
    let fileExt = bufferCheck.detectedFormat === 'jpeg' ? 'jpg' : (bufferCheck.detectedFormat || 'webp');

    // Optimize image using Sharp: auto-orient EXIF, proportional resize max 1920px, convert to WebP
    // Skip redundant double-compression if already an optimal <= 1920px <= 1.5MB WebP
    const sharpMod = await import('sharp');
    const sharpFn = (sharpMod as any).default || sharpMod;

    let meta: { width?: number; height?: number; format?: string };
    try {
      meta = await sharpFn(rawBuffer).metadata();
    } catch {
      throw new Error('File gambar rusak atau tidak dapat diproses oleh server.');
    }

    const isAlreadyOptimalWebp =
      (bufferCheck.detectedFormat === 'webp' || meta.format === 'webp') &&
      rawBuffer.length <= SKIP_SHARP_REENCODE_MAX_BYTES &&
      (meta.width || 0) > 0 &&
      (meta.height || 0) > 0 &&
      (meta.width || 0) <= 1920 &&
      (meta.height || 0) <= 1920;

    if (isAlreadyOptimalWebp) {
      finalBuffer = rawBuffer;
      fileExt = 'webp';
    } else if (bufferCheck.detectedFormat === 'gif' && rawBuffer.length <= SKIP_SHARP_REENCODE_MAX_BYTES) {
      // Preserve animated GIFs when already compact
      finalBuffer = rawBuffer;
      fileExt = 'gif';
    } else {
      try {
        finalBuffer = await sharpFn(rawBuffer)
          .rotate() // Auto-orient based on EXIF
          .resize(1920, 1920, {
            fit: 'inside',
            withoutEnlargement: true
          })
          .webp({ quality: 82, effort: 4 })
          .toBuffer();
        fileExt = 'webp';
      } catch (sharpErr) {
        console.warn('[Media Storage Optimization Fallback] Sharp WebP encode failed, keeping validated buffer:', sharpErr);
        finalBuffer = rawBuffer;
        fileExt = bufferCheck.detectedFormat === 'jpeg' ? 'jpg' : (bufferCheck.detectedFormat || 'png');
      }
    }

    const safePrefix = String(prefix || 'media').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'media';
    const hash = crypto.randomBytes(8).toString('hex');
    const fileName = `${safePrefix}-${Date.now()}-${hash}.${fileExt}`;
    const contentType =
      fileExt === 'webp'
        ? 'image/webp'
        : fileExt === 'jpg'
          ? 'image/jpeg'
          : `image/${fileExt}`;

    // 1. Prefer permanent Vercel Blob storage whenever configured
    if ((process.env.BLOB_READ_WRITE_TOKEN || '').trim()) {
      const url = await uploadToVercelBlob(fileName, finalBuffer, contentType);
      return {
        url,
        originalBytes: rawBuffer.length,
        optimizedBytes: finalBuffer.length,
        format: fileExt,
        fileName,
        storageMode: 'vercel-blob',
        permanent: true
      };
    }

    // 2. On Vercel Serverless without BLOB_READ_WRITE_TOKEN, fail explicitly instead of writing to ephemeral /tmp
    if (isVercelEnvironment()) {
      throw new Error(
        'Penyimpanan objek permanen belum dikonfigurasi di Vercel. Tambahkan BLOB_READ_WRITE_TOKEN (Vercel Blob) di Environment Variables server.'
      );
    }

    // 3. Local dev / AI Studio Preview / VPS writable filesystem
    if (!fs.existsSync(UPLOADS_DIR)) {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }

    const filePath = path.resolve(UPLOADS_DIR, fileName);
    if (!filePath.startsWith(UPLOADS_DIR + path.sep)) {
      throw new Error('Nama file upload tidak valid.');
    }

    // Atomic write with fsync
    const tempPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const fd = await fs.promises.open(tempPath, 'w');
    try {
      await fd.writeFile(finalBuffer);
      await fd.sync();
    } finally {
      await fd.close();
    }
    await fs.promises.rename(tempPath, filePath);

    if (!fs.existsSync(filePath)) {
      throw new Error(`Verifikasi penulisan file gagal: ${fileName} tidak ditemukan.`);
    }

    const stats = fs.statSync(filePath);
    const url = `/uploads/${fileName}`;
    console.log(
      `[Media Storage] Persisted image (${Math.round(stats.size / 1024)} KB, was ${Math.round(rawBuffer.length / 1024)} KB) to ${url}`
    );

    return {
      url,
      originalBytes: rawBuffer.length,
      optimizedBytes: stats.size,
      format: fileExt,
      fileName,
      storageMode: 'local-disk',
      permanent: true
    };
  } catch (err: any) {
    console.error('[Media Storage Error] Failed to persist image:', err.message);
    throw new Error(err?.message || 'Gagal menyimpan gambar ke penyimpanan server.');
  }
}

/**
 * Backwards-compatible helper returning only the persisted URL string.
 */
export async function sanitizeAndPersistImage(imageStr?: string | null, prefix: string = 'media'): Promise<string> {
  const result = await sanitizeAndPersistImageWithMeta(imageStr, prefix);
  return result.url;
}

export async function sanitizeAndPersistImages(
  images?: (string | null | undefined)[],
  prefix: string = 'gallery'
): Promise<string[]> {
  if (!Array.isArray(images)) return [];
  const results: string[] = [];
  const seen = new Set<string>();
  for (const img of images) {
    if (!img) continue;
    const persisted = await sanitizeAndPersistImage(img, prefix);
    if (persisted && !seen.has(persisted)) {
      seen.add(persisted);
      results.push(persisted);
    }
  }
  return results;
}
