import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';
import {
  PDF_THEME,
  hasNonWinAnsiGlyphs,
  resolveThemeFonts,
  ResolvedPdfFonts,
} from './pdfTheme';
import {
  formatCurrencyValue,
  formatExchangeRateLabel,
  normalizeSupportedCurrency,
  normalizeSupportedLanguage,
  roundConvertedAmount,
  type SupportedCurrency,
  type SupportedLanguage,
} from '../utils/exchangeRates';

export interface InvoiceLineItem {
  no?: number;
  description: string;
  qty: number | string;
  unitPrice: number;
  amount: number;
}

export interface FinalSummaryPdfInput {
  language?: SupportedLanguage | string;
  baseCurrency?: 'IDR';
  exchangeRate?: number;
  convertedAmount?: number;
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
    description?: string;
    departureDate: string;
    duration: string;
    participantsCount: number;
    participantsNames: string[];
    participantsManifest?: Array<{ name: string; nationality?: string }>;
    vehicleName: string;
    pickupLocation: string;
    dropoffLocation?: string;
    highlights?: string[];
    includes?: string[];
    itinerary?: any[];
  };
  items?: InvoiceLineItem[];
  payment: {
    baseAmount: number;
    uniqueCode: number;
    discount?: number;
    totalPaid: number;
    currency: string;
    baseCurrency?: 'IDR';
    exchangeRate?: number;
    convertedAmount?: number;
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

/**
 * Company identity MUST always remain in English regardless of booking language.
 */
const DEFAULT_COMPANY = {
  legalName: 'PT Sawah Jaya Trans',
  npwp: '20.876.765.7-657.000',
  taxLabel: 'Tax ID (NPWP)',
  address: 'Jl. Puntadewa No. 192, Tumpang, Malang, East Java, Indonesia',
  whatsapp: '+62 852-1234-7289',
  email: 'Info@sawahjayatrans.com',
  website: 'www.smartjourney.id',
  brand: 'Smart Journey',
  tagline: 'Go Beyond',
  bankingNote: 'Official Settlement Entity: PT Sawah Jaya Trans (Indonesia)',
} as const;

interface InvoiceI18n {
  invoiceTitle: string;
  docSubtitle: string;
  statusPaid: string;
  statusPending: string;
  invoiceNumberLabel: string;
  sectionBookingInfo: string;
  bookingIdLabel: string;
  bookingDateLabel: string;
  travelDateLabel: string;
  customerLabel: string;
  phoneLabel: string;
  emailLabel: string;
  nationalityLabel: string;
  paxLabel: string;
  paxUnit: string;
  pickupLabel: string;
  vehicleLabel: string;
  durationLabel: string;
  thNo: string;
  thDesc: string;
  thQty: string;
  thUnitPrice: string;
  thAmount: string;
  sectionPaymentInfo: string;
  payMethodLabel: string;
  providerLabel: string;
  referenceLabel: string;
  payDateLabel: string;
  statusLabel: string;
  payStatusPaid: string;
  payStatusPending: string;
  sectionPaymentSummary: string;
  subtotalLabel: string;
  discountLabel: string;
  uniqueCodeLabel: string;
  baseCurrencyLabel: string;
  exchangeRateLabel: string;
  bookingCurrencyLabel: string;
  convertedAmountLabel: string;
  totalLabel: string;
  baseIdrRefPrefix: string;
  rateMissingNote: string;
  sectionTripSummary: string;
  includesLabel: string;
  itineraryLabel: string;
  sectionTerms: string;
  noteLabel: string;
  verificationCodeLabel: string;
  officialDocLabel: string;
  pageLabel: (page: number, total: number) => string;
  serviceCategory: (cat: string) => string;
  terms: readonly string[];
}

const INVOICE_I18N: Record<SupportedLanguage, InvoiceI18n> = {
  id: {
    invoiceTitle: 'INVOICE',
    docSubtitle: 'Konfirmasi Pemesanan & Bukti Pembayaran Resmi',
    statusPaid: 'LUNAS',
    statusPending: 'MENUNGGU PEMBAYARAN',
    invoiceNumberLabel: 'NOMOR INVOICE',
    sectionBookingInfo: 'Informasi Pemesanan',
    bookingIdLabel: 'KODE BOOKING',
    bookingDateLabel: 'TANGGAL PESAN',
    travelDateLabel: 'TANGGAL PERJALANAN',
    customerLabel: 'Nama Tamu',
    phoneLabel: 'Telepon / WhatsApp',
    emailLabel: 'Email',
    nationalityLabel: 'Kewarganegaraan',
    paxLabel: 'Jumlah Peserta',
    paxUnit: 'Orang',
    pickupLabel: 'Lokasi Penjemputan',
    vehicleLabel: 'Armada / Kendaraan',
    durationLabel: 'Durasi',
    thNo: 'NO.',
    thDesc: 'DESKRIPSI LAYANAN',
    thQty: 'QTY',
    thUnitPrice: 'HARGA SATUAN',
    thAmount: 'JUMLAH',
    sectionPaymentInfo: 'Informasi Pembayaran',
    payMethodLabel: 'Metode',
    providerLabel: 'Penyedia',
    referenceLabel: 'Referensi',
    payDateLabel: 'Tanggal Bayar',
    statusLabel: 'Status',
    payStatusPaid: 'LUNAS TERVERIFIKASI',
    payStatusPending: 'MENUNGGU PEMBAYARAN',
    sectionPaymentSummary: 'Ringkasan Pembayaran',
    subtotalLabel: 'Subtotal',
    discountLabel: 'Diskon',
    uniqueCodeLabel: 'Kode Unik',
    baseCurrencyLabel: 'Mata Uang Dasar',
    exchangeRateLabel: 'Kurs Transaksi',
    bookingCurrencyLabel: 'Mata Uang Pilihan',
    convertedAmountLabel: 'Nilai Konversi',
    totalLabel: 'TOTAL',
    baseIdrRefPrefix: 'Dasar IDR:',
    rateMissingNote: 'Kurs historis tidak tersedia; nominal ditampilkan dalam IDR.',
    sectionTripSummary: 'Ringkasan Perjalanan',
    includesLabel: 'Sudah Termasuk',
    itineraryLabel: 'Rencana Perjalanan',
    sectionTerms: 'Syarat & Catatan',
    noteLabel: 'Catatan:',
    verificationCodeLabel: 'Kode Verifikasi:',
    officialDocLabel: 'Dokumen Resmi Sah',
    pageLabel: (p, t) => `Halaman ${p} dari ${t}`,
    serviceCategory: (c) => {
      if (c === 'Open Trip') return 'Open Trip';
      if (c === 'Airport Transfer') return 'Antar Jemput Bandara';
      if (c === 'Car Rental') return 'Sewa Mobil';
      if (c === 'Taxi Service') return 'Layanan Taksi';
      if (c === 'Event & Gathering') return 'Event & Gathering';
      return 'Private Tour';
    },
    terms: [
      'Dokumen invoice ini merupakan bukti konfirmasi pemesanan dan tanda terima pembayaran resmi yang sah dari Smart Journey (PT Sawah Jaya Trans).',
      'Rincian penjemputan dan armada telah terjadwal secara resmi. Harap siap di lokasi penjemputan 15 menit sebelum waktu keberangkatan.',
      'Dokumen ini dapat ditunjukkan langsung kepada pengemudi / tim penjemputan resmi Smart Journey saat hari keberangkatan.',
      'Bantuan operasional & perubahan jadwal dapat dikonfirmasikan melalui WhatsApp resmi Smart Journey di +62 852-1234-7289.',
    ],
  },
  en: {
    invoiceTitle: 'INVOICE',
    docSubtitle: 'Official Booking Confirmation & Receipt',
    statusPaid: 'PAID',
    statusPending: 'PENDING PAYMENT',
    invoiceNumberLabel: 'INVOICE NUMBER',
    sectionBookingInfo: 'Booking Information',
    bookingIdLabel: 'BOOKING ID',
    bookingDateLabel: 'BOOKING DATE',
    travelDateLabel: 'TRAVEL DATE',
    customerLabel: 'Customer',
    phoneLabel: 'Phone / WhatsApp',
    emailLabel: 'Email',
    nationalityLabel: 'Nationality',
    paxLabel: 'Number of Guests',
    paxUnit: 'Pax',
    pickupLabel: 'Pickup Location',
    vehicleLabel: 'Vehicle / Fleet',
    durationLabel: 'Duration',
    thNo: 'NO.',
    thDesc: 'DESCRIPTION',
    thQty: 'QTY',
    thUnitPrice: 'UNIT PRICE',
    thAmount: 'AMOUNT',
    sectionPaymentInfo: 'Payment Information',
    payMethodLabel: 'Payment Method',
    providerLabel: 'Provider',
    referenceLabel: 'Reference',
    payDateLabel: 'Payment Date',
    statusLabel: 'Status',
    payStatusPaid: 'PAID — Verified',
    payStatusPending: 'PENDING PAYMENT',
    sectionPaymentSummary: 'Payment Summary',
    subtotalLabel: 'Subtotal',
    discountLabel: 'Discount',
    uniqueCodeLabel: 'Unique Code',
    baseCurrencyLabel: 'Base Currency',
    exchangeRateLabel: 'Exchange Rate',
    bookingCurrencyLabel: 'Booking Currency',
    convertedAmountLabel: 'Converted Amount',
    totalLabel: 'TOTAL',
    baseIdrRefPrefix: 'Base IDR:',
    rateMissingNote: 'Historical exchange rate unavailable; amounts displayed in base IDR.',
    sectionTripSummary: 'Trip Overview & Highlights',
    includesLabel: 'Included',
    itineraryLabel: 'Itinerary Summary',
    sectionTerms: 'Terms & Notes',
    noteLabel: 'Note:',
    verificationCodeLabel: 'Verification Code:',
    officialDocLabel: 'Official Verified Document',
    pageLabel: (p, t) => `Page ${p} of ${t}`,
    serviceCategory: (c) => c,
    terms: [
      'This invoice serves as official booking confirmation and payment receipt issued by Smart Journey (PT Sawah Jaya Trans).',
      'Pickup details and vehicle assignment are officially scheduled. Please be ready at your pickup location 15 minutes before departure.',
      'Please present this document to your assigned Smart Journey driver or team upon pickup.',
      'For operational assistance or schedule changes, contact Smart Journey official WhatsApp at +62 852-1234-7289.',
    ],
  },
  zh: {
    invoiceTitle: '发票 / 确认单',
    docSubtitle: '官方预订确认单与付款收据',
    statusPaid: '已付款',
    statusPending: '待付款',
    invoiceNumberLabel: '发票编号',
    sectionBookingInfo: '预订信息',
    bookingIdLabel: '预订编号',
    bookingDateLabel: '预订日期',
    travelDateLabel: '出行日期',
    customerLabel: '游客姓名',
    phoneLabel: '电话 / WhatsApp',
    emailLabel: '电子邮箱',
    nationalityLabel: '国籍 / 地区',
    paxLabel: '参加人数',
    paxUnit: '人',
    pickupLabel: '接送地点',
    vehicleLabel: '行程车辆',
    durationLabel: '行程时长',
    thNo: '序号',
    thDesc: '服务项目说明',
    thQty: '数量',
    thUnitPrice: '单价',
    thAmount: '金额',
    sectionPaymentInfo: '付款信息',
    payMethodLabel: '付款方式',
    providerLabel: '支付平台',
    referenceLabel: '交易参考号',
    payDateLabel: '付款日期',
    statusLabel: '付款状态',
    payStatusPaid: '已付款 — 已核实',
    payStatusPending: '待付款',
    sectionPaymentSummary: '费用明细',
    subtotalLabel: '小计',
    discountLabel: '优惠折扣',
    uniqueCodeLabel: '唯一校验码',
    baseCurrencyLabel: '基础货币',
    exchangeRateLabel: '锁定汇率',
    bookingCurrencyLabel: '结算货币',
    convertedAmountLabel: '折算金额',
    totalLabel: '应付总额',
    baseIdrRefPrefix: '基础 IDR：',
    rateMissingNote: '未找到历史汇率，暂以基础货币 IDR 显示。',
    sectionTripSummary: '行程概览',
    includesLabel: '费用包含',
    itineraryLabel: '行程安排',
    sectionTerms: '条款与备注',
    noteLabel: '备注：',
    verificationCodeLabel: '验证码：',
    officialDocLabel: '官方有效电子凭证',
    pageLabel: (p, t) => `第 ${p} 页，共 ${t} 页`,
    serviceCategory: (c) => {
      if (c === 'Open Trip') return '拼团行程';
      if (c === 'Airport Transfer') return '接送机服务';
      if (c === 'Car Rental') return '包车服务';
      if (c === 'Taxi Service') return '专车出行';
      if (c === 'Event & Gathering') return '团队活动定制';
      return '私人定制游';
    },
    terms: [
      '本发票为 Smart Journey（PT Sawah Jaya Trans）出具的官方预订确认单及付款凭证。',
      '接送时间与车辆已安排完毕，请于出发前 15 分钟在接送地点等候。',
      '出行当天请向 Smart Journey 司机或工作人员出示本电子确认单。',
      '如需行程协助或调整时间，请联系官方 WhatsApp：+62 852-1234-7289。',
    ],
  },
};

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
  const isUnicode = Boolean(fonts.unicode && hasNonWinAnsiGlyphs(title));
  doc
    .font(isUnicode && fonts.unicode ? fonts.unicode : fonts.bold)
    .fontSize(isUnicode ? fontSize.section + 1.2 : fontSize.section)
    .fillColor(colors.primary)
    .text(isUnicode ? title : title.toUpperCase(), x, y, {
      width,
      characterSpacing: isUnicode ? 0 : letterSpacing.section,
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

      const invoiceLanguage: SupportedLanguage = normalizeSupportedLanguage(safeData.language, 'id');
      const i18n = INVOICE_I18N[invoiceLanguage];
      const requestedCurrency: SupportedCurrency = normalizeSupportedCurrency(safePayment.currency, 'IDR');
      const rawSnapshotRate = Number(safeData.exchangeRate ?? safePayment.exchangeRate ?? (requestedCurrency === 'IDR' ? 1 : 0));
      const hasValidSnapshotRate =
        requestedCurrency === 'IDR' || (Number.isFinite(rawSnapshotRate) && rawSnapshotRate > 0);
      const effectiveCurrency: SupportedCurrency = hasValidSnapshotRate ? requestedCurrency : 'IDR';
      const effectiveExchangeRate = requestedCurrency === 'IDR' ? 1 : (hasValidSnapshotRate ? rawSnapshotRate : 0);

      const formatMoneyFromIDR = (idrVal: unknown): string => {
        const numIDR = Math.max(0, Math.round(toSafeNumber(idrVal, 0)));
        if (effectiveCurrency === 'IDR' || effectiveExchangeRate <= 0) {
          return formatRupiah(numIDR);
        }
        const converted = roundConvertedAmount(numIDR / effectiveExchangeRate, effectiveCurrency);
        return formatCurrencyValue(converted, effectiveCurrency);
      };

      const bookingCode = toSafeString(safeData.bookingCode, 'BOOKING');
      const bookingDate = toSafeString(safeData.bookingDate, '-');
      const paymentStatusStr = toSafeString(safeData.paymentStatus, 'Pending');
      const isPaid = paymentStatusStr.toLowerCase() === 'paid';
      const invoiceNum = toSafeString(safeData.invoiceNumber, `INV-${bookingCode}`);
      const travelDateVal = toSafeString(safeTrip.departureDate, '-');
      const rawTrip = safeTrip as Record<string, any>;
      const serviceCategoryRaw = resolveServiceCategoryTitle(rawTrip);
      const serviceCategoryTitle = i18n.serviceCategory(serviceCategoryRaw);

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
        .text(`${DEFAULT_COMPANY.taxLabel} ${companyNpwp}`, companyX, compY, {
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

      const invoiceTitleText = renderText(i18n.invoiceTitle);
      const isTitleUnicode = Boolean(fonts.unicode && hasNonWinAnsiGlyphs(invoiceTitleText));
      doc
        .font(isTitleUnicode && fonts.unicode ? fonts.unicode : fonts.bold)
        .fontSize(isTitleUnicode ? 24 : fontSize.invoiceTitle)
        .fillColor(colors.text)
        .text(invoiceTitleText, leftX, titleTopY - 3, {
          width: titleLeftW,
          characterSpacing: isTitleUnicode ? 0 : letterSpacing.title,
          lineBreak: false,
        });

      const catTitleText = renderText(serviceCategoryTitle);
      doc
        .font(pickFont(catTitleText, 'medium'))
        .fontSize(fontSize.serviceSubtitle)
        .fillColor(colors.primary)
        .text(catTitleText, leftX, titleTopY + 33, {
          width: titleLeftW,
          lineBreak: false,
        });

      const docSubText = renderText(i18n.docSubtitle);
      doc
        .font(pickFont(docSubText, 'regular'))
        .fontSize(fontSize.docSubtitle)
        .fillColor(colors.secondary)
        .text(docSubText, leftX, titleTopY + 50, {
          width: titleLeftW,
          lineBreak: false,
        });

      // Right: Clean typographic status line
      const statusText = renderText(isPaid ? i18n.statusPaid : i18n.statusPending);
      const isStatusUni = Boolean(fonts.unicode && hasNonWinAnsiGlyphs(statusText));
      const statusColor = isPaid ? colors.primary : colors.secondary;
      const statusY = titleTopY + 4;
      doc
        .font(isStatusUni && fonts.unicode ? fonts.unicode : fonts.bold)
        .fontSize(isStatusUni ? fontSize.statusLabel + 1.2 : fontSize.statusLabel)
        .fillColor(statusColor)
        .text(statusText, titleRightX, statusY, {
          width: titleRightW,
          align: 'right',
          characterSpacing: isStatusUni ? 0 : letterSpacing.status,
          lineBreak: false,
        });

      const statusTextW = doc.widthOfString(statusText, {
        characterSpacing: isStatusUni ? 0 : letterSpacing.status,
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

      const invNumLbl = renderText(i18n.invoiceNumberLabel);
      const isInvNumUni = Boolean(fonts.unicode && hasNonWinAnsiGlyphs(invNumLbl));
      doc
        .font(isInvNumUni && fonts.unicode ? fonts.unicode : fonts.regular)
        .fontSize(fontSize.invoiceNumberLabel)
        .fillColor(colors.secondary)
        .text(invNumLbl, titleRightX, statusY + 23, {
          width: titleRightW,
          align: 'right',
          characterSpacing: isInvNumUni ? 0 : letterSpacing.label,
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
        i18n.sectionBookingInfo,
        leftX,
        curY,
        contentWidth
      );
      const infoTopY = bookingHeadingRuleY + 12;

      const leftInfoW = contentWidth * 0.34;
      const infoDividerX = leftX + leftInfoW + spacing.columnGap / 2;
      const rightInfoX = infoDividerX + spacing.columnGap / 2;
      const rightInfoW = rightX - rightInfoX;

      let lY = infoTopY;
      const bookingIdLbl = renderText(i18n.bookingIdLabel);
      doc
        .font(pickFont(bookingIdLbl, 'regular'))
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text(bookingIdLbl, leftX, lY, {
          width: leftInfoW,
          characterSpacing: hasNonWinAnsiGlyphs(bookingIdLbl) ? 0 : letterSpacing.label,
          lineBreak: false,
        });
      doc
        .font(fonts.bold)
        .fontSize(fontSize.valueStrong)
        .fillColor(colors.primary)
        .text(bookingCode, leftX, lY + 9.5, { width: leftInfoW, lineBreak: false });

      lY += 29;
      const bookingDateLbl = renderText(i18n.bookingDateLabel);
      doc
        .font(pickFont(bookingDateLbl, 'regular'))
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text(bookingDateLbl, leftX, lY, {
          width: leftInfoW,
          characterSpacing: hasNonWinAnsiGlyphs(bookingDateLbl) ? 0 : letterSpacing.label,
          lineBreak: false,
        });
      doc
        .font(pickFont(bookingDate, 'regular'))
        .fontSize(fontSize.value)
        .fillColor(colors.text)
        .text(renderText(bookingDate), leftX, lY + 9.5, { width: leftInfoW, lineBreak: false });

      lY += 29;
      const travelDateLbl = renderText(i18n.travelDateLabel);
      doc
        .font(pickFont(travelDateLbl, 'regular'))
        .fontSize(fontSize.label)
        .fillColor(colors.secondary)
        .text(travelDateLbl, leftX, lY, {
          width: leftInfoW,
          characterSpacing: hasNonWinAnsiGlyphs(travelDateLbl) ? 0 : letterSpacing.label,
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

      const cLabelW = 98;
      const cValX = rightInfoX + cLabelW + 10;
      const cValW = rightInfoW - cLabelW - 10;

      const pickupValStr = renderText(toSafeString(safeTrip.pickupLocation || safeCustomer.pickupLocation, '-'));
      const vehicleValStr = renderText(toSafeString(safeTrip.vehicleName, '-'));
      const durationValStr = renderText(toSafeString(safeTrip.duration, '-'));

      const customerRows: Array<{ label: string; value: string; strong?: boolean }> = [
        { label: i18n.customerLabel, value: renderText(custName), strong: true },
        { label: i18n.phoneLabel, value: renderText(custPhone) },
        { label: i18n.emailLabel, value: renderText(custEmail) },
        { label: i18n.nationalityLabel, value: renderText(custNationality) },
        { label: i18n.paxLabel, value: `${guestCount} ${i18n.paxUnit}`, strong: true },
        { label: i18n.durationLabel, value: durationValStr },
        { label: i18n.vehicleLabel, value: vehicleValStr },
        { label: i18n.pickupLabel, value: pickupValStr },
      ];

      let rY = infoTopY;
      customerRows.forEach((row) => {
        const lblText = renderText(row.label);
        doc
          .font(pickFont(lblText, 'regular'))
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(lblText, rightInfoX, rY, { width: cLabelW, lineBreak: false });

        const vFont = pickFont(row.value, row.strong ? 'bold' : 'regular');
        doc.font(vFont).fontSize(fontSize.body);
        const vH = doc.heightOfString(row.value, { width: cValW, lineGap: 1.4 });
        doc
          .fillColor(colors.text)
          .text(row.value, cValX, rY, { width: cValW, lineGap: 1.4 });

        rY += Math.max(15, vH + 4);
      });

      const rightInfoEndY = rY - 2;
      const infoEndY = Math.max(leftInfoEndY, rightInfoEndY);

      doc
        .save()
        .strokeColor(colors.border)
        .lineWidth(borderWidth.hairline)
        .moveTo(infoDividerX, infoTopY + 1)
        .lineTo(infoDividerX, infoEndY - 2)
        .stroke()
        .restore();

      const infoBottomY = infoEndY + 10;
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
        const headerIsUni = Boolean(fonts.unicode && hasNonWinAnsiGlyphs(i18n.thDesc));
        doc
          .font(headerIsUni && fonts.unicode ? fonts.unicode : fonts.bold)
          .fontSize(fontSize.tableHeader)
          .fillColor(colors.tableHeaderText);
        const hdrSpacing = headerIsUni ? 0 : letterSpacing.tableHeader;

        doc.text(renderText(i18n.thNo), colNoX, headerTextY, {
          width: colNoW,
          align: 'center',
          characterSpacing: hdrSpacing,
          lineBreak: false,
        });
        doc.text(renderText(i18n.thDesc), colDescX + tableStyle.cellPaddingX, headerTextY, {
          width: colDescW - tableStyle.cellPaddingX * 2,
          align: 'left',
          characterSpacing: hdrSpacing,
          lineBreak: false,
        });
        doc.text(renderText(i18n.thQty), colQtyX, headerTextY, {
          width: colQtyW,
          align: 'center',
          characterSpacing: hdrSpacing,
          lineBreak: false,
        });
        doc.text(renderText(i18n.thUnitPrice), colUnitX, headerTextY, {
          width: colUnitW - tableStyle.cellPaddingX,
          align: 'right',
          characterSpacing: hdrSpacing,
          lineBreak: false,
        });
        doc.text(renderText(i18n.thAmount), colAmtX, headerTextY, {
          width: colAmtW - tableStyle.cellPaddingX,
          align: 'right',
          characterSpacing: hdrSpacing,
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

        const unitMoney = renderText(formatMoneyFromIDR(item.unitPrice));
        const amtMoney = renderText(formatMoneyFromIDR(item.amount));

        doc
          .font(pickFont(unitMoney, 'regular'))
          .fontSize(fontSize.tableCell)
          .fillColor(colors.text)
          .text(unitMoney, colUnitX, textY, {
            width: colUnitW - tableStyle.cellPaddingX,
            align: 'right',
            lineBreak: false,
          });

        doc
          .font(pickFont(amtMoney, 'medium'))
          .fontSize(fontSize.tableCell)
          .fillColor(colors.text)
          .text(amtMoney, colAmtX, textY, {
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
      // Includes immutable currency & exchange rate snapshot details
      // =========================================================================
      const estimatedPaymentH = (effectiveCurrency !== 'IDR' ? 168 : 128) + (uniqueCode > 0 ? 16 : 0);
      ensureSpace(estimatedPaymentH);

      const payTopY = curY;
      const payLeftW = contentWidth * 0.50;
      const payRightW = contentWidth - payLeftW - spacing.columnGap;
      const payRightX = leftX + payLeftW + spacing.columnGap;

      // Left — PAYMENT INFORMATION
      const pRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        i18n.sectionPaymentInfo,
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
      const payStatusLabel = renderText(isPaid ? i18n.payStatusPaid : i18n.payStatusPending);

      const paymentRows: Array<{ label: string; value: string; color?: string; bold?: boolean }> = [
        { label: i18n.payMethodLabel, value: payMethodText },
        { label: i18n.providerLabel, value: payProviderText },
        { label: i18n.referenceLabel, value: payRefText },
        { label: i18n.payDateLabel, value: payDateText },
        {
          label: i18n.statusLabel,
          value: payStatusLabel,
          color: isPaid ? colors.primary : colors.secondary,
          bold: true,
        },
        { label: i18n.baseCurrencyLabel, value: 'IDR' },
        { label: i18n.bookingCurrencyLabel, value: requestedCurrency },
      ];
      if (requestedCurrency !== 'IDR') {
        paymentRows.push({
          label: i18n.exchangeRateLabel,
          value: hasValidSnapshotRate
            ? formatExchangeRateLabel(requestedCurrency, effectiveExchangeRate)
            : i18n.rateMissingNote,
        });
      }

      let pY = pRuleY + 11;
      paymentRows.forEach((row) => {
        const lblText = renderText(row.label);
        doc
          .font(pickFont(lblText, 'regular'))
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(lblText, leftX, pY, { width: pLabelW, lineBreak: false });

        const vFont = pickFont(row.value, row.bold ? 'bold' : 'regular');
        doc.font(vFont).fontSize(fontSize.body);
        const vH = doc.heightOfString(row.value, { width: pValW, lineGap: 1.4 });
        doc
          .fillColor(row.color || colors.text)
          .text(row.value, pValX, pY, { width: pValW, lineGap: 1.4 });

        pY += Math.max(15.5, vH + 4);
      });

      // Right — PAYMENT SUMMARY (Hero TOTAL focal point)
      const sRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        i18n.sectionPaymentSummary,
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
        const lText = renderText(label);
        const vText = renderText(value);
        doc
          .font(pickFont(lText, isStrong ? 'medium' : 'regular'))
          .fontSize(fontSize.body)
          .fillColor(colors.secondary)
          .text(lText, payRightX, sY, { width: payRightW * 0.52, lineBreak: false });
        doc
          .font(pickFont(vText, isStrong ? 'bold' : 'regular'))
          .fontSize(fontSize.body)
          .fillColor(valueColor)
          .text(vText, payRightX + payRightW * 0.42, sY, {
            width: payRightW * 0.58,
            align: 'right',
            lineBreak: false,
          });
        sY += 16;
      };

      drawSummaryLine(i18n.subtotalLabel, formatMoneyFromIDR(subtotal), colors.text, true);
      drawSummaryLine(
        i18n.discountLabel,
        discount > 0 ? `- ${formatMoneyFromIDR(discount)}` : formatMoneyFromIDR(0),
        colors.text,
        false
      );
      if (uniqueCode > 0) {
        drawSummaryLine(i18n.uniqueCodeLabel, `+ ${formatMoneyFromIDR(uniqueCode)}`, colors.text, false);
      }

      const finalTotalFormatted = formatMoneyFromIDR(finalTotal);
      if (effectiveCurrency !== 'IDR' && effectiveExchangeRate > 0) {
        const storedConverted = Number(safeData.convertedAmount ?? safePayment.convertedAmount ?? 0);
        const displayConverted = storedConverted > 0 && uniqueCode === 0 && discount === 0
          ? formatCurrencyValue(storedConverted, effectiveCurrency)
          : finalTotalFormatted;
        drawSummaryLine(i18n.convertedAmountLabel, displayConverted, colors.primary, true);
      }

      // Soft green tint strictly ONLY on TOTAL strip
      const totalStripY = sY + 5;
      const totalStripH = effectiveCurrency !== 'IDR' ? 46 : 38;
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

      const totalLabelText = renderText(i18n.totalLabel);
      doc
        .font(pickFont(totalLabelText, 'bold'))
        .fontSize(fontSize.totalLabel)
        .fillColor(colors.primary)
        .text(totalLabelText, payRightX + 10, totalStripY + 12, {
          characterSpacing: hasNonWinAnsiGlyphs(totalLabelText) ? 0 : letterSpacing.label,
          lineBreak: false,
        });

      const finalTotalText = renderText(finalTotalFormatted);
      doc
        .font(pickFont(finalTotalText, 'bold'))
        .fontSize(fontSize.totalValue)
        .fillColor(colors.primary)
        .text(finalTotalText, payRightX + 58, totalStripY + 8, {
          width: payRightW - 68,
          align: 'right',
          lineBreak: false,
        });

      if (effectiveCurrency !== 'IDR') {
        const refText = renderText(`${i18n.baseIdrRefPrefix} ${formatRupiah(finalTotal)}`);
        doc
          .font(pickFont(refText, 'regular'))
          .fontSize(fontSize.small)
          .fillColor(colors.secondary)
          .text(refText, payRightX + 10, totalStripY + 31, {
            width: payRightW - 20,
            align: 'right',
            lineBreak: false,
          });
      }

      curY = Math.max(pY, totalStripY + totalStripH) + sectionSpacing.afterPayment;

      // =========================================================================
      // AREA E2 — OPTIONAL TRIP DESCRIPTION / INCLUDES / ITINERARY SUMMARY
      // =========================================================================
      const tripDescText = renderText(toSafeString(safeTrip.description, ''));
      const tripIncludes = Array.isArray(safeTrip.includes)
        ? safeTrip.includes.map((s) => renderText(toSafeString(s, ''))).filter(Boolean).slice(0, 6)
        : [];
      const tripItineraryLines: string[] = Array.isArray(safeTrip.itinerary)
        ? safeTrip.itinerary
            .slice(0, 6)
            .map((entry: any) => {
              if (typeof entry === 'string') return renderText(entry.trim());
              if (entry && typeof entry === 'object') {
                if (Array.isArray(entry.activities)) {
                  const title = toSafeString(entry.title, `Day ${entry.day || 1}`);
                  const acts = entry.activities
                    .slice(0, 4)
                    .map((a: any) => [toSafeString(a?.time, ''), toSafeString(a?.title, '')].filter(Boolean).join(' '))
                    .filter(Boolean)
                    .join(' · ');
                  return renderText([title, acts].filter(Boolean).join(': '));
                }
                return renderText([toSafeString(entry.time, ''), toSafeString(entry.title, '')].filter(Boolean).join(' — '));
              }
              return '';
            })
            .filter(Boolean)
        : [];

      if (tripDescText || tripIncludes.length > 0 || tripItineraryLines.length > 0) {
        const estSummaryH = 40 + (tripDescText ? 26 : 0) + (tripIncludes.length > 0 ? 22 : 0) + tripItineraryLines.length * 13;
        ensureSpace(Math.min(180, estSummaryH));

        const tripHeadingY = drawEditorialSectionHeading(
          doc,
          fonts,
          i18n.sectionTripSummary,
          leftX,
          curY,
          contentWidth
        );
        let tY = tripHeadingY + 9;

        if (tripDescText) {
          const shortDesc = tripDescText.length > 260 ? `${tripDescText.slice(0, 257)}...` : tripDescText;
          doc.font(pickFont(shortDesc, 'regular')).fontSize(fontSize.terms);
          const dH = doc.heightOfString(shortDesc, { width: contentWidth, lineGap: 1.5 });
          doc.fillColor(colors.secondary).text(shortDesc, leftX, tY, { width: contentWidth, lineGap: 1.5 });
          tY += dH + 6;
        }

        if (tripIncludes.length > 0) {
          const incLine = renderText(`${i18n.includesLabel}: ${tripIncludes.join(' · ')}`);
          doc.font(pickFont(incLine, 'regular')).fontSize(fontSize.terms);
          const iH = doc.heightOfString(incLine, { width: contentWidth, lineGap: 1.5 });
          doc.fillColor(colors.text).text(incLine, leftX, tY, { width: contentWidth, lineGap: 1.5 });
          tY += iH + 5;
        }

        if (tripItineraryLines.length > 0) {
          const itinHdr = renderText(`${i18n.itineraryLabel}:`);
          doc.font(pickFont(itinHdr, 'bold')).fontSize(fontSize.terms).fillColor(colors.primary).text(itinHdr, leftX, tY, { width: contentWidth });
          tY += 11;
          tripItineraryLines.forEach((line) => {
            doc.font(pickFont(line, 'regular')).fontSize(fontSize.small);
            const lH = doc.heightOfString(`• ${line}`, { width: contentWidth - 10, lineGap: 1.4 });
            doc.fillColor(colors.secondary).text(`• ${line}`, leftX + 8, tY, { width: contentWidth - 10, lineGap: 1.4 });
            tY += lH + 2.5;
          });
        }

        curY = tY + 14;
      }

      // =========================================================================
      // AREA F — TERMS & NOTES (Simple Full-Width Numbered List, Zero Icons)
      // =========================================================================
      const extraNote = renderText(toSafeString(safeData.notes, ''));
      const localizedTerms = i18n.terms;
      const measureTermsHeight = (): number => {
        let totalH = 22;
        localizedTerms.forEach((t) => {
          const rt = renderText(t);
          doc.font(pickFont(rt, 'regular')).fontSize(fontSize.terms);
          totalH += doc.heightOfString(rt, { width: contentWidth - 16, lineGap: 1.6 }) + 4.5;
        });
        if (extraNote) {
          doc.font(pickFont(extraNote, 'regular')).fontSize(fontSize.terms);
          totalH += 16 + doc.heightOfString(extraNote, { width: contentWidth - 16, lineGap: 1.6 });
        }
        return totalH;
      };

      ensureSpace(measureTermsHeight());

      const termsRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        i18n.sectionTerms,
        leftX,
        curY,
        contentWidth
      );
      let termY = termsRuleY + 9;

      localizedTerms.forEach((rawTermText, idx) => {
        const termText = renderText(rawTermText);
        doc
          .font(fonts.bold)
          .fontSize(fontSize.terms)
          .fillColor(colors.primary)
          .text(`${idx + 1}.`, leftX, termY, { width: 12, lineBreak: false });

        doc.font(pickFont(termText, 'regular')).fontSize(fontSize.terms);
        const h = doc.heightOfString(termText, { width: contentWidth - 16, lineGap: 1.6 });
        doc
          .fillColor(colors.secondary)
          .text(termText, leftX + 16, termY, { width: contentWidth - 16, lineGap: 1.6 });

        termY += h + 4.5;
      });

      if (extraNote) {
        termY += 4;
        const noteLbl = renderText(i18n.noteLabel);
        doc
          .font(pickFont(noteLbl, 'medium'))
          .fontSize(fontSize.termsNoteLabel)
          .fillColor(colors.text)
          .text(noteLbl, leftX + 16, termY, { lineBreak: false });
        const noteFont = pickFont(extraNote, 'regular');
        doc.font(noteFont).fontSize(fontSize.terms);
        const noteX = leftX + 46;
        const noteW = contentWidth - 46;
        const noteH = doc.heightOfString(extraNote, { width: noteW, lineGap: 1.6 });
        doc.fillColor(colors.secondary).text(extraNote, noteX, termY, {
          width: noteW,
          lineGap: 1.6,
        });
        termY += noteH;
      }

      // =========================================================================
      // AREA G — VERIFICATION FOOTER (English legal entity preserved always)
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
      const vCodeLbl = renderText(i18n.verificationCodeLabel);
      doc
        .font(pickFont(vCodeLbl, 'regular'))
        .fontSize(fontSize.small)
        .fillColor(colors.secondary)
        .text(vCodeLbl, vTextX, footerY + 13.5, {
          characterSpacing: hasNonWinAnsiGlyphs(vCodeLbl) ? 0 : letterSpacing.label,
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

      const offDocText = renderText(i18n.officialDocLabel);
      doc
        .font(pickFont(offDocText, 'bold'))
        .fontSize(fontSize.footerStatus)
        .fillColor(colors.primary)
        .text(offDocText, rightX - 180, footerY + 14, {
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
        .text(DEFAULT_COMPANY.bankingNote, rightX - 230, footerY + 31, {
          width: 230,
          align: 'right',
          lineBreak: false,
        });

      if (finalTotalPages > 1) {
        for (let i = 0; i < finalTotalPages; i++) {
          doc.switchToPage(finalRange.start + i);
          const prevBottom = doc.page.margins.bottom;
          doc.page.margins.bottom = 0;
          const pgLabel = renderText(i18n.pageLabel(i + 1, finalTotalPages));
          doc
            .font(pickFont(pgLabel, 'regular'))
            .fontSize(fontSize.small)
            .fillColor(colors.secondary)
            .text(
              pgLabel,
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
