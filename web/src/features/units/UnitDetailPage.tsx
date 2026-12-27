import { useState, type ReactNode } from 'react';
import { Archive, ArrowLeft, History, Pencil, RotateCcw } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ArchiveDeleteSheet } from '@/features/properties/ArchiveDeleteSheet';
import { UtilityConnectionsCard } from '@/features/properties/UtilityConnectionsCard';
import { usePropertyQuery } from '@/features/properties/api';
import { isApiError } from '@/lib/apiClient';
import { useIsDesktop } from '@/lib/utils';
import { UnitFormSheet } from './UnitFormSheet';
import {
  mapUnitApiError,
  useArchiveUnitMutation,
  useDeleteUnitMutation,
  useUnarchiveUnitMutation,
  useUnitQuery,
} from './api';
import type { UnitOut } from './schemas';

/**
 * Reserved extension slot props for Phase 3 (`M3-FE`) to inject interactive
 * current-tenancy controls and full tenancy history timelines without
 * modifying `UnitDetailPage` layout structure.
 */
export interface UnitDetailSlots {
  renderCurrentTenant?: (unit: UnitOut) => ReactNode;
  renderHistory?: (unit: UnitOut) => ReactNode;
}

export interface UnitDetailPageProps {
  slots?: UnitDetailSlots;
}

export function DefaultCurrentTenantSlot({ unit }: { unit: UnitOut }) {
  const tenancy = unit.current_tenancy;
  if (tenancy) {
    return (
      <Card className="space-y-3" data-slot="current-tenant">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-headline text-title-md text-on-surface">Current Tenant</h2>
          <Link
            to={`/tenants`}
            className="font-label text-label-sm font-semibold text-primary hover:underline"
          >
            View tenancy →
          </Link>
        </div>

        <div className="flex items-center gap-3">
          <Avatar name={tenancy.tenant_name} size="md" />
          <div className="min-w-0 flex-1">
            <p className="font-title text-body-md font-semibold text-on-surface truncate">
              {tenancy.tenant_name}
            </p>
            <p className="mt-0.5 font-body text-label-sm text-on-surface-variant">
              Agreed <MoneyText paise={tenancy.agreed_rent_paise} size="sm" className="text-xs" />
            </p>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card className="space-y-2.5" data-slot="current-tenant">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-headline text-title-md text-on-surface">Current Tenant</h2>
      </div>
      <p className="font-body text-label-sm text-on-surface-variant leading-relaxed">
        {unit.under_maintenance
          ? 'This flat is currently marked under maintenance.'
          : 'No active tenant right now.'}
      </p>
    </Card>
  );
}

export function DefaultTenancyHistorySlot({ unit }: { unit: UnitOut }) {
  return (
    <Card className="space-y-2" data-slot="tenancy-history">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-headline text-title-md text-on-surface">Tenancy History</h2>
        <span className="inline-flex items-center gap-1 font-label text-label-sm text-on-surface-variant">
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          Timeline
        </span>
      </div>
      <p className="font-body text-label-sm text-on-surface-variant leading-relaxed">
        {unit.current_tenancy
          ? 'Past and upcoming tenancies for this flat appear here.'
          : 'Tenancy history for this flat appears here once tenancies are created.'}
      </p>
    </Card>
  );
}

export function UnitDetailPage({ slots }: UnitDetailPageProps = {}) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const [editOpen, setEditOpen] = useState(false);
  const [editInitialStep, setEditInitialStep] = useState(0);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const unitQuery = useUnitQuery(id);
  const unit = unitQuery.data;
  const propertyQuery = usePropertyQuery(unit?.property_id);

  const archiveUnitMutation = useArchiveUnitMutation();
  const unarchiveUnitMutation = useUnarchiveUnitMutation();
  const deleteUnitMutation = useDeleteUnitMutation();

  const openEditAtStep = (step: number) => {
    setEditInitialStep(step);
    setEditOpen(true);
  };

  if (unitQuery.isPending) {
    return (
      <>
        <PageHeader
          title="Flat"
          leading={
            <Link
              to="/properties"
              aria-label="Back to properties"
              className="flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1160px] px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
          <PageSkeleton />
        </div>
      </>
    );
  }

  if (unitQuery.isError || !unit) {
    return (
      <>
        <PageHeader
          title="Flat"
          leading={
            <Link
              to="/properties"
              aria-label="Back to properties"
              className="flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1160px] px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
          <ErrorState
            title="Could not load flat"
            message={
              isApiError(unitQuery.error)
                ? unitQuery.error.message
                : 'Flat not found or unavailable.'
            }
            requestId={isApiError(unitQuery.error) ? unitQuery.error.requestId : undefined}
            onRetry={() => {
              void unitQuery.refetch();
            }}
          />
        </div>
      </>
    );
  }

  const propertyName = propertyQuery.data?.name || 'Property';
  const isArchived = Boolean(unit.archived_at);
  const specSummary = [
    'LISTED RENT',
    unit.bhk?.toUpperCase(),
    unit.floor?.toUpperCase(),
    unit.area_sqft ? `${unit.area_sqft} SQ.FT` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <PageHeader
        title={isDesktop ? `${propertyName} · ${unit.name}` : unit.name}
        subtitle={
          isDesktop
            ? 'Flat details, utility meters & tenancy slot'
            : [propertyName, unit.floor].filter(Boolean).join(' · ')
        }
        leading={
          <Link
            to={`/properties/${unit.property_id}`}
            aria-label={`Back to ${propertyName}`}
            className="flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!isOnline}
              leftIcon={
                isArchived ? (
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                )
              }
              onClick={() => setArchiveOpen(true)}
            >
              {isArchived ? 'Restore' : isDesktop ? 'Archive flat' : 'Archive'}
            </Button>
            <Button
              size="sm"
              disabled={!isOnline}
              leftIcon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => openEditAtStep(0)}
            >
              {isDesktop ? 'Edit flat' : 'Edit'}
            </Button>
          </div>
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-5 px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
        {isArchived && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-low px-4 py-3 font-body text-body-md">
            <span className="text-on-surface-variant">
              This flat is <strong className="text-on-surface">archived</strong> and hidden from
              active lists.
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={!isOnline}
              onClick={() => setArchiveOpen(true)}
            >
              Restore flat
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-gutter-xl lg:grid-cols-12 items-start">
          {/* Left column (Mobile top stack + Desktop main column) */}
          <div className="lg:col-span-7 space-y-4 min-w-0">
            {/* Listed Rent & Occupancy Header Folio Card */}
            <Card className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-on-surface-variant">
                  {specSummary}
                </p>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <MoneyText paise={unit.listed_rent_paise} size="lg" />
                  <span className="font-mono text-label-sm text-on-surface-variant">/ mo</span>
                </div>
                {unit.notes && (
                  <p className="mt-2.5 border-t border-outline-variant pt-2 font-body text-label-sm text-on-surface-variant leading-relaxed">
                    {unit.notes}
                  </p>
                )}
              </div>
              <StatusChip status={unit.occupancy} />
            </Card>

            {/* Reserved Slot 1: Current Tenant (wired in Phase 3) */}
            {slots?.renderCurrentTenant ? (
              slots.renderCurrentTenant(unit)
            ) : (
              <DefaultCurrentTenantSlot unit={unit} />
            )}

            {/* Mobile Utility Connections inline */}
            <div className="lg:hidden">
              <UtilityConnectionsCard
                title="Utility Connections"
                connections={unit.utility_connections ?? []}
                inheritedLabel={`Inherited from ${propertyName}`}
                showMissingTypes={(unit.utility_connections ?? []).length > 0}
                onEdit={isOnline ? () => openEditAtStep(2) : undefined}
                onAddType={isOnline ? () => openEditAtStep(2) : undefined}
              />
            </div>

            {/* Reserved Slot 2: Tenancy History Timeline (wired in Phase 3) */}
            {slots?.renderHistory ? (
              slots.renderHistory(unit)
            ) : (
              <DefaultTenancyHistorySlot unit={unit} />
            )}
          </div>

          {/* Desktop Right Column: Utility Connections */}
          <div className="hidden lg:block lg:col-span-5 space-y-4">
            <UtilityConnectionsCard
              title="Utility Connections"
              connections={unit.utility_connections ?? []}
              inheritedLabel={`Inherited from ${propertyName}`}
              showMissingTypes
              onEdit={isOnline ? () => openEditAtStep(2) : undefined}
              onAddType={isOnline ? () => openEditAtStep(2) : undefined}
            />
          </div>
        </div>
      </div>

      <UnitFormSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        propertyId={unit.property_id}
        propertyName={propertyName}
        unit={unit}
        initialStep={editInitialStep}
      />

      <ArchiveDeleteSheet
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        entityKind="flat"
        entityName={unit.name}
        isArchived={isArchived}
        hasActiveTenancy={unit.occupancy === 'occupied'}
        onArchive={async () => {
          try {
            await archiveUnitMutation.mutateAsync(unit.id);
            toast({ title: 'Flat archived', description: unit.name, tone: 'success' });
          } catch (err) {
            throw new Error(mapUnitApiError(err).message);
          }
        }}
        onUnarchive={async () => {
          try {
            await unarchiveUnitMutation.mutateAsync(unit.id);
            toast({ title: 'Flat restored', description: unit.name, tone: 'success' });
          } catch (err) {
            throw new Error(mapUnitApiError(err).message);
          }
        }}
        onDelete={async () => {
          try {
            await deleteUnitMutation.mutateAsync({
              id: unit.id,
              property_id: unit.property_id,
            });
            toast({ title: 'Flat deleted', description: unit.name, tone: 'success' });
            void navigate(`/properties/${unit.property_id}`, { replace: true });
          } catch (err) {
            const mapped = mapUnitApiError(err);
            const wrapped = new Error(mapped.message) as Error & { code?: string };
            wrapped.code = mapped.code;
            throw wrapped;
          }
        }}
      />
    </>
  );
}
