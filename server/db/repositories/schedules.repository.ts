// ==============================================================================
// SMART JOURNEY SCHEDULES REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';

export interface ScheduleEntity {
  id: string;
  name: string;
  category: string;
  startDate: string;
  endDate: string;
  slots: number;
  notes?: string;
  createdAt: string;
}

export class SchedulesRepository {
  private async col() {
    return getCollection<ScheduleEntity>(COLLECTIONS.SCHEDULES);
  }

  async getAll(): Promise<ScheduleEntity[]> {
    const col = await this.col();
    const docs = await col.find({}, { projection: { _id: 0 } }).sort({ startDate: 1 }).toArray();
    return docs.map((d) => ({
      id: d.id,
      name: d.name || '',
      category: d.category || 'General',
      startDate: d.startDate || '',
      endDate: d.endDate || '',
      slots: Number(d.slots) || 0,
      notes: d.notes || '',
      createdAt: d.createdAt || new Date().toISOString(),
    }));
  }

  async create(schedule: Partial<ScheduleEntity>): Promise<ScheduleEntity> {
    const col = await this.col();
    const id = assertSafeString(schedule.id, 'id') || `sch-${Date.now()}`;
    const now = new Date().toISOString();

    const doc: ScheduleEntity = {
      id,
      name: schedule.name || '',
      category: schedule.category || 'General',
      startDate: schedule.startDate || '',
      endDate: schedule.endDate || '',
      slots: Number(schedule.slots) || 0,
      notes: schedule.notes || '',
      createdAt: schedule.createdAt || now,
    };

    await col.updateOne({ id }, { $set: doc }, { upsert: true });
    return doc;
  }

  async save(schedule: Partial<ScheduleEntity>): Promise<ScheduleEntity> {
    return this.create(schedule);
  }

  async delete(id: string): Promise<boolean> {
    const cleanId = assertSafeString(id, 'id');
    if (!cleanId) return false;
    const col = await this.col();
    const res = await col.deleteOne({ id: cleanId });
    return res.deletedCount > 0;
  }
}

export const schedulesRepo = new SchedulesRepository();
