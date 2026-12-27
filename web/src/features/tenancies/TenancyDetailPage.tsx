import { useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  FileText,
  IndianRupee,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { TimelineRow } from '@/components/ui/TimelineRow';
import { isApiError } from '@/lib/apiClient';
import { formatDate } from '@/lib/format';
import { useIsDesktop } from '@/lib/utils';
import { EndTenancySheet } from './EndTenancySheet';
import { RentRevisionSheet } from './RentRevisionSheet';
import { mapTenancyApiError, useDeleteRentRevisionMutation, useTenancyQuery } from './api';
import {
  TENANCY_STATUS_LABELS,
  formatOrdinalDay,
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyTenantPhone,
  getTenancyUnitName,
  getTodayIstIso,
  type TenancyOut,
  type TenancyStatus,
} from './schemas';

/**
 * Reserved extension slot props for Phase 4 (`M4-FE`), Phase 6 (`M6-FE`),
 * and Phase 7 (`M7-FE`) to inject Ledger, Deposit/Settlement, and Documents
 * without altering the core TenancyDetailPage layout.
 */
export interface TenancyDetailSlots {
  renderLedgerSlot?: (tenancy: TenancyOut) => ReactNode;
  renderDepositSlot?: (tenancy: TenancyOut) => ReactNode;
  renderDocumentsSlot?: (tenancy: TenancyOut) => ReactNode;
}

export interface TenancyDetailPageProps {
  slots?: TenancyDetailSlots;
}

function getTenancyStatusTone(status: TenancyStatus): 'occupied' | 'due' | 'vacant' {
  if (status === 'active') return 'occupied';
  if (status === 'upcoming') return 'due';
  return 'vacant';
}

export function DefaultTenancyDepositSlot({ tenancy }: { tenancy: TenancyOut }) {
  return (
    <Card className="space-y-2.5" data-slot="tenancy-deposit">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
          <h2 className="font-headline text-title-md text-on-surface">Security Deposit</h2>
        </div>
      </div>
      {tenancy.deposit && tenancy.deposit.amount_paise > 0 ? (
        <div className="flex items-baseline justify-between gap-3">
          <div className="font-body text-label-sm text-on-surface-variant">
            Expected{' '}
            <MoneyText
              paise={tenancy.deposit.amount_paise}
              size="sm"
              className="text-sm font-semibold text-on-surface"
            />
            {tenancy.deposit.received_on
              ? ` · Received ${formatDate(tenancy.deposit.received_on)}`
              : ' · Not yet received'}
          </div>
        </div>
      ) : (
        <p className="font-body text-label-sm text-on-surface-variant">
          No security deposit recorded yet.
        </p>
      )}
    </Card>
  );
}

export function DefaultTenancyLedgerSlot({ tenancy }: { tenancy: TenancyOut }) {
  return (
    <Card className="space-y-2.5" data-slot="tenancy-ledger">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <IndianRupee className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
          <h2 className="font-headline text-title-md text-on-surface">Rent Ledger &amp; Balance</h2>
        </div>
      </div>
      <p className="font-body text-label-sm text-on-surface-variant leading-relaxed">
        Monthly rent charges ({formatOrdinalDay(tenancy.billing_day)} of month), payments, and
        outstanding balance appear here.
      </p>
    </Card>
  );
}

export function DefaultTenancyDocumentsSlot() {
  return (
    <Card className="space-y-2.5" data-slot="tenancy-documents">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
          <h2 className="font-headline text-title-md text-on-surface">Agreement &amp; Documents</h2>
        </div>
      </div>
      <p className="font-body text-label-sm text-on-surface-variant leading-relaxed">
        No signed rental agreement or move-in photos attached yet.
      </p>
    </Card>
  );
}

export function TenancyDetailPage({ slots }: TenancyDetailPageProps = {}) {
  const { id } = useParams<{ id: string }>();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const [revisionOpen, setRevisionOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);

  const tenancyQuery = useTenancyQuery(id);
  const deleteRevisionMutation = useDeleteRentRevisionMutation(id ?? '');

  const tenancy = tenancyQuery.data;
  const todayIso = getTodayIstIso();

  if (tenancyQuery.isPending) {
    return (
      <>
        <PageHeader
          title="Tenancy"
          leading={
            <Link
              to="/properties"
              aria-label="Back"
              className="flex h-10 w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1160px] px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
          <PageSkeleton />
        </div>
      </>
    );
  }

  if (tenancyQuery.isError || !tenancy) {
    return (
      <>
        <PageHeader
          title="Tenancy"
          leading={
            <Link
              to="/properties"
              aria-label="Back"
              className="flex h-10 w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1160px] px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
          <ErrorState
            title="Could not load tenancy"
            message={
              isApiError(tenancyQuery.error)
                ? tenancyQuery.error.message
                : 'Tenancy not found or unavailable.'
            }
            requestId={isApiError(tenancyQuery.error) ? tenancyQuery.error.requestId : undefined}
            onRetry={() => {
              void tenancyQuery.refetch();
            }}
          />
        </div>
      </>
    );
  }

  const unitLabel = getTenancyUnitName(tenancy);
  const propertyLabel = getTenancyPropertyName(tenancy);
  const tenantLabel = getTenancyTenantName(tenancy);
  const tenantPhone = getTenancyTenantPhone(tenancy);
  const isEnded = tenancy.status === 'ended';

  // Display newest revision first in timeline while tracking original index for deletion
  const indexedRevisions = tenancy.rent_revisions.map((rev, index) => ({ rev, index })).reverse();

  const handleDeleteRevision = async (index: number) => {
    try {
      await deleteRevisionMutation.mutateAsync(index);
      toast({
        title: 'Future revision removed',
        tone: 'success',
      });
    } catch (err) {
      toast({
        title: 'Could not remove revision',
        description: mapTenancyApiError(err).message,
        tone: 'error',
      });
    }
  };

  return (
    <>
      <PageHeader
        title={
          isDesktop ? `Tenancy · ${unitLabel} (${tenantLabel})` : `${unitLabel} · ${tenantLabel}`
        }
        subtitle={`Billing day ${tenancy.billing_day} · Rent revisions & deposit`}
        leading={
          <Link
            to={`/units/${tenancy.unit_id}`}
            aria-label={`Back to ${unitLabel}`}
            className="flex h-10 w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
        actions={
          !isEnded ? (
            <Button
              variant="destructive"
              size="sm"
              disabled={!isOnline}
              leftIcon={<LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setEndOpen(true)}
            >
              End tenancy
            </Button>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-5 px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
        {/* Top Tenancy Folio Summary Card */}
        <Card className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Tenancy folio
              </span>
              <div className="flex flex-wrap items-center gap-2 font-body text-label-sm text-on-surface-variant">
                <Link
                  to={`/units/${tenancy.unit_id}`}
                  className="font-label font-semibold text-primary hover:underline"
                >
                  {propertyLabel ? `${propertyLabel} · ${unitLabel}` : unitLabel}
                </Link>
                <span aria-hidden="true">·</span>
                <Link
                  to={`/tenants/${tenancy.tenant_id}`}
                  className="font-label font-semibold text-primary hover:underline"
                >
                  {tenantLabel}
                </Link>
                {tenancy.is_edited && <Badge tone="neutral">Edited</Badge>}
              </div>

              <div className="flex items-baseline gap-1.5 pt-1">
                <MoneyText paise={tenancy.current_rent_paise} size="lg" />
                <span className="font-mono text-label-sm text-on-surface-variant">/mo</span>
              </div>

              <p className="font-body text-label-sm text-on-surface-variant">
                Billing day {tenancy.billing_day} ({formatOrdinalDay(tenancy.billing_day)}) · Grace{' '}
                {tenancy.grace_days} {tenancy.grace_days === 1 ? 'day' : 'days'} · First period{' '}
                {tenancy.first_period_mode}
              </p>
            </div>

            <StatusChip
              status={getTenancyStatusTone(tenancy.status)}
              label={TENANCY_STATUS_LABELS[tenancy.status]}
            />
          </div>

          <dl className="grid grid-cols-2 gap-3 border-t border-outline-variant pt-3 font-body text-label-sm sm:grid-cols-4">
            <div>
              <dt className="text-on-surface-variant">Start date</dt>
              <dd className="mt-0.5 font-title font-semibold text-on-surface">
                {formatDate(tenancy.start_date)}
              </dd>
            </div>
            <div>
              <dt className="text-on-surface-variant">
                {isEnded ? 'Moved out' : 'Agreement end'}
              </dt>
              <dd className="mt-0.5 font-title font-semibold text-on-surface">
                {isEnded
                  ? formatDate(tenancy.end_date)
                  : tenancy.agreement_end_date
                    ? formatDate(tenancy.agreement_end_date)
                    : 'Open-ended'}
              </dd>
            </div>
            <div>
              <dt className="text-on-surface-variant">Tenant phone</dt>
              <dd className="mt-0.5 font-mono text-mono-sm font-semibold text-on-surface tabular-nums">
                {tenantPhone || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-on-surface-variant">Next revision</dt>
              <dd className="mt-0.5 font-title font-semibold text-on-surface">
                {tenancy.next_revision ? (
                  <>
                    <MoneyText
                      paise={tenancy.next_revision.amount_paise}
                      size="sm"
                      className="text-xs"
                    />{' '}
                    on {formatDate(tenancy.next_revision.effective_from, { style: 'short' })}
                  </>
                ) : (
                  'None scheduled'
                )}
              </dd>
            </div>
          </dl>

          {tenancy.notes && (
            <p className="border-t border-outline-variant pt-2.5 font-body text-label-sm text-on-surface-variant leading-relaxed">
              {tenancy.notes}
            </p>
          )}
        </Card>

        <div className="grid grid-cols-1 gap-gutter-xl lg:grid-cols-12 items-start">
          {/* Left column: Rent Revisions Timeline + Deposit */}
          <div className="lg:col-span-7 space-y-4 min-w-0">
            <Card className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
                  <h2 className="font-headline text-title-md text-on-surface">Rent Revisions</h2>
                </div>
                {!isEnded && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!isOnline}
                    leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => setRevisionOpen(true)}
                  >
                    Add revision
                  </Button>
                )}
              </div>

              <div>
                {indexedRevisions.map(({ rev, index }, pos) => {
                  const isFuture = rev.effective_from > todayIso;
                  const canDelete = !isEnded && index > 0 && isFuture;
                  const isInitial = index === 0;
                  return (
                    <TimelineRow
                      key={`${rev.effective_from}-${index}`}
                      date={rev.effective_from}
                      title={
                        isInitial
                          ? 'Initial agreed rent'
                          : isFuture
                            ? 'Scheduled revision'
                            : 'Rent revision'
                      }
                      subtitle={rev.reason || undefined}
                      tone={isFuture ? 'primary' : isInitial ? 'neutral' : 'success'}
                      isLast={pos === indexedRevisions.length - 1}
                      trailing={
                        <div className="flex items-center gap-2">
                          <div className="text-right">
                            <MoneyText paise={rev.amount_paise} size="sm" />
                            <span className="font-mono text-[11px] text-on-surface-variant">
                              /mo
                            </span>
                          </div>
                          {canDelete && (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Remove future revision effective ${rev.effective_from}`}
                              disabled={!isOnline || deleteRevisionMutation.isPending}
                              onClick={() => void handleDeleteRevision(index)}
                              className="h-9 w-9 p-0 text-error hover:bg-error-container"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      }
                    />
                  );
                })}
              </div>
            </Card>

            {slots?.renderDepositSlot ? (
              slots.renderDepositSlot(tenancy)
            ) : (
              <DefaultTenancyDepositSlot tenancy={tenancy} />
            )}
          </div>

          {/* Right column: Reserved Slots for P4 Ledger & P7 Documents */}
          <div className="lg:col-span-5 space-y-4 min-w-0">
            {slots?.renderLedgerSlot ? (
              slots.renderLedgerSlot(tenancy)
            ) : (
              <DefaultTenancyLedgerSlot tenancy={tenancy} />
            )}

            {slots?.renderDocumentsSlot ? (
              slots.renderDocumentsSlot(tenancy)
            ) : (
              <DefaultTenancyDocumentsSlot />
            )}
          </div>
        </div>
      </div>

      <RentRevisionSheet open={revisionOpen} onOpenChange={setRevisionOpen} tenancy={tenancy} />

      <EndTenancySheet open={endOpen} onOpenChange={setEndOpen} tenancy={tenancy} />
    </>
  );
}
