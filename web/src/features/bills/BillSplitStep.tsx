import { AlertTriangle, CheckCircle2, Info, Users } from 'lucide-react';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { ListRowSkeleton } from '@/components/Skeletons';
import { MoneyInput } from '@/components/ui/MoneyInput';
import type { UnitOut } from '@/features/units/schemas';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  SPLIT_MODES,
  SPLIT_MODE_DESCRIPTIONS,
  SPLIT_MODE_LABELS,
  type BillManualShareInput,
  type BillPreviewShareOut,
  type BillPreviewSplitOut,
  type SplitMode,
} from './schemas';

export interface BillSplitStepProps {
  propertyName?: string;
  amountPaise: number;
  splitMode: SplitMode;
  onChangeSplitMode: (mode: SplitMode) => void;
  manualShares: BillManualShareInput[];
  onChangeManualShares: (shares: BillManualShareInput[]) => void;
  eligibleUnits: BillPreviewShareOut[];
  propertyUnits: UnitOut[];
  preview: BillPreviewSplitOut | null | undefined;
  isPreviewLoading: boolean;
  isPreviewFetching: boolean;
  previewError: string | null;
  onRetryPreview: () => void;
}

export function BillSplitStep({
  propertyName,
  amountPaise,
  splitMode,
  onChangeSplitMode,
  manualShares,
  onChangeManualShares,
  eligibleUnits,
  propertyUnits,
  preview,
  isPreviewLoading,
  isPreviewFetching,
  previewError,
  onRetryPreview,
}: BillSplitStepProps) {
  const manualAmountByUnit = new Map(manualShares.map((s) => [s.unit_id, s.amount_paise]));
  const totalManualAssignedPaise = manualShares.reduce((sum, s) => sum + s.amount_paise, 0);
  const manualOverPaise =
    splitMode === 'manual' && totalManualAssignedPaise > amountPaise
      ? totalManualAssignedPaise - amountPaise
      : 0;
  const manualRemainingPaise =
    splitMode === 'manual' && totalManualAssignedPaise <= amountPaise
      ? (preview?.owner_absorbed_paise ?? amountPaise - totalManualAssignedPaise)
      : 0;

  const previewShares = preview?.shares ?? [];
  const activeUnitIds = new Set(
    (splitMode === 'manual' ? eligibleUnits : previewShares).map((s) => s.unit_id)
  );
  const excludedUnits = propertyUnits.filter((u) => !u.archived_at && !activeUnitIds.has(u.id));

  const updateUnitManualAmount = (unitId: string, nextPaise: number | null) => {
    const safePaise = nextPaise !== null && nextPaise >= 0 ? nextPaise : 0;
    const baseUnits =
      eligibleUnits.length > 0
        ? eligibleUnits.map((u) => u.unit_id)
        : manualShares.map((s) => s.unit_id);

    const nextMap = new Map(manualAmountByUnit);
    nextMap.set(unitId, safePaise);
    const updated: BillManualShareInput[] = baseUnits.map((id) => ({
      unit_id: id,
      amount_paise: nextMap.get(id) ?? 0,
    }));
    onChangeManualShares(updated);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="font-title text-title-md text-on-surface">
          Split <MoneyText paise={amountPaise} size="sm" /> across {propertyName || 'property'}
        </p>
        <p className="font-body text-label-sm text-on-surface-variant">
          {SPLIT_MODE_DESCRIPTIONS[splitMode]}
        </p>
      </div>

      {/* 3-way split mode segmented selector */}
      <div
        role="radiogroup"
        aria-label="Split mode"
        className="grid grid-cols-3 gap-1.5 rounded border border-outline-variant bg-surface-container-low p-1"
      >
        {SPLIT_MODES.map((mode) => {
          const active = splitMode === mode;
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChangeSplitMode(mode)}
              className={cn(
                'min-h-[40px] rounded px-2.5 py-2 font-label text-label-sm transition-colors duration-state-change ease-state-change',
                active
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              )}
            >
              {SPLIT_MODE_LABELS[mode]}
            </button>
          );
        })}
      </div>

      {/* Manual remaining / validation indicator */}
      {splitMode === 'manual' && (
        <div
          role={manualOverPaise > 0 ? 'alert' : 'status'}
          className={cn(
            'flex items-center justify-between gap-3 rounded border px-3.5 py-2.5 font-body text-label-sm',
            manualOverPaise > 0
              ? 'border-overdue/40 bg-overdue-container text-overdue-on-container'
              : 'border-outline-variant bg-surface-container-low text-on-surface'
          )}
        >
          <span className="font-medium">
            {manualOverPaise > 0
              ? `Exceeds bill total by ${formatMoney(manualOverPaise)}`
              : manualRemainingPaise === 0
                ? 'Full bill assigned to flats'
                : 'Remaining (owner absorbed)'}
          </span>
          <span className="font-mono text-mono-sm font-semibold tabular-nums">
            {manualOverPaise > 0 ? (
              formatMoney(totalManualAssignedPaise)
            ) : manualRemainingPaise === 0 ? (
              <span className="inline-flex items-center gap-1 text-paid">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {formatMoney(0)}
              </span>
            ) : (
              formatMoney(manualRemainingPaise)
            )}
          </span>
        </div>
      )}

      {/* Warnings from /bills/preview-split */}
      {preview && (preview.warnings?.length ?? 0) > 0 && (
        <div className="space-y-2">
          {(preview.warnings ?? []).map((warning) => (
            <div
              key={warning}
              className="flex items-start gap-2.5 rounded border border-due/30 bg-due-container px-3.5 py-2.5 font-body text-label-sm text-due-on-container"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{warning}</span>
            </div>
          ))}
        </div>
      )}

      {/* Preview content */}
      {previewError ? (
        <ErrorState
          title="Could not preview split"
          message={previewError}
          onRetry={onRetryPreview}
        />
      ) : isPreviewLoading && !preview ? (
        <div className="rounded border border-outline-variant bg-surface-container-lowest">
          <ListRowSkeleton />
          <ListRowSkeleton />
        </div>
      ) : splitMode === 'owner_pays' ? (
        <div className="rounded border border-outline-variant bg-surface-container-low p-gutter-md space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="font-title text-title-md text-on-surface">
              Owner absorbs full bill
            </span>
            <MoneyText paise={preview?.owner_absorbed_paise ?? amountPaise} size="md" />
          </div>
          <p className="font-body text-label-sm text-on-surface-variant">
            No utility charges will be created on any tenant&apos;s ledger.
          </p>
        </div>
      ) : splitMode === 'manual' ? (
        <div className="space-y-2.5">
          {eligibleUnits.length === 0 ? (
            <div className="flex items-start gap-2.5 rounded border border-outline-variant bg-surface-container-low p-3.5 font-body text-label-sm text-on-surface-variant">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                No occupied flats found for this billing period. Saving will record the full{' '}
                <span className="font-mono tabular-nums">{formatMoney(amountPaise)}</span> as owner
                absorbed.
              </span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {eligibleUnits.map((unitShare) => {
                const valuePaise = manualAmountByUnit.get(unitShare.unit_id) ?? 0;
                return (
                  <div
                    key={unitShare.unit_id}
                    className="flex flex-col gap-2 rounded border border-outline-variant bg-surface-container-lowest p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="font-title text-title-md text-on-surface truncate">
                        {unitShare.unit_name}
                      </p>
                      <p className="font-body text-label-sm text-on-surface-variant truncate">
                        {unitShare.tenant_name || 'Active tenant'}
                      </p>
                    </div>
                    <div className="w-full sm:w-40 shrink-0">
                      <MoneyInput
                        aria-label={`Share for ${unitShare.unit_name}`}
                        valuePaise={valuePaise}
                        onChangePaise={(val) => updateUnitManualAmount(unitShare.unit_id, val)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {excludedUnits.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {excludedUnits.map((unit) => (
                <div
                  key={unit.id}
                  className="flex items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-low px-3.5 py-2.5 font-body text-label-sm text-on-surface-variant"
                >
                  <span className="truncate">
                    {unit.name} ·{' '}
                    {unit.under_maintenance ? 'Maintenance (excluded)' : 'Vacant (excluded)'}
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums font-medium">
                    {formatMoney(0)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {previewShares.length === 0 ? (
            <div className="flex items-start gap-2.5 rounded border border-outline-variant bg-surface-container-low p-3.5 font-body text-label-sm text-on-surface-variant">
              <Users className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                No occupied flats during this period. The full{' '}
                <strong className="font-mono tabular-nums text-on-surface">
                  {formatMoney(amountPaise)}
                </strong>{' '}
                will be recorded as owner absorbed.
              </span>
            </div>
          ) : (
            <div className="divide-y divide-outline-variant overflow-hidden rounded border border-outline-variant bg-surface-container-lowest">
              {previewShares.map((share) => (
                <div
                  key={share.unit_id}
                  className="flex items-center justify-between gap-3 px-3.5 py-3"
                >
                  <div className="min-w-0">
                    <p className="font-title text-title-md text-on-surface truncate">
                      {share.unit_name}
                      {share.tenant_name ? ` · ${share.tenant_name}` : ''}
                    </p>
                  </div>
                  <MoneyText paise={share.amount_paise} size="sm" />
                </div>
              ))}
              {excludedUnits.map((unit) => (
                <div
                  key={unit.id}
                  className="flex items-center justify-between gap-3 bg-surface-container-low px-3.5 py-2.5 font-body text-label-sm text-on-surface-variant"
                >
                  <span className="truncate">
                    {unit.name} ·{' '}
                    {unit.under_maintenance ? 'Maintenance (excluded)' : 'Vacant (excluded)'}
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums">{formatMoney(0)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {isPreviewFetching && (
        <p className="font-label text-label-sm text-on-surface-variant" aria-live="polite">
          Updating live split preview...
        </p>
      )}
    </div>
  );
}
