import { Outlet, useLocation } from 'react-router-dom';
import { useIsDesktop, usePrefersReducedMotion } from '@/lib/utils';
import { DesktopShell } from './DesktopShell';
import { MobileShell } from './MobileShell';

export function AppShell() {
  const isDesktop = useIsDesktop();
  const reducedMotion = usePrefersReducedMotion();
  const location = useLocation();

  const content = reducedMotion ? (
    <Outlet />
  ) : (
    <div key={location.pathname} className="animate-route-enter">
      <Outlet />
    </div>
  );

  return isDesktop ? <DesktopShell>{content}</DesktopShell> : <MobileShell>{content}</MobileShell>;
}
