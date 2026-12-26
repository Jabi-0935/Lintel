import { useState } from 'react';
import { ArrowRight, IndianRupee, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { Skeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import {
  RecordPaymentSheet,
  type RecordPaymentSheetProps,
} from '@/features/payments/RecordPaymentSheet';
import { TenancyDetailPage, type TenancyDetailSlots } from '@/features/tenancies/TenancyDetailPage';
import {
  getTenancyTenantName,
  getTenancyUnitName,
  type TenancyOut,
} from '@/features/tenancies/schemas';
import { formatDate, formatMoney } from '@/lib/format';
import { mapLedgerApiError, useGenerateRentMutation, useTenancyBalanceQuery } from './api';

export function TenancyLedgerSlot({
  tenancy,
  renderPaymentProofSlot,
}: {
  tenancy: TenancyOut;
  renderPaymentProofSlot?: RecordPaymentSheetProps['renderProofSlot'];
}) {
  const isOnline = useOnlineStatus();
  const { toast } = useToast();
  const [recordPayOpen, setRecordPayOpen] = useState(false);

  const balanceQuery = useTenancyBalanceQuery(tenancy.id);
  const generateRentMutation = useGenerateRentMutation(tenancy.id);
  const balance = balanceQuery.data;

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

  return (
    <>
      <Card className="space-y-3.5" data-slot="tenancy-ledger">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <IndianRupee className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-text">Rent Ledger & Balance</h2>
          </div>
          <Link
            to={`/tenancies/${tenancy.id}/ledger`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
          >
            Full ledger
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {balanceQuery.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-4 w-48" />
          </div>
        ) : balanceQuery.isError || !balance ? (
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-text-muted">Could not load live balance.</p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void balanceQuery.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-surface-subtle p-3 border border-border">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                  Outstanding
                </p>
                <div className="mt-1 flex items-center gap-2">
                  <MoneyText
                    paise={balance.outstanding}
                    size="md"
                    tone={balance.outstanding > 0 ? 'danger' : 'default'}
                  />
                </div>
                {balance.overdue_paise > 0 && (
                  <div className="mt-1">
                    <StatusChip
                      status="overdue"
                      label={`${formatMoney(balance.overdue_paise)} overdue`}
                    />
                  </div>
                )}
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                  Advance Credit
                </p>
                <div className="mt-1">
                  <MoneyText
                    paise={balance.credit}
                    size="md"
                    tone={balance.credit > 0 ? 'positive' : 'default'}
                  />
                </div>
                <p className="mt-1 text-[11px] text-text-muted tabular-nums">
                  Paid {formatMoney(balance.paid)}
                </p>
              </div>
            </div>

            {balance.next_due && (
              <div className="flex items-center justify-between gap-2 text-xs text-text-muted">
                <span className="truncate">
                  Next due: <strong className="text-text">{balance.next_due.label}</strong> (
                  {formatDate(balance.next_due.due_date, { style: 'short' })})
                </span>
                <MoneyText paise={balance.next_due.outstanding_paise} size="sm" />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                disabled={!isOnline}
                leftIcon={<IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => setRecordPayOpen(true)}
                className="flex-1 sm:flex-none"
              >
                Record payment
              </Button>
              {tenancy.status === 'active' && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!isOnline || generateRentMutation.isPending}
                  loading={generateRentMutation.isPending}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => void handleGenerateRent()}
                >
                  Generate rent
                </Button>
              )}
            </div>
          </>
        )}
      </Card>

      <RecordPaymentSheet
        open={recordPayOpen}
        onOpenChange={setRecordPayOpen}
        tenancyId={tenancy.id}
        tenancyLabel={`${getTenancyUnitName(tenancy)} · ${getTenancyTenantName(tenancy)}`}
        outstandingPaise={balance?.outstanding ?? 0}
        renderProofSlot={renderPaymentProofSlot}
      />
    </>
  );
}

export interface TenancyDetailWithLedgerPageProps {
  slots?: TenancyDetailSlots;
  renderPaymentProofSlot?: RecordPaymentSheetProps['renderProofSlot'];
}

/**
 * Wraps `TenancyDetailPage` with the Phase 4 `TenancyLedgerSlot` while preserving
 * reserved `renderDepositSlot` (M6-FE) and `renderDocumentsSlot` (M7-FE) forwarding.
 */
export function TenancyDetailWithLedgerPage({
  slots,
  renderPaymentProofSlot,
}: TenancyDetailWithLedgerPageProps = {}) {
  return (
    <TenancyDetailPage
      slots={{
        renderDepositSlot: slots?.renderDepositSlot,
        renderDocumentsSlot: slots?.renderDocumentsSlot,
        renderLedgerSlot:
          slots?.renderLedgerSlot ??
          ((tenancy) => (
            <TenancyLedgerSlot tenancy={tenancy} renderPaymentProofSlot={renderPaymentProofSlot} />
          )),
      }}
    />
  );
}
