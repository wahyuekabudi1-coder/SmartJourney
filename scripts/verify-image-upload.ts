import fs from 'fs';
import path from 'path';
import assert from 'assert';
import sharp from 'sharp';
import {
  MAX_GALLERY_ITEMS,
  MAX_SINGLE_UPLOAD_BYTES,
  getMediaStorageStatus,
  isValidPermanentImageUrl,
  normalizeAndValidateGalleryUrls,
  sanitizeAndPersistImageWithMeta,
  sanitizeAndPersistImages,
  validateImageBuffer,
} from '../server/utils/mediaStorage';

const UPLOADS_DIR = path.resolve(process.cwd(), 'public', 'uploads');
const createdFiles: string[] = [];

function trackCreated(url: string) {
  if (url.startsWith('/uploads/')) {
    const fileName = url.replace('/uploads/', '');
    const full = path.resolve(UPLOADS_DIR, fileName);
    if (full.startsWith(UPLOADS_DIR + path.sep)) {
      createdFiles.push(full);
    }
  }
}

async function makeTestImageDataUrl(
  width: number,
  height: number,
  format: 'jpeg' | 'png' | 'webp',
  color: { r: number; g: number; b: number },
  withExifOrientation?: number
): Promise<{ dataUrl: string; byteLength: number }> {
  let pipeline = sharp({
    create: { width, height, channels: 3, background: color },
  });
  if (withExifOrientation && format === 'jpeg') {
    pipeline = pipeline.withMetadata({ orientation: withExifOrientation });
  }
  const buf =
    format === 'jpeg'
      ? await pipeline.jpeg({ quality: 88 }).toBuffer()
      : format === 'png'
        ? await pipeline.png().toBuffer()
        : await pipeline.webp({ quality: 82 }).toBuffer();

  return {
    dataUrl: `data:image/${format};base64,${buf.toString('base64')}`,
    byteLength: buf.length,
  };
}

async function verifyFileOnDisk(url: string): Promise<{ size: number; width: number; height: number; format: string }> {
  assert.ok(url.startsWith('/uploads/'), `Expected /uploads/ URL, got ${url}`);
  const filePath = path.resolve(UPLOADS_DIR, url.replace('/uploads/', ''));
  assert.ok(fs.existsSync(filePath), `File missing on disk: ${filePath}`);
  const diskBuf = await fs.promises.readFile(filePath);
  const check = validateImageBuffer(diskBuf, 'webp');
  assert.ok(check.valid, `Disk file magic-byte validation failed for ${url}: ${check.error}`);
  const meta = await sharp(diskBuf).metadata();
  assert.ok((meta.width || 0) > 0 && (meta.height || 0) > 0, `Invalid image dimensions for ${url}`);
  return {
    size: diskBuf.length,
    width: meta.width || 0,
    height: meta.height || 0,
    format: meta.format || '',
  };
}

async function main() {
  console.log('=== SMART JOURNEY IMAGE UPLOAD PIPELINE VERIFICATION ===');

  const status = getMediaStorageStatus();
  console.log('[1] Storage status:', JSON.stringify(status));
  assert.strictEqual(status.maxGalleryItems, 10, 'MAX_GALLERY_ITEMS must be 10');
  assert.strictEqual(MAX_GALLERY_ITEMS, 10);
  assert.strictEqual(status.maxSingleUploadBytes, MAX_SINGLE_UPLOAD_BYTES);
  assert.strictEqual(status.mode, 'local-disk');
  assert.strictEqual(status.tokenConfigured, false);
  assert.strictEqual(status.localWritable, true);

  // 1-photo test (large landscape JPEG 2400x1600 -> resized <= 1920px WebP)
  const largeJpeg = await makeTestImageDataUrl(2400, 1600, 'jpeg', { r: 49, g: 91, b: 79 });
  const saved1 = await sanitizeAndPersistImageWithMeta(largeJpeg.dataUrl, 'verify-single');
  trackCreated(saved1.url);
  assert.ok(isValidPermanentImageUrl(saved1.url), 'Single upload must return permanent URL');
  const disk1 = await verifyFileOnDisk(saved1.url);
  assert.ok(disk1.width <= 1920 && disk1.height <= 1920, 'Large image must be resized <= 1920px');
  assert.strictEqual(disk1.format, 'webp', 'JPEG should optimize to WebP');
  console.log(
    `[2] 1-photo JPEG 2400x1600 PASS -> ${saved1.url} (${disk1.width}x${disk1.height} ${disk1.format}, ${largeJpeg.byteLength}B -> ${disk1.size}B)`
  );

  // 5-photo batch test (mixed PNG, JPEG, WebP, portrait EXIF)
  const batch5Inputs = [
    (await makeTestImageDataUrl(1200, 800, 'png', { r: 220, g: 180, b: 90 })).dataUrl,
    (await makeTestImageDataUrl(1080, 1920, 'jpeg', { r: 60, g: 120, b: 140 }, 6)).dataUrl, // EXIF rotate
    (await makeTestImageDataUrl(800, 600, 'webp', { r: 90, g: 140, b: 110 })).dataUrl, // compact WebP skip re-encode
    (await makeTestImageDataUrl(1600, 900, 'jpeg', { r: 170, g: 100, b: 80 })).dataUrl,
    (await makeTestImageDataUrl(900, 900, 'png', { r: 100, g: 90, b: 150 })).dataUrl,
  ];
  const batch5Urls = await sanitizeAndPersistImages(batch5Inputs, 'verify-five');
  batch5Urls.forEach(trackCreated);
  assert.strictEqual(batch5Urls.length, 5, '5-photo batch must persist 5 unique URLs');
  for (const url of batch5Urls) {
    await verifyFileOnDisk(url);
  }
  const norm5 = normalizeAndValidateGalleryUrls(batch5Urls, batch5Urls[0]);
  assert.ok(norm5.valid && norm5.gallery.length === 5 && norm5.cover === batch5Urls[0]);
  console.log(`[3] 5-photo mixed batch PASS (5/5 persisted & validated, cover synced to gallery[0])`);

  // 10-photo batch test + reject 11th
  const batch10Inputs: string[] = [];
  for (let i = 0; i < 10; i++) {
    const img = await makeTestImageDataUrl(1000 + i * 20, 750, i % 2 === 0 ? 'jpeg' : 'png', {
      r: (40 + i * 20) % 255,
      g: (90 + i * 15) % 255,
      b: (120 + i * 10) % 255,
    });
    batch10Inputs.push(img.dataUrl);
  }
  const batch10Urls = await sanitizeAndPersistImages(batch10Inputs, 'verify-ten');
  batch10Urls.forEach(trackCreated);
  assert.strictEqual(batch10Urls.length, 10, '10-photo batch must persist 10 unique URLs');
  for (const url of batch10Urls) {
    await verifyFileOnDisk(url);
  }
  const norm10 = normalizeAndValidateGalleryUrls(batch10Urls, batch10Urls[0]);
  assert.ok(norm10.valid && norm10.gallery.length === 10 && norm10.cover === batch10Urls[0]);

  const norm11 = normalizeAndValidateGalleryUrls(
    [...batch10Urls, '/uploads/extra-11th.webp'],
    batch10Urls[0]
  );
  assert.strictEqual(norm11.valid, false, '11th photo must be rejected');

  const norm10WithSeparateCover = normalizeAndValidateGalleryUrls(
    batch10Urls,
    'https://example.com/distinct-11th-cover.jpg'
  );
  assert.strictEqual(norm10WithSeparateCover.valid, false, '10 gallery + distinct 11th cover must be rejected');
  console.log(`[4] 10-photo batch PASS + 11th photo & distinct 11th cover cleanly rejected`);

  // Edit workflow simulation: keep old, replace #2, delete #4, reorder, promote #5 to cover, add 1 new
  const replacementImg = await makeTestImageDataUrl(1280, 720, 'webp', { r: 20, g: 160, b: 120 });
  const savedReplace = await sanitizeAndPersistImageWithMeta(replacementImg.dataUrl, 'verify-replace');
  trackCreated(savedReplace.url);

  let edited = [...batch5Urls]; // 5 photos
  edited[1] = savedReplace.url; // replace #2
  edited = edited.filter((_, idx) => idx !== 3); // delete #4 -> 4 photos
  const promoted = edited.splice(2, 1)[0]; // move item to front (Jadikan Cover)
  edited.unshift(promoted);
  edited.push(saved1.url); // add 1 new without losing old -> 5 photos
  const normEdited = normalizeAndValidateGalleryUrls(edited, promoted);
  assert.ok(normEdited.valid, 'Edited gallery should be valid');
  assert.strictEqual(normEdited.gallery.length, 5);
  assert.strictEqual(normEdited.cover, promoted, 'Cover must match promoted gallery[0]');
  assert.ok(normEdited.gallery.includes(savedReplace.url), 'Replaced photo must remain in gallery');
  assert.ok(normEdited.gallery.includes(saved1.url), 'Newly added photo must remain in gallery');
  assert.strictEqual(normEdited.gallery.includes(batch5Urls[3]), false, 'Deleted photo must be gone from list');
  console.log('[5] Edit simulation (replace, delete, promote cover, reorder, add) PASS');

  // Negative & security tests
  let svgRejected = false;
  try {
    await sanitizeAndPersistImageWithMeta(
      `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')}`,
      'bad-svg'
    );
  } catch {
    svgRejected = true;
  }
  assert.ok(svgRejected, 'SVG data URL must be rejected');

  let corruptRejected = false;
  try {
    await sanitizeAndPersistImageWithMeta(
      `data:image/jpeg;base64,${Buffer.from('not a real jpeg file at all!!').toString('base64')}`,
      'bad-corrupt'
    );
  } catch {
    corruptRejected = true;
  }
  assert.ok(corruptRejected, 'Corrupt bytes claiming JPEG must be rejected');

  const blobCheck = normalizeAndValidateGalleryUrls(['blob:https://example.com/12345'], '');
  assert.strictEqual(blobCheck.valid, false, 'blob: URL must be rejected');

  const jsCheck = normalizeAndValidateGalleryUrls(['javascript:alert(1)'], '');
  assert.strictEqual(jsCheck.valid, false, 'javascript: URL must be rejected');

  const oversizedBuf = Buffer.alloc(MAX_SINGLE_UPLOAD_BYTES + 1024, 0xff);
  let oversizedRejected = false;
  try {
    await sanitizeAndPersistImageWithMeta(`data:image/jpeg;base64,${oversizedBuf.toString('base64')}`, 'bad-size');
  } catch {
    oversizedRejected = true;
  }
  assert.ok(oversizedRejected, '>5MB single upload must be rejected');

  const heicCheck = validateImageBuffer(Buffer.alloc(32, 0), 'heic');
  assert.strictEqual(heicCheck.valid, false, 'HEIC must be rejected with clear message');
  console.log('[6] Negative/security tests (SVG, corrupt bytes, blob:, javascript:, >5MB, HEIC) PASS');

  console.log(`=== ALL VERIFICATION CHECKS PASSED (${createdFiles.length} temporary files verified on disk) ===`);
}

main()
  .catch((err) => {
    console.error('VERIFICATION FAILED:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    let cleaned = 0;
    for (const file of createdFiles) {
      try {
        if (fs.existsSync(file)) {
          fs.unlinkSync(file);
          cleaned++;
        }
      } catch {}
    }
    console.log(`[Cleanup] Removed ${cleaned} temporary verification files from public/uploads/`);
  });
