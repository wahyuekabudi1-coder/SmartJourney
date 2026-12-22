import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';
import {
  FinalSummaryPdfInput,
  GeneratePdfOptions,
  InvoiceLineItem,
} from './generatePrivateTourPdf';
import {
  PDF_THEME,
  hasNonWinAnsiGlyphs,
  resolveThemeFonts,
  ResolvedPdfFonts,
} from './pdfTheme';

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
      // Ignore unreadable candidate path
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
  imgPath: string,
  x: number,
  y: number,
  imageOptions: PDFKit.Mixins.ImageOption
): boolean {
  try {
    doc.image(imgPath, x, y, imageOptions);
    return true;
  } catch (err: any) {
    console.warn('[PDF Preview Logo Fallback]', {
      message: err?.message || String(err),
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

  // Keep unique payment code cleanly isolated inside PAYMENT SUMMARY (avoiding double counting).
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
    const baseAmount = payBaseAmount > 0 ? payBaseAmount : Math.max(0, payTotalPaid - payUniqueCode + payDiscount);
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

  // Renumber sequentially after isolating unique payment code.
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

function drawSectionHeading(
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

  const lineY = y + fontSize.section + 6;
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

function drawMinimalVerificationMark(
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
    .lineTo(cx - radius * 0.1, cy + radius * 0.36)
    .lineTo(cx + radius * 0.44, cy - radius * 0.3)
    .stroke();
  doc.restore();
}

/**
 * Generates the redesigned Luxury Minimalist Corporate Invoice PDF preview.
 * All visual tokens (fonts, sizes, colors, spacing, margins, table styles) are read
 * strictly from `PDF_THEME` (`src/server/pdfTheme.ts`).
 */
export function generatePrivateTourPdfPreview(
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
      const participantsNames = Array.isArray(safeTrip.participantsNames)
        ? safeTrip.participantsNames
        : [];
      const guestCount = Math.max(
        1,
        Math.round(toSafeNumber(safeTrip.participantsCount, participantsNames.length || 1))
      );

      const companyLegalName = toSafeString(rawCompany.legalName || rawCompany.name, DEFAULT_COMPANY.legalName);
      const companyNpwp = toSafeString(rawCompany.npwp, DEFAULT_COMPANY.npwp);
      const companyAddress = toSafeString(rawCompany.address, DEFAULT_COMPANY.address);
      const companyWhatsapp = toSafeString(rawCompany.phone, DEFAULT_COMPANY.whatsapp);
      const companyEmail = toSafeString(rawCompany.email, DEFAULT_COMPANY.email);
      const companyWebsite = toSafeString(rawCompany.website, DEFAULT_COMPANY.website);

      const { colors, fontSize, letterSpacing, lineHeight, page, pageMargin, spacing, sectionSpacing, tableStyle, borderWidth, radius } = PDF_THEME;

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
        if (!pdfBuffer || pdfBuffer.length < 8 || pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
          safeReject(new Error(`Generated PDF preview stream produced invalid buffer (length=${pdfBuffer?.length || 0})`));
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
        const headerY = pageMargin.top;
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
        const sepY = headerY + 14;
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

      // Clean dominant white canvas
      paintPageBackground();

      // =========================================================================
      // 1. HEADER — Brand Logo (Original) & Corporate Identity
      // =========================================================================
      const logoPath = resolveLogoPath(options);
      const headerTopY = curY;
      const logoSize = spacing.headerLogoSize;
      let headerLogoDrawn = false;

      if (logoPath) {
        headerLogoDrawn = safeDrawImage(doc, logoPath, leftX, headerTopY + 5, {
          fit: [logoSize, logoSize],
        });
      }

      const brandTextX = headerLogoDrawn ? leftX + logoSize + spacing.headerLogoGap : leftX;
      doc
        .font(fonts.bold)
        .fontSize(fontSize.brandTitle)
        .fillColor(colors.text)
        .text(DEFAULT_COMPANY.brand, brandTextX, headerTopY + 9, { lineBreak: false });

      // Small restrained gold accent rule (#FFEC8C)
      const goldRuleY = headerTopY + 30;
      doc
        .save()
        .rect(brandTextX, goldRuleY, spacing.goldRuleWidth, spacing.goldRuleHeight)
        .fill(colors.accent)
        .restore();

      doc
        .font(fonts.regular)
        .fontSize(fontSize.brandTagline)
        .fillColor(colors.secondary)
        .text(DEFAULT_COMPANY.tagline, brandTextX, goldRuleY + 6, {
          characterSpacing: letterSpacing.tagline,
          lineBreak: false,
        });

      // Vertical hairline divider between brand and corporate details
      const dividerX = leftX + spacing.headerDividerOffset;
      const companyX = dividerX + 18;
      const companyW = rightX - companyX;

      doc
        .save()
        .strokeColor(colors.border)
        .lineWidth(borderWidth.hairline)
        .moveTo(dividerX, headerTopY + 2)
        .lineTo(dividerX, headerTopY + 62)
        .stroke()
        .restore();

      let compY = headerTopY;
      doc
        .font(fonts.bold)
        .fontSize(fontSize.companyName)
        .fillColor(colors.text)
        .text(companyLegalName, companyX, compY, { width: companyW, lineBreak: false });

      compY += 12;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(`NPWP ${companyNpwp}`, companyX, compY, { width: companyW, lineBreak: false });

      compY += 10.5;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(companyAddress, companyX, compY, { width: companyW, lineBreak: false });

      compY += 10.5;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.text)
        .text(`WhatsApp: ${companyWhatsapp}`, companyX, compY, { width: companyW, lineBreak: false });

      compY += 10.5;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(`Email: ${companyEmail}`, companyX, compY, { width: companyW, lineBreak: false });

      compY += 10.5;
      doc
        .font(fonts.medium)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.primary)
        .text(companyWebsite, companyX, compY, { width: companyW, lineBreak: false });

      const headerBottomY = Math.max(headerTopY + logoSize + 14, compY + 14);
      doc
        .save()
        .strokeColor(colors.border)
        .lineWidth(borderWidth.subtle)
        .moveTo(leftX, headerBottomY)
        .lineTo(rightX, headerBottomY)
        .stroke();
      doc
        .rect(leftX, headerBottomY - spacing.headerAccentBarHeight / 2, spacing.headerAccentBarWidth, spacing.headerAccentBarHeight)
        .fill(colors.primary)
        .restore();

      curY = headerBottomY + sectionSpacing.afterHeader;

      // =========================================================================
      // 2. INVOICE TITLE, SERVICE CATEGORY & STATUS
      // =========================================================================
      const titleTopY = curY;
      const leftTitleW = contentWidth * 0.62;
      const rightMetaW = contentWidth * 0.36;
      const rightMetaX = rightX - rightMetaW;

      doc
        .font(fonts.bold)
        .fontSize(fontSize.invoiceTitle)
        .fillColor(colors.text)
        .text('INVOICE', leftX, titleTopY, {
          width: leftTitleW,
          characterSpacing: letterSpacing.title,
          lineBreak: false,
        });

      doc
        .font(fonts.medium)
        .fontSize(fontSize.serviceSubtitle)
        .fillColor(colors.primary)
        .text(serviceCategoryTitle, leftX, titleTopY + 30, {
          width: leftTitleW,
          lineBreak: false,
        });

      doc
        .font(fonts.medium)
        .fontSize(fontSize.docSubtitle)
        .fillColor(colors.text)
        .text('Official Booking Confirmation & Receipt', leftX, titleTopY + 48, {
          width: leftTitleW,
          lineBreak: false,
        });

      doc
        .font(fonts.regular)
        .fontSize(fontSize.docSubtitleMuted)
        .fillColor(colors.secondary)
        .text('Booking Summary & Payment Receipt', leftX, titleTopY + 60, {
          width: leftTitleW,
          lineBreak: false,
        });

      // Right: understated rectangular status indicator (no giant pill button)
      const statusText = isPaid ? 'PAID  /  LUNAS' : 'PENDING  /  MENUNGGU';
      const badgeW = 128;
      const badgeH = 23;
      const badgeX = rightX - badgeW;
      const badgeY = titleTopY + 3;

      doc.save();
      doc
        .roundedRect(badgeX, badgeY, badgeW, badgeH, radius.small)
        .fill(isPaid ? colors.softGreenBg : colors.pendingBg);
      doc
        .roundedRect(badgeX, badgeY, badgeW, badgeH, radius.small)
        .strokeColor(isPaid ? colors.primary : colors.pendingBorder)
        .lineWidth(borderWidth.subtle)
        .stroke();
      doc.restore();

      doc
        .font(fonts.bold)
        .fontSize(fontSize.statusBadge)
        .fillColor(isPaid ? colors.primary : colors.pendingText)
        .text(statusText, badgeX, badgeY + (badgeH - fontSize.statusBadge) / 2 - 0.5, {
          width: badgeW,
          align: 'center',
          characterSpacing: letterSpacing.badge,
          lineBreak: false,
        });

      doc
        .font(fonts.regular)
        .fontSize(fontSize.invoiceNumberLabel)
        .fillColor(colors.secondary)
        .text('INVOICE NO.', rightMetaX, badgeY + badgeH + 13, {
          width: rightMetaW,
          align: 'right',
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });

      doc
        .font(fonts.bold)
        .fontSize(fontSize.invoiceNumberValue)
        .fillColor(colors.text)
        .text(invoiceNum, rightMetaX, badgeY + badgeH + 23, {
          width: rightMetaW,
          align: 'right',
          lineBreak: false,
        });

      curY = titleTopY + 68 + sectionSpacing.afterTitle;

      // =========================================================================
      // 3. BOOKING INFORMATION — Clean Borderless 2-Column Editorial Grid
      // =========================================================================
      const bookingLineY = drawSectionHeading(doc, fonts, 'Booking Information', leftX, curY, contentWidth);
      const infoTopY = bookingLineY + 10;

      const leftInfoW = contentWidth * 0.4;
      const colGap = spacing.columnGap;
      const infoDividerX = leftX + leftInfoW + colGap / 2;
      const rightInfoX = infoDividerX + colGap / 2;
      const rightInfoW = rightX - rightInfoX;

      // Left Column: Booking ID, Booking Date, Travel Date
      let lY = infoTopY;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text('BOOKING ID', leftX, lY, { width: leftInfoW, characterSpacing: letterSpacing.label, lineBreak: false });
      doc
        .font(fonts.bold)
        .fontSize(fontSize.valueStrong)
        .fillColor(colors.primary)
        .text(bookingCode, leftX, lY + 9.5, { width: leftInfoW, lineBreak: false });

      lY += 26;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text('BOOKING DATE', leftX, lY, { width: leftInfoW, characterSpacing: letterSpacing.label, lineBreak: false });
      doc
        .font(pickFont(bookingDate, 'regular'))
        .fontSize(fontSize.value)
        .fillColor(colors.text)
        .text(renderText(bookingDate), leftX, lY + 9.5, { width: leftInfoW, lineBreak: false });

      lY += 26;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text('TRAVEL DATE', leftX, lY, { width: leftInfoW, characterSpacing: letterSpacing.label, lineBreak: false });
      const travelBadgeH = 17;
      const travelBadgeY = lY + 9.5;
      const safeTravelDate = renderText(travelDateVal);
      const travelTextW = Math.min(leftInfoW - 8, Math.max(96, doc.font(pickFont(safeTravelDate, 'medium')).fontSize(fontSize.value).widthOfString(safeTravelDate) + 16));
      doc.save();
      doc.roundedRect(leftX, travelBadgeY, travelTextW, travelBadgeH, radius.tiny).fill(colors.softGreenBg);
      doc.restore();
      doc
        .font(pickFont(safeTravelDate, 'medium'))
        .fontSize(fontSize.value)
        .fillColor(colors.primary)
        .text(safeTravelDate, leftX + 8, travelBadgeY + 4.3, { width: travelTextW - 12, lineBreak: false });

      const leftInfoEndY = travelBadgeY + travelBadgeH;

      // Right Column: Customer Name, Phone/WhatsApp, Email, Nationality, Number of Pax
      const rightLabelW = 104;
      const rightValX = rightInfoX + rightLabelW + 8;
      const rightValW = rightInfoW - rightLabelW - 8;

      const customerRows: Array<{ label: string; value: string; strong?: boolean }> = [
        { label: 'Customer Name', value: renderText(custName), strong: true },
        { label: 'Customer Phone', value: renderText(custPhone) },
        { label: 'Customer Email', value: renderText(custEmail) },
        { label: 'Nationality', value: renderText(custNationality) },
        { label: 'Number of Pax', value: `${guestCount} Pax`, strong: true },
      ];

      let rY = infoTopY;
      customerRows.forEach((row) => {
        doc
          .font(fonts.regular)
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(row.label, rightInfoX, rY, { width: rightLabelW, lineBreak: false });

        const valFont = pickFont(row.value, row.strong ? 'medium' : 'regular');
        doc.font(valFont).fontSize(fontSize.body);
        const valHeight = doc.heightOfString(row.value, { width: rightValW, lineGap: 1.2 });
        doc
          .fillColor(colors.text)
          .text(row.value, rightValX, rY, { width: rightValW, lineGap: 1.2 });

        rY += Math.max(15.5, valHeight + 4.5);
      });

      const rightInfoEndY = rY - 2;
      const infoEndY = Math.max(leftInfoEndY, rightInfoEndY);

      doc
        .save()
        .strokeColor(colors.border)
        .lineWidth(borderWidth.hairline)
        .moveTo(infoDividerX, infoTopY)
        .lineTo(infoDividerX, infoEndY)
        .stroke()
        .restore();

      const infoBottomRuleY = infoEndY + 10;
      doc
        .save()
        .strokeColor(colors.border)
        .lineWidth(borderWidth.hairline)
        .moveTo(leftX, infoBottomRuleY)
        .lineTo(rightX, infoBottomRuleY)
        .stroke()
        .restore();

      curY = infoBottomRuleY + sectionSpacing.afterBookingInfo;

      // =========================================================================
      // 4. TRANSACTION DETAILS TABLE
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
        doc
          .roundedRect(leftX, curY, contentWidth, tableStyle.headerHeight, tableStyle.headerRadius)
          .fill(colors.primary);
        doc.restore();

        const headerTextY = curY + (tableStyle.headerHeight - fontSize.tableHeader) / 2 - 0.5;
        doc.font(fonts.bold).fontSize(fontSize.tableHeader).fillColor(colors.tableHeaderText);
        doc.text('No.', colNoX, headerTextY, { width: colNoW, align: 'center', lineBreak: false });
        doc.text('Description / Detail Transaksi', colDescX + tableStyle.cellPaddingX, headerTextY, {
          width: colDescW - tableStyle.cellPaddingX * 2,
          align: 'left',
          lineBreak: false,
        });
        doc.text('Qty', colQtyX, headerTextY, { width: colQtyW, align: 'center', lineBreak: false });
        doc.text('Unit Price', colUnitX, headerTextY, {
          width: colUnitW - tableStyle.cellPaddingX,
          align: 'right',
          lineBreak: false,
        });
        doc.text('Amount', colAmtX, headerTextY, {
          width: colAmtW - tableStyle.cellPaddingX,
          align: 'right',
          lineBreak: false,
        });

        curY += tableStyle.headerHeight;
      };

      const txSectionLineY = drawSectionHeading(doc, fonts, 'Transaction Details', leftX, curY, contentWidth);
      curY = txSectionLineY + 10;
      drawTableHeader();

      displayItems.forEach((item, index) => {
        const descText = renderText(toSafeString(item.description, 'Service Item'));
        const qtyText = renderText(toSafeString(item.qty, '1'));
        const descWidth = colDescW - tableStyle.cellPaddingX * 2;
        const descFont = pickFont(descText, 'regular');

        doc.font(descFont).fontSize(fontSize.tableCell);
        const measuredDescH = doc.heightOfString(descText, {
          width: descWidth,
          lineGap: 1.8,
        });
        const rowH = Math.max(tableStyle.rowMinHeight, measuredDescH + tableStyle.cellPaddingY * 2);

        ensureSpace(rowH + 6, drawTableHeader);

        if (tableStyle.zebraBg && index % 2 === 1) {
          doc.save().rect(leftX, curY, contentWidth, rowH).fill(tableStyle.zebraBg).restore();
        } else {
          doc.save().rect(leftX, curY, contentWidth, rowH).fill(colors.white).restore();
        }

        const textY = curY + tableStyle.cellPaddingY + 0.5;
        doc
          .font(fonts.regular)
          .fontSize(fontSize.tableCell)
          .fillColor(colors.secondary)
          .text(String(item.no || index + 1), colNoX, textY, { width: colNoW, align: 'center', lineBreak: false });

        doc
          .font(descFont)
          .fontSize(fontSize.tableCell)
          .fillColor(colors.text)
          .text(descText, colDescX + tableStyle.cellPaddingX, textY, {
            width: descWidth,
            lineGap: 1.8,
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
      // 5. PAYMENT INFORMATION & PAYMENT SUMMARY (SIDE BY SIDE)
      // =========================================================================
      const estimatedPaymentBlockH = uniqueCode > 0 ? 132 : 114;
      ensureSpace(estimatedPaymentBlockH);

      const payBlockTopY = curY;
      const payLeftW = contentWidth * 0.54;
      const payRightW = contentWidth - payLeftW - spacing.columnGap;
      const payRightX = leftX + payLeftW + spacing.columnGap;

      // Left: PAYMENT INFORMATION
      const pLineY = drawSectionHeading(doc, fonts, 'Payment Information', leftX, payBlockTopY, payLeftW);
      const pLabelW = 92;
      const pValX = leftX + pLabelW + 8;
      const pValW = payLeftW - pLabelW - 8;

      const payMethodText = renderText(toSafeString(safePayment.paymentMethod, 'ArtoPay Gateway'));
      const payProviderText = renderText(toSafeString(safePayment.paymentProvider, 'ArtoPay'));
      const payRefText = renderText(toSafeString(safePayment.paymentReference || safePayment.paymentId, bookingCode));
      const payDateText = renderText(toSafeString(safePayment.paymentDate || safePayment.paidAt, '-'));
      const payStatusLabel = isPaid ? 'PAID — Lunas Terverifikasi' : 'PENDING PAYMENT';

      const paymentRows: Array<{ label: string; value: string; color?: string; bold?: boolean }> = [
        { label: 'Payment Method', value: payMethodText },
        { label: 'Payment Provider', value: payProviderText },
        { label: 'Payment Reference', value: payRefText },
        { label: 'Payment Date', value: payDateText },
        {
          label: 'Payment Status',
          value: payStatusLabel,
          color: isPaid ? colors.primary : colors.pendingText,
          bold: true,
        },
      ];

      let pY = pLineY + 10;
      paymentRows.forEach((row) => {
        doc
          .font(fonts.regular)
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(row.label, leftX, pY, { width: pLabelW, lineBreak: false });

        const vFont = pickFont(row.value, row.bold ? 'bold' : 'regular');
        doc.font(vFont).fontSize(fontSize.body);
        const vH = doc.heightOfString(row.value, { width: pValW, lineGap: 1.2 });
        doc
          .fillColor(row.color || colors.text)
          .text(row.value, pValX, pY, { width: pValW, lineGap: 1.2 });

        pY += Math.max(15.5, vH + 4);
      });

      // Right: PAYMENT SUMMARY
      const sLineY = drawSectionHeading(doc, fonts, 'Payment Summary', payRightX, payBlockTopY, payRightW);
      let sY = sLineY + 10;

      const drawSummaryRow = (label: string, value: string, valueColor: string, isBold = false) => {
        doc
          .font(isBold ? fonts.medium : fonts.regular)
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(label, payRightX, sY, { width: payRightW * 0.52, lineBreak: false });
        doc
          .font(isBold ? fonts.bold : fonts.regular)
          .fontSize(fontSize.body)
          .fillColor(valueColor)
          .text(value, payRightX + payRightW * 0.45, sY, {
            width: payRightW * 0.55,
            align: 'right',
            lineBreak: false,
          });
        sY += 16;
      };

      drawSummaryRow('Subtotal', formatRupiah(subtotal), colors.text, true);
      drawSummaryRow(
        'Discount',
        discount > 0 ? `- ${formatRupiah(discount)}` : 'Rp 0',
        discount > 0 ? colors.discountText : colors.secondary,
        discount > 0
      );
      if (uniqueCode > 0) {
        drawSummaryRow('Unique Payment Code', `+ ${formatRupiah(uniqueCode)}`, colors.text, false);
      }

      // Subtle Total Strip (#F4F8F5 background + clean #315B4F top hairline)
      const totalStripY = sY + 4;
      const totalStripH = 32;
      doc.save();
      doc.rect(payRightX, totalStripY, payRightW, totalStripH).fill(colors.softGreenBg);
      doc
        .strokeColor(colors.primary)
        .lineWidth(borderWidth.accent)
        .moveTo(payRightX, totalStripY)
        .lineTo(payRightX + payRightW, totalStripY)
        .stroke();
      doc.restore();

      doc
        .font(fonts.bold)
        .fontSize(fontSize.totalLabel)
        .fillColor(colors.primary)
        .text('TOTAL', payRightX + 10, totalStripY + 11, {
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });

      doc
        .font(fonts.bold)
        .fontSize(fontSize.totalValue)
        .fillColor(colors.primary)
        .text(formatRupiah(finalTotal), payRightX + 64, totalStripY + 8.5, {
          width: payRightW - 74,
          align: 'right',
          lineBreak: false,
        });

      curY = Math.max(pY, totalStripY + totalStripH) + sectionSpacing.afterPayment;

      // =========================================================================
      // 6. TERMS & NOTES
      // =========================================================================
      const extraNote = renderText(toSafeString(safeData.notes, ''));
      const measureTermsHeight = (): number => {
        let totalH = 22;
        doc.font(fonts.regular).fontSize(fontSize.terms);
        DEFAULT_TERMS.forEach((t) => {
          totalH += doc.heightOfString(t, { width: contentWidth - 18, lineGap: 1.6 }) + 4.5;
        });
        if (extraNote) {
          totalH += 16 + doc.heightOfString(extraNote, { width: contentWidth - 18, lineGap: 1.6 });
        }
        return totalH;
      };

      ensureSpace(measureTermsHeight());

      const termsLineY = drawSectionHeading(doc, fonts, 'Terms & Notes', leftX, curY, contentWidth);
      let termY = termsLineY + 9;

      DEFAULT_TERMS.forEach((termText, idx) => {
        doc
          .font(fonts.bold)
          .fontSize(fontSize.terms)
          .fillColor(colors.primary)
          .text(`${idx + 1}.`, leftX, termY, { width: 14, lineBreak: false });

        doc.font(fonts.regular).fontSize(fontSize.terms);
        const h = doc.heightOfString(termText, { width: contentWidth - 18, lineGap: 1.6 });
        doc
          .fillColor(colors.secondary)
          .text(termText, leftX + 18, termY, { width: contentWidth - 18, lineGap: 1.6 });

        termY += h + 4.5;
      });

      if (extraNote) {
        termY += 5;
        doc
          .font(fonts.medium)
          .fontSize(fontSize.label)
          .fillColor(colors.text)
          .text('Additional Note:', leftX + 18, termY, { lineBreak: false });
        termY += 9.5;
        const noteFont = pickFont(extraNote, 'regular');
        doc.font(noteFont).fontSize(fontSize.terms);
        const noteH = doc.heightOfString(extraNote, { width: contentWidth - 18, lineGap: 1.6 });
        doc
          .fillColor(colors.secondary)
          .text(extraNote, leftX + 18, termY, { width: contentWidth - 18, lineGap: 1.6 });
        termY += noteH;
      }

      // =========================================================================
      // 7. VERIFICATION FOOTER (Last page, pinned cleanly near bottom margin)
      // =========================================================================
      const vHash = toSafeString(safeData.verificationHash, `SJ-VERIFIED-${bookingCode}-0238895Z`);
      const pageRange = doc.bufferedPageRange();
      const totalPages = pageRange.count;

      // Ensure footer never overlaps content on final page.
      if (termY + spacing.footerReserveGap > footerAnchorY) {
        doc.addPage();
        drawContinuationHeader();
      }

      const finalRange = doc.bufferedPageRange();
      const finalTotalPages = finalRange.count;
      doc.switchToPage(finalRange.start + finalTotalPages - 1);

      const footerY = footerAnchorY;
      doc.save();
      doc.rect(leftX, footerY, contentWidth, spacing.footerHeight).fill(colors.softGreenBg);
      doc
        .strokeColor(colors.border)
        .lineWidth(borderWidth.subtle)
        .moveTo(leftX, footerY)
        .lineTo(rightX, footerY)
        .stroke();
      doc.restore();

      const markX = leftX + 24;
      const markY = footerY + spacing.footerHeight / 2;
      drawMinimalVerificationMark(doc, markX, markY, 9.5);

      const vTextX = markX + 18;
      doc
        .font(fonts.regular)
        .fontSize(fontSize.small)
        .fillColor(colors.secondary)
        .text('DIGITAL VERIFICATION CODE', vTextX, footerY + 14.5, {
          characterSpacing: letterSpacing.label,
          lineBreak: false,
        });

      doc
        .font(fonts.bold)
        .fontSize(fontSize.verificationHash)
        .fillColor(colors.text)
        .text(vHash, vTextX, footerY + 25.5, {
          width: contentWidth * 0.56,
          lineBreak: false,
        });

      doc
        .font(fonts.bold)
        .fontSize(fontSize.footerTitle)
        .fillColor(colors.primary)
        .text('Dokumen Resmi Sah', rightX - 190, footerY + 15.5, {
          width: 176,
          align: 'right',
          lineBreak: false,
        });

      doc
        .font(fonts.regular)
        .fontSize(fontSize.small)
        .fillColor(colors.secondary)
        .text('Issued electronically by Smart Journey  ·  Valid without signature', rightX - 240, footerY + 28, {
          width: 226,
          align: 'right',
          lineBreak: false,
        });

      // Quiet page indicator only when multi-page (disable bottom margin check while stamping!)
      if (finalTotalPages > 1 || totalPages > 1) {
        for (let i = 0; i < finalTotalPages; i++) {
          doc.switchToPage(finalRange.start + i);
          const prevBottom = doc.page.margins.bottom;
          doc.page.margins.bottom = 0;
          doc
            .font(fonts.regular)
            .fontSize(fontSize.small)
            .fillColor(colors.secondary)
            .text(`Page ${i + 1} of ${finalTotalPages}`, leftX, page.height - pageMargin.bottom + 9, {
              width: contentWidth,
              align: 'right',
              lineBreak: false,
            });
          doc.page.margins.bottom = prevBottom;
        }
      }

      doc.end();
    } catch (err) {
      safeReject(err);
    }
  });
}
