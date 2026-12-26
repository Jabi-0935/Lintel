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
      <Card className="space-y-3.5" data-slot="tenancy-deposit">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <ShieldCheck className="mt-0.5 h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-sm font-semibold text-text">Security Deposit</h2>
                {tenancy.is_edited && tenancy.deposit && <Badge tone="neutral">Edited</Badge>}
              </div>
              <p className="text-xs text-text-muted truncate">
                {unitLabel} · {tenantLabel}
              </p>
            </div>
          </div>
          <StatusChip status={chip.status} label={chip.label} />
        </div>

        <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-subtle p-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Expected
            </p>
            <div className="mt-1">
              <MoneyText paise={expectedPaise} size="md" />
            </div>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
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
          <p className="text-xs text-text-muted">
            Received on{' '}
            <strong className="text-text">{formatDate(tenancy.deposit.received_on)}</strong>
            {tenancy.deposit.mode ? ` via ${DEPOSIT_MODE_LABELS[tenancy.deposit.mode]}` : ''}
            {tenancy.deposit.notes ? ` · ${tenancy.deposit.notes}` : ''}
          </p>
        )}

        {!tenancy.deposit?.received_on && tenancy.deposit?.notes && (
          <p className="text-xs text-text-muted">{tenancy.deposit.notes}</p>
        )}

        {isSettled && tenancy.settlement && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted/60 px-3 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-text-muted">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Settled on {formatDate(tenancy.settlement.settled_at)} · Refund{' '}
                <MoneyText
                  paise={tenancy.settlement.refund_paise}
                  size="sm"
                  tone="positive"
                  className="text-xs"
                />
              </span>
            </div>
            <Link
              to={`/tenancies/${tenancy.id}/settlement`}
              className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
            >
              <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
              View Settlement Summary
            </Link>
          </div>
        )}

        {isEnded && !isSettled && (
          <p className="flex items-center gap-1.5 text-xs text-text-muted">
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
              className="inline-flex min-h-[44px] lg:min-h-[36px] items-center justify-center gap-1.5 rounded-md border border-border-strong/80 bg-surface px-3 py-1.5 text-xs font-semibold text-text hover:bg-surface-muted transition-colors"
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
