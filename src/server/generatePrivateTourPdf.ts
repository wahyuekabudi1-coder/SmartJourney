import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';

export interface InvoiceLineItem {
  no?: number;
  description: string;
  qty: number | string;
  unitPrice: number;
  amount: number;
}

export interface FinalSummaryPdfInput {
  invoiceNumber?: string;
  bookingCode: string;
  bookingDate: string;
  bookingStatus: string;
  paymentStatus: string;
  confirmedAt?: string;
  verificationCode?: string;
  verificationHash?: string;
  notes?: string;
  customer: {
    name: string;
    email: string;
    phone: string;
    nationality?: string;
    pickupLocation: string;
    dropoffLocation?: string;
  };
  pickup?: {
    location: string;
    date?: string;
    time?: string;
  };
  trip: {
    title: string;
    package: string;
    departureDate: string;
    duration: string;
    participantsCount: number;
    participantsNames: string[];
    participantsManifest?: Array<{ name: string; nationality?: string }>;
    vehicleName: string;
    pickupLocation: string;
    dropoffLocation?: string;
    itinerary?: any[];
  };
  items?: InvoiceLineItem[];
  payment: {
    baseAmount: number;
    uniqueCode: number;
    discount?: number;
    totalPaid: number;
    currency: string;
    paidAt: string;
    paymentDate: string;
    paymentId: string;
    paymentMethod: string;
    paymentProvider?: string;
    paymentReference?: string;
  };
  company?: {
    name: string;
    legalName: string;
    brand: string;
    address: string;
    cityCountry: string;
    phone: string;
    email: string;
    website: string;
  };
}

export interface GeneratePdfOptions {
  /** Override logo path (primarily for diagnostics/testing). */
  logoPath?: string | null;
  /** Disable logo loading completely to force text-only header fallback. */
  disableLogo?: boolean;
}

function toSafeString(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  }
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    if (typeof value === 'number' && !Number.isFinite(value)) return fallback;
    return String(value);
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return fallback;
    return value.toISOString();
  }
  return fallback;
}

function toSafeNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[^\d.-]/g, '');
    if (!cleaned) return fallback;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  if (typeof value === 'bigint') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function parseQtyNumber(value: unknown, fallback = 1): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }
  if (typeof value === 'string') {
    const match = value.match(/\d+(?:[.,]\d+)?/);
    if (match) {
      const parsed = Number(match[0].replace(',', '.'));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return fallback;
}

function formatRupiah(amount: unknown): string {
  const safe = toSafeNumber(amount, 0);
  return 'Rp ' + Math.max(0, Math.round(safe)).toLocaleString('id-ID');
}

function hasNonWinAnsiChars(text: string): boolean {
  return /[^\x00-\x7F\u00A0-\u00FF\u2013\u2014\u2018-\u201E\u2022\u2026\u20AC]/.test(text);
}

function resolveExistingFile(candidates: string[]): string | null {
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Ignore unreadable candidate path and continue fallback
    }
  }
  return null;
}

function resolveLogoPath(options?: GeneratePdfOptions): string | null {
  if (options?.disableLogo) return null;
  if (options && 'logoPath' in options) {
    return options.logoPath ? resolveExistingFile([options.logoPath]) : null;
  }
  const cwd = (() => {
    try {
      return process.cwd();
    } catch {
      return '.';
    }
  })();
  const candidates = [
    path.join(cwd, 'public', 'logo.png'),
    path.resolve(cwd, '..', 'public', 'logo.png'),
  ];
  if (typeof __dirname === 'string') {
    candidates.push(
      path.resolve(__dirname, '../public/logo.png'),
      path.resolve(__dirname, '../../public/logo.png'),
      path.resolve(__dirname, '../../../public/logo.png')
    );
  }
  return resolveExistingFile(candidates);
}

function resolveOptionalProjectUnicodeFont(): string | null {
  const cwd = (() => {
    try {
      return process.cwd();
    } catch {
      return '.';
    }
  })();
  const candidates = [
    path.join(cwd, 'public', 'fonts', 'NotoSansSC-Regular.ttf'),
    path.join(cwd, 'public', 'fonts', 'NotoSansSC-Regular.otf'),
    path.join(cwd, 'public', 'fonts', 'NotoSans-Regular.ttf'),
  ];
  if (typeof __dirname === 'string') {
    candidates.push(
      path.resolve(__dirname, '../public/fonts/NotoSansSC-Regular.ttf'),
      path.resolve(__dirname, '../../public/fonts/NotoSansSC-Regular.ttf')
    );
  }
  return resolveExistingFile(candidates);
}

function safeDrawImage(
  doc: PDFKit.PDFDocument,
  logoPath: string,
  x: number,
  y: number,
  imageOptions: PDFKit.Mixins.ImageOption
): boolean {
  try {
    doc.image(logoPath, x, y, imageOptions);
    return true;
  } catch (imgErr: any) {
    console.warn('[PDF Logo Fallback]', {
      message: imgErr?.message || String(imgErr),
    });
    return false;
  }
}

export function generatePrivateTourPdf(
  data: FinalSummaryPdfInput,
  options?: GeneratePdfOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const safeResolve = (buf: Buffer) => {
      if (settled) return;
      settled = true;
      resolve(buf);
    };
    const safeReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    try {
      const safeData = data && typeof data === 'object' ? data : ({} as FinalSummaryPdfInput);
      const safeCustomer = safeData.customer && typeof safeData.customer === 'object'
        ? safeData.customer
        : ({} as FinalSummaryPdfInput['customer']);
      const safeTrip = safeData.trip && typeof safeData.trip === 'object'
        ? safeData.trip
        : ({} as FinalSummaryPdfInput['trip']);
      const safePayment = safeData.payment && typeof safeData.payment === 'object'
        ? safeData.payment
        : ({} as FinalSummaryPdfInput['payment']);

      const bookingCode = toSafeString(safeData.bookingCode, 'BOOKING');
      const bookingDate = toSafeString(safeData.bookingDate, '-');
      const paymentStatusStr = toSafeString(safeData.paymentStatus, 'Pending');
      const invoiceNum = toSafeString(safeData.invoiceNumber, `INV-${bookingCode}`);
      const tripTitle = toSafeString(safeTrip.title, 'Private Tour');
      const tripPackage = toSafeString(safeTrip.package, '');
      const travelDateVal = toSafeString(safeTrip.departureDate, '-');
      const tripVehicleName = toSafeString(safeTrip.vehicleName, '');
      const rawTrip = safeTrip as Record<string, any>;

      const rawPhone = toSafeString(safeCustomer.phone, '-');
      const custPhone = rawPhone !== '-' ? rawPhone : '-';
      const rawEmail = toSafeString(safeCustomer.email, '-');
      const custEmail = rawEmail !== '-' ? rawEmail : '-';
      const custName = toSafeString(safeCustomer.name, '-');
      const custNationality = toSafeString(safeCustomer.nationality, 'Indonesia (Domestic)');
      const safeParticipantsNames = Array.isArray(safeTrip.participantsNames)
        ? safeTrip.participantsNames
        : [];
      const guestCount = Math.max(
        1,
        Math.round(toSafeNumber(safeTrip.participantsCount, safeParticipantsNames.length || 1))
      );

      // Setup PDFKit document strictly formatted for exactly 1 page A4 portrait
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 20, bottom: 15, left: 28, right: 28 },
        bufferPages: true,
        autoFirstPage: true,
        info: {
          Title: `SmartJourney-Invoice-${bookingCode}`,
          Author: 'Smart Journey (PT Sawah Jaya Trans)',
          Subject: 'INVOICE - PRIVATE TOUR - Official Booking Confirmation & Receipt - Booking Summary & Payment Receipt',
          Keywords: 'Smart Journey, Invoice, Private Tour, Booking Summary, Payment Receipt, Official, Hotline 24/7'
        }
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => {
        if (!settled && chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
      });
      doc.on('end', () => {
        if (settled) return;
        const pdfBuffer = Buffer.concat(chunks);
        if (!pdfBuffer || pdfBuffer.length < 8 || pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
          safeReject(new Error(`Generated PDF stream produced invalid or empty buffer (length=${pdfBuffer?.length || 0})`));
          return;
        }
        safeResolve(pdfBuffer);
      });
      doc.on('error', (err) => safeReject(err));

      // Optional Unicode font registration (ONLY if bundled in project)
      let unicodeFontName: string | null = null;
      const unicodeFontPath = resolveOptionalProjectUnicodeFont();
      if (unicodeFontPath) {
        try {
          doc.registerFont('SJUnicode', unicodeFontPath);
          unicodeFontName = 'SJUnicode';
        } catch (fontErr: any) {
          console.warn('[PDF Font Fallback]', {
            message: fontErr?.message || String(fontErr),
          });
          unicodeFontName = null;
        }
      }

      const pickFont = (text: string, defaultFont: 'Helvetica' | 'Helvetica-Bold'): string => {
        if (unicodeFontName && hasNonWinAnsiChars(text)) {
          return unicodeFontName;
        }
        return defaultFont;
      };

      // =========================================================================
      // PALET WARNA VISUAL PERSIS GAMBAR REFERENSI (1 (4).png)
      // =========================================================================
      const primaryGreen = '#0f766e';     // Deep Brand Teal / Green (#0f766e / #0d5c55)
      const titleGreen = '#0d9488';       // Medium Emerald Green untuk "Private Tour"
      const darkEmerald = '#044e47';      // Forest Dark Emerald
      const paidGreen = '#15803d';        // Solid Green Status Check (#15803d)
      const mintBg = '#dcfce7';           // Light Mint Green Background (#dcfce7)
      const mintBorder = '#86efac';       // Mint Green Border (#86efac)
      const darkSlate = '#0f172a';        // Slate 900 (Teks Utama & Heading)
      const bodySlate = '#334155';        // Slate 700 (Teks Body & Nilai)
      const mutedSlate = '#64748b';       // Slate 500 (Label Muted)
      const borderSlate = '#cbd5e1';      // Slate 300 (Border Container Halus)
      const lightBorder = '#e2e8f0';      // Slate 200 (Divider Halus)
      const cardBg = '#f8fafc';           // Slate 50 (Off-White Card Background)

      const pageWidth = 595.28;
      const leftMargin = 28;
      const rightMargin = pageWidth - 28; // 567.28 pt
      const contentWidth = rightMargin - leftMargin; // 539.28 pt

      const logoPath = resolveLogoPath(options);

      // =========================================================================
      // 0. WATERMARK LOGO SMART JOURNEY BESAR DI TENGAH (DI BELAKANG KONTEN)
      // =========================================================================
      if (logoPath) {
        doc.save();
        doc.opacity(0.065);
        const watermarkSize = 260;
        const watermarkX = (pageWidth - watermarkSize) / 2;
        const watermarkY = 260;
        safeDrawImage(doc, logoPath, watermarkX, watermarkY, { fit: [watermarkSize, watermarkSize] });
        doc.restore();
      }

      // =========================================================================
      // 1. HEADER (PERSIS GAMBAR REFERENSI SEBAGAI MASTER TEMPLATE)
      // =========================================================================
      const headerTopY = 22;

      // KIRI: Logo & Brand Typography (fallback ke teks jika logo tidak tersedia/rusak)
      let headerLogoDrawn = false;
      if (logoPath) {
        headerLogoDrawn = safeDrawImage(doc, logoPath, leftMargin, headerTopY, { fit: [48, 48] });
      }

      if (headerLogoDrawn) {
        const brandTextX = leftMargin + 54;
        doc.font('Helvetica-Bold').fontSize(21).fillColor(darkSlate)
          .text('Smart Journey', brandTextX, headerTopY + 2);

        // Garis Aksen Emas / Warm di Bawah Brand
        doc.strokeColor('#ca8a04').lineWidth(1.5)
          .moveTo(brandTextX, headerTopY + 26).lineTo(brandTextX + 76, headerTopY + 26).stroke();

        doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#854d0e')
          .text('Go Beyond', brandTextX, headerTopY + 28);
      } else {
        doc.font('Helvetica-Bold').fontSize(21).fillColor(darkSlate)
          .text('Smart Journey', leftMargin, headerTopY + 2);
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#854d0e')
          .text('Go Beyond', leftMargin, headerTopY + 28);
      }

      // 4. GARIS PEMISAH VERTIKAL ANTARA BRAND DAN INFORMASI PERUSAHAAN
      const vertSepX = 276;
      doc.strokeColor('#e2e8f0').lineWidth(0.8)
        .moveTo(vertSepX, headerTopY + 2).lineTo(vertSepX, headerTopY + 54).stroke();

      // KANAN: Blok Informasi Perusahaan PT. Sawah Jaya Trans
      const companyX = 292;
      const companyW = rightMargin - companyX;

      const drawSmallGreenBullet = (x: number, y: number) => {
        doc.save();
        doc.circle(x, y, 2.5).fill(primaryGreen);
        doc.restore();
      };

      let compY = headerTopY - 2;

      // Baris 1: PT. Sawah Jaya Trans (Bold)
      drawSmallGreenBullet(companyX + 6, compY + 5);
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(darkSlate)
        .text('PT. Sawah Jaya Trans', companyX + 14, compY, { width: companyW - 14, align: 'left' });

      // Baris 2: NPWP / Nomor Resmi
      compY += 11;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(darkSlate)
        .text('20.876.765.7-657.000', companyX + 14, compY, { width: companyW - 14, align: 'left' });

      // Baris 3: Alamat Kantor
      compY += 10;
      drawSmallGreenBullet(companyX + 6, compY + 4);
      doc.font('Helvetica').fontSize(7.2).fillColor(bodySlate)
        .text('Jl. Puntadewa No. 192, Tumpang, Malang, Jawa Timur', companyX + 14, compY, { width: companyW - 14, align: 'left' });

      // Baris 4: Nomor WhatsApp & Badge Centang Biru Vector
      compY += 10;
      drawSmallGreenBullet(companyX + 6, compY + 4);
      const waNumberText = '+62 852-1234-7289';
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(darkSlate)
        .text(waNumberText, companyX + 14, compY);

      const waWidth = doc.widthOfString(waNumberText);
      const checkBadgeX = companyX + 14 + waWidth + 5;
      const checkBadgeY = compY + 4;
      doc.circle(checkBadgeX, checkBadgeY, 3.5).fill('#0284c7');
      doc.strokeColor('#ffffff').lineWidth(1)
        .moveTo(checkBadgeX - 1.5, checkBadgeY)
        .lineTo(checkBadgeX - 0.3, checkBadgeY + 1.3)
        .lineTo(checkBadgeX + 1.8, checkBadgeY - 1.2)
        .stroke();

      // Baris 5: Email
      compY += 10;
      drawSmallGreenBullet(companyX + 6, compY + 4);
      doc.font('Helvetica').fontSize(7.2).fillColor(bodySlate)
        .text('Email: Info@sawahjayatrans.com', companyX + 14, compY, { width: companyW - 14, align: 'left' });

      // Baris 6: Website
      compY += 10;
      drawSmallGreenBullet(companyX + 6, compY + 4);
      doc.font('Helvetica-Bold').fontSize(7.2).fillColor(primaryGreen)
        .text('www.smartjourney.id', companyX + 14, compY, { width: companyW - 14, align: 'left' });

      // 5. GARIS HORIZONTAL / HEADER SEPARATOR
      const headerSepY = 82;
      doc.strokeColor('#cbd5e1').lineWidth(0.8)
        .moveTo(leftMargin, headerSepY).lineTo(rightMargin, headerSepY).stroke();
      doc.roundedRect(leftMargin, headerSepY - 0.5, 90, 2, 1).fill(primaryGreen);

      // =========================================================================
      // 2. JUDUL DOKUMEN (INVOICE + PRIVATE TOUR) & BADGE PAID
      // =========================================================================
      const titleY = 92;

      // Bar Aksen Vertikal Hijau di Sisi Kiri
      doc.roundedRect(leftMargin, titleY + 1, 4.5, 46, 2).fill(darkEmerald);

      const titleTextX = leftMargin + 11;
      doc.font('Helvetica-Bold').fontSize(26).fillColor(darkSlate)
        .text('INVOICE', titleTextX, titleY - 2, { characterSpacing: 0.5 });

      const tripPkgLower = tripPackage.toLowerCase();
      const tripTitleLower = tripTitle.toLowerCase();
      const isSharedTrip = toSafeString(rawTrip?.type, '').toLowerCase() === 'shared' ||
        tripPkgLower.includes('open trip') ||
        tripTitleLower.includes('open trip') ||
        tripPkgLower.includes('share tour');
      const tripCategoryTitle = isSharedTrip ? 'Open Trip' : 'Private Tour';

      doc.font('Helvetica-Bold').fontSize(16).fillColor(titleGreen)
        .text(tripCategoryTitle, titleTextX, titleY + 23);

      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(bodySlate)
        .text('Official Booking Confirmation & Receipt', titleTextX, titleY + 41);

      doc.font('Helvetica').fontSize(7.2).fillColor(mutedSlate)
        .text('Booking Summary & Payment Receipt', titleTextX, titleY + 51);

      // KANAN: BADGE PAID / LUNAS
      const isPaid = paymentStatusStr.toLowerCase() === 'paid';
      const badgeW = 125;
      const badgeH = 38;
      const badgeX = rightMargin - badgeW;
      const badgeY = titleY + 2;

      doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 12).fill(mintBg);
      doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 12).strokeColor(mintBorder).lineWidth(1).stroke();

      const checkCircleX = badgeX + 22;
      const checkCircleY = badgeY + (badgeH / 2);
      const checkCircleR = 11;

      doc.circle(checkCircleX, checkCircleY, checkCircleR).fill(paidGreen);

      doc.strokeColor('#ffffff').lineWidth(2.2)
        .moveTo(checkCircleX - 4.5, checkCircleY)
        .lineTo(checkCircleX - 1, checkCircleY + 4)
        .lineTo(checkCircleX + 5, checkCircleY - 3.5)
        .stroke();

      doc.font('Helvetica-Bold').fontSize(16).fillColor(darkEmerald)
        .text(isPaid ? 'PAID' : 'PENDING', badgeX + 38, badgeY + 6, { width: badgeW - 42, align: 'center' });

      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(darkEmerald)
        .text(isPaid ? 'LUNAS' : 'MENUNGGU', badgeX + 38, badgeY + 23, { width: badgeW - 42, align: 'center', characterSpacing: 0.5 });

      doc.font('Helvetica-Bold').fontSize(9).fillColor(darkSlate)
        .text(`Invoice No: ${invoiceNum}`, rightMargin - 200, titleY + 46, { width: 200, align: 'right' });

      // =========================================================================
      // 3. BOOKING INFORMATION CARD
      // =========================================================================
      const cardY = 154;
      const cardH = 82;

      doc.roundedRect(leftMargin, cardY, contentWidth, cardH, 8).fill(cardBg);
      doc.roundedRect(leftMargin, cardY, contentWidth, cardH, 8).strokeColor(borderSlate).lineWidth(0.8).stroke();

      doc.circle(leftMargin + 16, cardY + 11.5, 2.5).fill(primaryGreen);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(primaryGreen)
        .text('BOOKING INFORMATION', leftMargin + 23, cardY + 7, { characterSpacing: 0.4 });

      const midColX = leftMargin + (contentWidth / 2) - 10;
      doc.strokeColor(lightBorder).lineWidth(0.6)
        .moveTo(midColX, cardY + 22).lineTo(midColX, cardY + cardH - 8).stroke();

      const col1LabelX = leftMargin + 14;
      const col1ColonX = leftMargin + 76;
      const col1ValX = leftMargin + 84;

      doc.font('Helvetica-Bold').fontSize(7.8).fillColor(darkSlate).text('Booking ID', col1LabelX, cardY + 25);
      doc.font('Helvetica').fontSize(7.8).fillColor(darkSlate).text(':', col1ColonX, cardY + 25);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(primaryGreen).text(bookingCode, col1ValX, cardY + 24);

      doc.font('Helvetica-Bold').fontSize(7.8).fillColor(darkSlate).text('Booking Date', col1LabelX, cardY + 42);
      doc.font('Helvetica').fontSize(7.8).fillColor(darkSlate).text(':', col1ColonX, cardY + 42);
      doc.font('Helvetica').fontSize(7.8).fillColor(darkSlate).text(bookingDate, col1ValX, cardY + 42);

      doc.font('Helvetica-Bold').fontSize(7.8).fillColor(darkSlate).text('Travel Date', col1LabelX, cardY + 59);
      doc.font('Helvetica').fontSize(7.8).fillColor(darkSlate).text(':', col1ColonX, cardY + 59);

      const travelBoxW = 140;
      const travelBoxH = 21;
      const travelBoxY = cardY + 55;
      doc.roundedRect(col1ValX, travelBoxY, travelBoxW, travelBoxH, 5).fill(mintBg);
      doc.roundedRect(col1ValX, travelBoxY, travelBoxW, travelBoxH, 5).strokeColor(mintBorder).lineWidth(0.8).stroke();

      doc.font(pickFont(travelDateVal, 'Helvetica-Bold')).fontSize(8.5).fillColor(darkEmerald)
        .text(travelDateVal, col1ValX, travelBoxY + 6, { width: travelBoxW, align: 'center' });

      // --- KOLOM KANAN (Customer, Phone, Email, Nationality, No. of Pax) ---
      const col2LabelX = midColX + 16;
      const col2ColonX = col2LabelX + 104;
      const col2ValX = col2ColonX + 8;
      const col2ValW = rightMargin - col2ValX - 10;

      doc.font('Helvetica').fontSize(7.5).fillColor(mutedSlate).text('Customer', col2LabelX, cardY + 23);
      doc.font('Helvetica').fontSize(7.5).fillColor(darkSlate).text(':', col2ColonX, cardY + 23);
      doc.font(pickFont(custName, 'Helvetica-Bold')).fontSize(7.8).fillColor(darkSlate).text(custName, col2ValX, cardY + 23, { width: col2ValW });

      doc.font('Helvetica').fontSize(7.5).fillColor(mutedSlate).text('Customer Phone / WhatsApp', col2LabelX, cardY + 35);
      doc.font('Helvetica').fontSize(7.5).fillColor(darkSlate).text(':', col2ColonX, cardY + 35);
      doc.font(pickFont(custPhone, 'Helvetica')).fontSize(7.5).fillColor(darkSlate).text(custPhone, col2ValX, cardY + 35, { width: col2ValW });

      doc.font('Helvetica').fontSize(7.5).fillColor(mutedSlate).text('Customer Email', col2LabelX, cardY + 47);
      doc.font('Helvetica').fontSize(7.5).fillColor(darkSlate).text(':', col2ColonX, cardY + 47);
      doc.font(pickFont(custEmail, 'Helvetica')).fontSize(7.5).fillColor(darkSlate).text(custEmail, col2ValX, cardY + 47, { width: col2ValW, ellipsis: true });

      doc.font('Helvetica').fontSize(7.5).fillColor(mutedSlate).text('Nationality', col2LabelX, cardY + 59);
      doc.font('Helvetica').fontSize(7.5).fillColor(darkSlate).text(':', col2ColonX, cardY + 59);
      doc.font(pickFont(custNationality, 'Helvetica')).fontSize(7.5).fillColor(darkSlate).text(custNationality, col2ValX, cardY + 59, { width: col2ValW });

      doc.font('Helvetica').fontSize(7.5).fillColor(mutedSlate).text('No. of Pax', col2LabelX, cardY + 71);
      doc.font('Helvetica').fontSize(7.5).fillColor(darkSlate).text(':', col2ColonX, cardY + 71);
      doc.font('Helvetica-Bold').fontSize(8).fillColor(darkSlate).text(`${guestCount} Pax`, col2ValX, cardY + 71, { width: col2ValW });

      // =========================================================================
      // 4. TABEL TRANSAKSI
      // =========================================================================
      let curY = 244;

      const payBaseAmount = toSafeNumber(safePayment.baseAmount, 0);
      const payUniqueCode = toSafeNumber(safePayment.uniqueCode, 0);
      const payDiscount = Math.max(0, toSafeNumber(safePayment.discount, 0));
      const payTotalPaid = toSafeNumber(safePayment.totalPaid, 0);

      let lineItems: InvoiceLineItem[] = [];

      if (Array.isArray(safeData.items) && safeData.items.length > 0) {
        const validItems = safeData.items.filter((it) => it && typeof it === 'object');
        lineItems = validItems.map((it, idx) => {
          const itemDesc = toSafeString(it.description, 'Private Tour Service Item');
          const rawQty = it.qty;
          const qtyDisplay = rawQty === null || rawQty === undefined || String(rawQty).trim() === ''
            ? 1
            : (typeof rawQty === 'number' && Number.isFinite(rawQty) ? rawQty : toSafeString(rawQty, '1'));
          const qtyNumeric = parseQtyNumber(rawQty, 1);
          const unitPriceNum = toSafeNumber(it.unitPrice, 0);
          const amountRaw = toSafeNumber(it.amount, Number.NaN);
          const amountNum = Number.isFinite(amountRaw) && amountRaw > 0
            ? amountRaw
            : Math.round(qtyNumeric * unitPriceNum);

          return {
            no: Math.max(1, Math.round(toSafeNumber(it.no, idx + 1))),
            description: itemDesc,
            qty: qtyDisplay,
            unitPrice: unitPriceNum,
            amount: amountNum,
          };
        });

        if (lineItems.length > 0 && payUniqueCode > 0) {
          const hasUnique = lineItems.some((it) => {
            const descLower = toSafeString(it.description, '').toLowerCase();
            return descLower.includes('unique') || descLower.includes('kode unik');
          });
          if (!hasUnique) {
            lineItems.push({
              no: lineItems.length + 1,
              description: 'Payment Verification Code (Kode Unik Pembayaran Otomatis)',
              qty: '1 Transaksi',
              unitPrice: payUniqueCode,
              amount: payUniqueCode
            });
          }
        }
      }

      if (lineItems.length === 0) {
        const paxCount = guestCount || 1;
        const baseAmount = payBaseAmount > 0 ? payBaseAmount : payTotalPaid;
        const packageDesc = `${tripTitle}${tripPackage ? ' - ' + tripPackage : ''}`;
        const fleetDetail = tripVehicleName ? ` (Fleet: ${tripVehicleName})` : '';

        lineItems.push({
          no: 1,
          description: `${packageDesc}${fleetDetail}`,
          qty: paxCount > 1 ? `${paxCount} Pax` : '1 Package',
          unitPrice: paxCount > 1 ? Math.round(baseAmount / paxCount) : baseAmount,
          amount: baseAmount
        });

        if (payUniqueCode > 0) {
          lineItems.push({
            no: 2,
            description: 'Payment Verification Code (Kode Unik Pembayaran Otomatis)',
            qty: '1 Transaksi',
            unitPrice: payUniqueCode,
            amount: payUniqueCode
          });
        }
      }

      const colNoW = 34;
      const colDescW = 275;
      const colQtyW = 52;
      const colUnitW = 86;
      const colAmtW = contentWidth - (colNoW + colDescW + colQtyW + colUnitW); // 92.28 pt

      const colNoX = leftMargin;
      const colDescX = colNoX + colNoW;
      const colQtyX = colDescX + colDescW;
      const colUnitX = colQtyX + colQtyW;
      const colAmtX = colUnitX + colUnitW;

      const tableHeaderH = 23;
      doc.roundedRect(leftMargin, curY, contentWidth, tableHeaderH, 5).fill(primaryGreen);

      doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff');
      doc.text('No.', colNoX, curY + 7, { width: colNoW, align: 'center' });
      doc.text('Description / Detail Transaksi', colDescX + 10, curY + 7, { width: colDescW - 14, align: 'left' });
      doc.text('Qty', colQtyX, curY + 7, { width: colQtyW, align: 'center' });
      doc.text('Unit Price', colUnitX, curY + 7, { width: colUnitW - 10, align: 'right' });
      doc.text('Amount', colAmtX, curY + 7, { width: colAmtW - 10, align: 'right' });

      curY += tableHeaderH;

      lineItems.forEach((item, index) => {
        const rowH = 26;

        if (index % 2 === 1) {
          doc.rect(leftMargin, curY, contentWidth, rowH).fill('#fafbfd');
        } else {
          doc.rect(leftMargin, curY, contentWidth, rowH).fill('#ffffff');
        }
        doc.rect(leftMargin, curY, contentWidth, rowH).strokeColor(borderSlate).lineWidth(0.5).stroke();

        const textY = curY + 8;
        const itemDescText = toSafeString(item.description, 'Private Tour Service Item');
        doc.font('Helvetica').fontSize(8).fillColor(darkSlate)
          .text(String(item.no || index + 1), colNoX, textY, { width: colNoW, align: 'center' });

        doc.font(pickFont(itemDescText, 'Helvetica')).fontSize(7.8).fillColor(darkSlate)
          .text(itemDescText, colDescX + 10, textY, { width: colDescW - 16, ellipsis: true });

        doc.font('Helvetica').fontSize(8).fillColor(bodySlate)
          .text(toSafeString(item.qty, '1'), colQtyX, textY, { width: colQtyW, align: 'center' });

        doc.font('Helvetica').fontSize(8).fillColor(bodySlate)
          .text(formatRupiah(item.unitPrice), colUnitX, textY, { width: colUnitW - 10, align: 'right' });

        doc.font('Helvetica-Bold').fontSize(8).fillColor(darkSlate)
          .text(formatRupiah(item.amount), colAmtX, textY, { width: colAmtW - 10, align: 'right' });

        curY += rowH;
      });

      // =========================================================================
      // 5. PAYMENT INFORMATION & PAYMENT SUMMARY
      // =========================================================================
      curY += 12;

      const blockTopY = curY;
      const leftColW = 276;
      const rightColW = contentWidth - leftColW - 12; // 251.28 pt
      const rightColX = leftMargin + leftColW + 12;
      const payBoxH = 96;

      const drawPanelRowIcon = (cx: number, cy: number) => {
        doc.save();
        doc.circle(cx, cy, 6).fill(primaryGreen);
        doc.circle(cx, cy, 2.8).fill('#ffffff');
        doc.restore();
      };

      doc.roundedRect(leftMargin, blockTopY, leftColW, payBoxH, 8).fill(cardBg);
      doc.roundedRect(leftMargin, blockTopY, leftColW, payBoxH, 8).strokeColor(borderSlate).lineWidth(0.8).stroke();

      doc.circle(leftMargin + 16, blockTopY + 12, 2.5).fill(primaryGreen);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(darkSlate)
        .text('PAYMENT INFORMATION', leftMargin + 23, blockTopY + 8, { characterSpacing: 0.4 });

      const pRowStartX = leftMargin + 12;
      const pLabelX = pRowStartX + 16;
      const pColonX = pLabelX + 76;
      const pValX = pColonX + 8;
      const pValW = leftColW - (pValX - leftMargin) - 10;

      let pRowY = blockTopY + 23;
      const payMethodText = toSafeString(safePayment.paymentMethod, 'ArtoPay Gateway');
      const payProviderText = toSafeString(safePayment.paymentProvider, 'ArtoPay');
      const payRefText = toSafeString(
        safePayment.paymentReference || safePayment.paymentId,
        bookingCode
      );
      const payDateText = toSafeString(safePayment.paymentDate || safePayment.paidAt, '-');

      drawPanelRowIcon(pRowStartX + 6, pRowY + 4);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text('Payment Method', pLabelX, pRowY);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text(':', pColonX, pRowY);
      doc.font(pickFont(payMethodText, 'Helvetica')).fontSize(7.5).fillColor(darkSlate)
        .text(payMethodText, pValX, pRowY, { width: pValW });

      pRowY += 14;
      drawPanelRowIcon(pRowStartX + 6, pRowY + 4);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text('Payment Provider', pLabelX, pRowY);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text(':', pColonX, pRowY);
      doc.font(pickFont(payProviderText, 'Helvetica')).fontSize(7.5).fillColor(darkSlate)
        .text(payProviderText, pValX, pRowY, { width: pValW });

      pRowY += 14;
      drawPanelRowIcon(pRowStartX + 6, pRowY + 4);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text('Payment Reference', pLabelX, pRowY);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text(':', pColonX, pRowY);
      doc.font(pickFont(payRefText, 'Helvetica')).fontSize(7.5).fillColor(darkSlate)
        .text(payRefText, pValX, pRowY, { width: pValW, ellipsis: true });

      pRowY += 14;
      drawPanelRowIcon(pRowStartX + 6, pRowY + 4);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text('Payment Date', pLabelX, pRowY);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text(':', pColonX, pRowY);
      doc.font(pickFont(payDateText, 'Helvetica')).fontSize(7.5).fillColor(darkSlate)
        .text(payDateText, pValX, pRowY, { width: pValW });

      pRowY += 14;
      drawPanelRowIcon(pRowStartX + 6, pRowY + 4);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text('Payment Status', pLabelX, pRowY);
      doc.font('Helvetica').fontSize(7.5).fillColor(bodySlate).text(':', pColonX, pRowY);
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(paidGreen)
        .text(isPaid ? 'PAID (Lunas Terverifikasi)' : 'PENDING PAYMENT', pValX, pRowY, { width: pValW });

      // --- PANEL KANAN: PAYMENT SUMMARY ---
      const subtotal = lineItems.reduce((sum, it) => sum + toSafeNumber(it.amount, 0), 0);
      const discount = payDiscount;
      const finalTotal = payTotalPaid > 0 ? payTotalPaid : Math.max(0, subtotal - discount);

      doc.roundedRect(rightColX, blockTopY, rightColW, payBoxH, 8).fill('#ffffff');
      doc.roundedRect(rightColX, blockTopY, rightColW, payBoxH, 8).strokeColor(borderSlate).lineWidth(0.8).stroke();

      doc.circle(rightColX + 16, blockTopY + 12, 2.5).fill(primaryGreen);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(darkSlate)
        .text('PAYMENT SUMMARY', rightColX + 23, blockTopY + 8, { characterSpacing: 0.4 });

      const totValW = 100;
      const totValX = rightColX + rightColW - totValW - 12;

      doc.font('Helvetica-Bold').fontSize(8).fillColor(darkSlate).text('Subtotal', rightColX + 14, blockTopY + 26);
      doc.font('Helvetica-Bold').fontSize(8).fillColor(darkSlate)
        .text(formatRupiah(subtotal), totValX, blockTopY + 26, { width: totValW, align: 'right' });

      doc.font('Helvetica-Bold').fontSize(8).fillColor(darkSlate).text('Discount', rightColX + 14, blockTopY + 41);
      doc.font('Helvetica-Bold').fontSize(8).fillColor(discount > 0 ? '#dc2626' : darkSlate)
        .text(discount > 0 ? ('- ' + formatRupiah(discount)) : 'Rp 0', totValX, blockTopY + 41, { width: totValW, align: 'right' });

      const totalBoxY = blockTopY + 56;
      const totalBoxH = 34;
      doc.roundedRect(rightColX + 8, totalBoxY, rightColW - 16, totalBoxH, 6).fill(mintBg);
      doc.roundedRect(rightColX + 8, totalBoxY, rightColW - 16, totalBoxH, 6).strokeColor(mintBorder).lineWidth(0.8).stroke();

      doc.font('Helvetica-Bold').fontSize(12).fillColor(darkSlate)
        .text('TOTAL', rightColX + 16, totalBoxY + 11);

      doc.font('Helvetica-Bold').fontSize(14).fillColor(darkSlate)
        .text(formatRupiah(finalTotal), totValX - 10, totalBoxY + 10, { width: totValW + 10, align: 'right' });

      curY = blockTopY + payBoxH + 12;

      // =========================================================================
      // 6. TERMS & NOTES
      // =========================================================================
      const notesH = 88;
      doc.roundedRect(leftMargin, curY, contentWidth, notesH, 8).fill(cardBg);
      doc.roundedRect(leftMargin, curY, contentWidth, notesH, 8).strokeColor(borderSlate).lineWidth(0.8).stroke();

      doc.circle(leftMargin + 16, curY + 12, 2.5).fill(primaryGreen);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(darkSlate)
        .text('TERMS & NOTES', leftMargin + 23, curY + 8, { characterSpacing: 0.4 });

      const termsList = [
        'Dokumen invoice ini merupakan bukti konfirmasi pemesanan dan tanda terima pembayaran resmi yang sah dari Smart Journey (PT Sawah Jaya Trans).',
        'Rincian penjemputan dan armada telah terjadwal secara resmi. Harap siap di lokasi penjemputan 15 menit sebelum waktu keberangkatan.',
        'Dokumen ini dapat ditunjukkan langsung kepada pengemudi / tim penjemputan resmi Smart Journey saat hari keberangkatan.'
      ];

      let termY = curY + 24;
      termsList.forEach((termText, idx) => {
        const numCircleX = leftMargin + 18;
        const numCircleY = termY + 4;
        const numCircleR = 6;

        doc.circle(numCircleX, numCircleY, numCircleR).fill(primaryGreen);

        doc.font('Helvetica-Bold').fontSize(6.5).fillColor('#ffffff')
          .text(String(idx + 1), numCircleX - 4, numCircleY - 3.2, { width: 8, align: 'center' });

        doc.font('Helvetica').fontSize(7).fillColor(bodySlate)
          .text(termText, leftMargin + 30, termY, { width: contentWidth - 40 });

        termY += 14;
      });

      doc.font('Helvetica').fontSize(7).fillColor(bodySlate)
        .text('Bantuan operasional & perubahan jadwal dapat dikonfirmasikan melalui WhatsApp resmi Smart Journey di +62 852-1234-7289.', leftMargin + 30, termY + 1, { width: contentWidth - 40 });

      // =========================================================================
      // 7. BOTTOM DECORATION / FADE & FOOTER
      // =========================================================================
      const footerY = 746;

      doc.roundedRect(leftMargin, footerY, contentWidth, 54, 8).fill('#e8f8f0');

      const centerShieldX = leftMargin + (contentWidth / 2) - 86;
      const centerShieldY = footerY + 27;

      doc.circle(centerShieldX, centerShieldY, 11).fill(mintBg);
      doc.circle(centerShieldX, centerShieldY, 11).strokeColor(paidGreen).lineWidth(1.5).stroke();
      doc.strokeColor(paidGreen).lineWidth(2)
        .moveTo(centerShieldX - 4.5, centerShieldY)
        .lineTo(centerShieldX - 1, centerShieldY + 3.8)
        .lineTo(centerShieldX + 5, centerShieldY - 3.5)
        .stroke();

      const vHash = toSafeString(safeData.verificationHash, `SJ-VERIFIED-${bookingCode}-0238895Z`);
      const vTextX = centerShieldX + 18;

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(darkSlate)
        .text('Kode Verifikasi:', vTextX, footerY + 13);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(darkSlate)
        .text(vHash, vTextX, footerY + 24);
      doc.font('Helvetica').fontSize(7.2).fillColor(mutedSlate)
        .text('Dokumen Resmi Sah', vTextX, footerY + 36);

      doc.end();
    } catch (err) {
      safeReject(err);
    }
  });
}
