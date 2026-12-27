import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';

export type MoneyTextSize = 'sm' | 'md' | 'lg' | 'hero';
export type MoneyTextTone = 'default' | 'positive' | 'danger' | 'warning' | 'muted' | 'inverse';

const SIZE_CLASSES: Record<MoneyTextSize, string> = {
  sm: 'font-mono text-sm font-medium',
  md: 'font-mono text-base font-semibold',
  lg: 'font-mono text-mono-lg',
  hero: 'font-display text-display-lg-mobile sm:text-display-lg',
};

const TONE_CLASSES: Record<MoneyTextTone, string> = {
  default: 'text-on-surface',
  positive: 'text-paid',
  danger: 'text-overdue',
  warning: 'text-due',
  muted: 'text-on-surface-variant',
  inverse: 'text-on-primary',
};

export interface MoneyTextProps {
  paise: number;
  size?: MoneyTextSize;
  tone?: MoneyTextTone;
  showSign?: boolean;
  alwaysShowPaise?: boolean;
  className?: string;
}

export function MoneyText({
  paise,
  size = 'md',
  tone = 'default',
  showSign = false,
  alwaysShowPaise = false,
  className,
}: MoneyTextProps) {
  return (
    <span className={cn('tabular-nums', SIZE_CLASSES[size], TONE_CLASSES[tone], className)}>
      {formatMoney(paise, { showSign, alwaysShowPaise })}
    </span>
  );
}
