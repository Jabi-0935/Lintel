import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CreditCard,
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
import { StatCard } from '@/components/StatCard';
import { StatusChip } from '@/components/StatusChip';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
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
    <div aria-busy="true" aria-label="Loading dashboard" className="space-y-4">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <Skeleton className="h-[136px] rounded-xl lg:col-span-4" />
        <div className="grid grid-cols-2 gap-3 lg:col-span-8 xl:grid-cols-4">
          <Skeleton className="h-[108px] rounded-lg" />
          <Skeleton className="h-[108px] rounded-lg" />
          <Skeleton className="h-[108px] rounded-lg" />
          <Skeleton className="h-[108px] rounded-lg" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Skeleton className="h-72 rounded-lg lg:col-span-7 xl:col-span-8" />
        <div className="space-y-4 lg:col-span-5 xl:col-span-4">
          <Skeleton className="h-36 rounded-lg" />
          <Skeleton className="h-36 rounded-lg" />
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
      { value: 'all', label: 'All Properties' },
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

  const headerTitle = isDesktop ? 'Home Dashboard' : `${greeting}, ${firstName}`;
  const headerSubtitle = `${monthLong} · ${selectedPropertyLabel}`;

  const controlsBar = (
    <div className="flex flex-wrap items-center gap-2">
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
        className="inline-flex min-h-[44px] lg:min-h-[36px] items-center rounded-md border border-border bg-surface shadow-sm"
        role="group"
        aria-label="Select month"
      >
        <button
          type="button"
          onClick={() => handleMonthStep(-1)}
          aria-label="Previous month"
          className="inline-flex h-11 w-11 lg:h-9 lg:w-8 items-center justify-center rounded-l-md text-text-muted hover:bg-surface-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <span
          className="px-2.5 text-xs font-semibold text-text tabular-nums whitespace-nowrap"
          data-testid="active-month-label"
        >
          {monthShort}
        </span>
        <button
          type="button"
          onClick={() => handleMonthStep(1)}
          aria-label="Next month"
          className="inline-flex h-11 w-11 lg:h-9 lg:w-8 items-center justify-center rounded-r-md text-text-muted hover:bg-surface-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
        className="inline-flex h-11 w-11 lg:h-9 lg:w-9 items-center justify-center rounded-md border border-border bg-surface text-text-muted hover:bg-surface-muted hover:text-text disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
            <div className="flex items-center gap-2">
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
        className="mx-auto max-w-[1200px] space-y-4 px-4 py-4 pb-24 lg:space-y-5 lg:px-7 lg:py-6 lg:pb-8"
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
        {/* Mobile Controls + Quick Actions Row */}
        {!isDesktop && <div className="space-y-2.5">{controlsBar}</div>}

        {/* Desktop Quick Action Shortcuts Strip */}
        {isDesktop && !isNewAccount && (
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
              {summary && summary.deposits_held_paise > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 font-medium text-text">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  Deposits held:{' '}
                  <MoneyText
                    paise={summary.deposits_held_paise}
                    size="sm"
                    className="text-xs font-semibold"
                  />
                </span>
              )}
              {summary && summary.owner_absorbed_paise > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 font-medium text-text">
                  <Zap className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                  Owner-absorbed bills:{' '}
                  <MoneyText
                    paise={summary.owner_absorbed_paise}
                    size="sm"
                    className="text-xs font-semibold"
                  />
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Link
                to="/bills"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-semibold text-text hover:bg-surface-muted transition-colors"
              >
                <Zap className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Add bill
              </Link>
              <Link
                to="/tenants"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-semibold text-text hover:bg-surface-muted transition-colors"
              >
                <UserPlus className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Add tenant
              </Link>
            </div>
          </div>
        )}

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
          <>
            <HeroCollectionCard
              monthShortLabel={monthShort}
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
          </>
        ) : (
          <>
            {/* Top KPI Row: Hero + 4 StatCards */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
              <div className="lg:col-span-5 xl:col-span-4">
                <HeroCollectionCard
                  monthShortLabel={monthShort}
                  collectedPaise={summary?.collected_paise ?? 0}
                  expectedPaise={summary?.expected_paise ?? 0}
                  celebratory={isAllCollected}
                  onOpenInfo={() => setInfoOpen(true)}
                  className="h-full"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:col-span-7 xl:col-span-8 xl:grid-cols-4">
                <StatCard
                  label="Overdue"
                  moneyPaise={summary?.overdue_paise ?? 0}
                  tone={(summary?.overdue_paise ?? 0) > 0 ? 'danger' : 'default'}
                  sublabel={
                    overdueItems.length > 0
                      ? `${overdueItems.length} ${overdueItems.length === 1 ? 'tenancy' : 'tenancies'} past grace`
                      : 'No overdue dues'
                  }
                />
                <StatCard
                  label="Pending"
                  moneyPaise={summary?.pending_paise ?? 0}
                  sublabel={`Due in ${monthShort}`}
                />
                <StatCard
                  label="Credit"
                  moneyPaise={summary?.credit_paise ?? 0}
                  tone={(summary?.credit_paise ?? 0) > 0 ? 'success' : 'default'}
                  sublabel="Advance balance"
                />
                <StatCard
                  label="Occupancy"
                  value={`${summary?.occupancy.occupied ?? 0} / ${summary?.occupancy.total ?? 0}`}
                  sublabel={`${summary?.occupancy.vacant ?? 0} vacant · ${summary?.occupancy.maintenance ?? 0} maint.`}
                />
              </div>
            </div>

            {/* Mobile optional insights pills */}
            {!isDesktop &&
              summary &&
              (summary.deposits_held_paise > 0 || summary.owner_absorbed_paise > 0) && (
                <div className="flex flex-wrap items-center gap-2">
                  {summary.deposits_held_paise > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-text">
                      <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      Deposits held:{' '}
                      <MoneyText
                        paise={summary.deposits_held_paise}
                        size="sm"
                        className="text-xs font-semibold"
                      />
                    </span>
                  )}
                  {summary.owner_absorbed_paise > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-text">
                      <Zap className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                      Owner-absorbed:{' '}
                      <MoneyText
                        paise={summary.owner_absorbed_paise}
                        size="sm"
                        className="text-xs font-semibold"
                      />
                    </span>
                  )}
                </div>
              )}

            {/* Celebratory "All collected!" banner when overdue === 0 && pending === 0 */}
            {isAllCollected && (
              <Card
                data-testid="all-collected-banner"
                className="flex flex-col items-center justify-between gap-4 border-success/25 bg-status-paid-bg/45 px-5 py-6 text-center sm:flex-row sm:text-left"
              >
                <div className="flex flex-col items-center gap-3 sm:flex-row">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-status-paid-bg text-status-paid-fg">
                    <PartyPopper className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-text">All rent collected!</h2>
                    <p className="mt-0.5 text-xs text-text-muted">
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
              </Card>
            )}

            {/* Main Content: Mobile list stack vs Desktop Master-Detail */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-5">
              {/* Primary column */}
              <div className="space-y-4 lg:col-span-7 xl:col-span-8">
                {/* Mobile Needs Attention */}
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

                {/* Desktop Sortable Who Owes Table */}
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
                  <section aria-labelledby="upcoming-dues-mobile" className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <CalendarClock className="h-4 w-4 text-warning" aria-hidden="true" />
                        <h2 id="upcoming-dues-mobile" className="text-sm font-semibold text-text">
                          Upcoming Dues (7 days)
                        </h2>
                      </div>
                      <MoneyText
                        paise={upcomingDuesQuery.data?.total_outstanding_paise ?? 0}
                        size="sm"
                        tone="muted"
                        className="text-xs font-semibold"
                      />
                    </div>
                    <Card padding="none" className="divide-y divide-border overflow-hidden">
                      {upcomingDues.map((due) => (
                        <div
                          key={due.charge_id}
                          className="flex items-center justify-between gap-3 px-4 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <Link
                              to={`/tenancies/${due.tenancy_id}/ledger`}
                              className="text-sm font-semibold text-text hover:text-primary hover:underline truncate block"
                            >
                              {due.unit_name} · {due.tenant_name}
                            </Link>
                            <p className="mt-0.5 text-xs text-text-muted truncate">
                              {due.label} · Due {formatDate(due.due_date, { style: 'short' })} (
                              {due.days_until_due === 0 ? 'today' : `in ${due.days_until_due}d`})
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <MoneyText
                              paise={due.outstanding_paise}
                              size="sm"
                              className="font-bold"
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
                        </div>
                      ))}
                    </Card>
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

              {/* Secondary column: Upcoming (desktop), Recent Payments, Vacant Flats */}
              <div className="space-y-4 lg:col-span-5 xl:col-span-4">
                {/* Desktop Upcoming Dues */}
                {isDesktop && (
                  <Card padding="none" className="overflow-hidden">
                    <div className="flex items-center justify-between border-b border-border px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <CalendarClock className="h-4 w-4 text-warning" aria-hidden="true" />
                        <h2 className="text-sm font-semibold text-text">Upcoming Dues (7d)</h2>
                      </div>
                      <MoneyText
                        paise={upcomingDuesQuery.data?.total_outstanding_paise ?? 0}
                        size="sm"
                        tone="muted"
                        className="text-xs font-semibold"
                      />
                    </div>
                    {upcomingDues.length === 0 ? (
                      <p className="px-4 py-4 text-xs text-text-muted">
                        No open charges due in the next 7 days.
                      </p>
                    ) : (
                      <div className="divide-y divide-border">
                        {upcomingDues.map((due) => (
                          <div
                            key={due.charge_id}
                            className="flex items-center justify-between gap-2 px-4 py-3"
                          >
                            <div className="min-w-0 flex-1">
                              <Link
                                to={`/tenancies/${due.tenancy_id}/ledger`}
                                className="text-xs font-semibold text-text hover:text-primary hover:underline truncate block"
                              >
                                {due.unit_name} · {due.tenant_name}
                              </Link>
                              <p className="mt-0.5 text-[11px] text-text-muted truncate">
                                {due.label} · {formatDate(due.due_date, { style: 'short' })}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <MoneyText
                                paise={due.outstanding_paise}
                                size="sm"
                                className="text-xs font-bold"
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
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                )}

                {/* Recent Payments */}
                <section aria-labelledby="recent-payments-heading">
                  <Card padding="none" className="overflow-hidden">
                    <div className="flex items-center justify-between border-b border-border px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <CreditCard className="h-4 w-4 text-success" aria-hidden="true" />
                        <h2
                          id="recent-payments-heading"
                          className="text-sm font-semibold text-text"
                        >
                          Recent Payments
                        </h2>
                      </div>
                      <Link to="/money" className="text-xs font-semibold text-link hover:underline">
                        Money tab
                      </Link>
                    </div>
                    {recentPayments.length === 0 ? (
                      <p className="px-4 py-4 text-xs text-text-muted">
                        No confirmed payments recorded yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-border" data-testid="recent-payments-list">
                        {recentPayments.map((pay) => (
                          <Link
                            key={pay.id}
                            to={`/tenancies/${pay.tenancy_id}/ledger`}
                            className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-subtle transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-text truncate">
                                {pay.unit_name} · {pay.tenant_name}
                              </p>
                              <p className="mt-0.5 text-[11px] text-text-muted truncate">
                                {formatDate(pay.paid_on, { style: 'short' })} ·{' '}
                                {PAYMENT_MODE_LABELS[pay.mode]}
                                {pay.property_name ? ` · ${pay.property_name}` : ''}
                              </p>
                            </div>
                            <MoneyText
                              paise={pay.amount_paise}
                              size="sm"
                              tone="positive"
                              showSign
                              className="text-xs font-semibold shrink-0"
                            />
                          </Link>
                        ))}
                      </div>
                    )}
                  </Card>
                </section>

                {/* Vacant Flats */}
                <section aria-labelledby="vacant-flats-heading">
                  <Card padding="sm" className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <DoorOpen className="h-4 w-4 text-text-muted" aria-hidden="true" />
                        <h2 id="vacant-flats-heading" className="text-sm font-semibold text-text">
                          Vacant Flats ({vacantUnits.length})
                        </h2>
                      </div>
                      <Link to="/units" className="text-xs font-semibold text-link hover:underline">
                        All flats
                      </Link>
                    </div>

                    {vacantUnits.length === 0 ? (
                      <div className="flex items-center gap-2 py-1 text-xs text-text-muted">
                        <StatusChip status="occupied" label="100% leased" />
                        <span>No vacant flats right now.</span>
                      </div>
                    ) : isDesktop ? (
                      <div className="space-y-2" data-testid="vacant-flats-list">
                        {vacantUnits.map((unit) => (
                          <Link
                            key={unit.unit_id}
                            to={`/units/${unit.unit_id}`}
                            className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface-subtle px-3 py-2.5 hover:border-primary/40 transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-text truncate">
                                {unit.property_name} · {unit.unit_name}
                              </p>
                              <p className="mt-0.5 text-[11px] text-text-muted truncate">
                                {unit.vacant_since
                                  ? `Vacant since ${formatDate(unit.vacant_since, { style: 'short' })}`
                                  : 'Ready for first tenancy'}
                              </p>
                            </div>
                            <span className="text-xs font-semibold text-text tabular-nums shrink-0">
                              {formatMoney(unit.listed_rent_paise)}/mo
                            </span>
                          </Link>
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2" data-testid="vacant-flats-chips">
                        {vacantUnits.map((unit) => (
                          <Link
                            key={unit.unit_id}
                            to={`/units/${unit.unit_id}`}
                            className="inline-flex min-h-[44px] flex-col justify-center rounded-xl border border-border bg-surface-subtle px-3 py-1.5 text-left hover:border-primary/40 transition-colors"
                          >
                            <span className="text-xs font-semibold text-text tabular-nums">
                              {unit.unit_name} · {formatMoney(unit.listed_rent_paise)}
                            </span>
                            <span className="text-[10px] text-text-muted">
                              {unit.vacant_since
                                ? `Since ${formatDate(unit.vacant_since, { style: 'short' })}`
                                : unit.property_name}
                            </span>
                          </Link>
                        ))}
                      </div>
                    )}
                  </Card>
                </section>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Mobile Quick Actions FAB */}
      {fabOpen && (
        <div
          className="fixed inset-0 z-sticky bg-neutral-950/35 backdrop-blur-[1px] lg:hidden"
          onClick={() => setFabOpen(false)}
          aria-hidden="true"
        />
      )}

      <div className="fixed right-4 bottom-[calc(76px+env(safe-area-inset-bottom))] z-sticky flex flex-col items-end gap-2 lg:hidden">
        {fabOpen && (
          <div role="menu" aria-label="Quick actions" className="flex flex-col items-end gap-2">
            <button
              type="button"
              role="menuitem"
              disabled={!isOnline}
              onClick={() => openRecordPayment()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-surface px-4 py-2 text-xs font-semibold text-text shadow-lg border border-border hover:bg-surface-muted disabled:opacity-50"
            >
              <IndianRupee className="h-4 w-4 text-primary" aria-hidden="true" />
              Record payment
            </button>
            <Link
              to="/bills"
              role="menuitem"
              onClick={() => setFabOpen(false)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-surface px-4 py-2 text-xs font-semibold text-text shadow-lg border border-border hover:bg-surface-muted"
            >
              <Zap className="h-4 w-4 text-warning" aria-hidden="true" />
              Add bill
            </Link>
            <Link
              to="/tenants"
              role="menuitem"
              onClick={() => setFabOpen(false)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-surface px-4 py-2 text-xs font-semibold text-text shadow-lg border border-border hover:bg-surface-muted"
            >
              <UserPlus className="h-4 w-4 text-success" aria-hidden="true" />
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
            'flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-white shadow-lg transition-transform active:scale-95',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2'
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
