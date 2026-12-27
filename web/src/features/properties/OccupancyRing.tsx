import { cn } from '@/lib/utils';

export interface OccupancyRingProps {
  occupied: number;
  total: number;
  size?: number;
  className?: string;
}

export function OccupancyRing({ occupied, total, size = 48, className }: OccupancyRingProps) {
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((occupied / total) * 100))) : 0;
  const strokeWidth = 4;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  return (
    <div
      className={cn('relative inline-flex items-center justify-center shrink-0', className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${pct}% occupied (${occupied} of ${total} flats)`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-surface-container-high"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className={cn(
            'transition-[stroke-dashoffset] duration-surface-enter ease-surface-enter',
            pct === 0 ? 'text-outline-variant' : pct === 100 ? 'text-occupied' : 'text-primary'
          )}
        />
      </svg>
      <span className="absolute font-mono text-[11px] font-semibold tabular-nums text-on-surface">
        {pct}%
      </span>
    </div>
  );
}
