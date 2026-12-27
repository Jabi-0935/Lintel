import { useEffect, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { Stepper, type StepItem } from '@/components/Stepper';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { UtilityConnectionsEditor } from '@/features/properties/UtilityConnectionsEditor';
import {
  buildDefaultUtilityRows,
  serializeUtilityConnections,
} from '@/features/properties/schemas';
import { mapUnitApiError, useCreateUnitMutation, useUpdateUnitMutation } from './api';
import { unitFormSchema, type UnitFormValues, type UnitOut } from './schemas';

const UNIT_STEPS: StepItem[] = [
  { id: 'details', label: 'Details' },
  { id: 'rent', label: 'Rent' },
  { id: 'utilities', label: 'Utilities' },
];

export interface UnitFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propertyId: string;
  propertyName?: string;
  unit?: UnitOut | null;
  initialStep?: number;
  onSwitchToBulk?: () => void;
  onSuccess?: (saved: UnitOut) => void;
}

function buildDefaultValues(unit?: UnitOut | null): UnitFormValues {
  return {
    name: unit?.name ?? '',
    floor: unit?.floor ?? '',
    bhk: unit?.bhk ?? '',
    area_sqft: unit?.area_sqft ? String(unit.area_sqft) : '',
    listed_rent_paise: unit?.listed_rent_paise ?? 0,
    under_maintenance: unit?.under_maintenance ?? false,
    notes: unit?.notes ?? '',
    utility_connections: buildDefaultUtilityRows(unit?.utility_connections ?? []),
  };
}

export function UnitFormSheet({
  open,
  onOpenChange,
  propertyId,
  propertyName,
  unit,
  initialStep = 0,
  onSwitchToBulk,
  onSuccess,
}: UnitFormSheetProps) {
  const isEdit = Boolean(unit);
  const { toast } = useToast();
  const createMutation = useCreateUnitMutation(propertyId);
  const updateMutation = useUpdateUnitMutation(unit?.id ?? '');

  const [step, setStep] = useState(initialStep);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const form = useForm<UnitFormValues>({
    resolver: zodResolver(unitFormSchema),
    defaultValues: buildDefaultValues(unit),
  });

  const initializedOpenKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedOpenKeyRef.current = null;
      return;
    }
    const openKey = `${unit?.id ?? 'new'}:${initialStep}`;
    if (initializedOpenKeyRef.current === openKey) return;
    initializedOpenKeyRef.current = openKey;

    form.reset(buildDefaultValues(unit));
    setStep(Math.max(0, Math.min(initialStep, UNIT_STEPS.length - 1)));
    setSubmitError(null);
    setConfirmDiscard(false);
  }, [open, unit, initialStep, form]);

  const isDirty = form.formState.isDirty;
  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const requestClose = (nextOpen: boolean) => {
    if (!nextOpen && isDirty && !confirmDiscard && !isSubmitting) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onOpenChange(nextOpen);
  };

  const handleNextStep = async () => {
    if (step === 0) {
      const ok = await form.trigger(['name', 'floor', 'bhk', 'area_sqft']);
      if (ok) setStep(1);
      return;
    }
    if (step === 1) {
      const ok = await form.trigger(['listed_rent_paise', 'under_maintenance', 'notes']);
      if (ok) setStep(2);
    }
  };

  const handleSubmit = async (values: UnitFormValues) => {
    setSubmitError(null);
    const parsedArea =
      values.area_sqft && values.area_sqft.trim().length > 0
        ? Number.parseInt(values.area_sqft.trim(), 10)
        : null;

    const payload = {
      name: values.name.trim(),
      floor: values.floor.trim() || null,
      bhk: values.bhk.trim() || null,
      area_sqft: parsedArea,
      listed_rent_paise: values.listed_rent_paise,
      under_maintenance: values.under_maintenance,
      notes: values.notes.trim() || null,
      utility_connections: serializeUtilityConnections(values.utility_connections),
    };

    try {
      const saved = isEdit
        ? await updateMutation.mutateAsync(payload)
        : await createMutation.mutateAsync(payload);

      toast({
        title: isEdit ? 'Flat updated' : 'Flat added',
        description: saved.name,
        tone: 'success',
      });
      form.reset(buildDefaultValues(saved));
      onOpenChange(false);
      onSuccess?.(saved);
    } catch (err) {
      const mapped = mapUnitApiError(err);
      if (mapped.field === 'name') {
        form.setError('name', { type: 'server', message: mapped.message });
        setStep(0);
      } else {
        setSubmitError(mapped.message);
      }
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={requestClose}
      title={isEdit ? `Edit ${unit?.name ?? 'Flat'}` : 'Add Flat'}
      description={propertyName ?? 'Flat or portion details'}
      footer={
        confirmDiscard ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="font-label text-label-sm font-medium text-on-surface">
              Discard unsaved changes?
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setConfirmDiscard(false)}>
                Keep editing
              </Button>
              <Button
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
          <div className="flex items-center justify-between gap-2">
            <div>
              {step > 0 && (
                <Button
                  variant="secondary"
                  onClick={() => setStep((s) => Math.max(0, s - 1))}
                  disabled={isSubmitting}
                >
                  Back
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => requestClose(false)}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              {isEdit || step === UNIT_STEPS.length - 1 ? (
                <Button key="unit-submit-btn" type="submit" form="unit-form" loading={isSubmitting}>
                  {isEdit ? 'Save Flat' : 'Add Flat'}
                </Button>
              ) : (
                <Button
                  key="unit-next-btn"
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    void handleNextStep();
                  }}
                >
                  {step === 0 ? 'Next: Rent' : 'Next: Utilities'}
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      <div className="space-y-4">
        <Stepper steps={UNIT_STEPS} currentStep={step} />

        {/* Step jump pills when editing */}
        {isEdit && (
          <div className="flex flex-wrap gap-1.5">
            {UNIT_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(idx)}
                className={
                  step === idx
                    ? 'rounded bg-primary px-3 py-1 font-label text-label-sm font-semibold text-on-primary transition-colors duration-state-change'
                    : 'rounded border border-outline-variant bg-surface-container-lowest px-3 py-1 font-label text-label-sm text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change'
                }
              >
                {idx + 1}. {s.label}
              </button>
            ))}
          </div>
        )}

        <form
          id="unit-form"
          onSubmit={form.handleSubmit(handleSubmit, (errors) => {
            if (errors.name || errors.floor || errors.bhk || errors.area_sqft) {
              setStep(0);
            } else if (errors.listed_rent_paise || errors.notes) {
              setStep(1);
            } else if (errors.utility_connections) {
              setStep(2);
            }
          })}
          className="space-y-4"
          noValidate
        >
          {submitError && (
            <div
              role="alert"
              className="rounded border border-error/30 bg-error-container px-3 py-2 font-body text-label-sm font-medium text-on-error-container"
            >
              {submitError}
            </div>
          )}

          {step === 0 && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Flat name / no."
                  placeholder="e.g. 3A"
                  error={form.formState.errors.name?.message}
                  {...form.register('name')}
                />
                <Input
                  label="Floor"
                  placeholder="e.g. 3rd Floor"
                  error={form.formState.errors.floor?.message}
                  {...form.register('floor')}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Configuration"
                  placeholder="e.g. 2BHK, Studio"
                  error={form.formState.errors.bhk?.message}
                  {...form.register('bhk')}
                />
                <Input
                  label="Area in sq.ft (optional)"
                  inputMode="numeric"
                  placeholder="980"
                  error={form.formState.errors.area_sqft?.message}
                  {...form.register('area_sqft')}
                />
              </div>

              {!isEdit && onSwitchToBulk && (
                <div className="flex items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-low px-3 py-2.5 font-body text-label-sm text-on-surface-variant">
                  <span>Need to add multiple flats like 3A, 3B, 3C?</span>
                  <button
                    type="button"
                    onClick={onSwitchToBulk}
                    className="font-label font-semibold text-primary hover:underline shrink-0"
                  >
                    Bulk add flats
                  </button>
                </div>
              )}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <Controller
                control={form.control}
                name="listed_rent_paise"
                render={({ field }) => (
                  <MoneyInput
                    label="Listed monthly rent"
                    placeholder="18,000"
                    valuePaise={field.value > 0 ? field.value : null}
                    onChangePaise={(paise) => field.onChange(paise ?? 0)}
                    error={form.formState.errors.listed_rent_paise?.message}
                  />
                )}
              />

              <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded border border-outline-variant bg-surface-container-low p-3">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-outline-variant accent-primary"
                  {...form.register('under_maintenance')}
                />
                <div>
                  <span className="block font-title text-body-md font-medium text-on-surface">
                    Mark as under maintenance
                  </span>
                  <span className="block font-body text-label-sm text-on-surface-variant">
                    Shows &ldquo;Maintenance&rdquo; badge when no active tenancy exists.
                  </span>
                </div>
              </label>

              <Input
                label="Notes (optional)"
                placeholder="e.g. Painting in progress, east-facing balcony"
                error={form.formState.errors.notes?.message}
                {...form.register('notes')}
              />
            </div>
          )}

          {step === 2 && (
            <UtilityConnectionsEditor
              control={form.control}
              register={form.register}
              errors={form.formState.errors}
              title="Flat Utility Meters"
              description="Sub-meters or consumer numbers dedicated to this flat."
            />
          )}
        </form>
      </div>
    </ResponsiveSheet>
  );
}
