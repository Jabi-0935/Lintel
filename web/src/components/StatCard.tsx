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
    const duration = 240;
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
      className={cn(
        'rounded border border-outline-variant bg-surface-container-lowest p-4 sm:p-5',
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-label text-label-sm text-on-surface-variant">{label}</span>
        {badge}
      </div>
      <div
        className={cn(
          'mt-2 font-mono text-2xl sm:text-[26px] leading-tight font-semibold tabular-nums tracking-tight',
          tone === 'danger' && 'text-overdue',
          tone === 'success' && 'text-paid',
          tone === 'default' && 'text-on-surface'
        )}
      >
        {metricText}
      </div>
      {sublabel && (
        <p className="mt-1 font-body text-label-sm text-on-surface-variant">{sublabel}</p>
      )}
    </div>
  );
}
