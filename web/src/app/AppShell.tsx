import { motion } from 'framer-motion';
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
    <motion.div
      key={location.pathname}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
    >
      <Outlet />
    </motion.div>
  );

  return isDesktop ? <DesktopShell>{content}</DesktopShell> : <MobileShell>{content}</MobileShell>;
}
