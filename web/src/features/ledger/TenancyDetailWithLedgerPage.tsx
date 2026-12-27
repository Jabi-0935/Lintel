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
      <Card className="space-y-gutter-md" data-slot="tenancy-ledger">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <IndianRupee className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-on-surface">Rent Ledger & Balance</h2>
          </div>
          <Link
            to={`/tenancies/${tenancy.id}/ledger`}
            className="inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline"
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
            <p className="font-body text-body-md text-on-surface-variant">
              Could not load live balance.
            </p>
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
            <div className="grid grid-cols-2 divide-x divide-outline-variant rounded border border-outline-variant bg-surface-container-low p-3.5">
              <div className="pr-gutter-sm">
                <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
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
                  <div className="mt-1.5">
                    <StatusChip
                      status="overdue"
                      label={`${formatMoney(balance.overdue_paise)} overdue`}
                    />
                  </div>
                )}
              </div>

              <div className="pl-gutter-md">
                <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                  Advance Credit
                </p>
                <div className="mt-1">
                  <MoneyText
                    paise={balance.credit}
                    size="md"
                    tone={balance.credit > 0 ? 'positive' : 'default'}
                  />
                </div>
                <p className="mt-1 font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  Paid {formatMoney(balance.paid)}
                </p>
              </div>
            </div>

            {balance.next_due && (
              <div className="flex items-center justify-between gap-2 font-body text-body-md text-on-surface-variant">
                <span className="truncate">
                  Next due:{' '}
                  <strong className="font-medium text-on-surface">{balance.next_due.label}</strong>{' '}
                  <span className="font-mono text-mono-sm tabular-nums">
                    ({formatDate(balance.next_due.due_date, { style: 'short' })})
                  </span>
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
