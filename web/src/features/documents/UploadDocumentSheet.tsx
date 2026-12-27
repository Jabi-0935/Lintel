import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { useToast } from '@/components/Toast';
import { DocumentUploader } from '@/components/Uploader';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { useInfinitePropertiesQuery } from '@/features/properties/api';
import { useTenanciesListQuery } from '@/features/tenancies/api';
import {
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyUnitName,
} from '@/features/tenancies/schemas';
import { useInfiniteTenantsQuery } from '@/features/tenants/api';
import { useInfiniteUnitsQuery } from '@/features/units/api';
import { invalidateAfterDocumentChange } from './api';
import {
  DEFAULT_CATEGORY_BY_REF_KIND,
  DOC_CATEGORIES,
  DOC_CATEGORY_LABELS,
  DOC_REF_KIND_LABELS,
  type DocCategory,
  type DocRefKind,
  type DocumentOut,
} from './schemas';

export interface UploadDocumentSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  refKind?: DocRefKind;
  refId?: string;
  refLabel?: string;
  defaultCategory?: DocCategory;
  onUploaded?: (document: DocumentOut) => void;
}

const SELECTABLE_REF_KINDS: DocRefKind[] = ['tenant', 'tenancy', 'unit', 'property'];

export function UploadDocumentSheet({
  open,
  onOpenChange,
  refKind: fixedRefKind,
  refId: fixedRefId,
  refLabel,
  defaultCategory,
  onUploaded,
}: UploadDocumentSheetProps) {
  const isOnline = useOnlineStatus();
  const qc = useQueryClient();
  const { toast } = useToast();

  const needsEntityPicker = !fixedRefKind || !fixedRefId;

  const [selectedRefKind, setSelectedRefKind] = useState<DocRefKind>(fixedRefKind ?? 'tenant');
  const [selectedRefId, setSelectedRefId] = useState<string>(fixedRefId ?? '');
  const [category, setCategory] = useState<DocCategory>(
    defaultCategory ?? DEFAULT_CATEGORY_BY_REF_KIND[fixedRefKind ?? 'tenant']
  );
  const [note, setNote] = useState('');

  const tenantsQuery = useInfiniteTenantsQuery({ limit: 100 });
  const tenanciesQuery = useTenanciesListQuery(
    { limit: 100 },
    open && needsEntityPicker && selectedRefKind === 'tenancy'
  );
  const unitsQuery = useInfiniteUnitsQuery({ limit: 100 });
  const propertiesQuery = useInfinitePropertiesQuery({ limit: 100 });

  useEffect(() => {
    if (!open) return;
    const nextKind = fixedRefKind ?? 'tenant';
    setSelectedRefKind(nextKind);
    setSelectedRefId(fixedRefId ?? '');
    setCategory(defaultCategory ?? DEFAULT_CATEGORY_BY_REF_KIND[nextKind]);
    setNote('');
  }, [open, fixedRefKind, fixedRefId, defaultCategory]);

  const entityOptions = useMemo(() => {
    if (!needsEntityPicker) return [];
    const propertyNameMap = new Map(
      (propertiesQuery.data?.pages.flatMap((p) => p.items) ?? []).map((p) => [p.id, p.name])
    );
    switch (selectedRefKind) {
      case 'tenant':
        return (tenantsQuery.data?.pages.flatMap((p) => p.items) ?? []).map((t) => ({
          value: t.id,
          label: t.full_name,
          description: t.phone,
        }));
      case 'tenancy':
        return (tenanciesQuery.data?.items ?? []).map((t) => ({
          value: t.id,
          label: `${getTenancyUnitName(t)} · ${getTenancyTenantName(t)}`,
          description: getTenancyPropertyName(t) ?? undefined,
        }));
      case 'unit':
        return (unitsQuery.data?.pages.flatMap((p) => p.items) ?? []).map((u) => {
          const propName = propertyNameMap.get(u.property_id);
          return {
            value: u.id,
            label: propName ? `${propName} · ${u.name}` : u.name,
          };
        });
      case 'property':
        return (propertiesQuery.data?.pages.flatMap((p) => p.items) ?? []).map((p) => ({
          value: p.id,
          label: p.name,
          description: p.city,
        }));
      default:
        return [];
    }
  }, [
    needsEntityPicker,
    selectedRefKind,
    tenantsQuery.data,
    tenanciesQuery.data,
    unitsQuery.data,
    propertiesQuery.data,
  ]);

  useEffect(() => {
    if (!open || !needsEntityPicker) return;
    if (entityOptions.length === 0) {
      setSelectedRefId('');
      return;
    }
    if (!selectedRefId || !entityOptions.some((o) => o.value === selectedRefId)) {
      setSelectedRefId(entityOptions[0]?.value ?? '');
    }
  }, [open, needsEntityPicker, entityOptions, selectedRefId]);

  const effectiveRefKind = fixedRefKind ?? selectedRefKind;
  const effectiveRefId = fixedRefId ?? selectedRefId;

  const categoryOptions = useMemo(
    () =>
      DOC_CATEGORIES.map((c) => ({
        value: c,
        label: DOC_CATEGORY_LABELS[c],
      })),
    []
  );

  const descriptionParts = ['JPG, PNG or PDF · Max 5 MB'];
  if (refLabel) {
    descriptionParts.unshift(refLabel);
  } else if (fixedRefKind) {
    descriptionParts.unshift(DOC_REF_KIND_LABELS[fixedRefKind]);
  }

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Upload Document"
      description={descriptionParts.join(' · ')}
      footer={
        <div className="flex justify-end">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {needsEntityPicker && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {!fixedRefKind && (
              <Select
                label="Attach to"
                value={selectedRefKind}
                onChange={(val) => {
                  const nextKind = val as DocRefKind;
                  setSelectedRefKind(nextKind);
                  setSelectedRefId('');
                  if (!defaultCategory) {
                    setCategory(DEFAULT_CATEGORY_BY_REF_KIND[nextKind]);
                  }
                }}
                options={SELECTABLE_REF_KINDS.map((k) => ({
                  value: k,
                  label: DOC_REF_KIND_LABELS[k],
                }))}
              />
            )}

            <Select
              label={DOC_REF_KIND_LABELS[effectiveRefKind]}
              value={selectedRefId}
              onChange={setSelectedRefId}
              placeholder={
                entityOptions.length === 0
                  ? `No ${DOC_REF_KIND_LABELS[effectiveRefKind].toLowerCase()} records`
                  : `Select ${DOC_REF_KIND_LABELS[effectiveRefKind].toLowerCase()}`
              }
              options={entityOptions}
            />
          </div>
        )}

        <Select
          label="Category"
          value={category}
          onChange={(val) => setCategory(val as DocCategory)}
          options={categoryOptions}
        />

        <Input
          label="Note (optional)"
          placeholder="e.g. Front & back merged"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
        />

        {effectiveRefId ? (
          <DocumentUploader
            refKind={effectiveRefKind}
            refId={effectiveRefId}
            category={category}
            note={note}
            disabled={!isOnline}
            onUploaded={(doc) => {
              invalidateAfterDocumentChange(qc);
              toast({
                title: 'Document uploaded',
                description: doc.file_name,
                tone: 'success',
              });
              onUploaded?.(doc);
              onOpenChange(false);
            }}
          />
        ) : (
          <p className="rounded border border-outline-variant bg-surface-container-low px-3.5 py-3 font-body text-label-sm text-on-surface-variant">
            Select a record above before choosing a file to upload.
          </p>
        )}
      </div>
    </ResponsiveSheet>
  );
}
