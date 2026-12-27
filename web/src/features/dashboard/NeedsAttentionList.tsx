import { useState } from 'react';
import { ChevronRight, Phone, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MoneyText } from '@/components/MoneyText';
import { StatusChip } from '@/components/StatusChip';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { OverdueTenancyItem } from './schemas';

export interface NeedsAttentionListProps {
  items: OverdueTenancyItem[];
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  onFetchNextPage?: () => void;
  disabled?: boolean;
  onRecordPayment: (item: OverdueTenancyItem) => void;
  onAddLateFee: (item: OverdueTenancyItem) => void;
}

function buildTelHref(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '');
  return `tel:${cleaned || phone}`;
}

export function NeedsAttentionList({
  items,
  hasNextPage = false,
  isFetchingNextPage = false,
  onFetchNextPage,
  disabled = false,
  onRecordPayment,
  onAddLateFee,
}: NeedsAttentionListProps) {
  const [showAll, setShowAll] = useState(false);

  if (items.length === 0) {
    return null;
  }

  const visibleItems = showAll ? items : items.slice(0, 3);
  const canToggleMore = items.length > 3 || hasNextPage;

  return (
    <section aria-labelledby="needs-attention-heading" className="flex flex-col gap-gutter-md">
      <div className="flex items-center justify-between gap-gutter-sm">
        <div className="flex flex-col gap-0.5">
          <h2
            id="needs-attention-heading"
            className="font-headline text-headline-md text-on-surface"
          >
            Needs attention
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            {items.length}
            {hasNextPage ? '+' : ''} {items.length === 1 ? 'item' : 'items'} awaiting settlement
          </p>
        </div>

        {canToggleMore && (
          <button
            type="button"
            onClick={() => {
              if (!showAll) {
                setShowAll(true);
              } else if (hasNextPage && onFetchNextPage) {
                onFetchNextPage();
              } else {
                setShowAll(false);
              }
            }}
            className="inline-flex min-h-[44px] items-center gap-0.5 font-label text-label-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded px-1"
          >
            {!showAll
              ? 'See all'
              : hasNextPage
                ? isFetchingNextPage
                  ? 'Loading...'
                  : 'Load more'
                : 'Show less'}
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      <ul className="divide-y divide-outline-variant border-y border-outline-variant">
        {visibleItems.map((item) => (
          <li
            key={item.tenancy_id}
            data-testid={`attention-card-${item.tenancy_id}`}
            className="py-gutter-md flex flex-col gap-gutter-sm"
          >
            <div className="flex items-start justify-between gap-gutter-sm">
              <div className="min-w-0 flex-1 flex flex-col gap-gutter-xs">
                <Link
                  to={`/tenancies/${item.tenancy_id}/ledger`}
                  className="font-title text-title-md text-on-surface hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                >
                  {item.unit_name} · {item.tenant_name}
                </Link>
                <p className="font-body text-body-md text-on-surface-variant">
                  {item.property_name}
                </p>
              </div>

              <StatusChip
                status="overdue"
                showDot={false}
                label={`Overdue ${item.days_overdue}d`}
                className="shrink-0"
              />
            </div>

            <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs">
              <div className="flex flex-col">
                <MoneyText
                  paise={item.overdue_paise}
                  size="md"
                  className="font-mono text-title-md text-on-surface font-semibold"
                />
                {item.outstanding_paise > item.overdue_paise && (
                  <span className="font-body text-[11px] text-on-surface-variant tabular-nums">
                    Total due{' '}
                    <MoneyText
                      paise={item.outstanding_paise}
                      size="sm"
                      tone="muted"
                      className="text-[11px]"
                    />
                  </span>
                )}
              </div>

              <div className="flex items-center gap-gutter-xs">
                <Button
                  type="button"
                  size="sm"
                  disabled={disabled}
                  onClick={() => onRecordPayment(item)}
                  aria-label={`Record payment for ${item.unit_name} ${item.tenant_name}`}
                  className="min-h-[44px]"
                >
                  Record payment
                </Button>

                {item.tenant_phone ? (
                  <a
                    href={buildTelHref(item.tenant_phone)}
                    aria-label={`Call ${item.tenant_name}`}
                    className={cn(
                      'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest px-3 font-label text-label-sm text-on-surface hover:bg-surface-container-low transition-colors duration-state-change ease-state-change',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
                    )}
                  >
                    <Phone className="h-3.5 w-3.5 text-on-surface-variant" aria-hidden="true" />
                    <span className="sr-only sm:not-sr-only">Call</span>
                  </a>
                ) : null}

                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  onClick={() => onAddLateFee(item)}
                  aria-label={`Add late fee for ${item.unit_name} ${item.tenant_name}`}
                  leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                  className="min-h-[44px]"
                >
                  Fee
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
