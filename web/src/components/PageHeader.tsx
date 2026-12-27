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
        'sticky top-0 z-sticky border-b border-outline-variant bg-surface/95 backdrop-blur-sm transition-all duration-state-change ease-state-change',
        scrolled ? 'py-2.5 lg:py-3.5' : 'py-3.5 lg:py-5',
        className
      )}
    >
      <div className="mx-auto flex max-w-[1160px] items-center justify-between gap-4 px-4 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          {leading && <div className="shrink-0">{leading}</div>}
          <div className="min-w-0">
            <h1
              className={cn(
                'font-headline text-on-surface truncate transition-all duration-state-change ease-state-change',
                scrolled ? 'text-title-lg lg:text-headline-md' : 'text-headline-md lg:text-headline-lg'
              )}
            >
              {title}
            </h1>
            {subtitle && (
              <p
                className={cn(
                  'font-body text-label-sm lg:text-body-md text-on-surface-variant truncate transition-opacity duration-state-change',
                  scrolled ? 'hidden lg:block' : 'block mt-0.5'
                )}
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {actions && <div className="flex items-center gap-gutter-sm shrink-0">{actions}</div>}
      </div>
    </header>
  );
}
