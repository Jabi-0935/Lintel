import { useMemo, useState, type ReactNode } from 'react';
import { Droplets, Landmark, Plus, Receipt, Zap } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { useInfinitePropertiesQuery } from '@/features/properties/api';
import type { UtilityType } from '@/features/properties/schemas';
import { isApiError } from '@/lib/apiClient';
import { formatDate } from '@/lib/format';
import { cn, useIsDesktop } from '@/lib/utils';
import { AddBillSheet, type BillDocumentSlotContext } from './AddBillSheet';
import { BillSummaryCard } from './BillSummaryCard';
import { mapBillApiError, useInfiniteBillsQuery } from './api';
import type { BillOut } from './schemas';

export interface BillsListPageProps {
  renderBillDocumentSlot?: (ctx: BillDocumentSlotContext) => ReactNode;
}

const TYPE_FILTERS: { value: UtilityType | 'all'; label: string }[] = [
  { value: 'all', label: 'All Types' },
  { value: 'electricity', label: 'Electricity' },
  { value: 'water', label: 'Water' },
  { value: 'municipal', label: 'Municipal' },
];

function FilterTypeIcon({ value }: { value: UtilityType | 'all' }) {
  switch (value) {
    case 'electricity':
      return <Zap className="h-3.5 w-3.5 text-due" aria-hidden="true" />;
    case 'water':
      return <Droplets className="h-3.5 w-3.5 text-tertiary" aria-hidden="true" />;
    case 'municipal':
      return <Landmark className="h-3.5 w-3.5 text-on-surface-variant" aria-hidden="true" />;
    default:
      return null;
  }
}

export function BillsListPage({ renderBillDocumentSlot }: BillsListPageProps = {}) {
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();

  const [typeFilter, setTypeFilter] = useState<UtilityType | 'all'>('all');
  const [propertyId, setPropertyId] = useState<string>('all');
  const [addBillOpen, setAddBillOpen] = useState(false);

  const propertiesQuery = useInfinitePropertiesQuery({ limit: 100 });
  const billsQuery = useInfiniteBillsQuery({
    type: typeFilter,
    propertyId: propertyId !== 'all' ? propertyId : undefined,
    includeCancelled: true,
    limit: 20,
  });

  const bills = useMemo(
    () => billsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [billsQuery.data]
  );

  const monthGroups = useMemo(() => {
    const groups = new Map<string, { label: string; items: BillOut[] }>();
    for (const bill of bills) {
      const monthKey = bill.period_start.slice(0, 7);
      const existing = groups.get(monthKey);
      if (existing) {
        existing.items.push(bill);
      } else {
        groups.set(monthKey, {
          label: formatDate(bill.period_start, { style: 'monthYear' }).toUpperCase(),
          items: [bill],
        });
      }
    }
    return Array.from(groups.entries()).map(([key, val]) => ({ key, ...val }));
  }, [bills]);

  const propertyOptions = [
    { value: 'all', label: 'All Properties' },
    ...(propertiesQuery.data?.pages.flatMap((page) => page.items) ?? []).map((p) => ({
      value: p.id,
      label: p.name,
    })),
  ];

  const hasActiveFilters = typeFilter !== 'all' || propertyId !== 'all';

  return (
    <>
      <PageHeader
        title="Utility Bills"
        subtitle={
          isDesktop ? 'Per-flat and whole-property utility bills' : 'Electricity, water & municipal'
        }
        actions={
          <Button
            type="button"
            size="sm"
            disabled={!isOnline}
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => setAddBillOpen(true)}
          >
            Add bill
          </Button>
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-gutter-lg px-gutter-md py-gutter-lg pb-24 lg:px-page-margin lg:py-gutter-xl lg:pb-gutter-xl">
        {/* Filter Bar */}
        <div className="flex flex-col gap-gutter-md sm:flex-row sm:items-center sm:justify-between">
          <div
            className="flex flex-wrap items-center gap-gutter-xs"
            role="group"
            aria-label="Filter by utility type"
          >
            {TYPE_FILTERS.map((opt) => {
              const active = typeFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTypeFilter(opt.value)}
                  className={cn(
                    'inline-flex min-h-[44px] lg:min-h-[36px] items-center gap-1.5 rounded border px-gutter-md py-gutter-xs font-label text-label-sm transition-colors duration-state-change ease-state-change',
                    active
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                  )}
                >
                  <FilterTypeIcon value={opt.value} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="w-full sm:w-56">
            <label htmlFor="bills-property-filter" className="sr-only">
              Filter by property
            </label>
            <Select
              id="bills-property-filter"
              value={propertyId}
              onChange={setPropertyId}
              options={propertyOptions}
            />
          </div>
        </div>

        {/* Content */}
        {billsQuery.isPending ? (
          <PageSkeleton />
        ) : billsQuery.isError ? (
          <ErrorState
            title="Could not load utility bills"
            message={mapBillApiError(billsQuery.error).message}
            requestId={isApiError(billsQuery.error) ? billsQuery.error.requestId : undefined}
            onRetry={() => {
              void billsQuery.refetch();
            }}
          />
        ) : monthGroups.length === 0 ? (
          <EmptyState
            icon={<Receipt className="h-7 w-7" aria-hidden="true" />}
            title={hasActiveFilters ? 'No matching utility bills' : 'No utility bills yet'}
            description={
              hasActiveFilters
                ? 'Try clearing your type or property filter to see all recorded bills.'
                : 'Add an electricity, water, or municipal bill for a flat or split it across a property.'
            }
            action={
              hasActiveFilters ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setTypeFilter('all');
                    setPropertyId('all');
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={!isOnline}
                  leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setAddBillOpen(true)}
                >
                  Add bill
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-gutter-lg">
            {monthGroups.map((group) => (
              <section key={group.key} aria-label={group.label} className="space-y-gutter-sm">
                <h2 className="px-1 font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                  {group.label}
                </h2>
                <Card padding="none" className="overflow-hidden divide-y divide-outline-variant">
                  {group.items.map((bill) => (
                    <BillSummaryCard
                      key={bill.id}
                      bill={bill}
                      variant="row"
                      onClick={() => navigate(`/bills/${bill.id}`)}
                    />
                  ))}
                </Card>
              </section>
            ))}

            {billsQuery.hasNextPage && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  loading={billsQuery.isFetchingNextPage}
                  onClick={() => {
                    void billsQuery.fetchNextPage();
                  }}
                >
                  Load more bills
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Mobile FAB */}
      <button
        type="button"
        aria-label="Add utility bill"
        disabled={!isOnline}
        onClick={() => setAddBillOpen(true)}
        className={cn(
          'fixed right-4 bottom-[calc(76px+env(safe-area-inset-bottom))] z-sticky flex h-14 w-14 items-center justify-center rounded-md bg-primary text-on-primary shadow-md transition-colors duration-state-change ease-state-change hover:bg-primary-container active:scale-95 lg:hidden',
          !isOnline && 'opacity-50 cursor-not-allowed'
        )}
      >
        <Plus className="h-6 w-6" aria-hidden="true" />
      </button>

      <AddBillSheet
        open={addBillOpen}
        onOpenChange={setAddBillOpen}
        defaultPropertyId={propertyId !== 'all' ? propertyId : undefined}
        renderBillDocumentSlot={renderBillDocumentSlot}
      />
    </>
  );
}
