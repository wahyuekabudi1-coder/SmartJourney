import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  DollarSign,
  Edit3,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { getAdminHeaders, handleAdminResponse } from '../../utils/adminAuth';
import {
  getTodayJakartaISO,
  type AdminDateCalendarItem,
  type AvailabilityStatus,
  type InventoryProductType,
  type PriceAdjustmentMode,
  type ProductInventoryConfig,
  type QuotaUnit,
  type SeasonalPricingRule,
  type SeasonType,
} from '../../utils/seasonalPricingEngine';

interface ProductSummary {
  productType: InventoryProductType;
  productId: string;
  productName: string;
  category: string;
  status: string;
  catalogNormalPriceWNI: number;
  catalogNormalPriceWNA: number;
  normalPriceWNI: number;
  normalPriceWNA: number;
  quotaUnit: QuotaUnit;
  defaultCapacity: number | null;
  limitedThreshold: number;
  seasonalPricingEnabled: boolean;
  configured: boolean;
}

interface DateBookingItem {
  id: string;
  bookingCode: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  participantsCount: number;
  status: string;
  paymentStatus: string;
  totalPrice: number;
  paymentAmount: number;
  departureDate: string;
  createdAt: string;
  holdStatus?: string | null;
  holdExpiresAt?: string | null;
  holdQuantity?: number | null;
}

interface PricingAvailabilityViewProps {
  activeTab: 'seasonal' | 'calendar';
  setActiveTab: (tab: 'seasonal' | 'calendar') => void;
  isDark?: boolean;
  triggerToast?: (msg: string) => void;
  onSelectBookingCode?: (bookingCode: string) => void;
}

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const WEEKDAY_LABELS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function formatIDR(val?: number | null): string {
  const num = Number(val) || 0;
  return `Rp ${num.toLocaleString('id-ID')}`;
}

function formatCompactIDR(val?: number | null): string {
  const num = Number(val) || 0;
  if (num <= 0) return '-';
  if (num >= 1000000) {
    const jt = num / 1000000;
    return `${jt % 1 === 0 ? jt.toFixed(0) : jt.toFixed(2).replace(/0$/, '')}jt`;
  }
  if (num >= 1000) return `${Math.round(num / 1000)}rb`;
  return `Rp${num}`;
}

function getStatusBadge(status: AvailabilityStatus, isDark: boolean) {
  switch (status) {
    case 'available':
      return {
        label: 'Available',
        cls: isDark
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
          : 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'limited':
      return {
        label: 'Limited',
        cls: isDark
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          : 'bg-amber-50 text-amber-700 border-amber-200',
      };
    case 'sold_out':
      return {
        label: 'Sold Out',
        cls: isDark
          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
          : 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'closed':
      return {
        label: 'Closed',
        cls: isDark
          ? 'bg-neutral-800 text-neutral-400 border-neutral-700'
          : 'bg-neutral-100 text-neutral-600 border-neutral-300',
      };
  }
}

function getSeasonStyle(seasonType: SeasonType | 'normal', isDark: boolean) {
  switch (seasonType) {
    case 'custom_date':
      return {
        label: 'Harga Khusus',
        cls: isDark
          ? 'bg-purple-500/20 text-purple-300 border-purple-500/30'
          : 'bg-purple-50 text-purple-700 border-purple-200',
      };
    case 'peak_season':
      return {
        label: 'Peak Season',
        cls: isDark
          ? 'bg-rose-500/20 text-rose-300 border-rose-500/30'
          : 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'high_season':
      return {
        label: 'High Season',
        cls: isDark
          ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
          : 'bg-amber-50 text-amber-700 border-amber-200',
      };
    default:
      return {
        label: 'Normal',
        cls: isDark
          ? 'bg-neutral-800 text-neutral-300 border-neutral-700'
          : 'bg-neutral-100 text-neutral-600 border-neutral-200',
      };
  }
}

export default function PricingAvailabilityView({
  activeTab,
  setActiveTab,
  isDark = false,
  triggerToast,
  onSelectBookingCode,
}: PricingAvailabilityViewProps) {
  const notify = useCallback(
    (msg: string) => {
      if (triggerToast) triggerToast(msg);
    },
    [triggerToast]
  );

  // Products list & selected product
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [productFilterType, setProductFilterType] = useState<'all' | InventoryProductType>('all');

  // Active product config & rules
  const [config, setConfig] = useState<ProductInventoryConfig | null>(null);
  const [rules, setRules] = useState<SeasonalPricingRule[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Config form state
  const [cfgNormalWNI, setCfgNormalWNI] = useState<string>('');
  const [cfgNormalWNA, setCfgNormalWNA] = useState<string>('');
  const [cfgQuotaUnit, setCfgQuotaUnit] = useState<QuotaUnit>('per_booking');
  const [cfgDefaultCap, setCfgDefaultCap] = useState<string>('');
  const [cfgLimitedThreshold, setCfgLimitedThreshold] = useState<string>('2');
  const [cfgSeasonalEnabled, setCfgSeasonalEnabled] = useState<boolean>(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // Nataru preset option
  const [nataruUseRefNormal, setNataruUseRefNormal] = useState<boolean>(true);
  const [applyingNataru, setApplyingNataru] = useState(false);

  // Rule form state (create / edit)
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState('');
  const [ruleSeasonType, setRuleSeasonType] = useState<SeasonType>('high_season');
  const [ruleStartDate, setRuleStartDate] = useState('2026-12-22');
  const [ruleEndDate, setRuleEndDate] = useState('2026-12-30');
  const [ruleMode, setRuleMode] = useState<PriceAdjustmentMode>('fixed_price');
  const [ruleFixedWNI, setRuleFixedWNI] = useState('2970000');
  const [ruleFixedWNA, setRuleFixedWNA] = useState('');
  const [rulePct, setRulePct] = useState('15');
  const [ruleActive, setRuleActive] = useState(true);
  const [ruleNotes, setRuleNotes] = useState('');
  const [savingRule, setSavingRule] = useState(false);

  // Calendar state (default December 2026 or current Jakarta month)
  const todayJakarta = useMemo(() => getTodayJakartaISO(), []);
  const [calYear, setCalYear] = useState<number>(() => Number(todayJakarta.split('-')[0]) || 2026);
  const [calMonth, setCalMonth] = useState<number>(() => Number(todayJakarta.split('-')[1]) || 12);
  const [calendarDays, setCalendarDays] = useState<AdminDateCalendarItem[]>([]);
  const [loadingCalendar, setLoadingCalendar] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(todayJakarta);

  // Date inspector form state
  const [dateCapInput, setDateCapInput] = useState<string>('5');
  const [dateClosedInput, setDateClosedInput] = useState<boolean>(false);
  const [dateCustomWNI, setDateCustomWNI] = useState<string>('');
  const [dateCustomWNA, setDateCustomWNA] = useState<string>('');
  const [dateCustomNote, setDateCustomNote] = useState<string>('');
  const [savingDateInv, setSavingDateInv] = useState(false);
  const [quotaGuardWarning, setQuotaGuardWarning] = useState<{
    message: string;
    bookedQuantity: number;
    heldQuantity: number;
    usedSlots: number;
    requestedCapacity: number;
  } | null>(null);

  // Bookings on selected date
  const [dateBookings, setDateBookings] = useState<DateBookingItem[]>([]);
  const [loadingDateBookings, setLoadingDateBookings] = useState(false);
  const [reconciling, setReconciling] = useState(false);

  // Bulk update modal state
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState<'dates' | 'range'>('dates');
  const [bulkDatesText, setBulkDatesText] = useState('2026-12-24, 2026-12-25, 2026-12-26, 2026-12-31');
  const [bulkStartDate, setBulkStartDate] = useState('2026-12-22');
  const [bulkEndDate, setBulkEndDate] = useState('2027-01-05');
  const [bulkCapacity, setBulkCapacity] = useState('5');
  const [bulkIsClosed, setBulkIsClosed] = useState<'unchanged' | 'open' | 'closed'>('open');
  const [bulkCustomWNI, setBulkCustomWNI] = useState('');
  const [bulkCustomWNA, setBulkCustomWNA] = useState('');
  const [savingBulk, setSavingBulk] = useState(false);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const selectedProduct = useMemo(
    () => products.find((p) => `${p.productType}::${p.productId}` === selectedKey) || null,
    [products, selectedKey]
  );

  const filteredProducts = useMemo(() => {
    if (productFilterType === 'all') return products;
    return products.filter((p) => p.productType === productFilterType);
  }, [products, productFilterType]);

  // 1. Load products catalog
  const loadProducts = useCallback(async () => {
    setLoadingProducts(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/admin/pricing-availability/products', {
        headers: getAdminHeaders(),
      });
      const data = await handleAdminResponse<{ products: ProductSummary[] }>(
        res,
        'Gagal memuat daftar produk.'
      );
      const list = data.products || [];
      setProducts(list);
      if (list.length > 0 && !selectedKey) {
        setSelectedKey(`${list[0].productType}::${list[0].productId}`);
      }
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal memuat daftar produk.');
    } finally {
      setLoadingProducts(false);
    }
  }, [selectedKey]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  // 2. Load selected product config & seasonal rules
  const loadProductDetail = useCallback(async () => {
    if (!selectedProduct) return;
    setLoadingDetail(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/admin/pricing-availability/product/${selectedProduct.productType}/${encodeURIComponent(
          selectedProduct.productId
        )}`,
        { headers: getAdminHeaders() }
      );
      const data = await handleAdminResponse<{
        config: ProductInventoryConfig;
        rules: SeasonalPricingRule[];
      }>(res, 'Gagal memuat pengaturan produk.');

      setConfig(data.config);
      setRules(data.rules || []);
      setCfgNormalWNI(data.config.normalPriceWNI ? String(data.config.normalPriceWNI) : '');
      setCfgNormalWNA(data.config.normalPriceWNA ? String(data.config.normalPriceWNA) : '');
      setCfgQuotaUnit(data.config.quotaUnit || 'per_booking');
      setCfgDefaultCap(
        data.config.defaultCapacity !== null && data.config.defaultCapacity !== undefined
          ? String(data.config.defaultCapacity)
          : ''
      );
      setCfgLimitedThreshold(String(data.config.limitedThreshold || 2));
      setCfgSeasonalEnabled(Boolean(data.config.seasonalPricingEnabled));
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal memuat konfigurasi produk.');
    } finally {
      setLoadingDetail(false);
    }
  }, [selectedProduct]);

  useEffect(() => {
    loadProductDetail();
  }, [loadProductDetail]);

  // 3. Load monthly calendar for selected product
  const loadCalendar = useCallback(async () => {
    if (!selectedProduct) return;
    setLoadingCalendar(true);
    try {
      const res = await fetch(
        `/api/admin/pricing-availability/calendar/${selectedProduct.productType}/${encodeURIComponent(
          selectedProduct.productId
        )}?year=${calYear}&month=${calMonth}`,
        { headers: getAdminHeaders() }
      );
      const data = await handleAdminResponse<{ dates: AdminDateCalendarItem[] }>(
        res,
        'Gagal memuat kalender harga & kuota.'
      );
      const list = data.dates || [];
      setCalendarDays(list);
      if (list.length > 0 && !list.some((d) => d.date === selectedDate)) {
        setSelectedDate(list[0].date);
      }
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal memuat kalender.');
    } finally {
      setLoadingCalendar(false);
    }
  }, [selectedProduct, calYear, calMonth, selectedDate]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  const selectedDayItem = useMemo(
    () => calendarDays.find((d) => d.date === selectedDate) || null,
    [calendarDays, selectedDate]
  );

  // Sync inspector fields when selected day changes
  useEffect(() => {
    if (!selectedDayItem) return;
    setDateCapInput(
      selectedDayItem.capacity !== null && selectedDayItem.capacity !== undefined
        ? String(selectedDayItem.capacity)
        : cfgDefaultCap || '5'
    );
    setDateClosedInput(Boolean(selectedDayItem.isClosed));
    setDateCustomWNI(selectedDayItem.customPriceWNI ? String(selectedDayItem.customPriceWNI) : '');
    setDateCustomWNA(selectedDayItem.customPriceWNA ? String(selectedDayItem.customPriceWNA) : '');
    setDateCustomNote(selectedDayItem.customPriceNote || '');
    setQuotaGuardWarning(null);
  }, [selectedDayItem, cfgDefaultCap]);

  // 4. Load bookings on selected date when in calendar tab
  const loadDateBookings = useCallback(async () => {
    if (!selectedProduct || !selectedDate || activeTab !== 'calendar') return;
    setLoadingDateBookings(true);
    try {
      const res = await fetch(
        `/api/admin/pricing-availability/date-bookings/${selectedProduct.productType}/${encodeURIComponent(
          selectedProduct.productId
        )}/${selectedDate}`,
        { headers: getAdminHeaders() }
      );
      const data = await handleAdminResponse<{ bookings: DateBookingItem[] }>(
        res,
        'Gagal memuat daftar booking tanggal ini.'
      );
      setDateBookings(data.bookings || []);
    } catch {
      setDateBookings([]);
    } finally {
      setLoadingDateBookings(false);
    }
  }, [selectedProduct, selectedDate, activeTab]);

  useEffect(() => {
    loadDateBookings();
  }, [loadDateBookings]);

  // Handlers
  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    setSavingConfig(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/admin/pricing-availability/product/${selectedProduct.productType}/${encodeURIComponent(
          selectedProduct.productId
        )}/config`,
        {
          method: 'PUT',
          headers: getAdminHeaders(),
          body: JSON.stringify({
            normalPriceWNI: cfgNormalWNI.trim() ? Number(cfgNormalWNI) : null,
            normalPriceWNA: cfgNormalWNA.trim() ? Number(cfgNormalWNA) : null,
            quotaUnit: cfgQuotaUnit,
            defaultCapacity: cfgDefaultCap.trim() === '' ? null : Number(cfgDefaultCap),
            limitedThreshold: Number(cfgLimitedThreshold) || 2,
            seasonalPricingEnabled: cfgSeasonalEnabled,
          }),
        }
      );
      await handleAdminResponse(res, 'Gagal menyimpan konfigurasi produk.');
      notify('Pengaturan harga normal & kuota produk berhasil disimpan.');
      await Promise.all([loadProducts(), loadProductDetail(), loadCalendar()]);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal menyimpan konfigurasi.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleApplyNataruPreset = async () => {
    if (!selectedProduct) return;
    setApplyingNataru(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/admin/pricing-availability/product/${selectedProduct.productType}/${encodeURIComponent(
          selectedProduct.productId
        )}/apply-nataru-preset`,
        {
          method: 'POST',
          headers: getAdminHeaders(),
          body: JSON.stringify({
            setReferenceNormalPrice: nataruUseRefNormal,
            normalPriceWNI: nataruUseRefNormal
              ? 2580000
              : Number(cfgNormalWNI) || selectedProduct.catalogNormalPriceWNI || 2580000,
            normalPriceWNA: Number(cfgNormalWNA) || selectedProduct.catalogNormalPriceWNA || null,
          }),
        }
      );
      await handleAdminResponse(res, 'Gagal menerapkan contoh aturan Nataru 2026/2027.');
      notify('Konfigurasi contoh Nataru 2026/2027 berhasil diterapkan ke produk terpilih.');
      setCalYear(2026);
      setCalMonth(12);
      setSelectedDate('2026-12-24');
      await Promise.all([loadProducts(), loadProductDetail(), loadCalendar()]);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal menerapkan preset Nataru.');
    } finally {
      setApplyingNataru(false);
    }
  };

  const resetRuleForm = () => {
    setEditingRuleId(null);
    setRuleName('');
    setRuleSeasonType('high_season');
    setRuleStartDate('2026-12-22');
    setRuleEndDate('2026-12-30');
    setRuleMode('fixed_price');
    setRuleFixedWNI('');
    setRuleFixedWNA('');
    setRulePct('15');
    setRuleActive(true);
    setRuleNotes('');
  };

  const handleEditRuleClick = (r: SeasonalPricingRule) => {
    setEditingRuleId(r.id);
    setRuleName(r.name);
    setRuleSeasonType(r.seasonType);
    setRuleStartDate(r.startDate);
    setRuleEndDate(r.endDate);
    setRuleMode(r.adjustmentMode);
    setRuleFixedWNI(r.fixedPriceWNI ? String(r.fixedPriceWNI) : '');
    setRuleFixedWNA(r.fixedPriceWNA ? String(r.fixedPriceWNA) : '');
    setRulePct(r.percentageIncrease ? String(r.percentageIncrease) : '15');
    setRuleActive(r.isActive);
    setRuleNotes(r.notes || '');
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    setSavingRule(true);
    setErrorBanner(null);
    try {
      const payload = {
        name: ruleName.trim(),
        seasonType: ruleSeasonType,
        startDate: ruleStartDate,
        endDate: ruleEndDate,
        adjustmentMode: ruleMode,
        fixedPriceWNI: ruleMode === 'fixed_price' && ruleFixedWNI.trim() ? Number(ruleFixedWNI) : null,
        fixedPriceWNA: ruleMode === 'fixed_price' && ruleFixedWNA.trim() ? Number(ruleFixedWNA) : null,
        percentageIncrease: ruleMode === 'percentage_increase' ? Number(rulePct) : null,
        isActive: ruleActive,
        notes: ruleNotes.trim(),
      };

      const url = editingRuleId
        ? `/api/admin/pricing-availability/rules/${encodeURIComponent(editingRuleId)}`
        : `/api/admin/pricing-availability/product/${selectedProduct.productType}/${encodeURIComponent(
            selectedProduct.productId
          )}/rules`;

      const res = await fetch(url, {
        method: editingRuleId ? 'PUT' : 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify(payload),
      });
      await handleAdminResponse(res, 'Gagal menyimpan aturan harga musiman.');
      notify(editingRuleId ? 'Aturan harga musiman diperbarui.' : 'Aturan harga musiman ditambahkan.');
      resetRuleForm();
      await Promise.all([loadProductDetail(), loadCalendar()]);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal menyimpan aturan.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRuleActive = async (rule: SeasonalPricingRule) => {
    try {
      const res = await fetch(
        `/api/admin/pricing-availability/rules/${encodeURIComponent(rule.id)}`,
        {
          method: 'PUT',
          headers: getAdminHeaders(),
          body: JSON.stringify({ isActive: !rule.isActive }),
        }
      );
      await handleAdminResponse(res, 'Gagal mengubah status aturan.');
      notify(`Aturan "${rule.name}" ${!rule.isActive ? 'diaktifkan' : 'dinonaktifkan'}.`);
      await Promise.all([loadProductDetail(), loadCalendar()]);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal memperbarui status aturan.');
    }
  };

  const handleDeleteRule = async (rule: SeasonalPricingRule) => {
    try {
      const res = await fetch(
        `/api/admin/pricing-availability/rules/${encodeURIComponent(rule.id)}`,
        {
          method: 'DELETE',
          headers: getAdminHeaders(),
        }
      );
      await handleAdminResponse(res, 'Gagal menghapus aturan.');
      notify(`Aturan "${rule.name}" dihapus.`);
      if (editingRuleId === rule.id) resetRuleForm();
      await Promise.all([loadProductDetail(), loadCalendar()]);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal menghapus aturan.');
    }
  };

  const handleSaveDateInventory = async (forceReduceBelowUsed = false) => {
    if (!selectedProduct || !selectedDate) return;
    setSavingDateInv(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/admin/pricing-availability/date-inventory', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          productType: selectedProduct.productType,
          productId: selectedProduct.productId,
          departureDate: selectedDate,
          capacity: Number(dateCapInput),
          quotaUnit: cfgQuotaUnit,
          isClosed: dateClosedInput,
          customPriceWNI: dateCustomWNI.trim() ? Number(dateCustomWNI) : null,
          customPriceWNA: dateCustomWNA.trim() ? Number(dateCustomWNA) : null,
          customPriceNote: dateCustomNote.trim(),
          forceReduceBelowUsed,
        }),
      });

      if (res.status === 409) {
        const errData = await res.json().catch(() => ({}));
        if (errData?.code === 'QUOTA_BELOW_USED_SLOTS') {
          setQuotaGuardWarning({
            message: errData.error || 'Kuota lebih rendah dari jumlah slot terpakai.',
            bookedQuantity: Number(errData.bookedQuantity) || 0,
            heldQuantity: Number(errData.heldQuantity) || 0,
            usedSlots: Number(errData.usedSlots) || 0,
            requestedCapacity: Number(errData.requestedCapacity) || 0,
          });
          setSavingDateInv(false);
          return;
        }
      }

      await handleAdminResponse(res, 'Gagal menyimpan kuota/harga tanggal.');
      setQuotaGuardWarning(null);
      notify(`Kuota & harga tanggal ${selectedDate} berhasil disimpan.`);
      await Promise.all([loadCalendar(), loadDateBookings()]);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal menyimpan kuota tanggal.');
    } finally {
      setSavingDateInv(false);
    }
  };

  const handleQuickToggleClosed = async () => {
    if (!selectedProduct || !selectedDate || !selectedDayItem) return;
    const nextClosed = !selectedDayItem.isClosed;
    setDateClosedInput(nextClosed);
    setSavingDateInv(true);
    try {
      const res = await fetch('/api/admin/pricing-availability/date-inventory', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          productType: selectedProduct.productType,
          productId: selectedProduct.productId,
          departureDate: selectedDate,
          isClosed: nextClosed,
        }),
      });
      await handleAdminResponse(res, 'Gagal mengubah status tanggal.');
      notify(`Tanggal ${selectedDate} berhasil ${nextClosed ? 'ditutup (Closed)' : 'dibuka kembali'}.`);
      await loadCalendar();
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal mengubah status tanggal.');
    } finally {
      setSavingDateInv(false);
    }
  };

  const handleReconcile = async (scope: 'single' | 'month') => {
    if (!selectedProduct) return;
    setReconciling(true);
    setErrorBanner(null);
    try {
      const body =
        scope === 'single'
          ? {
              productType: selectedProduct.productType,
              productId: selectedProduct.productId,
              departureDate: selectedDate,
            }
          : {
              productType: selectedProduct.productType,
              productId: selectedProduct.productId,
              startDate: calendarDays[0]?.date,
              endDate: calendarDays[calendarDays.length - 1]?.date,
            };

      const res = await fetch('/api/admin/pricing-availability/reconcile', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify(body),
      });
      const data = await handleAdminResponse<{ reconciledCount: number; driftedCount: number }>(
        res,
        'Gagal menjalankan rekonsiliasi kuota.'
      );
      notify(
        `Rekonsiliasi selesai: ${data.reconciledCount} tanggal diperiksa, ${data.driftedCount} selisih diperbaiki.`
      );
      await Promise.all([loadCalendar(), loadDateBookings()]);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal rekonsiliasi kuota.');
    } finally {
      setReconciling(false);
    }
  };

  const handleBulkSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    setSavingBulk(true);
    setErrorBanner(null);
    try {
      const parsedDates =
        bulkMode === 'dates'
          ? bulkDatesText
              .split(/[\s,;]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;

      const res = await fetch('/api/admin/pricing-availability/date-inventory/bulk', {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          productType: selectedProduct.productType,
          productId: selectedProduct.productId,
          dates: parsedDates,
          startDate: bulkMode === 'range' ? bulkStartDate : undefined,
          endDate: bulkMode === 'range' ? bulkEndDate : undefined,
          capacity: bulkCapacity.trim() !== '' ? Number(bulkCapacity) : undefined,
          quotaUnit: cfgQuotaUnit,
          isClosed:
            bulkIsClosed === 'closed' ? true : bulkIsClosed === 'open' ? false : undefined,
          customPriceWNI: bulkCustomWNI.trim() ? Number(bulkCustomWNI) : undefined,
          customPriceWNA: bulkCustomWNA.trim() ? Number(bulkCustomWNA) : undefined,
        }),
      });
      const data = await handleAdminResponse<{
        updatedCount: number;
        blockedCount: number;
        blocked: Array<{ date: string; message: string }>;
      }>(res, 'Gagal menyimpan kuota massal.');

      if (data.blockedCount > 0) {
        setErrorBanner(
          `${data.updatedCount} tanggal diperbarui, namun ${data.blockedCount} tanggal ditahan karena kuota baru di bawah slot terpakai (${data.blocked
            .map((b) => b.date)
            .join(', ')}).`
        );
      } else {
        notify(`Berhasil memperbarui kuota untuk ${data.updatedCount} tanggal.`);
      }
      setBulkOpen(false);
      await loadCalendar();
    } catch (err: any) {
      setErrorBanner(err?.message || 'Gagal menyimpan kuota massal.');
    } finally {
      setSavingBulk(false);
    }
  };

  const navigateMonth = (delta: number) => {
    let m = calMonth + delta;
    let y = calYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setCalYear(y);
    setCalMonth(m);
  };

  // Calendar grid leading empty cells (based on 1st day of month in UTC pure calendar)
  const leadingEmptyDays = useMemo(() => {
    return new Date(Date.UTC(calYear, calMonth - 1, 1)).getUTCDay();
  }, [calYear, calMonth]);

  // Styling tokens matching existing Smart Journey Admin
  const cardCls = isDark
    ? 'bg-neutral-900 border-neutral-800 text-neutral-100'
    : 'bg-white border-neutral-200/90 text-neutral-900';
  const subCardCls = isDark
    ? 'bg-neutral-800/60 border-neutral-700/80'
    : 'bg-neutral-50 border-neutral-200/80';
  const inputCls = isDark
    ? 'bg-neutral-950 border-neutral-700 text-white placeholder-neutral-500 focus:border-[#D6B16D]'
    : 'bg-white border-neutral-300 text-neutral-900 placeholder-neutral-400 focus:border-[#315B4F]';
  const mutedCls = isDark ? 'text-neutral-400' : 'text-neutral-500';

  return (
    <div className="space-y-6 text-left">
      {/* Header & Tab Switcher */}
      <div className={`rounded-2xl border p-5 ${cardCls}`}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-[#315B4F] text-[#D6B16D] flex items-center justify-center shrink-0">
                <CalendarDays className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold tracking-tight">Harga & Ketersediaan</h2>
                <p className={`text-xs ${mutedCls}`}>
                  Kelola harga musiman (Normal, High Season, Peak Season, Harga Khusus) dan kuota kalender booking per tanggal (WIB / Asia/Jakarta).
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('seasonal')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                activeTab === 'seasonal'
                  ? 'bg-[#315B4F] text-white border-[#315B4F]'
                  : isDark
                    ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                    : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              <Tag className="h-3.5 w-3.5" />
              Harga Musiman
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('calendar')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                activeTab === 'calendar'
                  ? 'bg-[#315B4F] text-white border-[#315B4F]'
                  : isDark
                    ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                    : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              Kalender Booking
            </button>
          </div>
        </div>

        {/* Product Selector + Quick Filter */}
        <div className={`mt-5 pt-5 border-t ${isDark ? 'border-neutral-800' : 'border-neutral-200/80'} grid grid-cols-1 lg:grid-cols-12 gap-4 items-end`}>
          <div className="lg:col-span-3">
            <label className={`block text-[11px] font-semibold mb-1.5 ${mutedCls}`}>
              Filter Jenis Produk
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'all', label: 'Semua' },
                { id: 'private_tour', label: 'Private' },
                { id: 'share_tour', label: 'Open Trip' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setProductFilterType(opt.id as any)}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    productFilterType === opt.id
                      ? 'bg-[#315B4F] text-white border-[#315B4F]'
                      : isDark
                        ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                        : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7">
            <label className={`block text-[11px] font-semibold mb-1.5 ${mutedCls}`}>
              Pilih Paket Tour / Produk
            </label>
            <select
              value={selectedKey}
              onChange={(e) => setSelectedKey(e.target.value)}
              disabled={loadingProducts}
              className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
            >
              {filteredProducts.length === 0 ? (
                <option value="">{loadingProducts ? 'Memuat produk...' : 'Belum ada produk tersedia'}</option>
              ) : (
                filteredProducts.map((p) => (
                  <option key={`${p.productType}::${p.productId}`} value={`${p.productType}::${p.productId}`}>
                    [{p.productType === 'private_tour' ? 'Private Tour' : 'Open Trip'}] {p.productName} — Normal WNI {formatIDR(p.normalPriceWNI)} {p.seasonalPricingEnabled ? '(Musiman Aktif)' : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="lg:col-span-2 flex justify-end">
            <button
              type="button"
              onClick={() => {
                loadProducts();
                loadProductDetail();
                loadCalendar();
              }}
              className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                isDark
                  ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                  : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingDetail || loadingCalendar ? 'animate-spin' : ''}`} />
              Segarkan
            </button>
          </div>
        </div>
      </div>

      {errorBanner && (
        <div
          className={`rounded-xl border p-4 flex items-start justify-between gap-3 ${
            isDark
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2.5 text-xs">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-500" />
            <span>{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner(null)} className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Product Baseline Pricing & Quota Settings Card */}
      {selectedProduct && (
        <form onSubmit={handleSaveConfig} className={`rounded-2xl border p-5 ${cardCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#D6B16D]" />
              <h3 className="text-sm font-bold">
                Pengaturan Dasar Produk: {selectedProduct.productName}
              </h3>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={cfgSeasonalEnabled}
                onChange={(e) => setCfgSeasonalEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#315B4F] rounded"
              />
              <span>Aktifkan Harga Musiman untuk Produk Ini</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3.5">
            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                Harga Normal WNI (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={cfgNormalWNI}
                onChange={(e) => setCfgNormalWNI(e.target.value)}
                placeholder={String(selectedProduct.catalogNormalPriceWNI || 2580000)}
                className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
              />
            </div>

            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                Harga Normal WNA (Rp, opsional)
              </label>
              <input
                type="number"
                min={0}
                value={cfgNormalWNA}
                onChange={(e) => setCfgNormalWNA(e.target.value)}
                placeholder={selectedProduct.catalogNormalPriceWNA ? String(selectedProduct.catalogNormalPriceWNA) : 'Ikuti katalog'}
                className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
              />
            </div>

            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                Unit Kuota Booking
              </label>
              <select
                value={cfgQuotaUnit}
                onChange={(e) => setCfgQuotaUnit(e.target.value as QuotaUnit)}
                className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
              >
                <option value="per_booking">Per Booking (1 Pesanan = 1 Slot)</option>
                <option value="per_participant">Per Peserta (Sesuai Jumlah Pax)</option>
              </select>
            </div>

            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                Kuota Default / Hari
              </label>
              <input
                type="number"
                min={0}
                max={10000}
                value={cfgDefaultCap}
                onChange={(e) => setCfgDefaultCap(e.target.value)}
                placeholder="Kosong = hanya per tanggal"
                className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
              />
            </div>

            <div>
              <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                Batas Status Limited
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={cfgLimitedThreshold}
                onChange={(e) => setCfgLimitedThreshold(e.target.value)}
                className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={savingConfig}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingConfig ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* =====================================================================
          TAB 1: HARGA MUSIMAN (SEASONAL PRICING)
      ===================================================================== */}
      {selectedProduct && activeTab === 'seasonal' && (
        <div className="space-y-6">
          {/* Opt-in Nataru 2026/2027 Example Preset Banner */}
          <div className={`rounded-2xl border p-5 ${cardCls}`}>
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#D6B16D]" />
                  <h3 className="text-sm font-bold">Konfigurasi Contoh Nataru 2026/2027 (Opsional / Opt-In)</h3>
                </div>
                <p className={`text-xs leading-relaxed ${mutedCls}`}>
                  Terapkan contoh aturan musim libur Nataru hanya ke produk terpilih (tidak diterapkan otomatis ke produk lain) dan dapat diedit bebas:
                </p>
                <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-semibold">
                  <span className={`px-2.5 py-1 rounded-lg border ${subCardCls}`}>
                    Normal Ref: Rp 2.580.000
                  </span>
                  <span className={`px-2.5 py-1 rounded-lg border ${getSeasonStyle('high_season', isDark).cls}`}>
                    High Season (22–30 Des 2026): Rp 2.970.000
                  </span>
                  <span className={`px-2.5 py-1 rounded-lg border ${getSeasonStyle('peak_season', isDark).cls}`}>
                    Peak Season (31 Des 2026–1 Jan 2027): Rp 3.100.000
                  </span>
                  <span className={`px-2.5 py-1 rounded-lg border ${getSeasonStyle('high_season', isDark).cls}`}>
                    High Season (2–5 Jan 2027): Rp 2.970.000
                  </span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2 shrink-0">
                <label className={`inline-flex items-center gap-2 text-[11px] cursor-pointer ${mutedCls}`}>
                  <input
                    type="checkbox"
                    checked={nataruUseRefNormal}
                    onChange={(e) => setNataruUseRefNormal(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#315B4F]"
                  />
                  Gunakan harga normal ref. Rp2.580.000
                </label>
                <button
                  type="button"
                  onClick={handleApplyNataruPreset}
                  disabled={applyingNataru}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#D6B16D] hover:bg-[#c5a05d] text-neutral-950 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {applyingNataru ? 'Menerapkan...' : 'Terapkan Contoh Nataru 2026/2027'}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left: Rule Form + Rules Table */}
            <div className="xl:col-span-7 space-y-6">
              {/* Rule Editor Form */}
              <form onSubmit={handleSaveRule} className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Plus className="h-4 w-4 text-[#315B4F]" />
                    {editingRuleId ? 'Edit Aturan Harga Musiman' : 'Tambah Aturan Harga Musiman'}
                  </h3>
                  {editingRuleId && (
                    <button
                      type="button"
                      onClick={resetRuleForm}
                      className={`text-xs font-semibold underline cursor-pointer ${mutedCls}`}
                    >
                      Batal Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="sm:col-span-2">
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Nama Periode / Aturan
                    </label>
                    <input
                      type="text"
                      required
                      value={ruleName}
                      onChange={(e) => setRuleName(e.target.value)}
                      placeholder="Contoh: High Season Nataru (22–30 Des 2026)"
                      className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                    />
                  </div>

                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Jenis Musim (Prioritas)
                    </label>
                    <select
                      value={ruleSeasonType}
                      onChange={(e) => setRuleSeasonType(e.target.value as SeasonType)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                    >
                      <option value="custom_date">Prioritas 1 — Harga Khusus Tanggal</option>
                      <option value="peak_season">Prioritas 2 — Peak Season</option>
                      <option value="high_season">Prioritas 3 — High Season</option>
                    </select>
                  </div>

                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Mode Penetapan Harga
                    </label>
                    <select
                      value={ruleMode}
                      onChange={(e) => setRuleMode(e.target.value as PriceAdjustmentMode)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                    >
                      <option value="fixed_price">Harga Tetap (Nominal Rupiah)</option>
                      <option value="percentage_increase">Persentase Kenaikan (%)</option>
                    </select>
                  </div>

                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Tanggal Mulai (WIB)
                    </label>
                    <input
                      type="date"
                      required
                      value={ruleStartDate}
                      onChange={(e) => setRuleStartDate(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                    />
                  </div>

                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Tanggal Akhir (WIB)
                    </label>
                    <input
                      type="date"
                      required
                      value={ruleEndDate}
                      onChange={(e) => setRuleEndDate(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                    />
                  </div>

                  {ruleMode === 'fixed_price' ? (
                    <>
                      <div>
                        <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                          Harga Tetap WNI (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={ruleFixedWNI}
                          onChange={(e) => setRuleFixedWNI(e.target.value)}
                          placeholder="Contoh: 2970000"
                          className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
                        />
                      </div>
                      <div>
                        <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                          Harga Tetap WNA (Rp, opsional)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={ruleFixedWNA}
                          onChange={(e) => setRuleFixedWNA(e.target.value)}
                          placeholder="Kosong = skalakan rasio WNI"
                          className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
                        />
                      </div>
                    </>
                  ) : (
                    <div className="sm:col-span-2">
                      <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                        Persentase Kenaikan (%) dari Harga Normal WNI & WNA
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        step="0.5"
                        value={rulePct}
                        onChange={(e) => setRulePct(e.target.value)}
                        placeholder="Contoh: 15 atau 20"
                        className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
                      />
                    </div>
                  )}

                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ruleActive}
                        onChange={(e) => setRuleActive(e.target.checked)}
                        className="h-4 w-4 accent-[#315B4F]"
                      />
                      Aturan Aktif
                    </label>
                    <button
                      type="submit"
                      disabled={savingRule}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingRule ? 'Menyimpan...' : editingRuleId ? 'Simpan Perubahan' : 'Tambahkan Aturan'}
                    </button>
                  </div>
                </div>
              </form>

              {/* Rules List */}
              <div className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold">Daftar Aturan Harga Musiman ({rules.length})</h3>
                  <span className={`text-[11px] ${mutedCls}`}>
                    Prioritas: 1. Khusus Tanggal → 2. Peak → 3. High → 4. Normal (tanpa tumpuk)
                  </span>
                </div>

                {rules.length === 0 ? (
                  <div className={`rounded-xl border border-dashed p-6 text-center text-xs ${mutedCls}`}>
                    Belum ada aturan harga musiman untuk produk ini. Harga normal produk akan selalu digunakan.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {rules.map((r) => {
                      const sStyle = getSeasonStyle(r.seasonType, isDark);
                      return (
                        <div
                          key={r.id}
                          className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${subCardCls} ${
                            !r.isActive ? 'opacity-60' : ''
                          }`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${sStyle.cls}`}>
                                {sStyle.label}
                              </span>
                              <span className="text-xs font-bold truncate">{r.name}</span>
                              {!r.isActive && (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-neutral-500/20 text-neutral-400">
                                  Nonaktif
                                </span>
                              )}
                            </div>
                            <div className={`text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1 ${mutedCls}`}>
                              <span>
                                Periode: <strong className={isDark ? 'text-neutral-200' : 'text-neutral-800'}>{r.startDate}</strong> s/d{' '}
                                <strong className={isDark ? 'text-neutral-200' : 'text-neutral-800'}>{r.endDate}</strong>
                              </span>
                              <span>
                                {r.adjustmentMode === 'percentage_increase' ? (
                                  <>Kenaikan: <strong>+{r.percentageIncrease}%</strong></>
                                ) : (
                                  <>
                                    WNI: <strong>{formatIDR(r.fixedPriceWNI)}</strong>
                                    {r.fixedPriceWNA ? ` · WNA: ${formatIDR(r.fixedPriceWNA)}` : ''}
                                  </>
                                )}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleToggleRuleActive(r)}
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                r.isActive
                                  ? isDark
                                    ? 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                                    : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                  : isDark
                                    ? 'border-neutral-700 text-neutral-400 hover:bg-neutral-800'
                                    : 'border-neutral-300 text-neutral-600 hover:bg-neutral-100'
                              }`}
                            >
                              {r.isActive ? 'Aktif' : 'Nonaktif'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleEditRuleClick(r)}
                              className={`p-1.5 rounded-lg border cursor-pointer ${
                                isDark ? 'border-neutral-700 hover:bg-neutral-800' : 'border-neutral-200 hover:bg-white'
                              }`}
                              title="Edit aturan"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRule(r)}
                              className={`p-1.5 rounded-lg border cursor-pointer ${
                                isDark
                                  ? 'border-rose-500/30 text-rose-400 hover:bg-rose-500/10'
                                  : 'border-rose-200 text-rose-600 hover:bg-rose-50'
                              }`}
                              title="Hapus aturan"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Monthly Effective Price Calendar Preview */}
            <div className="xl:col-span-5">
              <div className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold flex items-center gap-2">
                      <DollarSign className="h-4 w-4 text-[#D6B16D]" />
                      Pratinjau Kalender Harga
                    </h3>
                    <p className={`text-[11px] ${mutedCls}`}>
                      Harga final WNI per tanggal sesuai urutan prioritas.
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setCalYear(2026);
                        setCalMonth(12);
                      }}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        calYear === 2026 && calMonth === 12
                          ? 'bg-[#315B4F] text-white border-[#315B4F]'
                          : isDark
                            ? 'border-neutral-700 text-neutral-300'
                            : 'border-neutral-200 text-neutral-600'
                      }`}
                    >
                      Des 2026
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCalYear(2027);
                        setCalMonth(1);
                      }}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        calYear === 2027 && calMonth === 1
                          ? 'bg-[#315B4F] text-white border-[#315B4F]'
                          : isDark
                            ? 'border-neutral-700 text-neutral-300'
                            : 'border-neutral-200 text-neutral-600'
                      }`}
                    >
                      Jan 2027
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => navigateMonth(-1)}
                    className={`p-1.5 rounded-lg border cursor-pointer ${isDark ? 'border-neutral-700 hover:bg-neutral-800' : 'border-neutral-200 hover:bg-neutral-50'}`}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="text-xs font-bold">
                    {MONTH_NAMES_ID[calMonth - 1]} {calYear}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigateMonth(1)}
                    className={`p-1.5 rounded-lg border cursor-pointer ${isDark ? 'border-neutral-700 hover:bg-neutral-800' : 'border-neutral-200 hover:bg-neutral-50'}`}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center">
                  {WEEKDAY_LABELS.map((w) => (
                    <div key={w} className={`text-[10px] font-bold py-1 ${mutedCls}`}>
                      {w}
                    </div>
                  ))}
                  {Array.from({ length: leadingEmptyDays }).map((_, i) => (
                    <div key={`e-${i}`} className="h-14" />
                  ))}
                  {calendarDays.map((day) => {
                    const sStyle = getSeasonStyle(day.seasonType, isDark);
                    const dayNum = Number(day.date.split('-')[2]);
                    return (
                      <button
                        key={day.date}
                        type="button"
                        onClick={() => {
                          setSelectedDate(day.date);
                          setActiveTab('calendar');
                        }}
                        title={`${day.date} — ${day.seasonLabel}: ${formatIDR(day.effectivePriceWNI)}`}
                        className={`h-14 rounded-xl border p-1 flex flex-col items-center justify-between transition-all cursor-pointer ${sStyle.cls}`}
                      >
                        <span className="text-[11px] font-bold">{dayNum}</span>
                        <span className="text-[10px] font-bold tabular-nums leading-tight">
                          {formatCompactIDR(day.effectivePriceWNI)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap gap-2 pt-2 text-[10px] font-semibold">
                  <span className={`px-2 py-0.5 rounded border ${getSeasonStyle('normal', isDark).cls}`}>Normal</span>
                  <span className={`px-2 py-0.5 rounded border ${getSeasonStyle('high_season', isDark).cls}`}>High Season</span>
                  <span className={`px-2 py-0.5 rounded border ${getSeasonStyle('peak_season', isDark).cls}`}>Peak Season</span>
                  <span className={`px-2 py-0.5 rounded border ${getSeasonStyle('custom_date', isDark).cls}`}>Harga Khusus</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 2: KALENDER BOOKING (AVAILABILITY & QUOTA MANAGEMENT)
      ===================================================================== */}
      {selectedProduct && activeTab === 'calendar' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left 8 cols: Full Monthly Availability Calendar */}
          <div className="xl:col-span-8 space-y-4">
            <div className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigateMonth(-1)}
                    className={`p-2 rounded-xl border cursor-pointer ${isDark ? 'border-neutral-700 hover:bg-neutral-800' : 'border-neutral-200 hover:bg-neutral-50'}`}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <h3 className="text-sm font-bold min-w-[140px] text-center">
                    {MONTH_NAMES_ID[calMonth - 1]} {calYear}
                  </h3>
                  <button
                    type="button"
                    onClick={() => navigateMonth(1)}
                    className={`p-2 rounded-xl border cursor-pointer ${isDark ? 'border-neutral-700 hover:bg-neutral-800' : 'border-neutral-200 hover:bg-neutral-50'}`}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCalYear(2026);
                      setCalMonth(12);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      isDark ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800' : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50'
                    }`}
                  >
                    Des 2026
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCalYear(2027);
                      setCalMonth(1);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      isDark ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800' : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50'
                    }`}
                  >
                    Jan 2027
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold cursor-pointer"
                  >
                    <CalendarDays className="h-3.5 w-3.5" />
                    Atur Kuota Massal
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReconcile('month')}
                    disabled={reconciling}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                      isDark
                        ? 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                        : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
                    }`}
                    title="Sinkronkan ulang kuota bulan ini berdasarkan booking & hold aktif"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${reconciling ? 'animate-spin' : ''}`} />
                    Rekonsiliasi
                  </button>
                </div>
              </div>

              {/* Status Legend */}
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className={`px-2 py-0.5 rounded-md border font-semibold ${getStatusBadge('available', isDark).cls}`}>
                  Available
                </span>
                <span className={`px-2 py-0.5 rounded-md border font-semibold ${getStatusBadge('limited', isDark).cls}`}>
                  Limited
                </span>
                <span className={`px-2 py-0.5 rounded-md border font-semibold ${getStatusBadge('sold_out', isDark).cls}`}>
                  Sold Out
                </span>
                <span className={`px-2 py-0.5 rounded-md border font-semibold ${getStatusBadge('closed', isDark).cls}`}>
                  Closed
                </span>
                <span className={`ml-auto text-[11px] ${mutedCls}`}>
                  Unit: <strong>{cfgQuotaUnit === 'per_participant' ? 'Per Peserta (Pax)' : 'Per Booking'}</strong>
                </span>
              </div>

              {/* Grid */}
              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAY_LABELS.map((w) => (
                  <div key={w} className={`text-center text-[11px] font-bold py-1 ${mutedCls}`}>
                    {w}
                  </div>
                ))}

                {Array.from({ length: leadingEmptyDays }).map((_, i) => (
                  <div key={`pad-${i}`} className="min-h-[92px]" />
                ))}

                {calendarDays.map((day) => {
                  const isSelected = day.date === selectedDate;
                  const badge = getStatusBadge(day.status, isDark);
                  const dayNum = Number(day.date.split('-')[2]);
                  const hasQuota = day.capacity !== null && day.capacity !== undefined;

                  return (
                    <button
                      key={day.date}
                      type="button"
                      onClick={() => setSelectedDate(day.date)}
                      className={`min-h-[94px] rounded-xl border p-2 text-left flex flex-col justify-between transition-all cursor-pointer ${
                        isSelected
                          ? 'ring-2 ring-[#315B4F] border-[#315B4F]'
                          : isDark
                            ? 'border-neutral-800 hover:border-neutral-600'
                            : 'border-neutral-200 hover:border-[#315B4F]/50'
                      } ${
                        day.status === 'closed'
                          ? isDark
                            ? 'bg-neutral-900/70 opacity-75'
                            : 'bg-neutral-100/80'
                          : day.status === 'sold_out'
                            ? isDark
                              ? 'bg-rose-950/20'
                              : 'bg-rose-50/50'
                            : isDark
                              ? 'bg-neutral-900'
                              : 'bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold tabular-nums">{dayNum}</span>
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border leading-none ${badge.cls}`}>
                          {day.status === 'sold_out'
                            ? 'Full'
                            : day.status === 'closed'
                              ? 'Closed'
                              : day.status === 'limited'
                                ? 'Limit'
                                : 'Open'}
                        </span>
                      </div>

                      <div className="space-y-0.5 my-1">
                        <div className="text-[10px] font-bold tabular-nums truncate text-[#315B4F] dark:text-[#D6B16D]">
                          {formatCompactIDR(day.effectivePriceWNI)}
                        </div>
                        {day.seasonType !== 'normal' && (
                          <div className={`text-[9px] font-semibold truncate ${mutedCls}`}>
                            {day.seasonType === 'peak_season'
                              ? 'Peak'
                              : day.seasonType === 'high_season'
                                ? 'High'
                                : 'Khusus'}
                          </div>
                        )}
                      </div>

                      <div className={`text-[10px] tabular-nums flex items-center justify-between border-t pt-1 ${isDark ? 'border-neutral-800 text-neutral-300' : 'border-neutral-100 text-neutral-600'}`}>
                        {hasQuota ? (
                          <>
                            <span title="Terbooking / Kuota">
                              {day.bookedQuantity}
                              {day.heldQuantity > 0 ? `+${day.heldQuantity}h` : ''}/{day.capacity}
                            </span>
                            <span className="font-bold">
                              {day.isClosed ? '0' : `${day.remainingSlots} sisa`}
                            </span>
                          </>
                        ) : (
                          <span className={mutedCls}>Tanpa batas</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right 4 cols: Selected Date Inspector & Bookings List */}
          <div className="xl:col-span-4 space-y-4">
            {selectedDayItem && (
              <div className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className={`text-[11px] font-semibold uppercase tracking-wider ${mutedCls}`}>
                      Detail Tanggal (WIB)
                    </p>
                    <h3 className="text-base font-bold tabular-nums">{selectedDayItem.date}</h3>
                  </div>
                  <span
                    className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${
                      getStatusBadge(selectedDayItem.status, isDark).cls
                    }`}
                  >
                    {getStatusBadge(selectedDayItem.status, isDark).label}
                  </span>
                </div>

                {/* Live Quota Breakdown Metrics */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className={`rounded-xl border p-3 ${subCardCls}`}>
                    <div className={`text-[10px] font-semibold ${mutedCls}`}>Kuota Maksimum</div>
                    <div className="text-base font-bold tabular-nums">
                      {selectedDayItem.capacity !== null ? selectedDayItem.capacity : '∞'}
                    </div>
                  </div>
                  <div className={`rounded-xl border p-3 ${subCardCls}`}>
                    <div className={`text-[10px] font-semibold ${mutedCls}`}>Sisa Kuota</div>
                    <div className="text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {selectedDayItem.remainingSlots !== null ? selectedDayItem.remainingSlots : '∞'}
                    </div>
                  </div>
                  <div className={`rounded-xl border p-3 ${subCardCls}`}>
                    <div className={`text-[10px] font-semibold ${mutedCls}`}>Terbooking (Paid/Conf)</div>
                    <div className="text-base font-bold tabular-nums">{selectedDayItem.bookedQuantity}</div>
                  </div>
                  <div className={`rounded-xl border p-3 ${subCardCls}`}>
                    <div className={`text-[10px] font-semibold flex items-center gap-1 ${mutedCls}`}>
                      <Clock className="h-3 w-3 text-amber-500" />
                      Hold 15 Menit
                    </div>
                    <div className="text-base font-bold tabular-nums text-amber-600 dark:text-amber-400">
                      {selectedDayItem.heldQuantity}
                    </div>
                  </div>
                </div>

                {/* Resolved Effective Price Box */}
                <div className={`rounded-xl border p-3.5 space-y-1 ${subCardCls}`}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={mutedCls}>Harga Efektif Tanggal Ini</span>
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${getSeasonStyle(selectedDayItem.seasonType, isDark).cls}`}>
                      {selectedDayItem.seasonLabel}
                    </span>
                  </div>
                  <div className="text-sm font-bold tabular-nums">
                    WNI: {formatIDR(selectedDayItem.effectivePriceWNI)}
                  </div>
                  {selectedDayItem.effectivePriceWNA > 0 && (
                    <div className={`text-xs font-semibold tabular-nums ${mutedCls}`}>
                      WNA: {formatIDR(selectedDayItem.effectivePriceWNA)}
                    </div>
                  )}
                </div>

                {/* Quota Guard Warning Dialog (when lowering below used slots) */}
                {quotaGuardWarning && (
                  <div className={`rounded-xl border p-3.5 space-y-2.5 ${isDark ? 'bg-amber-500/10 border-amber-500/40 text-amber-200' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
                    <div className="flex items-start gap-2 text-xs">
                      <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-bold">Peringatan Penurunan Kuota</p>
                        <p>{quotaGuardWarning.message}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveDateInventory(true)}
                        disabled={savingDateInv}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Ya, Tetap Turunkan Kuota
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuotaGuardWarning(null)}
                        className="px-3 py-1.5 rounded-lg border border-amber-400 text-xs font-semibold cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                )}

                {/* Edit Quota & Custom Date Price Form */}
                <div className="space-y-3 pt-1">
                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Atur Kuota Maksimum ({cfgQuotaUnit === 'per_participant' ? 'Pax' : 'Booking'})
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      value={dateCapInput}
                      onChange={(e) => setDateCapInput(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-bold tabular-nums outline-none ${inputCls}`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                        Harga Khusus WNI (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={dateCustomWNI}
                        onChange={(e) => setDateCustomWNI(e.target.value)}
                        placeholder="Ikuti aturan musim"
                        className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                        Harga Khusus WNA (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={dateCustomWNA}
                        onChange={(e) => setDateCustomWNA(e.target.value)}
                        placeholder="Opsional"
                        className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums outline-none ${inputCls}`}
                      />
                    </div>
                  </div>

                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Catatan Harga Khusus (Opsional)
                    </label>
                    <input
                      type="text"
                      value={dateCustomNote}
                      onChange={(e) => setDateCustomNote(e.target.value)}
                      placeholder="Contoh: Promo Akhir Tahun / Event Lokal"
                      className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${inputCls}`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleSaveDateInventory(false)}
                      disabled={savingDateInv}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingDateInv ? 'Menyimpan...' : 'Simpan Tanggal'}
                    </button>
                    <button
                      type="button"
                      onClick={handleQuickToggleClosed}
                      disabled={savingDateInv}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                        selectedDayItem.isClosed
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                          : isDark
                            ? 'border-rose-500/40 text-rose-300 hover:bg-rose-500/10'
                            : 'border-rose-200 text-rose-700 hover:bg-rose-50'
                      }`}
                    >
                      {selectedDayItem.isClosed ? (
                        <>
                          <Unlock className="h-3.5 w-3.5" />
                          Buka Tanggal
                        </>
                      ) : (
                        <>
                          <Lock className="h-3.5 w-3.5" />
                          Tutup Tanggal
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Bookings List on Selected Date */}
                <div className={`pt-4 border-t ${isDark ? 'border-neutral-800' : 'border-neutral-200/80'} space-y-2.5`}>
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5 text-[#315B4F]" />
                      Booking pada {selectedDayItem.date} ({dateBookings.length})
                    </h4>
                    <button
                      type="button"
                      onClick={() => handleReconcile('single')}
                      disabled={reconciling}
                      className={`text-[11px] font-semibold underline cursor-pointer ${mutedCls}`}
                    >
                      Rekonsiliasi
                    </button>
                  </div>

                  {loadingDateBookings ? (
                    <p className={`text-xs ${mutedCls}`}>Memuat daftar booking...</p>
                  ) : dateBookings.length === 0 ? (
                    <div className={`rounded-xl border border-dashed p-4 text-center text-xs ${mutedCls}`}>
                      Belum ada booking atau reservasi sementara pada tanggal ini.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {dateBookings.map((bk) => (
                        <div
                          key={bk.id}
                          onClick={() => onSelectBookingCode && onSelectBookingCode(bk.bookingCode)}
                          className={`rounded-xl border p-3 text-xs space-y-1 transition-colors ${subCardCls} ${
                            onSelectBookingCode ? 'cursor-pointer hover:border-[#315B4F]' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold truncate">{bk.customerName}</span>
                            <span className="text-[10px] font-mono font-bold text-[#315B4F] dark:text-[#D6B16D]">
                              {bk.bookingCode}
                            </span>
                          </div>
                          <div className={`flex flex-wrap items-center justify-between gap-1 text-[11px] ${mutedCls}`}>
                            <span>{bk.participantsCount} pax · {formatIDR(bk.paymentAmount || bk.totalPrice)}</span>
                            <span className="font-semibold">
                              {bk.paymentStatus} / {bk.status}
                            </span>
                          </div>
                          {bk.holdStatus === 'active' && bk.holdExpiresAt && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              Hold aktif hingga {new Date(bk.holdExpiresAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          BULK DATE QUOTA MODAL
      ===================================================================== */}
      {bulkOpen && selectedProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-950/60 backdrop-blur-xs">
          <div className={`w-full max-w-lg rounded-2xl border shadow-2xl p-6 space-y-4 ${cardCls}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Atur Kuota Beberapa Tanggal Sekaligus</h3>
              <button type="button" onClick={() => setBulkOpen(false)} className="cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleBulkSave} className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBulkMode('dates')}
                  className={`py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                    bulkMode === 'dates'
                      ? 'bg-[#315B4F] text-white border-[#315B4F]'
                      : isDark
                        ? 'border-neutral-700 text-neutral-300'
                        : 'border-neutral-200 text-neutral-600'
                  }`}
                >
                  Daftar Tanggal Tertentu
                </button>
                <button
                  type="button"
                  onClick={() => setBulkMode('range')}
                  className={`py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                    bulkMode === 'range'
                      ? 'bg-[#315B4F] text-white border-[#315B4F]'
                      : isDark
                        ? 'border-neutral-700 text-neutral-300'
                        : 'border-neutral-200 text-neutral-600'
                  }`}
                >
                  Rentang Tanggal
                </button>
              </div>

              {bulkMode === 'dates' ? (
                <div>
                  <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                    Daftar Tanggal (YYYY-MM-DD, pisahkan dengan koma)
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={bulkDatesText}
                    onChange={(e) => setBulkDatesText(e.target.value)}
                    placeholder="2026-12-24, 2026-12-25, 2026-12-26, 2026-12-31"
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-mono outline-none ${inputCls}`}
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Dari Tanggal
                    </label>
                    <input
                      type="date"
                      required
                      value={bulkStartDate}
                      onChange={(e) => setBulkStartDate(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                      Sampai Tanggal
                    </label>
                    <input
                      type="date"
                      required
                      value={bulkEndDate}
                      onChange={(e) => setBulkEndDate(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                    Kuota Maksimum
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    required
                    value={bulkCapacity}
                    onChange={(e) => setBulkCapacity(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-bold tabular-nums outline-none ${inputCls}`}
                  />
                </div>
                <div>
                  <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                    Status Tanggal
                  </label>
                  <select
                    value={bulkIsClosed}
                    onChange={(e) => setBulkIsClosed(e.target.value as any)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                  >
                    <option value="open">Buka (Available)</option>
                    <option value="closed">Tutup (Closed)</option>
                    <option value="unchanged">Jangan Ubah Status</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                    Harga Khusus WNI (Opsional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={bulkCustomWNI}
                    onChange={(e) => setBulkCustomWNI(e.target.value)}
                    placeholder="Kosong = ikut aturan"
                    className={`w-full px-3 py-2 rounded-xl border text-xs tabular-nums outline-none ${inputCls}`}
                  />
                </div>
                <div>
                  <label className={`block text-[11px] font-semibold mb-1 ${mutedCls}`}>
                    Harga Khusus WNA (Opsional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={bulkCustomWNA}
                    onChange={(e) => setBulkCustomWNA(e.target.value)}
                    placeholder="Kosong = ikut aturan"
                    className={`w-full px-3 py-2 rounded-xl border text-xs tabular-nums outline-none ${inputCls}`}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  className={`px-4 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                    isDark ? 'border-neutral-700 text-neutral-300' : 'border-neutral-200 text-neutral-600'
                  }`}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingBulk}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {savingBulk ? 'Menyimpan...' : 'Terapkan ke Semua Tanggal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
