import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { Select } from '@/components/ui/Select';
import {
  getTenancyTenantName,
  getTenancyUnitName,
  getTodayIstIso,
} from '@/features/tenancies/schemas';
import { formatMoney } from '@/lib/format';
import { mapDepositApiError, useSetDepositMutation } from './api';
import {
  DEPOSIT_MODE_LABELS,
  DEPOSIT_PAYMENT_MODES,
  depositFormSchema,
  type DepositFormValues,
  type TenancyWithSettlement,
} from './schemas';

export interface DepositSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenancy: TenancyWithSettlement;
}

const MODE_OPTIONS = DEPOSIT_PAYMENT_MODES.map((m) => ({
  value: m,
  label: DEPOSIT_MODE_LABELS[m],
}));

export function DepositSheet({ open, onOpenChange, tenancy }: DepositSheetProps) {
  const isOnline = useOnlineStatus();
  const { toast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);

  const mutation = useSetDepositMutation(tenancy.id);
  const existing = tenancy.deposit;
  const isSettled = Boolean(tenancy.settlement);

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<DepositFormValues>({
    resolver: zodResolver(depositFormSchema),
    defaultValues: {
      amount_paise: existing?.amount_paise ?? 0,
      mark_received:
        Boolean(existing?.received_on) || Boolean(existing && existing.amount_paise > 0),
      received_on: existing?.received_on ?? getTodayIstIso(),
      mode: existing?.mode ?? 'bank_transfer',
      notes: existing?.notes ?? '',
    },
  });

  const markReceived = watch('mark_received');

  const initializedOpenKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedOpenKeyRef.current = null;
      return;
    }
    if (initializedOpenKeyRef.current === tenancy.id) return;
    initializedOpenKeyRef.current = tenancy.id;

    setServerError(null);
    const hasExisting = Boolean(existing);
    const alreadyReceived = Boolean(existing?.received_on);
    reset({
      amount_paise: existing?.amount_paise ?? 0,
      mark_received: alreadyReceived || (hasExisting && (existing?.amount_paise ?? 0) > 0),
      received_on: existing?.received_on ?? getTodayIstIso(),
      mode: existing?.mode ?? 'bank_transfer',
      notes: existing?.notes ?? '',
    });
  }, [open, tenancy.id, existing, reset]);

  const unitLabel = getTenancyUnitName(tenancy);
  const tenantLabel = getTenancyTenantName(tenancy);

  const onSubmit = async (values: DepositFormValues) => {
    setServerError(null);
    try {
      const result = await mutation.mutateAsync({
        amount_paise: values.amount_paise,
        received_on: values.mark_received ? values.received_on || getTodayIstIso() : null,
        mode: values.mark_received ? (values.mode ?? 'bank_transfer') : null,
        notes: values.notes ? values.notes : null,
      });

      toast({
        title:
          result.status === 'received'
            ? `Deposit recorded · ${formatMoney(result.amount_paise)}`
            : `Expected deposit saved · ${formatMoney(result.amount_paise)}`,
        tone: 'success',
      });
      onOpenChange(false);
    } catch (err) {
      setServerError(mapDepositApiError(err).message);
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={existing?.received_on ? 'Update Security Deposit' : 'Mark Deposit Received'}
      description={`${unitLabel} · ${tenantLabel}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={mutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="deposit-upsert-form"
            loading={isSubmitting || mutation.isPending}
            disabled={!isOnline || isSettled}
          >
            Save Deposit
          </Button>
        </div>
      }
    >
      <form
        id="deposit-upsert-form"
        onSubmit={(e) => {
          void handleSubmit(onSubmit)(e);
        }}
        noValidate
        className="space-y-4"
      >
        {serverError && (
          <div
            role="alert"
            className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm font-medium text-overdue-on-container"
          >
            {serverError}
          </div>
        )}

        <Controller
          control={control}
          name="amount_paise"
          render={({ field }) => (
            <MoneyInput
              label={markReceived ? 'Amount received' : 'Expected deposit amount'}
              valuePaise={field.value}
              onChangePaise={(paise) => field.onChange(paise ?? 0)}
              error={errors.amount_paise?.message}
              disabled={isSettled}
              className="text-lg"
            />
          )}
        />

        <label className="flex min-h-[44px] items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-low px-3.5 py-2.5 cursor-pointer">
          <div>
            <p className="font-label text-label-lg text-on-surface">Deposit received from tenant</p>
            <p className="font-body text-label-sm text-on-surface-variant">
              Toggle off to save only as expected deposit before payment arrives.
            </p>
          </div>
          <input
            type="checkbox"
            checked={markReceived}
            disabled={isSettled}
            onChange={(e) => {
              const checked = e.target.checked;
              setValue('mark_received', checked, { shouldValidate: true });
              if (checked && !watch('received_on')) {
                setValue('received_on', getTodayIstIso(), { shouldValidate: true });
              }
            }}
            className="h-5 w-5 rounded border-outline accent-primary shrink-0"
          />
        </label>

        {markReceived && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DatePicker
              label="Received on"
              error={errors.received_on?.message}
              disabled={isSettled}
              {...register('received_on')}
            />
            <Controller
              control={control}
              name="mode"
              render={({ field }) => (
                <Select
                  label="Mode"
                  value={field.value ?? 'bank_transfer'}
                  onChange={(val) => field.onChange(val)}
                  options={MODE_OPTIONS}
                  disabled={isSettled}
                />
              )}
            />
          </div>
        )}

        <Input
          label="Notes (optional)"
          placeholder="e.g. IMPS ref #992104"
          error={errors.notes?.message}
          disabled={isSettled}
          {...register('notes')}
        />
      </form>
    </ResponsiveSheet>
  );
}
