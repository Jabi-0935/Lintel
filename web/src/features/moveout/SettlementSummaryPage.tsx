import { AlertTriangle, ArrowLeft, Info, Printer, Share2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { isApiError } from '@/lib/apiClient';
import { formatDate, formatMoney } from '@/lib/format';
import { useSettlementSummaryQuery } from './api';
import { REFUND_MODE_LABELS, type SettlementSummaryRead } from './schemas';

function buildShareText(summary: SettlementSummaryRead): string {
  const lines = [
    `Move-Out Settlement Summary — ${summary.property_name} · ${summary.unit_name}`,
    `Tenant: ${summary.tenant_name}`,
    `Tenancy: ${formatDate(summary.start_date)} to ${formatDate(summary.end_date)}`,
    `Security Deposit Received: ${formatMoney(summary.deposit_received_paise)}`,
  ];
  if (summary.applied_to_dues_paise > 0) {
    lines.push(`Outstanding Dues Applied: -${formatMoney(summary.applied_to_dues_paise)}`);
  }
  for (const ded of summary.deductions) {
    lines.push(`${ded.reason}: -${formatMoney(ded.amount_paise)}`);
  }
  lines.push(`Net Refund Paid: ${formatMoney(summary.refund_paise)}`);
  if (summary.remaining_dues_paise > 0) {
    lines.push(`Remaining Unpaid Dues: ${formatMoney(summary.remaining_dues_paise)}`);
  }
  return lines.join('\n');
}

export function SettlementSummaryPage() {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const summaryQuery = useSettlementSummaryQuery(id);

  const handlePrint = () => {
    window.print();
  };

  const handleShare = async () => {
    if (!summaryQuery.data) return;
    const text = buildShareText(summaryQuery.data);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: `Settlement Summary · ${summaryQuery.data.unit_name}`,
          text,
        });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        toast({
          title: 'Settlement summary copied to clipboard',
          tone: 'success',
        });
        return;
      }
    } catch {
      // User cancelled share or clipboard unavailable; fall back to print
    }
    window.print();
  };

  if (summaryQuery.isPending) {
    return (
      <>
        <PageHeader
          title="Settlement Summary"
          leading={
            <Link
              to={id ? `/tenancies/${id}` : '/properties'}
              aria-label="Back to tenancy"
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[720px] px-4 py-4 lg:px-7 lg:py-6">
          <PageSkeleton />
        </div>
      </>
    );
  }

  if (summaryQuery.isError || !summaryQuery.data) {
    return (
      <>
        <PageHeader
          title="Settlement Summary"
          leading={
            <Link
              to={id ? `/tenancies/${id}` : '/properties'}
              aria-label="Back to tenancy"
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[720px] px-4 py-4 lg:px-7 lg:py-6">
          <ErrorState
            title="Could not load settlement summary"
            message={
              isApiError(summaryQuery.error)
                ? summaryQuery.error.message
                : 'Settlement summary is unavailable for this tenancy.'
            }
            requestId={isApiError(summaryQuery.error) ? summaryQuery.error.requestId : undefined}
            onRetry={() => {
              void summaryQuery.refetch();
            }}
          />
        </div>
      </>
    );
  }

  const summary = summaryQuery.data;
  const refundModeLabel = summary.mode ? REFUND_MODE_LABELS[summary.mode] : null;
  const refundDateLabel = summary.refunded_on
    ? formatDate(summary.refunded_on, { style: 'short' })
    : null;
  const refundMeta = [refundModeLabel, refundDateLabel].filter(Boolean).join(' · ');

  return (
    <>
      <style>
        {`@media print {
          aside, nav, .print\\:hidden { display: none !important; }
          body, main { background: #ffffff !important; color: #0f172a !important; padding: 0 !important; }
        }`}
      </style>

      <div className="print:hidden">
        <PageHeader
          title={`Settlement Summary · ${summary.unit_name}`}
          subtitle={`Settled ${formatDate(summary.settled_at)} · Shareable & printable statement`}
          leading={
            <Link
              to={`/tenancies/${summary.tenancy_id}`}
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
                variant="secondary"
                size="sm"
                leftIcon={<Share2 className="h-4 w-4" aria-hidden="true" />}
                onClick={() => void handleShare()}
              >
                Share
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<Printer className="h-4 w-4" aria-hidden="true" />}
                onClick={handlePrint}
              >
                Print
              </Button>
            </div>
          }
        />
      </div>

      <div className="mx-auto max-w-[720px] space-y-4 px-4 py-4 lg:px-7 lg:py-6 print:max-w-none print:p-0">
        <Card
          className="space-y-5 print:border-0 print:shadow-none"
          data-testid="settlement-summary-card"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div className="space-y-1 min-w-0">
              <h2 className="text-lg font-bold text-text">Move-Out Settlement</h2>
              <p className="text-sm text-text-muted">
                {summary.property_name} · {summary.unit_name} · {summary.tenant_name}
              </p>
              <p className="text-xs text-text-muted">
                {formatDate(summary.start_date)} – {formatDate(summary.end_date)}
                {summary.tenant_phone ? ` · ${summary.tenant_phone}` : ''}
              </p>
            </div>
            <StatusChip status="vacant" label="Ended · Read-only" />
          </div>

          {/* Itemized Breakdown */}
          <dl className="space-y-3 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <dt className="text-text-muted">Security Deposit Received</dt>
                {summary.deposit_received_on && (
                  <dd className="text-xs text-text-muted">
                    {formatDate(summary.deposit_received_on)}
                    {summary.deposit_mode ? ` · ${REFUND_MODE_LABELS[summary.deposit_mode]}` : ''}
                  </dd>
                )}
              </div>
              <dd className="font-semibold text-text tabular-nums">
                {formatMoney(summary.deposit_received_paise)}
              </dd>
            </div>

            {summary.applied_to_dues_paise > 0 && (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-text-muted">Outstanding Dues Applied</dt>
                <dd className="font-semibold text-danger tabular-nums">
                  − {formatMoney(summary.applied_to_dues_paise)}
                </dd>
              </div>
            )}

            {summary.deductions.map((ded, idx) => (
              <div
                key={`${ded.reason}-${idx}`}
                className="flex items-baseline justify-between gap-3"
              >
                <dt className="text-text-muted">{ded.reason}</dt>
                <dd className="font-semibold text-danger tabular-nums">
                  − {formatMoney(ded.amount_paise)}
                </dd>
              </div>
            ))}

            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3 text-base">
              <dt className="font-bold text-text">
                Refund Paid{refundMeta ? ` (${refundMeta})` : ''}
              </dt>
              <dd>
                <MoneyText
                  paise={summary.refund_paise}
                  size="lg"
                  tone={summary.refund_paise > 0 ? 'positive' : 'default'}
                />
              </dd>
            </div>
          </dl>

          {summary.remaining_dues_paise > 0 && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-status-due-bg p-3 text-xs text-status-due-fg"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  Remaining unpaid dues: {formatMoney(summary.remaining_dues_paise)}
                </p>
                <p className="mt-0.5 leading-relaxed">
                  Security deposit was less than total dues and deductions. Net refund is ₹0 and
                  remaining unpaid dues stay flagged on the ended ledger.
                </p>
              </div>
            </div>
          )}

          {summary.credit_paise > 0 && (
            <div className="flex items-start gap-2.5 rounded-lg border border-info/30 bg-status-occupied-bg p-3 text-xs text-status-occupied-fg">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="leading-relaxed">
                {summary.credit_note ??
                  `Unapplied tenant credit balance of ${formatMoney(summary.credit_paise)} should be handled separately by the owner.`}
              </p>
            </div>
          )}

          {summary.notes && (
            <div className="border-t border-border pt-3 text-xs text-text-muted">
              <span className="font-semibold text-text">Notes:</span> {summary.notes}
            </div>
          )}
        </Card>

        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <Link
            to={`/tenancies/${summary.tenancy_id}/ledger`}
            className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-border-strong/60 bg-surface px-4 py-2 text-sm font-semibold text-text hover:bg-surface-muted transition-colors"
          >
            View Ended Ledger (Read-only)
          </Link>
          <Link
            to={`/units/${summary.unit_id}`}
            className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-border-strong/60 bg-surface px-4 py-2 text-sm font-semibold text-text hover:bg-surface-muted transition-colors"
          >
            Go to {summary.unit_name}
          </Link>
        </div>
      </div>
    </>
  );
}
