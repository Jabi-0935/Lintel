import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState } from 'react';
import { Ban, History, IndianRupee, Pencil } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { ListRowSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { AuditHistoryContent } from '@/features/ledger/AuditHistorySheet';
import { isApiError } from '@/lib/apiClient';
import { formatDate } from '@/lib/format';
import {
  mapChargeApiError,
  useCancelChargeMutation,
  useChargeQuery,
  useUpdateChargeMutation,
} from './api';
import {
  CHARGE_SOURCE_LABELS,
  cancelReasonSchema,
  editChargeFormSchema,
  getChargeChipState,
  type CancelReasonValues,
  type ChargeOut,
  type EditChargeFormValues,
} from './schemas';

export interface ChargeDetailSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chargeId: string | undefined;
  initialCharge?: ChargeOut | null;
  onRecordPayment?: (charge: ChargeOut) => void;
}

const MODE_LABELS: Record<string, string> = {
  upi: 'UPI',
  cash: 'Cash',
  bank_transfer: 'Bank',
  cheque: 'Cheque',
  other: 'Other',
};

export function ChargeDetailSheet({
  open,
  onOpenChange,
  chargeId,
  initialCharge,
  onRecordPayment,
}: ChargeDetailSheetProps) {
  const isOnline = useOnlineStatus();
  const { toast } = useToast();
  const [mode, setMode] = useState<'view' | 'edit' | 'cancel' | 'history'>('view');
  const [serverError, setServerError] = useState<string | null>(null);

  const chargeQuery = useChargeQuery(open ? chargeId : undefined);
  const charge = chargeQuery.data ?? initialCharge ?? undefined;

  const updateMutation = useUpdateChargeMutation(charge?.id ?? chargeId ?? '');
  const cancelMutation = useCancelChargeMutation(charge?.id ?? chargeId ?? '');

  const editForm = useForm<EditChargeFormValues>({
    resolver: zodResolver(editChargeFormSchema),
    defaultValues: {
      label: '',
      amount_paise: 0,
      due_date: '',
      notes: '',
    },
  });

  const cancelForm = useForm<CancelReasonValues>({
    resolver: zodResolver(cancelReasonSchema),
    defaultValues: { reason: '' },
  });

  const initializedEditIdRef = useRef<string | null>(null);
  const initializedCancelIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      setMode('view');
      setServerError(null);
      initializedEditIdRef.current = null;
      initializedCancelIdRef.current = null;
      return;
    }
    setServerError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (mode !== 'edit') {
      initializedEditIdRef.current = null;
    } else if (charge && initializedEditIdRef.current !== charge.id) {
      initializedEditIdRef.current = charge.id;
      editForm.reset({
        label: charge.label,
        amount_paise: charge.amount_paise,
        due_date: charge.due_date,
        notes: charge.notes ?? '',
      });
    }

    if (mode !== 'cancel') {
      initializedCancelIdRef.current = null;
    } else if (initializedCancelIdRef.current !== (charge?.id ?? 'cancel')) {
      initializedCancelIdRef.current = charge?.id ?? 'cancel';
      cancelForm.reset({ reason: '' });
    }
  }, [open, charge, mode, editForm, cancelForm]);

  const handleSaveEdit = async (values: EditChargeFormValues) => {
    setServerError(null);
    try {
      await updateMutation.mutateAsync({
        label: values.label,
        amount_paise: values.amount_paise,
        due_date: values.due_date,
        notes: values.notes ? values.notes : null,
      });
      toast({ title: 'Charge updated', description: values.label, tone: 'success' });
      setMode('view');
    } catch (err) {
      setServerError(mapChargeApiError(err).message);
    }
  };

  const handleConfirmCancel = async (values: CancelReasonValues) => {
    setServerError(null);
    try {
      await cancelMutation.mutateAsync({ reason: values.reason });
      toast({
        title: 'Charge cancelled',
        description: 'Any payments applied have been reallocated automatically.',
        tone: 'success',
      });
      setMode('view');
    } catch (err) {
      setServerError(mapChargeApiError(err).message);
    }
  };

  const subtitle = charge
    ? [charge.unit_name, charge.property_name, charge.tenant_name].filter(Boolean).join(' · ')
    : undefined;

  const isCancelled = charge?.status === 'cancelled';
  const chip = charge ? getChargeChipState(charge) : null;

  let footer: React.ReactNode = null;
  if (charge && mode === 'view' && !isCancelled) {
    footer = (
      <div className="space-y-2">
        {charge.outstanding_paise > 0 && onRecordPayment && (
          <Button
            type="button"
            className="w-full"
            disabled={!isOnline}
            leftIcon={<IndianRupee className="h-4 w-4" aria-hidden="true" />}
            onClick={() => {
              onOpenChange(false);
              onRecordPayment(charge);
            }}
          >
            Record payment ·{' '}
            <MoneyText paise={charge.outstanding_paise} size="sm" className="text-inherit" />
          </Button>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={!isOnline}
            leftIcon={<Pencil className="h-4 w-4" aria-hidden="true" />}
            onClick={() => {
              setServerError(null);
              setMode('edit');
            }}
          >
            Edit charge
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!isOnline}
            leftIcon={<Ban className="h-4 w-4" aria-hidden="true" />}
            onClick={() => {
              setServerError(null);
              setMode('cancel');
            }}
          >
            Cancel charge
          </Button>
        </div>
      </div>
    );
  } else if (mode === 'edit') {
    footer = (
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={() => setMode('view')}>
          Back
        </Button>
        <Button
          type="submit"
          form="edit-charge-form"
          loading={updateMutation.isPending}
          disabled={!isOnline}
        >
          Save changes
        </Button>
      </div>
    );
  } else if (mode === 'cancel') {
    footer = (
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={() => setMode('view')}>
          Keep charge
        </Button>
        <Button
          type="submit"
          form="cancel-charge-form"
          variant="destructive"
          loading={cancelMutation.isPending}
          disabled={!isOnline}
        >
          Confirm cancel
        </Button>
      </div>
    );
  } else if (mode === 'history') {
    footer = (
      <Button type="button" variant="secondary" className="w-full" onClick={() => setMode('view')}>
        Back to charge detail
      </Button>
    );
  }

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'history' ? 'Charge Edit History' : 'Charge Detail'}
      description={subtitle}
      footer={footer}
    >
      {chargeQuery.isPending && !charge ? (
        <div className="rounded border border-outline-variant bg-surface-container-lowest">
          <ListRowSkeleton />
          <ListRowSkeleton />
        </div>
      ) : chargeQuery.isError && !charge ? (
        <ErrorState
          title="Could not load charge"
          message={
            isApiError(chargeQuery.error) ? chargeQuery.error.message : 'Charge unavailable.'
          }
          requestId={isApiError(chargeQuery.error) ? chargeQuery.error.requestId : undefined}
          onRetry={() => {
            void chargeQuery.refetch();
          }}
        />
      ) : charge ? (
        <div className="space-y-gutter-md">
          {mode === 'view' && (
            <>
              <div className="rounded border border-outline-variant bg-surface-container-low p-gutter-md space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-headline text-title-lg text-on-surface">{charge.label}</h3>
                    {charge.is_edited && (
                      <button
                        type="button"
                        onClick={() => setMode('history')}
                        className="inline-flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        aria-label="View edit history"
                      >
                        <Badge tone="neutral">Edited</Badge>
                      </button>
                    )}
                  </div>
                  {chip && <StatusChip status={chip.status} label={chip.label} />}
                </div>

                <div className="flex items-baseline justify-between gap-3">
                  <MoneyText paise={charge.amount_paise} size="lg" />
                  {charge.outstanding_paise > 0 &&
                    charge.outstanding_paise < charge.amount_paise && (
                      <span className="font-body text-label-sm text-on-surface-variant">
                        Remaining:{' '}
                        <MoneyText
                          paise={charge.outstanding_paise}
                          size="sm"
                          className="text-label-sm font-semibold text-on-surface"
                        />
                      </span>
                    )}
                </div>

                <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  Due {formatDate(charge.due_date)} · {CHARGE_SOURCE_LABELS[charge.source]}
                  {charge.period_start && charge.period_end
                    ? ` · ${formatDate(charge.period_start, { style: 'short' })} – ${formatDate(charge.period_end, { style: 'short' })}`
                    : ''}
                </p>

                {charge.notes && (
                  <p className="pt-2 font-body text-label-sm text-on-surface-variant border-t border-outline-variant">
                    {charge.notes}
                  </p>
                )}

                {isCancelled && (
                  <div className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm text-overdue-on-container">
                    Cancelled on{' '}
                    <span className="font-mono tabular-nums">{formatDate(charge.cancelled_at)}</span>
                    {charge.cancel_reason ? ` · Reason: ${charge.cancel_reason}` : ''}
                  </div>
                )}
              </div>

              <div className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-md space-y-2.5">
                <h4 className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                  Allocations Applied
                </h4>
                {(charge.allocations ?? []).length === 0 ? (
                  <p className="font-body text-label-sm text-on-surface-variant">
                    No payments allocated to this charge yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-outline-variant border-y border-outline-variant">
                    {(charge.allocations ?? []).map((alloc) => (
                      <li
                        key={`${alloc.payment_id}-${alloc.paid_on}`}
                        className="flex items-center justify-between gap-3 py-2.5 font-body text-label-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-on-surface">
                            Payment (
                            <span className="font-mono text-mono-sm tabular-nums">
                              {formatDate(alloc.paid_on, { style: 'short' })}
                            </span>{' '}
                            · {MODE_LABELS[alloc.mode] ?? alloc.mode})
                          </p>
                        </div>
                        <MoneyText paise={alloc.amount_paise} size="sm" />
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-md flex items-center justify-between gap-3">
                <div>
                  <h4 className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                    Audit History
                  </h4>
                  <p className="mt-0.5 font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    {charge.is_edited && charge.last_edited_at
                      ? `Last edited ${formatDate(charge.last_edited_at)}`
                      : `Created ${formatDate(charge.created_at)}`}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<History className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => setMode('history')}
                >
                  View history
                </Button>
              </div>
            </>
          )}

          {mode === 'edit' && (
            <form
              id="edit-charge-form"
              onSubmit={(e) => {
                void editForm.handleSubmit(handleSaveEdit)(e);
              }}
              className="space-y-4"
              noValidate
            >
              <Input
                label="Label"
                error={editForm.formState.errors.label?.message}
                {...editForm.register('label')}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Controller
                  control={editForm.control}
                  name="amount_paise"
                  render={({ field }) => (
                    <MoneyInput
                      label="Amount"
                      valuePaise={field.value ?? null}
                      onChangePaise={(val) => field.onChange(val ?? 0)}
                      error={editForm.formState.errors.amount_paise?.message}
                    />
                  )}
                />
                <DatePicker
                  label="Due date"
                  error={editForm.formState.errors.due_date?.message}
                  {...editForm.register('due_date')}
                />
              </div>
              <Input
                label="Notes (optional)"
                error={editForm.formState.errors.notes?.message}
                {...editForm.register('notes')}
              />
              <p className="font-body text-label-sm text-on-surface-variant">
                Editing a charge automatically recalculates payment allocations and logs an audit
                entry.
              </p>
              {serverError && (
                <div
                  role="alert"
                  className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm font-medium text-overdue-on-container"
                >
                  {serverError}
                </div>
              )}
            </form>
          )}

          {mode === 'cancel' && (
            <form
              id="cancel-charge-form"
              onSubmit={(e) => {
                void cancelForm.handleSubmit(handleConfirmCancel)(e);
              }}
              className="space-y-4"
              noValidate
            >
              <p className="font-body text-body-md text-on-surface-variant">
                Cancelling <strong className="text-on-surface">{charge.label}</strong> will free any
                applied payments and reallocate them to remaining dues.
              </p>
              <Input
                label="Cancellation reason"
                placeholder="e.g. Waived late fee / Duplicate charge"
                error={cancelForm.formState.errors.reason?.message}
                {...cancelForm.register('reason')}
              />
              {serverError && (
                <div
                  role="alert"
                  className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm font-medium text-overdue-on-container"
                >
                  {serverError}
                </div>
              )}
            </form>
          )}

          {mode === 'history' && (
            <AuditHistoryContent
              entityType="charge"
              entityId={charge.id}
              enabled={open && mode === 'history'}
            />
          )}
        </div>
      ) : null}
    </ResponsiveSheet>
  );
}
