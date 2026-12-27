import { History } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { ListRowSkeleton } from '@/components/Skeletons';
import { Badge } from '@/components/ui/Badge';
import { isApiError } from '@/lib/apiClient';
import { formatDate, formatMoney } from '@/lib/format';
import { useAuditLogsQuery } from './api';
import { AUDIT_ACTION_LABELS, type AuditAction, type AuditLogOut } from './schemas';

export interface AuditHistorySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityType: 'charge' | 'payment' | 'tenancy';
  entityId: string | undefined;
  title?: string;
}

const AUDIT_FIELD_LABELS: Record<string, string> = {
  amount_paise: 'Amount',
  due_date: 'Due date',
  paid_on: 'Paid on',
  label: 'Label',
  mode: 'Payment mode',
  reference: 'Reference',
  notes: 'Notes',
  cancel_reason: 'Cancel reason',
  cancelled_at: 'Cancelled',
  type: 'Type',
};

const REDACTED_KEYS = new Set(['password', 'password_hash', 'id_number', 'token', 'secret']);

function formatAuditFieldValue(key: string, val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (REDACTED_KEYS.has(key)) return '••••';
  if (key.endsWith('_paise') && typeof val === 'number') {
    return formatMoney(val);
  }
  if (
    (key === 'due_date' || key === 'paid_on' || key === 'period_start' || key === 'period_end') &&
    typeof val === 'string'
  ) {
    return formatDate(val);
  }
  if (key === 'cancelled_at' && typeof val === 'string') {
    return formatDate(val);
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

function computeAuditDiffs(entry: AuditLogOut): AuditDiffLine[] {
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
      key === 'id'
    ) {
      continue;
    }
    const prevVal = before[key];
    const nextVal = after[key];
    if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue;

    const label = AUDIT_FIELD_LABELS[key] ?? key.replace(/_/g, ' ');
    if (entry.action === 'create') {
      if (nextVal === null || nextVal === undefined || nextVal === '') continue;
      lines.push({
        field: key,
        label,
        to: formatAuditFieldValue(key, nextVal),
      });
    } else {
      lines.push({
        field: key,
        label,
        from: formatAuditFieldValue(key, prevVal),
        to: formatAuditFieldValue(key, nextVal),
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
    case 'settle':
      return 'warning';
    default:
      return 'neutral';
  }
}

export interface AuditHistoryContentProps {
  entityType: 'charge' | 'payment' | 'tenancy';
  entityId: string | undefined;
  enabled?: boolean;
}

export function AuditHistoryContent({
  entityType,
  entityId,
  enabled = true,
}: AuditHistoryContentProps) {
  const query = useAuditLogsQuery(entityType, entityId, enabled);
  const items = query.data?.items ?? [];

  if (query.isPending) {
    return (
      <div className="rounded border border-outline-variant bg-surface-container-lowest">
        <ListRowSkeleton />
        <ListRowSkeleton />
      </div>
    );
  }

  if (query.isError) {
    return (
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
    );
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<History className="h-6 w-6" aria-hidden="true" />}
        title="No history recorded yet"
        description="Changes, edits, and cancellations for this item will appear here."
      />
    );
  }

  return (
    <div className="space-y-3" data-testid="audit-history-list">
      {items.map((entry) => {
        const diffs = computeAuditDiffs(entry);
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
  );
}

export function AuditHistorySheet({
  open,
  onOpenChange,
  entityType,
  entityId,
  title = 'Edit History',
}: AuditHistorySheetProps) {
  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description="Complete change log recorded for this entry"
    >
      <AuditHistoryContent entityType={entityType} entityId={entityId} enabled={open} />
    </ResponsiveSheet>
  );
}
