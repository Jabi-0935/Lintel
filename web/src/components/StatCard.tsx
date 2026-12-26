import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatMoney } from '@/lib/format';
import { cn, usePrefersReducedMotion } from '@/lib/utils';

export interface StatCardProps {
  label: string;
  value?: string;
  moneyPaise?: number;
  sublabel?: string;
  badge?: ReactNode;
  tone?: 'default' | 'danger' | 'success';
  className?: string;
}

export function StatCard({
  label,
  value,
  moneyPaise,
  sublabel,
  badge,
  tone = 'default',
  className,
}: StatCardProps) {
  const reducedMotion = usePrefersReducedMotion();
  const [displayPaise, setDisplayPaise] = useState<number>(moneyPaise ?? 0);
  const prevRef = useRef<number>(moneyPaise ?? 0);

  useEffect(() => {
    if (moneyPaise === undefined) return;
    if (reducedMotion || prevRef.current === moneyPaise) {
      setDisplayPaise(moneyPaise);
      prevRef.current = moneyPaise;
      return;
    }

    const startVal = prevRef.current;
    const diff = moneyPaise - startVal;
    const duration = 360;
    const startTime = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayPaise(Math.round(startVal + diff * eased));
      if (t < 1) {
        raf = window.requestAnimationFrame(tick);
      } else {
        prevRef.current = moneyPaise;
      }
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [moneyPaise, reducedMotion]);

  const metricText = moneyPaise !== undefined ? formatMoney(displayPaise) : (value ?? '—');

  return (
    <div
      className={cn('rounded-lg border border-border bg-surface p-4 sm:p-5 shadow-sm', className)}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
          {label}
        </span>
        {badge}
      </div>
      <div
        className={cn(
          'mt-2 text-2xl sm:text-3xl font-bold tabular-nums tracking-tight',
          tone === 'danger' && 'text-danger',
          tone === 'success' && 'text-success',
          tone === 'default' && 'text-text'
        )}
      >
        {metricText}
      </div>
      {sublabel && <p className="mt-1 text-xs text-text-muted">{sublabel}</p>}
    </div>
  );
}
