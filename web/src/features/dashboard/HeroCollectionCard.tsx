import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { formatMoney } from '@/lib/format';
import { cn, usePrefersReducedMotion } from '@/lib/utils';

export interface HeroCollectionCardProps {
  monthShortLabel: string;
  collectedPaise: number;
  expectedPaise: number;
  celebratory?: boolean;
  onOpenInfo: () => void;
  className?: string;
}

function useAnimatedNumber(target: number, durationMs = 360): number {
  const reducedMotion = usePrefersReducedMotion();
  const [display, setDisplay] = useState<number>(target);
  const prevRef = useRef<number>(target);

  useEffect(() => {
    if (reducedMotion || prevRef.current === target) {
      setDisplay(target);
      prevRef.current = target;
      return;
    }

    const startVal = prevRef.current;
    const diff = target - startVal;
    const startTime = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // cubic-bezier(0.16, 1, 0.3, 1)-like fast-out curve
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(startVal + diff * eased));
      if (t < 1) {
        raf = window.requestAnimationFrame(tick);
      } else {
        prevRef.current = target;
      }
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [target, durationMs, reducedMotion]);

  return display;
}

export function HeroCollectionCard({
  monthShortLabel,
  collectedPaise,
  expectedPaise,
  celebratory = false,
  onOpenInfo,
  className,
}: HeroCollectionCardProps) {
  const reducedMotion = usePrefersReducedMotion();
  const animatedCollected = useAnimatedNumber(collectedPaise, 360);
  const animatedExpected = useAnimatedNumber(expectedPaise, 360);

  const rawPercent =
    expectedPaise > 0 ? Math.round((collectedPaise / expectedPaise) * 100) : celebratory ? 100 : 0;
  const clampedRingPercent = Math.max(0, Math.min(100, rawPercent));
  const animatedPercent = useAnimatedNumber(rawPercent, 360);

  const radius = 30;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clampedRingPercent / 100) * circumference;

  return (
    <section
      aria-label="Monthly collection summary"
      data-testid="hero-collection-card"
      className={cn(
        'relative overflow-hidden rounded-xl p-4 sm:p-5 text-white shadow-md',
        celebratory
          ? 'bg-gradient-to-br from-emerald-700 to-emerald-800'
          : 'bg-gradient-to-br from-brand-600 to-brand-700',
        className
      )}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-white/95">
              Collected · {monthShortLabel}
            </span>
            <button
              type="button"
              onClick={onOpenInfo}
              aria-label="Explain dashboard metrics"
              className="inline-flex h-11 w-11 -m-2 lg:h-8 lg:w-8 lg:-m-0.5 items-center justify-center rounded-full text-white/95 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div
            className="mt-1.5 text-3xl font-bold tracking-tight tabular-nums text-white sm:text-[32px]"
            data-testid="hero-collected-amount"
          >
            {formatMoney(animatedCollected)}
          </div>

          <p className="mt-1 text-xs text-white/95 tabular-nums">
            {expectedPaise > 0
              ? `of ${formatMoney(animatedExpected)} expected`
              : celebratory
                ? '100% of expected rent collected'
                : 'No charges due in this month'}
          </p>
        </div>

        <div
          className="relative flex h-[76px] w-[76px] shrink-0 items-center justify-center"
          role="img"
          aria-label={`${rawPercent}% collected`}
        >
          <svg className="h-[76px] w-[76px] -rotate-90" viewBox="0 0 76 76" aria-hidden="true">
            <circle
              cx="38"
              cy="38"
              r={radius}
              fill="none"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="6"
            />
            <circle
              cx="38"
              cy="38"
              r={radius}
              fill="none"
              stroke={celebratory ? '#A7F3D0' : '#34D399'}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={
                reducedMotion
                  ? undefined
                  : {
                      transition: 'stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)',
                    }
              }
            />
          </svg>
          <span className="absolute text-sm font-bold tabular-nums text-white">
            {animatedPercent}%
          </span>
        </div>
      </div>
    </section>
  );
}
