import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return online;
}

export interface OfflineBannerProps {
  forceShow?: boolean;
  onRetry?: () => void;
  className?: string;
}

export function OfflineBanner({ forceShow = false, onRetry, className }: OfflineBannerProps) {
  const isOnline = useOnlineStatus();
  if (isOnline && !forceShow) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex min-h-[36px] items-center justify-between gap-3 border-b border-status-due-fg/20 bg-status-due-bg px-4 py-1.5 text-xs font-medium text-status-due-fg',
        className
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">
          You are currently offline · Showing cached view. Mutations are paused.
        </span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-80"
        >
          Retry
        </button>
      )}
    </div>
  );
}
