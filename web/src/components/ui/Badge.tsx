import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export type BadgeTone = 'neutral' | 'primary' | 'danger' | 'success' | 'warning';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-surface-container text-on-surface-variant border border-outline-variant/60',
  primary: 'bg-surface-variant text-primary dark:bg-primary-container dark:text-on-primary-container',
  danger: 'bg-overdue-container text-overdue-on-container',
  success: 'bg-paid-container text-paid-on-container',
  warning: 'bg-due-container text-due-on-container',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ tone = 'neutral', className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded font-label text-label-sm font-semibold tabular-nums',
        TONE_CLASSES[tone],
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
