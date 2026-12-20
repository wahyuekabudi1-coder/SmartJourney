// ==============================================================================
// SMART JOURNEY OPERATIONAL ASSIGNMENTS REPOSITORY
// Native MongoDB Atlas implementation
// ==============================================================================

import { COLLECTIONS } from '../collections';
import { getCollection, assertSafeString } from '../database';
import type { OperationalAssignmentDocument } from '../types';
import { transportRepo } from './transport.repository';

export interface OperationalAssignment {
  bookingId: string;
  bookingCode: string;
  vehicleName: string;
  plateNumber: string;
  driverName: string;
  driverPhone: string;
  guideName?: string;
  guidePhone?: string;
  status: 'Assigned' | 'Ready' | 'On Trip' | 'Completed';
  note?: string;
  assignedAt: string;
  updatedAt?: string;
}

export interface FleetItem {
  id: string;
  name: string;
  plateNumber: string;
  capacity: number;
}

export interface DriverItem {
  id: string;
  name: string;
  phone: string;
  license?: string;
  rating?: number;
}

export interface GuideItem {
  id: string;
  name: string;
  phone: string;
  languages?: string;
}

export const DEFAULT_FLEET: FleetItem[] = [
  { id: 'f-hiace-premio', name: 'Toyota HiAce Premio', plateNumber: 'N 7088 SJ', capacity: 11 },
  { id: 'f-hiace-commuter', name: 'Toyota HiAce Commuter', plateNumber: 'N 7192 SJ', capacity: 15 },
  { id: 'f-innova-reborn', name: 'Toyota Innova Reborn', plateNumber: 'N 1450 SJ', capacity: 7 },
  { id: 'f-avanza', name: 'Toyota Avanza', plateNumber: 'N 1823 SJ', capacity: 5 },
];

export const DEFAULT_DRIVERS: DriverItem[] = [
  { id: 'd-1', name: 'Bpk. Hendra Saputra', phone: '+62 812-3456-7890', license: 'B1 Umum', rating: 5.0 },
  { id: 'd-2', name: 'Bpk. Agus Santoso', phone: '+62 813-9876-5432', license: 'A Umum', rating: 4.9 },
  { id: 'd-3', name: 'Bpk. Tomi Wijaya', phone: '+62 852-1122-3344', license: 'B1 Umum', rating: 5.0 },
  { id: 'd-4', name: 'Bpk. Made Artawa', phone: '+62 821-4455-6677', license: 'A Umum', rating: 4.8 },
];

export const DEFAULT_GUIDES: GuideItem[] = [
  { id: 'g-1', name: 'Mas Dimas (HPI Certified)', phone: '+62 812-8899-0011', languages: 'ID, EN' },
  { id: 'g-2', name: 'Bli Wayan Budiana', phone: '+62 819-2233-4455', languages: 'ID, EN, ZH' },
  { id: 'g-3', name: 'Mbak Rina Oktaviani', phone: '+62 856-7788-9900', languages: 'ID, EN' },
];

function docToAssignment(r: OperationalAssignmentDocument): OperationalAssignment {
  return {
    bookingId: r.bookingId,
    bookingCode: r.bookingCode,
    vehicleName: r.vehicleName || '',
    plateNumber: r.plateNumber || '',
    driverName: r.driverName || '',
    driverPhone: r.driverPhone || '',
    guideName: r.guideName || undefined,
    guidePhone: r.guidePhone || undefined,
    status: (r.status as any) || 'Ready',
    note: r.note || '',
    assignedAt: r.assignedAt,
    updatedAt: r.updatedAt,
  };
}

export class AssignmentsRepository {
  private async col() {
    return getCollection<OperationalAssignmentDocument>(COLLECTIONS.OPERATIONAL_ASSIGNMENTS);
  }

  async getAll(): Promise<Record<string, OperationalAssignment>> {
    const col = await this.col();
    const docs = await col.find({}, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).toArray();
    const result: Record<string, OperationalAssignment> = {};
    for (const d of docs) {
      const assignment = docToAssignment(d);
      if (d.bookingCode) result[d.bookingCode] = assignment;
      if (d.bookingId) result[d.bookingId] = assignment;
    }
    return result;
  }

  async getByKey(key: string): Promise<OperationalAssignment | null> {
    const cleanKey = assertSafeString(key, 'key');
    if (!cleanKey) return null;
    const col = await this.col();
    const doc = await col.findOne(
      { $or: [{ bookingCode: cleanKey }, { bookingId: cleanKey }, { id: cleanKey }] },
      { projection: { _id: 0 } }
    );
    return doc ? docToAssignment(doc) : null;
  }

  async save(
    assignment: Partial<OperationalAssignment> & { bookingCode: string }
  ): Promise<OperationalAssignment> {
    const col = await this.col();
    const code = assertSafeString(assignment.bookingCode, 'bookingCode');
    const bookingId = assertSafeString(assignment.bookingId, 'bookingId') || code;
    const now = new Date().toISOString();

    const existing = await col.findOne(
      { $or: [{ bookingCode: code }, { bookingId }] },
      { projection: { _id: 0, id: 1 } }
    );

    const recordId =
      existing?.id || `asg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const assignedAt = assignment.assignedAt || now;

    const doc: OperationalAssignmentDocument = {
      id: recordId,
      bookingId,
      bookingCode: code,
      vehicleName: assignment.vehicleName || '',
      plateNumber: assignment.plateNumber || '',
      driverName: assignment.driverName || '',
      driverPhone: assignment.driverPhone || '',
      guideName: assignment.guideName || null,
      guidePhone: assignment.guidePhone || null,
      status: assignment.status || 'Ready',
      note: assignment.note || '',
      assignedAt,
      updatedAt: now,
    };

    await col.updateOne({ id: recordId }, { $set: doc }, { upsert: true });
    return docToAssignment(doc);
  }

  async delete(key: string): Promise<boolean> {
    const cleanKey = assertSafeString(key, 'key');
    if (!cleanKey) return false;
    const col = await this.col();
    const res = await col.deleteMany({
      $or: [{ bookingCode: cleanKey }, { bookingId: cleanKey }, { id: cleanKey }],
    });
    return res.deletedCount > 0;
  }

  async getResources(): Promise<{ fleet: FleetItem[]; drivers: DriverItem[]; guides: GuideItem[] }> {
    const fleetData = await transportRepo.getCategoryData<FleetItem[]>('fleet');
    const driversData = await transportRepo.getCategoryData<DriverItem[]>('drivers');
    const guidesData = await transportRepo.getCategoryData<GuideItem[]>('guides');

    const fleet = Array.isArray(fleetData) && fleetData.length > 0 ? fleetData : DEFAULT_FLEET;
    const drivers =
      Array.isArray(driversData) && driversData.length > 0 ? driversData : DEFAULT_DRIVERS;
    const guides = Array.isArray(guidesData) && guidesData.length > 0 ? guidesData : DEFAULT_GUIDES;

    if (!fleetData) await transportRepo.saveCategoryData('fleet', DEFAULT_FLEET);
    if (!driversData) await transportRepo.saveCategoryData('drivers', DEFAULT_DRIVERS);
    if (!guidesData) await transportRepo.saveCategoryData('guides', DEFAULT_GUIDES);

    return { fleet, drivers, guides };
  }

  async saveResources(resources: {
    fleet?: FleetItem[];
    drivers?: DriverItem[];
    guides?: GuideItem[];
  }): Promise<void> {
    if (resources.fleet && Array.isArray(resources.fleet)) {
      await transportRepo.saveCategoryData('fleet', resources.fleet);
    }
    if (resources.drivers && Array.isArray(resources.drivers)) {
      await transportRepo.saveCategoryData('drivers', resources.drivers);
    }
    if (resources.guides && Array.isArray(resources.guides)) {
      await transportRepo.saveCategoryData('guides', resources.guides);
    }
  }
}

export const assignmentsRepo = new AssignmentsRepository();
