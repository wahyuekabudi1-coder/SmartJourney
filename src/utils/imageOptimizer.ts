/**
 * SMART JOURNEY — BROWSER IMAGE OPTIMIZER & SECURE UPLOAD UTILITY
 *
 * Optimizes tour cover and gallery photos in the browser BEFORE uploading:
 * - Preserves EXIF orientation automatically (createImageBitmap from-image)
 * - Resizes proportionally to max 1920px on the longest side (never upscales)
 * - Exports WebP (quality 0.82) with automatic JPEG (0.84) fallback
 * - Targets ~1–1.5 MB max per image with crisp visual quality
 * - Skips redundant re-compression for already small, optimal photos
 * - Validates MIME type, file extension, raw size, readability, and photo count
 * - Uploads compressed photos individually via POST /api/admin/media/upload
 *   to keep tour save JSON payloads well under 15 MB (and serverless limits)
 */

import { getAdminHeaders, handleAdminResponse } from './adminAuth';

export const MAX_TOUR_GALLERY_IMAGES = 20;
export const MAX_ORIGINAL_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per raw input file
export const MAX_OPTIMIZED_IMAGE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB binary hard target
export const TARGET_OPTIMIZED_IMAGE_BYTES = 1.0 * 1024 * 1024; // 1.0 MB soft target
export const SKIP_COMPRESS_MAX_BYTES = 350 * 1024; // Skip re-encode if <= 350 KB & optimal
export const MAX_IMAGE_DIMENSION = 1920; // Longest side max (1600-1920 px range)
export const FALLBACK_IMAGE_DIMENSION = 1600;
export const WEBP_QUALITY = 0.82;
export const WEBP_FALLBACK_QUALITY = 0.78;
export const JPEG_QUALITY = 0.84;
export const JPEG_FALLBACK_QUALITY = 0.78;
export const SAFE_TOUR_PAYLOAD_BYTES = 15 * 1024 * 1024; // 15 MB safe target
export const SERVER_MAX_PAYLOAD_BYTES = 20 * 1024 * 1024; // 20 MB backend limit

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

export const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
  '.gif',
]);

export interface ImageValidationResult {
  valid: boolean;
  error?: string;
}

export interface OptimizedImageResult {
  dataUrl: string;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  originalBytes: number;
  optimizedBytes: number;
  wasSkipped: boolean;
  savingsPercent: number;
  fileName: string;
}

export interface GalleryPhotoMeta {
  url: string;
  fileName: string;
  originalBytes: number;
  optimizedBytes: number;
  width: number;
  height: number;
  mimeType: string;
  wasSkipped: boolean;
  savingsPercent: number;
  uploadedToServer: boolean;
  storageMode?: string;
}

export interface UploadedImageResult {
  url: string;
  originalBytes: number;
  storageMode?: string;
  permanent?: boolean;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function estimateBase64DecodedBytes(dataUrl: string): number {
  if (!dataUrl || !dataUrl.startsWith('data:')) return 0;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const base64 = dataUrl.slice(commaIdx + 1).trim();
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export function estimateJsonPayloadBytes(payload: unknown): number {
  try {
    const json = JSON.stringify(payload);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(json).length;
    }
    return json.length;
  } catch {
    return 0;
  }
}

export function getFileExtension(fileName: string): string {
  const clean = (fileName || '').trim().toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx === -1) return '';
  return clean.slice(dotIdx);
}

export function validateImageFile(file: File): ImageValidationResult {
  if (!file) {
    return { valid: false, error: 'File tidak ditemukan.' };
  }
  if (file.size <= 0) {
    return { valid: false, error: `"${file.name}" kosong (0 B) dan tidak dapat diproses.` };
  }
  if (file.size > MAX_ORIGINAL_FILE_BYTES) {
    return {
      valid: false,
      error: `"${file.name}" (${formatBytes(file.size)}) melebihi batas ukuran file asli maksimal ${formatBytes(MAX_ORIGINAL_FILE_BYTES)}.`,
    };
  }

  const mime = (file.type || '').toLowerCase().trim();
  const ext = getFileExtension(file.name);

  if (mime === 'image/svg+xml' || ext === '.svg') {
    return {
      valid: false,
      error: `"${file.name}" berformat SVG tidak didukung untuk galeri foto paket tour. Gunakan JPG, PNG, WebP, atau AVIF.`,
    };
  }

  const mimeValid = mime ? ALLOWED_IMAGE_MIME_TYPES.has(mime) : false;
  const extValid = ext ? ALLOWED_IMAGE_EXTENSIONS.has(ext) : false;

  if (!mimeValid && !extValid) {
    return {
      valid: false,
      error: `"${file.name}" bukan format gambar yang didukung. Gunakan JPG, PNG, WebP, AVIF, atau GIF.`,
    };
  }
  if (mime && !mimeValid) {
    return {
      valid: false,
      error: `"${file.name}" memiliki tipe MIME tidak valid (${mime}). Gunakan JPG, PNG, WebP, AVIF, atau GIF.`,
    };
  }
  if (ext && !extValid) {
    return {
      valid: false,
      error: `"${file.name}" memiliki ekstensi tidak didukung (${ext}). Gunakan .jpg, .jpeg, .png, .webp, .avif, atau .gif.`,
    };
  }

  return { valid: true };
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca hasil gambar sebagai data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

interface DecodedImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageFile(file: File): Promise<DecodedImageSource> {
  // Prefer createImageBitmap with EXIF orientation honored automatically
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      if (bitmap.width <= 0 || bitmap.height <= 0) {
        bitmap.close();
        throw new Error('Dimensi gambar tidak valid.');
      }
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {}
        },
      };
    } catch {
      // Fall through to HTMLImageElement loader for older browsers / edge codecs
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`File "${file.name}" rusak atau tidak dapat dibaca sebagai gambar.`));
      el.src = objectUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w <= 0 || h <= 0) {
      URL.revokeObjectURL(objectUrl);
      throw new Error(`Dimensi gambar "${file.name}" tidak valid.`);
    }
    return {
      source: img,
      width: w,
      height: h,
      cleanup: () => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      },
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function computeTargetDimensions(width: number, height: number, maxDim: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxDim) {
    return { width, height };
  }
  const scale = maxDim / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function renderToCanvas(source: CanvasImageSource, width: number, height: number, fillWhite: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser tidak mendukung Canvas 2D untuk optimasi gambar.');
  }
  if (fillWhite) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

async function encodeWithFallback(
  source: CanvasImageSource,
  origWidth: number,
  origHeight: number,
  maxDim: number,
  webpQuality: number,
  jpegQuality: number
): Promise<{ blob: Blob; width: number; height: number; mimeType: string; extension: string }> {
  const target = computeTargetDimensions(origWidth, origHeight, maxDim);
  const canvas = renderToCanvas(source, target.width, target.height, false);

  // Primary: WebP
  const webpBlob = await canvasToBlob(canvas, 'image/webp', webpQuality);
  if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0) {
    return {
      blob: webpBlob,
      width: target.width,
      height: target.height,
      mimeType: 'image/webp',
      extension: 'webp',
    };
  }

  // Fallback: JPEG (fill white background to avoid black transparency from PNG)
  const jpegCanvas = renderToCanvas(source, target.width, target.height, true);
  const jpegBlob = await canvasToBlob(jpegCanvas, 'image/jpeg', jpegQuality);
  if (jpegBlob && jpegBlob.size > 0) {
    return {
      blob: jpegBlob,
      width: target.width,
      height: target.height,
      mimeType: 'image/jpeg',
      extension: 'jpg',
    };
  }

  throw new Error('Gagal mengompresi gambar di browser.');
}

function buildOptimizedFileName(originalName: string, extension: string): string {
  const base = (originalName || 'photo').replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48) || 'photo';
  return `${base}.${extension}`;
}

export async function optimizeImageFile(file: File): Promise<OptimizedImageResult> {
  const validation = validateImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'File gambar tidak valid.');
  }

  const normalizedMime = (file.type || '').toLowerCase() === 'image/jpg' ? 'image/jpeg' : (file.type || '').toLowerCase();
  const decoded = await decodeImageFile(file);

  try {
    const origW = decoded.width;
    const origH = decoded.height;
    const longest = Math.max(origW, origH);
    const isAlreadyWebpOrJpeg = normalizedMime === 'image/webp' || normalizedMime === 'image/jpeg';

    // Smart skip: do not re-compress already small & optimal WebP/JPEG files
    if (isAlreadyWebpOrJpeg && longest <= MAX_IMAGE_DIMENSION && file.size <= SKIP_COMPRESS_MAX_BYTES) {
      const dataUrl = await readBlobAsDataUrl(file);
      const ext = normalizedMime === 'image/webp' ? 'webp' : 'jpg';
      return {
        dataUrl,
        mimeType: normalizedMime,
        extension: ext,
        width: origW,
        height: origH,
        originalWidth: origW,
        originalHeight: origH,
        originalBytes: file.size,
        optimizedBytes: file.size,
        wasSkipped: true,
        savingsPercent: 0,
        fileName: file.name,
      };
    }

    // Pass 1: Max 1920px, WebP q82 (or JPEG q84 fallback)
    let encoded = await encodeWithFallback(
      decoded.source,
      origW,
      origH,
      MAX_IMAGE_DIMENSION,
      WEBP_QUALITY,
      JPEG_QUALITY
    );

    // Pass 2: If still larger than 1.2 MB, gently step down to max 1600px, q78
    if (encoded.blob.size > 1.2 * 1024 * 1024) {
      const secondPass = await encodeWithFallback(
        decoded.source,
        origW,
        origH,
        FALLBACK_IMAGE_DIMENSION,
        WEBP_FALLBACK_QUALITY,
        JPEG_FALLBACK_QUALITY
      );
      if (secondPass.blob.size < encoded.blob.size) {
        encoded = secondPass;
      }
    }

    // Avoid keeping a re-encoded result that bloated beyond the original optimal file
    if (
      isAlreadyWebpOrJpeg &&
      longest <= MAX_IMAGE_DIMENSION &&
      file.size <= MAX_OPTIMIZED_IMAGE_BYTES &&
      encoded.blob.size >= file.size
    ) {
      const dataUrl = await readBlobAsDataUrl(file);
      const ext = normalizedMime === 'image/webp' ? 'webp' : 'jpg';
      return {
        dataUrl,
        mimeType: normalizedMime,
        extension: ext,
        width: origW,
        height: origH,
        originalWidth: origW,
        originalHeight: origH,
        originalBytes: file.size,
        optimizedBytes: file.size,
        wasSkipped: true,
        savingsPercent: 0,
        fileName: file.name,
      };
    }

    const dataUrl = await readBlobAsDataUrl(encoded.blob);
    const savingsPercent =
      file.size > 0 ? Math.max(0, Math.round(((file.size - encoded.blob.size) / file.size) * 100)) : 0;

    return {
      dataUrl,
      mimeType: encoded.mimeType,
      extension: encoded.extension,
      width: encoded.width,
      height: encoded.height,
      originalWidth: origW,
      originalHeight: origH,
      originalBytes: file.size,
      optimizedBytes: encoded.blob.size,
      wasSkipped: false,
      savingsPercent,
      fileName: buildOptimizedFileName(file.name, encoded.extension),
    };
  } finally {
    decoded.cleanup();
  }
}

export async function uploadOptimizedImageToServer(
  optimized: OptimizedImageResult,
  prefix: string = 'tour-gallery'
): Promise<UploadedImageResult> {
  const res = await fetch('/api/admin/media/upload', {
    method: 'POST',
    headers: getAdminHeaders(),
    credentials: 'same-origin',
    body: JSON.stringify({
      dataUrl: optimized.dataUrl,
      prefix,
      fileName: optimized.fileName,
    }),
  });

  const data = await handleAdminResponse<UploadedImageResult>(
    res,
    `Gagal mengunggah foto "${optimized.fileName}" ke penyimpanan server.`
  );

  if (!data || !data.url) {
    throw new Error(`Server tidak mengembalikan URL untuk foto "${optimized.fileName}".`);
  }
  return data;
}
