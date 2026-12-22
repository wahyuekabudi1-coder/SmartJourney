// ==============================================================================
// SMART JOURNEY EXCHANGE RATES REPOSITORY
// Stored centrally in MongoDB `system_meta` collection under metaKey: 'exchange_rates'
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection } from '../database';
import {
  DEFAULT_EXCHANGE_RATES,
  ExchangeRatesConfig,
  isValidPositiveRate,
  sanitizeExchangeRatesConfig,
} from '../../../src/utils/exchangeRates';

const META_KEY = 'exchange_rates';

interface ExchangeRatesMetaDoc {
  metaKey: string;
  baseCurrency: 'IDR';
  idrPerUsd: number;
  idrPerCny: number;
  updatedAt: string;
  source: string;
  updatedBy?: string;
}

export class ExchangeRatesRepository {
  private async col() {
    return getCollection<ExchangeRatesMetaDoc>(COLLECTIONS.SYSTEM_META);
  }

  async getRates(): Promise<ExchangeRatesConfig> {
    try {
      const col = await this.col();
      const doc = await col.findOne({ metaKey: META_KEY }, { projection: { _id: 0 } });
      if (!doc) {
        return { ...DEFAULT_EXCHANGE_RATES };
      }
      if (!isValidPositiveRate(doc.idrPerUsd) || !isValidPositiveRate(doc.idrPerCny)) {
        return { ...DEFAULT_EXCHANGE_RATES, source: 'fallback_invalid_config' };
      }
      return sanitizeExchangeRatesConfig(doc);
    } catch (err) {
      console.warn('[ExchangeRatesRepository.getRates] Fallback to defaults:', (err as any)?.message || err);
      return { ...DEFAULT_EXCHANGE_RATES };
    }
  }

  /**
   * Returns raw configured rates without substituting defaults when absent/invalid.
   * Useful for surfacing explicit unavailability when an admin sets invalid values.
   */
  async getStoredRatesStrict(): Promise<ExchangeRatesConfig | null> {
    const col = await this.col();
    const doc = await col.findOne({ metaKey: META_KEY }, { projection: { _id: 0 } });
    if (!doc) {
      return { ...DEFAULT_EXCHANGE_RATES };
    }
    if (!isValidPositiveRate(doc.idrPerUsd) || !isValidPositiveRate(doc.idrPerCny)) {
      return null;
    }
    return sanitizeExchangeRatesConfig(doc);
  }

  async updateRates(input: {
    idrPerUsd: number;
    idrPerCny: number;
    updatedBy?: string;
  }): Promise<ExchangeRatesConfig> {
    const idrPerUsd = Number(input.idrPerUsd);
    const idrPerCny = Number(input.idrPerCny);

    if (!isValidPositiveRate(idrPerUsd) || idrPerUsd < 1000 || idrPerUsd > 1000000) {
      throw new Error('Nilai tukar USD ke IDR tidak valid (harus angka antara 1.000 dan 1.000.000).');
    }
    if (!isValidPositiveRate(idrPerCny) || idrPerCny < 100 || idrPerCny > 100000) {
      throw new Error('Nilai tukar CNY ke IDR tidak valid (harus angka antara 100 dan 100.000).');
    }

    const updatedAt = new Date().toISOString();
    const doc: ExchangeRatesMetaDoc = {
      metaKey: META_KEY,
      baseCurrency: 'IDR',
      idrPerUsd: Math.round(idrPerUsd * 100) / 100,
      idrPerCny: Math.round(idrPerCny * 100) / 100,
      updatedAt,
      source: 'admin_config',
      updatedBy: input.updatedBy ? String(input.updatedBy).trim() : 'admin',
    };

    const col = await this.col();
    await col.updateOne(
      { metaKey: META_KEY },
      { $set: doc },
      { upsert: true }
    );

    return sanitizeExchangeRatesConfig(doc);
  }
}

export const exchangeRatesRepo = new ExchangeRatesRepository();
