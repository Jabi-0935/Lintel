import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  leading?: ReactNode;
  className?: string;
}

export function PageHeader({ title, subtitle, actions, leading, className }: PageHeaderProps) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 18);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={cn(
        'sticky top-0 z-sticky border-b border-border bg-surface/90 backdrop-blur-md transition-all duration-fast',
        scrolled ? 'py-2.5 lg:py-4' : 'py-3.5 lg:py-5',
        className
      )}
    >
      <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 lg:px-7">
        <div className="flex min-w-0 items-center gap-3">
          {leading && <div className="shrink-0">{leading}</div>}
          <div className="min-w-0">
            <h1
              className={cn(
                'font-bold tracking-tight text-text truncate transition-all duration-fast',
                scrolled ? 'text-base lg:text-2xl' : 'text-2xl lg:text-[28px]'
              )}
            >
              {title}
            </h1>
            {subtitle && (
              <p
                className={cn(
                  'text-xs lg:text-sm text-text-muted truncate transition-opacity duration-fast',
                  scrolled ? 'hidden lg:block' : 'block mt-0.5'
                )}
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
      </div>
    </header>
  );
}
