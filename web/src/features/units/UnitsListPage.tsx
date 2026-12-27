import { useState } from 'react';
import { ArrowLeft, Building2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { ListRow } from '@/components/ListRow';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SearchInput } from '@/components/ui/SearchInput';
import { Select } from '@/components/ui/Select';
import { ArchiveDeleteSheet } from '@/features/properties/ArchiveDeleteSheet';
import { useInfinitePropertiesQuery } from '@/features/properties/api';
import { isApiError } from '@/lib/apiClient';
import { cn } from '@/lib/utils';
import { UnitFormSheet } from './UnitFormSheet';
import {
  mapUnitApiError,
  useArchiveUnitMutation,
  useDeleteUnitMutation,
  useInfiniteUnitsQuery,
  useUnarchiveUnitMutation,
} from './api';
import type { OccupancyStatus, UnitOut } from './schemas';

const OCCUPANCY_OPTIONS: { value: OccupancyStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'occupied', label: 'Occupied' },
  { value: 'vacant', label: 'Vacant' },
  { value: 'maintenance', label: 'Maintenance' },
];

export function UnitsListPage() {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const [propertyFilter, setPropertyFilter] = useState('');
  const [occupancyFilter, setOccupancyFilter] = useState<OccupancyStatus | 'all'>('all');
  const [searchText, setSearchText] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [editingUnit, setEditingUnit] = useState<UnitOut | null>(null);
  const [archivingUnit, setArchivingUnit] = useState<UnitOut | null>(null);

  const propertiesQuery = useInfinitePropertiesQuery({ limit: 50, includeArchived: false });
  const unitsQuery = useInfiniteUnitsQuery({
    propertyId: propertyFilter || undefined,
    occupancy: occupancyFilter,
    q: debouncedQuery,
    includeArchived: showArchived,
    limit: 20,
  });

  const archiveUnitMutation = useArchiveUnitMutation();
  const unarchiveUnitMutation = useUnarchiveUnitMutation();
  const deleteUnitMutation = useDeleteUnitMutation();

  const properties = propertiesQuery.data?.pages.flatMap((p) => p.items) ?? [];
  const propertyNameMap = new Map(properties.map((p) => [p.id, p.name]));
  const units = unitsQuery.data?.pages.flatMap((p) => p.items) ?? [];

  const propertyOptions = [
    { value: '', label: 'All properties' },
    ...properties.map((p) => ({ value: p.id, label: p.name })),
  ];

  const renderSubtitle = (unit: UnitOut) => {
    const propName = propertyNameMap.get(unit.property_id);
    const parts: string[] = [];
    if (propName) parts.push(propName);
    if (unit.floor) parts.push(unit.floor);
    if (unit.bhk) parts.push(unit.bhk);
    if (unit.current_tenancy?.tenant_name) {
      parts.push(unit.current_tenancy.tenant_name);
    } else {
      parts.push('No active tenant');
    }
    return parts.join(' · ');
  };

  return (
    <>
      <PageHeader
        title="All Flats"
        subtitle="Filter across every property"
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

      <div className="mx-auto max-w-[1160px] space-y-5 px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
        <div className="space-y-3 border-b border-outline-variant pb-4">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-5">
              <SearchInput
                value={searchText}
                onChange={setSearchText}
                onDebouncedChange={setDebouncedQuery}
                placeholder="Search flat, tenant, or property..."
                aria-label="Search flats"
              />
            </div>
            <div className="lg:col-span-4">
              <Select
                aria-label="Filter by property"
                value={propertyFilter}
                onChange={setPropertyFilter}
                options={propertyOptions}
              />
            </div>
            <div className="flex items-center justify-end lg:col-span-3">
              <Button
                variant={showArchived ? 'primary' : 'secondary'}
                size="sm"
                aria-pressed={showArchived}
                onClick={() => setShowArchived((v) => !v)}
              >
                {showArchived ? 'Showing archived' : 'Show archived'}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Occupancy filter">
            {OCCUPANCY_OPTIONS.map((opt) => {
              const active = occupancyFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setOccupancyFilter(opt.value)}
                  className={cn(
                    'min-h-[44px] lg:min-h-[36px] rounded px-3 font-label text-label-sm font-semibold transition-colors duration-state-change ease-state-change',
                    active
                      ? 'bg-primary text-on-primary'
                      : 'border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {unitsQuery.isPending ? (
          <PageSkeleton />
        ) : unitsQuery.isError ? (
          <ErrorState
            title="Could not load flats"
            message={
              isApiError(unitsQuery.error) ? unitsQuery.error.message : 'Unable to fetch flats.'
            }
            requestId={isApiError(unitsQuery.error) ? unitsQuery.error.requestId : undefined}
            onRetry={() => {
              void unitsQuery.refetch();
            }}
          />
        ) : units.length === 0 ? (
          <EmptyState
            icon={<Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
            title="No flats found"
            description="Adjust your filters or add flats from a property detail screen."
            action={
              <Link to="/properties">
                <Button variant="secondary">Go to properties</Button>
              </Link>
            }
          />
        ) : (
          <>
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
                      </div>
                    }
                    subtitle={renderSubtitle(unit)}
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

            {unitsQuery.hasNextPage && (
              <div className="flex justify-center pt-2">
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
          </>
        )}
      </div>

      {editingUnit && (
        <UnitFormSheet
          open={Boolean(editingUnit)}
          onOpenChange={(open) => {
            if (!open) setEditingUnit(null);
          }}
          propertyId={editingUnit.property_id}
          propertyName={propertyNameMap.get(editingUnit.property_id)}
          unit={editingUnit}
        />
      )}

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
