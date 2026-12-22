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
    departureDate: string;
    duration: string;
    participantsCount: number;
    participantsNames: string[];
    participantsManifest?: Array<{ name: string; nationality?: string }>;
    vehicleName: string;
    pickupLocation: string;
    dropoffLocation?: string;
    /** @deprecated Ignored — invoices must never include itinerary or promotional tour details. */
    description?: string;
    /** @deprecated Ignored — invoices must never include tour highlights. */
    highlights?: string[];
    /** @deprecated Ignored — invoices must never include long includes/excludes lists. */
    includes?: string[];
    /** @deprecated Ignored — invoices must never include itinerary details. */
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
  invoiceDateLabel: string;
  bookingIdLabel: string;
  sectionInvoiceInfo: string;
  sectionCustomerInfo: string;
  sectionTourInfo: string;
  customerLabel: string;
  phoneLabel: string;
  emailLabel: string;
  tourNameLabel: string;
  travelDateLabel: string;
  paxLabel: string;
  paxUnit: string;
  categoryLabel: string;
  vehicleLabel: string;
  pickupLabel: string;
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
  settlementLabel: string;
  sectionPaymentSummary: string;
  pricePerPersonLabel: string;
  subtotalLabel: string;
  additionalChargeLabel: string;
  discountLabel: string;
  currencyLabel: string;
  baseCurrencyLabel: string;
  exchangeRateLabel: string;
  convertedAmountLabel: string;
  totalLabel: string;
  baseIdrRefPrefix: string;
  rateMissingNote: string;
  thankYouTitle: string;
  thankYouBody: string;
  verificationCodeLabel: string;
  officialDocLabel: string;
  pageLabel: (page: number, total: number) => string;
  serviceCategory: (cat: string) => string;
}

const INVOICE_I18N: Record<SupportedLanguage, InvoiceI18n> = {
  id: {
    invoiceTitle: 'INVOICE',
    docSubtitle: 'Bukti Pemesanan & Tagihan Resmi',
    statusPaid: 'LUNAS',
    statusPending: 'MENUNGGU PEMBAYARAN',
    invoiceNumberLabel: 'Nomor Invoice',
    invoiceDateLabel: 'Tanggal Invoice',
    bookingIdLabel: 'Kode Booking',
    sectionInvoiceInfo: 'Informasi Invoice',
    sectionCustomerInfo: 'Informasi Pelanggan',
    sectionTourInfo: 'Informasi Tour / Booking',
    customerLabel: 'Nama Pelanggan',
    phoneLabel: 'Telepon / WhatsApp',
    emailLabel: 'Email',
    tourNameLabel: 'Nama Tour',
    travelDateLabel: 'Tanggal Perjalanan',
    paxLabel: 'Jumlah Peserta',
    paxUnit: 'Orang',
    categoryLabel: 'Kategori Peserta',
    vehicleLabel: 'Kendaraan',
    pickupLabel: 'Lokasi Penjemputan',
    thNo: 'NO.',
    thDesc: 'DESKRIPSI',
    thQty: 'QTY',
    thUnitPrice: 'HARGA SATUAN',
    thAmount: 'JUMLAH',
    sectionPaymentInfo: 'Informasi Pembayaran',
    payMethodLabel: 'Metode',
    providerLabel: 'Penyedia',
    referenceLabel: 'Referensi',
    payDateLabel: 'Tanggal Bayar',
    statusLabel: 'Status',
    payStatusPaid: 'LUNAS',
    payStatusPending: 'MENUNGGU PEMBAYARAN',
    settlementLabel: 'Entitas Resmi',
    sectionPaymentSummary: 'Ringkasan Pembayaran',
    pricePerPersonLabel: 'Harga per Orang',
    subtotalLabel: 'Subtotal',
    additionalChargeLabel: 'Biaya Tambahan / Kode Unik',
    discountLabel: 'Diskon',
    currencyLabel: 'Mata Uang',
    baseCurrencyLabel: 'Mata Uang Dasar',
    exchangeRateLabel: 'Kurs Snapshot',
    convertedAmountLabel: 'Nilai Konversi',
    totalLabel: 'TOTAL',
    baseIdrRefPrefix: 'Dasar IDR:',
    rateMissingNote: 'Kurs historis tidak tersedia; nominal dalam IDR.',
    thankYouTitle: 'Terima kasih atas kepercayaan Anda bersama Smart Journey.',
    thankYouBody: 'Invoice ini merupakan bukti transaksi resmi. Untuk pertanyaan transaksi, hubungi kontak resmi perusahaan di atas.',
    verificationCodeLabel: 'Kode Verifikasi:',
    officialDocLabel: 'Dokumen Resmi',
    pageLabel: (p, t) => `Halaman ${p} dari ${t}`,
    serviceCategory: (c) => {
      if (c === 'Open Trip') return 'Open Trip';
      if (c === 'Airport Transfer') return 'Antar Jemput Bandara';
      if (c === 'Car Rental') return 'Sewa Mobil';
      if (c === 'Taxi Service') return 'Layanan Taksi';
      if (c === 'Event & Gathering') return 'Event & Gathering';
      return 'Private Tour';
    },
  },
  en: {
    invoiceTitle: 'INVOICE',
    docSubtitle: 'Official Booking Invoice & Receipt',
    statusPaid: 'PAID',
    statusPending: 'PENDING PAYMENT',
    invoiceNumberLabel: 'Invoice Number',
    invoiceDateLabel: 'Invoice Date',
    bookingIdLabel: 'Booking ID',
    sectionInvoiceInfo: 'Invoice Information',
    sectionCustomerInfo: 'Customer Information',
    sectionTourInfo: 'Tour / Booking Information',
    customerLabel: 'Customer Name',
    phoneLabel: 'Phone / WhatsApp',
    emailLabel: 'Email',
    tourNameLabel: 'Tour Name',
    travelDateLabel: 'Travel Date',
    paxLabel: 'Participants',
    paxUnit: 'Pax',
    categoryLabel: 'Participant Category',
    vehicleLabel: 'Vehicle Selection',
    pickupLabel: 'Pickup Location',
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
    payStatusPaid: 'PAID',
    payStatusPending: 'PENDING PAYMENT',
    settlementLabel: 'Settlement Entity',
    sectionPaymentSummary: 'Payment Summary',
    pricePerPersonLabel: 'Price per Person',
    subtotalLabel: 'Subtotal',
    additionalChargeLabel: 'Additional Charges / Unique Code',
    discountLabel: 'Discount',
    currencyLabel: 'Currency',
    baseCurrencyLabel: 'Base Currency',
    exchangeRateLabel: 'Exchange Rate Snapshot',
    convertedAmountLabel: 'Converted Amount',
    totalLabel: 'TOTAL AMOUNT',
    baseIdrRefPrefix: 'Base IDR:',
    rateMissingNote: 'Historical rate unavailable; displayed in IDR.',
    thankYouTitle: 'Thank you for booking with Smart Journey.',
    thankYouBody: 'This invoice serves as an official transaction record. For billing inquiries, please use the company contact details above.',
    verificationCodeLabel: 'Verification Code:',
    officialDocLabel: 'Official Document',
    pageLabel: (p, t) => `Page ${p} of ${t}`,
    serviceCategory: (c) => c,
  },
  zh: {
    invoiceTitle: '发票',
    docSubtitle: '官方预订发票与收款凭证',
    statusPaid: '已支付',
    statusPending: '待支付',
    invoiceNumberLabel: '发票编号',
    invoiceDateLabel: '开票日期',
    bookingIdLabel: '订单编号',
    sectionInvoiceInfo: '发票信息',
    sectionCustomerInfo: '客户信息',
    sectionTourInfo: '预订与行程信息',
    customerLabel: '客户姓名',
    phoneLabel: '联系电话',
    emailLabel: '电子邮箱',
    tourNameLabel: '行程名称',
    travelDateLabel: '出发日期',
    paxLabel: '出行人数',
    paxUnit: '人',
    categoryLabel: '旅客类别',
    vehicleLabel: '预订车型',
    pickupLabel: '接送地点',
    thNo: '序号',
    thDesc: '费用项目',
    thQty: '数量',
    thUnitPrice: '单价',
    thAmount: '金额',
    sectionPaymentInfo: '付款信息',
    payMethodLabel: '支付方式',
    providerLabel: '支付渠道',
    referenceLabel: '交易参考号',
    payDateLabel: '支付日期',
    statusLabel: '支付状态',
    payStatusPaid: '已支付',
    payStatusPending: '待支付',
    settlementLabel: '收款主体',
    sectionPaymentSummary: '费用汇总',
    pricePerPersonLabel: '人均费用',
    subtotalLabel: '小计',
    additionalChargeLabel: '附加费用 / 订单尾数',
    discountLabel: '优惠金额',
    currencyLabel: '结算币种',
    baseCurrencyLabel: '基准币种',
    exchangeRateLabel: '锁定汇率',
    convertedAmountLabel: '折算金额',
    totalLabel: '应付总额',
    baseIdrRefPrefix: '基准参考：',
    rateMissingNote: '暂无历史汇率快照，当前以 IDR 显示。',
    thankYouTitle: '感谢您预订 Smart Journey 服务。',
    thankYouBody: '本发票为正式电子交易凭证。如对账单有任何疑问，请通过上方公司官方联系方式与我们联系。',
    verificationCodeLabel: '核验码：',
    officialDocLabel: '官方电子凭证',
    pageLabel: (p, t) => `第 ${p} 页 / 共 ${t} 页`,
    serviceCategory: (c) => {
      if (c === 'Open Trip') return '拼团游';
      if (c === 'Airport Transfer') return '接送机服务';
      if (c === 'Car Rental') return '包车服务';
      if (c === 'Taxi Service') return '专车服务';
      if (c === 'Event & Gathering') return '团队定制';
      return '私人定制游';
    },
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

function formatIdrForZh(amount: unknown): string {
  const safe = toSafeNumber(amount, 0);
  return 'IDR ' + Math.max(0, Math.round(safe)).toLocaleString('en-US');
}

function formatExchangeRateForZh(currency: SupportedCurrency, rate: number): string {
  const rounded = Math.round(rate);
  return `1 ${currency} = ${rounded.toLocaleString('en-US')} IDR`;
}

const ID_MONTHS_TO_ZH: Record<string, number> = {
  januari: 1,
  februari: 2,
  maret: 3,
  april: 4,
  mei: 5,
  juni: 6,
  juli: 7,
  agustus: 8,
  september: 9,
  oktober: 10,
  november: 11,
  nopember: 11,
  desember: 12,
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  jun: 6,
  jul: 7,
  agu: 8,
  agt: 8,
  sep: 9,
  sept: 9,
  okt: 10,
  nov: 11,
  nop: 11,
  des: 12,
};

function localizeZhDate(raw: string): string {
  const val = raw.trim();
  if (!val || val === '-') return val || '-';
  // ISO date YYYY-MM-DD (optional HH:mm)
  const isoMatch = val.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s]+(\d{2}:\d{2})(?::\d{2})?)?/);
  if (isoMatch) {
    const [, y, m, d, t] = isoMatch;
    const base = `${y}年${Number(m)}月${Number(d)}日`;
    return t ? `${base} ${t}` : base;
  }
  // Indonesian formatted date e.g. "22 Desember 2026" or "22 Desember 2026 pukul 10.00 WIB"
  const idMatch = val.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:.*?(?:pukul\s+)?(\d{1,2})[.:](\d{2}))?(.*)$/i);
  if (idMatch) {
    const [, dayStr, monthStr, yearStr, hh, mm, rest] = idMatch;
    const mNum = ID_MONTHS_TO_ZH[monthStr.toLowerCase()];
    if (mNum) {
      const base = `${yearStr}年${mNum}月${Number(dayStr)}日`;
      if (hh && mm) {
        const tz = /\bWIB\b/i.test(rest) ? ' (WIB)' : '';
        return `${base} ${hh.padStart(2, '0')}:${mm}${tz}`;
      }
      return base;
    }
  }
  return val;
}

function localizeZhCategory(raw: string): string {
  const val = raw.trim();
  const lower = val.toLowerCase();
  if (!val || lower === 'indonesia (domestic)' || lower === 'domestic') {
    return '印度尼西亚（本地旅客）';
  }
  if (lower === 'wni') return '印尼籍旅客（WNI）';
  if (lower === 'wna') return '外籍旅客（WNA）';
  if (lower === 'wna_europe' || lower === 'europe / international' || lower === 'international') {
    return '外籍旅客（国际）';
  }
  if (lower === 'wna_china' || lower === 'china') return '中国旅客';
  return val;
}

function localizeZhVehicle(raw: string): string {
  const val = raw.trim();
  if (val === 'Standard Private Tourism Vehicle') return '标准私人旅游用车';
  if (val === 'Open Trip Fleet') return '拼团旅游用车';
  return val;
}

function localizeZhPackage(raw: string): string {
  const val = raw.trim();
  const lower = val.toLowerCase();
  if (lower === 'private') return '私人定制';
  if (lower === 'shared' || lower === 'open' || lower === 'open trip') return '拼团';
  return val;
}

function localizeZhQty(raw: string | number): string | number {
  if (typeof raw === 'number') return raw;
  const val = raw.trim();
  const paxMatch = val.match(/^(\d+)\s*(?:pax|orang|guests?)$/i);
  if (paxMatch) return `${paxMatch[1]} 人`;
  const pkgMatch = val.match(/^(\d+)\s*(?:package|paket)$/i);
  if (pkgMatch) return `${pkgMatch[1]} 份`;
  return val;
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
  guestCount: number,
  language: SupportedLanguage = 'id'
): {
  displayItems: InvoiceLineItem[];
  subtotal: number;
  discount: number;
  uniqueCode: number;
  finalTotal: number;
} {
  const isZh = language === 'zh';
  const payBaseAmount = toSafeNumber(safePayment.baseAmount, 0);
  const payUniqueCode = Math.max(0, Math.round(toSafeNumber(safePayment.uniqueCode, 0)));
  const payDiscount = Math.max(0, Math.round(toSafeNumber(safePayment.discount, 0)));
  const payTotalPaid = Math.max(0, Math.round(toSafeNumber(safePayment.totalPaid, 0)));

  const tripTitle = toSafeString(safeTrip.title, isZh ? '私人定制游' : 'Private Tour');
  const rawTripPackage = toSafeString(safeTrip.package, '');
  const tripPackage = isZh ? localizeZhPackage(rawTripPackage) : rawTripPackage;
  const rawTripVehicleName = toSafeString(safeTrip.vehicleName, '');
  const tripVehicleName = isZh ? localizeZhVehicle(rawTripVehicleName) : rawTripVehicleName;

  let rawItems: InvoiceLineItem[] = [];
  if (Array.isArray(safeData.items) && safeData.items.length > 0) {
    rawItems = safeData.items
      .filter((it) => it && typeof it === 'object')
      .map((it, idx) => {
        const itemDesc = toSafeString(it.description, isZh ? '旅游服务项目' : 'Service Item');
        const rawQty = it.qty;
        const baseQtyDisplay =
          rawQty === null || rawQty === undefined || String(rawQty).trim() === ''
            ? 1
            : typeof rawQty === 'number' && Number.isFinite(rawQty)
              ? rawQty
              : toSafeString(rawQty, '1');
        const qtyDisplay = isZh ? localizeZhQty(baseQtyDisplay) : baseQtyDisplay;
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
    const fleetDetail = tripVehicleName
      ? (isZh ? `\n车型：${tripVehicleName}` : `\nFleet: ${tripVehicleName}`)
      : '';

    serviceItems.push({
      no: 1,
      description: `${packageDesc}${fleetDetail}`,
      qty: isZh
        ? (paxCount > 1 ? `${paxCount} 人` : '1 份')
        : (paxCount > 1 ? `${paxCount} Pax` : '1 Package'),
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
  width: number,
  forceUnicode = false
): number {
  const { colors, fontSize, letterSpacing, borderWidth } = PDF_THEME;
  const isUnicode = Boolean(fonts.unicode && (forceUnicode || hasNonWinAnsiGlyphs(title)));
  const headingFont = isUnicode
    ? (fonts.unicodeBold || fonts.unicode!)
    : fonts.bold;
  doc
    .font(headingFont)
    .fontSize(isUnicode ? fontSize.section + 1.4 : fontSize.section)
    .fillColor(colors.primary)
    .text(isUnicode ? title : title.toUpperCase(), x, isUnicode ? y - 1 : y, {
      width,
      characterSpacing: isUnicode ? 0.5 : letterSpacing.section,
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
      const isZh = invoiceLanguage === 'zh';
      const i18n = INVOICE_I18N[invoiceLanguage];
      const requestedCurrency: SupportedCurrency = normalizeSupportedCurrency(safePayment.currency, 'IDR');
      const rawSnapshotRate = Number(safeData.exchangeRate ?? safePayment.exchangeRate ?? (requestedCurrency === 'IDR' ? 1 : 0));
      const hasValidSnapshotRate =
        requestedCurrency === 'IDR' || (Number.isFinite(rawSnapshotRate) && rawSnapshotRate > 0);
      const effectiveCurrency: SupportedCurrency = hasValidSnapshotRate ? requestedCurrency : 'IDR';
      const effectiveExchangeRate = requestedCurrency === 'IDR' ? 1 : (hasValidSnapshotRate ? rawSnapshotRate : 0);

      const formatIdrDisplay = (val: unknown): string => (isZh ? formatIdrForZh(val) : formatRupiah(val));
      const formatMoneyFromIDR = (idrVal: unknown): string => {
        const numIDR = Math.max(0, Math.round(toSafeNumber(idrVal, 0)));
        if (effectiveCurrency === 'IDR' || effectiveExchangeRate <= 0) {
          return formatIdrDisplay(numIDR);
        }
        const converted = roundConvertedAmount(numIDR / effectiveExchangeRate, effectiveCurrency);
        return formatCurrencyValue(converted, effectiveCurrency);
      };

      const bookingCode = toSafeString(safeData.bookingCode, 'BOOKING');
      const rawBookingDate = toSafeString(safeData.bookingDate, '-');
      const bookingDate = isZh ? localizeZhDate(rawBookingDate) : rawBookingDate;
      const paymentStatusStr = toSafeString(safeData.paymentStatus, 'Pending');
      const isPaid = paymentStatusStr.toLowerCase() === 'paid';
      const invoiceNum = toSafeString(safeData.invoiceNumber, `INV-${bookingCode}`);
      const rawTravelDateVal = toSafeString(safeTrip.departureDate, '-');
      const travelDateVal = isZh ? localizeZhDate(rawTravelDateVal) : rawTravelDateVal;
      const rawTrip = safeTrip as Record<string, any>;
      const serviceCategoryRaw = resolveServiceCategoryTitle(rawTrip);
      const serviceCategoryTitle = i18n.serviceCategory(serviceCategoryRaw);

      const custName = toSafeString(safeCustomer.name, '-');
      const custPhone = toSafeString(safeCustomer.phone, '-');
      const custEmail = toSafeString(safeCustomer.email, '-');
      const rawCustNationality = toSafeString(safeCustomer.nationality, 'Indonesia (Domestic)');
      const custNationality = isZh ? localizeZhCategory(rawCustNationality) : rawCustNationality;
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
          Subject: isZh
            ? `发票 - ${serviceCategoryTitle} - ${i18n.docSubtitle}`
            : `INVOICE - ${serviceCategoryTitle} - Official Booking Confirmation & Receipt`,
          Keywords: isZh
            ? 'Smart Journey, 发票, 预订确认, 收款凭证'
            : 'Smart Journey, Invoice, Booking Confirmation, Payment Receipt, Official',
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
      const isZhEmbedded = isZh && Boolean(fonts.unicode);
      const baseRegularFont = isZhEmbedded ? fonts.unicode! : fonts.regular;
      const baseMediumFont = isZhEmbedded ? (fonts.unicodeBold || fonts.unicode!) : fonts.medium;
      const baseBoldFont = isZhEmbedded ? (fonts.unicodeBold || fonts.unicode!) : fonts.bold;
      const pickFont = (text: string, weight: 'regular' | 'medium' | 'bold' = 'regular'): string => {
        if (isZhEmbedded) {
          return weight === 'regular' ? baseRegularFont : baseBoldFont;
        }
        if (fonts.unicode && hasNonWinAnsiGlyphs(text)) {
          return weight === 'regular' ? fonts.unicode : (fonts.unicodeBold || fonts.unicode);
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
          .font(baseBoldFont)
          .fontSize(fontSize.runningHeader)
          .fillColor(colors.primary)
          .text(DEFAULT_COMPANY.brand.toUpperCase(), leftX, headerY, {
            characterSpacing: letterSpacing.section,
            lineBreak: false,
          });
        doc
          .font(baseRegularFont)
          .fontSize(fontSize.runningHeader)
          .fillColor(colors.secondary)
          .text(
            isZh
              ? `${i18n.invoiceNumberLabel} ${invoiceNum}  ·  ${i18n.bookingIdLabel} ${bookingCode}`
              : `Invoice ${invoiceNum}  ·  Booking ${bookingCode}`,
            leftX,
            headerY,
            {
              width: contentWidth,
              align: 'right',
              lineBreak: false,
            }
          );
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
        .font(baseBoldFont)
        .fontSize(fontSize.brandTitle)
        .fillColor(colors.text)
        .text(DEFAULT_COMPANY.brand, brandTextX, headerTopY + (isZhEmbedded ? 9 : 11), {
          lineBreak: false,
        });

      const goldDashY = headerTopY + 31;
      doc
        .save()
        .rect(brandTextX, goldDashY, spacing.goldDashWidth, spacing.goldDashHeight)
        .fill(colors.accent)
        .restore();

      doc
        .font(baseRegularFont)
        .fontSize(fontSize.brandTagline)
        .fillColor(colors.secondary)
        .text(DEFAULT_COMPANY.tagline.toUpperCase(), brandTextX, goldDashY + (isZhEmbedded ? 5 : 6), {
          characterSpacing: letterSpacing.tagline,
          lineBreak: false,
        });

      const companyBlockW = 248;
      const companyX = rightX - companyBlockW;
      let compY = headerTopY;

      doc
        .font(baseBoldFont)
        .fontSize(fontSize.companyName)
        .fillColor(colors.text)
        .text(companyLegalName, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += isZhEmbedded ? 12 : 11.5;
      doc
        .font(baseRegularFont)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(`${DEFAULT_COMPANY.taxLabel} ${companyNpwp}`, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += isZhEmbedded ? 10 : 9.5;
      doc
        .font(baseRegularFont)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(companyAddress, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += isZhEmbedded ? 10 : 9.5;
      doc
        .font(baseRegularFont)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.text)
        .text(`WhatsApp: ${companyWhatsapp}`, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += isZhEmbedded ? 10 : 9.5;
      doc
        .font(baseRegularFont)
        .fontSize(fontSize.companyMeta)
        .fillColor(colors.secondary)
        .text(companyEmail, companyX, compY, {
          width: companyBlockW,
          align: 'right',
          lineBreak: false,
        });

      compY += isZhEmbedded ? 10 : 9.5;
      doc
        .font(baseMediumFont)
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
      const titleFont = isTitleUnicode && fonts.unicode
        ? (fonts.unicodeBold || fonts.unicode)
        : baseBoldFont;
      doc
        .font(titleFont)
        .fontSize(isTitleUnicode ? 26 : fontSize.invoiceTitle)
        .fillColor(colors.text)
        .text(invoiceTitleText, leftX, titleTopY - (isTitleUnicode ? 6 : 3), {
          width: titleLeftW,
          characterSpacing: isTitleUnicode ? 3 : letterSpacing.title,
          lineBreak: false,
        });

      const catTitleText = renderText(serviceCategoryTitle);
      doc
        .font(pickFont(catTitleText, 'medium'))
        .fontSize(isZhEmbedded ? fontSize.serviceSubtitle - 0.5 : fontSize.serviceSubtitle)
        .fillColor(colors.primary)
        .text(catTitleText, leftX, titleTopY + (isZhEmbedded ? 32 : 33), {
          width: titleLeftW,
          lineBreak: false,
        });

      const docSubText = renderText(i18n.docSubtitle);
      doc
        .font(pickFont(docSubText, 'regular'))
        .fontSize(fontSize.docSubtitle)
        .fillColor(colors.secondary)
        .text(docSubText, leftX, titleTopY + (isZhEmbedded ? 50 : 50), {
          width: titleLeftW,
          lineBreak: false,
        });

      // Right: Clean typographic status line
      const statusText = renderText(isPaid ? i18n.statusPaid : i18n.statusPending);
      const isStatusUni = Boolean(fonts.unicode && hasNonWinAnsiGlyphs(statusText));
      const statusColor = isPaid ? colors.primary : colors.secondary;
      const statusY = titleTopY + (isZhEmbedded ? 2 : 4);
      doc
        .font(isStatusUni && fonts.unicode ? (fonts.unicodeBold || fonts.unicode) : baseBoldFont)
        .fontSize(isStatusUni ? fontSize.statusLabel + 1.4 : fontSize.statusLabel)
        .fillColor(statusColor)
        .text(statusText, titleRightX, statusY, {
          width: titleRightW,
          align: 'right',
          characterSpacing: isStatusUni ? 1.2 : letterSpacing.status,
          lineBreak: false,
        });

      const statusTextW = doc.widthOfString(statusText, {
        characterSpacing: isStatusUni ? 1.2 : letterSpacing.status,
      });
      const statusRuleW = Math.max(52, statusTextW);
      doc
        .save()
        .strokeColor(isPaid ? colors.primary : colors.accent)
        .lineWidth(borderWidth.accent)
        .moveTo(rightX - statusRuleW, statusY + (isZhEmbedded ? 16 : 13))
        .lineTo(rightX, statusY + (isZhEmbedded ? 16 : 13))
        .stroke()
        .restore();

      const invNumLbl = renderText(i18n.invoiceNumberLabel);
      const isInvNumUni = Boolean(fonts.unicode && hasNonWinAnsiGlyphs(invNumLbl));
      doc
        .font(isInvNumUni && fonts.unicode ? fonts.unicode : baseRegularFont)
        .fontSize(isZhEmbedded ? fontSize.invoiceNumberLabel + 0.6 : fontSize.invoiceNumberLabel)
        .fillColor(colors.secondary)
        .text(invNumLbl, titleRightX, statusY + (isZhEmbedded ? 24 : 23), {
          width: titleRightW,
          align: 'right',
          characterSpacing: isInvNumUni ? 0.5 : letterSpacing.label,
          lineBreak: false,
        });

      doc
        .font(baseBoldFont)
        .fontSize(fontSize.invoiceNumberValue)
        .fillColor(colors.text)
        .text(invoiceNum, titleRightX, statusY + (isZhEmbedded ? 35 : 33), {
          width: titleRightW,
          align: 'right',
          lineBreak: false,
        });

      curY = titleTopY + 66 + sectionSpacing.afterTitle;

      // =========================================================================
      // AREA B & C — INVOICE INFORMATION + CUSTOMER INFORMATION (Clean 2-Column)
      // =========================================================================
      const topColsGap = spacing.columnGap;
      const topLeftW = contentWidth * 0.46;
      const topRightW = contentWidth - topLeftW - topColsGap;
      const topRightX = leftX + topLeftW + topColsGap;

      // Left column: Invoice Information
      const invInfoRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        i18n.sectionInvoiceInfo,
        leftX,
        curY,
        topLeftW,
        isZhEmbedded
      );
      const drawKvBlock = (
        rows: Array<{ label: string; value: string; strong?: boolean; color?: string }>,
        startX: number,
        startY: number,
        blockW: number,
        labelW = 92
      ): number => {
        let y = startY;
        const valX = startX + labelW + 8;
        const valW = blockW - labelW - 8;
        rows.forEach((row) => {
          const lbl = renderText(row.label);
          doc
            .font(pickFont(lbl, 'regular'))
            .fontSize(fontSize.body)
            .fillColor(colors.secondary)
            .text(lbl, startX, y, { width: labelW, lineBreak: false });
          const val = renderText(row.value || '-');
          const vFont = pickFont(val, row.strong ? 'bold' : 'regular');
          doc.font(vFont).fontSize(fontSize.body);
          const vH = doc.heightOfString(val, { width: valW, lineGap: isZhEmbedded ? 1.8 : 1.3 });
          doc
            .fillColor(row.color || colors.text)
            .text(val, valX, y, { width: valW, lineGap: isZhEmbedded ? 1.8 : 1.3 });
          y += Math.max(isZhEmbedded ? 16.5 : 15.5, vH + (isZhEmbedded ? 4 : 3.5));
        });
        return y;
      };

      const invInfoEndY = drawKvBlock(
        [
          { label: i18n.invoiceNumberLabel, value: invoiceNum, strong: true },
          { label: i18n.invoiceDateLabel, value: bookingDate },
          { label: i18n.bookingIdLabel, value: bookingCode, strong: true, color: colors.primary },
          {
            label: i18n.statusLabel,
            value: isPaid ? i18n.payStatusPaid : i18n.payStatusPending,
            strong: true,
            color: isPaid ? colors.primary : colors.secondary,
          },
        ],
        leftX,
        invInfoRuleY + 10,
        topLeftW,
        isZhEmbedded ? 64 : 92
      );

      // Right column: Customer Information
      const custInfoRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        i18n.sectionCustomerInfo,
        topRightX,
        curY,
        topRightW,
        isZhEmbedded
      );
      const custInfoEndY = drawKvBlock(
        [
          { label: i18n.customerLabel, value: custName, strong: true },
          { label: i18n.emailLabel, value: custEmail },
          { label: i18n.phoneLabel, value: custPhone },
        ],
        topRightX,
        custInfoRuleY + 10,
        topRightW,
        isZhEmbedded ? 64 : 96
      );

      curY = Math.max(invInfoEndY, custInfoEndY) + 14;

      // =========================================================================
      // AREA D — TOUR / BOOKING INFORMATION (Concise Transaction Details Only)
      // ZERO itinerary, ZERO highlights, ZERO destination/activity descriptions.
      // =========================================================================
      const tourInfoRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        i18n.sectionTourInfo,
        leftX,
        curY,
        contentWidth,
        isZhEmbedded
      );
      const pickupValStr = toSafeString(safeTrip.pickupLocation || safeCustomer.pickupLocation, '-');
      const rawVehicleValStr = toSafeString(safeTrip.vehicleName, '');
      const vehicleValStr = isZh ? localizeZhVehicle(rawVehicleValStr) : rawVehicleValStr;
      const tourNameStr = toSafeString(safeTrip.title, serviceCategoryTitle);

      const tourLeftRows: Array<{ label: string; value: string; strong?: boolean }> = [
        { label: i18n.tourNameLabel, value: tourNameStr, strong: true },
        { label: i18n.travelDateLabel, value: travelDateVal, strong: true },
        { label: i18n.paxLabel, value: `${guestCount} ${i18n.paxUnit}` },
      ];
      const tourRightRows: Array<{ label: string; value: string; strong?: boolean }> = [
        ...(custNationality && custNationality !== '-'
          ? [{ label: i18n.categoryLabel, value: custNationality }]
          : []),
        ...(vehicleValStr && vehicleValStr !== '-'
          ? [{ label: i18n.vehicleLabel, value: vehicleValStr }]
          : []),
        { label: i18n.pickupLabel, value: pickupValStr },
      ];

      const tourLeftEndY = drawKvBlock(
        tourLeftRows,
        leftX,
        tourInfoRuleY + 10,
        topLeftW,
        isZhEmbedded ? 64 : 92
      );
      const tourRightEndY = drawKvBlock(
        tourRightRows,
        topRightX,
        tourInfoRuleY + 10,
        topRightW,
        isZhEmbedded ? 64 : 96
      );

      curY = Math.max(tourLeftEndY, tourRightEndY) + 16;

      // =========================================================================
      // AREA E — PAYMENT SUMMARY TABLE (Clean Financial Ledger)
      // =========================================================================
      const { displayItems, subtotal, discount, uniqueCode, finalTotal } =
        normalizeLineItemsAndTotals(safeData, safeTrip, safePayment, guestCount, invoiceLanguage);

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

        const headerTextY =
          curY + (tableStyle.headerHeight - fontSize.tableHeader) / 2 - (isZhEmbedded ? 1.8 : 0.5);
        const headerIsUni = Boolean(fonts.unicode && (isZhEmbedded || hasNonWinAnsiGlyphs(i18n.thDesc)));
        doc
          .font(headerIsUni && fonts.unicode ? (fonts.unicodeBold || fonts.unicode) : baseBoldFont)
          .fontSize(isZhEmbedded ? fontSize.tableHeader + 0.6 : fontSize.tableHeader)
          .fillColor(colors.tableHeaderText);
        const hdrSpacing = headerIsUni ? 0.5 : letterSpacing.tableHeader;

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
        const descText = renderText(toSafeString(item.description, tourNameStr));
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
          .font(baseRegularFont)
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
      // AREA F — PAYMENT INFORMATION & PAYMENT SUMMARY (2-Column)
      // =========================================================================
      const estimatedPaymentH = (effectiveCurrency !== 'IDR' ? 175 : 138) + (uniqueCode > 0 ? 16 : 0);
      ensureSpace(estimatedPaymentH);

      const payTopY = curY;
      const payLeftW = contentWidth * 0.49;
      const payRightW = contentWidth - payLeftW - spacing.columnGap;
      const payRightX = leftX + payLeftW + spacing.columnGap;

      // Left — PAYMENT INFORMATION
      const pRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        i18n.sectionPaymentInfo,
        leftX,
        payTopY,
        payLeftW,
        isZhEmbedded
      );
      const payMethodText = toSafeString(safePayment.paymentMethod, 'ArtoPay Gateway');
      const payProviderText = toSafeString(safePayment.paymentProvider, 'ArtoPay');
      const payRefText = toSafeString(safePayment.paymentReference || safePayment.paymentId, bookingCode);
      const rawPayDateText = toSafeString(safePayment.paymentDate || safePayment.paidAt, '-');
      const payDateText = isZh ? localizeZhDate(rawPayDateText) : rawPayDateText;

      const paymentRows: Array<{ label: string; value: string; color?: string; strong?: boolean }> = [
        { label: i18n.payMethodLabel, value: payMethodText },
        { label: i18n.providerLabel, value: payProviderText },
        { label: i18n.referenceLabel, value: payRefText },
        { label: i18n.payDateLabel, value: payDateText },
        {
          label: i18n.statusLabel,
          value: isPaid ? i18n.payStatusPaid : i18n.payStatusPending,
          color: isPaid ? colors.primary : colors.secondary,
          strong: true,
        },
        { label: i18n.settlementLabel, value: DEFAULT_COMPANY.legalName },
        { label: i18n.currencyLabel, value: requestedCurrency },
      ];
      if (requestedCurrency !== 'IDR') {
        paymentRows.push({ label: i18n.baseCurrencyLabel, value: 'IDR' });
        paymentRows.push({
          label: i18n.exchangeRateLabel,
          value: hasValidSnapshotRate
            ? (isZh
                ? formatExchangeRateForZh(requestedCurrency, effectiveExchangeRate)
                : formatExchangeRateLabel(requestedCurrency, effectiveExchangeRate))
            : i18n.rateMissingNote,
        });
      }

      const pY = drawKvBlock(paymentRows, leftX, pRuleY + 10, payLeftW, isZhEmbedded ? 64 : 92);

      // Right — PAYMENT SUMMARY (Dominant TOTAL strip)
      const sRuleY = drawEditorialSectionHeading(
        doc,
        fonts,
        i18n.sectionPaymentSummary,
        payRightX,
        payTopY,
        payRightW,
        isZhEmbedded
      );
      let sY = sRuleY + 10;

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
          .text(lText, payRightX, sY, { width: payRightW * 0.56, lineBreak: false });
        doc
          .font(pickFont(vText, isStrong ? 'bold' : 'regular'))
          .fontSize(fontSize.body)
          .fillColor(valueColor)
          .text(vText, payRightX + payRightW * 0.44, sY, {
            width: payRightW * 0.56,
            align: 'right',
            lineBreak: false,
          });
        sY += 15.5;
      };

      const avgUnitIDR = guestCount > 0 ? Math.round(subtotal / guestCount) : subtotal;
      drawSummaryLine(i18n.pricePerPersonLabel, formatMoneyFromIDR(avgUnitIDR), colors.text, false);
      drawSummaryLine(i18n.paxLabel, `${guestCount} ${i18n.paxUnit}`, colors.text, false);
      drawSummaryLine(i18n.subtotalLabel, formatMoneyFromIDR(subtotal), colors.text, true);
      if (uniqueCode > 0) {
        drawSummaryLine(i18n.additionalChargeLabel, `+ ${formatMoneyFromIDR(uniqueCode)}`, colors.text, false);
      }
      if (discount > 0) {
        drawSummaryLine(i18n.discountLabel, `- ${formatMoneyFromIDR(discount)}`, colors.text, false);
      }

      const finalTotalFormatted = formatMoneyFromIDR(finalTotal);
      if (effectiveCurrency !== 'IDR' && effectiveExchangeRate > 0) {
        const storedConverted = Number(safeData.convertedAmount ?? safePayment.convertedAmount ?? 0);
        const displayConverted = storedConverted > 0 && uniqueCode === 0 && discount === 0
          ? formatCurrencyValue(storedConverted, effectiveCurrency)
          : finalTotalFormatted;
        drawSummaryLine(i18n.convertedAmountLabel, displayConverted, colors.primary, true);
      }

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

      const resolvedTotalLabel = isZh ? (isPaid ? '实付总额' : '应付总额') : i18n.totalLabel;
      const totalLabelText = renderText(resolvedTotalLabel);
      doc
        .font(pickFont(totalLabelText, 'bold'))
        .fontSize(isZhEmbedded ? fontSize.totalLabel + 0.6 : fontSize.totalLabel)
        .fillColor(colors.primary)
        .text(totalLabelText, payRightX + 10, totalStripY + (isZhEmbedded ? 10 : 12), {
          characterSpacing: hasNonWinAnsiGlyphs(totalLabelText) ? 0.5 : letterSpacing.label,
          lineBreak: false,
        });

      const finalTotalText = renderText(finalTotalFormatted);
      doc
        .font(pickFont(finalTotalText, 'bold'))
        .fontSize(fontSize.totalValue)
        .fillColor(colors.primary)
        .text(finalTotalText, payRightX + 68, totalStripY + (isZhEmbedded ? 5 : 8), {
          width: payRightW - 78,
          align: 'right',
          lineBreak: false,
        });

      if (effectiveCurrency !== 'IDR') {
        const refText = renderText(`${i18n.baseIdrRefPrefix}${formatIdrDisplay(finalTotal)}`);
        doc
          .font(pickFont(refText, 'regular'))
          .fontSize(isZhEmbedded ? fontSize.small + 0.4 : fontSize.small)
          .fillColor(colors.secondary)
          .text(refText, payRightX + 10, totalStripY + (isZhEmbedded ? 30 : 31), {
            width: payRightW - 20,
            align: 'right',
            lineBreak: false,
          });
      }

      curY = Math.max(pY, totalStripY + totalStripH) + 22;

      // =========================================================================
      // AREA G — SHORT THANK YOU MESSAGE + VERIFICATION FOOTER (English entity)
      // =========================================================================
      const thankTitle = renderText(i18n.thankYouTitle);
      const thankBody = renderText(i18n.thankYouBody);
      doc
        .font(pickFont(thankTitle, 'bold'))
        .fontSize(fontSize.body + 0.5)
        .fillColor(colors.primary)
        .text(thankTitle, leftX, curY, { width: contentWidth, lineGap: 1.5 });
      curY += isZhEmbedded ? 16 : 14;
      doc
        .font(pickFont(thankBody, 'regular'))
        .fontSize(fontSize.terms)
        .fillColor(colors.secondary)
        .text(thankBody, leftX, curY, { width: contentWidth, lineGap: isZhEmbedded ? 2 : 1.5 });
      const thankEndY = curY + doc.heightOfString(thankBody, { width: contentWidth, lineGap: isZhEmbedded ? 2 : 1.5 });

      const vHash = toSafeString(safeData.verificationHash, `SJ-VERIFIED-${bookingCode}-0238895Z`);

      if (thankEndY + spacing.footerReserveGap > footerAnchorY) {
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
        .fontSize(isZhEmbedded ? fontSize.small + 0.4 : fontSize.small)
        .fillColor(colors.secondary)
        .text(vCodeLbl, vTextX, footerY + (isZhEmbedded ? 12.5 : 13.5), {
          characterSpacing: hasNonWinAnsiGlyphs(vCodeLbl) ? 0.3 : letterSpacing.label,
          lineBreak: false,
        });

      doc
        .font(baseBoldFont)
        .fontSize(fontSize.verificationCode)
        .fillColor(colors.text)
        .text(vHash, vTextX, footerY + (isZhEmbedded ? 23 : 23.5), {
          width: contentWidth * 0.56,
          lineBreak: false,
        });

      const offDocText = renderText(i18n.officialDocLabel);
      doc
        .font(pickFont(offDocText, 'bold'))
        .fontSize(fontSize.footerStatus)
        .fillColor(colors.primary)
        .text(offDocText, rightX - 180, footerY + (isZhEmbedded ? 12.5 : 14), {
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
        .font(baseRegularFont)
        .fontSize(fontSize.small)
        .fillColor(colors.secondary)
        .text(DEFAULT_COMPANY.bankingNote, rightX - 230, footerY + (isZhEmbedded ? 30.5 : 31), {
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
