import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Camera, Droplets, Info, Landmark, Zap } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { Stepper, type StepItem } from '@/components/Stepper';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { Select } from '@/components/ui/Select';
import { useInfinitePropertiesQuery } from '@/features/properties/api';
import type { UtilityType } from '@/features/properties/schemas';
import { useInfinitePropertyUnitsQuery } from '@/features/units/api';
import { formatDate, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { BillSplitStep } from './BillSplitStep';
import {
  mapBillApiError,
  useCreateBillMutation,
  usePreviewBillSplitQuery,
  useUpdateBillMutation,
} from './api';
import {
  BILL_SCOPES,
  BILL_UTILITY_LABELS,
  BILL_UTILITY_SHORT_LABELS,
  BILL_UTILITY_TYPES,
  BILL_UTILITY_UNIT_HINTS,
  SPLIT_MODE_LABELS,
  billFormSchema,
  detectCalendarMonthKey,
  formatBillPeriodLabel,
  formatUnitsConsumed,
  getMonthPresetOptions,
  getTodayIstDate,
  monthKeyToPeriodBounds,
  type BillFormValues,
  type BillOut,
  type BillPreviewSplitPayload,
  type BillScope,
} from './schemas';

export interface BillDocumentSlotContext {
  billId?: string;
  propertyId?: string;
  documentId: string | null;
  onChangeDocumentId: (documentId: string | null) => void;
  disabled?: boolean;
}

export interface AddBillSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bill?: BillOut | null;
  defaultScope?: BillScope;
  defaultPropertyId?: string;
  defaultUnitId?: string;
  renderBillDocumentSlot?: (ctx: BillDocumentSlotContext) => ReactNode;
  onSuccess?: (saved: BillOut) => void;
}

function getUtilityIcon(type: UtilityType) {
  switch (type) {
    case 'electricity':
      return <Zap className="h-3.5 w-3.5 text-due" aria-hidden="true" />;
    case 'water':
      return <Droplets className="h-3.5 w-3.5 text-tertiary" aria-hidden="true" />;
    case 'municipal':
      return <Landmark className="h-3.5 w-3.5 text-on-surface-variant" aria-hidden="true" />;
  }
}

function buildDefaultValues(
  bill: BillOut | null | undefined,
  defaultScope: BillScope,
  defaultPropertyId: string,
  defaultUnitId: string
): BillFormValues {
  const today = getTodayIstDate();
  const currentMonthBounds = monthKeyToPeriodBounds(today.slice(0, 7));

  if (bill) {
    return {
      scope: bill.scope,
      property_id: bill.property_id,
      unit_id: bill.unit_id ?? '',
      type: bill.type,
      period_start: bill.period_start,
      period_end: bill.period_end,
      amount_paise: bill.amount_paise,
      units_consumed:
        bill.units_consumed !== null && bill.units_consumed !== undefined
          ? String(bill.units_consumed)
          : '',
      bill_number: bill.bill_number ?? '',
      bill_due_date: bill.bill_due_date ?? '',
      bill_document_id: bill.bill_document_id ?? null,
      charge_tenant: bill.charge_tenant,
      split_mode: bill.split_mode ?? 'equal',
      manual_shares: (bill.shares ?? []).map((s) => ({
        unit_id: s.unit_id,
        amount_paise: s.amount_paise,
      })),
      notes: bill.notes ?? '',
    };
  }

  return {
    scope: defaultUnitId ? 'unit' : defaultScope,
    property_id: defaultPropertyId,
    unit_id: defaultUnitId,
    type: 'electricity',
    period_start: currentMonthBounds.period_start,
    period_end: currentMonthBounds.period_end,
    amount_paise: 0,
    units_consumed: '',
    bill_number: '',
    bill_due_date: '',
    bill_document_id: null,
    charge_tenant: true,
    split_mode: 'equal',
    manual_shares: [],
    notes: '',
  };
}

export function AddBillSheet({
  open,
  onOpenChange,
  bill,
  defaultScope = 'property',
  defaultPropertyId = '',
  defaultUnitId = '',
  renderBillDocumentSlot,
  onSuccess,
}: AddBillSheetProps) {
  const isEdit = Boolean(bill);
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const createMutation = useCreateBillMutation();
  const updateMutation = useUpdateBillMutation(bill?.id ?? '');

  const [step, setStep] = useState(0);
  const [customDates, setCustomDates] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const form = useForm<BillFormValues>({
    resolver: zodResolver(billFormSchema),
    defaultValues: buildDefaultValues(bill, defaultScope, defaultPropertyId, defaultUnitId),
  });

  const scope = form.watch('scope');
  const propertyId = form.watch('property_id');
  const unitId = form.watch('unit_id');
  const utilityType = form.watch('type');
  const periodStart = form.watch('period_start');
  const periodEnd = form.watch('period_end');
  const amountPaise = form.watch('amount_paise');
  const unitsConsumed = form.watch('units_consumed');
  const billNumber = form.watch('bill_number');
  const billDueDate = form.watch('bill_due_date');
  const billDocumentId = form.watch('bill_document_id') ?? null;
  const chargeTenant = form.watch('charge_tenant');
  const splitMode = form.watch('split_mode');
  const manualShares = form.watch('manual_shares');

  const propertiesQuery = useInfinitePropertiesQuery({ limit: 100 });
  const properties = useMemo(
    () => (propertiesQuery.data?.pages.flatMap((p) => p.items) ?? []).filter((p) => !p.archived_at),
    [propertiesQuery.data]
  );

  const unitsQuery = useInfinitePropertyUnitsQuery(open && propertyId ? propertyId : undefined, {
    limit: 100,
  });
  const propertyUnits = useMemo(
    () => (unitsQuery.data?.pages.flatMap((p) => p.items) ?? []).filter((u) => !u.archived_at),
    [unitsQuery.data]
  );

  const initializedOpenKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedOpenKeyRef.current = null;
      return;
    }
    const openKey =
      bill?.id ?? `new:${defaultScope}:${defaultPropertyId ?? ''}:${defaultUnitId ?? ''}`;
    if (initializedOpenKeyRef.current === openKey) return;
    initializedOpenKeyRef.current = openKey;

    const defaults = buildDefaultValues(bill, defaultScope, defaultPropertyId, defaultUnitId);
    form.reset(defaults);
    setStep(0);
    setCustomDates(detectCalendarMonthKey(defaults.period_start, defaults.period_end) === null);
    setSubmitError(null);
    setConfirmDiscard(false);
  }, [open, bill, defaultScope, defaultPropertyId, defaultUnitId, form]);

  // Auto-select first property if none chosen yet
  useEffect(() => {
    if (!open || isEdit || propertyId || properties.length === 0) return;
    const first = properties[0];
    if (first) {
      form.setValue('property_id', first.id, { shouldDirty: false });
    }
  }, [open, isEdit, propertyId, properties, form]);

  // Auto-select first flat when scope === 'unit' and current unitId doesn't match property
  useEffect(() => {
    if (!open || isEdit || scope !== 'unit') return;
    if (propertyUnits.length === 0) {
      if (unitId) form.setValue('unit_id', '', { shouldDirty: false });
      return;
    }
    if (!unitId || !propertyUnits.some((u) => u.id === unitId)) {
      form.setValue('unit_id', propertyUnits[0]?.id ?? '', { shouldDirty: false });
    }
  }, [open, isEdit, scope, propertyUnits, unitId, form]);

  const steps: StepItem[] = useMemo(
    () =>
      scope === 'property'
        ? [
            { id: 'details', label: 'Scope & Bill' },
            { id: 'split', label: 'Split' },
            { id: 'review', label: 'Review' },
          ]
        : [
            { id: 'details', label: 'Scope & Bill' },
            { id: 'review', label: 'Review' },
          ],
    [scope]
  );

  const reviewStepIndex = steps.length - 1;
  const isSplitStep = scope === 'property' && step === 1;
  const isReviewStep = step === reviewStepIndex;

  // Fetch eligible occupied units for this property + period via preview-split (equal mode)
  const canPreview =
    open &&
    scope === 'property' &&
    Boolean(propertyId) &&
    amountPaise > 0 &&
    Boolean(periodStart) &&
    Boolean(periodEnd) &&
    periodEnd >= periodStart &&
    step >= 1;

  const eligibleLookupPayload: BillPreviewSplitPayload | null = canPreview
    ? {
        property_id: propertyId,
        type: utilityType,
        period_start: periodStart,
        period_end: periodEnd,
        amount_paise: amountPaise,
        split_mode: 'equal',
      }
    : null;

  const eligibleLookupQuery = usePreviewBillSplitQuery(eligibleLookupPayload, canPreview);
  const eligibleUnits = useMemo(
    () => eligibleLookupQuery.data?.shares ?? [],
    [eligibleLookupQuery.data]
  );

  // Sync manualShares unit entries when switching to manual mode
  useEffect(() => {
    if (!canPreview || splitMode !== 'manual' || eligibleUnits.length === 0) return;
    const existingMap = new Map(manualShares.map((s) => [s.unit_id, s.amount_paise]));
    const needsInit =
      manualShares.length === 0 ||
      eligibleUnits.some((u) => !existingMap.has(u.unit_id)) ||
      manualShares.some((s) => !eligibleUnits.some((u) => u.unit_id === s.unit_id));
    if (needsInit) {
      form.setValue(
        'manual_shares',
        eligibleUnits.map((u) => ({
          unit_id: u.unit_id,
          amount_paise: existingMap.get(u.unit_id) ?? 0,
        })),
        { shouldDirty: false }
      );
    }
  }, [canPreview, splitMode, eligibleUnits, manualShares, form]);

  // Debounced live split preview via POST /bills/preview-split
  const rawPreviewPayload: BillPreviewSplitPayload | null = useMemo(() => {
    if (!canPreview) return null;
    if (splitMode === 'manual') {
      const manualSum = manualShares.reduce((s, item) => s + item.amount_paise, 0);
      if (manualSum > amountPaise) return null;
      return {
        property_id: propertyId,
        type: utilityType,
        period_start: periodStart,
        period_end: periodEnd,
        amount_paise: amountPaise,
        split_mode: 'manual',
        manual_shares: manualShares,
      };
    }
    return {
      property_id: propertyId,
      type: utilityType,
      period_start: periodStart,
      period_end: periodEnd,
      amount_paise: amountPaise,
      split_mode: splitMode,
    };
  }, [
    canPreview,
    propertyId,
    utilityType,
    periodStart,
    periodEnd,
    amountPaise,
    splitMode,
    manualShares,
  ]);

  const [debouncedPreviewPayload, setDebouncedPreviewPayload] =
    useState<BillPreviewSplitPayload | null>(null);

  useEffect(() => {
    if (!rawPreviewPayload) {
      setDebouncedPreviewPayload(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedPreviewPayload(rawPreviewPayload);
    }, 220);
    return () => {
      window.clearTimeout(timer);
    };
  }, [rawPreviewPayload]);

  const previewQuery = usePreviewBillSplitQuery(
    debouncedPreviewPayload,
    Boolean(debouncedPreviewPayload)
  );

  const selectedProperty = properties.find((p) => p.id === propertyId);
  const selectedUnit = propertyUnits.find((u) => u.id === unitId);
  const monthKey = detectCalendarMonthKey(periodStart, periodEnd);
  const monthOptions = useMemo(() => getMonthPresetOptions(periodStart), [periodStart]);

  const isDirty = form.formState.isDirty;
  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const manualSumPaise = manualShares.reduce((s, item) => s + item.amount_paise, 0);
  const manualExceedsTotal =
    scope === 'property' && splitMode === 'manual' && manualSumPaise > amountPaise;

  const requestClose = (nextOpen: boolean) => {
    if (!nextOpen && isDirty && !confirmDiscard && !isSubmitting) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onOpenChange(nextOpen);
  };

  const handleNext = async () => {
    setSubmitError(null);
    if (step === 0) {
      const ok = await form.trigger([
        'scope',
        'property_id',
        'unit_id',
        'type',
        'period_start',
        'period_end',
        'amount_paise',
        'units_consumed',
        'bill_number',
        'bill_due_date',
        'notes',
      ]);
      if (!ok) return;
      setStep(1);
      return;
    }
    if (isSplitStep) {
      if (manualExceedsTotal) return;
      setStep(2);
    }
  };

  const handleSubmit = async (values: BillFormValues) => {
    setSubmitError(null);
    const parsedUnits =
      values.units_consumed && values.units_consumed.trim() !== ''
        ? Number.parseFloat(values.units_consumed)
        : null;

    try {
      let saved: BillOut;
      if (isEdit && bill) {
        saved = await updateMutation.mutateAsync({
          type: values.type,
          period_start: values.period_start,
          period_end: values.period_end,
          amount_paise: values.amount_paise,
          units_consumed: parsedUnits,
          bill_number: values.bill_number ? values.bill_number : null,
          bill_due_date: values.bill_due_date ? values.bill_due_date : null,
          bill_document_id: values.bill_document_id ?? null,
          split_mode: values.scope === 'property' ? values.split_mode : null,
          manual_shares:
            values.scope === 'property' && values.split_mode === 'manual'
              ? values.manual_shares
              : null,
          charge_tenant: values.scope === 'unit' ? values.charge_tenant : true,
          notes: values.notes ? values.notes : null,
        });
        toast({
          title: 'Utility bill updated',
          description: `${BILL_UTILITY_LABELS[saved.type]} · ${formatMoney(saved.amount_paise)}`,
          tone: 'success',
        });
      } else {
        saved = await createMutation.mutateAsync({
          scope: values.scope,
          property_id: values.property_id,
          unit_id: values.scope === 'unit' ? values.unit_id || null : null,
          type: values.type,
          period_start: values.period_start,
          period_end: values.period_end,
          amount_paise: values.amount_paise,
          units_consumed: parsedUnits,
          bill_number: values.bill_number ? values.bill_number : null,
          bill_due_date: values.bill_due_date ? values.bill_due_date : null,
          bill_document_id: values.bill_document_id ?? null,
          split_mode: values.scope === 'property' ? values.split_mode : null,
          manual_shares:
            values.scope === 'property' && values.split_mode === 'manual'
              ? values.manual_shares
              : null,
          charge_tenant: values.scope === 'unit' ? values.charge_tenant : true,
          notes: values.notes ? values.notes : null,
        });
        const count = saved.shares?.length ?? 0;
        toast({
          title: 'Utility bill saved',
          description:
            count > 0
              ? `Created ${count} utility ${count === 1 ? 'charge' : 'charges'}`
              : 'Recorded as owner absorbed',
          tone: 'success',
        });
      }

      setConfirmDiscard(false);
      onOpenChange(false);
      onSuccess?.(saved);
    } catch (err) {
      setSubmitError(mapBillApiError(err).message);
    }
  };

  const previewData = previewQuery.data;
  const previewShares = previewData?.shares ?? [];
  const previewAbsorbed = previewData?.owner_absorbed_paise ?? 0;
  const tenantChargedTotal = Math.max(0, amountPaise - previewAbsorbed);
  const existingAffectedTenants = new Set(
    (bill?.shares ?? []).map((s) => s.tenancy_id).filter(Boolean)
  ).size;

  const submitButtonLabel = isEdit
    ? existingAffectedTenants > 0
      ? `Save Changes (Affects ${existingAffectedTenants} ${existingAffectedTenants === 1 ? 'tenant' : 'tenants'})`
      : 'Save Changes'
    : scope === 'property'
      ? previewShares.length > 0
        ? `Save & Create ${previewShares.length} ${previewShares.length === 1 ? 'Charge' : 'Charges'}`
        : 'Save Utility Bill'
      : chargeTenant && selectedUnit?.current_tenancy
        ? 'Save & Charge Tenant'
        : 'Save Utility Bill';

  const footer = confirmDiscard ? (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-xs font-medium text-text-muted">Discard unsaved bill details?</p>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setConfirmDiscard(false)}
        >
          Keep editing
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => {
            setConfirmDiscard(false);
            onOpenChange(false);
          }}
        >
          Discard
        </Button>
      </div>
    </div>
  ) : (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
      {step > 0 ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          Back
        </Button>
      ) : (
        <Button type="button" variant="secondary" onClick={() => requestClose(false)}>
          Cancel
        </Button>
      )}

      {!isReviewStep ? (
        <Button
          key="bill-next-btn"
          type="button"
          disabled={!isOnline || (isSplitStep && manualExceedsTotal)}
          onClick={(e) => {
            e.preventDefault();
            void handleNext();
          }}
        >
          {step === 0
            ? scope === 'property'
              ? 'Next: Choose Split'
              : 'Next: Review'
            : 'Next: Review'}
        </Button>
      ) : (
        <Button
          key="bill-submit-btn"
          type="submit"
          form="bill-wizard-form"
          loading={isSubmitting}
          disabled={!isOnline || (scope === 'property' && manualExceedsTotal)}
        >
          {submitButtonLabel}
        </Button>
      )}
    </div>
  );

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={requestClose}
      title={isEdit ? 'Edit Utility Bill' : 'Add Utility Bill'}
      description={`Step ${step + 1} of ${steps.length} · ${steps[step]?.label ?? ''}`}
      footer={footer}
      className="lg:max-w-[560px]"
    >
      <div className="space-y-4">
        <Stepper steps={steps} currentStep={step} />

        <form
          id="bill-wizard-form"
          onSubmit={(e) => {
            void form.handleSubmit(handleSubmit)(e);
          }}
          className="space-y-4"
          noValidate
        >
          {step === 0 && (
            <div className="space-y-4">
              {/* Step 1: Scope */}
              <div className="space-y-1.5">
                <span className="block font-label text-label-lg text-on-surface">Scope</span>
                <div
                  role="radiogroup"
                  aria-label="Bill scope"
                  className="grid grid-cols-2 gap-1.5 rounded border border-outline-variant bg-surface-container-low p-1"
                >
                  {BILL_SCOPES.map((sc) => {
                    const active = scope === sc;
                    const label = sc === 'unit' ? 'This flat' : 'Whole property';
                    return (
                      <button
                        key={sc}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={isEdit}
                        onClick={() => {
                          form.setValue('scope', sc, { shouldDirty: true });
                          if (sc === 'property') {
                            form.setValue('unit_id', '', { shouldDirty: false });
                          }
                        }}
                        className={cn(
                          'min-h-[40px] rounded px-3 py-2 font-label text-label-sm transition-colors duration-state-change ease-state-change',
                          active
                            ? 'bg-primary text-on-primary'
                            : 'text-on-surface-variant hover:text-on-surface',
                          isEdit && 'opacity-70 cursor-not-allowed'
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Property & Flat selector */}
              <div className={cn('grid grid-cols-1 gap-3', scope === 'unit' && 'sm:grid-cols-2')}>
                <Controller
                  control={form.control}
                  name="property_id"
                  render={({ field }) => (
                    <Select
                      label="Property"
                      value={field.value}
                      onChange={(val) => {
                        field.onChange(val);
                        form.setValue('unit_id', '', { shouldDirty: true });
                        form.setValue('manual_shares', [], { shouldDirty: false });
                      }}
                      disabled={isEdit}
                      error={form.formState.errors.property_id?.message}
                      placeholder="Select property"
                      options={properties.map((p) => ({ value: p.id, label: p.name }))}
                    />
                  )}
                />

                {scope === 'unit' && (
                  <Controller
                    control={form.control}
                    name="unit_id"
                    render={({ field }) => (
                      <Select
                        label="Flat"
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        disabled={isEdit || !propertyId}
                        error={form.formState.errors.unit_id?.message}
                        placeholder={propertyUnits.length === 0 ? 'No active flats' : 'Select flat'}
                        options={propertyUnits.map((u) => ({
                          value: u.id,
                          label: u.current_tenancy
                            ? `${u.name} · ${u.current_tenancy.tenant_name}`
                            : `${u.name} (${u.occupancy})`,
                        }))}
                      />
                    )}
                  />
                )}
              </div>

              {/* Utility type selector */}
              <div className="space-y-1.5">
                <span className="block font-label text-label-lg text-on-surface">Utility type</span>
                <div role="radiogroup" aria-label="Utility type" className="grid grid-cols-3 gap-2">
                  {BILL_UTILITY_TYPES.map((t) => {
                    const active = utilityType === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => form.setValue('type', t, { shouldDirty: true })}
                        className={cn(
                          'flex min-h-[44px] items-center justify-center gap-1.5 rounded border px-3 py-2 font-label text-label-sm transition-colors duration-state-change ease-state-change',
                          active
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                        )}
                      >
                        {getUtilityIcon(t)}
                        <span>{BILL_UTILITY_SHORT_LABELS[t]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Amount & Units consumed */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Controller
                  control={form.control}
                  name="amount_paise"
                  render={({ field }) => (
                    <MoneyInput
                      label="Amount"
                      valuePaise={field.value > 0 ? field.value : null}
                      onChangePaise={(val) => field.onChange(val ?? 0)}
                      error={form.formState.errors.amount_paise?.message}
                    />
                  )}
                />

                <Input
                  label="Units consumed (optional)"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  placeholder={BILL_UTILITY_UNIT_HINTS[utilityType]}
                  error={form.formState.errors.units_consumed?.message}
                  {...form.register('units_consumed')}
                />
              </div>

              {/* Billing period */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-text">Billing period</span>
                  <button
                    type="button"
                    onClick={() => setCustomDates((v) => !v)}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    {customDates ? 'Use monthly preset' : 'Custom dates'}
                  </button>
                </div>

                {!customDates ? (
                  <div>
                    <label htmlFor="bill-month-select" className="sr-only">
                      Billing month
                    </label>
                    <Select
                      id="bill-month-select"
                      value={monthKey ?? ''}
                      onChange={(ym) => {
                        const bounds = monthKeyToPeriodBounds(ym);
                        form.setValue('period_start', bounds.period_start, { shouldDirty: true });
                        form.setValue('period_end', bounds.period_end, { shouldDirty: true });
                      }}
                      options={
                        monthKey
                          ? monthOptions
                          : [
                              {
                                value: '',
                                label: formatBillPeriodLabel(periodStart, periodEnd),
                              },
                              ...monthOptions,
                            ]
                      }
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <DatePicker
                      label="Period start"
                      error={form.formState.errors.period_start?.message}
                      {...form.register('period_start')}
                    />
                    <DatePicker
                      label="Period end"
                      error={form.formState.errors.period_end?.message}
                      {...form.register('period_end')}
                    />
                  </div>
                )}
              </div>

              {/* Bill number & Due date */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Bill number (optional)"
                  placeholder="e.g. BW-9012"
                  error={form.formState.errors.bill_number?.message}
                  {...form.register('bill_number')}
                />
                <DatePicker
                  label="Due date (optional)"
                  error={form.formState.errors.bill_due_date?.message}
                  {...form.register('bill_due_date')}
                />
              </div>

              {/* Unit scope: charge tenant vs owner pays */}
              {scope === 'unit' && (
                <div className="rounded border border-outline-variant bg-surface-container-low p-3.5">
                  <label className="flex items-start justify-between gap-3 cursor-pointer">
                    <div>
                      <p className="font-label text-label-lg text-on-surface">
                        Charge active tenant
                      </p>
                      <p className="font-body text-label-sm text-on-surface-variant">
                        {chargeTenant
                          ? selectedUnit?.current_tenancy
                            ? `Creates a utility charge on ${selectedUnit.current_tenancy.tenant_name}'s ledger.`
                            : 'Creates a utility charge if the flat was occupied during this period.'
                          : 'Owner absorbs this bill — no charge added to tenant ledger.'}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={chargeTenant}
                      onChange={(e) =>
                        form.setValue('charge_tenant', e.target.checked, { shouldDirty: true })
                      }
                      className="mt-0.5 h-5 w-5 rounded border-outline accent-primary focus:ring-primary"
                    />
                  </label>
                </div>
              )}

              {/* Notes */}
              <Input
                label="Notes (optional)"
                placeholder="Meter reading note or provider details"
                error={form.formState.errors.notes?.message}
                {...form.register('notes')}
              />

              {/* Reserved M7-FE Bill Document Upload Slot */}
              <div data-slot="bill-document-upload">
                {renderBillDocumentSlot ? (
                  renderBillDocumentSlot({
                    billId: bill?.id,
                    propertyId:
                      (scope === 'unit' ? selectedUnit?.property_id : undefined) ||
                      propertyId ||
                      undefined,
                    documentId: billDocumentId,
                    onChangeDocumentId: (docId) =>
                      form.setValue('bill_document_id', docId, { shouldDirty: true }),
                    disabled: !isOnline || isSubmitting,
                  })
                ) : (
                  <div className="flex items-center justify-between gap-3 rounded border border-dashed border-outline-variant bg-surface-container-low px-3.5 py-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Camera
                        className="h-4 w-4 shrink-0 text-on-surface-variant"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="font-label text-label-sm text-on-surface truncate">
                          Attach bill copy (optional)
                        </p>
                        <p className="font-body text-label-sm text-on-surface-variant truncate">
                          Attach a photo or PDF of the utility bill when available
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 font-label text-label-sm text-on-surface-variant">
                      Optional
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {isSplitStep && (
            <BillSplitStep
              propertyName={selectedProperty?.name}
              amountPaise={amountPaise}
              splitMode={splitMode}
              onChangeSplitMode={(nextMode) =>
                form.setValue('split_mode', nextMode, { shouldDirty: true })
              }
              manualShares={manualShares}
              onChangeManualShares={(nextShares) =>
                form.setValue('manual_shares', nextShares, { shouldDirty: true })
              }
              eligibleUnits={eligibleUnits}
              propertyUnits={propertyUnits}
              preview={previewData}
              isPreviewLoading={previewQuery.isPending || eligibleLookupQuery.isPending}
              isPreviewFetching={previewQuery.isFetching}
              previewError={
                previewQuery.isError
                  ? mapBillApiError(previewQuery.error).message
                  : eligibleLookupQuery.isError
                    ? mapBillApiError(eligibleLookupQuery.error).message
                    : null
              }
              onRetryPreview={() => {
                void eligibleLookupQuery.refetch();
                void previewQuery.refetch();
              }}
            />
          )}

          {isReviewStep && (
            <div className="space-y-4">
              {isEdit && existingAffectedTenants > 0 && (
                <div className="flex items-start gap-2.5 rounded border border-due/30 bg-due-container px-3.5 py-3 font-body text-label-sm text-due-on-container">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Saving this edit{' '}
                    <strong>
                      affects {existingAffectedTenants}{' '}
                      {existingAffectedTenants === 1 ? 'tenant' : 'tenants'}
                    </strong>{' '}
                    — linked charges will be replaced and payments reallocated automatically.
                  </span>
                </div>
              )}

              <div className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-md space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-label text-label-sm text-on-surface-variant">
                      {scope === 'property'
                        ? `Whole Property · ${selectedProperty?.name ?? 'Property'}`
                        : `${selectedUnit?.name ?? 'Flat'} · ${selectedProperty?.name ?? 'Property'}`}
                    </p>
                    <div className="mt-1 flex items-center gap-2">
                      {getUtilityIcon(utilityType)}
                      <h3 className="font-headline text-title-md text-on-surface">
                        {BILL_UTILITY_LABELS[utilityType]} Bill ·{' '}
                        {formatBillPeriodLabel(periodStart, periodEnd)}
                      </h3>
                    </div>
                  </div>
                  <MoneyText paise={amountPaise} size="lg" />
                </div>

                <div className="space-y-2 rounded border border-outline-variant bg-surface-container-low p-3 font-body text-label-sm">
                  {scope === 'property' ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-on-surface-variant">Split mode</span>
                        <span className="font-label text-on-surface">
                          {SPLIT_MODE_LABELS[splitMode]}
                          {previewShares.length > 0
                            ? ` (${previewShares.length} ${previewShares.length === 1 ? 'flat' : 'flats'})`
                            : ''}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-on-surface-variant">Charged to tenants</span>
                        <MoneyText paise={tenantChargedTotal} size="sm" />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-on-surface-variant">Owner absorbed</span>
                        <MoneyText paise={previewAbsorbed} size="sm" />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-on-surface-variant">Billing target</span>
                        <span className="font-label text-on-surface">
                          {chargeTenant
                            ? selectedUnit?.current_tenancy
                              ? `${selectedUnit.name} · ${selectedUnit.current_tenancy.tenant_name}`
                              : `${selectedUnit?.name ?? 'Flat'} (active tenant if occupied)`
                            : 'Owner pays (absorbed)'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-on-surface-variant">Charged to tenant</span>
                        <MoneyText
                          paise={chargeTenant && selectedUnit?.current_tenancy ? amountPaise : 0}
                          size="sm"
                        />
                      </div>
                    </>
                  )}

                  {unitsConsumed && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-on-surface-variant">Units consumed</span>
                      <span className="font-mono text-mono-sm font-semibold text-on-surface tabular-nums">
                        {formatUnitsConsumed(Number.parseFloat(unitsConsumed), utilityType)}
                      </span>
                    </div>
                  )}

                  {billNumber && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-on-surface-variant">Bill number</span>
                      <span className="font-mono text-mono-sm font-semibold text-on-surface">
                        #{billNumber}
                      </span>
                    </div>
                  )}

                  {billDueDate && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-on-surface-variant">Due date</span>
                      <span className="font-mono text-mono-sm font-semibold text-on-surface tabular-nums">
                        {formatDate(billDueDate)}
                      </span>
                    </div>
                  )}
                </div>

                {scope === 'property' && previewShares.length > 0 && (
                  <div className="space-y-1.5 border-t border-outline-variant pt-2.5">
                    <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Charges to create
                    </p>
                    <ul className="space-y-1 font-body text-label-sm">
                      {previewShares.map((s) => (
                        <li key={s.unit_id} className="flex items-center justify-between gap-2">
                          <span className="text-on-surface-variant truncate">
                            {s.unit_name}
                            {s.tenant_name ? ` · ${s.tenant_name}` : ''}
                          </span>
                          <MoneyText paise={s.amount_paise} size="sm" className="text-mono-sm" />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex items-start gap-2 font-body text-label-sm text-on-surface-variant pt-1">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {scope === 'property'
                      ? previewShares.length > 0
                        ? `Creates ${previewShares.length} utility ${previewShares.length === 1 ? 'charge' : 'charges'} on active tenancies. Existing advance credits auto-apply.`
                        : 'No tenant charges will be created; full amount recorded as owner absorbed.'
                      : chargeTenant
                        ? 'Creates a utility charge on the active tenancy for this period. Existing advance credits auto-apply.'
                        : 'Recorded as owner absorbed; no charge created on any tenant ledger.'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm font-medium text-overdue-on-container"
            >
              {submitError}
            </div>
          )}
        </form>
      </div>
    </ResponsiveSheet>
  );
}
