import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Paperclip } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { Select } from '@/components/ui/Select';
import type { ChargeOut } from '@/features/charges/schemas';
import { useTenancyLedgerQuery } from '@/features/ledger/api';
import { useTenanciesListQuery } from '@/features/tenancies/api';
import {
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyUnitName,
  getTodayIstIso,
} from '@/features/tenancies/schemas';
import { formatDate, formatMoney } from '@/lib/format';
import { cn, usePrefersReducedMotion } from '@/lib/utils';
import { mapPaymentApiError, useCreatePaymentMutation } from './api';
import {
  PAYMENT_MODES,
  PAYMENT_MODE_LABELS,
  generateIdempotencyKey,
  recordPaymentFormSchema,
  type PaymentAllocationInput,
  type PaymentMode,
  type PaymentOut,
  type RecordPaymentFormValues,
} from './schemas';

export interface RecordPaymentProofSlotProps {
  documentId: string | null;
  onChange: (documentId: string | null) => void;
  tenancyId: string;
  disabled?: boolean;
}

export interface RecordPaymentSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenancyId?: string;
  tenancyLabel?: string;
  outstandingPaise?: number;
  openCharges?: ChargeOut[];
  defaultCharge?: ChargeOut | null;
  defaultMode?: PaymentMode;
  onSuccess?: (payment: PaymentOut) => void;
  /**
   * Reserved extension slot for Phase 7 (`M7-FE`) to attach a payment proof image/PDF.
   */
  renderProofSlot?: (props: RecordPaymentProofSlotProps) => ReactNode;
}

export function DefaultRecordPaymentProofSlot() {
  return (
    <div
      data-slot="payment-proof-upload"
      className="flex items-center justify-between gap-3 rounded border border-dashed border-outline-variant bg-surface-container-low px-3.5 py-2.5"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <Paperclip className="h-4 w-4 text-on-surface-variant shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-label text-label-sm text-on-surface">Payment Proof (optional)</p>
          <p className="font-body text-label-sm text-on-surface-variant truncate">
            Attach a UPI screenshot or bank receipt when available
          </p>
        </div>
      </div>
    </div>
  );
}

export function RecordPaymentSheet({
  open,
  onOpenChange,
  tenancyId,
  tenancyLabel,
  outstandingPaise,
  openCharges,
  defaultCharge,
  defaultMode = 'upi',
  onSuccess,
  renderProofSlot,
}: RecordPaymentSheetProps) {
  const isOnline = useOnlineStatus();
  const reducedMotion = usePrefersReducedMotion();
  const { toast } = useToast();

  const [serverError, setServerError] = useState<string | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [manualMap, setManualMap] = useState<Record<string, number>>({});
  const [proofDocId, setProofDocId] = useState<string | null>(null);
  const [completedPayment, setCompletedPayment] = useState<PaymentOut | null>(null);
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());
  const closeTimerRef = useRef<number | null>(null);

  const createMutation = useCreatePaymentMutation();
  const tenanciesQuery = useTenanciesListQuery(
    { status: 'active', limit: 100 },
    open && !tenancyId
  );

  const initialAmount = useMemo(() => {
    if (defaultCharge && defaultCharge.outstanding_paise > 0) {
      return defaultCharge.outstanding_paise;
    }
    if (outstandingPaise !== undefined && outstandingPaise > 0) {
      return outstandingPaise;
    }
    return 0;
  }, [defaultCharge, outstandingPaise]);

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<RecordPaymentFormValues>({
    resolver: zodResolver(recordPaymentFormSchema),
    defaultValues: {
      tenancy_id: tenancyId ?? defaultCharge?.tenancy_id ?? '',
      amount_paise: initialAmount,
      paid_on: getTodayIstIso(),
      mode: defaultMode,
      reference: '',
      notes: '',
    },
  });

  const watchedTenancyId = watch('tenancy_id');
  const watchedAmountPaise = watch('amount_paise');
  const watchedMode = watch('mode');
  const watchedPaidOn = watch('paid_on');
  const watchedReference = watch('reference');
  const watchedNotes = watch('notes');

  // When opened without preloaded ledger/charges (e.g. from MoneyTab FAB), load tenancy ledger from API
  const shouldFetchLedger =
    open && Boolean(watchedTenancyId) && (outstandingPaise === undefined || !openCharges);
  const fetchedLedgerQuery = useTenancyLedgerQuery(
    shouldFetchLedger ? watchedTenancyId : undefined
  );

  const effectiveOutstanding =
    outstandingPaise ?? fetchedLedgerQuery.data?.balance.outstanding ?? 0;

  const effectiveOpenCharges = useMemo(() => {
    const source = openCharges ?? fetchedLedgerQuery.data?.charges ?? [];
    return source.filter(
      (c) => c.status !== 'paid' && c.status !== 'cancelled' && c.outstanding_paise > 0
    );
  }, [openCharges, fetchedLedgerQuery.data]);

  // Reset form when sheet opens
  useEffect(() => {
    if (!open) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setCompletedPayment(null);
      setServerError(null);
      setCustomizeOpen(false);
      setManualMap({});
      setProofDocId(null);
      return;
    }

    idempotencyKeyRef.current = generateIdempotencyKey();
    setCompletedPayment(null);
    setServerError(null);
    setProofDocId(null);

    const targetTenancyId = tenancyId ?? defaultCharge?.tenancy_id ?? '';
    const startAmount =
      defaultCharge && defaultCharge.outstanding_paise > 0
        ? defaultCharge.outstanding_paise
        : outstandingPaise && outstandingPaise > 0
          ? outstandingPaise
          : 0;

    reset({
      tenancy_id: targetTenancyId,
      amount_paise: startAmount,
      paid_on: getTodayIstIso(),
      mode: defaultMode,
      reference: '',
      notes: '',
    });

    if (defaultCharge && defaultCharge.outstanding_paise > 0) {
      setManualMap({ [defaultCharge.id]: defaultCharge.outstanding_paise });
    } else {
      setManualMap({});
    }
  }, [open, tenancyId, defaultCharge, outstandingPaise, defaultMode, reset]);

  // When a tenancy is picked in the dropdown and ledger finishes loading, prefill full due if amount is still 0
  useEffect(() => {
    if (!open || tenancyId) return;
    if (fetchedLedgerQuery.data && watchedAmountPaise === 0) {
      const due = fetchedLedgerQuery.data.balance.outstanding;
      if (due > 0) {
        setValue('amount_paise', due);
      }
    }
  }, [open, tenancyId, fetchedLedgerQuery.data, watchedAmountPaise, setValue]);

  // Regenerate idempotency key whenever payload inputs change
  const payloadSignature = JSON.stringify({
    watchedTenancyId,
    watchedAmountPaise,
    watchedPaidOn,
    watchedMode,
    watchedReference,
    watchedNotes,
    proofDocId,
    customizeOpen,
    manualMap,
  });

  useEffect(() => {
    if (open && !completedPayment) {
      idempotencyKeyRef.current = generateIdempotencyKey();
    }
  }, [payloadSignature, open, completedPayment]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const tenancyOptions = (tenanciesQuery.data?.items ?? []).map((t) => ({
    value: t.id,
    label: `${getTenancyUnitName(t)} · ${getTenancyTenantName(t)}`,
    description: getTenancyPropertyName(t) ?? undefined,
  }));

  const resolvedTenancyLabel = useMemo(() => {
    if (tenancyLabel) return tenancyLabel;
    if (defaultCharge) {
      return [defaultCharge.unit_name, defaultCharge.tenant_name].filter(Boolean).join(' · ');
    }
    const found = tenanciesQuery.data?.items.find((t) => t.id === watchedTenancyId);
    if (found) {
      return `${getTenancyUnitName(found)} · ${getTenancyTenantName(found)}`;
    }
    return undefined;
  }, [tenancyLabel, defaultCharge, tenanciesQuery.data, watchedTenancyId]);

  const descriptionText = [
    resolvedTenancyLabel,
    effectiveOutstanding > 0 ? `Due ${formatMoney(effectiveOutstanding)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const onSubmit = async (values: RecordPaymentFormValues) => {
    setServerError(null);

    let allocations: PaymentAllocationInput[] | undefined;
    if (customizeOpen) {
      const chosen = Object.entries(manualMap)
        .filter(([, amt]) => amt > 0)
        .map(([charge_id, amount_paise]) => ({ charge_id, amount_paise }));
      if (chosen.length > 0) {
        allocations = chosen;
      }
    }

    try {
      const created = await createMutation.mutateAsync({
        payload: {
          tenancy_id: values.tenancy_id,
          amount_paise: values.amount_paise,
          paid_on: values.paid_on,
          mode: values.mode,
          reference: values.reference ? values.reference : null,
          notes: values.notes ? values.notes : null,
          proof_document_id: proofDocId,
          allocations: allocations ?? null,
        },
        idempotencyKey: idempotencyKeyRef.current,
      });

      setCompletedPayment(created);
      toast({
        title: `Payment recorded · ${formatMoney(created.amount_paise)}`,
        description:
          created.warnings && created.warnings.length > 0 ? created.warnings.join(' ') : undefined,
        tone: 'success',
      });

      onSuccess?.(created);
      idempotencyKeyRef.current = generateIdempotencyKey();

      closeTimerRef.current = window.setTimeout(
        () => {
          onOpenChange(false);
        },
        reducedMotion ? 180 : 650
      );
    } catch (err) {
      setServerError(mapPaymentApiError(err).message);
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Record Payment"
      description={descriptionText || 'Record rent or bill payment'}
      footer={
        completedPayment ? (
          <Button type="button" className="w-full" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        ) : (
          <Button
            type="submit"
            form="record-payment-form"
            loading={isSubmitting || createMutation.isPending}
            disabled={!isOnline}
            className="w-full"
          >
            Confirm Payment
            {watchedAmountPaise > 0 ? ` · ${formatMoney(watchedAmountPaise)}` : ''}
          </Button>
        )
      }
    >
      {completedPayment ? (
        <div
          className={cn(
            'flex flex-col items-center text-center py-4 space-y-3',
            !reducedMotion &&
              'motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 duration-surface-enter'
          )}
          data-testid="payment-success-state"
        >
          <div className="flex h-14 w-14 items-center justify-center rounded bg-paid-container text-paid-on-container">
            <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
          </div>
          <div>
            <p className="font-headline text-title-lg text-on-surface">Payment Recorded</p>
            <p className="mt-0.5 font-mono text-headline-md font-bold text-paid tabular-nums">
              {formatMoney(completedPayment.amount_paise)}
            </p>
          </div>
          {(completedPayment.allocations ?? []).length > 0 && (
            <div className="w-full rounded border border-outline-variant bg-surface-container-low p-3 text-left space-y-1.5">
              <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                Applied by API
              </p>
              {(completedPayment.allocations ?? []).map((alloc) => (
                <div
                  key={alloc.charge_id}
                  className="flex items-center justify-between gap-2 font-body text-label-sm text-on-surface"
                >
                  <span className="truncate">{alloc.charge_label}</span>
                  <MoneyText paise={alloc.amount_paise} size="sm" className="text-label-sm" />
                </div>
              ))}
              {completedPayment.unallocated_paise > 0 && (
                <div className="flex items-center justify-between gap-2 border-t border-outline-variant pt-1.5 font-label text-label-sm text-paid">
                  <span>Advance credit remaining</span>
                  <MoneyText paise={completedPayment.unallocated_paise} size="sm" tone="positive" />
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <form
          id="record-payment-form"
          onSubmit={(e) => {
            void handleSubmit(onSubmit)(e);
          }}
          className="space-y-4"
          noValidate
        >
          {!tenancyId && (
            <Controller
              control={control}
              name="tenancy_id"
              render={({ field }) => (
                <Select
                  label="Tenancy"
                  placeholder={
                    tenanciesQuery.isPending
                      ? 'Loading active tenancies...'
                      : 'Select flat & tenant'
                  }
                  value={field.value}
                  onChange={field.onChange}
                  options={tenancyOptions}
                  error={errors.tenancy_id?.message}
                />
              )}
            />
          )}

          <div className="space-y-2">
            <Controller
              control={control}
              name="amount_paise"
              render={({ field }) => (
                <MoneyInput
                  label="Amount received"
                  valuePaise={field.value ?? null}
                  onChangePaise={(val) => field.onChange(val ?? 0)}
                  error={errors.amount_paise?.message}
                  className="text-lg"
                />
              )}
            />

            {(effectiveOutstanding > 0 ||
              (defaultCharge && defaultCharge.outstanding_paise > 0)) && (
              <div className="flex flex-wrap gap-2">
                {effectiveOutstanding > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setValue('amount_paise', effectiveOutstanding, { shouldValidate: true })
                    }
                    className={cn(
                      'inline-flex min-h-[44px] lg:min-h-[36px] items-center rounded border px-3 py-1 font-mono text-mono-sm tabular-nums transition-colors duration-state-change ease-state-change',
                      watchedAmountPaise === effectiveOutstanding
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                    )}
                  >
                    Full due {formatMoney(effectiveOutstanding)}
                  </button>
                )}
                {defaultCharge &&
                  defaultCharge.outstanding_paise > 0 &&
                  defaultCharge.outstanding_paise !== effectiveOutstanding && (
                    <button
                      type="button"
                      onClick={() =>
                        setValue('amount_paise', defaultCharge.outstanding_paise, {
                          shouldValidate: true,
                        })
                      }
                      className={cn(
                        'inline-flex min-h-[44px] lg:min-h-[36px] items-center rounded border px-3 py-1 font-mono text-mono-sm tabular-nums transition-colors duration-state-change ease-state-change',
                        watchedAmountPaise === defaultCharge.outstanding_paise
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                      )}
                    >
                      This charge {formatMoney(defaultCharge.outstanding_paise)}
                    </button>
                  )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <span className="font-label text-label-lg text-on-surface">Payment mode</span>
            <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Payment mode">
              {PAYMENT_MODES.map((modeOption) => {
                const active = watchedMode === modeOption;
                return (
                  <button
                    key={modeOption}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setValue('mode', modeOption, { shouldValidate: true })}
                    className={cn(
                      'min-h-[44px] rounded border px-2 py-2 font-label text-label-sm transition-colors duration-state-change ease-state-change',
                      active
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                    )}
                  >
                    {PAYMENT_MODE_LABELS[modeOption]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DatePicker label="Paid on" error={errors.paid_on?.message} {...register('paid_on')} />
            <Input
              label="Reference (opt.)"
              placeholder="e.g. UPI-99421"
              error={errors.reference?.message}
              {...register('reference')}
            />
          </div>

          <Input
            label="Notes (optional)"
            placeholder="Any note for your records"
            error={errors.notes?.message}
            {...register('notes')}
          />

          {/* Collapsible Apply to specific charges */}
          <div className="rounded border border-outline-variant bg-surface-container-low">
            <button
              type="button"
              aria-expanded={customizeOpen}
              onClick={() => setCustomizeOpen((prev) => !prev)}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
            >
              <div className="min-w-0">
                <p className="font-label text-label-sm text-on-surface">
                  {customizeOpen
                    ? 'Apply to specific charges'
                    : 'Auto-allocates FIFO (oldest due first)'}
                </p>
                {!customizeOpen && (
                  <p className="font-body text-label-sm text-on-surface-variant">
                    Tap Customize to allocate manually across open charges
                  </p>
                )}
              </div>
              <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary shrink-0">
                {customizeOpen ? 'Hide' : 'Customize'}
                {customizeOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </span>
            </button>

            {customizeOpen && (
              <div className="border-t border-outline-variant px-3.5 py-3 space-y-2.5">
                {effectiveOpenCharges.length === 0 ? (
                  <p className="font-body text-label-sm text-on-surface-variant">
                    No open charges found. Any payment recorded will be stored as advance credit.
                  </p>
                ) : (
                  effectiveOpenCharges.map((charge) => {
                    const allocAmt = manualMap[charge.id] ?? 0;
                    const checked = allocAmt > 0;
                    return (
                      <div
                        key={charge.id}
                        className="flex flex-col gap-2 rounded border border-outline-variant bg-surface-container-lowest p-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setManualMap((prev) => ({
                                ...prev,
                                [charge.id]: e.target.checked ? charge.outstanding_paise : 0,
                              }));
                            }}
                            className="mt-1 h-4 w-4 rounded border-outline text-primary accent-primary focus:ring-primary"
                          />
                          <div className="min-w-0">
                            <p className="font-label text-label-sm text-on-surface truncate">
                              {charge.label}
                            </p>
                            <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                              Due {formatDate(charge.due_date, { style: 'short' })} · Remaining{' '}
                              {formatMoney(charge.outstanding_paise)}
                            </p>
                          </div>
                        </label>
                        <div className="w-full sm:w-32 shrink-0">
                          <MoneyInput
                            aria-label={`Allocation for ${charge.label}`}
                            valuePaise={allocAmt > 0 ? allocAmt : null}
                            onChangePaise={(val) => {
                              setManualMap((prev) => ({
                                ...prev,
                                [charge.id]: val ?? 0,
                              }));
                            }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {renderProofSlot ? (
            renderProofSlot({
              documentId: proofDocId,
              onChange: setProofDocId,
              tenancyId: watchedTenancyId,
              disabled: !isOnline,
            })
          ) : (
            <DefaultRecordPaymentProofSlot />
          )}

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
    </ResponsiveSheet>
  );
}
