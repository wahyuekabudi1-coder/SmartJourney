import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Plus,
  Trash2,
  Calculator,
  Check,
  AlertCircle,
  Save,
  SlidersHorizontal
} from 'lucide-react';
import {
  type ServicePricingConfig,
  type CostComponent,
  type CostUnitType,
  type PricingMethod,
  COST_UNIT_LABELS,
  COST_COMPONENT_TEMPLATES,
  SIMULATION_PAX_POINTS,
  createDefaultPricingConfig,
  validatePricingConfig,
  calculateServicePricing,
  generatePricingSimulation
} from '../../utils/servicePricingEngine';
import { getAdminHeaders, handleAdminResponse } from '../../utils/adminAuth';

interface ServicePricingModalProps {
  open: boolean;
  serviceType: string;
  serviceId: string;
  serviceName: string;
  allowCustomName?: boolean;
  defaultTemplate?: keyof typeof COST_COMPONENT_TEMPLATES;
  initialPriceIDR?: number;
  isDark?: boolean;
  onClose: () => void;
  onSaved?: () => void;
  onAppliedPrice?: (recommendedIDR: number, config: ServicePricingConfig) => void;
  triggerToast: (msg: string) => void;
}

const formatIDR = (val: number) => `Rp ${Math.round(Number(val) || 0).toLocaleString('id-ID')}`;

export default function ServicePricingModal({
  open,
  serviceType,
  serviceId,
  serviceName,
  allowCustomName = false,
  defaultTemplate,
  initialPriceIDR = 0,
  isDark = false,
  onClose,
  onSaved,
  onAppliedPrice,
  triggerToast
}: ServicePricingModalProps) {
  const [config, setConfig] = useState<ServicePricingConfig>(() => ({
    ...createDefaultPricingConfig(750000, 950000),
    method: 'automatic'
  }));
  const [customName, setCustomName] = useState<string>(serviceName);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewNat, setPreviewNat] = useState<'WNI' | 'WNA'>('WNI');
  const [activeTab, setActiveTab] = useState<'costs' | 'pricing' | 'simulation'>('costs');

  useEffect(() => {
    setCustomName(serviceName);
  }, [serviceName, open]);

  useEffect(() => {
    if (!open || !serviceType || !serviceId) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/admin/service-pricing', { headers: getAdminHeaders() });
        if (res.ok) {
          const all = await res.json();
          const match = Array.isArray(all)
            ? all.find((r: any) => r.serviceType === serviceType && r.serviceId === serviceId)
            : null;
          if (!cancelled && match?.pricingConfig) {
            setConfig(match.pricingConfig);
            return;
          }
        }
        if (!cancelled) {
          const base: ServicePricingConfig = {
            ...createDefaultPricingConfig(initialPriceIDR || 750000, Math.round((initialPriceIDR || 750000) * 1.15)),
            method: 'automatic'
          };
          if (defaultTemplate && COST_COMPONENT_TEMPLATES[defaultTemplate]) {
            base.costComponents = COST_COMPONENT_TEMPLATES[defaultTemplate].components.map((c, idx) => ({
              ...c,
              id: `comp-${Date.now()}-${idx}`
            }));
          } else if (initialPriceIDR > 0) {
            base.method = 'manual';
            base.manualPriceWNI = initialPriceIDR;
            base.manualPriceWNA = Math.round(initialPriceIDR * 1.15);
            base.manualPriceType = 'per_group';
          }
          setConfig(base);
        }
      } catch {
        // Keep clean default
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [open, serviceType, serviceId, defaultTemplate, initialPriceIDR]);

  const validation = useMemo(() => validatePricingConfig(config), [config]);
  const sampleCalc = useMemo(() => calculateServicePricing(config, 1, previewNat, 1.0), [config, previewNat]);
  const simulationRows = useMemo(
    () => generatePricingSimulation(config, previewNat, SIMULATION_PAX_POINTS, 1.0),
    [config, previewNat]
  );

  if (!open) return null;

  const surface = isDark ? 'bg-neutral-900 border-neutral-800 text-neutral-100' : 'bg-white border-neutral-200 text-neutral-900';
  const subtle = isDark ? 'bg-neutral-950/70 border-neutral-800' : 'bg-neutral-50 border-neutral-200/80';
  const inputCls = isDark
    ? 'bg-neutral-950 border-neutral-800 text-neutral-100 focus:border-[#D6B16D]'
    : 'bg-white border-neutral-200 text-neutral-900 focus:border-[#315B4F]';
  const muted = isDark ? 'text-neutral-400' : 'text-neutral-500';

  const addComp = () => {
    const item: CostComponent = {
      id: `comp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: '',
      amount: 0,
      unitType: 'per_booking',
      quantity: 1,
      participantCategory: 'all'
    };
    setConfig((prev) => ({ ...prev, costComponents: [...prev.costComponents, item] }));
  };

  const updateComp = (id: string, patch: Partial<CostComponent>) => {
    setConfig((prev) => ({
      ...prev,
      costComponents: prev.costComponents.map((c) => {
        if (c.id !== id) return c;
        const next = { ...c, ...patch };
        if (patch.unitType === 'by_capacity' && (!next.capacity || next.capacity < 1)) {
          next.capacity = 4;
        }
        return next;
      })
    }));
  };

  const handleSaveConfig = async (applyToRate = false) => {
    if (!validation.valid) {
      triggerToast(validation.errors[0] || 'Konfigurasi harga belum valid.');
      return;
    }
    const effectiveName = (allowCustomName ? customName : serviceName).trim() || serviceName;
    const effectiveServiceId =
      allowCustomName && serviceId.endsWith('-new')
        ? `${serviceType}-${effectiveName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 32) || Date.now()}`
        : serviceId;

    setSaving(true);
    try {
      const res = await fetch(
        `/api/admin/service-pricing/${encodeURIComponent(serviceType)}/${encodeURIComponent(effectiveServiceId)}`,
        {
          method: 'PUT',
          headers: getAdminHeaders(),
          body: JSON.stringify({ serviceName: effectiveName, pricingConfig: config })
        }
      );
      await handleAdminResponse(res, 'Gagal menyimpan konfigurasi harga.');
      const recPrice = Math.round(calculateServicePricing(config, 1, 'WNI', 1.0).totalSellingIDR);
      if (applyToRate && onAppliedPrice && recPrice > 0) {
        onAppliedPrice(recPrice, config);
      }
      if (onSaved) onSaved();
      triggerToast(`Konfigurasi biaya & harga untuk "${effectiveName}" berhasil disimpan.`);
      onClose();
    } catch (err: any) {
      triggerToast(err?.message || 'Gagal menyimpan konfigurasi harga.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-950/60 backdrop-blur-xs">
      <div className={`w-full max-w-4xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${surface}`}>
        {/* Header */}
        <div className={`px-6 py-4 border-b flex items-center justify-between ${isDark ? 'border-neutral-800' : 'border-neutral-200'}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-[#315B4F] text-[#D6B16D] flex items-center justify-center shrink-0">
              <Calculator className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">Kalkulator Biaya & Harga — {serviceName}</h3>
              <p className={`text-xs ${muted}`}>Atur komponen biaya operasional, margin, dan simulasi 1–100 peserta.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className={`px-6 pt-3 border-b flex items-center gap-4 ${isDark ? 'border-neutral-800' : 'border-neutral-200'}`}>
          {[
            { id: 'costs', label: '1. Komponen Biaya' },
            { id: 'pricing', label: '2. Metode & Margin' },
            { id: 'simulation', label: '3. Simulasi 1–100 Pax' }
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as any)}
              className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'border-[#315B4F] text-[#315B4F] dark:text-[#D6B16D] dark:border-[#D6B16D]'
                  : `border-transparent ${muted}`
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-grow overflow-y-auto p-6 space-y-5">
          {loading ? (
            <div className="py-12 text-center text-xs text-neutral-500">Memuat konfigurasi harga...</div>
          ) : (
            <>
              {allowCustomName && (
                <div className={`p-3.5 rounded-xl border ${subtle}`}>
                  <label className="text-[11px] font-semibold block mb-1">
                    Nama Profil / Item Layanan
                  </label>
                  <input
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="Contoh: Transfer Juanda – Malang (Innova) atau Gathering Bromo 30 Pax"
                    className={`w-full px-3 py-2 rounded-lg border text-xs ${inputCls}`}
                  />
                </div>
              )}

              {activeTab === 'costs' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`text-xs ${muted}`}>Template:</span>
                      {Object.entries(COST_COMPONENT_TEMPLATES).map(([k, tpl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              costComponents: tpl.components.map((c, idx) => ({ ...c, id: `comp-${Date.now()}-${idx}` }))
                            }))
                          }
                          className={`px-2.5 py-1 rounded-lg border text-xs cursor-pointer ${
                            isDark ? 'border-neutral-700 hover:bg-neutral-800' : 'border-neutral-200 hover:bg-neutral-100'
                          }`}
                        >
                          {tpl.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={addComp}
                      className="px-3 py-1.5 rounded-xl bg-[#315B4F] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Biaya
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {config.costComponents.map((comp) => (
                      <div key={comp.id} className={`p-3 rounded-xl border ${subtle} grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end`}>
                        <div className="sm:col-span-4">
                          <label className="text-[10px] font-semibold text-neutral-500 block mb-1">Komponen</label>
                          <input
                            type="text"
                            value={comp.name}
                            onChange={(e) => updateComp(comp.id, { name: e.target.value })}
                            placeholder="Nama biaya..."
                            className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${inputCls}`}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-semibold text-neutral-500 block mb-1">Nominal (Rp)</label>
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            value={comp.amount}
                            onChange={(e) => updateComp(comp.id, { amount: Math.max(0, Number(e.target.value) || 0) })}
                            className={`w-full px-2.5 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="text-[10px] font-semibold text-neutral-500 block mb-1">Satuan</label>
                          <select
                            value={comp.unitType}
                            onChange={(e) => updateComp(comp.id, { unitType: e.target.value as CostUnitType })}
                            className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${inputCls}`}
                          >
                            {Object.entries(COST_UNIT_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2 flex items-center justify-end gap-1.5">
                          {comp.unitType === 'by_capacity' && (
                            <input
                              type="number"
                              min={1}
                              value={comp.capacity || 4}
                              onChange={(e) => updateComp(comp.id, { capacity: Math.max(1, Number(e.target.value) || 1) })}
                              title="Kapasitas maks per unit"
                              className={`w-14 px-2 py-1.5 rounded-lg border text-xs text-center tabular-nums ${inputCls}`}
                            />
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setConfig((prev) => ({
                                ...prev,
                                costComponents: prev.costComponents.filter((c) => c.id !== comp.id)
                              }))
                            }
                            className="p-1.5 text-neutral-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'pricing' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    {(['automatic', 'manual', 'tiered'] as PricingMethod[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setConfig((prev) => ({ ...prev, method: m }))}
                        className={`p-3 rounded-xl border text-left text-xs font-semibold cursor-pointer ${
                          config.method === m ? 'border-[#315B4F] bg-[#315B4F]/10 text-[#315B4F]' : subtle
                        }`}
                      >
                        {m === 'automatic' ? 'Harga Otomatis' : m === 'manual' ? 'Harga Manual' : 'Harga Bertingkat'}
                      </button>
                    ))}
                  </div>

                  {config.method === 'automatic' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <label className="text-xs font-semibold block mb-1">Jenis Keuntungan</label>
                          <select
                            value={
                              config.marginType === 'percentage' && config.marginCalculationBasis === 'gross_margin_on_selling_price'
                                ? 'percentage_gross'
                                : config.marginType
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === 'percentage_gross') {
                                setConfig((prev) => ({
                                  ...prev,
                                  marginType: 'percentage',
                                  marginCalculationBasis: 'gross_margin_on_selling_price'
                                }));
                              } else if (val === 'percentage') {
                                setConfig((prev) => ({
                                  ...prev,
                                  marginType: 'percentage',
                                  marginCalculationBasis: 'markup_on_cost'
                                }));
                              } else {
                                setConfig((prev) => ({
                                  ...prev,
                                  marginType: val as any
                                }));
                              }
                            }}
                            className={`w-full px-3 py-2 rounded-xl border text-xs ${inputCls}`}
                          >
                            <option value="percentage">Markup Persentase (% dari Modal)</option>
                            <option value="percentage_gross">Gross Margin (% dari Harga Jual)</option>
                            <option value="fixed_per_booking">Tetap per Booking (Rp)</option>
                            <option value="fixed_per_person">Tetap per Orang (Rp)</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-semibold block mb-1">
                            {config.marginType === 'percentage'
                              ? config.marginCalculationBasis === 'gross_margin_on_selling_price'
                                ? 'Target Gross Margin (% dari Harga Jual)'
                                : 'Persentase Markup (% dari Modal)'
                              : 'Nilai Keuntungan (Rp)'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={config.marginValue}
                            onChange={(e) => setConfig((prev) => ({ ...prev, marginValue: Math.max(0, Number(e.target.value) || 0) }))}
                            className={`w-full px-3 py-2 rounded-xl border text-xs tabular-nums ${inputCls}`}
                          />
                        </div>
                        <div>
                          <label className="text-xs font-semibold block mb-1">Pembulatan</label>
                          <select
                            value={config.roundingStep || 0}
                            onChange={(e) => setConfig((prev) => ({ ...prev, roundingStep: Number(e.target.value) }))}
                            className={`w-full px-3 py-2 rounded-xl border text-xs ${inputCls}`}
                          >
                            <option value={0}>Tepat</option>
                            <option value={1000}>Rp 1.000</option>
                            <option value={5000}>Rp 5.000</option>
                            <option value={10000}>Rp 10.000</option>
                          </select>
                        </div>
                      </div>
                      {config.marginType === 'percentage' && config.marginCalculationBasis === 'gross_margin_on_selling_price' && (
                        <p className={`text-[11px] ${muted}`}>
                          Basis perhitungan: <strong>Margin dihitung dari harga jual</strong> (bukan markup dari modal) — Harga Jual = Total Modal ÷ (1 − {config.marginValue}%).
                        </p>
                      )}
                    </div>
                  )}

                  {config.method === 'manual' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="text-xs font-semibold block mb-1">Harga WNI (Rp)</label>
                        <input
                          type="number"
                          min={0}
                          value={config.manualPriceWNI}
                          onChange={(e) => setConfig((prev) => ({ ...prev, manualPriceWNI: Math.max(0, Number(e.target.value) || 0) }))}
                          className={`w-full px-3 py-2 rounded-xl border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">Harga WNA (Rp)</label>
                        <input
                          type="number"
                          min={0}
                          value={config.manualPriceWNA}
                          onChange={(e) => setConfig((prev) => ({ ...prev, manualPriceWNA: Math.max(0, Number(e.target.value) || 0) }))}
                          className={`w-full px-3 py-2 rounded-xl border text-xs tabular-nums ${inputCls}`}
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">Basis</label>
                        <select
                          value={config.manualPriceType || 'per_group'}
                          onChange={(e) => setConfig((prev) => ({ ...prev, manualPriceType: e.target.value as any }))}
                          className={`w-full px-3 py-2 rounded-xl border text-xs ${inputCls}`}
                        >
                          <option value="per_group">Per Booking / Per Grup</option>
                          <option value="per_person">Per Orang</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {config.method === 'tiered' && (
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setConfig((prev) => {
                            const lastMax = prev.tiers.length > 0 ? Math.max(...prev.tiers.map((t) => t.maxPax)) : 0;
                            return {
                              ...prev,
                              tiers: [
                                ...prev.tiers,
                                {
                                  id: `tier-${Date.now()}`,
                                  minPax: lastMax + 1,
                                  maxPax: lastMax + 5,
                                  pricePerPaxWNI: 500000,
                                  pricePerPaxWNA: 600000,
                                  pricingMode: 'per_group'
                                }
                              ]
                            };
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#315B4F] text-white text-xs font-semibold cursor-pointer"
                      >
                        + Tambah Rentang Pax
                      </button>
                      {config.tiers.map((t) => (
                        <div key={t.id} className={`p-3 rounded-xl border ${subtle} grid grid-cols-5 gap-2 items-center`}>
                          <input
                            type="number"
                            value={t.minPax}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                tiers: prev.tiers.map((x) => (x.id === t.id ? { ...x, minPax: Math.max(1, Number(e.target.value) || 1) } : x))
                              }))
                            }
                            className={`px-2 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                          />
                          <input
                            type="number"
                            value={t.maxPax}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                tiers: prev.tiers.map((x) => (x.id === t.id ? { ...x, maxPax: Math.max(1, Number(e.target.value) || 1) } : x))
                              }))
                            }
                            className={`px-2 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                          />
                          <input
                            type="number"
                            value={t.pricePerPaxWNI}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                tiers: prev.tiers.map((x) => (x.id === t.id ? { ...x, pricePerPaxWNI: Math.max(0, Number(e.target.value) || 0) } : x))
                              }))
                            }
                            className={`px-2 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                          />
                          <input
                            type="number"
                            value={t.pricePerPaxWNA}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                tiers: prev.tiers.map((x) => (x.id === t.id ? { ...x, pricePerPaxWNA: Math.max(0, Number(e.target.value) || 0) } : x))
                              }))
                            }
                            className={`px-2 py-1.5 rounded-lg border text-xs tabular-nums ${inputCls}`}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setConfig((prev) => ({ ...prev, tiers: prev.tiers.filter((x) => x.id !== t.id) }))
                            }
                            className="p-1.5 text-neutral-400 hover:text-rose-600 justify-self-end cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {!validation.valid && (
                    <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{validation.errors[0]}</span>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'simulation' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className={`text-xs ${muted}`}>Simulasi otomatis untuk 1 hingga 100 peserta.</p>
                    <div className="inline-flex rounded-lg p-0.5 border border-neutral-200 bg-neutral-100">
                      {(['WNI', 'WNA'] as const).map((nat) => (
                        <button
                          key={nat}
                          type="button"
                          onClick={() => setPreviewNat(nat)}
                          className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                            previewNat === nat ? 'bg-[#315B4F] text-white' : 'text-neutral-600'
                          }`}
                        >
                          {nat}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="overflow-x-auto border rounded-xl border-neutral-200 dark:border-neutral-800">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className={`border-b ${isDark ? 'border-neutral-800 bg-neutral-950' : 'border-neutral-200 bg-neutral-50'} text-[11px] text-neutral-500`}>
                          <th className="py-2.5 px-3">Peserta</th>
                          <th className="py-2.5 px-3">Unit</th>
                          <th className="py-2.5 px-3 text-right">Modal</th>
                          <th className="py-2.5 px-3 text-right">Untung</th>
                          <th className="py-2.5 px-3 text-right">Harga / Orang</th>
                          <th className="py-2.5 px-3 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                        {simulationRows.map((row) => (
                          <tr key={row.pax}>
                            <td className="py-2 px-3 font-semibold tabular-nums">{row.pax} Pax</td>
                            <td className={`py-2 px-3 ${muted}`}>{row.vehicleUnitsSummary}</td>
                            <td className="py-2 px-3 text-right tabular-nums">{formatIDR(row.totalModalIDR)}</td>
                            <td className="py-2 px-3 text-right tabular-nums text-emerald-700">{formatIDR(row.profitIDR)}</td>
                            <td className="py-2 px-3 text-right tabular-nums font-bold text-[#315B4F]">{formatIDR(row.pricePerPersonIDR)}</td>
                            <td className="py-2 px-3 text-right tabular-nums font-semibold">{formatIDR(row.totalSellingIDR)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className={`px-6 py-4 border-t flex flex-wrap items-center justify-between gap-3 ${isDark ? 'border-neutral-800 bg-neutral-950/60' : 'border-neutral-200 bg-neutral-50'}`}>
          <div className="text-xs space-y-0.5">
            <div>
              <span className={muted}>Estimasi Harga Jual (1 Pax · {previewNat}): </span>
              <span className="font-bold text-[#315B4F] dark:text-[#D6B16D] tabular-nums">
                {formatIDR(sampleCalc.totalSellingIDR)}
              </span>
            </div>
            <div className={`text-[11px] tabular-nums ${muted}`}>
              Modal {formatIDR(sampleCalc.totalModalIDR)} · Untung {formatIDR(sampleCalc.profitIDR)} (Markup{' '}
              {sampleCalc.markupPercentageActual ?? 0}% · Gross Margin{' '}
              {sampleCalc.grossMarginPercentageActual ?? sampleCalc.profitPercentageActual}%)
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className={`px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                isDark ? 'border-neutral-700 text-neutral-300' : 'border-neutral-200 bg-white text-neutral-700'
              }`}
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={() => handleSaveConfig(false)}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Konfigurasi'}</span>
            </button>
            {onAppliedPrice && (
              <button
                type="button"
                onClick={() => handleSaveConfig(true)}
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-[#D6B16D] hover:bg-[#c59f5b] text-neutral-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Simpan & Terapkan Tarif</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
