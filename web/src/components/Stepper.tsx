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
        <div className="flex items-center justify-between text-xs font-medium text-text-muted">
          <span>
            Step {safeIndex + 1} of {steps.length}
          </span>
          {current && <span className="font-semibold text-text">{current.label}</span>}
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-normal ease-standard"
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
                  'flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold shrink-0 transition-colors',
                  isCompleted && 'bg-primary text-primary-text',
                  isCurrent && 'bg-primary-soft text-primary-soft-text ring-2 ring-primary',
                  !isCompleted && !isCurrent && 'bg-surface-muted text-text-muted'
                )}
              >
                {isCompleted ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
              </div>
              <span
                className={cn(
                  'text-sm truncate',
                  isCurrent ? 'font-semibold text-text' : 'text-text-muted'
                )}
              >
                {step.label}
              </span>
              {idx < steps.length - 1 && <div className="h-px flex-1 bg-border" />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
