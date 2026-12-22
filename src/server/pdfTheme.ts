import fs from 'fs';
import path from 'path';

/**
 * Centralized Design System & Typography Configuration for Smart Journey Invoice PDFs.
 *
 * To customize font family, font size, colors, spacing, margins, or table styling later,
 * edit ONLY this file (`src/server/pdfTheme.ts`).
 *
 * Note on fonts:
 * - By default, this project ships no bundled `.ttf`/`.otf` files inside `public/fonts/`.
 * - The theme therefore defaults to PDFKit's built-in standard fonts (`Helvetica` / `Helvetica-Bold`),
 *   which work reliably on both local Node.js and Vercel Serverless (bundled via `vercel.json`).
 * - To switch to a custom or Unicode/CJK font (e.g. Inter, Plus Jakarta Sans, or Noto Sans SC):
 *   1. Place the `.ttf`/`.otf` files in `public/fonts/`.
 *   2. Add `public/fonts/**` to `functions["api/index.js"].includeFiles` in `vercel.json`.
 *   3. Update `PDF_THEME.fontFamily.optionalFiles` below.
 *   If any optional font file is missing or unreadable, the resolver safely falls back to
 *   the built-in standard fonts without throwing an error.
 */

export interface PdfThemeFontFiles {
  regular?: string;
  medium?: string;
  bold?: string;
  unicode?: string;
}

export interface ResolvedPdfFonts {
  regular: string;
  medium: string;
  bold: string;
  unicode: string | null;
  usingCustomFiles: {
    regular: boolean;
    medium: boolean;
    bold: boolean;
    unicode: boolean;
  };
}

export const PDF_THEME = {
  page: {
    size: 'A4' as const,
    width: 595.28,
    height: 841.89,
  },

  fontFamily: {
    /** Built-in safe PDFKit font names (used when no custom font file is configured/found). */
    regular: 'Helvetica' as const,
    medium: 'Helvetica-Bold' as const,
    bold: 'Helvetica-Bold' as const,
    fallback: 'Helvetica' as const,
    /**
     * Optional project-local font file candidates (relative to project root).
     * Leave filenames as optional paths inside `public/fonts/` — missing files are safely ignored.
     */
    optionalFiles: {
      regular: ['public/fonts/Inter-Regular.ttf', 'public/fonts/PlusJakartaSans-Regular.ttf'],
      medium: ['public/fonts/Inter-Medium.ttf', 'public/fonts/PlusJakartaSans-Medium.ttf'],
      bold: ['public/fonts/Inter-Bold.ttf', 'public/fonts/PlusJakartaSans-Bold.ttf'],
      unicode: [
        'public/fonts/NotoSansSC-Regular.ttf',
        'public/fonts/NotoSansSC-Regular.otf',
        'public/fonts/NotoSans-Regular.ttf',
      ],
    },
  },

  fontWeight: {
    regular: 'regular' as const,
    medium: 'medium' as const,
    bold: 'bold' as const,
  },

  fontSize: {
    brandTitle: 17,
    brandTagline: 8,
    companyName: 8.8,
    companyMeta: 7.4,
    invoiceTitle: 27,
    serviceSubtitle: 12,
    docSubtitle: 8,
    docSubtitleMuted: 7.4,
    statusBadge: 8,
    invoiceNumberLabel: 6.6,
    invoiceNumberValue: 9,
    section: 7.5,
    label: 6.8,
    body: 8,
    value: 8.4,
    valueStrong: 9,
    tableHeader: 7.4,
    tableCell: 7.9,
    totalLabel: 9,
    totalValue: 13.5,
    terms: 7.4,
    small: 6.6,
    verificationHash: 8.2,
    footerTitle: 7.8,
    runningHeader: 7.2,
  },

  letterSpacing: {
    title: 1.8,
    section: 1.2,
    label: 0.7,
    tagline: 1.5,
    badge: 1.0,
    normal: 0,
  },

  lineHeight: {
    tight: 1.15,
    normal: 1.35,
    relaxed: 1.5,
    terms: 1.45,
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
    discountText: '#8C3B3B',
    pendingText: '#7A5B1A',
    pendingBg: '#FCF9EE',
    pendingBorder: '#E8DCB3',
  },

  spacing: {
    pageMargin: 44,
    sectionGap: 16,
    rowGap: 12,
    padding: 12,
    columnGap: 22,
    headerLogoSize: 40,
    headerLogoGap: 12,
    headerDividerOffset: 248,
    headerAccentBarWidth: 46,
    headerAccentBarHeight: 2,
    goldRuleWidth: 36,
    goldRuleHeight: 2.4,
    footerHeight: 48,
    footerReserveGap: 12,
  },

  /** Alias kept explicit for callers adjusting vertical flow between major blocks. */
  sectionSpacing: {
    afterHeader: 18,
    afterTitle: 16,
    afterBookingInfo: 16,
    afterTable: 16,
    afterPayment: 16,
    afterTerms: 12,
  },

  tableStyle: {
    headerHeight: 24,
    headerRadius: 1.5,
    rowMinHeight: 26,
    borderWidth: 0.55,
    cellPaddingX: 9,
    cellPaddingY: 6.5,
    /** Ratios summing to 1.0 across the content width. */
    columnWidths: {
      no: 0.065,
      description: 0.455,
      qty: 0.125,
      unitPrice: 0.175,
      amount: 0.18,
    },
    zebraBg: null as string | null,
  },

  pageMargin: {
    top: 32,
    bottom: 28,
    left: 44,
    right: 44,
  },

  borderWidth: {
    hairline: 0.6,
    subtle: 0.75,
    accent: 1.25,
  },

  radius: {
    none: 0,
    tiny: 1.5,
    small: 2,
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
    const candidates = [path.join(cwd, relPath)];
    if (typeof __dirname === 'string') {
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

/**
 * Safely registers optional custom font files configured in `PDF_THEME.fontFamily.optionalFiles`
 * and falls back cleanly to PDFKit built-in fonts when files are absent or unreadable.
 */
export function resolveThemeFonts(doc: PDFKit.PDFDocument): ResolvedPdfFonts {
  const resolved: ResolvedPdfFonts = {
    regular: PDF_THEME.fontFamily.regular,
    medium: PDF_THEME.fontFamily.medium,
    bold: PDF_THEME.fontFamily.bold,
    unicode: null,
    usingCustomFiles: {
      regular: false,
      medium: false,
      bold: false,
      unicode: false,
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

  return resolved;
}

/** Returns true if text contains glyphs outside PDFKit standard WinAnsi encoding. */
export function hasNonWinAnsiGlyphs(text: string): boolean {
  return /[^\x00-\x7F\u00A0-\u00FF\u2013\u2014\u2018-\u201E\u2022\u2026\u20AC]/.test(text);
}
