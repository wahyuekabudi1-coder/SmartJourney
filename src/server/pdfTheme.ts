import fs from 'fs';
import path from 'path';

/**
 * Centralized Visual Configuration (`PDF_THEME`) for Smart Journey Invoice PDFs.
 *
 * Used directly by the production PDF generator (`src/server/generatePrivateTourPdf.ts`).
 * Edit fonts, sizes, colors, margins, spacing, or table proportions here without changing layout code.
 *
 * Font notes:
 * - No custom `.ttf`/`.otf` files are currently bundled inside `public/fonts/`.
 * - Defaults safely to PDFKit's standard fonts (`Helvetica` / `Helvetica-Bold`), already bundled
 *   for Vercel Serverless via `vercel.json`.
 * - To use custom/Unicode fonts (e.g. Inter, Plus Jakarta Sans, or Noto Sans SC):
 *   1. Place the font files in `public/fonts/`.
 *   2. Add `public/fonts/**` to `functions["api/index.js"].includeFiles` in `vercel.json`.
 *   3. Update `PDF_THEME.fontFamily.optionalFiles` below.
 */

export interface ResolvedPdfFonts {
  regular: string;
  medium: string;
  bold: string;
  unicode: string | null;
  unicodeBold: string | null;
  usingCustomFiles: {
    regular: boolean;
    medium: boolean;
    bold: boolean;
    unicode: boolean;
    unicodeBold: boolean;
  };
}

export const PDF_THEME = {
  page: {
    size: 'A4' as const,
    width: 595.28,
    height: 841.89,
  },

  fontFamily: {
    regular: 'Helvetica' as const,
    medium: 'Helvetica-Bold' as const,
    bold: 'Helvetica-Bold' as const,
    fallback: 'Helvetica' as const,
    optionalFiles: {
      regular: ['public/fonts/Inter-Regular.ttf', 'public/fonts/PlusJakartaSans-Regular.ttf'],
      medium: ['public/fonts/Inter-Medium.ttf', 'public/fonts/PlusJakartaSans-Medium.ttf'],
      bold: ['public/fonts/Inter-Bold.ttf', 'public/fonts/PlusJakartaSans-Bold.ttf'],
      unicode: [
        'public/fonts/NotoSansSC-Regular.otf',
        'public/fonts/NotoSansSC-Regular.ttf',
        'public/fonts/NotoSans-Regular.ttf',
        '/usr/share/fonts/opentype/unifont/unifont.otf',
      ],
      unicodeBold: [
        'public/fonts/NotoSansSC-Bold.otf',
        'public/fonts/NotoSansSC-Bold.ttf',
        'public/fonts/NotoSansSC-Medium.otf',
      ],
    },
  },

  fontWeight: {
    regular: 'regular' as const,
    medium: 'medium' as const,
    bold: 'bold' as const,
  },

  fontSize: {
    brandTitle: 16.5,
    brandTagline: 7.4,
    companyName: 8.6,
    companyMeta: 7.1,
    invoiceTitle: 33,
    serviceSubtitle: 11.5,
    docSubtitle: 7.9,
    statusLabel: 8.4,
    invoiceNumberLabel: 6.4,
    invoiceNumberValue: 9.2,
    section: 7.1,
    label: 6.5,
    body: 8,
    value: 8.4,
    valueStrong: 9.8,
    tableHeader: 6.9,
    tableCell: 7.9,
    totalLabel: 8.4,
    totalValue: 16.5,
    terms: 7.3,
    termsNoteLabel: 6.8,
    small: 6.4,
    verificationCode: 8.1,
    footerStatus: 7.8,
    runningHeader: 6.9,
  },

  letterSpacing: {
    title: 2.2,
    section: 1.5,
    label: 0.9,
    tagline: 1.8,
    status: 1.2,
    tableHeader: 0.6,
    normal: 0,
  },

  lineHeight: {
    tight: 1.15,
    normal: 1.35,
    relaxed: 1.5,
    terms: 1.4,
  },

  colors: {
    primary: '#315B4F',
    accent: '#FFEC8C',
    white: '#FFFFFF',
    text: '#25332F',
    secondary: '#687570',
    border: '#E5EAE7',
    softGreenBg: '#F4F8F5',
    tableHeaderText: '#FFFFFF',
  },

  pageMargin: {
    top: 32,
    bottom: 26,
    left: 48,
    right: 48,
  },

  spacing: {
    logoSize: 40,
    logoGap: 12,
    goldDashWidth: 28,
    goldDashHeight: 2,
    columnGap: 26,
    footerHeight: 42,
    footerReserveGap: 12,
  },

  sectionSpacing: {
    afterHeader: 20,
    afterTitle: 18,
    afterBookingInfo: 18,
    afterTable: 18,
    afterPayment: 18,
  },

  tableStyle: {
    headerHeight: 21,
    rowMinHeight: 26,
    borderWidth: 0.5,
    cellPaddingX: 8,
    cellPaddingY: 6.5,
    /** Proportions summing to 1.0 — Description receives 50% of full table width. */
    columnWidths: {
      no: 0.06,
      description: 0.5,
      qty: 0.11,
      unitPrice: 0.16,
      amount: 0.17,
    },
  },

  borderWidth: {
    hairline: 0.55,
    subtle: 0.75,
    accent: 1.4,
  },
} as const;

export type PdfTheme = typeof PDF_THEME;

function getSafeCwd(): string {
  try {
    return process.cwd();
  } catch {
    return '.';
  }
}

function findFirstExistingFontFile(relativeCandidates: readonly string[]): string | null {
  const cwd = getSafeCwd();
  for (const relPath of relativeCandidates) {
    if (!relPath) continue;
    const candidates = path.isAbsolute(relPath) ? [relPath] : [path.join(cwd, relPath)];
    if (!path.isAbsolute(relPath) && typeof __dirname === 'string') {
      candidates.push(
        path.resolve(__dirname, '..', relPath),
        path.resolve(__dirname, '..', '..', relPath),
        path.resolve(__dirname, '..', '..', '..', relPath)
      );
    }
    for (const fullPath of candidates) {
      try {
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
          return fullPath;
        }
      } catch {
        // Ignore unreadable candidate path
      }
    }
  }
  return null;
}

export function resolveThemeFonts(doc: PDFKit.PDFDocument): ResolvedPdfFonts {
  const resolved: ResolvedPdfFonts = {
    regular: PDF_THEME.fontFamily.regular,
    medium: PDF_THEME.fontFamily.medium,
    bold: PDF_THEME.fontFamily.bold,
    unicode: null,
    unicodeBold: null,
    usingCustomFiles: {
      regular: false,
      medium: false,
      bold: false,
      unicode: false,
      unicodeBold: false,
    },
  };

  const tryRegister = (
    slot: keyof ResolvedPdfFonts['usingCustomFiles'],
    registerName: string,
    candidates: readonly string[]
  ): string | null => {
    const filePath = findFirstExistingFontFile(candidates);
    if (!filePath) return null;
    try {
      doc.registerFont(registerName, filePath);
      resolved.usingCustomFiles[slot] = true;
      return registerName;
    } catch (err: any) {
      console.warn('[PDF Theme Font Fallback]', {
        slot,
        message: err?.message || String(err),
      });
      return null;
    }
  };

  const reg = tryRegister('regular', 'SJThemeRegular', PDF_THEME.fontFamily.optionalFiles.regular);
  if (reg) resolved.regular = reg;

  const med = tryRegister('medium', 'SJThemeMedium', PDF_THEME.fontFamily.optionalFiles.medium);
  if (med) resolved.medium = med;

  const bld = tryRegister('bold', 'SJThemeBold', PDF_THEME.fontFamily.optionalFiles.bold);
  if (bld) resolved.bold = bld;

  const uni = tryRegister('unicode', 'SJThemeUnicode', PDF_THEME.fontFamily.optionalFiles.unicode);
  if (uni) resolved.unicode = uni;

  const uniBold = tryRegister(
    'unicodeBold',
    'SJThemeUnicodeBold',
    PDF_THEME.fontFamily.optionalFiles.unicodeBold
  );
  if (uniBold) resolved.unicodeBold = uniBold;

  return resolved;
}

export function hasNonWinAnsiGlyphs(text: string): boolean {
  return /[^\x00-\x7F\u00A0-\u00FF\u2013\u2014\u2018-\u201E\u2022\u2026\u20AC]/.test(text);
}
