import { useState } from 'react';
import { ArrowRight, FileCheck2, Lock, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { StatusChip, type StatusKind } from '@/components/StatusChip';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { formatDate } from '@/lib/format';
import { getTenancyTenantName, getTenancyUnitName } from '@/features/tenancies/schemas';
import { DepositSheet } from './DepositSheet';
import {
  DEPOSIT_MODE_LABELS,
  getDepositStatus,
  type DepositStatusKind,
  type TenancyWithSettlement,
} from './schemas';

export interface DepositCardProps {
  tenancy: TenancyWithSettlement;
}

const DEPOSIT_CHIP_MAP: Record<DepositStatusKind, { status: StatusKind; label: string }> = {
  none: { status: 'vacant', label: 'Not set' },
  expected: { status: 'due', label: 'Expected' },
  received: { status: 'paid', label: 'Received' },
  settled: { status: 'vacant', label: 'Settled · Read-only' },
};

export function DepositCard({ tenancy }: DepositCardProps) {
  const isOnline = useOnlineStatus();
  const [sheetOpen, setSheetOpen] = useState(false);

  const unitLabel = getTenancyUnitName(tenancy);
  const tenantLabel = getTenancyTenantName(tenancy);
  const depositStatus = getDepositStatus(tenancy);
  const chip = DEPOSIT_CHIP_MAP[depositStatus];

  const isSettled = Boolean(tenancy.settlement);
  const isEnded = tenancy.status === 'ended';
  const isReadOnly = isSettled || isEnded;

  const expectedPaise = tenancy.deposit?.amount_paise ?? 0;
  const receivedPaise = tenancy.deposit?.received_on ? expectedPaise : 0;

  return (
    <>
      <Card className="space-y-gutter-md" data-slot="tenancy-deposit">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <ShieldCheck className="mt-0.5 h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="font-headline text-title-md text-on-surface">Security Deposit</h2>
                {tenancy.is_edited && tenancy.deposit && <Badge tone="neutral">Edited</Badge>}
              </div>
              <p className="font-body text-label-sm text-on-surface-variant truncate">
                {unitLabel} · {tenantLabel}
              </p>
            </div>
          </div>
          <StatusChip status={chip.status} label={chip.label} />
        </div>

        <div className="grid grid-cols-2 divide-x divide-outline-variant rounded border border-outline-variant bg-surface-container-low p-3.5">
          <div className="pr-gutter-sm">
            <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
              Expected
            </p>
            <div className="mt-1">
              <MoneyText paise={expectedPaise} size="md" />
            </div>
          </div>
          <div className="pl-gutter-md">
            <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
              Received
            </p>
            <div className="mt-1">
              <MoneyText
                paise={receivedPaise}
                size="md"
                tone={receivedPaise > 0 ? 'positive' : 'muted'}
              />
            </div>
          </div>
        </div>

        {tenancy.deposit?.received_on && (
          <p className="font-body text-label-sm text-on-surface-variant">
            Received on{' '}
            <strong className="font-mono text-mono-sm font-semibold text-on-surface tabular-nums">
              {formatDate(tenancy.deposit.received_on)}
            </strong>
            {tenancy.deposit.mode ? ` via ${DEPOSIT_MODE_LABELS[tenancy.deposit.mode]}` : ''}
            {tenancy.deposit.notes ? ` · ${tenancy.deposit.notes}` : ''}
          </p>
        )}

        {!tenancy.deposit?.received_on && tenancy.deposit?.notes && (
          <p className="font-body text-label-sm text-on-surface-variant">{tenancy.deposit.notes}</p>
        )}

        {isSettled && tenancy.settlement && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-outline-variant bg-surface-container-low px-3 py-2.5 font-body text-label-sm">
            <div className="flex items-center gap-2 text-on-surface-variant">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Settled on{' '}
                <span className="font-mono text-mono-sm tabular-nums">
                  {formatDate(tenancy.settlement.settled_at)}
                </span>{' '}
                · Refund{' '}
                <MoneyText
                  paise={tenancy.settlement.refund_paise}
                  size="sm"
                  tone="positive"
                  className="text-mono-sm"
                />
              </span>
            </div>
            <Link
              to={`/tenancies/${tenancy.id}/settlement`}
              className="inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline"
            >
              <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
              View Settlement Summary
            </Link>
          </div>
        )}

        {isEnded && !isSettled && (
          <p className="flex items-center gap-1.5 font-body text-label-sm text-on-surface-variant">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Tenancy ended. Security deposit is read-only.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {!isReadOnly ? (
            <Button
              type="button"
              variant={depositStatus === 'received' ? 'secondary' : 'primary'}
              size="sm"
              disabled={!isOnline}
              onClick={() => setSheetOpen(true)}
              className="flex-1 sm:flex-none"
            >
              {depositStatus === 'expected'
                ? 'Mark Deposit Received'
                : depositStatus === 'received'
                  ? 'Edit Deposit'
                  : 'Set / Mark Received'}
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled
              aria-label="Set / Mark Received (disabled after settlement)"
            >
              {isSettled ? 'Deposit Settled' : 'Deposit Locked'}
            </Button>
          )}

          {tenancy.status === 'active' && !isSettled && (
            <Link
              to={`/tenancies/${tenancy.id}/move-out`}
              className="inline-flex min-h-[44px] lg:min-h-[36px] items-center justify-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest px-3 py-1.5 font-label text-label-sm text-on-surface transition-colors duration-state-change ease-state-change hover:bg-surface-container-low"
            >
              Start Move-Out Settlement
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </Card>

      <DepositSheet open={sheetOpen} onOpenChange={setSheetOpen} tenancy={tenancy} />
    </>
  );
}
