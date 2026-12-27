import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { formatMoney } from '@/lib/format';
import { cn, usePrefersReducedMotion } from '@/lib/utils';

export interface HeroLedgerBreakdown {
  overduePaise: number;
  overdueCount: number;
  pendingPaise: number;
  creditPaise: number;
  occupiedCount: number;
  totalUnits: number;
  vacantCount: number;
  maintenanceCount: number;
}

export interface HeroCollectionCardProps {
  monthShortLabel: string;
  monthLongLabel?: string;
  collectedPaise: number;
  expectedPaise: number;
  celebratory?: boolean;
  onOpenInfo: () => void;
  breakdown?: HeroLedgerBreakdown;
  propertySummary?: string;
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
  monthLongLabel,
  collectedPaise,
  expectedPaise,
  celebratory = false,
  onOpenInfo,
  breakdown,
  propertySummary,
  className,
}: HeroCollectionCardProps) {
  const reducedMotion = usePrefersReducedMotion();
  const animatedCollected = useAnimatedNumber(collectedPaise, 360);
  const animatedExpected = useAnimatedNumber(expectedPaise, 360);

  const rawPercent =
    expectedPaise > 0 ? Math.round((collectedPaise / expectedPaise) * 100) : celebratory ? 100 : 0;
  const clampedPercent = Math.max(0, Math.min(100, rawPercent));
  const animatedPercent = useAnimatedNumber(rawPercent, 360);

  const collectionHeadingLabel = monthLongLabel
    ? `${monthLongLabel} collection`
    : `${monthShortLabel} collection`;

  return (
    <section
      aria-label="Monthly collection summary"
      data-testid="hero-collection-card"
      className={cn(
        'rounded border border-outline-variant bg-surface-container-lowest p-gutter-md sm:p-gutter-lg lg:p-gutter-xl',
        className
      )}
    >
      <div className="flex flex-col gap-gutter-lg lg:flex-row lg:items-end lg:justify-between lg:gap-gutter-xl">
        {/* Left: Primary Editorial Collection Total */}
        <div className="flex flex-col gap-gutter-xs sm:gap-gutter-sm max-w-xl min-w-0">
          <div className="flex items-center gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface-variant">
              {collectionHeadingLabel}
            </span>
            <button
              type="button"
              onClick={onOpenInfo}
              aria-label="Explain dashboard metrics"
              className="inline-flex h-11 w-11 -my-3 -mx-1.5 lg:h-7 lg:w-7 lg:-my-1 lg:mx-0 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div
            className="font-display text-display-lg-mobile md:text-display-lg text-on-surface tabular-nums text-balance"
            data-testid="hero-collected-amount"
          >
            {formatMoney(animatedCollected)}{' '}
            <span className="text-on-surface-variant font-semibold text-headline-md md:text-headline-lg">
              collected
            </span>
          </div>

          <p className="font-body text-body-md sm:text-body-lg text-on-surface-variant tabular-nums text-pretty">
            {expectedPaise > 0
              ? `${animatedPercent}% of ${formatMoney(animatedExpected)} expected${propertySummary ? ` across ${propertySummary}` : ''}.`
              : celebratory
                ? `100% of expected rent collected${propertySummary ? ` across ${propertySummary}` : ''}.`
                : 'No charges due in this month.'}
          </p>
        </div>

        {/* Right: Single Clean Progress Track + Inline Ruled Breakdown */}
        <div className="flex flex-col gap-gutter-md lg:min-w-[420px] xl:min-w-[460px]">
          <div className="flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between font-label text-label-sm">
              <span className="text-on-surface-variant">Collection progress</span>
              <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                {animatedPercent}%
              </span>
            </div>
            <div
              className="w-full h-2 rounded-sm bg-surface-container-high overflow-hidden"
              role="progressbar"
              aria-valuenow={clampedPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${rawPercent}% collected`}
            >
              <div
                className={cn(
                  'h-full rounded-sm',
                  celebratory ? 'bg-paid' : 'bg-primary',
                  !reducedMotion && 'transition-[width] duration-surface-enter ease-surface-enter'
                )}
                style={{ width: `${clampedPercent}%` }}
              />
            </div>
          </div>

          {breakdown && (
            <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-outline-variant pt-gutter-md gap-y-gutter-md sm:gap-y-0 sm:divide-x sm:divide-outline-variant">
              <div className="pr-gutter-sm sm:pr-gutter-md flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">Overdue</span>
                <span
                  className={cn(
                    'font-mono text-title-md sm:text-title-lg tabular-nums font-semibold',
                    breakdown.overduePaise > 0 ? 'text-overdue' : 'text-on-surface'
                  )}
                >
                  {formatMoney(breakdown.overduePaise)}
                </span>
                <span className="font-body text-[11px] text-on-surface-variant">
                  {breakdown.overdueCount > 0
                    ? `${breakdown.overdueCount} ${breakdown.overdueCount === 1 ? 'tenancy' : 'tenancies'}`
                    : 'All clear'}
                </span>
              </div>

              <div className="pl-gutter-sm sm:px-gutter-md border-l border-outline-variant sm:border-l-0 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">Pending</span>
                <span className="font-mono text-title-md sm:text-title-lg tabular-nums font-semibold text-on-surface">
                  {formatMoney(breakdown.pendingPaise)}
                </span>
                <span className="font-body text-[11px] text-on-surface-variant">
                  Due in {monthShortLabel}
                </span>
              </div>

              <div className="pr-gutter-sm sm:px-gutter-md pt-gutter-sm sm:pt-0 border-t border-outline-variant sm:border-t-0 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">Credit</span>
                <span
                  className={cn(
                    'font-mono text-title-md sm:text-title-lg tabular-nums font-semibold',
                    breakdown.creditPaise > 0 ? 'text-paid' : 'text-on-surface'
                  )}
                >
                  {formatMoney(breakdown.creditPaise)}
                </span>
                <span className="font-body text-[11px] text-on-surface-variant">Advance</span>
              </div>

              <div className="pl-gutter-sm sm:pl-gutter-md pt-gutter-sm sm:pt-0 border-t border-l border-outline-variant sm:border-t-0 flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">Occupancy</span>
                <span className="font-mono text-title-md sm:text-title-lg tabular-nums font-semibold text-on-surface">
                  {breakdown.occupiedCount} / {breakdown.totalUnits}
                </span>
                <span className="font-body text-[11px] text-on-surface-variant">
                  {breakdown.vacantCount} vacant
                  {breakdown.maintenanceCount > 0 ? ` · ${breakdown.maintenanceCount} maint.` : ''}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
