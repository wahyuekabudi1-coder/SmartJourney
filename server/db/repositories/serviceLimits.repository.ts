// ==============================================================================
// SMART JOURNEY SERVICE LIMITS REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';
import type { ServiceLimitDocument } from '../types';

export class ServiceLimitsRepository {
  private async col() {
    return getCollection<ServiceLimitDocument>(COLLECTIONS.SERVICE_LIMITS);
  }

  async getAll(): Promise<Record<string, number>> {
    const col = await this.col();
    const docs = await col.find({}, { projection: { _id: 0, serviceType: 1, dailyLimit: 1 } }).toArray();
    const defaults: Record<string, number> = {
      tour: 8,
      airport: 6,
      taxi: 7,
      rental: 9,
    };
    for (const d of docs) {
      defaults[d.serviceType] = Number(d.dailyLimit);
    }
    return defaults;
  }

  async getLimits(): Promise<Record<string, number>> {
    return this.getAll();
  }

  async setLimit(serviceType: string, limit: number): Promise<void> {
    const cleanType = assertSafeString(serviceType, 'serviceType');
    if (!cleanType) return;
    const col = await this.col();
    const now = new Date().toISOString();
    await col.updateOne(
      { serviceType: cleanType },
      {
        $set: {
          serviceType: cleanType,
          dailyLimit: Number(limit),
          updatedAt: now,
        },
      },
      { upsert: true }
    );
  }

  async saveLimits(limits: Record<string, any>): Promise<Record<string, number>> {
    for (const [key, val] of Object.entries(limits || {})) {
      if (typeof val === 'number' || !Number.isNaN(Number(val))) {
        await this.setLimit(key, Number(val));
      }
    }
    return this.getAll();
  }
}

export const serviceLimitsRepo = new ServiceLimitsRepository();
