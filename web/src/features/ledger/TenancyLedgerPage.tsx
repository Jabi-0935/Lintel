import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Droplets,
  IndianRupee,
  Landmark,
  Plus,
  Receipt,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatCard } from '@/components/StatCard';
import { StatusChip } from '@/components/StatusChip';
import { StickyActionBar } from '@/components/StickyActionBar';
import { useToast } from '@/components/Toast';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AddChargeSheet } from '@/features/charges/AddChargeSheet';
import { ChargeDetailSheet } from '@/features/charges/ChargeDetailSheet';
import { getChargeChipState, type ChargeOut, type ChargeType } from '@/features/charges/schemas';
import {
  PaymentDetailSheet,
  type PaymentDetailSheetProps,
} from '@/features/payments/PaymentDetailSheet';
import {
  RecordPaymentSheet,
  type RecordPaymentSheetProps,
} from '@/features/payments/RecordPaymentSheet';
import { PAYMENT_MODE_LABELS, type PaymentOut } from '@/features/payments/schemas';
import { useTenancyQuery } from '@/features/tenancies/api';
import {
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyUnitName,
} from '@/features/tenancies/schemas';
import { isApiError } from '@/lib/apiClient';
import { formatDate, formatMoney } from '@/lib/format';
import { cn, useIsDesktop } from '@/lib/utils';
import { AuditHistorySheet } from './AuditHistorySheet';
import { mapLedgerApiError, useGenerateRentMutation, useTenancyLedgerQuery } from './api';
import type { TimelineEntryOut } from './schemas';

type LedgerFilter = 'all' | 'charges' | 'payments' | 'open';

function ChargeIcon({ type }: { type: ChargeType }) {
  switch (type) {
    case 'electricity':
      return <Zap className="h-4 w-4 text-due" aria-hidden="true" />;
    case 'water':
      return <Droplets className="h-4 w-4 text-tertiary" aria-hidden="true" />;
    case 'municipal':
      return <Landmark className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />;
    default:
      return <Receipt className="h-4 w-4 text-primary" aria-hidden="true" />;
  }
}

interface SwipeableLedgerChargeRowProps {
  entry: TimelineEntryOut;
  charge: ChargeOut;
  disabled: boolean;
  onOpenDetail: () => void;
  onMarkPaid: () => void;
  onOpenAudit: () => void;
}

function SwipeableLedgerChargeRow({
  entry,
  charge,
  disabled,
  onOpenDetail,
  onMarkPaid,
  onOpenAudit,
}: SwipeableLedgerChargeRowProps) {
  const [swipedOpen, setSwipedOpen] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const chip = getChargeChipState(charge);
  const canPay =
    charge.status !== 'paid' && charge.status !== 'cancelled' && charge.outstanding_paise > 0;

  const isOverdue = charge.is_overdue && charge.status !== 'paid' && charge.status !== 'cancelled';

  return (
    <div className="relative overflow-hidden border-b border-outline-variant last:border-b-0">
      {canPay && (
        <div
          className={cn(
            'absolute inset-y-0 right-0 flex items-center bg-paid px-3 transition-opacity duration-state-change ease-state-change',
            swipedOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          )}
        >
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setSwipedOpen(false);
              onMarkPaid();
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
          'relative flex items-center justify-between gap-gutter-md bg-surface-container-lowest px-gutter-md py-gutter-md transition-all duration-state-change ease-state-change hover:bg-surface-container-low/60',
          swipedOpen && '-translate-x-28'
        )}
      >
        <button
          type="button"
          onClick={onOpenDetail}
          className="flex min-w-0 flex-1 items-start gap-gutter-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
        >
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container-low">
            <ChargeIcon type={charge.type} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-gutter-xs">
              <span
                className={cn(
                  'font-title text-title-md text-on-surface truncate',
                  charge.status === 'cancelled' && 'line-through text-on-surface-variant'
                )}
              >
                {charge.label}
              </span>
              {entry.is_edited && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenAudit();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenAudit();
                    }
                  }}
                  aria-label={`View edit history for ${charge.label}`}
                >
                  <Badge tone="neutral">Edited</Badge>
                </span>
              )}
            </div>
            <p className="mt-0.5 font-body text-body-md text-on-surface-variant truncate">
              <span className="font-mono text-mono-sm tabular-nums">
                {charge.period_start && charge.period_end
                  ? `${formatDate(charge.period_start, { style: 'short' })} – ${formatDate(charge.period_end, { style: 'short' })} · `
                  : ''}
                Due {formatDate(charge.due_date, { style: 'short' })}
                {charge.status === 'partial'
                  ? ` · Remaining ${formatMoney(charge.outstanding_paise)}`
                  : ''}
              </span>
            </p>
          </div>
        </button>

        <div className="flex items-center gap-gutter-md shrink-0">
          <div className="text-right">
            <MoneyText
              paise={charge.amount_paise}
              size="sm"
              tone={
                charge.status === 'cancelled'
                  ? 'muted'
                  : isOverdue
                    ? 'danger'
                    : charge.status === 'paid'
                      ? 'positive'
                      : 'default'
              }
              className={charge.status === 'cancelled' ? 'line-through' : undefined}
            />
            <div className="mt-1 flex justify-end">
              <StatusChip status={chip.status} label={chip.label} />
            </div>
          </div>

          {canPay && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled}
              onClick={onMarkPaid}
              className="hidden sm:inline-flex"
            >
              Mark paid
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export interface TenancyLedgerPageProps {
  renderPaymentProofSlot?: RecordPaymentSheetProps['renderProofSlot'];
  renderPaymentDetailProofSlot?: PaymentDetailSheetProps['renderProofSlot'];
}

export function TenancyLedgerPage({
  renderPaymentProofSlot,
  renderPaymentDetailProofSlot,
}: TenancyLedgerPageProps = {}) {
  const { id } = useParams<{ id: string }>();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const [filter, setFilter] = useState<LedgerFilter>('all');
  const [recordPayOpen, setRecordPayOpen] = useState(false);
  const [payTargetCharge, setPayTargetCharge] = useState<ChargeOut | null>(null);
  const [addChargeOpen, setAddChargeOpen] = useState(false);
  const [selectedCharge, setSelectedCharge] = useState<ChargeOut | null>(null);
  const [selectedPayment, setSelectedPayment] = useState<PaymentOut | null>(null);
  const [auditTarget, setAuditTarget] = useState<{
    entityType: 'charge' | 'payment';
    entityId: string;
    title: string;
  } | null>(null);

  const tenancyQuery = useTenancyQuery(id);
  const ledgerQuery = useTenancyLedgerQuery(id);
  const generateRentMutation = useGenerateRentMutation(id ?? '');

  const tenancy = tenancyQuery.data;
  const ledger = ledgerQuery.data;

  const openCharges = useMemo(
    () =>
      (ledger?.charges ?? []).filter(
        (c) => c.status !== 'paid' && c.status !== 'cancelled' && c.outstanding_paise > 0
      ),
    [ledger]
  );

  const filteredTimeline = useMemo(() => {
    const items = ledger?.timeline ?? [];
    if (filter === 'charges') return items.filter((e) => e.kind === 'charge');
    if (filter === 'payments') return items.filter((e) => e.kind === 'payment');
    if (filter === 'open') {
      return items.filter(
        (e) =>
          e.kind === 'charge' &&
          e.charge &&
          (e.charge.status === 'unpaid' || e.charge.status === 'partial')
      );
    }
    return items;
  }, [ledger, filter]);

  const monthGroups = useMemo(() => {
    const groups = new Map<string, { label: string; entries: TimelineEntryOut[] }>();
    for (const entry of filteredTimeline) {
      const monthKey = entry.event_date.slice(0, 7);
      const existing = groups.get(monthKey);
      if (existing) {
        existing.entries.push(entry);
      } else {
        groups.set(monthKey, {
          label: formatDate(entry.event_date, { style: 'monthYear' }).toUpperCase(),
          entries: [entry],
        });
      }
    }
    return Array.from(groups.entries()).map(([key, val]) => ({ key, ...val }));
  }, [filteredTimeline]);

  const handleGenerateRent = async () => {
    try {
      const res = await generateRentMutation.mutateAsync();
      toast({
        title:
          res.charges_created > 0
            ? `Generated ${res.charges_created} rent charge${res.charges_created === 1 ? '' : 's'}`
            : 'Rent is up to date',
        tone: 'success',
      });
    } catch (err) {
      toast({
        title: 'Could not generate rent',
        description: mapLedgerApiError(err).message,
        tone: 'error',
      });
    }
  };

  if (ledgerQuery.isPending || tenancyQuery.isPending) {
    return (
      <>
        <PageHeader
          title="Tenancy Ledger"
          leading={
            <Link
              to={id ? `/tenancies/${id}` : '/money'}
              aria-label="Back to tenancy"
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1200px] px-4 py-4 lg:px-7 lg:py-6">
          <PageSkeleton />
        </div>
      </>
    );
  }

  if (ledgerQuery.isError || !ledger) {
    return (
      <>
        <PageHeader
          title="Tenancy Ledger"
          leading={
            <Link
              to={id ? `/tenancies/${id}` : '/money'}
              aria-label="Back to tenancy"
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1200px] px-4 py-4 lg:px-7 lg:py-6">
          <ErrorState
            title="Could not load ledger"
            message={
              isApiError(ledgerQuery.error)
                ? ledgerQuery.error.message
                : 'Ledger data is unavailable right now.'
            }
            requestId={isApiError(ledgerQuery.error) ? ledgerQuery.error.requestId : undefined}
            onRetry={() => {
              void ledgerQuery.refetch();
            }}
          />
        </div>
      </>
    );
  }

  const unitLabel = tenancy ? getTenancyUnitName(tenancy) : 'Flat';
  const tenantLabel = tenancy ? getTenancyTenantName(tenancy) : 'Tenant';
  const propertyLabel = tenancy ? getTenancyPropertyName(tenancy) : null;
  const headerTitle = isDesktop ? `Ledger · ${unitLabel} (${tenantLabel})` : `${unitLabel} Ledger`;
  const headerSubtitle = tenancy
    ? [propertyLabel, tenantLabel, `Billing day ${tenancy.billing_day}`].filter(Boolean).join(' · ')
    : undefined;

  const { balance } = ledger;
  const tenancyLabel = [unitLabel, tenantLabel].filter(Boolean).join(' · ');

  return (
    <>
      <PageHeader
        title={headerTitle}
        subtitle={headerSubtitle}
        leading={
          <Link
            to={id ? `/tenancies/${id}` : '/money'}
            aria-label="Back to tenancy"
            className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!isOnline || generateRentMutation.isPending}
              loading={generateRentMutation.isPending}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void handleGenerateRent()}
            >
              {isDesktop ? 'Generate rent' : 'Sync rent'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!isOnline}
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setAddChargeOpen(true)}
            >
              {isDesktop ? 'Add charge' : 'Charge'}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!isOnline}
              leftIcon={<IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => {
                setPayTargetCharge(null);
                setRecordPayOpen(true);
              }}
              className="hidden lg:inline-flex"
            >
              Record payment
            </Button>
          </div>
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-gutter-lg px-gutter-md py-gutter-lg pb-28 lg:px-page-margin lg:py-gutter-xl lg:pb-gutter-xl">
        {/* Balance Header with Animated Counters */}
        <div className="grid grid-cols-2 gap-gutter-md">
          <StatCard
            label="Outstanding Dues"
            moneyPaise={balance.outstanding}
            tone={balance.outstanding > 0 ? 'danger' : 'default'}
            sublabel={
              balance.overdue_paise > 0
                ? `${formatMoney(balance.overdue_paise)} overdue`
                : balance.next_due
                  ? `Next due ${formatDate(balance.next_due.due_date, { style: 'short' })}`
                  : 'All dues clear'
            }
            className={
              balance.outstanding > 0
                ? 'bg-overdue-container/25 border-overdue/30'
                : undefined
            }
          />
          <StatCard
            label="Advance Credit"
            moneyPaise={balance.credit}
            tone={balance.credit > 0 ? 'success' : 'default'}
            sublabel={
              balance.credit > 0
                ? 'Auto-applies to next charge'
                : `Total paid ${formatMoney(balance.paid)}`
            }
          />
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-md">
          <div
            className="flex flex-wrap items-center gap-gutter-xs"
            role="group"
            aria-label="Filter timeline"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'open', label: `Open (${openCharges.length})` },
                { id: 'charges', label: 'Charges' },
                { id: 'payments', label: 'Payments' },
              ] as const
            ).map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(opt.id)}
                  className={cn(
                    'min-h-[44px] lg:min-h-[36px] rounded border px-gutter-md py-gutter-xs font-label text-label-sm transition-colors duration-state-change ease-state-change',
                    active
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
            Charged {formatMoney(balance.charged)} · Paid {formatMoney(balance.paid)}
          </p>
        </div>

        {/* Month-Grouped Timeline */}
        {monthGroups.length === 0 ? (
          <EmptyState
            icon={<Receipt className="h-7 w-7" aria-hidden="true" />}
            title={filter === 'all' ? 'No ledger entries yet' : 'No matching entries'}
            description={
              filter === 'all'
                ? 'Monthly rent charges appear automatically on the billing day, or you can generate due rent now.'
                : 'Try switching the filter to view all charges and payments.'
            }
            action={
              filter === 'all' ? (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="button"
                    disabled={!isOnline || generateRentMutation.isPending}
                    loading={generateRentMutation.isPending}
                    onClick={() => void handleGenerateRent()}
                  >
                    Generate rent
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!isOnline}
                    onClick={() => setAddChargeOpen(true)}
                  >
                    Add manual charge
                  </Button>
                </div>
              ) : (
                <Button type="button" variant="secondary" onClick={() => setFilter('all')}>
                  Show all entries
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-gutter-lg">
            {monthGroups.map((group) => (
              <section key={group.key} aria-label={group.label} className="space-y-gutter-sm">
                <h2 className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant px-1">
                  {group.label}
                </h2>
                <Card padding="none" className="overflow-hidden">
                  {group.entries.map((entry) => {
                    if (entry.kind === 'charge' && entry.charge) {
                      const charge = entry.charge;
                      return (
                        <SwipeableLedgerChargeRow
                          key={`charge-${entry.id}`}
                          entry={entry}
                          charge={charge}
                          disabled={!isOnline}
                          onOpenDetail={() => setSelectedCharge(charge)}
                          onMarkPaid={() => {
                            setPayTargetCharge(charge);
                            setRecordPayOpen(true);
                          }}
                          onOpenAudit={() =>
                            setAuditTarget({
                              entityType: 'charge',
                              entityId: charge.id,
                              title: `History · ${charge.label}`,
                            })
                          }
                        />
                      );
                    }

                    if (entry.kind === 'payment' && entry.payment) {
                      const payment = entry.payment;
                      const isCancelled = Boolean(payment.cancelled_at);
                      return (
                        <div
                          key={`payment-${entry.id}`}
                          className="flex items-center justify-between gap-gutter-md border-b border-outline-variant last:border-b-0 bg-surface-container-lowest px-gutter-md py-gutter-md transition-colors duration-state-change ease-state-change hover:bg-surface-container-low/60"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedPayment(payment)}
                            className="flex min-w-0 flex-1 items-start gap-gutter-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                          >
                            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded bg-paid-container text-paid-on-container">
                              <IndianRupee className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-gutter-xs">
                                <span
                                  className={cn(
                                    'font-title text-title-md text-on-surface truncate',
                                    isCancelled && 'line-through text-on-surface-variant'
                                  )}
                                >
                                  Payment · {PAYMENT_MODE_LABELS[payment.mode]}
                                </span>
                                {entry.is_edited && (
                                  <span
                                    role="button"
                                    tabIndex={0}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setAuditTarget({
                                        entityType: 'payment',
                                        entityId: payment.id,
                                        title: 'Payment Edit History',
                                      });
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setAuditTarget({
                                          entityType: 'payment',
                                          entityId: payment.id,
                                          title: 'Payment Edit History',
                                        });
                                      }
                                    }}
                                    aria-label="View payment edit history"
                                  >
                                    <Badge tone="neutral">Edited</Badge>
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 font-mono text-mono-sm text-on-surface-variant tabular-nums truncate">
                                {formatDate(payment.paid_on)}
                                {payment.reference ? ` · Ref ${payment.reference}` : ''}
                                {payment.unallocated_paise > 0
                                  ? ` · ${formatMoney(payment.unallocated_paise)} credit`
                                  : ''}
                              </p>
                            </div>
                          </button>

                          <div className="text-right shrink-0">
                            <MoneyText
                              paise={payment.amount_paise}
                              size="sm"
                              showSign={!isCancelled}
                              tone={isCancelled ? 'muted' : 'positive'}
                              className={isCancelled ? 'line-through' : undefined}
                            />
                            {isCancelled && (
                              <div className="mt-1 flex justify-end">
                                <StatusChip status="vacant" label="Cancelled" />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    }

                    return null;
                  })}
                </Card>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Mobile Sticky Record Payment Action Bar */}
      <div className="lg:hidden">
        <StickyActionBar>
          <Button
            type="button"
            className="w-full"
            disabled={!isOnline}
            leftIcon={<IndianRupee className="h-4 w-4" aria-hidden="true" />}
            onClick={() => {
              setPayTargetCharge(null);
              setRecordPayOpen(true);
            }}
          >
            {balance.outstanding > 0
              ? `Record Payment · ${formatMoney(balance.outstanding)}`
              : 'Record Payment'}
          </Button>
        </StickyActionBar>
      </div>

      <RecordPaymentSheet
        open={recordPayOpen}
        onOpenChange={setRecordPayOpen}
        tenancyId={id}
        tenancyLabel={tenancyLabel}
        outstandingPaise={balance.outstanding}
        openCharges={openCharges}
        defaultCharge={payTargetCharge}
        renderProofSlot={renderPaymentProofSlot}
      />

      <AddChargeSheet
        open={addChargeOpen}
        onOpenChange={setAddChargeOpen}
        tenancyId={id}
        tenancyLabel={tenancyLabel}
      />

      <ChargeDetailSheet
        open={Boolean(selectedCharge)}
        onOpenChange={(open) => {
          if (!open) setSelectedCharge(null);
        }}
        chargeId={selectedCharge?.id}
        initialCharge={selectedCharge}
        onRecordPayment={(charge) => {
          setPayTargetCharge(charge);
          setRecordPayOpen(true);
        }}
      />

      <PaymentDetailSheet
        open={Boolean(selectedPayment)}
        onOpenChange={(open) => {
          if (!open) setSelectedPayment(null);
        }}
        paymentId={selectedPayment?.id}
        initialPayment={selectedPayment}
        renderProofSlot={renderPaymentDetailProofSlot}
      />

      <AuditHistorySheet
        open={Boolean(auditTarget)}
        onOpenChange={(open) => {
          if (!open) setAuditTarget(null);
        }}
        entityType={auditTarget?.entityType ?? 'charge'}
        entityId={auditTarget?.entityId}
        title={auditTarget?.title}
      />
    </>
  );
}
