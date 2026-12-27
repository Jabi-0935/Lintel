import { AlertCircle } from 'lucide-react';
import { Button } from './ui/Button';
import { cn } from '@/lib/utils';

export interface ErrorStateProps {
  title?: string;
  message: string;
  requestId?: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  requestId,
  onRetry,
  retryLabel = 'Retry',
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center rounded border border-outline-variant bg-surface-container-lowest px-6 py-8 text-center',
        className
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded bg-overdue-container text-overdue-on-container">
        <AlertCircle className="h-6 w-6" aria-hidden="true" />
      </div>
      <h2 className="mt-3 font-headline text-title-lg text-on-surface">{title}</h2>
      <p className="mt-1 max-w-sm font-body text-body-md text-on-surface-variant">
        {message}
        {requestId ? ` (Request ID: ${requestId})` : ''}
      </p>
      {onRetry && (
        <div className="mt-4 w-full sm:w-auto">
          <Button variant="secondary" onClick={onRetry} className="w-full sm:w-auto">
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
