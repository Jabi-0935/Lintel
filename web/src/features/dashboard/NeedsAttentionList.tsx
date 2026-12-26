import { useState } from 'react';
import { AlertCircle, ChevronRight, Phone, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MoneyText } from '@/components/MoneyText';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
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
    <section aria-labelledby="needs-attention-heading" className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <AlertCircle className="h-4 w-4 text-danger" aria-hidden="true" />
          <h2 id="needs-attention-heading" className="text-sm font-semibold text-text">
            Needs Attention ({items.length}
            {hasNextPage ? '+' : ''})
          </h2>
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
            className="inline-flex min-h-[36px] items-center gap-0.5 text-xs font-semibold text-link hover:underline"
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

      <div className="space-y-2.5">
        {visibleItems.map((item) => (
          <Card
            key={item.tenancy_id}
            padding="sm"
            data-testid={`attention-card-${item.tenancy_id}`}
            className="space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <Link
                  to={`/tenancies/${item.tenancy_id}/ledger`}
                  className="text-sm font-semibold text-text hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                >
                  {item.unit_name} · {item.tenant_name}
                </Link>
                <p className="mt-0.5 text-xs font-medium text-danger">
                  {item.days_overdue} {item.days_overdue === 1 ? 'day' : 'days'} overdue
                  <span className="text-text-muted font-normal"> · {item.property_name}</span>
                </p>
              </div>

              <div className="text-right shrink-0">
                <MoneyText paise={item.overdue_paise} size="md" />
                {item.outstanding_paise > item.overdue_paise && (
                  <p className="text-[11px] text-text-muted tabular-nums">
                    Total due{' '}
                    <MoneyText paise={item.outstanding_paise} size="sm" className="text-[11px]" />
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={disabled}
                onClick={() => onRecordPayment(item)}
                aria-label={`Record payment for ${item.unit_name} ${item.tenant_name}`}
                className="flex-1"
              >
                Record Pay
              </Button>

              {item.tenant_phone ? (
                <a
                  href={buildTelHref(item.tenant_phone)}
                  aria-label={`Call ${item.tenant_name}`}
                  className={cn(
                    'inline-flex min-h-[44px] lg:min-h-[36px] items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-surface-muted transition-colors',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
                  )}
                >
                  <Phone className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
                  <span>Call</span>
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
              >
                Fee
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}
