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
        'flex flex-col items-center justify-center rounded border border-outline-variant bg-surface-container-lowest px-6 py-10 text-center',
        className
      )}
    >
      <div className="flex h-16 w-16 items-center justify-center rounded border border-outline-variant bg-surface-container-low text-primary">
        {icon ?? <Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
      </div>
      <h2 className="mt-4 font-headline text-headline-md text-on-surface">{title}</h2>
      <p className="mt-1.5 max-w-sm font-body text-body-md text-on-surface-variant">
        {description}
      </p>
      {action && <div className="mt-5 w-full sm:w-auto">{action}</div>}
    </div>
  );
}
