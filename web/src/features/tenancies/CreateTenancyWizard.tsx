import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarClock,
  Check,
  Info,
  Plus,
  Sparkles,
  UserPlus,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton, Skeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { Stepper, type StepItem } from '@/components/Stepper';
import { useToast } from '@/components/Toast';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { SearchInput } from '@/components/ui/SearchInput';
import { Select } from '@/components/ui/Select';
import { useInfinitePropertiesQuery } from '@/features/properties/api';
import { TenantFormSheet } from '@/features/tenants/TenantFormSheet';
import { useInfiniteTenantsQuery } from '@/features/tenants/api';
import type { TenantOut } from '@/features/tenants/schemas';
import { useInfiniteUnitsQuery } from '@/features/units/api';
import type { UnitOut } from '@/features/units/schemas';
import { isApiError } from '@/lib/apiClient';
import { formatDate } from '@/lib/format';
import { cn, useIsDesktop } from '@/lib/utils';
import {
  mapTenancyApiError,
  useCreateTenancyMutation,
  useTenanciesListQuery,
  useTenancyPreviewQuery,
} from './api';
import {
  formatOrdinalDay,
  getTenancyUnitName,
  getTodayIstIso,
  type FirstPeriodMode,
  type TenancyOut,
} from './schemas';

export const CREATE_TENANCY_DRAFT_KEY = 'house.createTenancyDraft.v1';

const WIZARD_STEPS: StepItem[] = [
  { id: 'flat', label: 'Flat' },
  { id: 'tenant', label: 'Tenant' },
  { id: 'terms', label: 'Rent terms' },
  { id: 'review', label: 'Deposit & Review' },
];

const BILLING_DAY_OPTIONS = Array.from({ length: 28 }, (_, i) => {
  const day = i + 1;
  return {
    value: String(day),
    label: `${formatOrdinalDay(day)} of month`,
  };
});

interface WizardDraft {
  step: number;
  unitId: string;
  tenantId: string;
  agreedRentPaise: number | null;
  rentTouched: boolean;
  startDate: string;
  billingDay: number;
  graceDays: number;
  firstPeriodMode: FirstPeriodMode;
  agreementEndDate: string;
  depositPaise: number | null;
  notes: string;
}

function getInitialDraft(
  preselectedUnitId?: string | null,
  preselectedTenantId?: string | null
): WizardDraft {
  const today = getTodayIstIso();
  const base: WizardDraft = {
    step: 0,
    unitId: preselectedUnitId ?? '',
    tenantId: preselectedTenantId ?? '',
    agreedRentPaise: null,
    rentTouched: false,
    startDate: today,
    billingDay:
      Number.parseInt(today.slice(8, 10), 10) <= 28 ? Number.parseInt(today.slice(8, 10), 10) : 1,
    graceDays: 5,
    firstPeriodMode: 'prorated',
    agreementEndDate: '',
    depositPaise: null,
    notes: '',
  };

  if (typeof window === 'undefined') return base;
  try {
    const raw = window.sessionStorage.getItem(CREATE_TENANCY_DRAFT_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<WizardDraft>;
    return {
      ...base,
      ...parsed,
      unitId: preselectedUnitId || parsed.unitId || '',
      tenantId: preselectedTenantId || parsed.tenantId || '',
      step:
        typeof parsed.step === 'number' && parsed.step >= 0 && parsed.step <= 3 ? parsed.step : 0,
    };
  } catch {
    return base;
  }
}

function getUnitDisabledReason(unit: UnitOut): string | null {
  if (unit.archived_at) return 'Archived flat';
  if (unit.occupancy === 'occupied') {
    return unit.current_tenancy?.tenant_name
      ? `Occupied by ${unit.current_tenancy.tenant_name}`
      : 'Already occupied';
  }
  if (unit.occupancy === 'maintenance' || unit.under_maintenance) {
    return 'Under maintenance';
  }
  return null;
}

export function CreateTenancyWizard() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const urlUnitId = searchParams.get('unitId');
  const urlTenantId = searchParams.get('tenantId');

  const [draft, setDraft] = useState<WizardDraft>(() => getInitialDraft(urlUnitId, urlTenantId));
  const [unitSearch, setUnitSearch] = useState('');
  const [tenantSearch, setTenantSearch] = useState('');
  const [addTenantOpen, setAddTenantOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(CREATE_TENANCY_DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // Ignore storage quota errors
    }
  }, [draft]);

  const propertiesQuery = useInfinitePropertiesQuery({ limit: 100 });
  const unitsQuery = useInfiniteUnitsQuery({ limit: 100 });
  const tenantsQuery = useInfiniteTenantsQuery({ limit: 100 });
  const activeTenanciesQuery = useTenanciesListQuery({ status: 'active', limit: 100 });
  const createMutation = useCreateTenancyMutation();

  const propertyNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const prop of propertiesQuery.data?.pages.flatMap((p) => p.items) ?? []) {
      map.set(prop.id, prop.name);
    }
    return map;
  }, [propertiesQuery.data]);

  const allUnits = useMemo(
    () => unitsQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [unitsQuery.data]
  );
  const allTenants = useMemo(
    () => tenantsQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [tenantsQuery.data]
  );

  const selectedUnit = useMemo(
    () => allUnits.find((u) => u.id === draft.unitId) ?? null,
    [allUnits, draft.unitId]
  );
  const selectedTenant = useMemo(
    () => allTenants.find((t) => t.id === draft.tenantId) ?? null,
    [allTenants, draft.tenantId]
  );

  // Prefill listed rent from unit when unit is selected and user hasn't edited rent manually
  useEffect(() => {
    if (selectedUnit && !draft.rentTouched) {
      setDraft((prev) =>
        prev.agreedRentPaise === selectedUnit.listed_rent_paise
          ? prev
          : { ...prev, agreedRentPaise: selectedUnit.listed_rent_paise }
      );
    }
  }, [selectedUnit, draft.rentTouched]);

  const activeTenanciesByTenant = useMemo(() => {
    const map = new Map<string, TenancyOut[]>();
    for (const ten of activeTenanciesQuery.data?.items ?? []) {
      const list = map.get(ten.tenant_id) ?? [];
      list.push(ten);
      map.set(ten.tenant_id, list);
    }
    return map;
  }, [activeTenanciesQuery.data?.items]);

  const filteredUnits = useMemo(() => {
    const q = unitSearch.trim().toLowerCase();
    if (!q) return allUnits;
    return allUnits.filter((u) => {
      const propName = propertyNameById.get(u.property_id)?.toLowerCase() ?? '';
      return (
        u.name.toLowerCase().includes(q) ||
        propName.includes(q) ||
        (u.bhk?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [allUnits, unitSearch, propertyNameById]);

  const filteredTenants = useMemo(() => {
    const q = tenantSearch.trim().toLowerCase();
    if (!q) return allTenants;
    return allTenants.filter(
      (t) => t.full_name.toLowerCase().includes(q) || t.phone.toLowerCase().includes(q)
    );
  }, [allTenants, tenantSearch]);

  const previewPayload = useMemo(() => {
    if (
      !draft.startDate ||
      !/^\d{4}-\d{2}-\d{2}$/.test(draft.startDate) ||
      draft.billingDay < 1 ||
      draft.billingDay > 28 ||
      !draft.agreedRentPaise ||
      draft.agreedRentPaise <= 0
    ) {
      return null;
    }
    return {
      start_date: draft.startDate,
      billing_day: draft.billingDay,
      first_period_mode: draft.firstPeriodMode,
      rent_paise: draft.agreedRentPaise,
    };
  }, [draft.startDate, draft.billingDay, draft.firstPeriodMode, draft.agreedRentPaise]);

  const previewQuery = useTenancyPreviewQuery(previewPayload);
  const fullPreviewQuery = useTenancyPreviewQuery(
    previewPayload ? { ...previewPayload, first_period_mode: 'full' } : null
  );
  const proratedPreviewQuery = useTenancyPreviewQuery(
    previewPayload ? { ...previewPayload, first_period_mode: 'prorated' } : null
  );

  const canAdvanceStep0 = Boolean(selectedUnit && !getUnitDisabledReason(selectedUnit));
  const canAdvanceStep1 = Boolean(selectedTenant);
  const canAdvanceStep2 = Boolean(
    draft.agreedRentPaise &&
    draft.agreedRentPaise > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(draft.startDate) &&
    draft.billingDay >= 1 &&
    draft.billingDay <= 28 &&
    draft.graceDays >= 0
  );

  const handleSelectUnit = (unit: UnitOut) => {
    if (getUnitDisabledReason(unit)) return;
    setSubmitError(null);
    setDraft((prev) => ({
      ...prev,
      unitId: unit.id,
      agreedRentPaise: prev.rentTouched ? prev.agreedRentPaise : unit.listed_rent_paise,
    }));
  };

  const handleSelectTenant = (tenant: TenantOut) => {
    setSubmitError(null);
    setDraft((prev) => ({ ...prev, tenantId: tenant.id }));
  };

  const handleCreate = async () => {
    if (!selectedUnit || !selectedTenant || !draft.agreedRentPaise) return;
    setSubmitError(null);
    try {
      const created = await createMutation.mutateAsync({
        unit_id: selectedUnit.id,
        tenant_id: selectedTenant.id,
        start_date: draft.startDate,
        agreed_rent_paise: draft.agreedRentPaise,
        billing_day: draft.billingDay,
        grace_days: draft.graceDays,
        first_period_mode: draft.firstPeriodMode,
        agreement_end_date: draft.agreementEndDate.trim() || null,
        deposit_amount_paise:
          draft.depositPaise && draft.depositPaise > 0 ? draft.depositPaise : null,
        notes: draft.notes.trim() || null,
      });

      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(CREATE_TENANCY_DRAFT_KEY);
      }
      toast({
        title: 'Tenancy created',
        description: `${selectedTenant.full_name} · ${selectedUnit.name}`,
        tone: 'success',
      });
      void navigate(`/tenancies/${created.id}`, { replace: true });
    } catch (err) {
      setSubmitError(mapTenancyApiError(err).message);
    }
  };

  const backHref = selectedUnit ? `/units/${selectedUnit.id}` : '/properties';
  const selectedPropertyName = selectedUnit
    ? (propertyNameById.get(selectedUnit.property_id) ?? 'Property')
    : null;
  const headerSubtitle = selectedUnit
    ? `${selectedPropertyName ?? 'Property'} · ${selectedUnit.name}`
    : 'Step-by-step tenancy setup with live period preview';

  return (
    <>
      <PageHeader
        title={isDesktop ? 'Create Tenancy' : 'New Tenancy'}
        subtitle={headerSubtitle}
        leading={
          <Link
            to={backHref}
            aria-label="Back"
            className="flex h-10 w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (typeof window !== 'undefined') {
                window.sessionStorage.removeItem(CREATE_TENANCY_DRAFT_KEY);
              }
              setDraft(getInitialDraft(urlUnitId, urlTenantId));
              setSubmitError(null);
            }}
          >
            Reset draft
          </Button>
        }
      />

      <div className="mx-auto max-w-[840px] space-y-5 px-gutter-md py-gutter-md pb-24 lg:px-page-margin lg:py-gutter-lg">
        <Stepper steps={WIZARD_STEPS} currentStep={draft.step} />

        {submitError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded border border-error/30 bg-error-container p-3.5 font-body text-body-md text-on-error-container"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Could not create tenancy</p>
              <p className="mt-0.5 text-label-sm leading-relaxed">{submitError}</p>
            </div>
          </div>
        )}

        {/* STEP 1: Choose Flat */}
        {draft.step === 0 && (
          <Card className="space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-headline text-title-lg text-on-surface">
                  Step 1 of 4 · Choose Flat
                </h2>
                <p className="font-body text-label-sm text-on-surface-variant">
                  Only vacant flats can be assigned. Occupied and maintenance flats show why they
                  are unavailable.
                </p>
              </div>
            </div>

            <SearchInput
              value={unitSearch}
              onChange={setUnitSearch}
              placeholder="Filter flats by name or property..."
              aria-label="Filter flats"
            />

            {unitsQuery.isPending ? (
              <PageSkeleton />
            ) : unitsQuery.isError ? (
              <ErrorState
                title="Could not load flats"
                message={
                  isApiError(unitsQuery.error) ? unitsQuery.error.message : 'Unable to load flats.'
                }
                onRetry={() => {
                  void unitsQuery.refetch();
                }}
              />
            ) : filteredUnits.length === 0 ? (
              <EmptyState
                icon={<Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
                title="No flats found"
                description="Add a flat under Properties before starting a tenancy."
                action={<Button onClick={() => navigate('/properties')}>Go to Properties</Button>}
              />
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {filteredUnits.map((unit) => {
                  const disabledReason = getUnitDisabledReason(unit);
                  const isSelected = draft.unitId === unit.id && !disabledReason;
                  return (
                    <button
                      key={unit.id}
                      type="button"
                      disabled={Boolean(disabledReason)}
                      aria-pressed={isSelected}
                      onClick={() => handleSelectUnit(unit)}
                      className={cn(
                        'flex flex-col justify-between gap-2 rounded border p-3.5 text-left transition-colors duration-state-change ease-state-change',
                        disabledReason
                          ? 'border-outline-variant bg-surface-container-low opacity-65 cursor-not-allowed'
                          : isSelected
                            ? 'border-primary bg-surface-container-low ring-2 ring-primary'
                            : 'border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <div className="min-w-0">
                          <p className="font-title text-body-md font-semibold text-on-surface truncate">
                            {unit.name}
                          </p>
                          <p className="font-body text-label-sm text-on-surface-variant truncate">
                            {propertyNameById.get(unit.property_id) ?? 'Property'}
                            {unit.bhk ? ` · ${unit.bhk}` : ''}
                          </p>
                        </div>
                        <StatusChip status={unit.occupancy} />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-label-sm">
                        <span className="font-mono font-semibold text-on-surface tabular-nums">
                          <MoneyText paise={unit.listed_rent_paise} size="sm" className="text-xs" />
                          /mo
                        </span>
                        {disabledReason ? (
                          <span className="text-overdue font-medium truncate">
                            {disabledReason}
                          </span>
                        ) : isSelected ? (
                          <span className="inline-flex items-center gap-1 font-label font-semibold text-primary">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            Selected
                          </span>
                        ) : (
                          <span className="text-on-surface-variant">Available</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end border-t border-outline-variant pt-4">
              <Button
                disabled={!canAdvanceStep0}
                rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setDraft((prev) => ({ ...prev, step: 1 }))}
              >
                Next: Choose Tenant
              </Button>
            </div>
          </Card>
        )}

        {/* STEP 2: Choose or Inline-Add Tenant */}
        {draft.step === 1 && (
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-headline text-title-lg text-on-surface">
                  Step 2 of 4 · Choose or Add Tenant
                </h2>
                <p className="font-body text-label-sm text-on-surface-variant">
                  One tenant can hold multiple active tenancies across different flats.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={!isOnline}
                leftIcon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setAddTenantOpen(true)}
              >
                Add new tenant
              </Button>
            </div>

            <SearchInput
              value={tenantSearch}
              onChange={setTenantSearch}
              placeholder="Search tenant by name or phone..."
              aria-label="Search tenants"
            />

            {tenantsQuery.isPending ? (
              <PageSkeleton />
            ) : tenantsQuery.isError ? (
              <ErrorState
                title="Could not load tenants"
                message={
                  isApiError(tenantsQuery.error)
                    ? tenantsQuery.error.message
                    : 'Unable to load tenants.'
                }
                onRetry={() => {
                  void tenantsQuery.refetch();
                }}
              />
            ) : filteredTenants.length === 0 ? (
              <EmptyState
                icon={<UserPlus className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
                title="No tenants match"
                description="Add a new offline tenant profile right here without leaving the wizard."
                action={
                  <Button
                    disabled={!isOnline}
                    leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                    onClick={() => setAddTenantOpen(true)}
                  >
                    Add new tenant
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {filteredTenants.map((tenant) => {
                  const isSelected = draft.tenantId === tenant.id;
                  const activeList = activeTenanciesByTenant.get(tenant.id) ?? [];
                  return (
                    <button
                      key={tenant.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleSelectTenant(tenant)}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 rounded border p-3 text-left transition-colors duration-state-change ease-state-change',
                        isSelected
                          ? 'border-primary bg-surface-container-low ring-2 ring-primary'
                          : 'border-outline-variant bg-surface-container-lowest hover:bg-surface-container-low'
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar name={tenant.full_name} size="md" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-title text-body-md font-semibold text-on-surface truncate">
                              {tenant.full_name}
                            </span>
                            {activeList.length > 0 && (
                              <Badge tone="primary">
                                Currently in{' '}
                                {activeList.map((t) => getTenancyUnitName(t)).join(', ')}
                              </Badge>
                            )}
                          </div>
                          <p className="mt-0.5 font-body text-label-sm text-on-surface-variant truncate">
                            <span className="font-mono text-mono-sm tabular-nums">
                              {tenant.phone}
                            </span>
                            {tenant.occupation ? ` · ${tenant.occupation}` : ''}
                          </p>
                        </div>
                      </div>
                      {isSelected && (
                        <Check className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-outline-variant pt-4">
              <Button
                variant="secondary"
                leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setDraft((prev) => ({ ...prev, step: 0 }))}
              >
                Back: Flat
              </Button>
              <Button
                disabled={!canAdvanceStep1}
                rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setDraft((prev) => ({ ...prev, step: 2 }))}
              >
                Next: Rent Terms
              </Button>
            </div>
          </Card>
        )}

        {/* STEP 3: Rent Terms & Live Period Preview */}
        {draft.step === 2 && (
          <Card className="space-y-4">
            <div>
              <h2 className="font-headline text-title-lg text-on-surface">
                Step 3 of 4 · Rent Terms &amp; Billing Cycle
              </h2>
              <p className="font-body text-label-sm text-on-surface-variant">
                {selectedUnit?.name ?? 'Flat'} · {selectedTenant?.full_name ?? 'Tenant'}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <MoneyInput
                label="Agreed monthly rent"
                valuePaise={draft.agreedRentPaise}
                onChangePaise={(paise) =>
                  setDraft((prev) => ({ ...prev, agreedRentPaise: paise, rentTouched: true }))
                }
                error={
                  draft.agreedRentPaise !== null && draft.agreedRentPaise <= 0
                    ? 'Rent must be greater than ₹0'
                    : undefined
                }
              />

              <DatePicker
                label="Start / move-in date"
                value={draft.startDate}
                onChange={(e) => setDraft((prev) => ({ ...prev, startDate: e.target.value }))}
              />

              <Select
                label="Billing day (1–28)"
                value={String(draft.billingDay)}
                onChange={(val) =>
                  setDraft((prev) => ({ ...prev, billingDay: Number.parseInt(val, 10) || 1 }))
                }
                options={BILLING_DAY_OPTIONS}
              />

              <Input
                label="Grace days"
                type="number"
                inputMode="numeric"
                min={0}
                max={30}
                value={String(draft.graceDays)}
                onChange={(e) => {
                  const num = Number.parseInt(e.target.value, 10);
                  setDraft((prev) => ({
                    ...prev,
                    graceDays: Number.isNaN(num) ? 0 : Math.max(0, Math.min(30, num)),
                  }));
                }}
                helperText="Days after due date before marking overdue"
              />
            </div>

            {/* First Period Mode Toggle */}
            <div className="space-y-2">
              <p className="font-label text-label-lg font-medium text-on-surface">
                First period{' '}
                {previewQuery.data?.first_period
                  ? `(${formatDate(previewQuery.data.first_period.start, { style: 'short' })} – ${formatDate(previewQuery.data.first_period.end, { style: 'short' })} · ${previewQuery.data.first_period.days} days)`
                  : ''}
              </p>
              <div className="grid grid-cols-2 gap-2 rounded border border-outline-variant bg-surface-container-low p-1">
                {(['full', 'prorated'] as const).map((mode) => {
                  const active = draft.firstPeriodMode === mode;
                  const amount =
                    mode === 'full'
                      ? (fullPreviewQuery.data?.first_charge_paise ?? draft.agreedRentPaise)
                      : proratedPreviewQuery.data?.first_charge_paise;

                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDraft((prev) => ({ ...prev, firstPeriodMode: mode }))}
                      className={cn(
                        'min-h-[44px] rounded px-3 py-2 font-label text-label-lg font-semibold transition-colors duration-state-change ease-state-change',
                        active
                          ? 'bg-primary text-on-primary'
                          : 'text-on-surface-variant hover:text-on-surface'
                      )}
                    >
                      <span>{mode === 'full' ? 'Full' : 'Prorated'}</span>{' '}
                      {typeof amount === 'number' && amount > 0 && (
                        <span
                          className={cn(
                            'text-xs font-medium',
                            active ? 'text-on-primary/85' : 'text-on-surface-variant'
                          )}
                        >
                          (<MoneyText paise={amount} size="sm" className="text-xs" />)
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Server-Computed Period Preview */}
            <div className="rounded border border-primary/25 bg-surface-container-low p-3.5 font-body text-label-sm leading-relaxed">
              <div className="flex items-center gap-2 font-label font-semibold text-primary">
                <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Live period preview</span>
              </div>

              {previewQuery.isPending ? (
                <div className="mt-2 space-y-1.5">
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3.5 w-1/2" />
                </div>
              ) : previewQuery.isError ? (
                <p className="mt-1.5 text-error">
                  Could not compute preview from server. Check date and rent terms.
                </p>
              ) : previewQuery.data ? (
                <div className="mt-1.5 space-y-1 text-on-surface">
                  <p>
                    {previewQuery.data.first_period.is_stub ? 'First stub' : 'First period'}{' '}
                    <strong>
                      {formatDate(previewQuery.data.first_period.start, { style: 'short' })} –{' '}
                      {formatDate(previewQuery.data.first_period.end, { style: 'short' })}
                    </strong>{' '}
                    ({previewQuery.data.first_period.days} days) charges{' '}
                    <MoneyText
                      paise={previewQuery.data.first_charge_paise}
                      size="sm"
                      className="text-xs font-bold"
                    />
                    .
                  </p>
                  <p className="text-on-surface-variant">
                    Your periods will be{' '}
                    <span className="font-mono text-mono-sm font-medium text-on-surface">
                      {previewQuery.data.next_periods
                        .map(
                          (p) =>
                            `${formatDate(p.start, { style: 'short' })}–${formatDate(p.end, { style: 'short' })}`
                        )
                        .join(', ')}
                    </span>
                    .
                  </p>
                </div>
              ) : (
                <p className="mt-1.5 text-on-surface-variant">
                  Enter agreed rent and start date to preview billing periods.
                </p>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-outline-variant pt-4">
              <Button
                variant="secondary"
                leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setDraft((prev) => ({ ...prev, step: 1 }))}
              >
                Back: Tenant
              </Button>
              <Button
                disabled={!canAdvanceStep2}
                rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setDraft((prev) => ({ ...prev, step: 3 }))}
              >
                Next: Deposit & Review
              </Button>
            </div>
          </Card>
        )}

        {/* STEP 4: Optional Deposit, Agreement End & Review */}
        {draft.step === 3 && (
          <Card className="space-y-4">
            <div>
              <h2 className="font-headline text-title-lg text-on-surface">
                Step 4 of 4 · Security Deposit &amp; Review
              </h2>
              <p className="font-body text-label-sm text-on-surface-variant">
                Optional deposit expectation and agreement end date.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <MoneyInput
                label="Expected security deposit (optional)"
                valuePaise={draft.depositPaise}
                onChangePaise={(paise) => setDraft((prev) => ({ ...prev, depositPaise: paise }))}
                helperText="Actual receipt & settlement are recorded on the tenancy page."
              />
              <DatePicker
                label="Agreement end date (optional)"
                value={draft.agreementEndDate}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, agreementEndDate: e.target.value }))
                }
                helperText="Reminder only; does not auto-evict."
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="tenancy-notes"
                className="font-label text-label-lg font-medium text-on-surface"
              >
                Notes (optional)
              </label>
              <textarea
                id="tenancy-notes"
                rows={2}
                value={draft.notes}
                onChange={(e) => setDraft((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="e.g. 11-month agreement, parking included..."
                className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 font-body text-base sm:text-sm text-on-surface placeholder:text-outline focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25"
              />
            </div>

            {/* Review Summary */}
            <div className="rounded border border-outline-variant bg-surface-container-low p-4 space-y-2.5 font-body text-body-md">
              <div className="flex items-center gap-2 font-headline text-title-md text-on-surface">
                <CalendarClock className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Tenancy Summary</span>
              </div>
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-label-sm">
                <div>
                  <dt className="text-on-surface-variant">Flat</dt>
                  <dd className="font-title font-semibold text-on-surface">
                    {selectedUnit
                      ? `${propertyNameById.get(selectedUnit.property_id) ?? 'Property'} · ${selectedUnit.name}`
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-on-surface-variant">Tenant</dt>
                  <dd className="font-title font-semibold text-on-surface">
                    {selectedTenant?.full_name} ({selectedTenant?.phone})
                  </dd>
                </div>
                <div>
                  <dt className="text-on-surface-variant">Monthly rent</dt>
                  <dd className="font-semibold text-on-surface">
                    {draft.agreedRentPaise ? (
                      <MoneyText paise={draft.agreedRentPaise} size="sm" className="text-xs" />
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-on-surface-variant">Billing cycle</dt>
                  <dd className="font-title font-semibold text-on-surface">
                    {formatOrdinalDay(draft.billingDay)} of month · {draft.graceDays}d grace
                  </dd>
                </div>
                <div>
                  <dt className="text-on-surface-variant">Move-in &amp; First charge</dt>
                  <dd className="font-title font-semibold text-on-surface">
                    {formatDate(draft.startDate)} ·{' '}
                    {previewQuery.data ? (
                      <MoneyText
                        paise={previewQuery.data.first_charge_paise}
                        size="sm"
                        className="text-xs"
                      />
                    ) : (
                      draft.firstPeriodMode
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-on-surface-variant">Expected deposit</dt>
                  <dd className="font-semibold text-on-surface">
                    {draft.depositPaise && draft.depositPaise > 0 ? (
                      <MoneyText paise={draft.depositPaise} size="sm" className="text-xs" />
                    ) : (
                      'None specified'
                    )}
                  </dd>
                </div>
              </dl>
              <p className="flex items-center gap-1.5 text-[11px] text-on-surface-variant pt-1.5 border-t border-outline-variant">
                <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Draft is saved automatically in this browser tab while you complete setup.
              </p>
            </div>

            <div className="flex items-center justify-between border-t border-outline-variant pt-4">
              <Button
                variant="secondary"
                disabled={createMutation.isPending}
                leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setDraft((prev) => ({ ...prev, step: 2 }))}
              >
                Back: Rent Terms
              </Button>
              <Button
                loading={createMutation.isPending}
                disabled={!isOnline || !canAdvanceStep0 || !canAdvanceStep1 || !canAdvanceStep2}
                onClick={() => void handleCreate()}
              >
                Create Tenancy
              </Button>
            </div>
          </Card>
        )}
      </div>

      <TenantFormSheet
        open={addTenantOpen}
        onOpenChange={setAddTenantOpen}
        onSuccess={(created) => {
          setDraft((prev) => ({ ...prev, tenantId: created.id }));
        }}
      />
    </>
  );
}
