import { ArrowUpDown, ChevronRight, Phone, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { MoneyText } from '@/components/MoneyText';
import { StatusChip } from '@/components/StatusChip';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { WhoOwesItem, WhoOwesSort } from './schemas';

export interface WhoOwesTableProps {
  items: WhoOwesItem[];
  sort: WhoOwesSort;
  onSortChange: (sort: WhoOwesSort) => void;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  onFetchNextPage?: () => void;
  disabled?: boolean;
  selectedTenancyId?: string | null;
  onSelectRow?: (item: WhoOwesItem) => void;
  onRecordPayment: (item: WhoOwesItem) => void;
  onAddLateFee: (item: WhoOwesItem) => void;
}

const SORT_OPTIONS: { value: WhoOwesSort; label: string }[] = [
  { value: 'overdue_desc', label: 'Overdue & age' },
  { value: 'outstanding_desc', label: 'Highest due' },
  { value: 'outstanding_asc', label: 'Lowest due' },
  { value: 'due_date_asc', label: 'Oldest due date' },
  { value: 'tenant_asc', label: 'Tenant name (A–Z)' },
];

function buildTelHref(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '');
  return `tel:${cleaned || phone}`;
}

export function WhoOwesTable({
  items,
  sort,
  onSortChange,
  hasNextPage = false,
  isFetchingNextPage = false,
  onFetchNextPage,
  disabled = false,
  selectedTenancyId,
  onSelectRow,
  onRecordPayment,
  onAddLateFee,
}: WhoOwesTableProps) {
  return (
    <section aria-labelledby="who-owes-heading" className="flex flex-col gap-gutter-md">
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <h2 id="who-owes-heading" className="font-headline text-headline-md text-on-surface">
            Needs attention
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            {items.length}
            {hasNextPage ? '+' : ''} {items.length === 1 ? 'tenancy' : 'tenancies'} with open
            balances awaiting settlement
          </p>
        </div>

        <div className="flex items-center gap-gutter-sm">
          <ArrowUpDown className="h-3.5 w-3.5 text-on-surface-variant shrink-0" aria-hidden="true" />
          <div className="w-44">
            <Select
              aria-label="Sort who owes"
              value={sort}
              onChange={(val) => onSortChange(val as WhoOwesSort)}
              options={SORT_OPTIONS}
              className="min-h-[36px] py-1.5 text-xs"
            />
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-lg">
          <EmptyState
            title="Nobody owes anything right now"
            description="All active tenancies have zero outstanding dues."
            className="border-0 py-gutter-lg"
          />
        </div>
      ) : (
        <div className="overflow-x-auto border-y border-outline-variant">
          <table className="w-full text-left border-collapse" data-testid="who-owes-table">
            <thead>
              <tr className="border-b border-outline-variant bg-surface-container-low font-label text-label-sm text-on-surface-variant">
                <th scope="col" className="py-2.5 pr-3 pl-2 font-medium">
                  Flat &amp; tenant
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  Outstanding
                </th>
                <th scope="col" className="py-2.5 pl-3 pr-2 text-right font-medium">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant">
              {items.map((item) => {
                const isOverdue = item.overdue_paise > 0;
                const isPartialOverdue = isOverdue && item.outstanding_paise > item.overdue_paise;
                const isSelected = selectedTenancyId === item.tenancy_id;

                return (
                  <tr
                    key={item.tenancy_id}
                    data-testid={`who-owes-row-${item.tenancy_id}`}
                    onClick={() => onSelectRow?.(item)}
                    className={cn(
                      'transition-colors duration-state-change ease-state-change hover:bg-surface-container-low',
                      isSelected && 'bg-surface-container',
                      onSelectRow && 'cursor-pointer'
                    )}
                  >
                    <td className="py-gutter-md pr-3 pl-2 align-middle">
                      <div className="min-w-0 flex flex-col gap-0.5">
                        <Link
                          to={`/tenancies/${item.tenancy_id}/ledger`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-title text-title-md text-on-surface hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                        >
                          {item.unit_name} · {item.tenant_name}
                        </Link>
                        <p className="font-body text-body-md text-on-surface-variant">
                          {item.property_name} ·{' '}
                          <span className="font-mono text-mono-sm tabular-nums">
                            {isOverdue
                              ? `${item.days_overdue}d overdue`
                              : `Due ${formatDate(item.oldest_unpaid_due_date, { style: 'short' })}`}
                          </span>
                        </p>
                      </div>
                    </td>

                    <td className="px-3 py-gutter-md align-middle">
                      {isOverdue ? (
                        <StatusChip
                          status={isPartialOverdue ? 'partial' : 'overdue'}
                          showDot={false}
                          label={isPartialOverdue ? 'Overdue +' : `Overdue ${item.days_overdue}d`}
                        />
                      ) : (
                        <StatusChip status="due" showDot={false} label="Due soon" />
                      )}
                    </td>

                    <td className="px-3 py-gutter-md text-right align-middle">
                      <MoneyText
                        paise={item.outstanding_paise}
                        size="md"
                        className="font-mono text-title-lg text-on-surface font-semibold"
                      />
                      {isOverdue && item.overdue_paise < item.outstanding_paise && (
                        <p className="mt-0.5 font-mono text-[11px] text-overdue tabular-nums">
                          <MoneyText
                            paise={item.overdue_paise}
                            size="sm"
                            tone="danger"
                            className="text-[11px]"
                          />{' '}
                          overdue
                        </p>
                      )}
                    </td>

                    <td
                      className="py-gutter-md pl-3 pr-2 text-right align-middle"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-gutter-xs">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={disabled}
                          onClick={() => onRecordPayment(item)}
                          aria-label={`Pay ${item.unit_name} ${item.tenant_name}`}
                        >
                          Pay
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={disabled}
                          onClick={() => onAddLateFee(item)}
                          aria-label={`Add late fee for ${item.unit_name} ${item.tenant_name}`}
                          leftIcon={<Plus className="h-3 w-3" aria-hidden="true" />}
                        >
                          Fee
                        </Button>
                        {item.tenant_phone ? (
                          <a
                            href={buildTelHref(item.tenant_phone)}
                            aria-label={`Call ${item.tenant_name}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          >
                            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        ) : null}
                        <Link
                          to={`/tenancies/${item.tenancy_id}/ledger`}
                          aria-label={`Open ledger for ${item.unit_name}`}
                          className="inline-flex h-9 w-9 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {hasNextPage && onFetchNextPage && (
        <div className="flex justify-center pt-gutter-xs">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={isFetchingNextPage}
            onClick={onFetchNextPage}
          >
            Load more tenancies
          </Button>
        </div>
      )}
    </section>
  );
}
