import type { ReactNode } from 'react';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge } from './Badge';

export type TimelineTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

const DOT_CLASSES: Record<TimelineTone, string> = {
  neutral: 'bg-border-strong',
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
};

export interface TimelineRowProps {
  date: string;
  title: string;
  subtitle?: string;
  trailing?: ReactNode;
  tone?: TimelineTone;
  isEdited?: boolean;
  isLast?: boolean;
  children?: ReactNode;
}

export function TimelineRow({
  date,
  title,
  subtitle,
  trailing,
  tone = 'primary',
  isEdited = false,
  isLast = false,
  children,
}: TimelineRowProps) {
  return (
    <div className="relative flex gap-3 pb-5 last:pb-0">
      {!isLast && (
        <span aria-hidden="true" className="absolute left-[5px] top-4 bottom-0 w-0.5 bg-border" />
      )}
      <span
        aria-hidden="true"
        className={cn(
          'relative z-10 mt-1.5 h-3 w-3 rounded-full ring-4 ring-surface shrink-0',
          DOT_CLASSES[tone]
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-text-subtle">{formatDate(date)}</span>
              {isEdited && <Badge tone="neutral">Edited</Badge>}
            </div>
            <p className="mt-0.5 text-sm font-medium text-text">{title}</p>
            {subtitle && <p className="mt-0.5 text-xs text-text-muted">{subtitle}</p>}
          </div>
          {trailing && <div className="shrink-0">{trailing}</div>}
        </div>
        {children && <div className="mt-2">{children}</div>}
      </div>
    </div>
  );
}
