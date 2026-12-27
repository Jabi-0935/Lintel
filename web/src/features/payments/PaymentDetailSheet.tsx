import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Ban, History, Paperclip, Pencil } from 'lucide-react';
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
import { cn } from '@/lib/utils';
import {
  mapPaymentApiError,
  useCancelPaymentMutation,
  usePaymentQuery,
  useUpdatePaymentMutation,
} from './api';
import {
  PAYMENT_MODES,
  PAYMENT_MODE_FULL_LABELS,
  PAYMENT_MODE_LABELS,
  cancelPaymentSchema,
  editPaymentFormSchema,
  type CancelPaymentValues,
  type EditPaymentFormValues,
  type PaymentOut,
} from './schemas';

export interface PaymentDetailSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  paymentId: string | undefined;
  initialPayment?: PaymentOut | null;
  /**
   * Reserved extension slot for Phase 7 (`M7-FE`) to attach or preview payment proof.
   */
  renderProofSlot?: (payment: PaymentOut) => ReactNode;
}

export function DefaultPaymentProofSlot({ payment }: { payment: PaymentOut }) {
  return (
    <div
      data-slot="payment-proof"
      className="flex items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-lowest p-gutter-md"
    >
      <div className="min-w-0">
        <h4 className="font-title text-title-md text-on-surface">Payment Proof</h4>
        <p className="mt-0.5 font-body text-label-sm text-on-surface-variant">
          {payment.proof_document_id ? (
            <>
              Document attached (
              <span className="font-mono text-mono-sm">{payment.proof_document_id}</span>)
            </>
          ) : (
            'No screenshot or receipt attached.'
          )}
        </p>
      </div>
      <span className="inline-flex items-center gap-1 rounded border border-outline-variant bg-surface-container-low px-2.5 py-1.5 font-label text-label-sm text-on-surface-variant shrink-0">
        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
        Optional
      </span>
    </div>
  );
}

export function PaymentDetailSheet({
  open,
  onOpenChange,
  paymentId,
  initialPayment,
  renderProofSlot,
}: PaymentDetailSheetProps) {
  const isOnline = useOnlineStatus();
  const { toast } = useToast();
  const [mode, setMode] = useState<'view' | 'edit' | 'cancel' | 'history'>('view');
  const [serverError, setServerError] = useState<string | null>(null);

  const paymentQuery = usePaymentQuery(open ? paymentId : undefined);
  const payment = paymentQuery.data ?? initialPayment ?? undefined;

  const updateMutation = useUpdatePaymentMutation(payment?.id ?? paymentId ?? '');
  const cancelMutation = useCancelPaymentMutation(payment?.id ?? paymentId ?? '');

  const editForm = useForm<EditPaymentFormValues>({
    resolver: zodResolver(editPaymentFormSchema),
    defaultValues: {
      amount_paise: 0,
      paid_on: '',
      mode: 'upi',
      reference: '',
      notes: '',
    },
  });

  const cancelForm = useForm<CancelPaymentValues>({
    resolver: zodResolver(cancelPaymentSchema),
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
    } else if (payment && initializedEditIdRef.current !== payment.id) {
      initializedEditIdRef.current = payment.id;
      editForm.reset({
        amount_paise: payment.amount_paise,
        paid_on: payment.paid_on,
        mode: payment.mode,
        reference: payment.reference ?? '',
        notes: payment.notes ?? '',
      });
    }

    if (mode !== 'cancel') {
      initializedCancelIdRef.current = null;
    } else if (initializedCancelIdRef.current !== (payment?.id ?? 'cancel')) {
      initializedCancelIdRef.current = payment?.id ?? 'cancel';
      cancelForm.reset({ reason: '' });
    }
  }, [open, payment, mode, editForm, cancelForm]);

  const handleSaveEdit = async (values: EditPaymentFormValues) => {
    setServerError(null);
    try {
      await updateMutation.mutateAsync({
        amount_paise: values.amount_paise,
        paid_on: values.paid_on,
        mode: values.mode,
        reference: values.reference ? values.reference : null,
        notes: values.notes ? values.notes : null,
      });
      toast({
        title: 'Payment updated',
        description: 'Allocations have been recalculated.',
        tone: 'success',
      });
      setMode('view');
    } catch (err) {
      setServerError(mapPaymentApiError(err).message);
    }
  };

  const handleConfirmCancel = async (values: CancelPaymentValues) => {
    setServerError(null);
    try {
      await cancelMutation.mutateAsync({ reason: values.reason });
      toast({
        title: 'Payment cancelled',
        description: 'Tenancy allocations and dues have been updated.',
        tone: 'success',
      });
      setMode('view');
    } catch (err) {
      setServerError(mapPaymentApiError(err).message);
    }
  };

  const subtitle = payment
    ? [payment.unit_name, payment.property_name, payment.tenant_name].filter(Boolean).join(' · ')
    : undefined;

  const isCancelled = Boolean(payment?.cancelled_at);
  const selectedEditMode = editForm.watch('mode');

  let footer: React.ReactNode = null;
  if (payment && mode === 'view' && !isCancelled) {
    footer = (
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
          Edit payment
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
          Cancel payment
        </Button>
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
          form="edit-payment-form"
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
          Keep payment
        </Button>
        <Button
          type="submit"
          form="cancel-payment-form"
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
        Back to payment detail
      </Button>
    );
  }

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={mode === 'history' ? 'Payment Edit History' : 'Payment Detail'}
      description={subtitle}
      footer={footer}
    >
      {paymentQuery.isPending && !payment ? (
        <div className="rounded border border-outline-variant bg-surface-container-lowest">
          <ListRowSkeleton />
          <ListRowSkeleton />
        </div>
      ) : paymentQuery.isError && !payment ? (
        <ErrorState
          title="Could not load payment"
          message={
            isApiError(paymentQuery.error) ? paymentQuery.error.message : 'Payment unavailable.'
          }
          requestId={isApiError(paymentQuery.error) ? paymentQuery.error.requestId : undefined}
          onRetry={() => {
            void paymentQuery.refetch();
          }}
        />
      ) : payment ? (
        <div className="space-y-gutter-md">
          {mode === 'view' && (
            <>
              <div className="rounded border border-outline-variant bg-surface-container-low p-gutter-md space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Payment · {PAYMENT_MODE_FULL_LABELS[payment.mode]}
                      {payment.reference ? (
                        <>
                          {' '}
                          ·{' '}
                          <span className="font-mono text-mono-sm">Ref {payment.reference}</span>
                        </>
                      ) : null}
                    </span>
                    {payment.is_edited && (
                      <button
                        type="button"
                        onClick={() => setMode('history')}
                        className="inline-flex items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        aria-label="View payment edit history"
                      >
                        <Badge tone="neutral">Edited</Badge>
                      </button>
                    )}
                  </div>
                  <StatusChip
                    status={isCancelled ? 'vacant' : 'paid'}
                    label={isCancelled ? 'Cancelled' : 'Confirmed'}
                  />
                </div>

                <MoneyText
                  paise={payment.amount_paise}
                  size="lg"
                  tone={isCancelled ? 'muted' : 'positive'}
                />

                <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  Paid on {formatDate(payment.paid_on)}
                  {payment.tenant_name ? ` · ${payment.tenant_name}` : ''}
                </p>

                {payment.notes && (
                  <p className="pt-2 font-body text-label-sm text-on-surface-variant border-t border-outline-variant">
                    {payment.notes}
                  </p>
                )}

                {isCancelled && (
                  <div className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm text-overdue-on-container">
                    Cancelled on{' '}
                    <span className="font-mono tabular-nums">
                      {formatDate(payment.cancelled_at)}
                    </span>
                    {payment.cancel_reason ? ` · Reason: ${payment.cancel_reason}` : ''}
                  </div>
                )}
              </div>

              <div className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-md space-y-2.5">
                <h4 className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                  Allocations Breakdown
                </h4>
                {(payment.allocations ?? []).length === 0 && payment.unallocated_paise === 0 ? (
                  <p className="font-body text-label-sm text-on-surface-variant">
                    No active allocations.
                  </p>
                ) : (
                  <ul className="divide-y divide-outline-variant border-y border-outline-variant">
                    {(payment.allocations ?? []).map((alloc) => (
                      <li
                        key={alloc.charge_id}
                        className="flex items-center justify-between gap-3 py-2.5 font-body text-label-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-on-surface truncate">
                            {alloc.charge_label}
                          </p>
                          <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                            Due {formatDate(alloc.due_date, { style: 'short' })}
                          </p>
                        </div>
                        <MoneyText paise={alloc.amount_paise} size="sm" />
                      </li>
                    ))}
                    {payment.unallocated_paise > 0 && (
                      <li className="flex items-center justify-between gap-3 bg-paid-container/40 px-3 py-2.5 font-label text-label-sm text-paid-on-container">
                        <span>Remaining Credit Balance</span>
                        <MoneyText paise={payment.unallocated_paise} size="sm" tone="positive" />
                      </li>
                    )}
                  </ul>
                )}
              </div>

              {renderProofSlot ? (
                renderProofSlot(payment)
              ) : (
                <DefaultPaymentProofSlot payment={payment} />
              )}

              <div className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-md flex items-center justify-between gap-3">
                <div>
                  <h4 className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                    Audit History
                  </h4>
                  <p className="mt-0.5 font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    {payment.is_edited && payment.last_edited_at
                      ? `Last edited ${formatDate(payment.last_edited_at)}`
                      : `Recorded ${formatDate(payment.created_at)}`}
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
              id="edit-payment-form"
              onSubmit={(e) => {
                void editForm.handleSubmit(handleSaveEdit)(e);
              }}
              className="space-y-4"
              noValidate
            >
              <Controller
                control={editForm.control}
                name="amount_paise"
                render={({ field }) => (
                  <MoneyInput
                    label="Amount received"
                    valuePaise={field.value ?? null}
                    onChangePaise={(val) => field.onChange(val ?? 0)}
                    error={editForm.formState.errors.amount_paise?.message}
                  />
                )}
              />

              <div className="space-y-1.5">
                <span className="font-label text-label-lg text-on-surface">Payment mode</span>
                <div
                  className="grid grid-cols-5 gap-1.5"
                  role="radiogroup"
                  aria-label="Edit payment mode"
                >
                  {PAYMENT_MODES.map((m) => {
                    const active = selectedEditMode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => editForm.setValue('mode', m, { shouldValidate: true })}
                        className={cn(
                          'min-h-[44px] rounded border px-2 py-2 font-label text-label-sm transition-colors duration-state-change ease-state-change',
                          active
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                        )}
                      >
                        {PAYMENT_MODE_LABELS[m]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <DatePicker
                  label="Paid on"
                  error={editForm.formState.errors.paid_on?.message}
                  {...editForm.register('paid_on')}
                />
                <Input
                  label="Reference (opt.)"
                  error={editForm.formState.errors.reference?.message}
                  {...editForm.register('reference')}
                />
              </div>

              <Input
                label="Notes (optional)"
                error={editForm.formState.errors.notes?.message}
                {...editForm.register('notes')}
              />

              <p className="font-body text-label-sm text-on-surface-variant">
                Editing a payment deterministically reallocates all payments on this tenancy and
                records an audit log entry.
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
              id="cancel-payment-form"
              onSubmit={(e) => {
                void cancelForm.handleSubmit(handleConfirmCancel)(e);
              }}
              className="space-y-4"
              noValidate
            >
              <p className="font-body text-body-md text-on-surface-variant">
                Cancelling this payment of{' '}
                <MoneyText paise={payment.amount_paise} size="sm" className="text-on-surface" />{' '}
                will recompute balances and mark affected charges as unpaid or partial.
              </p>
              <Input
                label="Cancellation reason"
                placeholder="e.g. Cheque bounced / Duplicate entry"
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
              entityType="payment"
              entityId={payment.id}
              enabled={open && mode === 'history'}
            />
          )}
        </div>
      ) : null}
    </ResponsiveSheet>
  );
}
