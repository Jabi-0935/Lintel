import type { ReactNode } from 'react';
import {
  Building2,
  FileText,
  Home,
  IndianRupee,
  SlidersHorizontal,
  Users,
  Zap,
} from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Avatar } from '@/components/ui/Avatar';
import { useAuth } from '@/lib/auth';
import { FEATURE_DOCUMENTS } from '@/lib/features';
import { cn } from '@/lib/utils';

const ALL_DESKTOP_NAV = [
  { to: '/', label: 'Overview', icon: Home, end: true },
  { to: '/properties', label: 'Properties & Flats', icon: Building2, end: false },
  { to: '/tenants', label: 'Tenants', icon: Users, end: false },
  { to: '/money', label: 'Money & Ledger', icon: IndianRupee, end: false },
  { to: '/bills', label: 'Utility Bills', icon: Zap, end: false },
  { to: '/documents', label: 'Documents', icon: FileText, end: false },
] as const;

const DESKTOP_NAV = ALL_DESKTOP_NAV.filter(
  (item) => FEATURE_DOCUMENTS || item.to !== '/documents'
);

function getBreadcrumbLabel(pathname: string): string {
  if (pathname === '/') return 'Morning ledger';
  if (pathname.startsWith('/properties')) return 'Properties & flats';
  if (pathname.startsWith('/units')) return 'Flats';
  if (pathname.startsWith('/tenants')) return 'Tenants';
  if (pathname.startsWith('/tenancies')) return 'Tenancies';
  if (pathname.startsWith('/money')) return 'Money & ledger';
  if (pathname.startsWith('/bills')) return 'Utility bills';
  if (pathname.startsWith('/documents')) return 'Documents';
  if (pathname.startsWith('/menu')) return 'Settings & menu';
  return 'Workspace';
}

export function LintelMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="4" width="18" height="4" rx="1" fill="currentColor" />
      <rect x="5" y="10" width="4" height="10" rx="1" fill="currentColor" />
      <rect x="15" y="10" width="4" height="10" rx="1" fill="currentColor" />
    </svg>
  );
}

export function DesktopShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  const sectionLabel = getBreadcrumbLabel(location.pathname);

  return (
    <div className="flex min-h-dvh bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-toast focus:rounded-[4px] focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-text"
      >
        Skip to main content
      </a>

      {/* Slim 64px Contextual Icon Rail */}
      <aside
        aria-label="Sidebar"
        className="sticky top-0 flex h-dvh w-16 shrink-0 flex-col items-center justify-between border-r border-border bg-surface-muted py-6"
      >
        <div className="flex flex-col items-center gap-8">
          <NavLink
            to="/"
            end
            aria-label="Lintel Home"
            title="Lintel Home"
            className="flex h-10 w-10 items-center justify-center rounded-[4px] bg-primary text-primary-text transition-colors duration-fast ease-standard hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
          >
            <LintelMark size={20} />
          </NavLink>

          <nav aria-label="Primary navigation">
            <ul className="flex flex-col items-center gap-2">
              {DESKTOP_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      title={item.label}
                      aria-label={item.label}
                      className={({ isActive }) =>
                        cn(
                          'relative flex h-10 w-10 items-center justify-center rounded-[4px] transition-colors duration-fast ease-standard',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                          isActive
                            ? 'bg-primary-soft text-primary'
                            : 'text-text-muted hover:bg-surface hover:text-text'
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute -left-3 top-2 bottom-2 w-[3px] rounded-r-[2px] bg-primary"
                            />
                          )}
                          <Icon className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.1 : 1.75} aria-hidden="true" />
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>

        <div className="flex flex-col items-center gap-3">
          <ThemeToggle
            variant="icon"
            className="h-10 w-10 lg:h-10 lg:w-10 rounded-[4px] border-transparent bg-transparent hover:bg-surface"
          />

          <NavLink
            to="/menu"
            title="Settings & Menu"
            aria-label="Settings & Menu"
            className={({ isActive }) =>
              cn(
                'relative flex h-10 w-10 items-center justify-center rounded-[4px] transition-colors duration-fast ease-standard',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                isActive
                  ? 'bg-primary-soft text-primary'
                  : 'text-text-muted hover:bg-surface hover:text-text'
              )
            }
          >
            {({ isActive }) => (
              <>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute -left-3 top-2 bottom-2 w-[3px] rounded-r-[2px] bg-primary"
                  />
                )}
                <SlidersHorizontal
                  className="h-[18px] w-[18px]"
                  strokeWidth={isActive ? 2.1 : 1.75}
                  aria-hidden="true"
                />
              </>
            )}
          </NavLink>

          <NavLink
            to="/menu"
            title={user?.name ?? 'Owner'}
            aria-label="Account and settings"
            className="rounded-full p-0.5 transition-colors duration-fast hover:ring-2 hover:ring-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Avatar name={user?.name ?? 'Owner'} size="sm" />
          </NavLink>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col bg-bg">
        <OfflineBanner />

        {/* Clean Top Breadcrumb Bar */}
        <div
          role="region"
          aria-label="Workspace context"
          className="border-b border-border bg-bg px-8 py-3"
        >
          <div className="mx-auto flex max-w-[1160px] items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-sm">
              <NavLink
                to="/"
                className="font-semibold tracking-tight text-text transition-colors duration-fast hover:text-primary [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]"
              >
                Lintel
              </NavLink>
              <span aria-hidden="true" className="text-border-strong">
                /
              </span>
              <span className="text-text-muted">{sectionLabel}</span>
            </div>

            {user?.name && (
              <NavLink
                to="/menu"
                className="text-xs font-medium text-text-muted transition-colors duration-fast hover:text-text"
              >
                {user.name}
              </NavLink>
            )}
          </div>
        </div>

        <main id="main-content" tabIndex={-1} className="flex-1 bg-bg focus:outline-none">
          <div className="mx-auto w-full max-w-[1160px]">{children}</div>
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
    <div className={cn('grid grid-cols-1 gap-6 lg:grid-cols-12', className)}>
      <div className="lg:col-span-5 xl:col-span-4 min-w-0">{master}</div>
      <div className="lg:col-span-7 xl:col-span-8 min-w-0">{detail}</div>
    </div>
  );
}
