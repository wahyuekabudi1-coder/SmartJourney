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

export const MAX_TOUR_GALLERY_IMAGES = 10; // Total foto maksimal per paket (1 cover + 9 foto galeri)
export const MAX_ORIGINAL_FILE_BYTES = 20 * 1024 * 1024; // 20 MB batas file sumber asli (kamera HP)
export const SERVER_MAX_SINGLE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB batas keras hasil akhir upload ke server
export const MAX_OPTIMIZED_IMAGE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB target optimasi ideal
export const TARGET_OPTIMIZED_IMAGE_BYTES = 1.0 * 1024 * 1024; // 1.0 MB target lunak
export const SKIP_COMPRESS_MAX_BYTES = 350 * 1024; // Lewati kompresi ulang bila <= 350 KB & optimal
export const MAX_IMAGE_DIMENSION = 1920; // Sisi terpanjang maksimal (tanpa upscale)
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
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
]);

export const HEIC_MIME_TYPES = new Set([
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
]);

export const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
  '.gif',
  '.heic',
  '.heif',
]);

export type OptimizeStage = 'converting-heic' | 'optimizing';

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
  optimizedBytes?: number;
  format?: string;
  fileName?: string;
  storageMode?: 'vercel-blob' | 'local-disk' | 'unconfigured-serverless' | string;
  permanent?: boolean;
}

export interface MediaStorageStatusInfo {
  mode: 'vercel-blob' | 'local-disk' | 'unconfigured-serverless';
  permanent: boolean;
  tokenConfigured: boolean;
  maxGalleryItems: number;
  maxSingleUploadBytes: number;
  allowedFormats: string[];
  localWritable: boolean;
}

export function isTemporaryOrUnsafeUrl(rawUrl: string): boolean {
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

export function isPermanentImageUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || isTemporaryOrUnsafeUrl(trimmed)) return false;
  if (trimmed.startsWith('data:')) return false;
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function hasTemporaryBlobUrls(urls: (string | null | undefined)[]): boolean {
  return urls.some((u) => typeof u === 'string' && isTemporaryOrUnsafeUrl(u));
}

/**
 * Normalizes cover + gallery into a single deduplicated list where index 0 is the cover.
 * Never double-counts cover against gallery.
 */
export function normalizeGalleryWithCover(
  gallery?: (string | null | undefined)[] | null,
  cover?: string | null
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (val?: string | null) => {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  if (Array.isArray(gallery)) {
    for (const item of gallery) {
      add(item);
    }
  }

  const cleanCover = typeof cover === 'string' ? cover.trim() : '';
  if (cleanCover && !seen.has(cleanCover)) {
    result.unshift(cleanCover);
  }
  return result;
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

export function isHeicFileNameOrMime(file: File): boolean {
  const mime = (file?.type || '').toLowerCase().trim();
  const ext = getFileExtension(file?.name || '');
  return HEIC_MIME_TYPES.has(mime) || ext === '.heic' || ext === '.heif';
}

/**
 * Detects HEIC/HEIF reliably via MIME, extension, and ISO BMFF ftyp brand header.
 * Explicitly excludes AVIF/AVIS so AVIF files sharing the mif1 container are never misclassified.
 */
export async function detectHeicFile(file: File): Promise<boolean> {
  const mime = (file?.type || '').toLowerCase().trim();
  const ext = getFileExtension(file?.name || '');
  if (mime === 'image/avif' || ext === '.avif') return false;
  if (HEIC_MIME_TYPES.has(mime) || ext === '.heic' || ext === '.heif') return true;

  if (file.size >= 16) {
    try {
      const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      const boxType = String.fromCharCode(header[4], header[5], header[6], header[7]);
      if (boxType === 'ftyp') {
        const majorBrand = String.fromCharCode(header[8], header[9], header[10], header[11])
          .replace(/\0/g, ' ')
          .trim()
          .toLowerCase();
        if (majorBrand === 'avif' || majorBrand === 'avis') return false;
        if (
          majorBrand === 'heic' ||
          majorBrand === 'heix' ||
          majorBrand === 'hevc' ||
          majorBrand === 'hevx' ||
          majorBrand === 'heis' ||
          majorBrand === 'heim' ||
          majorBrand === 'hevm' ||
          majorBrand === 'hevs'
        ) {
          return true;
        }
        // mif1/msf1 are shared between HEIF and AVIF; treat as HEIF only if MIME/ext isn't another supported image
        if (
          (majorBrand === 'mif1' || majorBrand === 'msf1') &&
          !ALLOWED_IMAGE_EXTENSIONS.has(ext) &&
          !ALLOWED_IMAGE_MIME_TYPES.has(mime)
        ) {
          return true;
        }
      }
    } catch {
      // Ignore header read error and fall back to extension/MIME result
    }
  }
  return false;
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

  const rawMime = (file.type || '').toLowerCase().trim();
  // Some mobile browsers send application/octet-stream or empty MIME for .heic/.heif
  const mime = rawMime === 'application/octet-stream' ? '' : rawMime;
  const ext = getFileExtension(file.name);

  if (mime === 'image/svg+xml' || ext === '.svg') {
    return {
      valid: false,
      error: `"${file.name}" berformat SVG tidak didukung untuk galeri foto paket tour. Gunakan JPG, PNG, WebP, AVIF, GIF, atau HEIC/HEIF.`,
    };
  }

  const mimeValid = mime ? ALLOWED_IMAGE_MIME_TYPES.has(mime) : false;
  const extValid = ext ? ALLOWED_IMAGE_EXTENSIONS.has(ext) : false;

  if (!mimeValid && !extValid) {
    return {
      valid: false,
      error: `"${file.name}" bukan format gambar yang didukung. Gunakan JPG, PNG, WebP, AVIF, GIF, atau HEIC/HEIF.`,
    };
  }
  if (mime && !mimeValid) {
    return {
      valid: false,
      error: `"${file.name}" memiliki tipe MIME tidak valid (${mime}). Gunakan JPG, PNG, WebP, AVIF, GIF, atau HEIC/HEIF.`,
    };
  }
  if (ext && !extValid) {
    return {
      valid: false,
      error: `"${file.name}" memiliki ekstensi tidak didukung (${ext}). Gunakan .jpg, .jpeg, .png, .webp, .avif, .gif, .heic, atau .heif.`,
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

async function decodeHeicWithLibrary(file: File): Promise<DecodedImageSource> {
  try {
    const { heicTo } = await import('heic-to');
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await heicTo({ blob: file, type: 'bitmap' });
        if (bitmap.width > 0 && bitmap.height > 0) {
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
        }
        bitmap.close();
      } catch {
        // Fall through to JPEG Blob output if bitmap transfer is unsupported
      }
    }

    const jpegBlob = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 });
    if (!jpegBlob || jpegBlob.size <= 0) {
      throw new Error('Hasil konversi HEIC kosong.');
    }
    const convertedFile = new File([jpegBlob], file.name.replace(/\.(heic|heif)$/i, '.jpg'), {
      type: 'image/jpeg',
    });
    return await decodeViaHtmlImage(convertedFile);
  } catch (err: any) {
    const reason = err?.message ? ` (${err.message})` : '';
    throw new Error(
      `Gagal mengonversi foto HEIC/HEIF "${file.name}" di browser${reason}. Pastikan file tidak rusak atau simpan ulang sebagai JPG/WebP.`
    );
  }
}

async function decodeViaHtmlImage(file: File | Blob): Promise<DecodedImageSource> {
  const objectUrl = URL.createObjectURL(file);
  const name = file instanceof File ? file.name : 'gambar';
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`File "${name}" rusak atau tidak dapat dibaca sebagai gambar.`));
      el.src = objectUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w <= 0 || h <= 0) {
      URL.revokeObjectURL(objectUrl);
      throw new Error(`Dimensi gambar "${name}" tidak valid.`);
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

async function decodeImageFile(
  file: File,
  isHeic: boolean,
  onStage?: (stage: OptimizeStage) => void
): Promise<DecodedImageSource> {
  // Prefer native createImageBitmap with EXIF orientation honored automatically
  // (Handles JPG/PNG/WebP/AVIF/GIF everywhere, and native HEIC on iOS/macOS Safari without WASM overhead!)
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
      // Fall through: HEIC decoder on non-Safari browsers, or HTMLImageElement fallback
    }
  }

  if (isHeic) {
    onStage?.('converting-heic');
    return await decodeHeicWithLibrary(file);
  }

  return await decodeViaHtmlImage(file);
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

export async function optimizeImageFile(
  file: File,
  onStage?: (stage: OptimizeStage) => void
): Promise<OptimizedImageResult> {
  const validation = validateImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'File gambar tidak valid.');
  }

  const isHeic = await detectHeicFile(file);
  if (isHeic) {
    onStage?.('converting-heic');
  } else {
    onStage?.('optimizing');
  }

  const normalizedMime = (file.type || '').toLowerCase() === 'image/jpg' ? 'image/jpeg' : (file.type || '').toLowerCase();
  const decoded = await decodeImageFile(file, isHeic, onStage);

  try {
    onStage?.('optimizing');
    const origW = decoded.width;
    const origH = decoded.height;
    const longest = Math.max(origW, origH);
    const isAlreadyWebpOrJpeg = !isHeic && (normalizedMime === 'image/webp' || normalizedMime === 'image/jpeg');

    // Smart skip: do not re-compress already small & optimal WebP/JPEG files (always convert HEIC!)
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

    // Progressive compression ladder (never upscales small images)
    const passes: Array<{ maxDim: number; webpQ: number; jpegQ: number; triggerAbove: number }> = [
      { maxDim: MAX_IMAGE_DIMENSION, webpQ: WEBP_QUALITY, jpegQ: JPEG_QUALITY, triggerAbove: 0 },
      { maxDim: FALLBACK_IMAGE_DIMENSION, webpQ: WEBP_FALLBACK_QUALITY, jpegQ: JPEG_FALLBACK_QUALITY, triggerAbove: 1.2 * 1024 * 1024 },
      { maxDim: 1440, webpQ: 0.72, jpegQ: 0.74, triggerAbove: 3.0 * 1024 * 1024 },
      { maxDim: 1280, webpQ: 0.65, jpegQ: 0.66, triggerAbove: 4.5 * 1024 * 1024 },
    ];

    let encoded = await encodeWithFallback(
      decoded.source,
      origW,
      origH,
      passes[0].maxDim,
      passes[0].webpQ,
      passes[0].jpegQ
    );

    for (let i = 1; i < passes.length; i++) {
      if (encoded.blob.size <= passes[i].triggerAbove) break;
      const candidate = await encodeWithFallback(
        decoded.source,
        origW,
        origH,
        passes[i].maxDim,
        passes[i].webpQ,
        passes[i].jpegQ
      );
      if (candidate.blob.size < encoded.blob.size) {
        encoded = candidate;
      }
    }

    // Avoid keeping a re-encoded result that bloated beyond an already-optimal WebP/JPEG under 1.5 MB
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

    // Hard final guard before upload: never send > 5 MB final image to server
    if (encoded.blob.size > SERVER_MAX_SINGLE_UPLOAD_BYTES) {
      throw new Error(
        `Foto "${file.name}" tetap melebihi batas upload server ${formatBytes(SERVER_MAX_SINGLE_UPLOAD_BYTES)} setelah kompresi (${formatBytes(encoded.blob.size)}). Gunakan foto dengan resolusi lebih kecil.`
      );
    }

    if (encoded.mimeType !== 'image/webp' && encoded.mimeType !== 'image/jpeg') {
      throw new Error(`Hasil konversi "${file.name}" tidak valid (${encoded.mimeType}).`);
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
  if (optimized.optimizedBytes > SERVER_MAX_SINGLE_UPLOAD_BYTES) {
    throw new Error(
      `Foto "${optimized.fileName}" (${formatBytes(optimized.optimizedBytes)}) melebihi batas upload server ${formatBytes(SERVER_MAX_SINGLE_UPLOAD_BYTES)}.`
    );
  }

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

  if (!data || !data.url || !isPermanentImageUrl(data.url)) {
    throw new Error(`Server tidak mengembalikan URL permanen yang valid untuk foto "${optimized.fileName}".`);
  }
  return data;
}

export async function fetchMediaStorageStatus(): Promise<MediaStorageStatusInfo | null> {
  try {
    const res = await fetch('/api/admin/media/status', {
      method: 'GET',
      headers: getAdminHeaders(),
      credentials: 'same-origin',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as MediaStorageStatusInfo;
    if (!data || !data.mode) return null;
    return data;
  } catch {
    return null;
  }
}
