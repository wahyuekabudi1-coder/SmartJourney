// ==============================================================================
// SMART JOURNEY UNIVERSAL SERVICE PRICING REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';
import type { ServicePricingConfig } from '../../../src/utils/servicePricingEngine';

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

function parseConfig(val: any): ServicePricingConfig | null {
  if (!val) return null;
  if (typeof val === 'object') return val as ServicePricingConfig;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as ServicePricingConfig;
    } catch {
      return null;
    }
  }
  return null;
}

export class ServicePricingRepository {
  private async col() {
    return getCollection<StoredServicePricing>(COLLECTIONS.SERVICE_PRICING_CONFIGS);
  }

  async getAll(): Promise<StoredServicePricing[]> {
    const col = await this.col();
    const docs = await col.find({}, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).toArray();
    const results: StoredServicePricing[] = [];
    for (const d of docs) {
      const cfg = parseConfig(d.pricingConfig);
      if (cfg) {
        results.push({
          id: d.id,
          serviceType: d.serviceType,
          serviceId: d.serviceId,
          serviceName: d.serviceName || '',
          pricingConfig: cfg,
          updatedAt: d.updatedAt || new Date().toISOString(),
        });
      }
    }
    return results;
  }

  async getByService(serviceType: string, serviceId: string): Promise<StoredServicePricing | null> {
    const cleanType = assertSafeString(serviceType, 'serviceType');
    const cleanId = assertSafeString(serviceId, 'serviceId');
    if (!cleanType || !cleanId) return null;
    const key = makeKey(cleanType, cleanId);
    const col = await this.col();
    const doc = await col.findOne(
      { $or: [{ id: key }, { serviceType: cleanType, serviceId: cleanId }] },
      { projection: { _id: 0 } }
    );
    if (!doc) return null;
    const cfg = parseConfig(doc.pricingConfig);
    if (!cfg) return null;
    return {
      id: doc.id,
      serviceType: doc.serviceType,
      serviceId: doc.serviceId,
      serviceName: doc.serviceName || '',
      pricingConfig: cfg,
      updatedAt: doc.updatedAt || new Date().toISOString(),
    };
  }

  async save(
    serviceType: string,
    serviceId: string,
    serviceName: string,
    pricingConfig: ServicePricingConfig
  ): Promise<StoredServicePricing> {
    const cleanType = assertSafeString(serviceType, 'serviceType');
    const cleanId = assertSafeString(serviceId, 'serviceId');
    const key = makeKey(cleanType, cleanId);
    const now = new Date().toISOString();
    const col = await this.col();

    const existing = await this.getByService(cleanType, cleanId);
    const targetId = existing ? existing.id : key;

    const record: StoredServicePricing = {
      id: targetId,
      serviceType: cleanType,
      serviceId: cleanId,
      serviceName: serviceName || existing?.serviceName || '',
      pricingConfig,
      updatedAt: now,
    };

    await col.updateOne({ id: targetId }, { $set: record }, { upsert: true });
    return record;
  }

  async remove(serviceType: string, serviceId: string): Promise<boolean> {
    const cleanType = assertSafeString(serviceType, 'serviceType');
    const cleanId = assertSafeString(serviceId, 'serviceId');
    const key = makeKey(cleanType, cleanId);
    const col = await this.col();
    const res = await col.deleteOne({
      $or: [{ id: key }, { serviceType: cleanType, serviceId: cleanId }],
    });
    return res.deletedCount > 0;
  }
}

export const servicePricingRepo = new ServicePricingRepository();
