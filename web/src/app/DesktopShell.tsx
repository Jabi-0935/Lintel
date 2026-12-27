import { useState, type ReactNode } from 'react';
import {
  Building2,
  FileText,
  Home,
  IndianRupee,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Users,
  Zap,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Avatar } from '@/components/ui/Avatar';
import { useAuth } from '@/lib/auth';
import { FEATURE_DOCUMENTS } from '@/lib/features';
import { cn } from '@/lib/utils';

const ALL_DESKTOP_NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/properties', label: 'Properties & Flats', icon: Building2, end: false },
  { to: '/tenants', label: 'Tenants', icon: Users, end: false },
  { to: '/money', label: 'Money & Ledger', icon: IndianRupee, end: false },
  { to: '/bills', label: 'Utility Bills', icon: Zap, end: false },
  { to: '/documents', label: 'Documents', icon: FileText, end: false },
  { to: '/menu', label: 'Settings & Menu', icon: Menu, end: false },
] as const;

const DESKTOP_NAV = ALL_DESKTOP_NAV.filter(
  (item) => FEATURE_DOCUMENTS || item.to !== '/documents'
);

export function DesktopShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const { user } = useAuth();

  return (
    <div className="flex min-h-dvh bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-toast focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-text focus:shadow-lg"
      >
        Skip to main content
      </a>
      <aside
        aria-label="Sidebar"
        className={cn(
          'sticky top-0 flex h-dvh flex-col border-r border-border bg-surface transition-all duration-normal ease-standard shrink-0',
          collapsed ? 'w-[72px]' : 'w-[248px]'
        )}
      >
        <div className="flex h-[72px] items-center justify-between gap-2 px-4 border-b border-border/60">
          <NavLink
            to="/"
            className="flex items-center gap-2.5 min-w-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <img src="/mark.svg" alt="" className="h-8 w-8 rounded-lg shrink-0" />
            {!collapsed && (
              <span className="text-lg font-bold tracking-tight text-text truncate">House</span>
            )}
          </NavLink>
          <button
            type="button"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
            className="flex h-9 w-9 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {DESKTOP_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-[44px] items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
                    collapsed && 'justify-center px-2',
                    isActive
                      ? 'bg-primary-soft text-primary-soft-text font-semibold'
                      : 'text-text-muted hover:bg-surface-muted hover:text-text font-medium'
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-border p-3">
          <div
            className={cn(
              'flex items-center gap-2.5',
              collapsed ? 'flex-col justify-center' : 'justify-between'
            )}
          >
            <NavLink
              to="/menu"
              aria-label="Account and settings"
              className="flex min-w-0 items-center gap-2.5 rounded-md p-1 hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Avatar name={user?.name ?? 'Owner'} size="sm" />
              {!collapsed && (
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text truncate">
                    {user?.name ?? 'Owner'}
                  </p>
                  <p className="text-[11px] text-text-muted truncate">Owner</p>
                </div>
              )}
            </NavLink>
            <ThemeToggle variant="icon" />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <OfflineBanner />
        <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * Reusable master-detail layout container for desktop Wave 2+ screens.
 */
export function MasterDetailLayout({
  master,
  detail,
  className,
}: {
  master: ReactNode;
  detail: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('grid grid-cols-1 gap-5 lg:grid-cols-12', className)}>
      <div className="lg:col-span-5 xl:col-span-4 min-w-0">{master}</div>
      <div className="lg:col-span-7 xl:col-span-8 min-w-0">{detail}</div>
    </div>
  );
}
