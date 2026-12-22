import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';
import {
  PDF_THEME,
  hasNonWinAnsiGlyphs,
  resolveThemeFonts,
  ResolvedPdfFonts,
} from './pdfTheme';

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

const DEFAULT_COMPANY = {
  legalName: 'PT Sawah Jaya Trans',
  npwp: '20.876.765.7-657.000',
  address: 'Jl. Puntadewa No. 192, Tumpang, Malang, Jawa Timur',
  whatsapp: '+62 852-1234-7289',
  email: 'Info@sawahjayatrans.com',
  website: 'www.smartjourney.id',
  brand: 'Smart Journey',
  tagline: 'Go Beyond',
} as const;

const DEFAULT_TERMS: readonly string[] = [
  'Dokumen invoice ini merupakan bukti konfirmasi pemesanan dan tanda terima pembayaran resmi yang sah dari Smart Journey (PT Sawah Jaya Trans).',
  'Rincian penjemputan dan armada telah terjadwal secara resmi. Harap siap di lokasi penjemputan 15 menit sebelum waktu keberangkatan.',
  'Dokumen ini dapat ditunjukkan langsung kepada pengemudi / tim penjemputan resmi Smart Journey saat hari keberangkatan.',
  'Bantuan operasional & perubahan jadwal dapat dikonfirmasikan melalui WhatsApp resmi Smart Journey di +62 852-1234-7289.',
];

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

function normalizeWinAnsiPunctuation(text: string): string {
  return text
    .replace(/\u2192|\u2794|\u27A1/g, 'to')
    .replace(/\u2190/g, '<-')
    .replace(/\u2194/g, '<->')
    .replace(/\u2011/g, '-')
    .replace(/\u202F/g, ' ');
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

function resolveServiceCategoryTitle(trip: Record<string, any>): string {
  const typeStr = toSafeString(trip?.type, '').toLowerCase();
  const categoryStr = toSafeString(trip?.category, '').toLowerCase();
  const pkgStr = toSafeString(trip?.package, '').toLowerCase();
  const titleStr = toSafeString(trip?.title, '').toLowerCase();
  const combined = `${typeStr} ${categoryStr} ${pkgStr} ${titleStr}`;

  if (typeStr === 'shared' || combined.includes('open trip') || combined.includes('share tour')) {
    return 'Open Trip';
  }
  if (combined.includes('airport transfer') || combined.includes('airport')) {
    return 'Airport Transfer';
  }
  if (combined.includes('car rental') || combined.includes('sewa mobil') || combined.includes('rental')) {
    return 'Car Rental';
  }
  if (combined.includes('taxi')) {
    return 'Taxi Service';
  }
  if (combined.includes('event') || combined.includes('gathering') || combined.includes('corporate')) {
    return 'Event & Gathering';
  }
  return 'Private Tour';
}

function isUniqueCodeDescription(desc: string): boolean {
  const lower = desc.toLowerCase();
  return lower.includes('unique') || lower.includes('kode unik');
}

function normalizeLineItemsAndTotals(
  safeData: FinalSummaryPdfInput,
  safeTrip: FinalSummaryPdfInput['trip'],
  safePayment: FinalSummaryPdfInput['payment'],
  guestCount: number
): {
  displayItems: InvoiceLineItem[];
  subtotal: number;
  discount: number;
  uniqueCode: number;
  finalTotal: number;
} {
  const payBaseAmount = toSafeNumber(safePayment.baseAmount, 0);
  const payUniqueCode = Math.max(0, Math.round(toSafeNumber(safePayment.uniqueCode, 0)));
  const payDiscount = Math.max(0, Math.round(toSafeNumber(safePayment.discount, 0)));
  const payTotalPaid = Math.max(0, Math.round(toSafeNumber(safePayment.totalPaid, 0)));

  const tripTitle = toSafeString(safeTrip.title, 'Private Tour');
  const tripPackage = toSafeString(safeTrip.package, '');
  const tripVehicleName = toSafeString(safeTrip.vehicleName, '');

  let rawItems: InvoiceLineItem[] = [];
  if (Array.isArray(safeData.items) && safeData.items.length > 0) {
    rawItems = safeData.items
      .filter((it) => it && typeof it === 'object')
      .map((it, idx) => {
        const itemDesc = toSafeString(it.description, 'Service Item');
        const rawQty = it.qty;
        const qtyDisplay =
          rawQty === null || rawQty === undefined || String(rawQty).trim() === ''
            ? 1
            : typeof rawQty === 'number' && Number.isFinite(rawQty)
              ? rawQty
              : toSafeString(rawQty, '1');
        const qtyNumeric = parseQtyNumber(rawQty, 1);
        const unitPriceNum = toSafeNumber(it.unitPrice, 0);
        const amountRaw = toSafeNumber(it.amount, Number.NaN);
        const amountNum =
          Number.isFinite(amountRaw) && amountRaw > 0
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
  }

  // Isolate unique payment verification code into Payment Summary to prevent double counting.
  let extractedUniqueFromItems = 0;
  const serviceItems: InvoiceLineItem[] = [];
  for (const item of rawItems) {
    if (isUniqueCodeDescription(item.description)) {
      extractedUniqueFromItems += Math.max(0, Math.round(toSafeNumber(item.amount, 0)));
    } else {
      serviceItems.push(item);
    }
  }

  if (serviceItems.length === 0) {
    const paxCount = Math.max(1, guestCount);
    const baseAmount =
      payBaseAmount > 0
        ? payBaseAmount
        : Math.max(0, payTotalPaid - payUniqueCode + payDiscount);
    const packageDesc = `${tripTitle}${tripPackage ? ` — ${tripPackage}` : ''}`;
    const fleetDetail = tripVehicleName ? `\nFleet: ${tripVehicleName}` : '';

    serviceItems.push({
      no: 1,
      description: `${packageDesc}${fleetDetail}`,
      qty: paxCount > 1 ? `${paxCount} Pax` : '1 Package',
      unitPrice: paxCount > 1 ? Math.round(baseAmount / paxCount) : baseAmount,
      amount: baseAmount,
    });
  }

  const displayItems = serviceItems.map((item, idx) => ({
    ...item,
    no: idx + 1,
  }));

  const uniqueCode = payUniqueCode > 0 ? payUniqueCode : extractedUniqueFromItems;
  const subtotal = Math.round(displayItems.reduce((sum, it) => sum + toSafeNumber(it.amount, 0), 0));
  const computedTotal = Math.max(0, subtotal - payDiscount + uniqueCode);
  const finalTotal = payTotalPaid > 0 ? payTotalPaid : computedTotal;

  return {
    displayItems,
    subtotal,
    discount: payDiscount,
    uniqueCode,
    finalTotal,
  };
}

function drawEditorialSectionHeading(
  doc: PDFKit.PDFDocument,
  fonts: ResolvedPdfFonts,
  title: string,
  x: number,
  y: number,
  width: number
): number {
  const { colors, fontSize, letterSpacing, borderWidth } = PDF_THEME;
  doc
    .font(fonts.bold)
    .fontSize(fontSize.section)
    .fillColor(colors.primary)
    .text(title.toUpperCase(), x, y, {
      width,
      characterSpacing: letterSpacing.section,
      lineBreak: false,
    });

  const lineY = y + fontSize.section + 5.5;
  doc
    .save()
    .strokeColor(colors.border)
    .lineWidth(borderWidth.hairline)
    .moveTo(x, lineY)
    .lineTo(x + width, lineY)
    .stroke()
    .restore();

  return lineY;
}

function drawMinimalVerificationSeal(
  doc: PDFKit.PDFDocument,
  cx: number,
  cy: number,
  radius: number
): void {
  const { colors, borderWidth } = PDF_THEME;
  doc.save();
  doc
    .circle(cx, cy, radius)
    .lineWidth(borderWidth.accent)
    .strokeColor(colors.primary)
    .stroke();
  doc
    .strokeColor(colors.primary)
    .lineWidth(borderWidth.accent)
    .lineCap('round')
    .lineJoin('round')
    .moveTo(cx - radius * 0.4, cy + radius * 0.05)
    .lineTo(cx - radius * 0.08, cy + radius * 0.36)
    .lineTo(cx + radius * 0.44, cy - radius * 0.3)
    .stroke();
  doc.restore();
}

/**
 * Production Invoice PDF Generator — Luxury Minimalist Corporate Editorial Layout.
 * Visual tokens are centralized inside `PDF_THEME` (`src/server/pdfTheme.ts`).
 */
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
      const safeCustomer =
        safeData.customer && typeof safeData.customer === 'object'
          ? safeData.customer
          : ({} as FinalSummaryPdfInput['customer']);
      const safeTrip =
        safeData.trip && typeof safeData.trip === 'object'
          ? safeData.trip
          : ({} as FinalSummaryPdfInput['trip']);
      const safePayment =
        safeData.payment && typeof safeData.payment === 'object'
          ? safeData.payment
          : ({} as FinalSummaryPdfInput['payment']);
      const rawCompany = (safeData.company || {}) as Record<string, any>;

      const bookingCode = toSafeString(safeData.bookingCode, 'BOOKING');
      const bookingDate = toSafeString(safeData.bookingDate, '-');
      const paymentStatusStr = toSafeString(safeData.paymentStatus, 'Pending');
      const isPaid = paymentStatusStr.toLowerCase() === 'paid';
      const invoiceNum = toSafeString(safeData.invoiceNumber, `INV-${bookingCode}`);
      const travelDateVal = toSafeString(safeTrip.departureDate, '-');
      const rawTrip = safeTrip as Record<string, any>;
      const serviceCategoryTitle = resolveServiceCategoryTitle(rawTrip);

      const custName = toSafeString(safeCustomer.name, '-');
      const custPhone = toSafeString(safeCustomer.phone, '-');
      const custEmail = toSafeString(safeCustomer.email, '-');
      const custNationality = toSafeString(safeCustomer.nationality, 'Indonesia (Domestic)');
      const safeParticipantsNames = Array.isArray(safeTrip.participantsNames)
        ? safeTrip.participantsNames
        : [];
      const guestCount = Math.max(
        1,
        Math.round(toSafeNumber(safeTrip.participantsCount, safeParticipantsNames.length || 1))
      );

      const companyLegalName = toSafeString(
        rawCompany.legalName || rawCompany.name,
        DEFAULT_COMPANY.legalName
      );
      const companyNpwp = toSafeString(rawCompany.npwp, DEFAULT_COMPANY.npwp);
      const companyAddress = toSafeString(rawCompany.address, DEFAULT_COMPANY.address);
      const companyWhatsapp = toSafeString(rawCompany.phone, DEFAULT_COMPANY.whatsapp);
      const companyEmail = toSafeString(rawCompany.email, DEFAULT_COMPANY.email);
      const companyWebsite = toSafeString(rawCompany.website, DEFAULT_COMPANY.website);

      const {
        colors,
        fontSize,
        letterSpacing,
        page,
        pageMargin,
        spacing,
        sectionSpacing,
        tableStyle,
        borderWidth,
      } = PDF_THEME;

      const doc = new PDFDocument({
        size: page.size,
        margins: {
          top: pageMargin.top,
          bottom: pageMargin.bottom,
          left: pageMargin.left,
          right: pageMargin.right,
        },
        bufferPages: true,
        autoFirstPage: true,
        info: {
          Title: `SmartJourney-Invoice-${bookingCode}`,
          Author: `${DEFAULT_COMPANY.brand} (${companyLegalName})`,
          Subject: `INVOICE - ${serviceCategoryTitle} - Official Booking Confirmation & Receipt`,
          Keywords: 'Smart Journey, Invoice, Booking Confirmation, Payment Receipt, Official',
        },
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
        if (
          !pdfBuffer ||
          pdfBuffer.length < 8 ||
          pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-'
        ) {
          safeReject(
            new Error(
              `Generated PDF stream produced invalid or empty buffer (length=${pdfBuffer?.length || 0})`
            )
          );
          return;
        }
        safeResolve(pdfBuffer);
      });
      doc.on('error', (err) => safeReject(err));

      const fonts = resolveThemeFonts(doc);
      const pickFont = (text: string, weight: 'regular' | 'medium' | 'bold' = 'regular'): string => {
        if (fonts.unicode && hasNonWinAnsiGlyphs(text)) {
          return fonts.unicode;
        }
        return fonts[weight];
      };
      const renderText = (text: string): string => {
        return fonts.unicode ? text : normalizeWinAnsiPunctuation(text);
      };

      const leftX = pageMargin.left;
      const rightX = page.width - pageMargin.right;
      const contentWidth = rightX - leftX;
      const footerAnchorY = page.height - pageMargin.bottom - spacing.footerHeight;
      const contentMaxY = footerAnchorY - spacing.footerReserveGap;

      let curY = pageMargin.top;

      const paintPageBackground = () => {
        doc.save();
        doc.rect(0, 0, page.width, page.height).fill(colors.white);
        doc.restore();
      };

      const drawContinuationHeader = () => {
        paintPageBackground();
        const headerY = pageMargin.top - 4;
        doc
          .font(fonts.bold)
          .fontSize(fontSize.runningHeader)
          .fillColor(colors.primary)
          .text(DEFAULT_COMPANY.brand.toUpperCase(), leftX, headerY, {
            characterSpacing: letterSpacing.section,
            lineBreak: false,
          });
        doc
          .font(fonts.regular)
          .fontSize(fontSize.runningHeader)
          .fillColor(colors.secondary)
          .text(`Invoice ${invoiceNum}  ·  Booking ${bookingCode}`, leftX, headerY, {
            width: contentWidth,
            align: 'right',
            lineBreak: false,
          });
        const sepY = headerY + 13;
        doc
          .save()
          .strokeColor(colors.border)
          .lineWidth(borderWidth.hairline)
          .moveTo(leftX, sepY)
          .lineTo(rightX, sepY)
          .stroke()
          .restore();
        curY = sepY + 18;
      };

      const ensureSpace = (neededHeight: number, onNewPage?: () => void) => {
        if (curY + neededHeight > contentMaxY) {
          doc.addPage();
          drawContinuationHeader();
          if (onNewPage) onNewPage();
        }
      };

      paintPageBackground();

      // =========================================================================
      // AREA A — HEADER (Horizontal Asymmetric Corporate Masthead)
      // Left: Logo + Smart Journey + subtle Gold rule + Go Beyond
      // Right: Right-aligned PT Sawah Jaya Trans corporate details (zero bullets/icons)
      // =========================================================================
      const logoPath = resolveLogoPath(options);
      const headerTopY = curY;
      let headerLogoDrawn = false;

      if (logoPath) {
        headerLogoDrawn = safeDrawImage(doc, logoPath, leftX, headerTopY + 6, {
          fit: [spacing.logoSize, spacing.logoSize],
        });
      }

      const brandTextX = headerLogoDrawn ? leftX + spacing.logoSize + spacing.logoGap : leftX;
      doc
        .font(fonts.bold)
        .fontSize(fontSize.brandTitle)
        .fillColor(colors.text)
        .text(DEFAULT_COMPANY.brand, brandTextX, headerTopY + 11, { lineBreak: false });

      const goldDashY = headerTopY + 31;
      doc
        .save()
        .rect(brandTextX, goldDashY, spacing.goldDashWidth, spacing.goldDashHeight)
        .fill(colors.accent)
        .restore();

      doc
        .font(fonts.regular)
        .fontSize(fontSize.brandTagline)
        .fillColor(colors.secondary)
        .text(DEFAULT_COMPANY.tagline.toUpperCase(), brandTextX, goldDashY + 6, {
          characterSpacing: letterSpacing.tagline,
          lineBreak: false,
        });

      const companyBlockW = 248;
      const companyX = rightX - companyBlockW;
      let compY = headerTopY;

      doc
        .font(fonts.bold)
        .fontSize(fontSize.companyName)
        .fillColor(colors.text)
        .text(companyLegalName, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += 11.5;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(`NPWP ${companyNpwp}`, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += 9.5;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(companyAddress, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += 9.5;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.text)
        .text(`WhatsApp: ${companyWhatsapp}`, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += 9.5;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(companyEmail, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += 9.5;
      doc
        .font(fonts.medium)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.primary)
        .text(companyWebsite, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      const headerRuleY = Math.max(headerTopY + spacing.logoSize + 18, compY + 15);
      doc
        .save()
        .strokeColor(colors.border)
        .lineWidth(borderWidth.hairline)
        .moveTo(leftX, headerRuleY)
        .lineTo(rightX, headerRuleY)
        .stroke()
        .restore();

      curY = headerRuleY + sectionSpacing.afterHeader;

      // =========================================================================
      // AREA B — INVOICE TITLE (Pure Editorial Balance — No Boxes / No Banners)
      // Left: Large INVOICE + Service Subtitle + Description
      // Right: Minimalist Status Typographic Mark + Invoice Number below
      // =========================================================================
      const titleTopY = curY;
      const titleLeftW = contentWidth * 0.62;
      const titleRightW = contentWidth * 0.36;
      const titleRightX = rightX - titleRightW;

      doc
        .font(fonts.bold)
        .fontSize(fontSize.invoiceTitle)
        .fillColor(colors.text)
        .text('INVOICE', leftX, titleTopY - 3, {
          width: titleLeftW,
          characterSpacing: letterSpacing.title,
          lineBreak: false,
        });

      doc
        .font(fonts.medium)
        .fontSize(fontSize.serviceSubtitle)
        .fillColor(colors.primary)
        .text(serviceCategoryTitle, leftX, titleTopY + 33, {
          width: titleLeftW,
          lineBreak: false,
        });

      doc
        .font(fonts.regular)
        .fontSize(fontSize.docSubtitle)
        .fillColor(colors.secondary)
        .text('Official Booking Confirmation & Receipt', leftX, titleTopY + 50, {
          width: titleLeftW,
          lineBreak: false,
        });

      // Right: Clean typographic status line (NO rounded card, NO button badge)
      const statusText = isPaid ? 'PAID  /  LUNAS' : 'PENDING  /  MENUNGGU';
      const statusColor = isPaid ? colors.primary : colors.secondary;
      const statusY = titleTopY + 4;
      doc
        .font(fonts.bold)
        .fontSize(fontSize.statusLabel)
        .fillColor(statusColor)
        .text(statusText, titleRightX, statusY, {
          width: titleRightW,
          align: 'right',
          characterSpacing: letterSpacing.status,
          lineBreak: false,
        });

      const statusTextW = doc.widthOfString(statusText, {
        characterSpacing: letterSpacing.status,
      });
      const statusRuleW = Math.max(52, statusTextW);
      doc
        .save()
        .strokeColor(isPaid ? colors.primary : colors.accent)
        .lineWidth(borderWidth.accent)
        .moveTo(rightX - statusRuleW, statusY + 13)
        .lineTo(rightX, statusY + 13)
        .stroke()
        .restore();

      doc
        .font(fonts.regular)
        .fontSize(fontSize.invoiceNumberLabel)
        .fillColor(colors.secondary)
        .text('INVOICE NUMBER', titleRightX, statusY + 23, {
          width: titleRightW,
          align: 'right',
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });

      doc
        .font(fonts.bold)
        .fontSize(fontSize.invoiceNumberValue)
        .fillColor(colors.text)
        .text(invoiceNum, titleRightX, statusY + 33, {
          width: titleRightW,
          align: 'right',
          lineBreak: false,
        });

      curY = titleTopY + 66 + sectionSpacing.afterTitle;

      // =========================================================================
      // AREA C — BOOKING INFORMATION (Open Editorial 2-Column Layout, No Card)
      // =========================================================================
      const bookingHeadingRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        'Booking Information',
        leftX,
        curY,
        contentWidth
      );
      const infoTopY = bookingHeadingRuleY + 12;

      const leftInfoW = contentWidth * 0.34;
      const infoDividerX = leftX + leftInfoW + spacing.columnGap / 2;
      const rightInfoX = infoDividerX + spacing.columnGap / 2;
      const rightInfoW = rightX - rightInfoX;

      // Left Column: Stacked Swiss metadata (Booking ID, Booking Date, Travel Date)
      let lY = infoTopY;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text('BOOKING ID', leftX, lY, {
          width: leftInfoW,
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });
      doc
        .font(fonts.bold)
        .fontSize(fontSize.valueStrong)
        .fillColor(colors.primary)
        .text(bookingCode, leftX, lY + 9.5, { width: leftInfoW, lineBreak: false });

      lY += 29;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text('BOOKING DATE', leftX, lY, {
          width: leftInfoW,
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });
      doc
        .font(pickFont(bookingDate, 'regular'))
        .fontSize(fontSize.value)
        .fillColor(colors.text)
        .text(renderText(bookingDate), leftX, lY + 9.5, { width: leftInfoW, lineBreak: false });

      lY += 29;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text('TRAVEL DATE', leftX, lY, {
          width: leftInfoW,
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });
      const safeTravelDate = renderText(travelDateVal);
      doc
        .font(pickFont(safeTravelDate, 'bold'))
        .fontSize(fontSize.valueStrong)
        .fillColor(colors.text)
        .text(safeTravelDate, leftX, lY + 9.5, { width: leftInfoW, lineBreak: false });
      const travelUnderlineW = Math.min(leftInfoW, doc.widthOfString(safeTravelDate));
      doc
        .save()
        .strokeColor(colors.accent)
        .lineWidth(2)
        .moveTo(leftX, lY + 22)
        .lineTo(leftX + Math.max(40, travelUnderlineW), lY + 22)
        .stroke()
        .restore();

      const leftInfoEndY = lY + 24;

      // Right Column: Clean horizontal ledger (Customer, Phone, Email, Nationality, Pax)
      const cLabelW = 98;
      const cValX = rightInfoX + cLabelW + 10;
      const cValW = rightInfoW - cLabelW - 10;

      const customerRows: Array<{ label: string; value: string; strong?: boolean }> = [
        { label: 'Customer', value: renderText(custName), strong: true },
        { label: 'Phone / WhatsApp', value: renderText(custPhone) },
        { label: 'Email', value: renderText(custEmail) },
        { label: 'Nationality', value: renderText(custNationality) },
        { label: 'Number of Pax', value: `${guestCount} Pax`, strong: true },
      ];

      let rY = infoTopY;
      customerRows.forEach((row) => {
        doc
          .font(fonts.regular)
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(row.label, rightInfoX, rY, { width: cLabelW, lineBreak: false });

        const vFont = pickFont(row.value, row.strong ? 'bold' : 'regular');
        doc.font(vFont).fontSize(fontSize.body);
        const vH = doc.heightOfString(row.value, { width: cValW, lineGap: 1.4 });
        doc
          .fillColor(colors.text)
          .text(row.value, cValX, rY, { width: cValW, lineGap: 1.4 });

        rY += Math.max(17, vH + 5);
      });

      const rightInfoEndY = rY - 2;
      const infoEndY = Math.max(leftInfoEndY, rightInfoEndY);

      // Subtle vertical separator between the two editorial columns
      doc
        .save()
        .strokeColor(colors.border)
        .lineWidth(borderWidth.hairline)
        .moveTo(infoDividerX, infoTopY + 1)
        .lineTo(infoDividerX, infoEndY - 2)
        .stroke()
        .restore();

      const infoBottomY = infoEndY + 12;
      doc
        .save()
        .strokeColor(colors.border)
        .lineWidth(borderWidth.hairline)
        .moveTo(leftX, infoBottomY)
        .lineTo(rightX, infoBottomY)
        .stroke()
        .restore();

      curY = infoBottomY + sectionSpacing.afterBookingInfo;

      // =========================================================================
      // AREA D — TRANSACTION TABLE (Full-Width Swiss Financial Ledger)
      // Slim Deep Green Header (#315B4F), White Rows, Hairline Horizontal Dividers
      // =========================================================================
      const { displayItems, subtotal, discount, uniqueCode, finalTotal } =
        normalizeLineItemsAndTotals(safeData, safeTrip, safePayment, guestCount);

      const colNoW = contentWidth * tableStyle.columnWidths.no;
      const colDescW = contentWidth * tableStyle.columnWidths.description;
      const colQtyW = contentWidth * tableStyle.columnWidths.qty;
      const colUnitW = contentWidth * tableStyle.columnWidths.unitPrice;
      const colAmtW = contentWidth - (colNoW + colDescW + colQtyW + colUnitW);

      const colNoX = leftX;
      const colDescX = colNoX + colNoW;
      const colQtyX = colDescX + colDescW;
      const colUnitX = colQtyX + colQtyW;
      const colAmtX = colUnitX + colUnitW;

      const drawTableHeader = () => {
        doc.save();
        doc.rect(leftX, curY, contentWidth, tableStyle.headerHeight).fill(colors.primary);
        doc.restore();

        const headerTextY = curY + (tableStyle.headerHeight - fontSize.tableHeader) / 2 - 0.5;
        doc.font(fonts.bold).fontSize(fontSize.tableHeader).fillColor(colors.tableHeaderText);
        doc.text('NO.', colNoX, headerTextY, {
          width: colNoW,
          align: 'center',
          characterSpacing: letterSpacing.tableHeader,
          lineBreak: false,
        });
        doc.text('DESCRIPTION', colDescX + tableStyle.cellPaddingX, headerTextY, {
          width: colDescW - tableStyle.cellPaddingX * 2,
          align: 'left',
          characterSpacing: letterSpacing.tableHeader,
          lineBreak: false,
        });
        doc.text('QTY', colQtyX, headerTextY, {
          width: colQtyW,
          align: 'center',
          characterSpacing: letterSpacing.tableHeader,
          lineBreak: false,
        });
        doc.text('UNIT PRICE', colUnitX, headerTextY, {
          width: colUnitW - tableStyle.cellPaddingX,
          align: 'right',
          characterSpacing: letterSpacing.tableHeader,
          lineBreak: false,
        });
        doc.text('AMOUNT', colAmtX, headerTextY, {
          width: colAmtW - tableStyle.cellPaddingX,
          align: 'right',
          characterSpacing: letterSpacing.tableHeader,
          lineBreak: false,
        });

        curY += tableStyle.headerHeight;
      };

      drawTableHeader();

      displayItems.forEach((item, index) => {
        const descText = renderText(toSafeString(item.description, 'Service Item'));
        const qtyText = renderText(toSafeString(item.qty, '1'));
        const descWidth = colDescW - tableStyle.cellPaddingX * 2;
        const descFont = pickFont(descText, 'regular');

        doc.font(descFont).fontSize(fontSize.tableCell);
        const measuredDescH = doc.heightOfString(descText, {
          width: descWidth,
          lineGap: 2,
        });
        const rowH = Math.max(tableStyle.rowMinHeight, measuredDescH + tableStyle.cellPaddingY * 2);

        ensureSpace(rowH + 6, drawTableHeader);

        const textY = curY + tableStyle.cellPaddingY + 0.5;
        doc
          .font(fonts.regular)
          .fontSize(fontSize.tableCell)
          .fillColor(colors.secondary)
          .text(String(item.no || index + 1), colNoX, textY, {
            width: colNoW,
            align: 'center',
            lineBreak: false,
          });

        doc
          .font(descFont)
          .fontSize(fontSize.tableCell)
          .fillColor(colors.text)
          .text(descText, colDescX + tableStyle.cellPaddingX, textY, {
            width: descWidth,
            lineGap: 2,
          });

        doc
          .font(pickFont(qtyText, 'regular'))
          .fontSize(fontSize.tableCell)
          .fillColor(colors.secondary)
          .text(qtyText, colQtyX, textY, { width: colQtyW, align: 'center', lineBreak: false });

        doc
          .font(fonts.regular)
          .fontSize(fontSize.tableCell)
          .fillColor(colors.text)
          .text(formatRupiah(item.unitPrice), colUnitX, textY, {
            width: colUnitW - tableStyle.cellPaddingX,
            align: 'right',
            lineBreak: false,
          });

        doc
          .font(fonts.medium)
          .fontSize(fontSize.tableCell)
          .fillColor(colors.text)
          .text(formatRupiah(item.amount), colAmtX, textY, {
            width: colAmtW - tableStyle.cellPaddingX,
            align: 'right',
            lineBreak: false,
          });

        curY += rowH;
        doc
          .save()
          .strokeColor(colors.border)
          .lineWidth(tableStyle.borderWidth)
          .moveTo(leftX, curY)
          .lineTo(rightX, curY)
          .stroke()
          .restore();
      });

      curY += sectionSpacing.afterTable;

      // =========================================================================
      // AREA E — PAYMENT AREA (Asymmetric 2-Column Editorial Composition)
      // Left: Payment Information ledger (zero icons/cards)
      // Right: Payment Summary with dominant bold Deep Green TOTAL focal point
      // =========================================================================
      const estimatedPaymentH = uniqueCode > 0 ? 128 : 112;
      ensureSpace(estimatedPaymentH);

      const payTopY = curY;
      const payLeftW = contentWidth * 0.51;
      const payRightW = contentWidth - payLeftW - spacing.columnGap;
      const payRightX = leftX + payLeftW + spacing.columnGap;

      // Left — PAYMENT INFORMATION
      const pRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        'Payment Information',
        leftX,
        payTopY,
        payLeftW
      );
      const pLabelW = 86;
      const pValX = leftX + pLabelW + 8;
      const pValW = payLeftW - pLabelW - 8;

      const payMethodText = renderText(toSafeString(safePayment.paymentMethod, 'ArtoPay Gateway'));
      const payProviderText = renderText(toSafeString(safePayment.paymentProvider, 'ArtoPay'));
      const payRefText = renderText(
        toSafeString(safePayment.paymentReference || safePayment.paymentId, bookingCode)
      );
      const payDateText = renderText(toSafeString(safePayment.paymentDate || safePayment.paidAt, '-'));
      const payStatusLabel = isPaid ? 'PAID — Lunas Terverifikasi' : 'PENDING PAYMENT';

      const paymentRows: Array<{ label: string; value: string; color?: string; bold?: boolean }> = [
        { label: 'Payment Method', value: payMethodText },
        { label: 'Provider', value: payProviderText },
        { label: 'Reference', value: payRefText },
        { label: 'Payment Date', value: payDateText },
        {
          label: 'Status',
          value: payStatusLabel,
          color: isPaid ? colors.primary : colors.secondary,
          bold: true,
        },
      ];

      let pY = pRuleY + 11;
      paymentRows.forEach((row) => {
        doc
          .font(fonts.regular)
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(row.label, leftX, pY, { width: pLabelW, lineBreak: false });

        const vFont = pickFont(row.value, row.bold ? 'bold' : 'regular');
        doc.font(vFont).fontSize(fontSize.body);
        const vH = doc.heightOfString(row.value, { width: pValW, lineGap: 1.4 });
        doc
          .fillColor(row.color || colors.text)
          .text(row.value, pValX, pY, { width: pValW, lineGap: 1.4 });

        pY += Math.max(16.5, vH + 4.5);
      });

      // Right — PAYMENT SUMMARY (Hero TOTAL focal point)
      const sRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        'Payment Summary',
        payRightX,
        payTopY,
        payRightW
      );
      let sY = sRuleY + 11;

      const drawSummaryLine = (
        label: string,
        value: string,
        valueColor: string,
        isStrong = false
      ) => {
        doc
          .font(isStrong ? fonts.medium : fonts.regular)
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(label, payRightX, sY, { width: payRightW * 0.52, lineBreak: false });
        doc
          .font(isStrong ? fonts.bold : fonts.regular)
          .fontSize(fontSize.body)
          .fillColor(valueColor)
          .text(value, payRightX + payRightW * 0.42, sY, {
            width: payRightW * 0.58,
            align: 'right',
            lineBreak: false,
          });
        sY += 16.5;
      };

      drawSummaryLine('Subtotal', formatRupiah(subtotal), colors.text, true);
      drawSummaryLine(
        'Discount',
        discount > 0 ? `- ${formatRupiah(discount)}` : 'Rp 0',
        colors.text,
        false
      );
      if (uniqueCode > 0) {
        drawSummaryLine('Unique Code', `+ ${formatRupiah(uniqueCode)}`, colors.text, false);
      }

      // Soft green tint strictly ONLY on TOTAL strip (top accent hairline + clean bottom rule)
      const totalStripY = sY + 5;
      const totalStripH = 38;
      doc.save();
      doc.rect(payRightX, totalStripY, payRightW, totalStripH).fill(colors.softGreenBg);
      doc
        .strokeColor(colors.primary)
        .lineWidth(borderWidth.accent)
        .moveTo(payRightX, totalStripY)
        .lineTo(payRightX + payRightW, totalStripY)
        .stroke();
      doc
        .strokeColor(colors.border)
        .lineWidth(borderWidth.hairline)
        .moveTo(payRightX, totalStripY + totalStripH)
        .lineTo(payRightX + payRightW, totalStripY + totalStripH)
        .stroke();
      doc.restore();

      doc
        .font(fonts.bold)
        .fontSize(fontSize.totalLabel)
        .fillColor(colors.primary)
        .text('TOTAL', payRightX + 10, totalStripY + 14.5, {
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });

      doc
        .font(fonts.bold)
        .fontSize(fontSize.totalValue)
        .fillColor(colors.primary)
        .text(formatRupiah(finalTotal), payRightX + 58, totalStripY + 10, {
          width: payRightW - 68,
          align: 'right',
          lineBreak: false,
        });

      curY = Math.max(pY, totalStripY + totalStripH) + sectionSpacing.afterPayment;

      // =========================================================================
      // AREA F — TERMS & NOTES (Simple Full-Width Numbered List, Zero Icons)
      // =========================================================================
      const extraNote = renderText(toSafeString(safeData.notes, ''));
      const measureTermsHeight = (): number => {
        let totalH = 22;
        doc.font(fonts.regular).fontSize(fontSize.terms);
        DEFAULT_TERMS.forEach((t) => {
          totalH += doc.heightOfString(t, { width: contentWidth - 16, lineGap: 1.6 }) + 4.5;
        });
        if (extraNote) {
          totalH += 16 + doc.heightOfString(extraNote, { width: contentWidth - 16, lineGap: 1.6 });
        }
        return totalH;
      };

      ensureSpace(measureTermsHeight());

      const termsRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        'Terms & Notes',
        leftX,
        curY,
        contentWidth
      );
      let termY = termsRuleY + 9;

      DEFAULT_TERMS.forEach((termText, idx) => {
        doc
          .font(fonts.bold)
          .fontSize(fontSize.terms)
          .fillColor(colors.primary)
          .text(`${idx + 1}.`, leftX, termY, { width: 12, lineBreak: false });

        doc.font(fonts.regular).fontSize(fontSize.terms);
        const h = doc.heightOfString(termText, { width: contentWidth - 16, lineGap: 1.6 });
        doc
          .fillColor(colors.secondary)
          .text(termText, leftX + 16, termY, { width: contentWidth - 16, lineGap: 1.6 });

        termY += h + 4.5;
      });

      if (extraNote) {
        termY += 4;
        doc
          .font(fonts.medium)
          .fontSize(fontSize.termsNoteLabel)
          .fillColor(colors.text)
          .text('Note:', leftX + 16, termY, { lineBreak: false });
        const noteFont = pickFont(extraNote, 'regular');
        doc.font(noteFont).fontSize(fontSize.terms);
        const noteX = leftX + 42;
        const noteW = contentWidth - 42;
        const noteH = doc.heightOfString(extraNote, { width: noteW, lineGap: 1.6 });
        doc.fillColor(colors.secondary).text(extraNote, noteX, termY, {
          width: noteW,
          lineGap: 1.6,
        });
        termY += noteH;
      }

      // =========================================================================
      // AREA G — VERIFICATION FOOTER (Minimalist, Hairline Rule Only, Bottom Anchor)
      // =========================================================================
      const vHash = toSafeString(safeData.verificationHash, `SJ-VERIFIED-${bookingCode}-0238895Z`);

      if (termY + spacing.footerReserveGap > footerAnchorY) {
        doc.addPage();
        drawContinuationHeader();
      }

      const finalRange = doc.bufferedPageRange();
      const finalTotalPages = finalRange.count;
      doc.switchToPage(finalRange.start + finalTotalPages - 1);

      const footerY = footerAnchorY;
      doc.save();
      doc
        .strokeColor(colors.border)
        .lineWidth(borderWidth.subtle)
        .moveTo(leftX, footerY)
        .lineTo(rightX, footerY)
        .stroke();
      doc.restore();

      const sealX = leftX + 9;
      const sealY = footerY + 23;
      drawMinimalVerificationSeal(doc, sealX, sealY, 8);

      const vTextX = sealX + 16;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.small)
        .fillColor(colors.secondary)
        .text('Kode Verifikasi:', vTextX, footerY + 13.5, {
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });

      doc
        .font(fonts.bold)
        .fontSize(fontSize.verificationCode)
        .fillColor(colors.text)
        .text(vHash, vTextX, footerY + 23.5, {
          width: contentWidth * 0.56,
          lineBreak: false,
        });

      doc
        .font(fonts.bold)
        .fontSize(fontSize.footerStatus)
        .fillColor(colors.primary)
        .text('Dokumen Resmi Sah', rightX - 180, footerY + 14, {
          width: 180,
          align: 'right',
          lineBreak: false,
        });

      doc
        .save()
        .rect(rightX - 24, footerY + 25.5, 24, 1.8)
        .fill(colors.accent)
        .restore();

      doc
        .font(fonts.regular)
        .fontSize(fontSize.small)
        .fillColor(colors.secondary)
        .text('Smart Journey  ·  PT Sawah Jaya Trans', rightX - 200, footerY + 31, {
          width: 200,
          align: 'right',
          lineBreak: false,
        });

      // Multi-page indicator safely stamped with bottom margin temporarily zeroed.
      if (finalTotalPages > 1) {
        for (let i = 0; i < finalTotalPages; i++) {
          doc.switchToPage(finalRange.start + i);
          const prevBottom = doc.page.margins.bottom;
          doc.page.margins.bottom = 0;
          doc
            .font(fonts.regular)
            .fontSize(fontSize.small)
            .fillColor(colors.secondary)
            .text(
              `Page ${i + 1} of ${finalTotalPages}`,
              leftX,
              page.height - pageMargin.bottom + 10,
              {
                width: contentWidth,
                align: 'right',
                lineBreak: false,
              }
            );
          doc.page.margins.bottom = prevBottom;
        }
      }

      doc.end();
    } catch (err) {
      safeReject(err);
    }
  });
}
