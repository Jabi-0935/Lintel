import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { Select } from '@/components/ui/Select';
import { useTenanciesListQuery } from '@/features/tenancies/api';
import {
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyUnitName,
  getTodayIstIso,
} from '@/features/tenancies/schemas';
import { cn } from '@/lib/utils';
import { mapChargeApiError, useCreateChargeMutation } from './api';
import {
  addChargeFormSchema,
  type AddChargeFormValues,
  type ChargeOut,
  type ManualChargeType,
} from './schemas';

export interface AddChargeSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenancyId?: string;
  tenancyLabel?: string;
  defaultType?: ManualChargeType;
  defaultLabel?: string;
  defaultAmountPaise?: number;
  onCreated?: (charge: ChargeOut) => void;
}

export function AddChargeSheet({
  open,
  onOpenChange,
  tenancyId,
  tenancyLabel,
  defaultType = 'late_fee',
  defaultLabel = '',
  defaultAmountPaise,
  onCreated,
}: AddChargeSheetProps) {
  const isOnline = useOnlineStatus();
  const { toast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);

  const tenanciesQuery = useTenanciesListQuery(
    { status: 'active', limit: 100 },
    open && !tenancyId
  );
  const createMutation = useCreateChargeMutation();

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<AddChargeFormValues>({
    resolver: zodResolver(addChargeFormSchema),
    defaultValues: {
      tenancy_id: tenancyId ?? '',
      type: defaultType,
      label: defaultLabel || (defaultType === 'late_fee' ? 'Late fee' : ''),
      amount_paise: defaultAmountPaise ?? 50000,
      due_date: getTodayIstIso(),
      notes: '',
    },
  });

  useEffect(() => {
    if (!open) return;
    setServerError(null);
    reset({
      tenancy_id: tenancyId ?? '',
      type: defaultType,
      label: defaultLabel || (defaultType === 'late_fee' ? 'Late fee' : ''),
      amount_paise: defaultAmountPaise ?? 50000,
      due_date: getTodayIstIso(),
      notes: '',
    });
  }, [open, tenancyId, defaultType, defaultLabel, defaultAmountPaise, reset]);

  const selectedType = watch('type');

  const tenancyOptions = (tenanciesQuery.data?.items ?? []).map((t) => ({
    value: t.id,
    label: `${getTenancyUnitName(t)} · ${getTenancyTenantName(t)}`,
    description: getTenancyPropertyName(t) ?? undefined,
  }));

  const onSubmit = async (values: AddChargeFormValues) => {
    setServerError(null);
    try {
      const created = await createMutation.mutateAsync({
        tenancy_id: values.tenancy_id,
        type: values.type,
        label: values.label,
        amount_paise: values.amount_paise,
        due_date: values.due_date,
        notes: values.notes ? values.notes : null,
      });
      toast({
        title: 'Charge added',
        description: created.label,
        tone: 'success',
      });
      onOpenChange(false);
      onCreated?.(created);
    } catch (err) {
      setServerError(mapChargeApiError(err).message);
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add Manual Charge"
      description={tenancyLabel ?? 'Add a late fee or custom charge to a tenancy ledger'}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
            className="w-full sm:w-auto"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="add-charge-form"
            loading={isSubmitting || createMutation.isPending}
            disabled={!isOnline}
            className="w-full sm:w-auto"
          >
            Add Charge
          </Button>
        </div>
      }
    >
      <form
        id="add-charge-form"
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
                  tenanciesQuery.isPending ? 'Loading active tenancies...' : 'Select flat & tenant'
                }
                value={field.value}
                onChange={field.onChange}
                options={tenancyOptions}
                error={errors.tenancy_id?.message}
              />
            )}
          />
        )}

        <div className="space-y-1.5">
          <span className="font-label text-label-lg text-on-surface">Charge type</span>
          <div className="grid grid-cols-2 gap-gutter-sm" role="radiogroup" aria-label="Charge type">
            {(
              [
                { value: 'late_fee', label: 'Late Fee' },
                { value: 'other', label: 'Other Charge' },
              ] as const
            ).map((opt) => {
              const active = selectedType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setValue('type', opt.value, { shouldValidate: true });
                    const currentLabel = watch('label').trim();
                    if (
                      opt.value === 'late_fee' &&
                      (!currentLabel || currentLabel === 'Other charge')
                    ) {
                      setValue('label', 'Late fee');
                    } else if (opt.value === 'other' && currentLabel === 'Late fee') {
                      setValue('label', '');
                    }
                  }}
                  className={cn(
                    'min-h-[44px] rounded border px-3 py-2 font-label text-label-lg transition-colors duration-state-change ease-state-change',
                    active
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <Input
          label="Label"
          placeholder="e.g. Late fee — March rent"
          error={errors.label?.message}
          {...register('label')}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Controller
            control={control}
            name="amount_paise"
            render={({ field }) => (
              <MoneyInput
                label="Amount"
                valuePaise={field.value ?? null}
                onChangePaise={(val) => field.onChange(val ?? 0)}
                error={errors.amount_paise?.message}
              />
            )}
          />
          <DatePicker label="Due date" error={errors.due_date?.message} {...register('due_date')} />
        </div>

        <Input
          label="Notes (optional)"
          placeholder="Reason or breakdown"
          error={errors.notes?.message}
          {...register('notes')}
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
    </ResponsiveSheet>
  );
}
