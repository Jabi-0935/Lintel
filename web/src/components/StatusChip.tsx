import { cn } from '@/lib/utils';

export type StatusKind =
  'paid' | 'partial' | 'due' | 'overdue' | 'vacant' | 'occupied' | 'maintenance';

const STATUS_STYLE: Record<StatusKind, { bg: string; fg: string; dot: string; label: string }> = {
  paid: {
    bg: 'bg-status-paid-bg',
    fg: 'text-status-paid-fg',
    dot: 'bg-status-paid-fg',
    label: 'Paid',
  },
  partial: {
    bg: 'bg-status-partial-bg',
    fg: 'text-status-partial-fg',
    dot: 'bg-status-partial-fg',
    label: 'Partial',
  },
  due: {
    bg: 'bg-status-due-bg',
    fg: 'text-status-due-fg',
    dot: 'bg-status-due-fg',
    label: 'Due',
  },
  overdue: {
    bg: 'bg-status-overdue-bg',
    fg: 'text-status-overdue-fg',
    dot: 'bg-status-overdue-fg',
    label: 'Overdue',
  },
  vacant: {
    bg: 'bg-status-vacant-bg',
    fg: 'text-status-vacant-fg',
    dot: 'bg-status-vacant-fg',
    label: 'Vacant',
  },
  occupied: {
    bg: 'bg-status-occupied-bg',
    fg: 'text-status-occupied-fg',
    dot: 'bg-status-occupied-fg',
    label: 'Occupied',
  },
  maintenance: {
    bg: 'bg-status-maintenance-bg',
    fg: 'text-status-maintenance-fg',
    dot: 'bg-status-maintenance-fg',
    label: 'Maintenance',
  },
};

export interface StatusChipProps {
  status: StatusKind;
  label?: string;
  showDot?: boolean;
  className?: string;
}

export function StatusChip({ status, label, showDot = true, className }: StatusChipProps) {
  const style = STATUS_STYLE[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap',
        style.bg,
        style.fg,
        className
      )}
    >
      {showDot && <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', style.dot)} />}
      <span>{label ?? style.label}</span>
    </span>
  );
}
