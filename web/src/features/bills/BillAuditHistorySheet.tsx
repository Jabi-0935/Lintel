import { History } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { ListRowSkeleton } from '@/components/Skeletons';
import { Badge } from '@/components/ui/Badge';
import { useAuditLogsQuery } from '@/features/ledger/api';
import { AUDIT_ACTION_LABELS, type AuditAction, type AuditLogOut } from '@/features/ledger/schemas';
import { isApiError } from '@/lib/apiClient';
import { formatDate, formatMoney } from '@/lib/format';

export interface BillAuditHistorySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  billId: string | undefined;
  title?: string;
}

const BILL_AUDIT_FIELD_LABELS: Record<string, string> = {
  amount_paise: 'Amount',
  owner_absorbed_paise: 'Owner absorbed',
  type: 'Utility type',
  period_start: 'Period start',
  period_end: 'Period end',
  bill_due_date: 'Due date',
  bill_number: 'Bill number',
  units_consumed: 'Units consumed',
  split_mode: 'Split mode',
  charge_tenant: 'Charge tenant',
  notes: 'Notes',
  cancelled_at: 'Cancelled',
  cancel_reason: 'Cancel reason',
  shares: 'Flat shares',
};

function formatBillAuditValue(key: string, val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (key.endsWith('_paise') && typeof val === 'number') {
    return formatMoney(val);
  }
  if (
    (key === 'period_start' ||
      key === 'period_end' ||
      key === 'bill_due_date' ||
      key === 'cancelled_at') &&
    typeof val === 'string'
  ) {
    return formatDate(val);
  }
  if (key === 'shares' && Array.isArray(val)) {
    return `${val.length} flat ${val.length === 1 ? 'share' : 'shares'}`;
  }
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'string' || typeof val === 'number') return String(val);
  return JSON.stringify(val);
}

interface AuditDiffLine {
  field: string;
  label: string;
  from?: string;
  to: string;
}

function computeBillAuditDiffs(entry: AuditLogOut): AuditDiffLine[] {
  const before = entry.before ?? {};
  const after = entry.after ?? {};
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));

  const lines: AuditDiffLine[] = [];
  for (const key of keys) {
    if (
      key === 'updated_at' ||
      key === 'created_at' ||
      key === 'last_edited_at' ||
      key === 'is_edited' ||
      key === 'owner_id' ||
      key === 'id' ||
      key === 'scope' ||
      key === 'property_id' ||
      key === 'unit_id'
    ) {
      continue;
    }
    const prevVal = before[key];
    const nextVal = after[key];
    if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue;

    const label = BILL_AUDIT_FIELD_LABELS[key] ?? key.replace(/_/g, ' ');
    if (entry.action === 'create') {
      if (nextVal === null || nextVal === undefined || nextVal === '') continue;
      lines.push({
        field: key,
        label,
        to: formatBillAuditValue(key, nextVal),
      });
    } else {
      lines.push({
        field: key,
        label,
        from: formatBillAuditValue(key, prevVal),
        to: formatBillAuditValue(key, nextVal),
      });
    }
  }
  return lines;
}

function actionTone(action: AuditAction): 'neutral' | 'primary' | 'danger' | 'success' | 'warning' {
  switch (action) {
    case 'create':
      return 'success';
    case 'update':
      return 'primary';
    case 'cancel':
    case 'delete':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function BillAuditHistorySheet({
  open,
  onOpenChange,
  billId,
  title = 'Bill Edit History',
}: BillAuditHistorySheetProps) {
  const query = useAuditLogsQuery('bill', billId, open);
  const items = query.data?.items ?? [];

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description="Complete change log recorded for this utility bill"
    >
      {query.isPending ? (
        <div className="rounded border border-outline-variant bg-surface-container-lowest">
          <ListRowSkeleton />
          <ListRowSkeleton />
        </div>
      ) : query.isError ? (
        <ErrorState
          title="Could not load audit history"
          message={
            isApiError(query.error) ? query.error.message : 'Audit logs are currently unavailable.'
          }
          requestId={isApiError(query.error) ? query.error.requestId : undefined}
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<History className="h-6 w-6" aria-hidden="true" />}
          title="No history recorded yet"
          description="Edits and cancellations for this utility bill will appear here."
        />
      ) : (
        <div className="space-y-3" data-testid="bill-audit-history-list">
          {items.map((entry) => {
            const diffs = computeBillAuditDiffs(entry);
            return (
              <div
                key={entry.id}
                className="rounded border border-outline-variant bg-surface-container-low p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge tone={actionTone(entry.action)}>{AUDIT_ACTION_LABELS[entry.action]}</Badge>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    {formatDate(entry.at)}
                  </span>
                </div>

                {diffs.length > 0 ? (
                  <ul className="space-y-1 font-body text-label-sm">
                    {diffs.map((d) => (
                      <li
                        key={d.field}
                        className="flex flex-wrap items-baseline gap-1.5 text-on-surface"
                      >
                        <span className="font-label capitalize text-on-surface-variant">
                          {d.label}:
                        </span>
                        {d.from !== undefined ? (
                          <>
                            <span className="font-mono text-mono-sm tabular-nums line-through text-on-surface-variant">
                              {d.from}
                            </span>
                            <span aria-hidden="true" className="text-on-surface-variant">
                              →
                            </span>
                            <span className="font-mono text-mono-sm tabular-nums font-semibold text-on-surface">
                              {d.to}
                            </span>
                          </>
                        ) : (
                          <span className="font-mono text-mono-sm tabular-nums font-semibold text-on-surface">
                            {d.to}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="font-body text-label-sm text-on-surface-variant">
                    Recorded state snapshot.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </ResponsiveSheet>
  );
}
