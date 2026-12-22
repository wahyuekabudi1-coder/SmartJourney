import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { generatePrivateTourPdf, FinalSummaryPdfInput } from '../src/server/generatePrivateTourPdf';

const OUT_DIR = path.resolve(process.cwd(), 'previews');

function assertValidPdf(name: string, buf: Buffer): { size: number; startsWithPdf: boolean; endsWithEof: boolean } {
  const head = buf.subarray(0, 5).toString('ascii');
  const tail = buf.subarray(Math.max(0, buf.length - 64)).toString('ascii');
  const startsWithPdf = head === '%PDF-';
  const endsWithEof = tail.includes('%%EOF');
  if (!buf.length || !startsWithPdf || !endsWithEof) {
    throw new Error(`[${name}] Invalid PDF output: size=${buf.length}, head=${JSON.stringify(head)}, hasEOF=${endsWithEof}`);
  }
  return { size: buf.length, startsWithPdf, endsWithEof };
}

function getPdfPageCount(pdfPath: string): number {
  const out = execFileSync(
    'gs',
    [
      '-q',
      '-dNODISPLAY',
      '-dSAFER',
      `--permit-file-read=${pdfPath}`,
      '-c',
      `(${pdfPath.replace(/\\/g, '/')}) (r) file runpdfbegin pdfpagecount = quit`,
    ],
    { encoding: 'utf8' }
  ).trim();
  return Number(out) || 0;
}

function ensureGsFontmap(): string {
  const fontmapDir = path.join('/tmp', 'sj-gs-fontmap');
  fs.mkdirSync(fontmapDir, { recursive: true });
  const fontmapContent = [
    '/Helvetica (/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf) ;',
    '/Helvetica-Bold (/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf) ;',
    '/Helvetica-Oblique (/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf) ;',
    '/Helvetica-BoldOblique (/usr/share/fonts/truetype/liberation/LiberationSans-BoldItalic.ttf) ;',
    '/NimbusSans-Regular /Helvetica ;',
    '/NimbusSans-Bold /Helvetica-Bold ;',
    '/NimbusSans-Italic /Helvetica-Oblique ;',
    '/NimbusSans-BoldItalic /Helvetica-BoldOblique ;',
  ].join('\n');
  fs.writeFileSync(path.join(fontmapDir, 'Fontmap'), fontmapContent, 'utf8');
  return fontmapDir;
}

function renderPdfToPng(pdfPath: string, outputPattern: string, dpi = 150): void {
  const fontmapDir = ensureGsFontmap();
  execFileSync('gs', [
    '-dNOPAUSE',
    '-dBATCH',
    '-dSAFER',
    `-I${fontmapDir}`,
    '--permit-file-read=/usr/share/fonts/truetype/liberation/',
    '-sDEVICE=png16m',
    `-r${dpi}`,
    `-sOutputFile=${outputPattern}`,
    pdfPath,
  ]);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const standardSample: FinalSummaryPdfInput = {
    invoiceNumber: 'INV-SJ-9PENLR',
    bookingCode: 'SJ-9PENLR',
    bookingDate: '18 December 2026',
    bookingStatus: 'Confirmed',
    paymentStatus: 'Paid',
    confirmedAt: '18 December 2026, 14:22 WIB',
    verificationHash: 'SJ-VERIFIED-SJ-9PENLR-9F42A1B8',
    notes: 'Mohon penjemputan tepat waktu di Lobby Utama Hotel Santika Premiere Malang. Tamu membawa 2 koper ukuran sedang.',
    customer: {
      name: 'Budi Santoso',
      email: 'budi.santoso@example.com',
      phone: '+62 812-3456-7890',
      nationality: 'Indonesia (Domestic)',
      pickupLocation: 'Hotel Santika Premiere Malang',
      dropoffLocation: 'Juanda International Airport Surabaya',
    },
    trip: {
      title: 'Bromo Sunrise & Kawah Ijen Private Tour',
      package: 'Private Tour 2D1N — Executive Package (All-In)',
      departureDate: '22 December 2026',
      duration: '2 Days 1 Night',
      participantsCount: 4,
      participantsNames: ['Budi Santoso', 'Siti Rahma', 'Dimas Pratama', 'Nadia Putri'],
      vehicleName: 'Toyota Innova Zenix Hybrid + 4x4 Jeep Bromo',
      pickupLocation: 'Hotel Santika Premiere Malang',
      dropoffLocation: 'Juanda International Airport Surabaya',
    },
    items: [
      {
        no: 1,
        description:
          'Bromo Sunrise & Kawah Ijen Private Tour (2D1N)\nExecutive Package — Toyota Innova Zenix Hybrid & Private 4x4 Jeep Bromo, Driver, BBM, Parkir, & Tiket Masuk Wisata',
        qty: '4 Pax',
        unitPrice: 1250000,
        amount: 5000000,
      },
      {
        no: 2,
        description:
          'Private Hotel Transfer & Drop-off Service (Malang City → Juanda Airport Surabaya)',
        qty: '1 Unit',
        unitPrice: 450000,
        amount: 450000,
      },
    ],
    payment: {
      baseAmount: 5450000,
      discount: 250000,
      uniqueCode: 317,
      totalPaid: 5200317,
      currency: 'IDR',
      paidAt: '2026-12-18T07:15:00.000Z',
      paymentDate: '18 December 2026, 14:15 WIB',
      paymentId: 'pi_sbx_88392019283746',
      paymentMethod: 'ArtoPay Gateway — Virtual Account / QRIS',
      paymentProvider: 'ArtoPay',
      paymentReference: 'AP-TX-20261218-9PENLR',
    },
  };

  const multiPageSample: FinalSummaryPdfInput = {
    invoiceNumber: 'INV-SJ-OT2026',
    bookingCode: 'SJ-OT2026',
    bookingDate: '18 December 2026',
    bookingStatus: 'Confirmed',
    paymentStatus: 'Paid',
    verificationHash: 'SJ-VERIFIED-SJ-OT2026-MULTI01',
    customer: {
      name: 'Andi Wijaya',
      email: 'andi.wijaya@example.com',
      phone: '+62 813-9876-5432',
      nationality: 'Indonesia (Domestic)',
      pickupLocation: 'Stasiun Malang Kotabaru',
    },
    trip: {
      title: 'Open Trip East Java Highlights Series',
      package: 'Open Trip — Corporate Group Departure',
      departureDate: '29 December 2026',
      duration: '4 Days 3 Nights',
      participantsCount: 12,
      participantsNames: ['Andi Wijaya'],
      vehicleName: 'Toyota Hiace Premio Luxury',
      pickupLocation: 'Stasiun Malang Kotabaru',
    },
    items: Array.from({ length: 14 }, (_, i) => ({
      no: i + 1,
      description: `Day ${Math.floor(i / 3) + 1} Service Component #${i + 1} — Guided excursion, local permit coordination, refreshment pack, and dedicated tour leader assistance for East Java Open Trip group departure.`,
      qty: i % 2 === 0 ? '12 Pax' : '1 Group',
      unitPrice: i % 2 === 0 ? 150000 : 350000,
      amount: i % 2 === 0 ? 1800000 : 350000,
    })),
    payment: {
      baseAmount: 15050000,
      discount: 500000,
      uniqueCode: 128,
      totalPaid: 14550128,
      currency: 'IDR',
      paidAt: '2026-12-18T09:00:00.000Z',
      paymentDate: '18 December 2026, 16:00 WIB',
      paymentId: 'pi_sbx_multipage_001',
      paymentMethod: 'Bank Transfer (ArtoPay VA)',
      paymentProvider: 'ArtoPay',
      paymentReference: 'AP-TX-20261218-OT2026',
    },
  };

  const pendingFallbackSample: FinalSummaryPdfInput = {
    ...standardSample,
    invoiceNumber: 'INV-SJ-AIR01',
    bookingCode: 'SJ-AIR01',
    paymentStatus: 'Pending',
    verificationHash: 'SJ-VERIFIED-SJ-AIR01-FALLBACK',
    customer: {
      name: 'Claire Dubois — Café Tour',
      email: 'claire.dubois@example.com',
      phone: '+33 6 12 34 56 78',
      nationality: 'Europe / International',
      pickupLocation: 'Hotel Tugu Malang',
    },
    trip: {
      ...standardSample.trip,
      title: 'Airport Transfer Juanda → Malang',
      package: 'Airport Transfer — Executive MPV',
    },
  };

  // Call the REAL production generator `generatePrivateTourPdf` directly!
  const [prodBuf, multiBuf, pendingBuf] = await Promise.all([
    generatePrivateTourPdf(standardSample),
    generatePrivateTourPdf(multiPageSample),
    generatePrivateTourPdf(pendingFallbackSample, { disableLogo: true }),
  ]);

  const prodPath = path.join(OUT_DIR, 'smart-journey-invoice-redesign-preview.pdf');
  const multiPath = path.join(OUT_DIR, 'smart-journey-invoice-multipage-test.pdf');
  const pendingPath = path.join(OUT_DIR, 'smart-journey-invoice-edge-fallback-test.pdf');

  fs.writeFileSync(prodPath, prodBuf);
  fs.writeFileSync(multiPath, multiBuf);
  fs.writeFileSync(pendingPath, pendingBuf);

  const checks = [
    { name: 'production-redesign', path: prodPath, meta: assertValidPdf('production-redesign', prodBuf) },
    { name: 'multipage-test', path: multiPath, meta: assertValidPdf('multipage-test', multiBuf) },
    { name: 'pending-fallback', path: pendingPath, meta: assertValidPdf('pending-fallback', pendingBuf) },
  ];

  for (const c of checks) {
    const pages = getPdfPageCount(c.path);
    console.log(`[PDF CHECK] ${c.name}: size=${c.meta.size} bytes, pages=${pages}, %PDF-=${c.meta.startsWithPdf}, %%EOF=${c.meta.endsWithEof}`);
  }

  // Clean old generated PNGs except the preserved `comparison-before-old.png`
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (f.endsWith('.png') && f !== 'comparison-before-old.png') {
      fs.unlinkSync(path.join(OUT_DIR, f));
    }
  }

  renderPdfToPng(prodPath, path.join(OUT_DIR, 'invoice-redesign-production-page-%d.png'), 150);
  renderPdfToPng(multiPath, path.join(OUT_DIR, 'invoice-multipage-page-%d.png'), 120);
  renderPdfToPng(pendingPath, path.join(OUT_DIR, 'invoice-pending-fallback-page-%d.png'), 120);

  // Build side-by-side comparison PNG (OLD vs NEW) if baseline exists
  const oldPng = path.join(OUT_DIR, 'comparison-before-old.png');
  const newPng = path.join(OUT_DIR, 'invoice-redesign-production-page-1.png');
  const compPng = path.join(OUT_DIR, 'comparison-old-vs-new.png');
  if (fs.existsSync(oldPng) && fs.existsSync(newPng)) {
    execFileSync('convert', [
      '(', oldPng, '-resize', '900x', '-bordercolor', '#E5EAE7', '-border', '2', ')',
      '(', newPng, '-resize', '900x', '-bordercolor', '#315B4F', '-border', '2', ')',
      '+append',
      '-background', '#F4F8F5',
      '-splice', '24x0',
      '+repage',
      compPng,
    ]);
  }

  const pngs = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.png')).sort();
  console.log('[RENDERED PNGS]', pngs);

  const expected = 5450000 - 250000 + 317;
  console.log(`[ARITHMETIC] subtotal=5450000, discount=250000, uniqueCode=317, totalPaid=${standardSample.payment.totalPaid}, match=${standardSample.payment.totalPaid === expected}`);
}

main().catch((err) => {
  console.error('[PREVIEW SCRIPT ERROR]', err);
  process.exit(1);
});
