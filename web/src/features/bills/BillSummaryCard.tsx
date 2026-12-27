import type { ReactNode } from 'react';
import { Droplets, Landmark, Zap } from 'lucide-react';
import { MoneyText } from '@/components/MoneyText';
import { StatusChip } from '@/components/StatusChip';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import type { UtilityType } from '@/features/properties/schemas';
import { formatDate, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  BILL_UTILITY_LABELS,
  SPLIT_MODE_LABELS,
  formatBillPeriodLabel,
  formatUnitsConsumed,
  getBillSummaryStatus,
  type BillOut,
} from './schemas';

export function UtilityTypeIcon({ type, className }: { type: UtilityType; className?: string }) {
  switch (type) {
    case 'electricity':
      return <Zap className={cn('h-4 w-4 text-due', className)} aria-hidden="true" />;
    case 'water':
      return <Droplets className={cn('h-4 w-4 text-tertiary', className)} aria-hidden="true" />;
    case 'municipal':
      return (
        <Landmark className={cn('h-4 w-4 text-on-surface-variant', className)} aria-hidden="true" />
      );
  }
}

export interface BillSummaryCardProps {
  bill: BillOut;
  variant?: 'row' | 'detail';
  onClick?: () => void;
  onOpenAudit?: () => void;
  footer?: ReactNode;
  className?: string;
}

export function BillSummaryCard({
  bill,
  variant = 'row',
  onClick,
  onOpenAudit,
  footer,
  className,
}: BillSummaryCardProps) {
  const statusInfo = getBillSummaryStatus(bill);
  const typeLabel = BILL_UTILITY_LABELS[bill.type];
  const periodLabel = formatBillPeriodLabel(bill.period_start, bill.period_end);
  const unitsText = formatUnitsConsumed(bill.units_consumed, bill.type);
  const shares = bill.shares ?? [];
  const isCancelled = Boolean(bill.cancelled_at);

  const scopeTarget =
    bill.scope === 'unit' ? bill.unit_name || 'Flat' : bill.property_name || 'Property';

  const titleText =
    variant === 'detail' ? `${typeLabel} Bill · ${periodLabel}` : `${typeLabel} · ${scopeTarget}`;

  const subtitleParts: string[] = [];
  if (variant === 'detail') {
    if (bill.bill_number) subtitleParts.push(`Bill #${bill.bill_number}`);
    if (unitsText) subtitleParts.push(unitsText);
    if (bill.scope === 'property' && bill.split_mode) {
      subtitleParts.push(`${SPLIT_MODE_LABELS[bill.split_mode]} split`);
    } else if (bill.scope === 'unit') {
      subtitleParts.push(bill.charge_tenant ? 'Charged to tenant' : 'Owner pays');
    }
    if (bill.bill_due_date) {
      subtitleParts.push(`Due ${formatDate(bill.bill_due_date, { style: 'short' })}`);
    }
  } else {
    if (bill.scope === 'property') {
      if (bill.split_mode === 'owner_pays' || shares.length === 0) {
        subtitleParts.push('Owner pays · Absorbed');
      } else {
        subtitleParts.push(
          `Property split (${shares.length} ${shares.length === 1 ? 'flat' : 'flats'})`
        );
      }
    } else {
      const tenantName = shares[0]?.tenant_name;
      if (tenantName) {
        subtitleParts.push(tenantName);
      } else if (!bill.charge_tenant || shares.length === 0) {
        subtitleParts.push('Owner pays · Absorbed');
      }
      if (bill.property_name) {
        subtitleParts.push(bill.property_name);
      }
    }
    if (unitsText) subtitleParts.push(unitsText);
    if (bill.owner_absorbed_paise > 0 && shares.length > 0) {
      subtitleParts.push(`Absorbed ${formatMoney(bill.owner_absorbed_paise)}`);
    }
  }

  const content = (
    <div className="flex items-start justify-between gap-gutter-md">
      <div className="flex min-w-0 flex-1 items-start gap-gutter-md">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container-low">
          <UtilityTypeIcon type={bill.type} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <span
              className={cn(
                variant === 'detail'
                  ? 'font-headline text-headline-md'
                  : 'font-title text-title-md',
                'text-on-surface truncate',
                isCancelled && 'line-through text-on-surface-variant'
              )}
            >
              {titleText}
            </span>
            {bill.is_edited &&
              (onOpenAudit ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenAudit();
                  }}
                  aria-label="View bill edit history"
                  className="inline-flex rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Badge tone="neutral">Edited</Badge>
                </button>
              ) : (
                <Badge tone="neutral">Edited</Badge>
              ))}
          </div>
          {subtitleParts.length > 0 && (
            <p className="mt-0.5 font-mono text-mono-sm text-on-surface-variant tabular-nums truncate">
              {subtitleParts.join(' · ')}
            </p>
          )}
          {variant === 'detail' && (
            <div className="mt-2">
              <MoneyText
                paise={bill.amount_paise}
                size="lg"
                tone={isCancelled ? 'muted' : 'default'}
                className={isCancelled ? 'line-through' : undefined}
              />
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 text-right">
        {variant === 'row' && (
          <MoneyText
            paise={bill.amount_paise}
            size="sm"
            tone={isCancelled ? 'muted' : 'default'}
            className={isCancelled ? 'line-through' : undefined}
          />
        )}
        <div className={cn('flex justify-end', variant === 'row' && 'mt-1')}>
          <StatusChip status={statusInfo.status} label={statusInfo.label} />
        </div>
      </div>
    </div>
  );

  if (variant === 'row') {
    if (onClick) {
      return (
        <button
          type="button"
          onClick={onClick}
          className={cn(
            'w-full bg-surface-container-lowest px-gutter-md py-gutter-md text-left transition-colors duration-state-change ease-state-change hover:bg-surface-container-low/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
            className
          )}
        >
          {content}
        </button>
      );
    }
    return (
      <div className={cn('bg-surface-container-lowest px-gutter-md py-gutter-md', className)}>
        {content}
      </div>
    );
  }

  return (
    <Card className={cn('space-y-3', className)}>
      {content}
      {footer}
    </Card>
  );
}
