import { useEffect, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { mapTenantApiError, useCreateTenantMutation, useUpdateTenantMutation } from './api';
import {
  ID_PROOF_TYPES,
  ID_PROOF_TYPE_LABELS,
  serializeTenantPayload,
  tenantFormSchema,
  type TenantFormValues,
  type TenantOut,
} from './schemas';

export interface TenantFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenant?: TenantOut | null;
  onSuccess?: (tenant: TenantOut) => void;
}

const ID_PROOF_OPTIONS = [
  { value: '', label: 'None selected' },
  ...ID_PROOF_TYPES.map((type) => ({
    value: type,
    label: ID_PROOF_TYPE_LABELS[type],
  })),
];

function getDefaults(tenant?: TenantOut | null): TenantFormValues {
  const matchedProof = ID_PROOF_TYPES.find((t) => t === tenant?.id_proof_type) ?? '';
  return {
    full_name: tenant?.full_name ?? '',
    phone: tenant?.phone ?? '',
    alt_phone: tenant?.alt_phone ?? '',
    email: tenant?.email ?? '',
    occupation: tenant?.occupation ?? '',
    permanent_address: tenant?.permanent_address ?? '',
    id_proof_type: matchedProof,
    id_number: tenant?.id_number ?? '',
    emergency_name: tenant?.emergency_contact?.name ?? '',
    emergency_phone: tenant?.emergency_contact?.phone ?? '',
    emergency_relation: tenant?.emergency_contact?.relation ?? '',
    notes: tenant?.notes ?? '',
  };
}

export function TenantFormSheet({ open, onOpenChange, tenant, onSuccess }: TenantFormSheetProps) {
  const isEdit = Boolean(tenant);
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useCreateTenantMutation();
  const updateMutation = useUpdateTenantMutation(tenant?.id ?? '');

  const form = useForm<TenantFormValues>({
    resolver: zodResolver(tenantFormSchema),
    defaultValues: getDefaults(tenant),
  });

  const initializedOpenKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedOpenKeyRef.current = null;
      return;
    }
    const openKey = tenant?.id ?? 'new';
    if (initializedOpenKeyRef.current === openKey) return;
    initializedOpenKeyRef.current = openKey;

    form.reset(getDefaults(tenant));
    setFormError(null);
  }, [open, tenant, form]);

  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const payload = serializeTenantPayload(values);
    try {
      const saved = isEdit
        ? await updateMutation.mutateAsync(payload)
        : await createMutation.mutateAsync(payload);

      toast({
        title: isEdit ? 'Tenant updated' : 'Tenant added',
        description: saved.full_name,
        tone: 'success',
      });
      onOpenChange(false);
      onSuccess?.(saved);
    } catch (err) {
      const mapped = mapTenantApiError(err);
      if (mapped.field) {
        form.setError(mapped.field, { message: mapped.message });
      } else {
        setFormError(mapped.message);
      }
    }
  });

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${tenant?.full_name ?? 'Tenant'}` : 'Add Tenant'}
      description="Offline tenant profile · ID numbers are encrypted at rest"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" form="tenant-form" loading={isSubmitting}>
            {isEdit ? 'Save changes' : 'Save Tenant'}
          </Button>
        </div>
      }
    >
      <form id="tenant-form" onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
        {formError && (
          <div
            role="alert"
            className="rounded border border-error/30 bg-error-container px-3 py-2 font-body text-label-sm font-medium text-on-error-container"
          >
            {formError}
          </div>
        )}

        <Input
          label="Full name"
          placeholder="e.g. Rohan Kulkarni"
          autoComplete="name"
          error={form.formState.errors.full_name?.message}
          {...form.register('full_name')}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="Phone"
            type="tel"
            inputMode="tel"
            placeholder="+91 98765 43210"
            autoComplete="tel"
            error={form.formState.errors.phone?.message}
            {...form.register('phone')}
          />
          <Input
            label="Alternate phone (optional)"
            type="tel"
            inputMode="tel"
            placeholder="+91 98..."
            error={form.formState.errors.alt_phone?.message}
            {...form.register('alt_phone')}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="Email (optional)"
            type="email"
            placeholder="name@example.com"
            autoComplete="email"
            error={form.formState.errors.email?.message}
            {...form.register('email')}
          />
          <Input
            label="Occupation (optional)"
            placeholder="e.g. Software Engineer"
            error={form.formState.errors.occupation?.message}
            {...form.register('occupation')}
          />
        </div>

        <Input
          label="Permanent address (optional)"
          placeholder="Home city / permanent street address"
          error={form.formState.errors.permanent_address?.message}
          {...form.register('permanent_address')}
        />

        <div className="rounded border border-outline-variant bg-surface-container-low p-3 space-y-3">
          <p className="font-label text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
            Identity Proof (optional)
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Controller
              control={form.control}
              name="id_proof_type"
              render={({ field }) => (
                <Select
                  label="ID Proof Type"
                  value={field.value}
                  onChange={field.onChange}
                  options={ID_PROOF_OPTIONS}
                  placeholder="Select ID type"
                  error={form.formState.errors.id_proof_type?.message}
                />
              )}
            />
            <Input
              label="ID Number (masked in lists)"
              placeholder="e.g. 7812 9904 4821"
              helperText="Encrypted at rest; masked in lists."
              error={form.formState.errors.id_number?.message}
              {...form.register('id_number')}
            />
          </div>
        </div>

        <div className="rounded border border-outline-variant bg-surface-container-low p-3 space-y-3">
          <p className="font-label text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
            Emergency Contact (optional)
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Input
              label="Contact name"
              placeholder="e.g. Meera Mehta"
              error={form.formState.errors.emergency_name?.message}
              {...form.register('emergency_name')}
            />
            <Input
              label="Relation"
              placeholder="e.g. Mother"
              error={form.formState.errors.emergency_relation?.message}
              {...form.register('emergency_relation')}
            />
            <Input
              label="Contact phone"
              type="tel"
              inputMode="tel"
              placeholder="+91 98450..."
              error={form.formState.errors.emergency_phone?.message}
              {...form.register('emergency_phone')}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="tenant-notes"
            className="font-label text-label-lg font-medium text-on-surface"
          >
            Notes (optional)
          </label>
          <textarea
            id="tenant-notes"
            rows={2}
            placeholder="Any reminders or preferences..."
            className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 font-body text-base sm:text-sm text-on-surface placeholder:text-outline focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25"
            {...form.register('notes')}
          />
          {form.formState.errors.notes?.message && (
            <p role="alert" className="font-body text-label-sm font-medium text-error">
              {form.formState.errors.notes.message}
            </p>
          )}
        </div>
      </form>
    </ResponsiveSheet>
  );
}
