import { zodResolver } from '@hookform/resolvers/zod';
import { useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, Ban, FileText, History, Pencil } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { PageSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { isApiError } from '@/lib/apiClient';
import { formatDate, formatMoney } from '@/lib/format';
import { useIsDesktop } from '@/lib/utils';
import { AddBillSheet, type BillDocumentSlotContext } from './AddBillSheet';
import { BillAuditHistorySheet } from './BillAuditHistorySheet';
import { BillSummaryCard } from './BillSummaryCard';
import { mapBillApiError, useBillQuery, useCancelBillMutation } from './api';
import {
  BILL_UTILITY_LABELS,
  billCancelSchema,
  formatBillPeriodLabel,
  type BillCancelValues,
  type BillOut,
  type BillShareOut,
} from './schemas';

export interface BillDetailPageProps {
  /**
   * Reserved extension slot for Phase 7 (`M7-FE`) to render uploaded bill copy preview/uploader.
   */
  renderBillDocumentSlot?: (bill: BillOut) => ReactNode;
  /**
   * Reserved extension slot forwarded to `AddBillSheet` when editing this bill.
   */
  renderEditDocumentSlot?: (ctx: BillDocumentSlotContext) => ReactNode;
}

function getShareChargeChip(share: BillShareOut): {
  status: 'paid' | 'partial' | 'due' | 'overdue' | 'vacant';
  label: string;
} {
  if (share.charge_status === 'cancelled') return { status: 'vacant', label: 'Cancelled' };
  if (share.charge_status === 'paid') return { status: 'paid', label: 'Paid' };
  if (share.charge_is_overdue) {
    return {
      status: 'overdue',
      label: share.charge_status === 'partial' ? 'Partial · Overdue' : 'Overdue',
    };
  }
  if (share.charge_status === 'partial') return { status: 'partial', label: 'Partial' };
  return { status: 'due', label: 'Due' };
}

export function BillDetailPage({
  renderBillDocumentSlot,
  renderEditDocumentSlot,
}: BillDetailPageProps = {}) {
  const { id } = useParams<{ id: string }>();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const [editOpen, setEditOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const billQuery = useBillQuery(id);
  const cancelMutation = useCancelBillMutation(id ?? '');
  const bill = billQuery.data;

  const cancelForm = useForm<BillCancelValues>({
    resolver: zodResolver(billCancelSchema),
    defaultValues: { reason: '' },
  });

  const handleConfirmCancel = async (values: BillCancelValues) => {
    setCancelError(null);
    try {
      await cancelMutation.mutateAsync({
        reason: values.reason ? values.reason : null,
      });
      toast({
        title: 'Utility bill cancelled',
        description: 'Linked utility charges were cancelled and payments reallocated.',
        tone: 'success',
      });
      setCancelOpen(false);
      cancelForm.reset({ reason: '' });
    } catch (err) {
      setCancelError(mapBillApiError(err).message);
    }
  };

  if (billQuery.isPending) {
    return (
      <>
        <PageHeader
          title="Bill Detail"
          leading={
            <Link
              to="/bills"
              aria-label="Back to utility bills"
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

  if (billQuery.isError || !bill) {
    return (
      <>
        <PageHeader
          title="Bill Detail"
          leading={
            <Link
              to="/bills"
              aria-label="Back to utility bills"
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1200px] px-4 py-4 lg:px-7 lg:py-6">
          <ErrorState
            title="Could not load utility bill"
            message={
              isApiError(billQuery.error)
                ? billQuery.error.message
                : 'Utility bill not found or unavailable.'
            }
            requestId={isApiError(billQuery.error) ? billQuery.error.requestId : undefined}
            onRetry={() => {
              void billQuery.refetch();
            }}
          />
        </div>
      </>
    );
  }

  const isCancelled = Boolean(bill.cancelled_at);
  const shares = bill.shares ?? [];
  const affectedTenantCount = new Set(shares.map((s) => s.tenancy_id).filter(Boolean)).size;
  const periodLabel = formatBillPeriodLabel(bill.period_start, bill.period_end);
  const typeLabel = BILL_UTILITY_LABELS[bill.type];
  const propertyLabel = bill.property_name ?? 'Property';

  return (
    <>
      <PageHeader
        title={isDesktop ? `Bill Detail · ${typeLabel} ${periodLabel}` : 'Bill Detail'}
        subtitle={isDesktop ? `${propertyLabel} · Linked charges & bill copy` : propertyLabel}
        leading={
          <Link
            to="/bills"
            aria-label="Back to utility bills"
            className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
      />

      <div className="mx-auto max-w-[1000px] space-y-gutter-md px-gutter-md py-gutter-lg pb-24 lg:px-page-margin lg:py-gutter-xl lg:pb-gutter-xl">
        <BillSummaryCard
          bill={bill}
          variant="detail"
          onOpenAudit={() => setAuditOpen(true)}
          footer={
            <>
              {bill.notes && (
                <p className="border-t border-outline-variant pt-2.5 font-body text-label-sm text-on-surface-variant leading-relaxed">
                  {bill.notes}
                </p>
              )}

              {(bill.warnings?.length ?? 0) > 0 && (
                <div className="space-y-1.5 pt-1">
                  {(bill.warnings ?? []).map((w) => (
                    <div
                      key={w}
                      className="flex items-start gap-2 rounded border border-due/30 bg-due-container px-3 py-2 font-body text-label-sm text-due-on-container"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {isCancelled && (
                <div className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm text-overdue-on-container">
                  Cancelled on{' '}
                  <span className="font-mono tabular-nums">{formatDate(bill.cancelled_at)}</span>
                  {bill.cancel_reason ? ` · Reason: ${bill.cancel_reason}` : ''}
                </div>
              )}
            </>
          }
        />

        {/* Shares per Flat */}
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-headline text-title-md text-on-surface tabular-nums">
              Shares per Flat (Owner absorbed: {formatMoney(bill.owner_absorbed_paise)})
            </h2>
            {bill.owner_absorbed_paise > 0 && (
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                Owner absorbed{' '}
                <MoneyText paise={bill.owner_absorbed_paise} size="sm" className="text-mono-sm" />
              </span>
            )}
          </div>

          {shares.length === 0 ? (
            <p className="rounded border border-outline-variant bg-surface-container-low px-3.5 py-3 font-body text-label-sm text-on-surface-variant">
              No tenant charges created — full{' '}
              <strong className="font-mono tabular-nums text-on-surface">
                {formatMoney(bill.amount_paise)}
              </strong>{' '}
              absorbed by owner.
            </p>
          ) : (
            <div className="divide-y divide-outline-variant overflow-hidden rounded border border-outline-variant">
              {shares.map((share) => {
                const chip = getShareChargeChip(share);
                const rowLabel = [share.unit_name || 'Flat', share.tenant_name]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <div
                    key={`${share.unit_id}-${share.charge_id ?? 'share'}`}
                    className="flex items-center justify-between gap-3 bg-surface-container-lowest px-3.5 py-3 transition-colors duration-state-change ease-state-change hover:bg-surface-container-low/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-title text-title-md text-on-surface truncate">
                        {rowLabel}
                      </p>
                      {share.tenancy_id && (
                        <Link
                          to={`/tenancies/${share.tenancy_id}/ledger`}
                          className="mt-0.5 inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline"
                        >
                          View ledger
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <MoneyText paise={share.amount_paise} size="sm" />
                      <StatusChip status={chip.status} label={chip.label} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Reserved M7-FE Bill Copy / Document Slot */}
        <div data-slot="bill-document-detail">
          {renderBillDocumentSlot ? (
            renderBillDocumentSlot(bill)
          ) : (
            <Card className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container-low text-on-surface-variant">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="font-title text-title-md text-on-surface">Bill Copy</h2>
                  <p className="font-body text-label-sm text-on-surface-variant truncate">
                    {bill.bill_document_id
                      ? 'Bill document attached.'
                      : 'No bill copy attached yet.'}
                  </p>
                </div>
              </div>
              <span className="shrink-0 font-label text-label-sm text-on-surface-variant">
                Optional
              </span>
            </Card>
          )}
        </div>

        {/* Audit History */}
        <Card className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-title text-title-md text-on-surface">Audit History</h2>
            <p className="mt-0.5 font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {bill.is_edited && bill.last_edited_at
                ? `Last edited ${formatDate(bill.last_edited_at)}`
                : `Created ${formatDate(bill.created_at)}`}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<History className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => setAuditOpen(true)}
          >
            View history
          </Button>
        </Card>

        {/* Edit & Cancel Actions */}
        {!isCancelled && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Button
              type="button"
              variant="secondary"
              disabled={!isOnline}
              leftIcon={<Pencil className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setEditOpen(true)}
            >
              Edit bill
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!isOnline}
              leftIcon={<Ban className="h-4 w-4" aria-hidden="true" />}
              onClick={() => {
                setCancelError(null);
                cancelForm.reset({ reason: '' });
                setCancelOpen(true);
              }}
            >
              {affectedTenantCount > 0
                ? `Cancel bill (${affectedTenantCount} ${affectedTenantCount === 1 ? 'flat' : 'flats'})`
                : 'Cancel bill'}
            </Button>
          </div>
        )}
      </div>

      {/* Edit Bill Wizard */}
      <AddBillSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        bill={bill}
        renderBillDocumentSlot={renderEditDocumentSlot}
      />

      {/* Cancel Bill Confirmation Sheet */}
      <ResponsiveSheet
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel Utility Bill"
        description={
          affectedTenantCount > 0
            ? `Affects ${affectedTenantCount} ${affectedTenantCount === 1 ? 'tenant' : 'tenants'}`
            : 'Owner-absorbed utility bill'
        }
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setCancelOpen(false)}>
              Keep bill
            </Button>
            <Button
              type="submit"
              form="cancel-bill-form"
              variant="destructive"
              loading={cancelMutation.isPending}
              disabled={!isOnline}
            >
              Confirm cancel
            </Button>
          </div>
        }
      >
        <form
          id="cancel-bill-form"
          onSubmit={(e) => {
            void cancelForm.handleSubmit(handleConfirmCancel)(e);
          }}
          className="space-y-4"
          noValidate
        >
          <div className="flex items-start gap-2.5 rounded border border-overdue/30 bg-overdue-container px-3.5 py-3 font-body text-label-sm text-overdue-on-container">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {affectedTenantCount > 0 ? (
                <>
                  Cancelling this bill{' '}
                  <strong>
                    affects {affectedTenantCount} {affectedTenantCount === 1 ? 'tenant' : 'tenants'}
                  </strong>{' '}
                  — all linked utility charges will be cancelled and any applied payments will be
                  automatically reallocated or kept as advance credit.
                </>
              ) : (
                'Cancelling this bill marks it void in your records.'
              )}
            </span>
          </div>

          <Input
            label="Cancellation reason (optional)"
            placeholder="e.g. Duplicate entry or revised bill issued"
            error={cancelForm.formState.errors.reason?.message}
            {...cancelForm.register('reason')}
          />

          {cancelError && (
            <div
              role="alert"
              className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm font-medium text-overdue-on-container"
            >
              {cancelError}
            </div>
          )}
        </form>
      </ResponsiveSheet>

      <BillAuditHistorySheet
        open={auditOpen}
        onOpenChange={setAuditOpen}
        billId={bill.id}
        title={`History · ${typeLabel} ${periodLabel}`}
      />
    </>
  );
}
