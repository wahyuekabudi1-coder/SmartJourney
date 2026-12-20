// ==============================================================================
// SMART JOURNEY UNIVERSAL SERVICE PRICING REPOSITORY
// Stores dynamic Cost Components & Pricing Config for any Smart Journey service
// (Private Tour, Open Trip, Event & Gathering, Airport Transfer, Taxi, Car Rental)
// ==============================================================================

import { DatabaseClient } from '../types';
import { getDB } from '../pool';
import { ServicePricingConfig } from '../../../src/utils/servicePricingEngine';

export interface StoredServicePricing {
  id: string;
  serviceType: string;
  serviceId: string;
  serviceName: string;
  pricingConfig: ServicePricingConfig;
  updatedAt: string;
}

function makeKey(serviceType: string, serviceId: string): string {
  return `${String(serviceType).trim().toLowerCase()}::${String(serviceId).trim()}`;
}

export class ServicePricingRepository {
  private async db(): Promise<DatabaseClient> {
    return await getDB();
  }

  async getAll(): Promise<StoredServicePricing[]> {
    const client = await this.db();
    const rows = await client.query<{
      id: string;
      service_type: string;
      service_id: string;
      service_name: string | null;
      pricing_config: string;
      updated_at: string | null;
    }>('SELECT * FROM service_pricing_configs ORDER BY updated_at DESC');

    const results: StoredServicePricing[] = [];
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.pricing_config);
        results.push({
          id: r.id,
          serviceType: r.service_type,
          serviceId: r.service_id,
          serviceName: r.service_name || '',
          pricingConfig: parsed,
          updatedAt: r.updated_at || new Date().toISOString()
        });
      } catch {
        // Ignore corrupted JSON rows safely
      }
    }
    return results;
  }

  async getByService(serviceType: string, serviceId: string): Promise<StoredServicePricing | null> {
    const client = await this.db();
    const key = makeKey(serviceType, serviceId);
    const rows = await client.query<{
      id: string;
      service_type: string;
      service_id: string;
      service_name: string | null;
      pricing_config: string;
      updated_at: string | null;
    }>(
      'SELECT * FROM service_pricing_configs WHERE id = ? OR (service_type = ? AND service_id = ?) LIMIT 1',
      [key, serviceType, serviceId]
    );
    if (!rows || rows.length === 0) return null;
    const r = rows[0];
    try {
      return {
        id: r.id,
        serviceType: r.service_type,
        serviceId: r.service_id,
        serviceName: r.service_name || '',
        pricingConfig: JSON.parse(r.pricing_config),
        updatedAt: r.updated_at || new Date().toISOString()
      };
    } catch {
      return null;
    }
  }

  async save(
    serviceType: string,
    serviceId: string,
    serviceName: string,
    pricingConfig: ServicePricingConfig
  ): Promise<StoredServicePricing> {
    const client = await this.db();
    const key = makeKey(serviceType, serviceId);
    const now = new Date().toISOString();
    const serialized = JSON.stringify(pricingConfig);

    const existing = await this.getByService(serviceType, serviceId);
    if (existing) {
      await client.execute(
        'UPDATE service_pricing_configs SET service_name = ?, pricing_config = ?, updated_at = ? WHERE id = ?',
        [serviceName || existing.serviceName, serialized, now, existing.id]
      );
    } else {
      await client.execute(
        'INSERT INTO service_pricing_configs (id, service_type, service_id, service_name, pricing_config, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [key, serviceType, serviceId, serviceName || '', serialized, now]
      );
    }

    return {
      id: existing ? existing.id : key,
      serviceType,
      serviceId,
      serviceName,
      pricingConfig,
      updatedAt: now
    };
  }

  async remove(serviceType: string, serviceId: string): Promise<boolean> {
    const client = await this.db();
    const key = makeKey(serviceType, serviceId);
    const res = await client.execute(
      'DELETE FROM service_pricing_configs WHERE id = ? OR (service_type = ? AND service_id = ?)',
      [key, serviceType, serviceId]
    );
    return res.affectedRows > 0;
  }
}

export const servicePricingRepo = new ServicePricingRepository();
