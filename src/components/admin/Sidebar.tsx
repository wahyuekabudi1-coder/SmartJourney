import React from 'react';
import {
  LayoutDashboard,
  ClipboardList,
  CalendarDays,
  Layers,
  Users,
  DollarSign,
  BarChart3,
  Sparkles,
  Settings,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Globe,
  FileText,
  Compass,
  Plane,
  MapPin,
  Truck,
  CreditCard,
  Receipt,
  TrendingUp,
  Tag,
  Clock,
  UserCheck,
  Lock,
  Building2,
  X,
  Plus
} from 'lucide-react';
import { checkModulePermission, checkSubItemPermission } from '../../utils/rbac';

export type AdminModule =
  | 'dashboard'
  | 'orders'
  | 'operations'
  | 'services'
  | 'pricing-availability'
  | 'customers'
  | 'finance'
  | 'analytics'
  | 'marketing'
  | 'settings'
  | 'account';

export type AdminTab = AdminModule | string;

export interface NavGroupItem {
  id: AdminModule;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  count?: number;
  subItems?: {
    id: string;
    label: string;
    icon?: React.ComponentType<{ className?: string }>;
    count?: number;
    group?: string;
  }[];
}

interface SidebarProps {
  activeModule: AdminModule;
  setActiveModule: (module: AdminModule) => void;
  activeSubItem?: string;
  setActiveSubItem?: (subItem: string) => void;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onQuickCreateService?: () => void;
  pendingConfirmationCount: number;
  pendingPaymentCount?: number;
  onExit: () => void;
  role?: string;
  isDark?: boolean;
  // Backward compatibility props
  activeTab?: any;
  setActiveTab?: (tab: any) => void;
  pendingBookingsCount?: number;
}

export default function Sidebar({
  activeModule,
  setActiveModule,
  activeSubItem,
  setActiveSubItem,
  collapsed,
  setCollapsed,
  mobileOpen = false,
  onCloseMobile,
  onQuickCreateService,
  pendingConfirmationCount,
  pendingPaymentCount = 0,
  onExit,
  role = 'Super Administrator',
  isDark = false,
  activeTab,
  setActiveTab,
  pendingBookingsCount
}: SidebarProps) {
  const currentModule = activeModule || (activeTab as AdminModule) || 'dashboard';
  const effectivePendingCount = pendingConfirmationCount ?? pendingBookingsCount ?? 0;

  const handleSelectModule = (mod: AdminModule) => {
    if (setActiveModule) setActiveModule(mod);
    if (setActiveTab) setActiveTab(mod);
  };

  const navSections: { label: string; items: NavGroupItem[] }[] = [
    {
      label: 'Utama',
      items: [
        {
          id: 'dashboard',
          label: 'Ringkasan',
          icon: LayoutDashboard
        },
        {
          id: 'orders',
          label: 'Booking & Pesanan',
          icon: ClipboardList,
          count: effectivePendingCount > 0 ? effectivePendingCount : undefined,
          subItems: [
            { id: 'all', label: 'Semua Pesanan' },
            { id: 'pending_payment', label: 'Menunggu Bayar', count: pendingPaymentCount > 0 ? pendingPaymentCount : undefined },
            { id: 'pending_confirmation', label: 'Perlu Konfirmasi', count: effectivePendingCount > 0 ? effectivePendingCount : undefined },
            { id: 'confirmed', label: 'Terkonfirmasi' },
            { id: 'completed', label: 'Selesai' },
            { id: 'cancelled', label: 'Dibatalkan' }
          ]
        },
        {
          id: 'services',
          label: 'Kelola Servis & Harga',
          icon: Layers,
          subItems: [
            { id: 'private-tour', label: 'Private Tour', icon: Compass, group: 'Wisata' },
            { id: 'open-trip', label: 'Open Trip / Share Tour', icon: Users, group: 'Wisata' },
            { id: 'event-gathering', label: 'Event & Gathering', icon: Building2, group: 'Wisata' },
            { id: 'airport', label: 'Airport Transfer', icon: Plane, group: 'Transportasi' },
            { id: 'taxi', label: 'Taxi Service', icon: MapPin, group: 'Transportasi' },
            { id: 'rental', label: 'Car Rental', icon: Truck, group: 'Transportasi' }
          ]
        },
        {
          id: 'pricing-availability',
          label: 'Harga & Ketersediaan',
          icon: CalendarDays,
          subItems: [
            { id: 'seasonal', label: 'Harga Musiman', icon: Tag },
            { id: 'calendar', label: 'Kalender Booking', icon: CalendarDays }
          ]
        }
      ]
    },
    {
      label: 'Operasional & Pelanggan',
      items: [
        {
          id: 'operations',
          label: 'Operasional',
          icon: CalendarDays,
          subItems: [
            { id: 'calendar', label: 'Kalender', icon: CalendarDays },
            { id: 'departures', label: 'Keberangkatan', icon: Clock },
            { id: 'manifest', label: 'Manifes', icon: FileText },
            { id: 'assignment', label: 'Penugasan', icon: UserCheck }
          ]
        },
        {
          id: 'customers',
          label: 'Pelanggan & Ulasan',
          icon: Users,
          subItems: [
            { id: 'list', label: 'Daftar Pelanggan' },
            { id: 'reviews', label: 'Ulasan & Rating' }
          ]
        }
      ]
    },
    {
      label: 'Keuangan & Promosi',
      items: [
        {
          id: 'finance',
          label: 'Keuangan',
          icon: DollarSign,
          subItems: [
            { id: 'payments', label: 'Pembayaran', icon: CreditCard },
            { id: 'invoices', label: 'Invoice', icon: Receipt },
            { id: 'revenue', label: 'Pendapatan', icon: TrendingUp },
            { id: 'reports', label: 'Laporan', icon: FileText }
          ]
        },
        {
          id: 'analytics',
          label: 'Analitik',
          icon: BarChart3
        },
        {
          id: 'marketing',
          label: 'Promosi & Konten',
          icon: Sparkles,
          subItems: [
            { id: 'promo', label: 'Kode Promo', icon: Tag },
            { id: 'content', label: 'Konten Website', icon: Globe }
          ]
        }
      ]
    },
    {
      label: 'Sistem',
      items: [
        {
          id: 'settings',
          label: 'Pengaturan',
          icon: Settings,
          subItems: [
            { id: 'general', label: 'Umum & Kuota' },
            { id: 'rbac', label: 'Peran & Staf' },
            { id: 'account', label: 'Akun & Keamanan' }
          ]
        }
      ]
    }
  ];

  const renderSidebarInner = (isMobileDrawer: boolean) => {
    const isCollapsed = isMobileDrawer ? false : collapsed;
    const canManageTours = checkModulePermission('services', role || 'Super Administrator');

    return (
      <div className="flex flex-col h-full justify-between">
        <div className="flex-grow overflow-y-auto no-scrollbar py-5 px-3.5 space-y-5">
          {/* Brand Header */}
          <div className={`flex items-center justify-between pb-4 border-b ${isDark ? 'border-neutral-800' : 'border-neutral-200/80'}`}>
            {!isCollapsed ? (
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-[#315B4F] flex items-center justify-center text-[#D6B16D] shrink-0">
                  <Compass className="h-5 w-5" />
                </div>
                <div className="min-w-0 text-left">
                  <h1 className={`text-sm font-bold tracking-tight truncate ${isDark ? 'text-white' : 'text-neutral-900'}`}>
                    Smart Journey
                  </h1>
                  <p className={`text-[11px] truncate ${isDark ? 'text-neutral-400' : 'text-neutral-500'}`}>
                    Admin Dashboard
                  </p>
                </div>
              </div>
            ) : (
              <div className="h-9 w-9 rounded-xl bg-[#315B4F] flex items-center justify-center text-[#D6B16D] mx-auto">
                <Compass className="h-5 w-5" />
              </div>
            )}

            {isMobileDrawer ? (
              <button
                type="button"
                onClick={onCloseMobile}
                className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                  isDark
                    ? 'border-neutral-800 text-neutral-400 hover:text-white hover:bg-neutral-800'
                    : 'border-neutral-200 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100'
                }`}
                aria-label="Tutup menu"
              >
                <X className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCollapsed(!collapsed)}
                className={`hidden lg:flex p-1.5 rounded-lg border transition-colors cursor-pointer ${
                  isDark
                    ? 'border-neutral-800 text-neutral-400 hover:text-white hover:bg-neutral-800'
                    : 'border-neutral-200 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100'
                }`}
                title={collapsed ? 'Perluas Menu' : 'Ciutkan Menu'}
              >
                {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
              </button>
            )}
          </div>

          {/* Primary Quick Action */}
          {canManageTours && onQuickCreateService && (
            <button
              type="button"
              onClick={() => {
                onQuickCreateService();
                if (isMobileDrawer && onCloseMobile) onCloseMobile();
              }}
              className={`w-full flex items-center justify-center gap-2 rounded-xl bg-[#315B4F] hover:bg-[#274a40] text-white font-semibold transition-colors cursor-pointer ${
                isCollapsed ? 'p-2.5' : 'px-3.5 py-2.5 text-xs'
              }`}
              title="Buat Servis Baru"
            >
              <Plus className="h-4 w-4 shrink-0 text-[#D6B16D]" />
              {!isCollapsed && <span>Buat Servis Baru</span>}
            </button>
          )}

          {/* Navigation Sections */}
          <nav className="space-y-5 text-left" aria-label="Menu Admin">
            {navSections.map((section) => (
              <div key={section.label} className="space-y-1">
                {!isCollapsed && (
                  <p className={`text-[11px] font-semibold px-2.5 mb-1.5 ${isDark ? 'text-neutral-500' : 'text-neutral-400'}`}>
                    {section.label}
                  </p>
                )}

                <div className="space-y-0.5">
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = currentModule === item.id;
                    const hasSubItems = Boolean(item.subItems && item.subItems.length > 0);
                    const isPermitted =
                      checkModulePermission(item.id, role || 'Super Administrator') ||
                      (item.id === 'settings' &&
                        hasSubItems &&
                        (item.subItems?.some((s) => checkSubItemPermission(item.id, s.id, role || 'Super Administrator')) ?? false));

                    return (
                      <div key={item.id} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (!isPermitted) return;
                            handleSelectModule(item.id);
                            if (hasSubItems && item.subItems && setActiveSubItem) {
                              const firstPermitted =
                                item.subItems.find((sub) => checkSubItemPermission(item.id, sub.id, role || 'Super Administrator')) ||
                                item.subItems[0];
                              setActiveSubItem(firstPermitted.id);
                            }
                            if (isMobileDrawer && !hasSubItems && onCloseMobile) {
                              onCloseMobile();
                            }
                          }}
                          disabled={!isPermitted}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors group ${
                            !isPermitted
                              ? 'opacity-40 cursor-not-allowed text-neutral-400'
                              : isActive
                                ? isDark
                                  ? 'bg-[#315B4F] text-white font-semibold cursor-pointer'
                                  : 'bg-[#315B4F]/10 text-[#315B4F] font-semibold cursor-pointer'
                                : isDark
                                  ? 'text-neutral-300 hover:text-white hover:bg-neutral-800/70 cursor-pointer'
                                  : 'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100/80 cursor-pointer'
                          }`}
                          title={isCollapsed ? (isPermitted ? item.label : `${item.label} (Akses Terbatas)`) : undefined}
                        >
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              !isPermitted
                                ? 'text-neutral-400'
                                : isActive
                                  ? isDark
                                    ? 'text-[#D6B16D]'
                                    : 'text-[#315B4F]'
                                  : isDark
                                    ? 'text-neutral-400 group-hover:text-white'
                                    : 'text-neutral-400 group-hover:text-neutral-700'
                            }`}
                          />

                          {!isCollapsed && (
                            <div className="flex items-center justify-between flex-grow min-w-0">
                              <span className="truncate">{item.label}</span>
                              {!isPermitted ? (
                                <Lock className="h-3.5 w-3.5 text-neutral-400 shrink-0 ml-2" />
                              ) : item.count !== undefined && item.count > 0 ? (
                                <span
                                  className={`ml-2 text-xs font-semibold tabular-nums shrink-0 ${
                                    isActive
                                      ? isDark
                                        ? 'text-[#D6B16D]'
                                        : 'text-[#315B4F]'
                                      : 'text-amber-600'
                                  }`}
                                >
                                  {item.count}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </button>

                        {/* Expanded Sub-items */}
                        {!isCollapsed && isActive && hasSubItems && (
                          <div className={`ml-4 pl-3 border-l space-y-0.5 py-1 ${isDark ? 'border-neutral-800' : 'border-neutral-200'}`}>
                            {item.subItems?.map((sub, idx, arr) => {
                              const SubIcon = sub.icon;
                              const isSubActive = activeSubItem === sub.id;
                              const isSubPermitted = checkSubItemPermission(item.id, sub.id, role || 'Super Administrator');
                              const showGroupHeader = sub.group && (idx === 0 || arr[idx - 1]?.group !== sub.group);

                              return (
                                <React.Fragment key={sub.id}>
                                  {showGroupHeader && (
                                    <p
                                      className={`text-[10px] font-semibold uppercase tracking-wider px-2.5 pt-2 pb-1 ${
                                        idx > 0 ? (isDark ? 'border-t border-neutral-800 mt-1.5' : 'border-t border-neutral-100 mt-1.5') : ''
                                      } ${isDark ? 'text-neutral-500' : 'text-neutral-400'}`}
                                    >
                                      {sub.group}
                                    </p>
                                  )}
                                  <button
                                    type="button"
                                    disabled={!isSubPermitted}
                                    onClick={() => {
                                      if (!isSubPermitted) return;
                                      if (setActiveSubItem) setActiveSubItem(sub.id);
                                      if (isMobileDrawer && onCloseMobile) onCloseMobile();
                                    }}
                                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors text-left ${
                                      !isSubPermitted
                                        ? 'opacity-40 cursor-not-allowed text-neutral-400'
                                        : isSubActive
                                          ? isDark
                                            ? 'bg-neutral-800 text-white font-semibold cursor-pointer'
                                            : 'bg-neutral-100 text-[#315B4F] font-semibold cursor-pointer'
                                          : isDark
                                            ? 'text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800/50 cursor-pointer'
                                            : 'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 cursor-pointer'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2 truncate">
                                      {SubIcon && <SubIcon className="h-3.5 w-3.5 shrink-0 opacity-75" />}
                                      <span className="truncate">{sub.label}</span>
                                    </span>
                                    {!isSubPermitted ? (
                                      <Lock className="h-3 w-3 shrink-0 ml-1" />
                                    ) : sub.count !== undefined && sub.count > 0 ? (
                                      <span className="ml-2 text-[11px] font-semibold tabular-nums text-amber-600">
                                        {sub.count}
                                      </span>
                                    ) : null}
                                  </button>
                                </React.Fragment>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Footer Account & Exit */}
        <div className={`p-3.5 border-t space-y-2 ${isDark ? 'border-neutral-800 bg-neutral-900/80' : 'border-neutral-200/80 bg-neutral-50/70'}`}>
          {!isCollapsed && (
            <button
              type="button"
              onClick={() => {
                handleSelectModule('account');
                if (setActiveSubItem) setActiveSubItem('account');
                if (isMobileDrawer && onCloseMobile) onCloseMobile();
              }}
              className={`w-full flex items-center gap-2.5 p-2 rounded-xl transition-colors text-left cursor-pointer ${
                isDark ? 'hover:bg-neutral-800' : 'hover:bg-neutral-100'
              }`}
            >
              <div className="h-8 w-8 rounded-lg bg-[#315B4F] text-[#D6B16D] flex items-center justify-center font-bold text-xs shrink-0">
                SJ
              </div>
              <div className="min-w-0 flex-grow">
                <p className={`text-xs font-semibold truncate ${isDark ? 'text-neutral-100' : 'text-neutral-900'}`}>
                  Admin Smart Journey
                </p>
                <p className={`text-[11px] truncate ${isDark ? 'text-neutral-400' : 'text-neutral-500'}`}>
                  {role || 'Super Administrator'}
                </p>
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={onExit}
            className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
              isDark
                ? 'border-neutral-800 text-neutral-300 hover:bg-neutral-800 hover:text-white'
                : 'border-neutral-200 text-neutral-600 hover:bg-white hover:text-neutral-900'
            }`}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {!isCollapsed && <span>Lihat Website</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <aside
        className={`hidden lg:flex flex-col border-r sticky top-0 h-screen shrink-0 transition-all duration-200 z-30 ${
          isDark
            ? 'bg-neutral-900 border-neutral-800 text-neutral-100'
            : 'bg-white border-neutral-200/90 text-neutral-900'
        } ${collapsed ? 'w-[76px]' : 'w-64'}`}
      >
        {renderSidebarInner(false)}
      </aside>

      {/* Mobile & Tablet Slide-over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-neutral-950/50 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside
            className={`relative w-72 max-w-[85vw] h-full border-r shadow-xl z-10 flex flex-col ${
              isDark
                ? 'bg-neutral-900 border-neutral-800 text-neutral-100'
                : 'bg-white border-neutral-200 text-neutral-900'
            }`}
          >
            {renderSidebarInner(true)}
          </aside>
        </div>
      )}
    </>
  );
}
