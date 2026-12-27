import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  IndianRupee,
  PartyPopper,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { Skeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { AddChargeSheet } from '@/features/charges/AddChargeSheet';
import { chargeKeys } from '@/features/charges/api';
import { ledgerKeys } from '@/features/ledger/api';
import {
  RecordPaymentSheet,
  type RecordPaymentSheetProps,
} from '@/features/payments/RecordPaymentSheet';
import { paymentKeys } from '@/features/payments/api';
import { PAYMENT_MODE_LABELS } from '@/features/payments/schemas';
import { useInfinitePropertiesQuery } from '@/features/properties/api';
import { isApiError } from '@/lib/apiClient';
import { useAuth } from '@/lib/auth';
import { formatDate, formatMoney } from '@/lib/format';
import { cn, useIsDesktop, usePrefersReducedMotion } from '@/lib/utils';
import { DashboardInfoSheet } from './DashboardInfoSheet';
import { HeroCollectionCard } from './HeroCollectionCard';
import { NeedsAttentionList } from './NeedsAttentionList';
import { WhoOwesTable } from './WhoOwesTable';
import {
  dashboardKeys,
  mapDashboardApiError,
  useDashboardOverdueQuery,
  useDashboardSummaryQuery,
  useDashboardWhoOwesQuery,
  useRecentPaymentsQuery,
  useUpcomingDuesQuery,
  useVacantUnitsQuery,
} from './api';
import {
  formatMonthLong,
  formatMonthShort,
  getCurrentMonthIst,
  isValidMonthParam,
  readStoredPropertyFilter,
  shiftMonth,
  writeStoredPropertyFilter,
  type WhoOwesSort,
} from './schemas';

function getGreeting(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

interface PaymentSheetTarget {
  tenancyId?: string;
  tenancyLabel?: string;
  outstandingPaise?: number;
}

interface ChargeSheetTarget {
  tenancyId?: string;
  tenancyLabel?: string;
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading dashboard" className="flex flex-col gap-gutter-xl">
      <Skeleton className="h-[184px] rounded" />
      <div className="grid grid-cols-1 gap-gutter-xl lg:grid-cols-12">
        <Skeleton className="h-72 rounded lg:col-span-8" />
        <div className="flex flex-col gap-gutter-lg lg:col-span-4">
          <Skeleton className="h-36 rounded" />
          <Skeleton className="h-36 rounded" />
        </div>
      </div>
    </div>
  );
}

export interface DashboardPageProps {
  renderPaymentProofSlot?: RecordPaymentSheetProps['renderProofSlot'];
}

export function DashboardPage({ renderPaymentProofSlot }: DashboardPageProps = {}) {
  const { user } = useAuth();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const reducedMotion = usePrefersReducedMotion();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // Month switcher (URL param ?month=YYYY-MM)
  const urlMonth = searchParams.get('month');
  const activeMonth = isValidMonthParam(urlMonth) ? urlMonth : getCurrentMonthIst();

  // Property filter (URL param ?property_id=... or localStorage)
  const urlPropertyId = searchParams.get('property_id');
  const [storedPropertyId] = useState<string>(() => readStoredPropertyFilter());
  const selectedPropertyId = urlPropertyId ?? storedPropertyId ?? 'all';
  const scopedPropertyId = selectedPropertyId !== 'all' ? selectedPropertyId : undefined;

  const [whoOwesSort, setWhoOwesSort] = useState<WhoOwesSort>('overdue_desc');
  const [selectedTenancyId, setSelectedTenancyId] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [paySheetOpen, setPaySheetOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<PaymentSheetTarget>({});
  const [feeSheetOpen, setFeeSheetOpen] = useState(false);
  const [feeTarget, setFeeTarget] = useState<ChargeSheetTarget>({});

  const pullStartYRef = useRef<number | null>(null);

  const propertiesQuery = useInfinitePropertiesQuery({ limit: 100 });
  const propertiesList = useMemo(
    () => propertiesQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [propertiesQuery.data]
  );

  const summaryQuery = useDashboardSummaryQuery({
    propertyId: scopedPropertyId,
    month: activeMonth,
  });

  // Reset stale property filter if backend returns 404 for a deleted/foreign property
  useEffect(() => {
    if (
      summaryQuery.isError &&
      scopedPropertyId &&
      isApiError(summaryQuery.error) &&
      summaryQuery.error.status === 404
    ) {
      writeStoredPropertyFilter('all');
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('property_id');
          return next;
        },
        { replace: true }
      );
    }
  }, [summaryQuery.isError, summaryQuery.error, scopedPropertyId, setSearchParams]);

  const summary = summaryQuery.data;
  const hasAnyUnits = (summary?.occupancy.total ?? 0) > 0;
  const isNewAccount =
    summary !== undefined &&
    summary.occupancy.total === 0 &&
    !scopedPropertyId &&
    propertiesList.length === 0;

  const isAllCollected =
    summary !== undefined &&
    summary.overdue_paise === 0 &&
    summary.pending_paise === 0 &&
    summary.occupancy.occupied > 0;

  const overdueQuery = useDashboardOverdueQuery(
    { propertyId: scopedPropertyId, sort: 'overdue_desc', limit: 20 },
    !isNewAccount
  );
  const whoOwesQuery = useDashboardWhoOwesQuery(
    { propertyId: scopedPropertyId, sort: whoOwesSort, limit: 20 },
    !isNewAccount && isDesktop
  );
  const recentPaymentsQuery = useRecentPaymentsQuery(
    { propertyId: scopedPropertyId, limit: 6 },
    !isNewAccount
  );
  const upcomingDuesQuery = useUpcomingDuesQuery(
    { propertyId: scopedPropertyId, days: 7 },
    !isNewAccount
  );
  const vacantUnitsQuery = useVacantUnitsQuery({ propertyId: scopedPropertyId }, !isNewAccount);

  const overdueItems = useMemo(
    () => overdueQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [overdueQuery.data]
  );
  const whoOwesItems = useMemo(
    () => whoOwesQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [whoOwesQuery.data]
  );
  const recentPayments = recentPaymentsQuery.data?.items ?? [];
  const upcomingDues = upcomingDuesQuery.data?.items ?? [];
  const vacantUnits = vacantUnitsQuery.data?.items ?? [];

  const propertyOptions = useMemo(
    () => [
      { value: 'all', label: 'All properties' },
      ...propertiesList.map((p) => ({
        value: p.id,
        label: p.name,
      })),
    ],
    [propertiesList]
  );

  const selectedPropertyLabel = useMemo(() => {
    if (!scopedPropertyId) {
      return propertiesList.length > 0
        ? `${propertiesList.length} ${propertiesList.length === 1 ? 'property' : 'properties'}`
        : 'All properties';
    }
    return propertiesList.find((p) => p.id === scopedPropertyId)?.name ?? 'Selected property';
  }, [scopedPropertyId, propertiesList]);

  const occupiedSummaryText = useMemo(() => {
    if (!summary) return undefined;
    const occ = summary.occupancy.occupied;
    const flatLabel = occ === 1 ? 'occupied flat' : 'occupied flats';
    return `${occ} ${flatLabel}`;
  }, [summary]);

  const handleMonthStep = (delta: number) => {
    const nextMonth = shiftMonth(activeMonth, delta);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('month', nextMonth);
        return next;
      },
      { replace: true }
    );
  };

  const handlePropertyChange = (nextPropId: string) => {
    writeStoredPropertyFilter(nextPropId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (!nextPropId || nextPropId === 'all') {
          next.delete('property_id');
        } else {
          next.set('property_id', nextPropId);
        }
        return next;
      },
      { replace: true }
    );
  };

  const invalidateDashboardAndLedger = () => {
    void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    void qc.invalidateQueries({ queryKey: ledgerKeys.all });
    void qc.invalidateQueries({ queryKey: chargeKeys.all });
    void qc.invalidateQueries({ queryKey: paymentKeys.all });
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await qc.invalidateQueries({ queryKey: dashboardKeys.all });
    } finally {
      setIsRefreshing(false);
    }
  };

  const openRecordPayment = (target: PaymentSheetTarget = {}) => {
    setFabOpen(false);
    setPayTarget(target);
    setPaySheetOpen(true);
  };

  const openAddLateFee = (target: ChargeSheetTarget = {}) => {
    setFabOpen(false);
    setFeeTarget(target);
    setFeeSheetOpen(true);
  };

  const firstName = user?.name?.trim().split(/\s+/)[0] || 'Owner';
  const greeting = getGreeting(new Date().getHours());
  const monthShort = formatMonthShort(activeMonth);
  const monthLong = formatMonthLong(activeMonth);

  const headerTitle = isDesktop ? 'Morning ledger' : `${greeting}, ${firstName}`;
  const headerSubtitle = `${monthLong} · ${selectedPropertyLabel}`;

  const controlsBar = (
    <div className="flex flex-wrap items-center gap-gutter-sm">
      {/* Property Filter */}
      <div className="min-w-[148px] flex-1 sm:flex-none sm:w-48">
        <Select
          aria-label="Filter by property"
          value={selectedPropertyId}
          onChange={handlePropertyChange}
          options={propertyOptions}
          className="min-h-[44px] lg:min-h-[36px] py-1.5 text-xs font-medium"
        />
      </div>

      {/* Month Switcher */}
      <div
        className="inline-flex min-h-[44px] lg:min-h-[36px] items-center rounded border border-outline-variant bg-surface-container-lowest"
        role="group"
        aria-label="Select month"
      >
        <button
          type="button"
          onClick={() => handleMonthStep(-1)}
          aria-label="Previous month"
          className="inline-flex h-11 w-11 lg:h-9 lg:w-8 items-center justify-center rounded-l text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <span
          className="px-2.5 font-mono text-mono-sm text-on-surface tabular-nums whitespace-nowrap"
          data-testid="active-month-label"
        >
          {monthShort}
        </span>
        <button
          type="button"
          onClick={() => handleMonthStep(1)}
          aria-label="Next month"
          className="inline-flex h-11 w-11 lg:h-9 lg:w-8 items-center justify-center rounded-r text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Refresh button */}
      <button
        type="button"
        onClick={() => {
          void handleRefresh();
        }}
        disabled={isRefreshing || !isOnline}
        aria-label="Refresh dashboard"
        title="Refresh"
        className="inline-flex h-11 w-11 lg:h-9 lg:w-9 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface disabled:opacity-45 transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <RefreshCw
          className={cn('h-4 w-4', isRefreshing && !reducedMotion && 'animate-spin')}
          aria-hidden="true"
        />
      </button>
    </div>
  );

  return (
    <>
      <PageHeader
        title={headerTitle}
        subtitle={headerSubtitle}
        actions={
          isDesktop ? (
            <div className="flex items-center gap-gutter-sm">
              {controlsBar}
              <Button
                type="button"
                size="sm"
                disabled={!isOnline}
                leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                onClick={() => openRecordPayment()}
              >
                Record payment
              </Button>
            </div>
          ) : undefined
        }
      />

      <div
        className="mx-auto max-w-[1160px] flex flex-col gap-gutter-xl lg:gap-section px-gutter-md py-gutter-lg pb-24 lg:px-page-margin lg:py-gutter-xl lg:pb-gutter-xl"
        onTouchStart={(e) => {
          if (window.scrollY === 0) {
            pullStartYRef.current = e.touches[0]?.clientY ?? null;
          }
        }}
        onTouchEnd={(e) => {
          if (pullStartYRef.current === null) return;
          const endY = e.changedTouches[0]?.clientY ?? pullStartYRef.current;
          if (endY - pullStartYRef.current > 85 && window.scrollY === 0 && isOnline) {
            void handleRefresh();
          }
          pullStartYRef.current = null;
        }}
      >
        {/* Mobile Controls Row */}
        {!isDesktop && <div>{controlsBar}</div>}

        {summaryQuery.isPending ? (
          <DashboardSkeleton />
        ) : summaryQuery.isError ? (
          (() => {
            const errInfo = mapDashboardApiError(summaryQuery.error);
            return (
              <ErrorState
                title="Unable to load dashboard"
                message={errInfo.message}
                requestId={errInfo.requestId}
                onRetry={() => {
                  void summaryQuery.refetch();
                }}
              />
            );
          })()
        ) : isNewAccount ? (
          <div className="flex flex-col gap-gutter-xl">
            <HeroCollectionCard
              monthShortLabel={monthShort}
              monthLongLabel={monthLong}
              collectedPaise={0}
              expectedPaise={0}
              onOpenInfo={() => setInfoOpen(true)}
            />
            <EmptyState
              icon={<Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
              title={`Welcome to House, ${firstName}`}
              description="Add your first property and flats to start tracking tenancies, monthly rent, and utility bills."
              action={
                <Link to="/properties" className="block sm:inline-block">
                  <Button fullWidth leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}>
                    Add your first property
                  </Button>
                </Link>
              }
            />
          </div>
        ) : (
          <>
            {/* Quiet Morning Ledger Hero Block + Optional Metadata Strip */}
            <div className="flex flex-col gap-gutter-md">
              <HeroCollectionCard
                monthShortLabel={monthShort}
                monthLongLabel={monthLong}
                collectedPaise={summary?.collected_paise ?? 0}
                expectedPaise={summary?.expected_paise ?? 0}
                celebratory={isAllCollected}
                onOpenInfo={() => setInfoOpen(true)}
                propertySummary={occupiedSummaryText}
                breakdown={
                  summary
                    ? {
                        overduePaise: summary.overdue_paise,
                        overdueCount: overdueItems.length,
                        pendingPaise: summary.pending_paise,
                        creditPaise: summary.credit_paise,
                        occupiedCount: summary.occupancy.occupied,
                        totalUnits: summary.occupancy.total,
                        vacantCount: summary.occupancy.vacant,
                        maintenanceCount: summary.occupancy.maintenance,
                      }
                    : undefined
                }
              />

              {/* Subtle Insights & Quick Links Strip */}
              {(isDesktop ||
                (summary &&
                  (summary.deposits_held_paise > 0 || summary.owner_absorbed_paise > 0))) && (
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    {summary && summary.deposits_held_paise > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded border border-outline-variant bg-surface-container-low px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface">
                        <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        <span>Deposits held:</span>
                        <MoneyText
                          paise={summary.deposits_held_paise}
                          size="sm"
                          className="text-mono-sm font-semibold"
                        />
                      </span>
                    )}
                    {summary && summary.owner_absorbed_paise > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded border border-outline-variant bg-surface-container-low px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface">
                        <Zap className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
                        <span>Owner-absorbed bills:</span>
                        <MoneyText
                          paise={summary.owner_absorbed_paise}
                          size="sm"
                          className="text-mono-sm font-semibold"
                        />
                      </span>
                    )}
                  </div>

                  {isDesktop && (
                    <div className="flex items-center gap-gutter-sm">
                      <Link
                        to="/bills"
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest px-3 font-label text-label-sm text-on-surface hover:bg-surface-container-low transition-colors duration-state-change ease-state-change"
                      >
                        <Zap className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        Add bill
                      </Link>
                      <Link
                        to="/tenants"
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest px-3 font-label text-label-sm text-on-surface hover:bg-surface-container-low transition-colors duration-state-change ease-state-change"
                      >
                        <UserPlus className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        Add tenant
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Celebratory "All rent collected!" banner */}
            {isAllCollected && (
              <div
                data-testid="all-collected-banner"
                className="flex flex-col items-center justify-between gap-gutter-md rounded border border-outline-variant bg-paid-container/40 px-gutter-lg py-gutter-lg text-center sm:flex-row sm:text-left"
              >
                <div className="flex flex-col items-center gap-gutter-md sm:flex-row">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-paid-container text-paid-on-container">
                    <PartyPopper className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-headline text-title-lg text-on-surface">
                      All rent collected!
                    </h2>
                    <p className="mt-0.5 font-body text-body-md text-on-surface-variant">
                      Zero overdue or pending balances across all {summary.occupancy.occupied}{' '}
                      occupied {summary.occupancy.occupied === 1 ? 'flat' : 'flats'} for {monthLong}
                      .
                    </p>
                  </div>
                </div>
                <Link to="/money" className="shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    rightIcon={<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    View ledger
                  </Button>
                </Link>
              </div>
            )}

            {/* Asymmetric Ledger Split: Primary Attention Stream + Quiet Property Pulse Rail */}
            <div className="grid grid-cols-1 gap-gutter-xl lg:grid-cols-12 items-start">
              {/* Primary Column (8 cols on desktop) */}
              <div className="flex flex-col gap-gutter-xl lg:col-span-8">
                {/* Mobile Needs Attention Stream */}
                {!isDesktop && (
                  <NeedsAttentionList
                    items={overdueItems}
                    hasNextPage={overdueQuery.hasNextPage}
                    isFetchingNextPage={overdueQuery.isFetchingNextPage}
                    onFetchNextPage={() => {
                      void overdueQuery.fetchNextPage();
                    }}
                    disabled={!isOnline}
                    onRecordPayment={(item) =>
                      openRecordPayment({
                        tenancyId: item.tenancy_id,
                        tenancyLabel: `${item.unit_name} · ${item.tenant_name}`,
                        outstandingPaise: item.outstanding_paise,
                      })
                    }
                    onAddLateFee={(item) =>
                      openAddLateFee({
                        tenancyId: item.tenancy_id,
                        tenancyLabel: `${item.unit_name} · ${item.tenant_name}`,
                      })
                    }
                  />
                )}

                {/* Desktop Sortable Who Owes Ledger Table */}
                {isDesktop && !isAllCollected && (
                  <WhoOwesTable
                    items={whoOwesItems}
                    sort={whoOwesSort}
                    onSortChange={setWhoOwesSort}
                    hasNextPage={whoOwesQuery.hasNextPage}
                    isFetchingNextPage={whoOwesQuery.isFetchingNextPage}
                    onFetchNextPage={() => {
                      void whoOwesQuery.fetchNextPage();
                    }}
                    disabled={!isOnline}
                    selectedTenancyId={selectedTenancyId}
                    onSelectRow={(item) => setSelectedTenancyId(item.tenancy_id)}
                    onRecordPayment={(item) =>
                      openRecordPayment({
                        tenancyId: item.tenancy_id,
                        tenancyLabel: `${item.unit_name} · ${item.tenant_name}`,
                        outstandingPaise: item.outstanding_paise,
                      })
                    }
                    onAddLateFee={(item) =>
                      openAddLateFee({
                        tenancyId: item.tenancy_id,
                        tenancyLabel: `${item.unit_name} · ${item.tenant_name}`,
                      })
                    }
                  />
                )}

                {/* Mobile Upcoming Dues (next 7 days) */}
                {!isDesktop && upcomingDues.length > 0 && (
                  <section aria-labelledby="upcoming-dues-mobile" className="flex flex-col gap-gutter-sm">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <h2
                        id="upcoming-dues-mobile"
                        className="font-headline text-title-lg text-on-surface"
                      >
                        Upcoming dues (7 days)
                      </h2>
                      <MoneyText
                        paise={upcomingDuesQuery.data?.total_outstanding_paise ?? 0}
                        size="sm"
                        tone="muted"
                        className="text-mono-sm font-semibold"
                      />
                    </div>
                    <ul className="divide-y divide-outline-variant border-y border-outline-variant">
                      {upcomingDues.map((due) => (
                        <li
                          key={due.charge_id}
                          className="py-gutter-sm flex items-center justify-between gap-gutter-sm"
                        >
                          <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                            <Link
                              to={`/tenancies/${due.tenancy_id}/ledger`}
                              className="font-body text-body-md font-medium text-on-surface hover:text-primary hover:underline truncate"
                            >
                              {due.unit_name} · {due.tenant_name}
                            </Link>
                            <span className="font-mono text-mono-sm text-on-surface-variant truncate">
                              {due.label} · {formatDate(due.due_date, { style: 'short' })} (
                              {due.days_until_due === 0 ? 'today' : `in ${due.days_until_due}d`})
                            </span>
                          </div>
                          <div className="flex items-center gap-gutter-sm shrink-0">
                            <MoneyText
                              paise={due.outstanding_paise}
                              size="sm"
                              className="font-semibold text-on-surface"
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={!isOnline}
                              className="min-h-[44px]"
                              onClick={() =>
                                openRecordPayment({
                                  tenancyId: due.tenancy_id,
                                  tenancyLabel: `${due.unit_name} · ${due.tenant_name}`,
                                  outstandingPaise: due.outstanding_paise,
                                })
                              }
                            >
                              Pay
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Empty properties-filtered state when selected property has no units */}
                {!hasAnyUnits && scopedPropertyId && (
                  <EmptyState
                    icon={<DoorOpen className="h-7 w-7" aria-hidden="true" />}
                    title="No flats in this property"
                    description="Add flats to this property to track occupancy, rent, and utility splits."
                    action={
                      <Link to={`/properties/${scopedPropertyId}`}>
                        <Button leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}>
                          Add flats
                        </Button>
                      </Link>
                    }
                  />
                )}
              </div>

              {/* Secondary Column: Quiet Property Pulse Rail (4 cols on desktop) */}
              <aside
                aria-label="Property pulse"
                className="flex flex-col gap-gutter-xl lg:col-span-4"
              >
                {/* Desktop Upcoming Dues */}
                {isDesktop && (
                  <section aria-labelledby="upcoming-dues-desktop" className="flex flex-col gap-gutter-md">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <h2
                        id="upcoming-dues-desktop"
                        className="font-headline text-title-lg text-on-surface"
                      >
                        Upcoming dues
                      </h2>
                      <MoneyText
                        paise={upcomingDuesQuery.data?.total_outstanding_paise ?? 0}
                        size="sm"
                        tone="muted"
                        className="text-mono-sm font-semibold"
                      />
                    </div>
                    {upcomingDues.length === 0 ? (
                      <p className="border-y border-outline-variant py-gutter-md font-body text-body-md text-on-surface-variant">
                        No open charges due in the next 7 days.
                      </p>
                    ) : (
                      <ul className="divide-y divide-outline-variant border-y border-outline-variant">
                        {upcomingDues.map((due) => (
                          <li
                            key={due.charge_id}
                            className="py-gutter-sm flex items-center justify-between gap-gutter-sm"
                          >
                            <div className="flex items-center gap-gutter-sm min-w-0 flex-1">
                              <CalendarClock
                                className="h-4 w-4 text-on-surface-variant shrink-0"
                                aria-hidden="true"
                              />
                              <div className="min-w-0 flex flex-col">
                                <Link
                                  to={`/tenancies/${due.tenancy_id}/ledger`}
                                  className="font-body text-body-md text-on-surface hover:text-primary hover:underline truncate"
                                >
                                  {due.unit_name} · {due.tenant_name}
                                </Link>
                                <span className="font-mono text-mono-sm text-on-surface-variant truncate">
                                  {due.label} · {formatDate(due.due_date, { style: 'short' })}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-gutter-sm shrink-0">
                              <MoneyText
                                paise={due.outstanding_paise}
                                size="sm"
                                className="font-semibold text-on-surface"
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={!isOnline}
                                onClick={() =>
                                  openRecordPayment({
                                    tenancyId: due.tenancy_id,
                                    tenancyLabel: `${due.unit_name} · ${due.tenant_name}`,
                                    outstandingPaise: due.outstanding_paise,
                                  })
                                }
                              >
                                Pay
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}

                {/* Recent Settlements */}
                <section aria-labelledby="recent-payments-heading" className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <h2
                      id="recent-payments-heading"
                      className="font-headline text-title-lg text-on-surface"
                    >
                      Recent settlements
                    </h2>
                    <Link
                      to="/money"
                      className="font-label text-label-sm text-primary hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  {recentPayments.length === 0 ? (
                    <p className="border-y border-outline-variant py-gutter-md font-body text-body-md text-on-surface-variant">
                      No confirmed payments recorded yet.
                    </p>
                  ) : (
                    <ul
                      className="divide-y divide-outline-variant border-y border-outline-variant"
                      data-testid="recent-payments-list"
                    >
                      {recentPayments.map((pay) => (
                        <li key={pay.id}>
                          <Link
                            to={`/tenancies/${pay.tenancy_id}/ledger`}
                            className="py-gutter-sm flex items-center justify-between gap-gutter-sm hover:bg-surface-container-low transition-colors duration-state-change ease-state-change px-1 -mx-1 rounded"
                          >
                            <div className="min-w-0 flex-1 flex flex-col">
                              <span className="font-body text-body-md text-on-surface truncate">
                                {pay.unit_name} · {pay.tenant_name}
                              </span>
                              <span className="font-label text-label-sm text-on-surface-variant truncate">
                                {PAYMENT_MODE_LABELS[pay.mode]} ·{' '}
                                {formatDate(pay.paid_on, { style: 'short' })}
                                {pay.property_name ? ` · ${pay.property_name}` : ''}
                              </span>
                            </div>
                            <div className="flex items-center gap-gutter-sm shrink-0">
                              <MoneyText
                                paise={pay.amount_paise}
                                size="sm"
                                className="font-semibold text-on-surface"
                              />
                              <StatusChip status="paid" showDot={false} label="Paid" />
                            </div>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* Quiet Vacant Flats Folio */}
                <section aria-labelledby="vacant-flats-heading" className="flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <h2
                      id="vacant-flats-heading"
                      className="font-headline text-title-lg text-on-surface"
                    >
                      Vacant units ({vacantUnits.length})
                    </h2>
                    <Link
                      to="/units"
                      className="font-label text-label-sm text-primary hover:underline"
                    >
                      All flats
                    </Link>
                  </div>

                  {vacantUnits.length === 0 ? (
                    <div className="flex items-center gap-gutter-sm rounded border border-outline-variant bg-surface-container-low px-gutter-md py-gutter-sm font-body text-body-md text-on-surface-variant">
                      <StatusChip status="occupied" showDot={false} label="100% leased" />
                      <span>No vacant flats right now.</span>
                    </div>
                  ) : isDesktop ? (
                    <div className="flex flex-col gap-gutter-sm" data-testid="vacant-flats-list">
                      {vacantUnits.map((unit) => (
                        <Link
                          key={unit.unit_id}
                          to={`/units/${unit.unit_id}`}
                          className="rounded border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-xs hover:bg-surface-container transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <div className="flex items-center justify-between gap-gutter-sm">
                            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                              {formatMoney(unit.listed_rent_paise)}/mo
                            </span>
                            <StatusChip status="vacant" showDot={false} label="Vacant" />
                          </div>
                          <span className="font-title text-title-md text-on-surface truncate">
                            {unit.unit_name} · {unit.property_name}
                          </span>
                          <span className="font-body text-body-md text-on-surface-variant truncate">
                            {unit.vacant_since
                              ? `Empty since ${formatDate(unit.vacant_since, { style: 'short' })} · Ready to assign`
                              : 'Ready to assign a new tenancy'}
                          </span>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-gutter-sm" data-testid="vacant-flats-chips">
                      {vacantUnits.map((unit) => (
                        <Link
                          key={unit.unit_id}
                          to={`/units/${unit.unit_id}`}
                          className="rounded border border-outline-variant bg-surface-container-low p-gutter-md min-h-[44px] flex flex-col gap-gutter-xs hover:bg-surface-container transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <div className="flex items-center justify-between gap-gutter-sm">
                            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                              {formatMoney(unit.listed_rent_paise)}/mo
                            </span>
                            <StatusChip status="vacant" showDot={false} label="Vacant" />
                          </div>
                          <span className="font-title text-title-md text-on-surface">
                            {unit.unit_name} · {unit.property_name}
                          </span>
                          <span className="font-body text-body-md text-on-surface-variant">
                            {unit.vacant_since
                              ? `Empty since ${formatDate(unit.vacant_since, { style: 'short' })} · Ready to assign`
                              : 'Ready to assign'}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </section>
              </aside>
            </div>
          </>
        )}
      </div>

      {/* Mobile Quick Actions FAB */}
      {fabOpen && (
        <div
          className="fixed inset-0 z-sticky bg-inverse-surface/35 backdrop-blur-[1px] lg:hidden"
          onClick={() => setFabOpen(false)}
          aria-hidden="true"
        />
      )}

      <div className="fixed right-4 bottom-[calc(76px+env(safe-area-inset-bottom))] z-sticky flex flex-col items-end gap-gutter-sm lg:hidden">
        {fabOpen && (
          <div role="menu" aria-label="Quick actions" className="flex flex-col items-end gap-gutter-sm">
            <button
              type="button"
              role="menuitem"
              disabled={!isOnline}
              onClick={() => openRecordPayment()}
              className="inline-flex min-h-[44px] items-center gap-gutter-sm rounded border border-outline-variant bg-surface-container-lowest px-gutter-md py-gutter-sm font-label text-label-sm text-on-surface shadow-md hover:bg-surface-container-low disabled:opacity-50"
            >
              <IndianRupee className="h-4 w-4 text-primary" aria-hidden="true" />
              Record payment
            </button>
            <Link
              to="/bills"
              role="menuitem"
              onClick={() => setFabOpen(false)}
              className="inline-flex min-h-[44px] items-center gap-gutter-sm rounded border border-outline-variant bg-surface-container-lowest px-gutter-md py-gutter-sm font-label text-label-sm text-on-surface shadow-md hover:bg-surface-container-low"
            >
              <Zap className="h-4 w-4 text-secondary" aria-hidden="true" />
              Add bill
            </Link>
            <Link
              to="/tenants"
              role="menuitem"
              onClick={() => setFabOpen(false)}
              className="inline-flex min-h-[44px] items-center gap-gutter-sm rounded border border-outline-variant bg-surface-container-lowest px-gutter-md py-gutter-sm font-label text-label-sm text-on-surface shadow-md hover:bg-surface-container-low"
            >
              <UserPlus className="h-4 w-4 text-primary" aria-hidden="true" />
              Add tenant
            </Link>
          </div>
        )}

        <button
          type="button"
          aria-label={fabOpen ? 'Close quick actions' : 'Quick actions'}
          aria-expanded={fabOpen}
          onClick={() => setFabOpen((prev) => !prev)}
          className={cn(
            'flex h-14 w-14 items-center justify-center rounded-lg bg-primary text-on-primary shadow-md transition-transform duration-state-change ease-state-change active:scale-95',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2'
          )}
        >
          {fabOpen ? (
            <X className="h-6 w-6" aria-hidden="true" />
          ) : (
            <Plus className="h-6 w-6" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Info Sheet */}
      <DashboardInfoSheet open={infoOpen} onOpenChange={setInfoOpen} />

      {/* <= 2-Tap Payment Sheet */}
      <RecordPaymentSheet
        open={paySheetOpen}
        onOpenChange={setPaySheetOpen}
        tenancyId={payTarget.tenancyId}
        tenancyLabel={payTarget.tenancyLabel}
        outstandingPaise={payTarget.outstandingPaise}
        renderProofSlot={renderPaymentProofSlot}
        onSuccess={() => {
          invalidateDashboardAndLedger();
        }}
      />

      {/* <= 2-Tap Late Fee Charge Sheet */}
      <AddChargeSheet
        open={feeSheetOpen}
        onOpenChange={setFeeSheetOpen}
        tenancyId={feeTarget.tenancyId}
        tenancyLabel={feeTarget.tenancyLabel}
        defaultType="late_fee"
        defaultLabel="Late fee"
        onCreated={() => {
          invalidateDashboardAndLedger();
        }}
      />
    </>
  );
}
