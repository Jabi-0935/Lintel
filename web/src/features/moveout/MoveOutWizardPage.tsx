import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Info,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton, Skeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { Stepper, type StepItem } from '@/components/Stepper';
import { StickyActionBar } from '@/components/StickyActionBar';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { Select } from '@/components/ui/Select';
import type { TenancyWithSettlement } from '@/features/deposits/schemas';
import { useTenancyQuery } from '@/features/tenancies/api';
import {
  getTenancyTenantName,
  getTenancyUnitName,
  getTodayIstIso,
} from '@/features/tenancies/schemas';
import { isApiError } from '@/lib/apiClient';
import { formatDate, formatMoney } from '@/lib/format';
import { cn, useIsDesktop } from '@/lib/utils';
import { mapMoveoutApiError, useCommitSettlementMutation, useSettlementPreviewQuery } from './api';
import {
  LAST_PERIOD_MODES,
  REFUND_MODES,
  REFUND_MODE_LABELS,
  generateSettlementIdempotencyKey,
  getMaxMoveOutDateIso,
  type DeductionDraftRow,
  type LastPeriodMode,
  type PaymentMode,
  type SettlementDeductionInput,
  type SettlementPreviewRequest,
} from './schemas';

const WIZARD_STEPS: StepItem[] = [
  { id: 'moveout', label: 'Move-out' },
  { id: 'dues', label: 'Dues' },
  { id: 'deductions', label: 'Deductions' },
  { id: 'refund', label: 'Refund' },
];

const REFUND_MODE_OPTIONS = REFUND_MODES.map((m) => ({
  value: m,
  label: REFUND_MODE_LABELS[m],
}));

const MODE_DESCRIPTIONS: Record<LastPeriodMode, { title: string; subtitle: string }> = {
  prorated: {
    title: 'Prorated up to move-out date',
    subtitle: 'Adjusts the final rent charge proportionally for occupied days',
  },
  full: {
    title: 'Full month',
    subtitle: 'Keeps the full monthly rent charge for the final billing period',
  },
  none: {
    title: 'None (cancel last charge)',
    subtitle: 'Cancels the final billing period rent charge',
  },
};

export function MoveOutWizardPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const tenancyQuery = useTenancyQuery(id);
  const tenancy: TenancyWithSettlement | undefined = tenancyQuery.data;
  const commitMutation = useCommitSettlementMutation(id ?? '');

  const todayIso = getTodayIstIso();
  const maxEndDateIso = getMaxMoveOutDateIso();

  const [step, setStep] = useState(0);
  const [endDate, setEndDate] = useState(todayIso);
  const [lastPeriodMode, setLastPeriodMode] = useState<LastPeriodMode>('prorated');
  const [applyDuesFromDeposit, setApplyDuesFromDeposit] = useState(true);
  const [deductionRows, setDeductionRows] = useState<DeductionDraftRow[]>([]);
  const [refundedOn, setRefundedOn] = useState(todayIso);
  const [refundMode, setRefundMode] = useState<PaymentMode>('bank_transfer');
  const [notes, setNotes] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  const rowSeqRef = useRef(1);
  const idempotencyKeyRef = useRef<string>(generateSettlementIdempotencyKey());
  const initializedRef = useRef(false);

  // Initialize default end_date within [start_date, maxEndDateIso] once tenancy loads
  useEffect(() => {
    if (!tenancy || initializedRef.current) return;
    initializedRef.current = true;
    const initialDate = todayIso < tenancy.start_date ? tenancy.start_date : todayIso;
    setEndDate(initialDate);
    setRefundedOn(initialDate);
  }, [tenancy, todayIso]);

  const dateValidationError = useMemo(() => {
    if (!endDate || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return 'Choose a valid move-out date.';
    }
    if (tenancy && endDate < tenancy.start_date) {
      return `Move-out date cannot be before tenancy start date (${formatDate(tenancy.start_date)}).`;
    }
    if (endDate > maxEndDateIso) {
      return `Move-out date cannot be more than 30 days in the future (max ${formatDate(maxEndDateIso)}).`;
    }
    return null;
  }, [endDate, tenancy, maxEndDateIso]);

  const deductionValidationError = useMemo(() => {
    for (const row of deductionRows) {
      const hasReason = row.reason.trim().length > 0;
      const hasAmt = (row.amount_paise ?? 0) > 0;
      if (hasAmt && !hasReason) {
        return 'Enter a reason for every deduction amount.';
      }
    }
    return null;
  }, [deductionRows]);

  const cleanDeductions: SettlementDeductionInput[] = useMemo(
    () =>
      deductionRows
        .filter((r) => r.reason.trim().length > 0 && (r.amount_paise ?? 0) >= 0)
        .map((r) => ({
          reason: r.reason.trim(),
          amount_paise: r.amount_paise ?? 0,
        })),
    [deductionRows]
  );

  // Debounce deductions + toggle updates before calling POST /settlement/preview
  const [debouncedDeductions, setDebouncedDeductions] = useState<SettlementDeductionInput[]>([]);
  const [debouncedApplyDues, setDebouncedApplyDues] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedDeductions(cleanDeductions);
      setDebouncedApplyDues(applyDuesFromDeposit);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [cleanDeductions, applyDuesFromDeposit]);

  const canQueryPreview = Boolean(
    tenancy && !tenancy.settlement && tenancy.status !== 'ended' && !dateValidationError
  );

  const mainPreviewPayload: SettlementPreviewRequest | null = useMemo(() => {
    if (!canQueryPreview) return null;
    return {
      end_date: endDate,
      last_period_mode: lastPeriodMode,
      deductions: debouncedDeductions,
      apply_dues_from_deposit: debouncedApplyDues,
    };
  }, [canQueryPreview, endDate, lastPeriodMode, debouncedDeductions, debouncedApplyDues]);

  const previewQuery = useSettlementPreviewQuery(id, mainPreviewPayload);

  // Step 1 live mode amounts fetched from POST /settlement/preview (zero client math)
  const proratedOptionQuery = useSettlementPreviewQuery(
    id,
    canQueryPreview && step === 0
      ? {
          end_date: endDate,
          last_period_mode: 'prorated',
          deductions: [],
          apply_dues_from_deposit: applyDuesFromDeposit,
        }
      : null
  );
  const fullOptionQuery = useSettlementPreviewQuery(
    id,
    canQueryPreview && step === 0
      ? {
          end_date: endDate,
          last_period_mode: 'full',
          deductions: [],
          apply_dues_from_deposit: applyDuesFromDeposit,
        }
      : null
  );
  const noneOptionQuery = useSettlementPreviewQuery(
    id,
    canQueryPreview && step === 0
      ? {
          end_date: endDate,
          last_period_mode: 'none',
          deductions: [],
          apply_dues_from_deposit: applyDuesFromDeposit,
        }
      : null
  );

  const modePreviewMap: Record<LastPeriodMode, typeof proratedOptionQuery> = {
    prorated: proratedOptionQuery,
    full: fullOptionQuery,
    none: noneOptionQuery,
  };

  // Refresh idempotency key whenever commit inputs change
  const commitSignature = JSON.stringify({
    endDate,
    lastPeriodMode,
    cleanDeductions,
    applyDuesFromDeposit,
    refundedOn,
    refundMode,
    notes,
  });

  useEffect(() => {
    idempotencyKeyRef.current = generateSettlementIdempotencyKey();
  }, [commitSignature]);

  const handleAddDeduction = () => {
    rowSeqRef.current += 1;
    setDeductionRows((prev) => [
      ...prev,
      { id: `ded_${rowSeqRef.current}`, reason: '', amount_paise: null },
    ]);
  };

  const handleRemoveDeduction = (rowId: string) => {
    setDeductionRows((prev) => prev.filter((r) => r.id !== rowId));
  };

  const handleCommit = async () => {
    if (!id || !tenancy) return;
    setSubmitError(null);
    try {
      await commitMutation.mutateAsync({
        payload: {
          end_date: endDate,
          last_period_mode: lastPeriodMode,
          deductions: cleanDeductions,
          apply_dues_from_deposit: applyDuesFromDeposit,
          refunded_on: refundedOn || endDate,
          mode: refundMode,
          notes: notes.trim() || null,
        },
        idempotencyKey: idempotencyKeyRef.current,
      });

      toast({
        title: 'Move-out settlement completed',
        description: `${getTenancyUnitName(tenancy)} is now vacant.`,
        tone: 'success',
      });
      void navigate(`/tenancies/${id}/settlement`, { replace: true });
    } catch (err) {
      setSubmitError(mapMoveoutApiError(err).message);
    }
  };

  if (tenancyQuery.isPending) {
    return (
      <>
        <PageHeader
          title="Move-out Settlement"
          leading={
            <Link
              to={id ? `/tenancies/${id}` : '/properties'}
              aria-label="Back to tenancy"
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[820px] px-4 py-4 lg:px-7 lg:py-6">
          <PageSkeleton />
        </div>
      </>
    );
  }

  if (tenancyQuery.isError || !tenancy) {
    return (
      <>
        <PageHeader
          title="Move-out Settlement"
          leading={
            <Link
              to={id ? `/tenancies/${id}` : '/properties'}
              aria-label="Back"
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[820px] px-4 py-4 lg:px-7 lg:py-6">
          <ErrorState
            title="Could not load tenancy"
            message={
              isApiError(tenancyQuery.error)
                ? tenancyQuery.error.message
                : 'Tenancy not found or unavailable.'
            }
            requestId={isApiError(tenancyQuery.error) ? tenancyQuery.error.requestId : undefined}
            onRetry={() => {
              void tenancyQuery.refetch();
            }}
          />
        </div>
      </>
    );
  }

  const unitLabel = getTenancyUnitName(tenancy);
  const tenantLabel = getTenancyTenantName(tenancy);
  const isSettled = Boolean(tenancy.settlement);
  const isEnded = tenancy.status === 'ended';

  if (isSettled || isEnded) {
    return (
      <>
        <PageHeader
          title="Move-out Settlement"
          subtitle={`${unitLabel} · ${tenantLabel}`}
          leading={
            <Link
              to={`/tenancies/${tenancy.id}`}
              aria-label="Back to tenancy"
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[680px] px-gutter-md py-gutter-lg lg:px-page-margin">
          <Card className="space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container-low text-on-surface-variant">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-headline text-title-lg text-on-surface">
                    {isSettled ? 'Tenancy Already Settled' : 'Tenancy Ended'}
                  </h2>
                  <StatusChip status="vacant" label="Read-only" />
                </div>
                <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
                  {isSettled
                    ? `This move-out settlement for ${unitLabel} (${tenantLabel}) was completed on ${formatDate(tenancy.settlement?.settled_at)}. Deposit and ledger records are read-only.`
                    : `This tenancy ended on ${formatDate(tenancy.end_date)} and can no longer be settled.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {isSettled && (
                <Link
                  to={`/tenancies/${tenancy.id}/settlement`}
                  className="inline-flex min-h-[44px] items-center justify-center rounded bg-primary px-4 py-2 font-label text-label-lg text-on-primary transition-colors duration-state-change ease-state-change hover:bg-primary-container"
                >
                  View Settlement Summary
                </Link>
              )}
              <Link
                to={`/tenancies/${tenancy.id}`}
                className="inline-flex min-h-[44px] items-center justify-center rounded border border-outline-variant bg-surface-container-lowest px-4 py-2 font-label text-label-lg text-on-surface transition-colors duration-state-change ease-state-change hover:bg-surface-container-low"
              >
                Back to Tenancy
              </Link>
            </div>
          </Card>
        </div>
      </>
    );
  }

  const preview = previewQuery.data;
  const warnings = preview?.warnings ?? [];
  const deductionsExceedDeposit =
    warnings.includes('deductions_exceed_deposit') ||
    (preview ? preview.deductions_total_paise > preview.deposit_received_paise : false);
  const depositInsufficientForDues =
    warnings.includes('remaining_dues_outstanding') ||
    (preview ? preview.remaining_dues_paise > 0 : false);

  const canAdvanceStep0 = !dateValidationError && Boolean(preview) && !previewQuery.isError;
  const canAdvanceStep1 = Boolean(preview) && !previewQuery.isError;
  const canAdvanceStep2 =
    !deductionValidationError &&
    !deductionsExceedDeposit &&
    Boolean(preview) &&
    !previewQuery.isFetching &&
    !previewQuery.isError;

  const nextAction = () => {
    if (step === 0 && canAdvanceStep0) setStep(1);
    else if (step === 1 && canAdvanceStep1) setStep(2);
    else if (step === 2 && canAdvanceStep2) setStep(3);
  };

  const prevAction = () => {
    if (step > 0) setStep((s) => s - 1);
  };

  return (
    <>
      <PageHeader
        title="Move-out Settlement"
        subtitle={`Step ${step + 1} of 4 · ${unitLabel} · ${tenantLabel}`}
        leading={
          <Link
            to={`/tenancies/${tenancy.id}`}
            aria-label="Back to tenancy"
            className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
      />

      <div className="mx-auto max-w-[820px] space-y-5 px-4 py-4 pb-32 lg:px-7 lg:py-6 lg:pb-10">
        <Stepper steps={WIZARD_STEPS} currentStep={step} />

        {previewQuery.isError && !dateValidationError && (
          <ErrorState
            title="Could not load settlement preview"
            message={mapMoveoutApiError(previewQuery.error).message}
            onRetry={() => {
              void previewQuery.refetch();
            }}
          />
        )}

        {/* STEP 1: Move-out Date & Last Period Adjustment */}
        {step === 0 && (
          <Card className="space-y-5">
            <div>
              <h2 className="font-headline text-title-lg text-on-surface">
                Step 1 of 4 · Move-out Date & Last Rent
              </h2>
              <p className="font-body text-label-sm text-on-surface-variant">
                Choose the actual move-out date and how the final billing period rent is treated.
              </p>
            </div>

            <DatePicker
              label="Actual move-out date"
              value={endDate}
              min={tenancy.start_date}
              max={maxEndDateIso}
              error={dateValidationError ?? undefined}
              helperText={`Allowed between ${formatDate(tenancy.start_date)} and ${formatDate(maxEndDateIso)} (+30 days).`}
              onChange={(e) => {
                const nextDate = e.target.value;
                setEndDate(nextDate);
                setRefundedOn(nextDate);
              }}
            />

            <fieldset className="space-y-2.5">
              <legend className="font-label text-label-lg text-on-surface">
                Last rent period adjustment
              </legend>
              <div className="space-y-2.5" role="radiogroup" aria-label="Last rent period mode">
                {LAST_PERIOD_MODES.map((mode) => {
                  const selected = lastPeriodMode === mode;
                  const modeQuery = modePreviewMap[mode];
                  const modeAdj = modeQuery.data?.last_period_adjustment;

                  return (
                    <label
                      key={mode}
                      className={cn(
                        'flex items-center justify-between gap-3 rounded border p-3.5 cursor-pointer transition-colors duration-state-change ease-state-change min-h-[60px]',
                        selected
                          ? 'border-primary bg-surface-container-low ring-1 ring-primary'
                          : 'border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low/60'
                      )}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <input
                          type="radio"
                          name="last_period_mode"
                          value={mode}
                          checked={selected}
                          onChange={() => setLastPeriodMode(mode)}
                          className="mt-1 h-4 w-4 accent-primary shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-title text-title-md text-on-surface">
                            {MODE_DESCRIPTIONS[mode].title}
                          </p>
                          <p className="mt-0.5 font-body text-label-sm text-on-surface-variant">
                            {MODE_DESCRIPTIONS[mode].subtitle}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        {modeQuery.isPending ? (
                          <Skeleton className="h-5 w-16" />
                        ) : modeAdj ? (
                          <MoneyText
                            paise={modeAdj.adjusted_amount_paise}
                            size="sm"
                            className="font-bold"
                          />
                        ) : (
                          <span className="font-mono text-mono-sm text-on-surface-variant">—</span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {preview && preview.last_period_adjustment.charge_id && (
              <div className="rounded border border-outline-variant bg-surface-container-low p-3 font-body text-label-sm text-on-surface-variant">
                {preview.last_period_adjustment.will_cancel ? (
                  <span>
                    Final rent charge of{' '}
                    <strong className="font-mono tabular-nums text-on-surface">
                      {formatMoney(preview.last_period_adjustment.original_amount_paise)}
                    </strong>{' '}
                    will be cancelled on settlement.
                  </span>
                ) : preview.last_period_adjustment.delta_paise !== 0 ? (
                  <span>
                    Final rent charge adjusts from{' '}
                    <strong className="font-mono tabular-nums text-on-surface">
                      {formatMoney(preview.last_period_adjustment.original_amount_paise)}
                    </strong>{' '}
                    to{' '}
                    <strong className="font-mono tabular-nums text-on-surface">
                      {formatMoney(preview.last_period_adjustment.adjusted_amount_paise)}
                    </strong>
                    .
                  </span>
                ) : (
                  <span>
                    Final rent charge remains{' '}
                    <strong className="font-mono tabular-nums text-on-surface">
                      {formatMoney(preview.last_period_adjustment.adjusted_amount_paise)}
                    </strong>
                    .
                  </span>
                )}
              </div>
            )}

            {isDesktop && (
              <div className="flex justify-end border-t border-outline-variant pt-4">
                <Button
                  type="button"
                  disabled={!canAdvanceStep0}
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                  onClick={nextAction}
                >
                  Next: Review Dues
                </Button>
              </div>
            )}
          </Card>
        )}

        {/* STEP 2: Dues & Credit Summary */}
        {step === 1 && (
          <Card className="space-y-4">
            <div>
              <h2 className="font-headline text-title-lg text-on-surface">
                Step 2 of 4 · Dues & Credit Summary
              </h2>
              <p className="font-body text-label-sm text-on-surface-variant">
                Live balance after applying your Step 1 last-period rent choice.
              </p>
            </div>

            {previewQuery.isPending || !preview ? (
              <PageSkeleton />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
                  <div className="rounded border border-outline-variant bg-surface-container-low p-gutter-md">
                    <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Outstanding Dues After Adjustment
                    </p>
                    <div className="mt-1.5">
                      <MoneyText
                        paise={preview.outstanding_paise}
                        size="lg"
                        tone={preview.outstanding_paise > 0 ? 'danger' : 'positive'}
                      />
                    </div>
                    <p className="mt-1 font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      Before adjustment: {formatMoney(preview.outstanding_before_adjustment_paise)}
                    </p>
                  </div>

                  <div className="rounded border border-outline-variant bg-surface-container-low p-gutter-md">
                    <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Security Deposit Held
                    </p>
                    <div className="mt-1.5">
                      <MoneyText paise={preview.deposit_received_paise} size="lg" />
                    </div>
                    <p className="mt-1 font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      Expected: {formatMoney(preview.deposit_expected_paise)}
                    </p>
                  </div>
                </div>

                {warnings.includes('deposit_not_received') && (
                  <div className="flex items-start gap-2.5 rounded border border-due/30 bg-due-container p-3 font-body text-label-sm text-due-on-container">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Expected deposit of{' '}
                      <span className="font-mono tabular-nums">
                        {formatMoney(preview.deposit_expected_paise)}
                      </span>{' '}
                      is not yet marked as received. Received deposit for refund math is ₹0.
                    </span>
                  </div>
                )}

                {preview.credit_paise > 0 && (
                  <div
                    className="flex items-start gap-2.5 rounded border border-occupied/30 bg-occupied-container p-3.5 font-body text-label-sm text-occupied-on-container"
                    data-testid="credit-balance-note"
                  >
                    <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="space-y-1">
                      <p className="font-label">
                        Advance credit balance:{' '}
                        <span className="font-mono tabular-nums">
                          {formatMoney(preview.credit_paise)}
                        </span>
                      </p>
                      <p className="leading-relaxed">
                        {preview.credit_note ??
                          'Unapplied credit is not automatically refunded from the security deposit and should be handled separately by the owner.'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {isDesktop && (
              <div className="flex items-center justify-between border-t border-outline-variant pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
                  onClick={prevAction}
                >
                  Back: Move-out
                </Button>
                <Button
                  type="button"
                  disabled={!canAdvanceStep1}
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                  onClick={nextAction}
                >
                  Next: Deductions
                </Button>
              </div>
            )}
          </Card>
        )}

        {/* STEP 3: Itemized Deductions & Adjust Dues Toggle */}
        {step === 2 && (
          <Card className="space-y-4">
            <div>
              <h2 className="font-headline text-title-lg text-on-surface">
                Step 3 of 4 · Deductions & Dues Adjustment
              </h2>
              <p className="font-body text-label-sm text-on-surface-variant">
                Add itemized deductions and choose whether to settle unpaid rent/bills from the
                deposit.
              </p>
            </div>

            {/* Toggle: Adjust outstanding dues from deposit */}
            <div className="flex items-center justify-between gap-4 rounded border border-outline-variant bg-surface-container-low p-3.5">
              <div className="min-w-0">
                <p className="font-title text-title-md text-on-surface" id="adjust-dues-label">
                  Adjust outstanding dues from deposit
                </p>
                <p className="mt-0.5 font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  Outstanding after last-period adjustment:{' '}
                  {preview ? formatMoney(preview.outstanding_paise) : '—'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={applyDuesFromDeposit}
                aria-labelledby="adjust-dues-label"
                onClick={() => setApplyDuesFromDeposit((v) => !v)}
                className={cn(
                  'relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                  applyDuesFromDeposit ? 'bg-primary' : 'bg-outline-variant'
                )}
              >
                <span
                  className={cn(
                    'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-surface-container-lowest transition-transform duration-state-change ease-state-change',
                    applyDuesFromDeposit ? 'translate-x-5' : 'translate-x-0.5'
                  )}
                />
              </button>
            </div>

            {/* Itemized Deductions Editor */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-title text-title-md text-on-surface">Itemized Deductions</h3>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={handleAddDeduction}
                >
                  Add deduction
                </Button>
              </div>

              {deductionRows.length === 0 ? (
                <p className="rounded border border-dashed border-outline-variant px-3.5 py-3 font-body text-label-sm text-on-surface-variant">
                  No deductions added. Tap &ldquo;Add deduction&rdquo; for painting, repairs, or
                  cleaning charges.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {deductionRows.map((row, idx) => (
                    <div
                      key={row.id}
                      className="flex flex-col gap-2.5 rounded border border-outline-variant bg-surface-container-lowest p-3 sm:flex-row sm:items-end"
                    >
                      <div className="flex-1 min-w-0">
                        <Input
                          label={`Deduction ${idx + 1} reason`}
                          placeholder="e.g. Painting"
                          value={row.reason}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDeductionRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, reason: val } : r))
                            );
                          }}
                        />
                      </div>
                      <div className="w-full sm:w-40 shrink-0">
                        <MoneyInput
                          label="Amount"
                          valuePaise={row.amount_paise}
                          onChangePaise={(paise) => {
                            setDeductionRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, amount_paise: paise } : r))
                            );
                          }}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove deduction ${idx + 1}`}
                        onClick={() => handleRemoveDeduction(row.id)}
                        className="h-11 w-11 p-0 text-overdue hover:bg-overdue-container self-end shrink-0"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {deductionValidationError && (
                <p role="alert" className="font-body text-label-sm font-medium text-overdue">
                  {deductionValidationError}
                </p>
              )}
            </div>

            {/* Deductions exceed deposit error (settlement_invalid) */}
            {deductionsExceedDeposit && preview && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded border border-overdue/30 bg-overdue-container p-3.5 font-body text-label-sm text-overdue-on-container"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-label">
                    Deductions exceed received deposit (settlement_invalid)
                  </p>
                  <p className="mt-0.5 leading-relaxed">
                    Total deductions (
                    <span className="font-mono tabular-nums">
                      {formatMoney(preview.deductions_total_paise)}
                    </span>
                    ) cannot exceed deposit received (
                    <span className="font-mono tabular-nums">
                      {formatMoney(preview.deposit_received_paise)}
                    </span>
                    ). Reduce deductions or add extra charges in the ledger instead.
                  </p>
                </div>
              </div>
            )}

            {/* Deposit < Dues + Deductions warning */}
            {!deductionsExceedDeposit && depositInsufficientForDues && preview && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded border border-due/30 bg-due-container p-3.5 font-body text-label-sm text-due-on-container"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-label">Deposit is less than total dues & deductions</p>
                  <p className="mt-0.5 leading-relaxed">
                    Net refund will be <strong className="font-mono">₹0</strong> and{' '}
                    <strong className="font-mono tabular-nums">
                      {formatMoney(preview.remaining_dues_paise)}
                    </strong>{' '}
                    in remaining unpaid dues will stay clearly flagged on the ended ledger.
                  </p>
                </div>
              </div>
            )}

            {/* Live Projected Refund */}
            <div className="flex items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-low px-4 py-3">
              <div>
                <p className="font-label text-label-sm text-on-surface-variant">Projected Refund</p>
                {preview && preview.applied_to_dues_paise > 0 && (
                  <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    Includes {formatMoney(preview.applied_to_dues_paise)} applied to dues
                  </p>
                )}
              </div>
              {previewQuery.isFetching || !preview ? (
                <Skeleton className="h-6 w-24" />
              ) : (
                <MoneyText
                  paise={preview.suggested_refund_paise}
                  size="lg"
                  tone={preview.suggested_refund_paise > 0 ? 'positive' : 'default'}
                />
              )}
            </div>

            {isDesktop && (
              <div className="flex items-center justify-between border-t border-outline-variant pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
                  onClick={prevAction}
                >
                  Back: Dues
                </Button>
                <Button
                  type="button"
                  disabled={!canAdvanceStep2}
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                  onClick={nextAction}
                >
                  Next: Review & Refund
                </Button>
              </div>
            )}
          </Card>
        )}

        {/* STEP 4: Review & Commit */}
        {step === 3 && preview && (
          <div className="space-y-4">
            <Card className="space-y-2 text-center py-6">
              <p className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                Net Deposit Refund to Tenant
              </p>
              <div>
                <MoneyText
                  paise={preview.suggested_refund_paise}
                  size="hero"
                  tone={preview.suggested_refund_paise > 0 ? 'positive' : 'default'}
                />
              </div>
              <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {formatMoney(preview.deposit_received_paise)} deposit −{' '}
                {formatMoney(preview.applied_to_dues_paise)} dues −{' '}
                {formatMoney(preview.deductions_total_paise)} deductions
              </p>
            </Card>

            {preview.remaining_dues_paise > 0 && (
              <div className="flex items-start gap-2.5 rounded border border-due/30 bg-due-container p-3.5 font-body text-label-sm text-due-on-container">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Remaining unpaid dues of{' '}
                  <strong className="font-mono tabular-nums">
                    {formatMoney(preview.remaining_dues_paise)}
                  </strong>{' '}
                  exceed the deposit and will remain outstanding on the ledger.
                </span>
              </div>
            )}

            {preview.credit_paise > 0 && (
              <div className="flex items-start gap-2.5 rounded border border-occupied/30 bg-occupied-container p-3.5 font-body text-label-sm text-occupied-on-container">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {preview.credit_note ??
                    `Unapplied credit of ${formatMoney(preview.credit_paise)} should be refunded separately by the owner.`}
                </span>
              </div>
            )}

            <Card className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Select
                  label="Refund mode"
                  value={refundMode}
                  onChange={(val) => setRefundMode(val as PaymentMode)}
                  options={REFUND_MODE_OPTIONS}
                />
                <DatePicker
                  label="Refund date"
                  value={refundedOn}
                  onChange={(e) => setRefundedOn(e.target.value)}
                />
              </div>

              <Input
                label="Settlement notes (optional)"
                placeholder="e.g. Refund sent via NEFT, keys handed over"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />

              <div
                role="note"
                className="flex items-start gap-2.5 rounded border border-overdue/30 bg-overdue-container p-3.5 font-body text-label-sm text-overdue-on-container"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p className="leading-relaxed">
                  <strong>Final settlement:</strong> Confirming ends the tenancy on{' '}
                  <strong className="font-mono tabular-nums">{formatDate(endDate)}</strong>, marks{' '}
                  <strong>{unitLabel}</strong> vacant, and locks this deposit and ledger read-only.
                  This action cannot be undone.
                </p>
              </div>

              {submitError && (
                <div
                  role="alert"
                  className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm font-medium text-overdue-on-container"
                >
                  {submitError}
                </div>
              )}

              {isDesktop && (
                <div className="flex items-center justify-between border-t border-outline-variant pt-4">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={commitMutation.isPending}
                    leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
                    onClick={prevAction}
                  >
                    Back: Deductions
                  </Button>
                  <Button
                    type="button"
                    loading={commitMutation.isPending}
                    disabled={!isOnline}
                    leftIcon={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                    onClick={() => void handleCommit()}
                  >
                    Complete Move-out · {formatMoney(preview.suggested_refund_paise)}
                  </Button>
                </div>
              )}
            </Card>
          </div>
        )}
      </div>

      {/* Mobile Sticky Wizard Action Bar */}
      {!isDesktop && (
        <StickyActionBar>
          {step > 0 && (
            <Button
              type="button"
              variant="secondary"
              disabled={commitMutation.isPending}
              onClick={prevAction}
            >
              Back
            </Button>
          )}
          {step < 3 ? (
            <Button
              type="button"
              className="flex-1"
              disabled={
                (step === 0 && !canAdvanceStep0) ||
                (step === 1 && !canAdvanceStep1) ||
                (step === 2 && !canAdvanceStep2)
              }
              onClick={nextAction}
            >
              {step === 0
                ? 'Next: Review Dues'
                : step === 1
                  ? 'Next: Deductions'
                  : 'Next: Review & Refund'}
            </Button>
          ) : (
            <Button
              type="button"
              className="flex-1"
              loading={commitMutation.isPending}
              disabled={!isOnline || !preview}
              onClick={() => void handleCommit()}
            >
              Complete Move-out · {preview ? formatMoney(preview.suggested_refund_paise) : ''}
            </Button>
          )}
        </StickyActionBar>
      )}
    </>
  );
}
