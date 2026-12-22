import fs from 'fs';
import path from 'path';
import os from 'os';
import assert from 'assert';
import { execFileSync } from 'child_process';
import sharp from 'sharp';
import { chromium } from 'playwright';
import {
  MAX_GALLERY_ITEMS,
  MAX_SINGLE_UPLOAD_BYTES,
  isValidPermanentImageUrl,
  normalizeAndValidateGalleryUrls,
  sanitizeAndPersistImageWithMeta,
  validateImageBuffer,
} from '../server/utils/mediaStorage';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sj-upload-polish-'));
const UPLOADS_DIR = path.resolve(process.cwd(), 'public', 'uploads');
const createdUploadFiles: string[] = [];

function trackUpload(url: string) {
  if (url.startsWith('/uploads/')) {
    const full = path.resolve(UPLOADS_DIR, url.replace('/uploads/', ''));
    if (full.startsWith(UPLOADS_DIR + path.sep)) createdUploadFiles.push(full);
  }
}

async function generateNoisyBuffer(width: number, height: number, channels: 3 | 4): Promise<Buffer> {
  const size = width * height * channels;
  const buf = Buffer.allocUnsafe(size);
  // Fast xorshift32 pseudo-random photographic-like noise so JPEG/PNG genuinely exceed 5 MB
  let seed = 0x12345678 ^ width ^ (height << 8);
  for (let i = 0; i < size; i += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const v = seed >>> 0;
    buf[i] = v & 0xff;
    if (i + 1 < size) buf[i + 1] = (v >>> 8) & 0xff;
    if (i + 2 < size) buf[i + 2] = (v >>> 16) & 0xff;
    if (i + 3 < size) buf[i + 3] = channels === 4 ? 255 : (v >>> 24) & 0xff;
  }
  return buf;
}

async function waitForDevServer(url: string): Promise<void> {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error(`Dev server not reachable at ${url}`);
}

async function main() {
  console.log('=== SMART JOURNEY UPLOAD POLISH REAL BROWSER + SERVER VERIFICATION ===');

  // 1. Create real >5MB JPG
  const rawJpgBuf = await generateNoisyBuffer(3000, 2000, 3);
  const largeJpgPath = path.join(TMP_DIR, 'large-photo.jpg');
  await sharp(rawJpgBuf, { raw: { width: 3000, height: 2000, channels: 3 } })
    .jpeg({ quality: 98, chromaSubsampling: '4:4:4' })
    .toFile(largeJpgPath);
  const largeJpgSize = fs.statSync(largeJpgPath).size;
  assert.ok(largeJpgSize > 5 * 1024 * 1024, `Expected large JPG > 5MB, got ${largeJpgSize}`);
  console.log(`[Fixture] large-photo.jpg: ${(largeJpgSize / (1024 * 1024)).toFixed(2)} MB (3000x2000)`);

  // 2. Create real >5MB PNG
  const rawPngBuf = await generateNoisyBuffer(1800, 1400, 4);
  const largePngPath = path.join(TMP_DIR, 'large-photo.png');
  await sharp(rawPngBuf, { raw: { width: 1800, height: 1400, channels: 4 } })
    .png({ compressionLevel: 1 })
    .toFile(largePngPath);
  const largePngSize = fs.statSync(largePngPath).size;
  assert.ok(largePngSize > 5 * 1024 * 1024, `Expected large PNG > 5MB, got ${largePngSize}`);
  console.log(`[Fixture] large-photo.png: ${(largePngSize / (1024 * 1024)).toFixed(2)} MB (1800x1400)`);

  // 3. Create real HEIC via ImageMagick libheif (NOT a mock!)
  const heicSourceJpg = path.join(TMP_DIR, 'heic-src.jpg');
  await sharp({
    create: { width: 1200, height: 800, channels: 3, background: { r: 49, g: 91, b: 79 } },
  })
    .jpeg({ quality: 90 })
    .toFile(heicSourceJpg);

  const realHeicPath = path.join(TMP_DIR, 'real-sample.heic');
  let heicFixtureReady = false;
  let heicFixtureError = '';
  try {
    execFileSync('convert', [heicSourceJpg, '-quality', '85', realHeicPath], { stdio: 'pipe' });
    const heicBytes = fs.readFileSync(realHeicPath);
    const ftyp = heicBytes.subarray(4, 8).toString('ascii');
    const brand = heicBytes.subarray(8, 12).toString('ascii');
    if (heicBytes.length > 100 && ftyp === 'ftyp') {
      heicFixtureReady = true;
      console.log(`[Fixture] real-sample.heic: ${(heicBytes.length / 1024).toFixed(1)} KB (ftyp="${ftyp}", brand="${brand}")`);
    } else {
      heicFixtureError = `Unexpected header ftyp=${ftyp}, brand=${brand}, size=${heicBytes.length}`;
    }
  } catch (e: any) {
    heicFixtureError = e?.stderr?.toString() || e?.message || 'convert failed';
    console.log(`[Fixture] Could not encode real HEIC via ImageMagick: ${heicFixtureError}`);
  }

  // 4. Create additional mixed-format fixtures (total 10 unique photos!)
  const tinyPngPath = path.join(TMP_DIR, 'tiny-400x300.png');
  await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 245, g: 210, b: 100 } } })
    .png()
    .toFile(tinyPngPath);

  const portraitJpgPath = path.join(TMP_DIR, 'portrait-exif.jpg');
  await sharp({ create: { width: 1400, height: 900, channels: 3, background: { r: 60, g: 130, b: 170 } } })
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 88 })
    .toFile(portraitJpgPath);

  const webpPath = path.join(TMP_DIR, 'sample.webp');
  await sharp({ create: { width: 1280, height: 720, channels: 3, background: { r: 100, g: 150, b: 110 } } })
    .webp({ quality: 82 })
    .toFile(webpPath);

  const gifPath = path.join(TMP_DIR, 'sample.gif');
  await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 200, g: 100, b: 90 } } })
    .gif()
    .toFile(gifPath);

  const avifPath = path.join(TMP_DIR, 'sample.avif');
  await sharp({ create: { width: 960, height: 640, channels: 3, background: { r: 120, g: 100, b: 180 } } })
    .avif({ quality: 75 })
    .toFile(avifPath);

  const squarePngPath = path.join(TMP_DIR, 'square.png');
  await sharp({ create: { width: 1000, height: 1000, channels: 3, background: { r: 30, g: 120, b: 120 } } })
    .png()
    .toFile(squarePngPath);

  const extraJpgPath = path.join(TMP_DIR, 'extra-wide.jpg');
  await sharp({ create: { width: 2560, height: 1080, channels: 3, background: { r: 80, g: 100, b: 140 } } })
    .jpeg({ quality: 90 })
    .toFile(extraJpgPath);

  // If HEIC fixture exists, include it in the 10-photo mixed batch; else add one more JPEG
  const fallback10thPath = path.join(TMP_DIR, 'tenth-fallback.jpg');
  await sharp({ create: { width: 1600, height: 1200, channels: 3, background: { r: 150, g: 110, b: 70 } } })
    .jpeg({ quality: 88 })
    .toFile(fallback10thPath);

  // Server must reject raw HEIC directly!
  if (heicFixtureReady) {
    const rawHeicBuf = fs.readFileSync(realHeicPath);
    const serverHeicCheck = validateImageBuffer(rawHeicBuf, 'heic');
    assert.strictEqual(serverHeicCheck.valid, false, 'Server must reject raw HEIC');
    const serverSpoofCheck = validateImageBuffer(rawHeicBuf, 'avif');
    assert.strictEqual(serverSpoofCheck.valid, false, 'Server must reject raw HEIC spoofed as AVIF');
    console.log('[Server Security] Raw HEIC & AVIF-spoofed HEIC strictly rejected PASS');
  } else {
    // Still test synthetic ftyp heic/mif1 header rejection
    const fakeMif = Buffer.alloc(32, 0);
    fakeMif.write('ftyp', 4, 'ascii');
    fakeMif.write('mif1', 8, 'ascii');
    fakeMif.write('heic', 16, 'ascii');
    assert.strictEqual(validateImageBuffer(fakeMif, 'avif').valid, false, 'Server must reject mif1+heic spoofed as avif');
    console.log('[Server Security] Synthetic mif1+heic header spoof strictly rejected PASS');
  }

  // 5. Launch real headless Chromium and run actual browser imageOptimizer.ts!
  const baseUrl = 'http://127.0.0.1:3000';
  await waitForDevServer(baseUrl);
  const preinstalledChrome = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
  const browser = await chromium.launch({
    headless: true,
    ...(fs.existsSync(preinstalledChrome) ? { executablePath: preinstalledChrome } : {}),
  });
  try {
    const page = await browser.newPage();
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    const mixedSpecs: Array<{ filePath: string; name: string; mime: string }> = [
      { filePath: largeJpgPath, name: 'large-photo.jpg', mime: 'image/jpeg' },
      { filePath: largePngPath, name: 'large-photo.png', mime: 'image/png' },
      heicFixtureReady
        ? { filePath: realHeicPath, name: 'real-sample.heic', mime: 'image/heic' }
        : { filePath: fallback10thPath, name: 'tenth-fallback.jpg', mime: 'image/jpeg' },
      { filePath: tinyPngPath, name: 'tiny-400x300.png', mime: 'image/png' },
      { filePath: portraitJpgPath, name: 'portrait-exif.jpg', mime: 'image/jpeg' },
      { filePath: webpPath, name: 'sample.webp', mime: 'image/webp' },
      { filePath: gifPath, name: 'sample.gif', mime: 'image/gif' },
      { filePath: avifPath, name: 'sample.avif', mime: 'image/avif' },
      { filePath: squarePngPath, name: 'square.png', mime: 'image/png' },
      { filePath: extraJpgPath, name: 'extra-wide.jpg', mime: 'image/jpeg' },
    ];

    const savedUrls: string[] = [];

    for (let i = 0; i < mixedSpecs.length; i++) {
      const spec = mixedSpecs[i];
      const base64 = fs.readFileSync(spec.filePath).toString('base64');
      const result = await page.evaluate(
        async ({ b64, name, mime, modPath }) => {
          const mod: any = await import(/* @vite-ignore */ modPath);
          const binary = atob(b64);
          const bytes = new Uint8Array(binary.length);
          for (let j = 0; j < binary.length; j++) bytes[j] = binary.charCodeAt(j);
          const file = new File([bytes], name, { type: mime });
          const validation = mod.validateImageFile(file);
          if (!validation.valid) {
            return { ok: false, error: validation.error, stageLog: [] as string[] };
          }
          const isHeic = await mod.detectHeicFile(file);
          const stageLog: string[] = [];
          try {
            const optimized = await mod.optimizeImageFile(file, (st: string) => stageLog.push(st));
            return {
              ok: true,
              isHeic,
              stageLog,
              mimeType: optimized.mimeType,
              width: optimized.width,
              height: optimized.height,
              originalWidth: optimized.originalWidth,
              originalHeight: optimized.originalHeight,
              originalBytes: optimized.originalBytes,
              optimizedBytes: optimized.optimizedBytes,
              wasSkipped: optimized.wasSkipped,
              dataUrl: optimized.dataUrl,
            };
          } catch (err: any) {
            return {
              ok: false,
              isHeic,
              stageLog,
              error: err?.message || String(err),
            };
          }
        },
        { b64: base64, name: spec.name, mime: spec.mime, modPath: '/src/utils/imageOptimizer.ts' }
      );

      if (!result.ok) {
        throw new Error(`Browser optimize failed for ${spec.name}: ${result.error}`);
      }

      assert.ok(
        result.optimizedBytes <= MAX_SINGLE_UPLOAD_BYTES,
        `${spec.name} optimized size ${result.optimizedBytes} exceeds 5 MB`
      );
      assert.ok(
        result.mimeType === 'image/webp' || result.mimeType === 'image/jpeg',
        `${spec.name} output mime ${result.mimeType} must be webp or jpeg`
      );

      // No upscale check for tiny 400x300 PNG
      if (spec.name === 'tiny-400x300.png') {
        assert.strictEqual(result.width, 400, 'Small image width must not upscale');
        assert.strictEqual(result.height, 300, 'Small image height must not upscale');
      }

      // Max dimension check
      assert.ok(result.width <= 1920 && result.height <= 1920, `${spec.name} exceeded 1920px`);

      // Persist via real backend mediaStorage pipeline
      const persisted = await sanitizeAndPersistImageWithMeta(result.dataUrl, 'verify-polish');
      trackUpload(persisted.url);
      assert.ok(isValidPermanentImageUrl(persisted.url), `Expected permanent URL for ${spec.name}`);
      savedUrls.push(persisted.url);

      // Confirm HTTP serving back on port 3000 (simulates reload fetch)
      const imgRes = await fetch(`${baseUrl}${persisted.url}`);
      assert.strictEqual(imgRes.status, 200, `Expected HTTP 200 reloading ${persisted.url}`);

      console.log(
        `[${i + 1}/10] PASS ${spec.name} (heic=${result.isHeic}, stages=${result.stageLog.join('->')}): ` +
          `${(result.originalBytes / 1024).toFixed(1)} KB -> ${(result.optimizedBytes / 1024).toFixed(1)} KB ` +
          `(${result.originalWidth}x${result.originalHeight} -> ${result.width}x${result.height}, ${result.mimeType}) => ${persisted.url}`
      );
    }

    // Check unified gallery normalization for all 10 photos
    const normalized = normalizeAndValidateGalleryUrls(savedUrls, savedUrls[0]);
    assert.ok(normalized.valid && normalized.gallery.length === MAX_GALLERY_ITEMS && normalized.cover === savedUrls[0]);
    console.log(`[Batch 10] PASS — 10/10 unique URLs normalized, cover===gallery[0], all served HTTP 200`);

    // Corrupt HEIC & >20MB rejection tests inside browser
    const negativeBrowser = await page.evaluate(async (modPath) => {
      const mod: any = await import(/* @vite-ignore */ modPath);
      const over20 = new File([new Uint8Array(21 * 1024 * 1024)], 'huge-21mb.jpg', { type: 'image/jpeg' });
      const overCheck = mod.validateImageFile(over20);

      const corruptHeic = new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99, 1, 2, 3, 4])], 'broken.heic', {
        type: 'image/heic',
      });
      let corruptHeicError = '';
      try {
        await mod.optimizeImageFile(corruptHeic);
      } catch (e: any) {
        corruptHeicError = e?.message || String(e);
      }
      return { over20Valid: overCheck.valid, over20Error: overCheck.error, corruptHeicError };
    }, '/src/utils/imageOptimizer.ts');

    assert.strictEqual(negativeBrowser.over20Valid, false, 'File > 20 MB must be rejected in browser');
    assert.ok(
      negativeBrowser.corruptHeicError.toLowerCase().includes('heic'),
      `Corrupt HEIC must return clear HEIC error, got: ${negativeBrowser.corruptHeicError}`
    );
    console.log(`[Browser Negative] >20MB rejected & corrupt HEIC error clear PASS: "${negativeBrowser.corruptHeicError}"`);

    console.log(
      heicFixtureReady
        ? '=== ALL CHECKS PASSED (including REAL ImageMagick libheif HEIC decode via heic-to in Chromium!) ==='
        : `=== ALL CHECKS PASSED (note: real HEIC encode unavailable: ${heicFixtureError}) ===`
    );
  } finally {
    await browser.close();
  }
}

main()
  .catch((err) => {
    console.error('POLISH VERIFICATION FAILED:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    let cleanedUploads = 0;
    for (const f of createdUploadFiles) {
      try {
        if (fs.existsSync(f)) {
          fs.unlinkSync(f);
          cleanedUploads++;
        }
      } catch {}
    }
    try {
      fs.rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {}
    console.log(`[Cleanup] Removed ${cleanedUploads} temp uploads from public/uploads/ and temp fixtures.`);
  });
