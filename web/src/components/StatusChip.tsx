import { cn } from '@/lib/utils';

export type StatusKind =
  | 'paid'
  | 'partial'
  | 'due'
  | 'overdue'
  | 'vacant'
  | 'occupied'
  | 'maintenance';

const STATUS_STYLE: Record<StatusKind, { bg: string; fg: string; dot: string; label: string }> = {
  paid: {
    bg: 'bg-paid-container',
    fg: 'text-paid-on-container',
    dot: 'bg-paid',
    label: 'Paid',
  },
  partial: {
    bg: 'bg-partial-container',
    fg: 'text-partial-on-container',
    dot: 'bg-partial',
    label: 'Partial',
  },
  due: {
    bg: 'bg-due-container',
    fg: 'text-due-on-container',
    dot: 'bg-due',
    label: 'Due',
  },
  overdue: {
    bg: 'bg-overdue-container',
    fg: 'text-overdue-on-container',
    dot: 'bg-overdue',
    label: 'Overdue',
  },
  vacant: {
    bg: 'bg-vacant-container',
    fg: 'text-vacant-on-container',
    dot: 'bg-vacant',
    label: 'Vacant',
  },
  occupied: {
    bg: 'bg-occupied-container',
    fg: 'text-occupied-on-container',
    dot: 'bg-occupied',
    label: 'Occupied',
  },
  maintenance: {
    bg: 'bg-maintenance-container',
    fg: 'text-maintenance-on-container',
    dot: 'bg-maintenance',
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
        'inline-flex items-center gap-1.5 rounded px-2 py-1 font-label text-label-sm leading-none whitespace-nowrap',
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
