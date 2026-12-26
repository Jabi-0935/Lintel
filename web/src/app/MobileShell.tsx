import type { ReactNode } from 'react';
import { Building2, Home, IndianRupee, Menu } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { OfflineBanner } from '@/components/OfflineBanner';
import { cn } from '@/lib/utils';

const MOBILE_TABS = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/properties', label: 'Properties', icon: Building2, end: false },
  { to: '/money', label: 'Money', icon: IndianRupee, end: false },
  { to: '/menu', label: 'Menu', icon: Menu, end: false },
] as const;

export function MobileShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-toast focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-text focus:shadow-lg"
      >
        Skip to main content
      </a>
      <OfflineBanner />
      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 pb-[calc(80px+env(safe-area-inset-bottom))] focus:outline-none"
      >
        {children}
      </main>

      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-nav border-t border-border bg-surface/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid h-16 grid-cols-4">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  cn(
                    'relative flex min-h-[44px] flex-col items-center justify-center gap-1 px-1 transition-colors',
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
                        className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-primary"
                      />
                    )}
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    <span className="text-[11px] leading-none">{tab.label}</span>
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
