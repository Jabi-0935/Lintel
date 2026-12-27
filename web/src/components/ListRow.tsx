import { useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ListRowAction {
  label: string;
  tone?: 'primary' | 'success' | 'danger' | 'neutral';
  onClick: () => void;
}

const ACTION_BG: Record<NonNullable<ListRowAction['tone']>, string> = {
  primary: 'bg-primary text-on-primary',
  success: 'bg-paid text-paid-on',
  danger: 'bg-error text-on-error',
  neutral: 'bg-surface-container text-on-surface',
};

export interface ListRowProps {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  showChevron?: boolean;
  swipeActions?: ListRowAction[];
  className?: string;
}

export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  onClick,
  showChevron = false,
  swipeActions,
  className,
}: ListRowProps) {
  const [offsetX, setOffsetX] = useState(0);
  const startXRef = useRef<number | null>(null);
  const maxReveal = (swipeActions?.length ?? 0) * 72;

  const handleTouchStart = (e: TouchEvent<HTMLElement>) => {
    if (!swipeActions || swipeActions.length === 0) return;
    startXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchMove = (e: TouchEvent<HTMLElement>) => {
    if (startXRef.current === null || maxReveal === 0) return;
    const currentX = e.touches[0]?.clientX ?? startXRef.current;
    const delta = currentX - startXRef.current;
    if (delta < 0) {
      setOffsetX(Math.max(-maxReveal, delta));
    } else if (offsetX < 0) {
      setOffsetX(Math.min(0, offsetX + delta));
    }
  };

  const handleTouchEnd = () => {
    if (startXRef.current === null) return;
    startXRef.current = null;
    if (Math.abs(offsetX) > maxReveal * 0.4) {
      setOffsetX(-maxReveal);
    } else {
      setOffsetX(0);
    }
  };

  const Tag = onClick ? 'button' : 'div';

  return (
    <div className={cn('relative overflow-hidden', className)}>
      {swipeActions && swipeActions.length > 0 && (
        <div
          aria-hidden={offsetX === 0}
          className="absolute inset-y-0 right-0 flex items-stretch lg:hidden"
        >
          {swipeActions.map((action) => (
            <button
              key={action.label}
              type="button"
              tabIndex={offsetX === 0 ? -1 : 0}
              onClick={() => {
                setOffsetX(0);
                action.onClick();
              }}
              className={cn(
                'flex w-[72px] items-center justify-center px-2 font-label text-label-sm font-semibold',
                ACTION_BG[action.tone ?? 'primary']
              )}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}

      <Tag
        type={onClick ? 'button' : undefined}
        onClick={() => {
          if (offsetX !== 0) {
            setOffsetX(0);
            return;
          }
          onClick?.();
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={offsetX !== 0 ? { transform: `translateX(${offsetX}px)` } : undefined}
        className={cn(
          'relative flex min-h-[60px] w-full items-center gap-3 bg-surface-container-lowest px-4 py-3 text-left transition-colors duration-state-change ease-state-change',
          onClick && 'hover:bg-surface-container-low active:bg-surface-container cursor-pointer'
        )}
      >
        {leading && <div className="shrink-0">{leading}</div>}
        <div className="min-w-0 flex-1">
          <div className="font-title text-body-md font-semibold text-on-surface truncate">
            {title}
          </div>
          {subtitle && (
            <div className="mt-0.5 font-body text-label-sm text-on-surface-variant truncate">
              {subtitle}
            </div>
          )}
        </div>
        {trailing && <div className="shrink-0 flex items-center gap-2">{trailing}</div>}
        {showChevron && (
          <ChevronRight className="h-4 w-4 text-outline shrink-0" aria-hidden="true" />
        )}
      </Tag>
    </div>
  );
}
