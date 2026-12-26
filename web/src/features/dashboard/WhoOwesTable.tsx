import { ArrowUpDown, ChevronRight, Phone, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { MoneyText } from '@/components/MoneyText';
import { StatusChip } from '@/components/StatusChip';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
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
    <Card padding="none" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div>
          <h2 className="text-base font-semibold text-text">Who Owes &amp; Needs Attention</h2>
          <p className="text-xs text-text-muted">
            Tenancies with open balances · 1-click payment, fee, or ledger
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ArrowUpDown className="h-3.5 w-3.5 text-text-muted shrink-0" aria-hidden="true" />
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
        <div className="p-6">
          <EmptyState
            title="Nobody owes anything right now"
            description="All active tenancies have zero outstanding dues."
            className="border-0 shadow-none py-6"
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse" data-testid="who-owes-table">
            <thead>
              <tr className="border-b border-border bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                <th scope="col" className="px-5 py-2.5">
                  Flat &amp; Tenant
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Status
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Outstanding
                </th>
                <th scope="col" className="px-5 py-2.5 text-right">
                  Quick Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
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
                      'transition-colors hover:bg-surface-subtle/80',
                      isSelected && 'bg-primary-soft/40',
                      onSelectRow && 'cursor-pointer'
                    )}
                  >
                    <td className="px-5 py-3.5 align-middle">
                      <div className="min-w-0">
                        <Link
                          to={`/tenancies/${item.tenancy_id}/ledger`}
                          onClick={(e) => e.stopPropagation()}
                          className="text-sm font-semibold text-text hover:text-primary hover:underline"
                        >
                          {item.unit_name} · {item.tenant_name}
                        </Link>
                        <p className="mt-0.5 text-xs text-text-muted">
                          {item.property_name} ·{' '}
                          {isOverdue
                            ? `${item.days_overdue}d overdue`
                            : `Due ${formatDate(item.oldest_unpaid_due_date, { style: 'short' })}`}
                        </p>
                      </div>
                    </td>

                    <td className="px-3 py-3.5 align-middle">
                      {isOverdue ? (
                        <StatusChip
                          status={isPartialOverdue ? 'partial' : 'overdue'}
                          label={isPartialOverdue ? 'Overdue +' : 'Overdue'}
                        />
                      ) : (
                        <StatusChip status="due" label="Upcoming" />
                      )}
                    </td>

                    <td className="px-3 py-3.5 text-right align-middle">
                      <MoneyText paise={item.outstanding_paise} size="sm" className="font-bold" />
                      {isOverdue && item.overdue_paise < item.outstanding_paise && (
                        <p className="text-[11px] text-danger tabular-nums">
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
                      className="px-5 py-3.5 text-right align-middle"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          disabled={disabled}
                          onClick={() => onRecordPayment(item)}
                          aria-label={`Pay ${item.unit_name} ${item.tenant_name}`}
                        >
                          Pay
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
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
                            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border bg-surface text-text-muted hover:bg-surface-muted hover:text-text transition-colors"
                          >
                            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        ) : null}
                        <Link
                          to={`/tenancies/${item.tenancy_id}/ledger`}
                          aria-label={`Open ledger for ${item.unit_name}`}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text transition-colors"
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
        <div className="border-t border-border bg-surface-subtle px-5 py-2.5 text-center">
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
    </Card>
  );
}
