import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface StepItem {
  id: string;
  label: string;
}

export interface StepperProps {
  steps: StepItem[];
  currentStep: number; // 0-indexed
  className?: string;
}

export function Stepper({ steps, currentStep, className }: StepperProps) {
  const safeIndex = Math.max(0, Math.min(currentStep, Math.max(0, steps.length - 1)));
  const current = steps[safeIndex];
  const progressPct = steps.length > 0 ? ((safeIndex + 1) / steps.length) * 100 : 0;

  return (
    <div className={cn('w-full', className)}>
      {/* Mobile compact stepper */}
      <div className="lg:hidden">
        <div className="flex items-center justify-between font-label text-label-sm text-on-surface-variant">
          <span>
            Step {safeIndex + 1} of {steps.length}
          </span>
          {current && <span className="font-semibold text-on-surface">{current.label}</span>}
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-sm bg-surface-container">
          <div
            className="h-full rounded-sm bg-primary transition-all duration-surface-enter ease-surface-enter"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Desktop horizontal step pills */}
      <ol className="hidden lg:flex items-center gap-3" aria-label="Progress">
        {steps.map((step, idx) => {
          const isCompleted = idx < safeIndex;
          const isCurrent = idx === safeIndex;
          return (
            <li key={step.id} className="flex items-center gap-2 flex-1 min-w-0">
              <div
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded font-mono text-xs font-semibold shrink-0 transition-colors duration-state-change',
                  isCompleted && 'bg-primary text-on-primary',
                  isCurrent &&
                    'bg-surface-variant text-primary border border-primary dark:bg-primary-container dark:text-on-primary-container',
                  !isCompleted &&
                    !isCurrent &&
                    'bg-surface-container-low text-on-surface-variant border border-outline-variant'
                )}
              >
                {isCompleted ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
              </div>
              <span
                className={cn(
                  'font-label text-sm truncate',
                  isCurrent ? 'font-semibold text-on-surface' : 'text-on-surface-variant'
                )}
              >
                {step.label}
              </span>
              {idx < steps.length - 1 && <div className="h-px flex-1 bg-outline-variant" />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
