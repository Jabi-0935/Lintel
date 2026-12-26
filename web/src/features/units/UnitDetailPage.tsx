import { useState, type ReactNode } from 'react';
import { Archive, ArrowLeft, History, Pencil, RotateCcw, UserPlus } from 'lucide-react';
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
import { formatDate } from '@/lib/format';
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
          <h2 className="text-sm font-semibold text-text">Current Tenant</h2>
          <Link to={`/tenants`} className="text-xs font-semibold text-primary hover:underline">
            View tenancy →
          </Link>
        </div>

        <div className="flex items-center gap-3">
          <Avatar name={tenancy.tenant_name} size="md" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-text truncate">
              {tenancy.tenant_name}
              {tenancy.tenant_phone ? (
                <span className="ml-2 font-normal text-text-muted">{tenancy.tenant_phone}</span>
              ) : null}
            </p>
            <p className="mt-0.5 text-xs text-text-muted">
              {tenancy.start_date ? `Since ${formatDate(tenancy.start_date)} · ` : ''}
              Agreed <MoneyText paise={tenancy.agreed_rent_paise} size="sm" className="text-xs" />
              {tenancy.billing_day ? ` · Billing day ${tenancy.billing_day}` : ''}
            </p>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card className="space-y-2.5" data-slot="current-tenant">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-text">Current Tenant</h2>
        <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-text-muted">
          <UserPlus className="h-3 w-3" aria-hidden="true" />
          Phase 3
        </span>
      </div>
      <p className="text-xs text-text-muted leading-relaxed">
        {unit.under_maintenance
          ? 'This flat is currently marked under maintenance.'
          : 'No active tenant right now. Assign a tenant and start a tenancy once Phase 3 Tenants & Tenancies ships.'}
      </p>
    </Card>
  );
}

export function DefaultTenancyHistorySlot({ unit }: { unit: UnitOut }) {
  return (
    <Card className="space-y-2" data-slot="tenancy-history">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-text">Tenancy History</h2>
        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          Timeline
        </span>
      </div>
      <p className="text-xs text-text-muted leading-relaxed">
        {unit.current_tenancy
          ? 'Past and upcoming tenancies for this flat will appear here in Phase 3.'
          : 'Full flat tenancy timeline enabled in Phase 3.'}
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
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1200px] px-4 py-4 lg:px-7 lg:py-6">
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
              className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1200px] px-4 py-4 lg:px-7 lg:py-6">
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

  const propertyName = unit.property_name || propertyQuery.data?.name || 'Property';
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
            className="flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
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

      <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-4 lg:px-7 lg:py-6">
        {isArchived && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm">
            <span className="text-text-muted">
              This flat is <strong className="text-text">archived</strong> and hidden from active
              lists.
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

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left column (Mobile top stack + Desktop main column) */}
          <div className="lg:col-span-7 space-y-4 min-w-0">
            {/* Listed Rent & Occupancy Header Card */}
            <Card className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                  {specSummary}
                </p>
                <div className="mt-2 flex items-baseline gap-1">
                  <MoneyText paise={unit.listed_rent_paise} size="lg" />
                  <span className="text-sm font-medium text-text-muted">/ mo</span>
                </div>
                {unit.notes && (
                  <p className="mt-2 text-xs text-text-muted leading-relaxed">{unit.notes}</p>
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
                connections={unit.utility_connections}
                inheritedLabel={`Inherited from ${propertyName}`}
                showMissingTypes={unit.utility_connections.length > 0}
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
              connections={unit.utility_connections}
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
            navigate(`/properties/${unit.property_id}`, { replace: true });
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
