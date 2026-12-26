import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';

export type MoneyTextSize = 'sm' | 'md' | 'lg' | 'hero';
export type MoneyTextTone = 'default' | 'positive' | 'danger' | 'warning' | 'muted' | 'inverse';

const SIZE_CLASSES: Record<MoneyTextSize, string> = {
  sm: 'text-sm font-medium',
  md: 'text-base font-semibold',
  lg: 'text-2xl font-bold tracking-tight',
  hero: 'text-3xl sm:text-4xl font-bold tracking-tight',
};

const TONE_CLASSES: Record<MoneyTextTone, string> = {
  default: 'text-text',
  positive: 'text-success',
  danger: 'text-danger',
  warning: 'text-warning',
  muted: 'text-text-muted',
  inverse: 'text-primary-text',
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
