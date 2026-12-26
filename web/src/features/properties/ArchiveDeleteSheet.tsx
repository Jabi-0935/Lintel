import { useEffect, useState } from 'react';
import { AlertTriangle, Archive, RotateCcw, Trash2 } from 'lucide-react';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { Button } from '@/components/ui/Button';

export interface ArchiveDeleteSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityKind: 'property' | 'flat';
  entityName: string;
  isArchived: boolean;
  hasActiveTenancy?: boolean;
  onArchive: () => Promise<void>;
  onUnarchive?: () => Promise<void>;
  onDelete: () => Promise<void>;
}

export function ArchiveDeleteSheet({
  open,
  onOpenChange,
  entityKind,
  entityName,
  isArchived,
  hasActiveTenancy = false,
  onArchive,
  onUnarchive,
  onDelete,
}: ArchiveDeleteSheetProps) {
  const [busy, setBusy] = useState<'archive' | 'unarchive' | 'delete' | null>(null);
  const [inUseWarning, setInUseWarning] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setBusy(null);
      setInUseWarning(null);
      setErrorMessage(null);
    }
  }, [open]);

  const noun = entityKind === 'property' ? 'Property' : 'Flat';

  const handleArchive = async () => {
    setBusy('archive');
    setErrorMessage(null);
    try {
      await onArchive();
      onOpenChange(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : `Unable to archive this ${entityKind}.`);
    } finally {
      setBusy(null);
    }
  };

  const handleUnarchive = async () => {
    if (!onUnarchive) return;
    setBusy('unarchive');
    setErrorMessage(null);
    try {
      await onUnarchive();
      onOpenChange(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : `Unable to restore this ${entityKind}.`);
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async () => {
    setBusy('delete');
    setErrorMessage(null);
    try {
      await onDelete();
      onOpenChange(false);
    } catch (err) {
      const rawCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? (err as { code?: unknown }).code
          : undefined;
      const code = typeof rawCode === 'string' ? rawCode : '';
      const message = err instanceof Error ? err.message : `Unable to delete this ${entityKind}.`;

      if (code === 'entity_in_use') {
        setInUseWarning(message);
      } else {
        setErrorMessage(message);
      }
    } finally {
      setBusy(null);
    }
  };

  if (isArchived) {
    return (
      <ResponsiveSheet
        open={open}
        onOpenChange={onOpenChange}
        title={`Restore ${entityName}?`}
        description="Makes this record visible in active lists again."
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            {onUnarchive && (
              <Button
                loading={busy === 'unarchive'}
                leftIcon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
                onClick={() => void handleUnarchive()}
              >
                Restore {noun}
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-3 text-sm text-text-muted">
          {errorMessage && (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-status-overdue-bg px-3 py-2 text-xs font-medium text-status-overdue-fg"
            >
              {errorMessage}
            </div>
          )}
          <p>
            Restoring <strong className="text-text">{entityName}</strong> brings it back into your
            default portfolio views with all historical records intact.
          </p>
        </div>
      </ResponsiveSheet>
    );
  }

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={
        inUseWarning
          ? `Cannot permanently delete ${entityName}`
          : `Archive or delete ${entityName}?`
      }
      description="Preserves all ledger and tenancy history"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          {!inUseWarning && (
            <Button
              variant="destructive"
              size="sm"
              loading={busy === 'delete'}
              disabled={busy !== null || hasActiveTenancy}
              leftIcon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleDelete()}
            >
              Delete permanently
            </Button>
          )}
          <div className="flex flex-1 justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={busy !== null}
            >
              Cancel
            </Button>
            <Button
              loading={busy === 'archive'}
              disabled={busy !== null || hasActiveTenancy}
              leftIcon={<Archive className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleArchive()}
            >
              {inUseWarning ? `Archive ${noun} instead` : `Archive ${noun}`}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {hasActiveTenancy && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-status-overdue-fg/25 bg-status-overdue-bg p-3 text-xs text-status-overdue-fg"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Active tenancy in progress</p>
              <p className="mt-0.5 leading-relaxed">
                {entityKind === 'property'
                  ? 'One or more flats in this property currently have an active tenancy. End active tenancies before archiving.'
                  : 'This flat has an active tenancy. End the tenancy before archiving or deleting.'}
              </p>
            </div>
          </div>
        )}

        {inUseWarning && (
          <div
            role="alert"
            className="rounded-lg border-l-4 border-l-warning border border-border bg-surface-muted/60 p-3.5"
          >
            <p className="text-sm font-semibold text-text">
              Cannot permanently delete {entityName}
            </p>
            <p className="mt-1 text-xs text-text-muted leading-relaxed">{inUseWarning}</p>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-danger/30 bg-status-overdue-bg px-3 py-2 text-xs font-medium text-status-overdue-fg"
          >
            {errorMessage}
          </div>
        )}

        {!inUseWarning && (
          <div className="space-y-2.5 text-sm text-text-muted leading-relaxed">
            <p>
              <strong className="text-text">Archive</strong> hides{' '}
              <strong className="text-text">{entityName}</strong> from active lists while preserving
              every tenancy, charge, and payment record. You can restore it anytime.
            </p>
            <p className="text-xs">
              Permanent deletion is only allowed if this {entityKind} has never been linked to{' '}
              {entityKind === 'property' ? 'any flats or records' : 'any tenancies or bills'}.
            </p>
          </div>
        )}
      </div>
    </ResponsiveSheet>
  );
}
