/**
 * Centralized Exchange Rate Configuration & Direct IDR Conversion Engine
 *
 * Rules:
 * 1. Base currency of Smart Journey's pricing engine is ALWAYS IDR.
 * 2. Conversions are performed directly from base IDR (NEVER chained IDR -> USD -> CNY).
 * 3. Exchange rates are configurable by Admin and stored in `system_meta` (metaKey: 'exchange_rates').
 * 4. If a rate is missing or invalid (<= 0 / NaN), conversion returns `valid: false` instead of bogus numbers.
 * 5. Previously created bookings store an immutable exchange-rate snapshot; never recalculate issued invoices from live rates.
 */

export type SupportedLanguage = 'id' | 'en' | 'zh';
export type SupportedCurrency = 'IDR' | 'USD' | 'CNY';

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = ['id', 'en', 'zh'] as const;
export const SUPPORTED_CURRENCIES: readonly SupportedCurrency[] = ['IDR', 'USD', 'CNY'] as const;

export interface ExchangeRatesConfig {
  baseCurrency: 'IDR';
  /** Number of IDR per 1 USD (e.g., 16000 means 1 USD = Rp 16.000) */
  idrPerUsd: number;
  /** Number of IDR per 1 CNY (e.g., 2222 means 1 CNY = Rp 2.222) */
  idrPerCny: number;
  updatedAt: string;
  source: 'default' | 'admin_config' | string;
  updatedBy?: string;
}

export interface ExchangeRateSnapshot {
  baseCurrency: 'IDR';
  currency: SupportedCurrency;
  /** IDR per 1 unit of `currency` (1 for IDR, idrPerUsd for USD, idrPerCny for CNY) */
  exchangeRate: number;
  idrPerUsd: number;
  idrPerCny: number;
  capturedAt: string;
  source: string;
}

export interface DirectConversionResult {
  valid: boolean;
  baseCurrency: 'IDR';
  baseAmountIDR: number;
  currency: SupportedCurrency;
  exchangeRate: number;
  convertedAmount: number;
  formatted: string;
  error?: string;
}

export const DEFAULT_EXCHANGE_RATES: ExchangeRatesConfig = {
  baseCurrency: 'IDR',
  idrPerUsd: 16000,
  idrPerCny: 2222,
  updatedAt: '2026-01-01T00:00:00.000Z',
  source: 'default',
};

export function normalizeSupportedLanguage(val: unknown, fallback: SupportedLanguage = 'id'): SupportedLanguage {
  const raw = String(val ?? '').trim().toLowerCase();
  if (raw === 'id' || raw === 'indonesian' || raw === 'indonesia' || raw === 'id-id') return 'id';
  if (raw === 'en' || raw === 'english' || raw === 'en-us' || raw === 'en-gb') return 'en';
  if (raw === 'zh' || raw === 'zh-cn' || raw === 'zh-hans' || raw === 'cn' || raw === 'chinese') return 'zh';
  return fallback;
}

export function normalizeSupportedCurrency(val: unknown, fallback: SupportedCurrency = 'IDR'): SupportedCurrency {
  const raw = String(val ?? '').trim().toUpperCase();
  if (raw === 'IDR' || raw === 'RP' || raw === 'RUPIAH') return 'IDR';
  if (raw === 'USD' || raw === 'US$' || raw === '$') return 'USD';
  if (raw === 'CNY' || raw === 'RMB' || raw === 'YUAN' || raw === '¥') return 'CNY';
  return fallback;
}

export function isValidPositiveRate(rate: unknown): rate is number {
  const num = Number(rate);
  return Number.isFinite(num) && num > 0;
}

export function sanitizeExchangeRatesConfig(raw: any, fallback: ExchangeRatesConfig = DEFAULT_EXCHANGE_RATES): ExchangeRatesConfig {
  const idrPerUsd = isValidPositiveRate(raw?.idrPerUsd) ? Number(raw.idrPerUsd) : fallback.idrPerUsd;
  const idrPerCny = isValidPositiveRate(raw?.idrPerCny) ? Number(raw.idrPerCny) : fallback.idrPerCny;
  return {
    baseCurrency: 'IDR',
    idrPerUsd,
    idrPerCny,
    updatedAt: typeof raw?.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt : fallback.updatedAt,
    source: typeof raw?.source === 'string' && raw.source.trim() ? raw.source : fallback.source,
    ...(typeof raw?.updatedBy === 'string' && raw.updatedBy.trim() ? { updatedBy: raw.updatedBy.trim() } : {}),
  };
}

export function getRateForCurrency(
  currency: SupportedCurrency,
  rates: Pick<ExchangeRatesConfig, 'idrPerUsd' | 'idrPerCny'> | null | undefined
): number | null {
  if (currency === 'IDR') return 1;
  if (!rates) return null;
  if (currency === 'USD') {
    return isValidPositiveRate(rates.idrPerUsd) ? Number(rates.idrPerUsd) : null;
  }
  if (currency === 'CNY') {
    return isValidPositiveRate(rates.idrPerCny) ? Number(rates.idrPerCny) : null;
  }
  return null;
}

export function roundConvertedAmount(amount: number, currency: SupportedCurrency): number {
  if (!Number.isFinite(amount)) return 0;
  if (currency === 'IDR') return Math.round(amount);
  return Number(amount.toFixed(2));
}

export function formatCurrencyValue(amount: number, currency: SupportedCurrency): string {
  if (!Number.isFinite(amount)) return '';
  if (currency === 'IDR') {
    const rounded = Math.round(amount);
    return `Rp ${rounded.toLocaleString('id-ID')}`;
  }
  if (currency === 'USD') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  }
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'CNY',
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function convertFromIDR(
  amountIDR: number,
  currency: SupportedCurrency,
  rates: Pick<ExchangeRatesConfig, 'idrPerUsd' | 'idrPerCny'> | null | undefined,
  language: SupportedLanguage = 'id'
): DirectConversionResult {
  const safeIDR = Number.isFinite(Number(amountIDR)) ? Math.round(Number(amountIDR)) : 0;

  if (currency === 'IDR') {
    return {
      valid: true,
      baseCurrency: 'IDR',
      baseAmountIDR: safeIDR,
      currency: 'IDR',
      exchangeRate: 1,
      convertedAmount: safeIDR,
      formatted: formatCurrencyValue(safeIDR, 'IDR'),
    };
  }

  const rate = getRateForCurrency(currency, rates);
  if (!rate) {
    const msg =
      language === 'zh'
        ? `暂无法获取 ${currency} 汇率`
        : language === 'en'
          ? `Exchange rate for ${currency} is currently unavailable`
          : `Kurs ${currency} sedang tidak tersedia`;
    return {
      valid: false,
      baseCurrency: 'IDR',
      baseAmountIDR: safeIDR,
      currency,
      exchangeRate: 0,
      convertedAmount: 0,
      formatted: '',
      error: msg,
    };
  }

  const convertedAmount = roundConvertedAmount(safeIDR / rate, currency);
  return {
    valid: true,
    baseCurrency: 'IDR',
    baseAmountIDR: safeIDR,
    currency,
    exchangeRate: rate,
    convertedAmount,
    formatted: formatCurrencyValue(convertedAmount, currency),
  };
}

export function formatIDRInCurrency(
  amountIDR: number,
  currency: SupportedCurrency,
  rates: Pick<ExchangeRatesConfig, 'idrPerUsd' | 'idrPerCny'> | null | undefined,
  language: SupportedLanguage = 'id'
): string {
  const res = convertFromIDR(amountIDR, currency, rates, language);
  if (!res.valid) {
    return `${formatCurrencyValue(amountIDR, 'IDR')} (${res.error})`;
  }
  return res.formatted;
}

export function buildExchangeRateSnapshot(
  currency: SupportedCurrency,
  rates: ExchangeRatesConfig | null | undefined,
  capturedAt: string = new Date().toISOString()
): ExchangeRateSnapshot | null {
  if (currency === 'IDR') {
    const safe = sanitizeExchangeRatesConfig(rates);
    return {
      baseCurrency: 'IDR',
      currency: 'IDR',
      exchangeRate: 1,
      idrPerUsd: safe.idrPerUsd,
      idrPerCny: safe.idrPerCny,
      capturedAt,
      source: safe.source,
    };
  }
  const rate = getRateForCurrency(currency, rates);
  if (!rate || !rates) return null;
  return {
    baseCurrency: 'IDR',
    currency,
    exchangeRate: rate,
    idrPerUsd: Number(rates.idrPerUsd),
    idrPerCny: Number(rates.idrPerCny),
    capturedAt,
    source: rates.source || 'admin_config',
  };
}

export function formatExchangeRateLabel(
  currency: SupportedCurrency,
  exchangeRate: number
): string {
  if (currency === 'IDR') return '1 IDR = 1 IDR';
  if (!isValidPositiveRate(exchangeRate)) return `${currency} rate unavailable`;
  return `1 ${currency} = Rp ${Math.round(exchangeRate).toLocaleString('id-ID')}`;
}
