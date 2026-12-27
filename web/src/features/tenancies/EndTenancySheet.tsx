import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { cn } from '@/lib/utils';
import { mapTenancyApiError, useEndTenancyMutation } from './api';
import {
  endTenancyFormSchema,
  getTenancyTenantName,
  getTenancyUnitName,
  getTodayIstIso,
  type EndTenancyFormValues,
  type LastPeriodMode,
  type TenancyOut,
} from './schemas';

export interface EndTenancySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenancy: TenancyOut;
}

const LAST_PERIOD_OPTIONS: {
  value: LastPeriodMode;
  title: string;
  description: string;
}[] = [
  {
    value: 'prorated',
    title: 'Prorated up to move-out date',
    description: 'Adjust the final billing period rent proportionally for days occupied.',
  },
  {
    value: 'full',
    title: 'Full period rent',
    description: 'Keep the full monthly rent charge for the final billing period.',
  },
  {
    value: 'none',
    title: 'Waive / None (cancel)',
    description: 'Waive or cancel rent for the final billing period.',
  },
];

export function EndTenancySheet({ open, onOpenChange, tenancy }: EndTenancySheetProps) {
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);

  const endMutation = useEndTenancyMutation(tenancy.id);

  const form = useForm<EndTenancyFormValues>({
    resolver: zodResolver(endTenancyFormSchema),
    defaultValues: {
      end_date: getTodayIstIso(),
      last_period_mode: 'prorated',
    },
  });

  useEffect(() => {
    if (open) {
      form.reset({
        end_date: getTodayIstIso(),
        last_period_mode: 'prorated',
      });
      setFormError(null);
    }
  }, [open, form]);

  const unitLabel = getTenancyUnitName(tenancy);
  const tenantLabel = getTenancyTenantName(tenancy);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await endMutation.mutateAsync({
        end_date: values.end_date,
        last_period_mode: values.last_period_mode,
      });
      toast({
        title: 'Tenancy ended',
        description: `${unitLabel} is now vacant`,
        tone: 'success',
      });
      onOpenChange(false);
    } catch (err) {
      setFormError(mapTenancyApiError(err).message);
    }
  });

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="End Tenancy"
      description={`${unitLabel} · ${tenantLabel}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={endMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="end-tenancy-form"
            variant="destructive"
            loading={endMutation.isPending}
          >
            Confirm Move-out
          </Button>
        </div>
      }
    >
      <form
        id="end-tenancy-form"
        onSubmit={(e) => void onSubmit(e)}
        noValidate
        className="space-y-4"
      >
        {formError && (
          <div
            role="alert"
            className="rounded border border-error/30 bg-error-container px-3 py-2 font-body text-label-sm font-medium text-on-error-container"
          >
            {formError}
          </div>
        )}

        <DatePicker
          label="Move-out / end date"
          error={form.formState.errors.end_date?.message}
          helperText={`Must be on or after ${tenancy.start_date}.`}
          {...form.register('end_date')}
        />

        <Controller
          control={form.control}
          name="last_period_mode"
          render={({ field }) => (
            <fieldset className="space-y-2">
              <legend className="font-label text-label-lg font-medium text-on-surface">
                Last rent period treatment
              </legend>
              <div className="space-y-2">
                {LAST_PERIOD_OPTIONS.map((opt) => {
                  const selected = field.value === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={cn(
                        'flex items-start gap-3 rounded border p-3 cursor-pointer transition-colors duration-state-change ease-state-change',
                        selected
                          ? 'border-primary bg-surface-container-low ring-1 ring-primary'
                          : 'border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low'
                      )}
                    >
                      <input
                        type="radio"
                        name={field.name}
                        value={opt.value}
                        checked={selected}
                        onChange={() => field.onChange(opt.value)}
                        className="mt-1 h-4 w-4 accent-primary"
                      />
                      <div>
                        <p className="font-title text-body-md font-semibold text-on-surface">
                          {opt.title}
                        </p>
                        <p className="mt-0.5 font-body text-label-sm text-on-surface-variant leading-relaxed">
                          {opt.description}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
        />

        <p className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 font-body text-label-sm text-on-surface-variant leading-relaxed">
          Ending this tenancy marks the flat vacant while preserving history. To calculate deposit
          deductions and final refund, use Move-out Settlement.
        </p>
      </form>
    </ResponsiveSheet>
  );
}
