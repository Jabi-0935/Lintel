import { useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Check, CheckCircle2, IndianRupee, Plus, Receipt, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { AddChargeSheet } from '@/features/charges/AddChargeSheet';
import { ChargeDetailSheet } from '@/features/charges/ChargeDetailSheet';
import { useChargesListQuery } from '@/features/charges/api';
import { getChargeChipState, type ChargeOut } from '@/features/charges/schemas';
import {
  RecordPaymentSheet,
  type RecordPaymentSheetProps,
} from '@/features/payments/RecordPaymentSheet';
import { useInfinitePropertiesQuery } from '@/features/properties/api';
import { isApiError } from '@/lib/apiClient';
import { formatDate } from '@/lib/format';
import { cn, useIsDesktop } from '@/lib/utils';

type MoneyTabKey = 'overdue' | 'due_soon' | 'paid';

export interface MoneyTabPageProps {
  /**
   * Reserved extension slot for Phase 5 (`M5-FE`) to mount a Bills shortcut or inline tab panel.
   */
  renderBillsAction?: () => ReactNode;
  renderPaymentProofSlot?: RecordPaymentSheetProps['renderProofSlot'];
}

interface MoneyChargeRowProps {
  charge: ChargeOut;
  disabled: boolean;
  onOpenDetail: () => void;
  onRecordPayment: () => void;
  onAddLateFee: () => void;
}

function MoneyChargeRow({
  charge,
  disabled,
  onOpenDetail,
  onRecordPayment,
  onAddLateFee,
}: MoneyChargeRowProps) {
  const [swipedOpen, setSwipedOpen] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const chip = getChargeChipState(charge);
  const canPay =
    charge.status !== 'paid' && charge.status !== 'cancelled' && charge.outstanding_paise > 0;
  const displayPaise = charge.status === 'paid' ? charge.amount_paise : charge.outstanding_paise;
  const titleText =
    [charge.unit_name, charge.tenant_name].filter(Boolean).join(' · ') || charge.label;

  const isOverdue = charge.is_overdue && charge.status !== 'paid' && charge.status !== 'cancelled';
  const amountTone =
    charge.status === 'paid' ? 'positive' : isOverdue ? 'danger' : 'default';

  return (
    <div className="relative overflow-hidden border-b border-outline-variant last:border-b-0">
      {canPay && (
        <div
          className={cn(
            'absolute inset-y-0 right-0 flex items-center bg-paid px-3 transition-opacity duration-state-change ease-state-change lg:hidden',
            swipedOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          )}
        >
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setSwipedOpen(false);
              onRecordPayment();
            }}
            className="flex min-h-[44px] items-center gap-1.5 px-2 font-label text-label-sm text-paid-on"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            Mark Paid
          </button>
        </div>
      )}

      <div
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          if (!canPay || touchStartX.current === null) return;
          const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
          const deltaX = touchStartX.current - endX;
          if (deltaX > 48) setSwipedOpen(true);
          if (deltaX < -32) setSwipedOpen(false);
          touchStartX.current = null;
        }}
        className={cn(
          'relative flex flex-col gap-gutter-sm bg-surface-container-lowest px-gutter-md py-gutter-md transition-all duration-state-change ease-state-change hover:bg-surface-container-low/60 lg:flex-row lg:items-center lg:justify-between',
          swipedOpen && '-translate-x-28 lg:translate-x-0'
        )}
      >
        <div className="flex items-start justify-between gap-gutter-md min-w-0 flex-1">
          <div className="flex items-start gap-gutter-lg min-w-0 flex-1">
            <span className="hidden lg:inline-block font-mono text-mono-sm text-on-surface-variant tabular-nums w-16 pt-0.5 shrink-0">
              {formatDate(charge.due_date, { style: 'short' })}
            </span>
            <button
              type="button"
              onClick={onOpenDetail}
              className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
            >
              <div className="flex flex-wrap items-center gap-gutter-xs">
                <span className="font-title text-title-md text-on-surface truncate">
                  {titleText}
                </span>
                {charge.is_edited && <Badge tone="neutral">Edited</Badge>}
              </div>
              <p className="mt-0.5 font-body text-body-md text-on-surface-variant truncate">
                {charge.label} ·{' '}
                <span className="font-mono text-mono-sm tabular-nums">
                  Due {formatDate(charge.due_date, { style: 'short' })}
                </span>
                {charge.property_name ? ` · ${charge.property_name}` : ''}
              </p>
            </button>
          </div>

          <div className="text-right shrink-0 lg:hidden">
            <MoneyText
              paise={displayPaise}
              size="sm"
              tone={amountTone}
              showSign={charge.status === 'paid'}
            />
            <div className="mt-1 flex justify-end">
              <StatusChip status={chip.status} label={chip.label} />
            </div>
          </div>
        </div>

        {/* Desktop structured columns & quick actions */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm lg:justify-end lg:gap-gutter-md shrink-0">
          <div className="hidden lg:flex lg:items-center lg:gap-gutter-md">
            <StatusChip status={chip.status} label={chip.label} />
            <MoneyText
              paise={displayPaise}
              size="sm"
              tone={amountTone}
              showSign={charge.status === 'paid'}
              className="min-w-[88px] text-right"
            />
          </div>

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <Link
              to={`/tenancies/${charge.tenancy_id}/ledger`}
              className="inline-flex min-h-[44px] lg:min-h-[36px] items-center rounded border border-transparent px-2.5 font-label text-label-sm text-primary transition-colors duration-state-change ease-state-change hover:border-outline-variant hover:bg-surface-container-low"
            >
              Ledger
            </Link>

            {isOverdue && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={onAddLateFee}
              >
                Add late fee
              </Button>
            )}

            {canPay && (
              <Button type="button" size="sm" disabled={disabled} onClick={onRecordPayment}>
                Record payment
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function MoneyTabPage({
  renderBillsAction,
  renderPaymentProofSlot,
}: MoneyTabPageProps = {}) {
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();

  const [activeTab, setActiveTab] = useState<MoneyTabKey>('overdue');
  const [propertyId, setPropertyId] = useState<string>('all');
  const [recordPayOpen, setRecordPayOpen] = useState(false);
  const [payTargetCharge, setPayTargetCharge] = useState<ChargeOut | null>(null);
  const [addChargeOpen, setAddChargeOpen] = useState(false);
  const [lateFeeTarget, setLateFeeTarget] = useState<ChargeOut | null>(null);
  const [detailCharge, setDetailCharge] = useState<ChargeOut | null>(null);

  const propertiesQuery = useInfinitePropertiesQuery({ limit: 100 });
  const chargesQuery = useChargesListQuery({
    propertyId: propertyId !== 'all' ? propertyId : undefined,
    limit: 100,
  });

  const charges = useMemo(() => chargesQuery.data?.items ?? [], [chargesQuery.data]);

  const overdueCharges = useMemo(
    () => charges.filter((c) => c.is_overdue && c.status !== 'paid' && c.status !== 'cancelled'),
    [charges]
  );

  const dueSoonCharges = useMemo(
    () => charges.filter((c) => !c.is_overdue && (c.status === 'unpaid' || c.status === 'partial')),
    [charges]
  );

  const paidCharges = useMemo(() => charges.filter((c) => c.status === 'paid'), [charges]);

  const receivedTotalPaise = useMemo(
    () => paidCharges.reduce((sum, c) => sum + c.amount_paise, 0),
    [paidCharges]
  );
  const pendingTotalPaise = useMemo(
    () => dueSoonCharges.reduce((sum, c) => sum + c.outstanding_paise, 0),
    [dueSoonCharges]
  );
  const overdueTotalPaise = useMemo(
    () => overdueCharges.reduce((sum, c) => sum + c.outstanding_paise, 0),
    [overdueCharges]
  );

  const propertyOptions = [
    { value: 'all', label: 'All Properties' },
    ...(propertiesQuery.data?.pages.flatMap((page) => page.items) ?? []).map((p) => ({
      value: p.id,
      label: p.name,
    })),
  ];

  const openRecordPaymentFor = (charge: ChargeOut | null) => {
    setPayTargetCharge(charge);
    setRecordPayOpen(true);
  };

  const openLateFeeFor = (charge: ChargeOut | null) => {
    setLateFeeTarget(charge);
    setAddChargeOpen(true);
  };

  return (
    <>
      <PageHeader
        title={isDesktop ? 'Money & Dues' : 'Money'}
        subtitle="Overdue, due soon, and paid charges across all properties"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {renderBillsAction ? (
              renderBillsAction()
            ) : (
              <Link
                to="/bills"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest px-3 py-1.5 font-label text-label-sm text-on-surface transition-colors duration-state-change ease-state-change hover:bg-surface-container-low"
              >
                <Zap className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Utility bills
              </Link>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!isOnline}
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => openLateFeeFor(null)}
            >
              Add charge
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!isOnline}
              leftIcon={<IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => openRecordPaymentFor(null)}
            >
              Record payment
            </Button>
          </div>
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-gutter-xl px-gutter-md py-gutter-lg pb-24 lg:px-page-margin lg:py-gutter-xl lg:pb-gutter-xl">
        {chargesQuery.isPending ? (
          <PageSkeleton />
        ) : chargesQuery.isError ? (
          <ErrorState
            title="Could not load dues"
            message={
              isApiError(chargesQuery.error)
                ? chargesQuery.error.message
                : 'Charges are currently unavailable.'
            }
            requestId={isApiError(chargesQuery.error) ? chargesQuery.error.requestId : undefined}
            onRetry={() => {
              void chargesQuery.refetch();
            }}
          />
        ) : (
          <>
            {/* Unified Ledger Balance Strip (Stitch MoneyLedger folio pattern) */}
            <section
              aria-label="Folio balance summary"
              className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-md md:p-gutter-xl flex flex-col md:flex-row md:items-center justify-between gap-gutter-lg"
            >
              <div className="flex flex-col gap-gutter-xs">
                <h2 className="font-headline text-headline-md text-on-surface">
                  Folio ledger summary
                </h2>
                <p className="font-body text-body-md text-on-surface-variant">
                  All rent charges, utility splits, and incoming settlements.
                </p>
              </div>

              <div className="grid grid-cols-3 divide-x divide-outline-variant">
                <div className="pr-gutter-sm md:pr-gutter-lg flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm text-on-surface-variant">Received</span>
                  <MoneyText paise={receivedTotalPaise} size="md" tone="positive" />
                </div>
                <div className="px-gutter-sm md:px-gutter-lg flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm text-on-surface-variant">Pending</span>
                  <MoneyText paise={pendingTotalPaise} size="md" tone="default" />
                </div>
                <div className="pl-gutter-sm md:pl-gutter-lg flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm text-on-surface-variant">Overdue</span>
                  <MoneyText
                    paise={overdueTotalPaise}
                    size="md"
                    tone={overdueTotalPaise > 0 ? 'danger' : 'default'}
                  />
                </div>
              </div>
            </section>

            <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as MoneyTabKey)}>
              <div className="flex flex-col gap-gutter-md sm:flex-row sm:items-center sm:justify-between">
                <TabsList className="sm:max-w-[440px]">
                  <TabsTrigger value="overdue">Overdue ({overdueCharges.length})</TabsTrigger>
                  <TabsTrigger value="due_soon">Due Soon ({dueSoonCharges.length})</TabsTrigger>
                  <TabsTrigger value="paid">Paid ({paidCharges.length})</TabsTrigger>
                </TabsList>

                <div className="w-full sm:w-56">
                  <Select
                    aria-label="Filter by property"
                    value={propertyId}
                    onChange={setPropertyId}
                    options={propertyOptions}
                  />
                </div>
              </div>

              <TabsContent value="overdue" className="space-y-gutter-md">
                {overdueCharges.length === 0 ? (
                  <EmptyState
                    icon={<CheckCircle2 className="h-7 w-7 text-paid" aria-hidden="true" />}
                    title="No overdue dues"
                    description="All tenants are up to date on past due dates."
                    action={
                      dueSoonCharges.length > 0 ? (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setActiveTab('due_soon')}
                        >
                          View due soon ({dueSoonCharges.length})
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <Card padding="none" className="overflow-hidden">
                    <div className="flex items-center justify-between border-b border-outline-variant bg-overdue-container/40 px-gutter-md py-2.5">
                      <span className="inline-flex items-center gap-1.5 font-label text-label-sm uppercase tracking-wider text-overdue-on-container">
                        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Overdue · {overdueCharges.length}{' '}
                        {overdueCharges.length === 1 ? 'charge' : 'charges'}
                      </span>
                    </div>
                    {overdueCharges.map((charge) => (
                      <MoneyChargeRow
                        key={charge.id}
                        charge={charge}
                        disabled={!isOnline}
                        onOpenDetail={() => setDetailCharge(charge)}
                        onRecordPayment={() => openRecordPaymentFor(charge)}
                        onAddLateFee={() => openLateFeeFor(charge)}
                      />
                    ))}
                  </Card>
                )}
              </TabsContent>

              <TabsContent value="due_soon" className="space-y-gutter-md">
                {dueSoonCharges.length === 0 ? (
                  <EmptyState
                    icon={<Receipt className="h-7 w-7" aria-hidden="true" />}
                    title="Nothing due soon"
                    description="No open upcoming rent or bill charges right now."
                  />
                ) : (
                  <Card padding="none" className="overflow-hidden">
                    <div className="border-b border-outline-variant bg-surface-container-low px-gutter-md py-2.5">
                      <span className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                        Open & Upcoming · {dueSoonCharges.length}
                      </span>
                    </div>
                    {dueSoonCharges.map((charge) => (
                      <MoneyChargeRow
                        key={charge.id}
                        charge={charge}
                        disabled={!isOnline}
                        onOpenDetail={() => setDetailCharge(charge)}
                        onRecordPayment={() => openRecordPaymentFor(charge)}
                        onAddLateFee={() => openLateFeeFor(charge)}
                      />
                    ))}
                  </Card>
                )}
              </TabsContent>

              <TabsContent value="paid" className="space-y-gutter-md">
                {paidCharges.length === 0 ? (
                  <EmptyState
                    icon={<Receipt className="h-7 w-7" aria-hidden="true" />}
                    title="No paid charges yet"
                    description="Paid rent and utility charges will appear here once payments are recorded."
                  />
                ) : (
                  <Card padding="none" className="overflow-hidden">
                    <div className="border-b border-outline-variant bg-surface-container-low px-gutter-md py-2.5">
                      <span className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                        Paid · {paidCharges.length}
                      </span>
                    </div>
                    {paidCharges.map((charge) => (
                      <MoneyChargeRow
                        key={charge.id}
                        charge={charge}
                        disabled={!isOnline}
                        onOpenDetail={() => setDetailCharge(charge)}
                        onRecordPayment={() => openRecordPaymentFor(charge)}
                        onAddLateFee={() => openLateFeeFor(charge)}
                      />
                    ))}
                  </Card>
                )}
              </TabsContent>
            </Tabs>
          </>
        )}
      </div>

      {/* Mobile FAB for instant payment recording */}
      <button
        type="button"
        aria-label="Record payment"
        disabled={!isOnline}
        onClick={() => openRecordPaymentFor(null)}
        className={cn(
          'fixed right-4 bottom-[calc(76px+env(safe-area-inset-bottom))] z-sticky flex h-14 w-14 items-center justify-center rounded-md bg-primary text-on-primary shadow-md transition-colors duration-state-change ease-state-change hover:bg-primary-container active:scale-95 lg:hidden',
          !isOnline && 'opacity-50 cursor-not-allowed'
        )}
      >
        <Plus className="h-6 w-6" aria-hidden="true" />
      </button>

      <RecordPaymentSheet
        open={recordPayOpen}
        onOpenChange={setRecordPayOpen}
        tenancyId={payTargetCharge?.tenancy_id}
        tenancyLabel={
          payTargetCharge
            ? [payTargetCharge.unit_name, payTargetCharge.tenant_name].filter(Boolean).join(' · ')
            : undefined
        }
        outstandingPaise={payTargetCharge?.outstanding_paise}
        defaultCharge={payTargetCharge}
        renderProofSlot={renderPaymentProofSlot}
      />

      <AddChargeSheet
        open={addChargeOpen}
        onOpenChange={setAddChargeOpen}
        tenancyId={lateFeeTarget?.tenancy_id}
        tenancyLabel={
          lateFeeTarget
            ? [lateFeeTarget.unit_name, lateFeeTarget.tenant_name].filter(Boolean).join(' · ')
            : undefined
        }
        defaultType="late_fee"
        defaultLabel={lateFeeTarget ? `Late fee — ${lateFeeTarget.label}` : 'Late fee'}
      />

      <ChargeDetailSheet
        open={Boolean(detailCharge)}
        onOpenChange={(open) => {
          if (!open) setDetailCharge(null);
        }}
        chargeId={detailCharge?.id}
        initialCharge={detailCharge}
        onRecordPayment={(charge) => openRecordPaymentFor(charge)}
      />
    </>
  );
}
