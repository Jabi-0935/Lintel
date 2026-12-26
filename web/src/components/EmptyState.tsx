import type { ReactNode } from 'react';
import { Building2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-lg border border-border bg-surface px-6 py-10 text-center shadow-sm',
        className
      )}
    >
      <div className="flex h-[72px] w-[72px] items-center justify-center rounded-xl bg-primary-soft text-primary-soft-text">
        {icon ?? <Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
      </div>
      <h2 className="mt-4 text-lg font-semibold text-text">{title}</h2>
      <p className="mt-1.5 max-w-sm text-sm text-text-muted leading-relaxed">{description}</p>
      {action && <div className="mt-5 w-full sm:w-auto">{action}</div>}
    </div>
  );
}
