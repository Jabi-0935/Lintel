import type { ReactNode } from 'react';
import { Building2, Home, IndianRupee, Menu } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ThemeToggle } from '@/components/ThemeToggle';
import { cn } from '@/lib/utils';
import { LintelMark } from './DesktopShell';

const MOBILE_TABS = [
  { to: '/', label: 'Home', ariaLabel: 'Home overview', icon: Home, end: true },
  { to: '/properties', label: 'Flats', ariaLabel: 'Properties and flats', icon: Building2, end: false },
  { to: '/money', label: 'Ledger', ariaLabel: 'Money and ledger', icon: IndianRupee, end: false },
  { to: '/menu', label: 'Menu', ariaLabel: 'Settings and menu', icon: Menu, end: false },
] as const;

function getMobileContext(pathname: string): string {
  if (pathname === '/') return 'Morning ledger';
  if (pathname.startsWith('/properties') || pathname.startsWith('/units')) return 'Properties';
  if (pathname.startsWith('/tenants') || pathname.startsWith('/tenancies')) return 'Tenants';
  if (pathname.startsWith('/money') || pathname.startsWith('/bills')) return 'Ledger';
  if (pathname.startsWith('/documents')) return 'Documents';
  if (pathname.startsWith('/menu')) return 'Menu';
  return '';
}

export function MobileShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const context = getMobileContext(location.pathname);

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-toast focus:rounded-[4px] focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-text"
      >
        Skip to main content
      </a>

      <OfflineBanner />

      {/* Clean Limestone Mobile Top Bar */}
      <div
        role="region"
        aria-label="Lintel header"
        className="border-b border-border bg-bg px-4 py-2.5"
      >
        <div className="flex items-center justify-between gap-3">
          <NavLink
            to="/"
            className="flex items-center gap-2.5 rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-primary text-primary-text">
              <LintelMark size={16} />
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-base font-semibold tracking-tight text-text [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
                Lintel
              </span>
              {context && (
                <>
                  <span aria-hidden="true" className="text-border-strong">
                    /
                  </span>
                  <span className="text-xs font-medium text-text-muted">{context}</span>
                </>
              )}
            </div>
          </NavLink>

          <ThemeToggle
            variant="icon"
            className="h-9 w-9 rounded-[4px] border-border bg-surface"
          />
        </div>
      </div>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 bg-bg pb-[calc(80px+env(safe-area-inset-bottom))] focus:outline-none"
      >
        {children}
      </main>

      {/* Fixed 64px Bottom Tab Bar with 44px+ Touch Targets */}
      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-nav border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid h-16 grid-cols-4 px-2">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.end}
                aria-label={tab.ariaLabel}
                className={({ isActive }) =>
                  cn(
                    'relative flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-1 px-1 transition-colors duration-fast ease-standard',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset',
                    isActive
                      ? 'text-primary font-semibold'
                      : 'text-text-muted hover:text-text font-medium'
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-4 top-0 h-[2px] bg-primary"
                      />
                    )}
                    <Icon
                      className="h-5 w-5"
                      strokeWidth={isActive ? 2.1 : 1.75}
                      aria-hidden="true"
                    />
                    <span className="text-[11px] leading-none tracking-[0.01em]">{tab.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
