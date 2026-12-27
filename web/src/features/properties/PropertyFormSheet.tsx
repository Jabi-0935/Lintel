import { useEffect, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { mapPropertyApiError, useCreatePropertyMutation, useUpdatePropertyMutation } from './api';
import {
  PROPERTY_TYPES,
  PROPERTY_TYPE_LABELS,
  buildDefaultUtilityRows,
  propertyFormSchema,
  serializeUtilityConnections,
  type PropertyFormValues,
  type PropertyOut,
} from './schemas';
import { UtilityConnectionsEditor } from './UtilityConnectionsEditor';

export interface PropertyFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  property?: PropertyOut | null;
  onSuccess?: (saved: PropertyOut) => void;
}

const PROPERTY_TYPE_OPTIONS = PROPERTY_TYPES.map((value) => ({
  value,
  label: PROPERTY_TYPE_LABELS[value],
}));

function buildDefaultValues(property?: PropertyOut | null): PropertyFormValues {
  return {
    name: property?.name ?? '',
    type: property?.type ?? 'apartment_building',
    address_line: property?.address_line ?? '',
    city: property?.city ?? '',
    state: property?.state ?? '',
    pincode: property?.pincode ?? '',
    notes: property?.notes ?? '',
    utility_connections: buildDefaultUtilityRows(property?.utility_connections ?? []),
  };
}

export function PropertyFormSheet({
  open,
  onOpenChange,
  property,
  onSuccess,
}: PropertyFormSheetProps) {
  const isEdit = Boolean(property);
  const { toast } = useToast();
  const createMutation = useCreatePropertyMutation();
  const updateMutation = useUpdatePropertyMutation(property?.id ?? '');

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const form = useForm<PropertyFormValues>({
    resolver: zodResolver(propertyFormSchema),
    defaultValues: buildDefaultValues(property),
  });

  const initializedOpenKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedOpenKeyRef.current = null;
      return;
    }
    const openKey = property?.id ?? 'new';
    if (initializedOpenKeyRef.current === openKey) return;
    initializedOpenKeyRef.current = openKey;

    form.reset(buildDefaultValues(property));
    setSubmitError(null);
    setConfirmDiscard(false);
  }, [open, property, form]);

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

  const handleSubmit = async (values: PropertyFormValues) => {
    setSubmitError(null);
    const payload = {
      name: values.name.trim(),
      type: values.type,
      address_line: values.address_line.trim(),
      city: values.city.trim(),
      state: values.state.trim(),
      pincode: values.pincode.trim(),
      notes: values.notes.trim() || null,
      utility_connections: serializeUtilityConnections(values.utility_connections),
    };

    try {
      const saved = isEdit
        ? await updateMutation.mutateAsync(payload)
        : await createMutation.mutateAsync(payload);

      toast({
        title: isEdit ? 'Property updated' : 'Property added',
        description: saved.name,
        tone: 'success',
      });
      form.reset(buildDefaultValues(saved));
      onOpenChange(false);
      onSuccess?.(saved);
    } catch (err) {
      const mapped = mapPropertyApiError(err);
      if (mapped.field === 'name') {
        form.setError('name', { type: 'server', message: mapped.message });
      } else {
        setSubmitError(mapped.message);
      }
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={requestClose}
      title={isEdit ? 'Edit Property' : 'Add Property'}
      description="Building, house, or villa"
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
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => requestClose(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" form="property-form" loading={isSubmitting}>
              {isEdit ? 'Save changes' : 'Save Property'}
            </Button>
          </div>
        )
      }
    >
      <form
        id="property-form"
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

        <Input
          label="Property name"
          placeholder="e.g. Sunrise Apartments"
          error={form.formState.errors.name?.message}
          {...form.register('name')}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Controller
            control={form.control}
            name="type"
            render={({ field }) => (
              <Select
                label="Type"
                value={field.value}
                onChange={field.onChange}
                options={PROPERTY_TYPE_OPTIONS}
                error={form.formState.errors.type?.message}
              />
            )}
          />
          <Input
            label="Pincode"
            inputMode="numeric"
            placeholder="560038"
            maxLength={6}
            error={form.formState.errors.pincode?.message}
            {...form.register('pincode')}
          />
        </div>

        <Input
          label="Address"
          placeholder="42 12th Main Rd, Indiranagar"
          error={form.formState.errors.address_line?.message}
          {...form.register('address_line')}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="City"
            placeholder="Bengaluru"
            error={form.formState.errors.city?.message}
            {...form.register('city')}
          />
          <Input
            label="State"
            placeholder="Karnataka"
            error={form.formState.errors.state?.message}
            {...form.register('state')}
          />
        </div>

        <Input
          label="Notes (optional)"
          placeholder="Caretaker phone, parking notes, etc."
          error={form.formState.errors.notes?.message}
          {...form.register('notes')}
        />

        <div className="border-t border-outline-variant pt-4">
          <UtilityConnectionsEditor
            control={form.control}
            register={form.register}
            errors={form.formState.errors}
            title="Property-level utility connections"
            description="Common meters, sump water, or municipal property tax IDs."
          />
        </div>
      </form>
    </ResponsiveSheet>
  );
}
