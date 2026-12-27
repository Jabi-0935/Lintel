import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface StickyActionBarProps {
  children: ReactNode;
  className?: string;
  withTabBarOffset?: boolean;
}

export function StickyActionBar({
  children,
  className,
  withTabBarOffset = true,
}: StickyActionBarProps) {
  return (
    <div
      className={cn(
        'fixed inset-x-0 z-sticky border-t border-outline-variant bg-surface-container-lowest/95 backdrop-blur-sm px-4 py-3 lg:static lg:border-t-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none',
        withTabBarOffset
          ? 'bottom-[calc(64px+env(safe-area-inset-bottom))] lg:bottom-auto'
          : 'bottom-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]',
        className
      )}
    >
      <div className="mx-auto flex max-w-3xl items-center gap-3">{children}</div>
    </div>
  );
}
