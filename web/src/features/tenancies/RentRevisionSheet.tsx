import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { mapTenancyApiError, useAddRentRevisionMutation } from './api';
import {
  getTenancyTenantName,
  getTenancyUnitName,
  getTodayIstIso,
  rentRevisionFormSchema,
  type RentRevisionFormValues,
  type TenancyOut,
} from './schemas';

export interface RentRevisionSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenancy: TenancyOut;
}

export function RentRevisionSheet({ open, onOpenChange, tenancy }: RentRevisionSheetProps) {
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const [showForceOption, setShowForceOption] = useState(false);

  const addMutation = useAddRentRevisionMutation(tenancy.id);

  const form = useForm<RentRevisionFormValues>({
    resolver: zodResolver(rentRevisionFormSchema),
    defaultValues: {
      effective_from: getTodayIstIso(),
      amount_paise: tenancy.current_rent_paise,
      reason: '',
      force: false,
    },
  });

  useEffect(() => {
    if (open) {
      form.reset({
        effective_from: getTodayIstIso(),
        amount_paise: tenancy.current_rent_paise,
        reason: '',
        force: false,
      });
      setFormError(null);
      setShowForceOption(false);
    }
  }, [open, tenancy.current_rent_paise, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await addMutation.mutateAsync({
        effective_from: values.effective_from,
        amount_paise: values.amount_paise,
        reason: values.reason.trim() || null,
        force: values.force,
      });
      toast({
        title: 'Rent revision added',
        description: `Effective ${values.effective_from}`,
        tone: 'success',
      });
      onOpenChange(false);
    } catch (err) {
      const mapped = mapTenancyApiError(err);
      if (mapped.requiresForce) {
        setShowForceOption(true);
      }
      setFormError(mapped.message);
    }
  });

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add Rent Revision"
      description={`${getTenancyUnitName(tenancy)} · ${getTenancyTenantName(tenancy)}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={addMutation.isPending}
          >
            Cancel
          </Button>
          <Button type="submit" form="rent-revision-form" loading={addMutation.isPending}>
            Save Revision
          </Button>
        </div>
      }
    >
      <form
        id="rent-revision-form"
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
          label="Effective from"
          error={form.formState.errors.effective_from?.message}
          helperText={`Must be on or after ${tenancy.start_date}. Existing generated charges are not silently changed.`}
          {...form.register('effective_from')}
        />

        <Controller
          control={form.control}
          name="amount_paise"
          render={({ field, fieldState }) => (
            <MoneyInput
              label="New monthly rent"
              valuePaise={field.value}
              onChangePaise={(paise) => field.onChange(paise ?? 0)}
              error={fieldState.error?.message}
            />
          )}
        />

        <Input
          label="Reason (optional)"
          placeholder="e.g. Annual 5% renewal hike"
          error={form.formState.errors.reason?.message}
          {...form.register('reason')}
        />

        {showForceOption && (
          <label className="flex items-start gap-2.5 rounded border border-due/40 bg-due-container/40 p-3 font-body text-label-sm text-on-surface cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-outline-variant accent-primary"
              {...form.register('force')}
            />
            <span className="leading-relaxed">
              <strong className="inline-flex items-center gap-1 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 text-due" aria-hidden="true" />
                Apply on or before generated periods
              </strong>
              <br />
              Confirm that you want to record this backdated revision (already-generated charges
              remain unchanged).
            </span>
          </label>
        )}
      </form>
    </ResponsiveSheet>
  );
}
