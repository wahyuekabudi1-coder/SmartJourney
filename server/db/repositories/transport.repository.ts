// ==============================================================================
// SMART JOURNEY TRANSPORT REPOSITORY (RENTAL, TAXI, AIRPORT TRANSFERS & FLEET)
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';
import type { TransportDataDocument } from '../types';

export type TransportCategory =
  | 'rentals'
  | 'airportTransfers'
  | 'taxiServices'
  | 'fleet'
  | 'drivers'
  | 'guides';

export class TransportRepository {
  private async col() {
    return getCollection<TransportDataDocument>(COLLECTIONS.TRANSPORT_DATA);
  }

  async getCategoryData<T = any>(category: TransportCategory | string): Promise<T | null> {
    const cleanCategory = assertSafeString(category, 'category');
    if (!cleanCategory) return null;
    const col = await this.col();
    const doc = await col.findOne({ category: cleanCategory }, { projection: { _id: 0, data: 1 } });
    if (!doc) return null;
    if (typeof doc.data === 'string') {
      try {
        return JSON.parse(doc.data) as T;
      } catch {
        return null;
      }
    }
    return (doc.data ?? null) as T | null;
  }

  async saveCategoryData(category: TransportCategory | string, data: any): Promise<void> {
    const cleanCategory = assertSafeString(category, 'category');
    if (!cleanCategory) throw new Error('category is required');
    const col = await this.col();
    const now = new Date().toISOString();

    await col.updateOne(
      { category: cleanCategory },
      {
        $set: {
          category: cleanCategory,
          data: data ?? {},
          updatedAt: now,
        },
      },
      { upsert: true }
    );
  }

  async getTaxiRoutes(): Promise<any[]> {
    const data = await this.getCategoryData<any>('taxiServices');
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.routes)) return data.routes;
    return [];
  }

  async saveTaxiRoutes(routes: any[]): Promise<void> {
    const current = await this.getCategoryData<any>('taxiServices');
    if (current && typeof current === 'object' && !Array.isArray(current)) {
      await this.saveCategoryData('taxiServices', {
        ...current,
        routes,
      });
    } else {
      await this.saveCategoryData('taxiServices', {
        masterAreas: [
          { id: 'area-sub', code: 'SUB', name: 'Surabaya', type: 'City' },
          { id: 'area-mlg', code: 'MLG', name: 'Malang', type: 'City' },
          { id: 'area-brm', code: 'BRM', name: 'Bromo', type: 'City' },
        ],
        destinations: [],
        pricingRules: [
          { id: 'taxi-rule-sub-mlg', source_id: 'area-sub', destination_id: 'area-mlg', price_idr: 300000, status: 'Active' },
          { id: 'taxi-rule-sub-brm', source_id: 'area-sub', destination_id: 'area-brm', price_idr: 650000, status: 'Active' },
          { id: 'taxi-rule-sub-mlg-prem', source_id: 'area-sub', destination_id: 'area-mlg', vehicle_type: 'Premium', price_idr: 450000, status: 'Active' },
        ],
        areaRules: [
          { id: 'ar-brm-surcharge', area_id: 'area-brm', surcharge_idr: 50000, is_blackout: false, note: 'Bromo National Park Entrance Surcharge' },
        ],
        importHistory: [],
        routes,
      });
    }
  }

  async getAirportTransfers(): Promise<any[]> {
    const data = await this.getCategoryData<any>('airportTransfers');
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.transfers)) return data.transfers;
    return [];
  }

  async saveAirportTransfers(transfers: any[]): Promise<void> {
    const current = await this.getCategoryData<any>('airportTransfers');
    if (current && typeof current === 'object' && !Array.isArray(current)) {
      current.transfers = Array.isArray(transfers) ? transfers : [];
      await this.saveCategoryData('airportTransfers', current);
    } else {
      await this.saveCategoryData('airportTransfers', {
        airports: [],
        routes: [],
        transfers: Array.isArray(transfers) ? transfers : [],
      });
    }
  }
}

export const transportRepo = new TransportRepository();
