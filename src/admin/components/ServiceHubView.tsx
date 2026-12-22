import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Edit3,
  Copy,
  Trash2,
  Compass,
  Users,
  Building2,
  Plane,
  MapPin,
  Truck,
  Calendar,
  BarChart3,
  Calculator,
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Archive,
  RefreshCw,
  Image as ImageIcon,
  Sparkles,
  X
} from 'lucide-react';
import type { Tour } from '../../types';
import type { Trip as ShareTourTrip, Batch as ShareTourBatch } from '../../sharetour/types';
import ServiceWizard, { type WizardServiceKind } from './ServiceWizard';
import ServicePricingModal from './ServicePricingModal';
import ErrorBoundary from '../../components/ErrorBoundary';
import TourDetailView from '../../views/TourDetailView';
import { useApp } from '../../AppContext';
import { getAdminHeaders, handleAdminResponse } from '../../utils/adminAuth';
import { fetchDedupedJson, invalidateFetchCache } from '../../utils/rateLimitFetch';
import { calculatePrivateTourPricing, calculateShareTourPricing } from '../../utils/pricingUtils';

export type UnifiedServiceCategory =
  | 'private-tour'
  | 'open-trip'
  | 'event-gathering'
  | 'airport'
  | 'taxi'
  | 'rental';

interface ServiceHubViewProps {
  activeService: UnifiedServiceCategory;
  setActiveService: (svc: UnifiedServiceCategory) => void;
  activeSubTab: string;
  setActiveSubTab: (tab: string) => void;
  tours: Tour[];
  onAddTour: (tour: Tour) => Promise<any>;
  onUpdateTour: (tour: Tour) => Promise<any>;
  onDuplicateTour: (id: string) => Promise<any>;
  onToggleTourStatus: (id: string, status: 'published' | 'draft' | 'archived') => Promise<any>;
  onDeleteTour: (id: string) => Promise<any>;
  shareTourTrips: ShareTourTrip[];
  shareTourBatches: ShareTourBatch[];
  onRefreshShareTours: () => Promise<void>;
  wizardTriggerCount?: number;
  isDark?: boolean;
  triggerToast: (msg: string) => void;
  // Render callbacks for existing secondary modules (zero feature loss)
  renderPrivateTourCalendar: () => React.ReactNode;
  renderPrivateTourAnalytics: () => React.ReactNode;
  renderOpenTripBatchWorkspace: () => React.ReactNode;
  renderGatheringWorkspace: () => React.ReactNode;
  renderAirportWorkspace: () => React.ReactNode;
  renderTaxiWorkspace: () => React.ReactNode;
  renderRentalWorkspace: () => React.ReactNode;
}

const formatIDR = (val: number) =>
  val > 0 ? `Rp ${Math.round(val).toLocaleString('id-ID')}` : '—';

const SERVICE_TABS: { id: UnifiedServiceCategory; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'private-tour', label: 'Private Tour', icon: Compass },
  { id: 'open-trip', label: 'Open Trip', icon: Users },
  { id: 'event-gathering', label: 'Event & Gathering', icon: Building2 },
  { id: 'airport', label: 'Airport Transfer', icon: Plane },
  { id: 'taxi', label: 'Taxi Service', icon: MapPin },
  { id: 'rental', label: 'Car Rental', icon: Truck }
];

export default function ServiceHubView({
  activeService,
  setActiveService,
  activeSubTab,
  setActiveSubTab,
  tours,
  onAddTour,
  onUpdateTour,
  onDuplicateTour,
  onToggleTourStatus,
  onDeleteTour,
  shareTourTrips,
  shareTourBatches,
  onRefreshShareTours,
  wizardTriggerCount = 0,
  isDark = false,
  triggerToast,
  renderPrivateTourCalendar,
  renderPrivateTourAnalytics,
  renderOpenTripBatchWorkspace,
  renderGatheringWorkspace,
  renderAirportWorkspace,
  renderTaxiWorkspace,
  renderRentalWorkspace
}: ServiceHubViewProps) {
  const { refreshTours } = useApp();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft' | 'archived'>('all');
  const [bookingCounts, setBookingCounts] = useState<Record<string, number>>({});
  const [serviceOverview, setServiceOverview] = useState<any>(null);
  const [savedPricingConfigs, setSavedPricingConfigs] = useState<any[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewTour, setPreviewTour] = useState<Tour | null>(null);
  const [provisioningTsBromo, setProvisioningTsBromo] = useState(false);

  const hasTsBromoDraft = useMemo(() => {
    return tours.some((t) => {
      const idMatch = t.id === 'tour-ts-1d-bromo-sunrise-amazing-tour';
      const nameMatch = String(t.name || '')
        .toLowerCase()
        .replace(/[–—]/g, '-')
        .replace(/\s+/g, ' ')
        .includes('ts - 1d bromo sunrise amazing tour');
      return idMatch || nameMatch;
    });
  }, [tours]);

  const handleProvisionTsBromoDraft = async () => {
    setProvisioningTsBromo(true);
    try {
      const res = await fetch('/api/admin/migrations/create-ts-bromo-tour', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminHeaders()
        },
        body: JSON.stringify({})
      });
      const data = await handleAdminResponse<{
        result?: string;
        databaseName?: string;
        collection?: string;
        message?: string;
      }>(res, 'Gagal membuat draft produk TS – 1D Bromo Sunrise Amazing Tour.');
      invalidateFetchCache('/api/main-tours');
      await refreshTours();
      await loadHubMetadata();
      triggerToast(
        data?.message ||
          `Draft TS – 1D Bromo Sunrise Amazing Tour tersimpan di ${data?.databaseName || 'MongoDB'}.${data?.collection || 'tours'}.`
      );
    } catch (err: any) {
      triggerToast(err?.message || 'Gagal menyimpan draft TS – 1D Bromo Sunrise Amazing Tour.');
    } finally {
      setProvisioningTsBromo(false);
    }
  };

  // 4-Step Wizard State
  const [wizardMode, setWizardMode] = useState<{
    open: boolean;
    kind: WizardServiceKind;
    tour?: Tour | null;
    trip?: ShareTourTrip | null;
    initialOpenStep?: 1 | 2 | 3 | 4;
    initialConvertLegacy?: boolean;
  }>({ open: false, kind: 'private-tour', tour: null, trip: null });

  // Delete Confirmation Modal State
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: WizardServiceKind;
    id: string;
    name: string;
    bookingCount: number;
  } | null>(null);

  // Universal Pricing Modal for Transport / Gathering
  const [pricingModal, setPricingModal] = useState<{
    open: boolean;
    serviceType: string;
    serviceId: string;
    serviceName: string;
    allowCustomName?: boolean;
    defaultTemplate?: 'bromo' | 'ijen' | 'airport' | 'rental';
  }>({ open: false, serviceType: '', serviceId: '', serviceName: '' });

  const prevServiceRef = React.useRef<UnifiedServiceCategory>(activeService);

  // Close wizard automatically when user selects a different service category from the sidebar
  useEffect(() => {
    if (prevServiceRef.current !== activeService) {
      prevServiceRef.current = activeService;
      setWizardMode((prev) => (prev.open ? { ...prev, open: false, tour: null, trip: null } : prev));
    }
  }, [activeService]);

  // Open wizard when triggered from Sidebar quick button
  useEffect(() => {
    if (wizardTriggerCount > 0) {
      const targetKind: WizardServiceKind = activeService === 'open-trip' ? 'open-trip' : 'private-tour';
      prevServiceRef.current = targetKind;
      setActiveService(targetKind);
      setWizardMode({ open: true, kind: targetKind, tour: null, trip: null });
    }
  }, [wizardTriggerCount]);

  const loadHubMetadata = async (force = false) => {
    try {
      const headers = getAdminHeaders();
      const [countsRes, overviewRes, pricingRes] = await Promise.all([
        fetchDedupedJson<{ counts?: Record<string, number> }>('/api/admin/services/booking-counts', { headers, ttlMs: 8000, force }),
        fetchDedupedJson<any>('/api/admin/services/overview', { headers, ttlMs: 8000, force }),
        fetchDedupedJson<any[]>('/api/admin/service-pricing', { headers, ttlMs: 8000, force })
      ]);
      if (countsRes.ok && countsRes.data?.counts) {
        setBookingCounts(countsRes.data.counts);
      }
      if (overviewRes.ok && overviewRes.data) {
        setServiceOverview(overviewRes.data);
      }
      if (pricingRes.ok && Array.isArray(pricingRes.data)) {
        setSavedPricingConfigs(pricingRes.data);
      }
    } catch {
      // Non-blocking
    }
  };

  useEffect(() => {
    loadHubMetadata();
  }, [tours.length, shareTourTrips.length]);

  const handleDeleteSavedPricingConfig = async (svcType: string, svcId: string, svcName: string) => {
    try {
      const res = await fetch(
        `/api/admin/service-pricing/${encodeURIComponent(svcType)}/${encodeURIComponent(svcId)}`,
        { method: 'DELETE', headers: getAdminHeaders() }
      );
      await handleAdminResponse(res, 'Gagal menghapus konfigurasi harga.');
      invalidateFetchCache('/api/admin/service');
      triggerToast(`Konfigurasi harga "${svcName}" dihapus.`);
      await loadHubMetadata(true);
    } catch (err: any) {
      triggerToast(err?.message || 'Gagal menghapus konfigurasi harga.');
    }
  };

  const surface = isDark ? 'bg-neutral-900 border-neutral-800 text-neutral-100' : 'bg-white border-neutral-200/90 text-neutral-900';
  const muted = isDark ? 'text-neutral-400' : 'text-neutral-500';
  const inputCls = isDark
    ? 'bg-neutral-950 border-neutral-800 text-neutral-100 placeholder-neutral-500 focus:border-[#D6B16D]'
    : 'bg-white border-neutral-200 text-neutral-900 placeholder-neutral-400 focus:border-[#315B4F]';

  // Filtered Private Tours
  const filteredTours = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tours.filter((t) => {
      const st = t.isArchived || t.isDeleted || t.status === 'archived'
        ? 'archived'
        : t.status === 'draft' || t.status === 'unpublished'
          ? 'draft'
          : 'published';
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        (t.location || '').toLowerCase().includes(q) ||
        (t.category || '').toLowerCase().includes(q)
      );
    });
  }, [tours, search, statusFilter]);

  // Filtered Open Trips
  const filteredTrips = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shareTourTrips.filter((t) => {
      const st = (t as any).isArchived || (t as any).isDeleted || t.status === 'archived'
        ? 'archived'
        : t.status === 'draft'
          ? 'draft'
          : 'published';
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (!q) return true;
      return (
        (t.title || '').toLowerCase().includes(q) ||
        (t.location || '').toLowerCase().includes(q) ||
        (t.category || '').toLowerCase().includes(q)
      );
    });
  }, [shareTourTrips, search, statusFilter]);

  // Handlers for Open Trip CRUD
  const handleSaveTrip = async (tripPayload: Partial<ShareTourTrip>, isEdit: boolean) => {
    const url = isEdit ? `/api/trips/${encodeURIComponent(tripPayload.id || '')}` : '/api/trips';
    const res = await fetch(url, {
      method: isEdit ? 'PUT' : 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify(tripPayload)
    });
    await handleAdminResponse(res, 'Gagal menyimpan Open Trip.');
    await onRefreshShareTours();
    triggerToast(isEdit ? 'Open Trip berhasil diperbarui.' : 'Open Trip baru berhasil dibuat.');
    setWizardMode({ open: false, kind: 'open-trip', tour: null, trip: null });
  };

  const handleDuplicateTrip = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/trips/${encodeURIComponent(id)}/duplicate`, {
        method: 'POST',
        headers: getAdminHeaders()
      });
      await handleAdminResponse(res, 'Gagal menggandakan Open Trip.');
      await onRefreshShareTours();
      triggerToast('Open Trip berhasil digandakan sebagai Draft.');
    } catch (err: any) {
      triggerToast(err?.message || 'Gagal menggandakan Open Trip.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleTripStatus = async (id: string, nextStatus: 'published' | 'draft' | 'archived') => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/trips/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        headers: getAdminHeaders(),
        body: JSON.stringify({ status: nextStatus })
      });
      await handleAdminResponse(res, 'Gagal mengubah status Open Trip.');
      await onRefreshShareTours();
      triggerToast(`Status Open Trip diubah menjadi ${nextStatus === 'published' ? 'Aktif' : nextStatus === 'draft' ? 'Draft' : 'Arsip'}.`);
    } catch (err: any) {
      triggerToast(err?.message || 'Gagal mengubah status Open Trip.');
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      if (deleteTarget.kind === 'private-tour') {
        const res = await onDeleteTour(deleteTarget.id);
        triggerToast(
          res?.message ||
            (deleteTarget.bookingCount > 0
              ? 'Servis diarsipkan secara aman untuk menjaga riwayat booking.'
              : 'Servis berhasil dihapus.')
        );
      } else {
        const res = await fetch(`/api/trips/${encodeURIComponent(deleteTarget.id)}`, {
          method: 'DELETE',
          headers: getAdminHeaders()
        });
        const data = await handleAdminResponse<{ message?: string }>(res, 'Gagal menghapus Open Trip.');
        await onRefreshShareTours();
        triggerToast(data?.message || 'Open Trip berhasil diproses.');
      }
      setDeleteTarget(null);
    } catch (err: any) {
      triggerToast(err?.message || 'Gagal menghapus servis.');
    } finally {
      setBusyId(null);
    }
  };

  // If 4-Step Wizard is open, render full focused wizard view (with Draft Preview overlay support)
  if (wizardMode.open) {
    return (
      <>
        <ServiceWizard
          serviceKind={wizardMode.kind}
          initialTour={wizardMode.tour}
          initialTrip={wizardMode.trip}
          initialOpenStep={wizardMode.initialOpenStep || 1}
          initialConvertLegacy={Boolean(wizardMode.initialConvertLegacy)}
          isDark={isDark}
          triggerToast={triggerToast}
          onPreviewTour={(draftTour) => setPreviewTour(draftTour)}
          onCancel={() => setWizardMode({ open: false, kind: wizardMode.kind, tour: null, trip: null })}
          onSaveTour={async (tourPayload, isEdit) => {
            if (isEdit) {
              await onUpdateTour(tourPayload);
              triggerToast(`Servis "${tourPayload.name}" berhasil diperbarui.`);
            } else {
              await onAddTour(tourPayload);
              triggerToast(`Servis "${tourPayload.name}" berhasil disimpan.`);
            }
            setWizardMode({ open: false, kind: 'private-tour', tour: null, trip: null });
            loadHubMetadata();
          }}
          onSaveTrip={async (tripPayload, isEdit) => {
            await handleSaveTrip(tripPayload, isEdit);
            loadHubMetadata();
          }}
        />
        {previewTour && (
          <div className="fixed inset-0 z-[120] overflow-y-auto bg-neutral-950/75 backdrop-blur-xs">
            <div className="min-h-screen">
              <TourDetailView
                tourId={previewTour.id}
                previewTour={previewTour}
                isAdminPreview={true}
                onBack={() => setPreviewTour(null)}
              />
            </div>
          </div>
        )}
      </>
    );
  }

  const getPricingMethodLabel = (cfg?: any) => {
    if (!cfg || !cfg.method) return 'Tarif Standar';
    if (cfg.method === 'automatic') return `Otomatis (${cfg.costComponents?.length || 0} biaya)`;
    if (cfg.method === 'tiered') return `Bertingkat (${cfg.tiers?.length || 0} tier)`;
    return 'Manual';
  };

  const renderStatusIndicator = (status: string, isArchived?: boolean) => {
    if (isArchived || status === 'archived') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500">
          <span className="h-1.5 w-1.5 rounded-full bg-neutral-400" />
          Arsip
        </span>
      );
    }
    if (status === 'draft' || status === 'unpublished') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          Draft
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        Aktif
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Unified Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className={`text-xl font-bold tracking-tight ${isDark ? 'text-white' : 'text-neutral-900'}`}>
            Kelola Servis & Harga
          </h2>
          <p className={`text-xs mt-1 ${muted}`}>
            Pusat pengelolaan seluruh produk wisata, komponen biaya operasional, dan penentuan harga jual Smart Journey.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {(activeService === 'event-gathering' ||
            activeService === 'airport' ||
            activeService === 'taxi' ||
            activeService === 'rental') && (
            <button
              type="button"
              onClick={() =>
                setPricingModal({
                  open: true,
                  serviceType: activeService,
                  serviceId: `${activeService}-default`,
                  serviceName:
                    SERVICE_TABS.find((t) => t.id === activeService)?.label || activeService,
                  defaultTemplate:
                    activeService === 'airport' || activeService === 'taxi'
                      ? 'airport'
                      : activeService === 'rental'
                        ? 'rental'
                        : 'bromo'
                })
              }
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                isDark
                  ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                  : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              <Calculator className="h-4 w-4 text-[#315B4F] dark:text-[#D6B16D]" />
              <span>Kalkulator Biaya & Harga</span>
            </button>
          )}

          {activeService === 'private-tour' && !hasTsBromoDraft && (
            <button
              type="button"
              disabled={provisioningTsBromo}
              onClick={handleProvisionTsBromoDraft}
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
                isDark
                  ? 'border-[#D6B16D]/40 bg-[#D6B16D]/10 text-[#D6B16D] hover:bg-[#D6B16D]/20'
                  : 'border-[#315B4F]/30 bg-[#315B4F]/5 text-[#315B4F] hover:bg-[#315B4F]/10'
              }`}
              title="Buat draft produk asli TS – 1D Bromo Sunrise Amazing Tour di database MongoDB"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>
                {provisioningTsBromo ? 'Menyimpan Draft...' : 'Buat Draft TS – 1D Bromo Sunrise'}
              </span>
            </button>
          )}

          {(activeService === 'private-tour' || activeService === 'open-trip') && (
            <button
              type="button"
              onClick={() =>
                setWizardMode({
                  open: true,
                  kind: activeService === 'open-trip' ? 'open-trip' : 'private-tour',
                  tour: null,
                  trip: null
                })
              }
              className="px-4 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Plus className="h-4 w-4 text-[#D6B16D]" />
              <span>
                {activeService === 'open-trip' ? 'Buat Open Trip Baru' : 'Buat Servis Wisata Baru'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Clean 6-Service Live Overview Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          {
            id: 'private-tour' as UnifiedServiceCategory,
            label: 'Private Tour',
            count: serviceOverview?.services?.privateTour?.total ?? tours.length,
            sub: `${serviceOverview?.services?.privateTour?.dynamicConfigured ?? tours.filter((t) => Boolean(t.pricingConfig)).length} dinamis`,
            icon: Compass
          },
          {
            id: 'open-trip' as UnifiedServiceCategory,
            label: 'Open Trip',
            count: serviceOverview?.services?.openTrip?.total ?? shareTourTrips.length,
            sub: `${serviceOverview?.services?.openTrip?.batches ?? shareTourBatches.length} batch`,
            icon: Users
          },
          {
            id: 'event-gathering' as UnifiedServiceCategory,
            label: 'Event & Gathering',
            count: serviceOverview?.services?.eventGathering?.total ?? 0,
            sub: `${serviceOverview?.services?.eventGathering?.dynamicConfigured ?? 0} profil harga`,
            icon: Building2
          },
          {
            id: 'airport' as UnifiedServiceCategory,
            label: 'Airport Transfer',
            count: serviceOverview?.services?.airportTransfer?.total ?? 0,
            sub: `${serviceOverview?.services?.airportTransfer?.dynamicConfigured ?? 0} profil harga`,
            icon: Plane
          },
          {
            id: 'taxi' as UnifiedServiceCategory,
            label: 'Taxi Service',
            count: serviceOverview?.services?.taxiService?.total ?? 0,
            sub: `${serviceOverview?.services?.taxiService?.dynamicConfigured ?? 0} profil harga`,
            icon: MapPin
          },
          {
            id: 'rental' as UnifiedServiceCategory,
            label: 'Car Rental',
            count: serviceOverview?.services?.carRental?.total ?? 0,
            sub: `${serviceOverview?.services?.carRental?.dynamicConfigured ?? 0} profil harga`,
            icon: Truck
          }
        ].map((card) => {
          const Icon = card.icon;
          const active = activeService === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                setActiveService(card.id);
                if (card.id === 'private-tour') setActiveSubTab('management');
                else if (card.id === 'open-trip') setActiveSubTab('catalog');
                else if (card.id === 'event-gathering') setActiveSubTab('packages');
                else if (card.id === 'airport') setActiveSubTab('routes');
                else if (card.id === 'taxi') setActiveSubTab('master-data');
                else if (card.id === 'rental') setActiveSubTab('vehicles');
              }}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                active
                  ? 'border-[#315B4F] bg-[#315B4F]/8 dark:border-[#D6B16D] dark:bg-[#D6B16D]/10'
                  : `${surface} hover:border-neutral-300 dark:hover:border-neutral-700`
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className={`text-[11px] font-semibold truncate ${active ? 'text-[#315B4F] dark:text-[#D6B16D]' : muted}`}>
                  {card.label}
                </span>
                <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#315B4F] dark:text-[#D6B16D]' : muted}`} />
              </div>
              <p className="text-lg font-bold tabular-nums mt-1">{card.count}</p>
              <p className={`text-[10px] truncate ${muted}`}>{card.sub}</p>
            </button>
          );
        })}
      </div>

      {/* Clean Service Category Tabs */}
      <div className={`border-b ${isDark ? 'border-neutral-800' : 'border-neutral-200'} overflow-x-auto no-scrollbar`}>
        <div className="flex items-center gap-1 min-w-max">
          {SERVICE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeService === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveService(tab.id);
                  if (tab.id === 'private-tour') setActiveSubTab('management');
                  else if (tab.id === 'open-trip') setActiveSubTab('catalog');
                  else if (tab.id === 'event-gathering') setActiveSubTab('packages');
                  else if (tab.id === 'airport') setActiveSubTab('routes');
                  else if (tab.id === 'taxi') setActiveSubTab('master-data');
                  else if (tab.id === 'rental') setActiveSubTab('vehicles');
                }}
                className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-[#315B4F] text-[#315B4F] dark:border-[#D6B16D] dark:text-[#D6B16D]'
                    : `border-transparent ${muted} hover:text-neutral-900 dark:hover:text-neutral-200`
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ================================================================= */}
      {/* PRIVATE TOUR WORKSPACE                                            */}
      {/* ================================================================= */}
      {activeService === 'private-tour' && (
        <div className="space-y-5">
          {/* Sub-view switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={`inline-flex rounded-xl p-1 border ${isDark ? 'bg-neutral-900 border-neutral-800' : 'bg-neutral-100/80 border-neutral-200/80'}`}>
              {[
                { id: 'management', label: `Daftar Servis (${tours.length})` },
                { id: 'calendar', label: 'Kalender & Blackout' },
                { id: 'dashboard', label: 'Analitik Wisata' }
              ].map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setActiveSubTab(sub.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    activeSubTab === sub.id
                      ? isDark
                        ? 'bg-neutral-800 text-white'
                        : 'bg-white text-[#315B4F] shadow-xs'
                      : muted
                  }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>

            {activeSubTab === 'management' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className={`h-3.5 w-3.5 absolute left-3 top-2.5 ${muted}`} />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari nama atau lokasi..."
                    className={`pl-8 pr-3 py-2 rounded-xl border text-xs w-56 focus:outline-none ${inputCls}`}
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className={`px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                >
                  <option value="all">Semua Status</option>
                  <option value="published">Aktif</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Arsip</option>
                </select>
              </div>
            )}
          </div>

          {activeSubTab === 'management' && (
            <div className={`rounded-2xl border overflow-hidden ${surface}`}>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={`border-b text-[11px] font-semibold ${isDark ? 'border-neutral-800 bg-neutral-950/60 text-neutral-400' : 'border-neutral-200 bg-neutral-50 text-neutral-500'}`}>
                      <th className="py-3.5 px-4">Servis Wisata</th>
                      <th className="py-3.5 px-4">Metode Harga</th>
                      <th className="py-3.5 px-4 text-right">Harga WNI</th>
                      <th className="py-3.5 px-4 text-right">Harga WNA</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y text-xs ${isDark ? 'divide-neutral-800' : 'divide-neutral-100'}`}>
                    {filteredTours.length === 0 ? (
                      <tr>
                        <td colSpan={6} className={`py-12 text-center ${muted}`}>
                          Tidak ada servis yang cocok dengan pencarian Anda.
                        </td>
                      </tr>
                    ) : (
                      filteredTours.map((tour) => {
                        const isArchived = Boolean(tour.isArchived || tour.isDeleted || tour.status === 'archived');
                        const isPublished = !isArchived && tour.status !== 'draft' && tour.status !== 'unpublished';
                        const wni = calculatePrivateTourPricing(tour, 'WNI', 1, 1.0);
                        const wna = calculatePrivateTourPricing(tour, 'WNA', 1, 1.0);
                        const bCount = bookingCounts[tour.id] || 0;

                        return (
                          <tr key={tour.id} className={isDark ? 'hover:bg-neutral-800/40' : 'hover:bg-neutral-50/70'}>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-3 min-w-[240px]">
                                {tour.image ? (
                                  <img
                                    src={tour.image}
                                    alt={tour.name}
                                    className="h-11 w-14 rounded-lg object-cover border border-neutral-200/70 shrink-0"
                                  />
                                ) : (
                                  <div
                                    className={`h-11 w-14 rounded-lg border border-dashed flex items-center justify-center shrink-0 ${
                                      isDark
                                        ? 'border-neutral-700 bg-neutral-900 text-neutral-500'
                                        : 'border-neutral-300 bg-neutral-50 text-neutral-400'
                                    }`}
                                    title="Foto belum diunggah"
                                  >
                                    <ImageIcon className="h-4 w-4" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="font-semibold truncate max-w-xs">{tour.name}</p>
                                  <p className={`text-[11px] truncate ${muted}`}>
                                    {tour.category} · {tour.duration}
                                    {!tour.image ? ' · Foto belum diunggah' : ''}
                                    {bCount > 0 ? ` · ${bCount} booking` : ''}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className={`py-3 px-4 ${muted}`}>
                              {getPricingMethodLabel(tour.pricingConfig)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold tabular-nums">
                              {formatIDR(wni.unitPriceIDR)}
                            </td>
                            <td className={`py-3 px-4 text-right tabular-nums ${muted}`}>
                              {formatIDR(wna.unitPriceIDR)}
                            </td>
                            <td className="py-3 px-4">
                              {renderStatusIndicator(tour.status || 'published', isArchived)}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => setPreviewTour(tour)}
                                  className="p-2 rounded-lg text-neutral-500 hover:text-[#315B4F] hover:bg-[#315B4F]/10 cursor-pointer"
                                  title="Preview Halaman Publik (Mode Draft)"
                                >
                                  <Eye className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === tour.id}
                                  onClick={async () => {
                                    setBusyId(tour.id);
                                    try {
                                      await onToggleTourStatus(tour.id, isPublished ? 'draft' : 'published');
                                    } catch (err: any) {
                                      triggerToast(
                                        err?.message ||
                                          'Gagal mengubah status publikasi. Pastikan foto asli & rentang kapasitas kendaraan sudah terkonfirmasi.'
                                      );
                                    } finally {
                                      setBusyId(null);
                                    }
                                  }}
                                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                                    isDark
                                      ? 'border-neutral-700 hover:bg-neutral-800 text-neutral-300'
                                      : 'border-neutral-200 hover:bg-neutral-100 text-neutral-600'
                                  }`}
                                  title={isPublished ? 'Nonaktifkan (Draft)' : 'Aktifkan (Publikasikan)'}
                                >
                                  {isPublished ? 'Nonaktifkan' : 'Aktifkan'}
                                </button>
                                {!tour.pricingConfig && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setWizardMode({
                                        open: true,
                                        kind: 'private-tour',
                                        tour,
                                        trip: null,
                                        initialOpenStep: 2,
                                        initialConvertLegacy: true
                                      })
                                    }
                                    className="px-2.5 py-1.5 rounded-lg border border-[#315B4F]/30 text-[#315B4F] dark:text-[#D6B16D] dark:border-[#D6B16D]/30 hover:bg-[#315B4F]/10 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                    title="Konversi dari tarif lama ke sistem biaya & harga dinamis"
                                  >
                                    Konversi Dinamis
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setWizardMode({ open: true, kind: 'private-tour', tour, trip: null })
                                  }
                                  className="p-2 rounded-lg text-neutral-500 hover:text-[#315B4F] hover:bg-[#315B4F]/10 cursor-pointer"
                                  title="Edit Servis & Harga"
                                >
                                  <Edit3 className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === tour.id}
                                  onClick={async () => {
                                    setBusyId(tour.id);
                                    try {
                                      await onDuplicateTour(tour.id);
                                      triggerToast(`"${tour.name}" berhasil digandakan sebagai Draft.`);
                                    } finally {
                                      setBusyId(null);
                                    }
                                  }}
                                  className="p-2 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 cursor-pointer"
                                  title="Gandakan Servis"
                                >
                                  <Copy className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === tour.id}
                                  onClick={() =>
                                    setDeleteTarget({
                                      kind: 'private-tour',
                                      id: tour.id,
                                      name: tour.name,
                                      bookingCount: bCount
                                    })
                                  }
                                  className="p-2 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  title="Hapus Servis"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSubTab === 'calendar' && renderPrivateTourCalendar()}
          {activeSubTab === 'dashboard' && renderPrivateTourAnalytics()}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPEN TRIP / SHARE TOUR WORKSPACE                                  */}
      {/* ================================================================= */}
      {activeService === 'open-trip' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={`inline-flex rounded-xl p-1 border ${isDark ? 'bg-neutral-900 border-neutral-800' : 'bg-neutral-100/80 border-neutral-200/80'}`}>
              {[
                { id: 'catalog', label: `Daftar Open Trip (${shareTourTrips.length})` },
                { id: 'batches', label: `Kelola Batch & Jadwal (${shareTourBatches.length})` }
              ].map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setActiveSubTab(sub.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    (sub.id === 'catalog' ? activeSubTab === 'catalog' : activeSubTab !== 'catalog')
                      ? isDark
                        ? 'bg-neutral-800 text-white'
                        : 'bg-white text-[#315B4F] shadow-xs'
                      : muted
                  }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>

            {activeSubTab === 'catalog' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className={`h-3.5 w-3.5 absolute left-3 top-2.5 ${muted}`} />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari Open Trip..."
                    className={`pl-8 pr-3 py-2 rounded-xl border text-xs w-56 focus:outline-none ${inputCls}`}
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className={`px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputCls}`}
                >
                  <option value="all">Semua Status</option>
                  <option value="published">Aktif</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Arsip</option>
                </select>
              </div>
            )}
          </div>

          {activeSubTab === 'catalog' ? (
            <div className={`rounded-2xl border overflow-hidden ${surface}`}>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={`border-b text-[11px] font-semibold ${isDark ? 'border-neutral-800 bg-neutral-950/60 text-neutral-400' : 'border-neutral-200 bg-neutral-50 text-neutral-500'}`}>
                      <th className="py-3.5 px-4">Paket Open Trip</th>
                      <th className="py-3.5 px-4">Metode Harga</th>
                      <th className="py-3.5 px-4 text-right">Harga WNI</th>
                      <th className="py-3.5 px-4 text-right">Harga WNA</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y text-xs ${isDark ? 'divide-neutral-800' : 'divide-neutral-100'}`}>
                    {filteredTrips.length === 0 ? (
                      <tr>
                        <td colSpan={6} className={`py-12 text-center ${muted}`}>
                          Belum ada Open Trip yang sesuai filter.
                        </td>
                      </tr>
                    ) : (
                      filteredTrips.map((trip) => {
                        const isArchived = Boolean((trip as any).isArchived || (trip as any).isDeleted || trip.status === 'archived');
                        const isPublished = !isArchived && trip.status !== 'draft';
                        const wni = calculateShareTourPricing(trip, null, 'WNI', 1);
                        const wna = calculateShareTourPricing(trip, null, 'WNA', 1);
                        const batchCount = shareTourBatches.filter((b) => b.tripId === trip.id).length;
                        const bCount = bookingCounts[trip.id] || 0;

                        return (
                          <tr key={trip.id} className={isDark ? 'hover:bg-neutral-800/40' : 'hover:bg-neutral-50/70'}>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-3 min-w-[240px]">
                                <img
                                  src={trip.coverImage || trip.image || '/bromo.png'}
                                  alt={trip.title}
                                  className="h-11 w-14 rounded-lg object-cover border border-neutral-200/70 shrink-0"
                                />
                                <div className="min-w-0">
                                  <p className="font-semibold truncate max-w-xs">{trip.title}</p>
                                  <p className={`text-[11px] truncate ${muted}`}>
                                    {trip.location} · {trip.duration} · {batchCount} batch
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className={`py-3 px-4 ${muted}`}>{getPricingMethodLabel(trip.pricingConfig)}</td>
                            <td className="py-3 px-4 text-right font-semibold tabular-nums">{formatIDR(wni.unitPriceIDR)}</td>
                            <td className={`py-3 px-4 text-right tabular-nums ${muted}`}>{formatIDR(wna.unitPriceIDR)}</td>
                            <td className="py-3 px-4">{renderStatusIndicator(trip.status || 'published', isArchived)}</td>
                            <td className="py-3 px-4">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  disabled={busyId === trip.id}
                                  onClick={() => handleToggleTripStatus(trip.id, isPublished ? 'draft' : 'published')}
                                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                                    isDark
                                      ? 'border-neutral-700 hover:bg-neutral-800 text-neutral-300'
                                      : 'border-neutral-200 hover:bg-neutral-100 text-neutral-600'
                                  }`}
                                >
                                  {isPublished ? 'Nonaktifkan' : 'Aktifkan'}
                                </button>
                                {!trip.pricingConfig && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setWizardMode({
                                        open: true,
                                        kind: 'open-trip',
                                        tour: null,
                                        trip,
                                        initialOpenStep: 2,
                                        initialConvertLegacy: true
                                      })
                                    }
                                    className="px-2.5 py-1.5 rounded-lg border border-[#315B4F]/30 text-[#315B4F] dark:text-[#D6B16D] dark:border-[#D6B16D]/30 hover:bg-[#315B4F]/10 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                                    title="Konversi dari tarif lama ke sistem biaya & harga dinamis"
                                  >
                                    Konversi Dinamis
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setWizardMode({ open: true, kind: 'open-trip', tour: null, trip })
                                  }
                                  className="p-2 rounded-lg text-neutral-500 hover:text-[#315B4F] hover:bg-[#315B4F]/10 cursor-pointer"
                                  title="Edit Open Trip"
                                >
                                  <Edit3 className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === trip.id}
                                  onClick={() => handleDuplicateTrip(trip.id)}
                                  className="p-2 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 cursor-pointer"
                                  title="Gandakan Open Trip"
                                >
                                  <Copy className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === trip.id}
                                  onClick={() =>
                                    setDeleteTarget({
                                      kind: 'open-trip',
                                      id: trip.id,
                                      name: trip.title,
                                      bookingCount: bCount
                                    })
                                  }
                                  className="p-2 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  title="Hapus Open Trip"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            renderOpenTripBatchWorkspace()
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SAVED DYNAMIC PRICING PROFILES FOR GATHERING / TRANSPORT          */}
      {/* ================================================================= */}
      {(activeService === 'event-gathering' ||
        activeService === 'airport' ||
        activeService === 'taxi' ||
        activeService === 'rental') && (() => {
        const matchedConfigs = savedPricingConfigs.filter(
          (c) => c.serviceType === activeService
        );
        const defaultTpl: 'bromo' | 'airport' | 'rental' =
          activeService === 'airport' || activeService === 'taxi'
            ? 'airport'
            : activeService === 'rental'
              ? 'rental'
              : 'bromo';
        const svcLabel = SERVICE_TABS.find((t) => t.id === activeService)?.label || activeService;

        return (
          <div className={`p-4 rounded-2xl border ${surface} space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold">
                  Profil Biaya &amp; Harga Dinamis — {svcLabel} ({matchedConfigs.length})
                </h3>
                <p className={`text-[11px] ${muted}`}>
                  Simpan perhitungan modal, margin, dan simulasi 1–100 peserta khusus untuk rute, armada, atau paket {svcLabel}.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPricingModal({
                    open: true,
                    serviceType: activeService,
                    serviceId: `${activeService}-${Date.now()}-new`,
                    serviceName: `${svcLabel} Baru`,
                    allowCustomName: true,
                    defaultTemplate: defaultTpl
                  })
                }
                className="px-3 py-1.5 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-[#D6B16D]" />
                <span>Tambah Profil Harga</span>
              </button>
            </div>

            {matchedConfigs.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {matchedConfigs.map((cfg) => (
                  <div
                    key={`${cfg.serviceType}-${cfg.serviceId}`}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                      isDark ? 'border-neutral-800 bg-neutral-950/60' : 'border-neutral-200/80 bg-neutral-50/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{cfg.serviceName || cfg.serviceId}</p>
                      <p className={`text-[11px] truncate ${muted}`}>
                        {getPricingMethodLabel(cfg.pricingConfig)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPricingModal({
                            open: true,
                            serviceType: cfg.serviceType,
                            serviceId: cfg.serviceId,
                            serviceName: cfg.serviceName || cfg.serviceId,
                            allowCustomName: true,
                            defaultTemplate: defaultTpl
                          })
                        }
                        className="p-1.5 rounded-lg text-neutral-500 hover:text-[#315B4F] hover:bg-[#315B4F]/10 cursor-pointer"
                        title="Edit profil harga"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleDeleteSavedPricingConfig(cfg.serviceType, cfg.serviceId, cfg.serviceName || cfg.serviceId)
                        }
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Hapus profil harga"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* PRESERVED EXISTING WORKSPACES (GATHERING / AIRPORT / TAXI / RENTAL)*/}
      {/* ================================================================= */}
      {activeService === 'event-gathering' && (
        <ErrorBoundary
          resetKey="service-event-gathering"
          title="Modul Event & Gathering Mengalami Kendala"
          subtitle="Terjadi gangguan saat memuat modul Event & Gathering. Layanan lain tetap dapat diakses normal."
        >
          {renderGatheringWorkspace()}
        </ErrorBoundary>
      )}

      {activeService === 'airport' && (
        <ErrorBoundary
          resetKey="service-airport"
          title="Modul Airport Transfer Mengalami Kendala"
          subtitle="Terjadi gangguan saat memuat modul Airport Transfer. Layanan lain tetap dapat diakses normal."
        >
          <div className="space-y-4">
            <div className={`inline-flex rounded-xl p-1 border overflow-x-auto max-w-full ${isDark ? 'bg-neutral-900 border-neutral-800' : 'bg-neutral-100/80 border-neutral-200/80'}`}>
              {[
                { id: 'routes', label: 'Rute & Tarif' },
                { id: 'airports', label: 'Master Bandara' },
                { id: 'calendar', label: 'Jadwal Penjemputan' },
                { id: 'dashboard', label: 'Analitik Transfer' }
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSubTab(tab.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    activeSubTab === tab.id
                      ? isDark
                        ? 'bg-neutral-800 text-white'
                        : 'bg-white text-[#315B4F] shadow-xs'
                      : muted
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {renderAirportWorkspace()}
          </div>
        </ErrorBoundary>
      )}

      {activeService === 'taxi' && (
        <ErrorBoundary
          resetKey="service-taxi"
          title="Modul Taxi Service Mengalami Kendala"
          subtitle="Terjadi gangguan saat memuat modul Taxi Service. Layanan lain tetap dapat diakses normal."
        >
          {renderTaxiWorkspace()}
        </ErrorBoundary>
      )}

      {activeService === 'rental' && (
        <ErrorBoundary
          resetKey="service-rental"
          title="Modul Car Rental Mengalami Kendala"
          subtitle="Terjadi gangguan saat memuat modul Car Rental. Layanan lain tetap dapat diakses normal."
        >
          {renderRentalWorkspace()}
        </ErrorBoundary>
      )}

      {/* ================================================================= */}
      {/* PROTECTED DELETE CONFIRMATION MODAL                               */}
      {/* ================================================================= */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-950/60 backdrop-blur-xs">
          <div className={`w-full max-w-md rounded-2xl border p-6 space-y-4 shadow-2xl ${surface}`}>
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold">
                  {deleteTarget.bookingCount > 0 ? 'Arsipkan Servis Ini?' : 'Hapus Servis Permanen?'}
                </h3>
                <p className={`text-xs leading-relaxed ${muted}`}>
                  Servis <strong className={isDark ? 'text-white' : 'text-neutral-900'}>{deleteTarget.name}</strong>{' '}
                  {deleteTarget.bookingCount > 0 ? (
                    <>
                      memiliki <strong className="text-amber-600">{deleteTarget.bookingCount} data booking</strong>. Untuk melindungi riwayat transaksi pelanggan, servis ini akan <strong>diarsipkan secara aman</strong> (tidak muncul di katalog baru, namun semua data booking tetap utuh).
                    </>
                  ) : (
                    <>belum memiliki riwayat booking sehingga akan dihapus dari database.</>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className={`px-4 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                  isDark ? 'border-neutral-700 text-neutral-300' : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
                }`}
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget.id}
                onClick={confirmDelete}
                className={`px-4 py-2 rounded-xl text-white text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                  deleteTarget.bookingCount > 0 ? 'bg-amber-600 hover:bg-amber-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {busyId === deleteTarget.id
                  ? 'Memproses...'
                  : deleteTarget.bookingCount > 0
                    ? 'Ya, Arsipkan Aman'
                    : 'Ya, Hapus Servis'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Universal Dynamic Cost & Pricing Modal */}
      <ServicePricingModal
        open={pricingModal.open}
        serviceType={pricingModal.serviceType}
        serviceId={pricingModal.serviceId}
        serviceName={pricingModal.serviceName}
        allowCustomName={pricingModal.allowCustomName}
        defaultTemplate={pricingModal.defaultTemplate}
        isDark={isDark}
        onClose={() => setPricingModal((prev) => ({ ...prev, open: false }))}
        onSaved={loadHubMetadata}
        triggerToast={triggerToast}
      />

      {/* Full-Screen Admin Draft Preview Modal */}
      {previewTour && (
        <div className="fixed inset-0 z-[120] overflow-y-auto bg-neutral-950/75 backdrop-blur-xs">
          <div className="min-h-screen">
            <TourDetailView
              tourId={previewTour.id}
              previewTour={previewTour}
              isAdminPreview={true}
              onBack={() => setPreviewTour(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
