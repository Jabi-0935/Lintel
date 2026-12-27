import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { mapUnitApiError, useBulkCreateUnitsMutation } from './api';
import {
  bulkUnitsFormSchema,
  parseBulkUnitNames,
  type BulkUnitsFormValues,
  type UnitOut,
} from './schemas';

export interface BulkUnitsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propertyId: string;
  propertyName?: string;
  onSuccess?: (created: UnitOut[]) => void;
}

const DEFAULT_VALUES: BulkUnitsFormValues = {
  namesRaw: '',
  floor: '',
  bhk: '',
  area_sqft: '',
  listed_rent_paise: 0,
  under_maintenance: false,
};

export function BulkUnitsSheet({
  open,
  onOpenChange,
  propertyId,
  propertyName,
  onSuccess,
}: BulkUnitsSheetProps) {
  const { toast } = useToast();
  const bulkMutation = useBulkCreateUnitsMutation(propertyId);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const form = useForm<BulkUnitsFormValues>({
    resolver: zodResolver(bulkUnitsFormSchema),
    defaultValues: DEFAULT_VALUES,
  });

  useEffect(() => {
    if (open) {
      form.reset(DEFAULT_VALUES);
      setSubmitError(null);
    }
  }, [open, form]);

  const namesRaw = form.watch('namesRaw');
  const parsedNames = parseBulkUnitNames(namesRaw);

  const handleSubmit = async (values: BulkUnitsFormValues) => {
    setSubmitError(null);
    const names = parseBulkUnitNames(values.namesRaw);
    const parsedArea =
      values.area_sqft && values.area_sqft.trim().length > 0
        ? Number.parseInt(values.area_sqft.trim(), 10)
        : null;

    try {
      const created = await bulkMutation.mutateAsync({
        names,
        floor: values.floor.trim() || null,
        bhk: values.bhk.trim() || null,
        area_sqft: parsedArea,
        listed_rent_paise: values.listed_rent_paise,
        under_maintenance: values.under_maintenance,
      });
      toast({
        title: `Added ${created.length} flats`,
        description: created.map((u) => u.name).join(', '),
        tone: 'success',
      });
      onOpenChange(false);
      onSuccess?.(created);
    } catch (err) {
      const mapped = mapUnitApiError(err);
      setSubmitError(mapped.message);
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Bulk add flats"
      description={propertyName ? `Add multiple flats to ${propertyName}` : 'Add multiple flats'}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={bulkMutation.isPending}
          >
            Cancel
          </Button>
          <Button type="submit" form="bulk-units-form" loading={bulkMutation.isPending}>
            {parsedNames.length > 0 ? `Add ${parsedNames.length} flats` : 'Add flats'}
          </Button>
        </div>
      }
    >
      <form
        id="bulk-units-form"
        onSubmit={form.handleSubmit(handleSubmit)}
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

        <div className="space-y-1.5">
          <label
            htmlFor="bulk-flat-names"
            className="font-label text-label-lg font-medium text-on-surface"
          >
            Flat names / numbers
          </label>
          <textarea
            id="bulk-flat-names"
            rows={3}
            placeholder="e.g. 3A, 3B, 3C, 3D (comma or line separated)"
            aria-invalid={Boolean(form.formState.errors.namesRaw) || undefined}
            className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 font-mono text-base sm:text-sm text-on-surface placeholder:text-outline focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25"
            {...form.register('namesRaw')}
          />
          {form.formState.errors.namesRaw ? (
            <p role="alert" className="font-body text-label-sm font-medium text-error">
              {form.formState.errors.namesRaw.message}
            </p>
          ) : (
            <p className="font-body text-label-sm text-on-surface-variant">
              Separate flat names with commas or new lines. All flats share the rent and specs
              below.
            </p>
          )}

          {parsedNames.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <Badge tone="primary">{parsedNames.length} flats</Badge>
              {parsedNames.slice(0, 8).map((name) => (
                <span
                  key={name}
                  className="rounded border border-outline-variant bg-surface-container-low px-2 py-0.5 font-mono text-mono-sm text-on-surface"
                >
                  {name}
                </span>
              ))}
              {parsedNames.length > 8 && (
                <span className="font-body text-label-sm text-on-surface-variant">
                  +{parsedNames.length - 8} more
                </span>
              )}
            </div>
          )}
        </div>

        <Controller
          control={form.control}
          name="listed_rent_paise"
          render={({ field }) => (
            <MoneyInput
              label="Listed monthly rent (per flat)"
              placeholder="18,000"
              valuePaise={field.value > 0 ? field.value : null}
              onChangePaise={(paise) => field.onChange(paise ?? 0)}
              error={form.formState.errors.listed_rent_paise?.message}
            />
          )}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Input
            label="Floor (optional)"
            placeholder="3rd Floor"
            error={form.formState.errors.floor?.message}
            {...form.register('floor')}
          />
          <Input
            label="Configuration"
            placeholder="2BHK"
            error={form.formState.errors.bhk?.message}
            {...form.register('bhk')}
          />
          <Input
            label="Area sq.ft"
            inputMode="numeric"
            placeholder="980"
            error={form.formState.errors.area_sqft?.message}
            {...form.register('area_sqft')}
          />
        </div>
      </form>
    </ResponsiveSheet>
  );
}
