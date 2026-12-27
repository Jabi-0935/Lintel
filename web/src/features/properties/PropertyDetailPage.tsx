import { useState } from 'react';
import { Archive, ArrowLeft, Building2, Layers, Pencil, Plus, RotateCcw } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { ListRow } from '@/components/ListRow';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatCard } from '@/components/StatCard';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SearchInput } from '@/components/ui/SearchInput';
import { BulkUnitsSheet } from '@/features/units/BulkUnitsSheet';
import { UnitFormSheet } from '@/features/units/UnitFormSheet';
import {
  mapUnitApiError,
  useArchiveUnitMutation,
  useDeleteUnitMutation,
  useInfinitePropertyUnitsQuery,
  useUnarchiveUnitMutation,
} from '@/features/units/api';
import type { OccupancyStatus, UnitOut } from '@/features/units/schemas';
import { isApiError } from '@/lib/apiClient';
import { cn, useIsDesktop } from '@/lib/utils';
import { ArchiveDeleteSheet } from './ArchiveDeleteSheet';
import { PropertyFormSheet } from './PropertyFormSheet';
import { UtilityConnectionsCard } from './UtilityConnectionsCard';
import {
  mapPropertyApiError,
  useArchivePropertyMutation,
  useDeletePropertyMutation,
  usePropertyQuery,
  useUnarchivePropertyMutation,
} from './api';
import { PROPERTY_TYPE_LABELS } from './schemas';

const OCCUPANCY_FILTERS: { value: OccupancyStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'occupied', label: 'Occupied' },
  { value: 'vacant', label: 'Vacant' },
  { value: 'maintenance', label: 'Maintenance' },
];

export function PropertyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const [unitSearch, setUnitSearch] = useState('');
  const [debouncedUnitSearch, setDebouncedUnitSearch] = useState('');
  const [occupancyFilter, setOccupancyFilter] = useState<OccupancyStatus | 'all'>('all');
  const [showArchivedUnits, setShowArchivedUnits] = useState(false);

  const [editPropertyOpen, setEditPropertyOpen] = useState(false);
  const [archivePropertyOpen, setArchivePropertyOpen] = useState(false);
  const [addUnitOpen, setAddUnitOpen] = useState(false);
  const [bulkUnitsOpen, setBulkUnitsOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<UnitOut | null>(null);
  const [archivingUnit, setArchivingUnit] = useState<UnitOut | null>(null);

  const propertyQuery = usePropertyQuery(id);
  const unitsQuery = useInfinitePropertyUnitsQuery(id, {
    q: debouncedUnitSearch,
    occupancy: occupancyFilter,
    includeArchived: showArchivedUnits,
    limit: 20,
  });

  const archivePropertyMutation = useArchivePropertyMutation();
  const unarchivePropertyMutation = useUnarchivePropertyMutation();
  const deletePropertyMutation = useDeletePropertyMutation();

  const archiveUnitMutation = useArchiveUnitMutation();
  const unarchiveUnitMutation = useUnarchiveUnitMutation();
  const deleteUnitMutation = useDeleteUnitMutation();

  const property = propertyQuery.data;
  const units = unitsQuery.data?.pages.flatMap((p) => p.items) ?? [];
  const totalListedRentPaise = units
    .filter((u) => !u.archived_at)
    .reduce((sum, u) => sum + u.listed_rent_paise, 0);

  if (propertyQuery.isPending) {
    return (
      <>
        <PageHeader
          title="Property"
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

  if (propertyQuery.isError || !property) {
    return (
      <>
        <PageHeader
          title="Property"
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
            title="Could not load property"
            message={
              isApiError(propertyQuery.error)
                ? propertyQuery.error.message
                : 'Property not found or unavailable.'
            }
            requestId={isApiError(propertyQuery.error) ? propertyQuery.error.requestId : undefined}
            onRetry={() => {
              void propertyQuery.refetch();
            }}
          />
        </div>
      </>
    );
  }

  const isArchived = Boolean(property.archived_at);
  const subtitle = isDesktop
    ? `${property.address_line}, ${property.city} ${property.pincode}`
    : `${property.city} · ${property.occupied_count}/${property.unit_count} occupied`;

  const renderFlatSubtitle = (unit: UnitOut) => {
    const parts: string[] = [];
    if (unit.floor) parts.push(unit.floor);
    if (unit.bhk) parts.push(unit.bhk);
    if (unit.current_tenancy?.tenant_name) {
      parts.push(unit.current_tenancy.tenant_name);
    } else if (unit.under_maintenance && unit.notes) {
      parts.push(unit.notes);
    } else {
      parts.push('No active tenant');
    }
    return parts.join(' · ');
  };

  return (
    <>
      <PageHeader
        title={property.name}
        subtitle={subtitle}
        leading={
          <Link
            to="/properties"
            aria-label="Back to properties"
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
              leftIcon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setEditPropertyOpen(true)}
            >
              {isDesktop ? 'Edit property' : 'Edit'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!isOnline}
              aria-label={isArchived ? 'Restore property' : 'Archive property'}
              onClick={() => setArchivePropertyOpen(true)}
            >
              {isArchived ? (
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Archive className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <Button
              size="sm"
              className="hidden lg:inline-flex"
              disabled={!isOnline || isArchived}
              leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setAddUnitOpen(true)}
            >
              Add flat
            </Button>
          </div>
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-5 px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
        {isArchived && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-low px-4 py-3 font-body text-body-md">
            <span className="text-on-surface-variant">
              This property is <strong className="text-on-surface">archived</strong>. Its flats are
              hidden from active lists.
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={!isOnline}
              onClick={() => setArchivePropertyOpen(true)}
            >
              Restore property
            </Button>
          </div>
        )}

        {/* Mobile Property Utility Connections first (matches Stitch mobile folio) */}
        <div className="lg:hidden">
          <UtilityConnectionsCard
            title="Property Utility Connections"
            connections={property.utility_connections}
            onEdit={isOnline ? () => setEditPropertyOpen(true) : undefined}
          />
        </div>

        <div className="grid grid-cols-1 gap-gutter-xl lg:grid-cols-12 items-start">
          {/* Left 8 cols: Flats Directory */}
          <div className="lg:col-span-8 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <h2 className="font-headline text-headline-md text-on-surface">
                  Flats ({property.unit_count})
                </h2>
                <span className="rounded bg-secondary-container/50 px-2 py-0.5 font-label text-label-sm text-on-secondary-container">
                  {PROPERTY_TYPE_LABELS[property.type]}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!isOnline || isArchived}
                  leftIcon={<Layers className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => setBulkUnitsOpen(true)}
                >
                  Bulk add
                </Button>
                <Button
                  size="sm"
                  className="lg:hidden"
                  disabled={!isOnline || isArchived}
                  leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setAddUnitOpen(true)}
                >
                  Add flat
                </Button>
              </div>
            </div>

            {/* Filter bar */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <SearchInput
                value={unitSearch}
                onChange={setUnitSearch}
                onDebouncedChange={setDebouncedUnitSearch}
                placeholder="Filter flats or tenant..."
                aria-label="Filter flats"
                containerClassName="flex-1"
              />
              <Button
                variant={showArchivedUnits ? 'primary' : 'secondary'}
                size="sm"
                aria-pressed={showArchivedUnits}
                onClick={() => setShowArchivedUnits((v) => !v)}
              >
                {showArchivedUnits ? 'Showing archived' : 'Archived'}
              </Button>
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Occupancy filter">
              {OCCUPANCY_FILTERS.map((f) => {
                const active = occupancyFilter === f.value;
                return (
                  <button
                    key={f.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setOccupancyFilter(f.value)}
                    className={cn(
                      'min-h-[44px] lg:min-h-[36px] rounded px-3 font-label text-label-sm font-semibold transition-colors duration-state-change ease-state-change',
                      active
                        ? 'bg-primary text-on-primary'
                        : 'border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'
                    )}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            {/* Flats List */}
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
            ) : units.length === 0 ? (
              <EmptyState
                icon={<Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
                title={
                  debouncedUnitSearch || occupancyFilter !== 'all'
                    ? 'No flats match these filters'
                    : 'No flats added yet'
                }
                description={
                  debouncedUnitSearch || occupancyFilter !== 'all'
                    ? 'Try clearing your search or switching the occupancy filter.'
                    : 'Add flats one by one or use Bulk add to create multiple flats in seconds.'
                }
                action={
                  !debouncedUnitSearch && occupancyFilter === 'all' && !isArchived ? (
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button
                        variant="secondary"
                        disabled={!isOnline}
                        onClick={() => setBulkUnitsOpen(true)}
                      >
                        Bulk add flats
                      </Button>
                      <Button
                        disabled={!isOnline}
                        leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                        onClick={() => setAddUnitOpen(true)}
                      >
                        Add flat
                      </Button>
                    </div>
                  ) : undefined
                }
              />
            ) : (
              <Card padding="none" className="overflow-hidden divide-y divide-outline-variant">
                {units.map((unit) => (
                  <div
                    key={unit.id}
                    className={cn(
                      'flex items-stretch bg-surface-container-lowest',
                      unit.archived_at && 'opacity-70'
                    )}
                  >
                    <ListRow
                      className="flex-1 min-w-0"
                      title={
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-title text-title-md text-on-surface">
                            {unit.name}
                          </span>
                          <StatusChip status={unit.occupancy} />
                          {unit.archived_at && (
                            <span className="rounded bg-surface-container px-1.5 py-0.5 font-label text-[11px] font-medium text-on-surface-variant border border-outline-variant/60">
                              Archived
                            </span>
                          )}
                        </div>
                      }
                      subtitle={renderFlatSubtitle(unit)}
                      trailing={
                        <div className="text-right">
                          <MoneyText paise={unit.listed_rent_paise} size="sm" />
                          <div className="font-mono text-[11px] text-on-surface-variant">/mo</div>
                        </div>
                      }
                      swipeActions={
                        isOnline
                          ? [
                              {
                                label: 'Edit',
                                tone: 'primary',
                                onClick: () => setEditingUnit(unit),
                              },
                              {
                                label: unit.archived_at ? 'Restore' : 'Archive',
                                tone: 'danger',
                                onClick: () => setArchivingUnit(unit),
                              },
                            ]
                          : undefined
                      }
                      onClick={() => navigate(`/units/${unit.id}`)}
                    />
                    <div className="hidden lg:flex items-center gap-1 pr-3 shrink-0 bg-surface-container-lowest">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Edit ${unit.name}`}
                        disabled={!isOnline}
                        onClick={() => setEditingUnit(unit)}
                        className="h-8 min-h-[32px] px-2 text-xs"
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={
                          unit.archived_at ? `Restore ${unit.name}` : `Archive ${unit.name}`
                        }
                        disabled={!isOnline}
                        onClick={() => setArchivingUnit(unit)}
                        className="h-8 min-h-[32px] px-2 text-xs text-on-surface-variant"
                      >
                        {unit.archived_at ? 'Restore' : 'Archive'}
                      </Button>
                    </div>
                  </div>
                ))}
              </Card>
            )}

            {unitsQuery.hasNextPage && (
              <div className="flex justify-center pt-1">
                <Button
                  variant="secondary"
                  loading={unitsQuery.isFetchingNextPage}
                  onClick={() => {
                    void unitsQuery.fetchNextPage();
                  }}
                >
                  Load more flats
                </Button>
              </div>
            )}
          </div>

          {/* Desktop Right 4 cols: Building Summary Folio & Utility Connections */}
          <div className="hidden lg:block lg:col-span-4 space-y-4">
            <Card className="space-y-3">
              <div className="flex flex-col gap-0.5">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Building folio
                </span>
                <h2 className="font-headline text-title-lg text-on-surface">Property Summary</h2>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <StatCard
                  label="Occupied"
                  value={`${property.occupied_count} / ${property.unit_count}`}
                  className="bg-surface-container-low"
                />
                <StatCard
                  label="Listed Rent"
                  moneyPaise={totalListedRentPaise}
                  className="bg-surface-container-low"
                />
              </div>
              {property.notes && (
                <p className="font-body text-label-sm text-on-surface-variant leading-relaxed border-t border-outline-variant pt-2.5">
                  {property.notes}
                </p>
              )}
            </Card>

            <UtilityConnectionsCard
              title="Property Utility Connections"
              connections={property.utility_connections}
              onEdit={isOnline ? () => setEditPropertyOpen(true) : undefined}
            />
          </div>
        </div>
      </div>

      {/* Sheets */}
      <PropertyFormSheet
        open={editPropertyOpen}
        onOpenChange={setEditPropertyOpen}
        property={property}
      />

      <ArchiveDeleteSheet
        open={archivePropertyOpen}
        onOpenChange={setArchivePropertyOpen}
        entityKind="property"
        entityName={property.name}
        isArchived={isArchived}
        hasActiveTenancy={property.occupied_count > 0}
        onArchive={async () => {
          try {
            await archivePropertyMutation.mutateAsync(property.id);
            toast({ title: 'Property archived', description: property.name, tone: 'success' });
          } catch (err) {
            throw new Error(mapPropertyApiError(err).message);
          }
        }}
        onUnarchive={async () => {
          try {
            await unarchivePropertyMutation.mutateAsync(property.id);
            toast({ title: 'Property restored', description: property.name, tone: 'success' });
          } catch (err) {
            throw new Error(mapPropertyApiError(err).message);
          }
        }}
        onDelete={async () => {
          try {
            await deletePropertyMutation.mutateAsync(property.id);
            toast({ title: 'Property deleted', description: property.name, tone: 'success' });
            void navigate('/properties', { replace: true });
          } catch (err) {
            const mapped = mapPropertyApiError(err);
            const wrapped = new Error(mapped.message) as Error & { code?: string };
            wrapped.code = mapped.code;
            throw wrapped;
          }
        }}
      />

      <UnitFormSheet
        open={addUnitOpen}
        onOpenChange={setAddUnitOpen}
        propertyId={property.id}
        propertyName={property.name}
        onSwitchToBulk={() => {
          setAddUnitOpen(false);
          setBulkUnitsOpen(true);
        }}
      />

      <UnitFormSheet
        open={Boolean(editingUnit)}
        onOpenChange={(open) => {
          if (!open) setEditingUnit(null);
        }}
        propertyId={property.id}
        propertyName={property.name}
        unit={editingUnit}
      />

      <BulkUnitsSheet
        open={bulkUnitsOpen}
        onOpenChange={setBulkUnitsOpen}
        propertyId={property.id}
        propertyName={property.name}
      />

      {archivingUnit && (
        <ArchiveDeleteSheet
          open={Boolean(archivingUnit)}
          onOpenChange={(open) => {
            if (!open) setArchivingUnit(null);
          }}
          entityKind="flat"
          entityName={archivingUnit.name}
          isArchived={Boolean(archivingUnit.archived_at)}
          hasActiveTenancy={archivingUnit.occupancy === 'occupied'}
          onArchive={async () => {
            try {
              await archiveUnitMutation.mutateAsync(archivingUnit.id);
              toast({ title: 'Flat archived', description: archivingUnit.name, tone: 'success' });
            } catch (err) {
              throw new Error(mapUnitApiError(err).message);
            }
          }}
          onUnarchive={async () => {
            try {
              await unarchiveUnitMutation.mutateAsync(archivingUnit.id);
              toast({ title: 'Flat restored', description: archivingUnit.name, tone: 'success' });
            } catch (err) {
              throw new Error(mapUnitApiError(err).message);
            }
          }}
          onDelete={async () => {
            try {
              await deleteUnitMutation.mutateAsync({
                id: archivingUnit.id,
                property_id: archivingUnit.property_id,
              });
              toast({ title: 'Flat deleted', description: archivingUnit.name, tone: 'success' });
            } catch (err) {
              const mapped = mapUnitApiError(err);
              const wrapped = new Error(mapped.message) as Error & { code?: string };
              wrapped.code = mapped.code;
              throw wrapped;
            }
          }}
        />
      )}
    </>
  );
}
