import { useState } from 'react';
import { Archive, Building2, ChevronRight, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { Skeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SearchInput } from '@/components/ui/SearchInput';
import { isApiError } from '@/lib/apiClient';
import { cn, useIsDesktop } from '@/lib/utils';
import { useInfinitePropertiesQuery } from './api';
import { OccupancyRing } from './OccupancyRing';
import { PropertyFormSheet } from './PropertyFormSheet';
import { PROPERTY_TYPE_LABELS, type PropertyOut } from './schemas';

function PropertyCardSkeleton() {
  return (
    <Card className="flex items-center gap-4">
      <Skeleton className="h-12 w-12 rounded-full shrink-0" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-3 w-56" />
        <Skeleton className="h-5 w-28" />
      </div>
    </Card>
  );
}

function getPropertyStatusChip(property: PropertyOut) {
  if (property.archived_at) {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-surface-container px-2 py-1 font-label text-label-sm text-on-surface-variant border border-outline-variant/60">
        <Archive className="h-3 w-3" aria-hidden="true" />
        Archived
      </span>
    );
  }
  if (property.unit_count === 0) {
    return <StatusChip status="vacant" label="No flats yet" />;
  }
  if (property.occupied_count === property.unit_count) {
    return <StatusChip status="paid" label="Full occupancy" />;
  }
  if (property.occupied_count === 0) {
    return <StatusChip status="vacant" label="All vacant" />;
  }
  const vacantCount = property.unit_count - property.occupied_count;
  return <StatusChip status="occupied" label={`${vacantCount} vacant`} />;
}

export function PropertiesListPage() {
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();

  const [searchText, setSearchText] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const propertiesQuery = useInfinitePropertiesQuery({
    q: debouncedQuery,
    includeArchived: showArchived,
    limit: 20,
  });

  const items = propertiesQuery.data?.pages.flatMap((p) => p.items) ?? [];
  const totalUnits = items.reduce((sum, p) => sum + p.unit_count, 0);
  const totalOccupied = items.reduce((sum, p) => sum + p.occupied_count, 0);

  const headerSubtitle =
    items.length > 0
      ? isDesktop
        ? 'Manage buildings, independent houses, and utility connections'
        : `${items.length} ${showArchived ? 'total' : 'active'} · ${totalUnits} flats total`
      : 'Buildings, independent houses & flats';

  return (
    <>
      <PageHeader
        title={isDesktop ? 'Properties & Flats' : 'Properties'}
        subtitle={headerSubtitle}
        actions={
          <Button
            className="hidden lg:inline-flex"
            disabled={!isOnline}
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => setAddOpen(true)}
          >
            Add property
          </Button>
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-5 px-gutter-md py-gutter-md lg:space-y-6 lg:px-page-margin lg:py-gutter-lg">
        {/* Search + Show Archived + Summary Bar */}
        <div className="flex flex-col gap-3 border-b border-outline-variant pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 items-center gap-2.5">
            <SearchInput
              value={searchText}
              onChange={setSearchText}
              onDebouncedChange={setDebouncedQuery}
              placeholder={isDesktop ? 'Search properties or city...' : 'Search properties...'}
              aria-label="Search properties"
              containerClassName="flex-1 lg:max-w-sm"
            />
            <Button
              variant={showArchived ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={showArchived}
              onClick={() => setShowArchived((v) => !v)}
              className="shrink-0"
            >
              {isDesktop ? (showArchived ? 'Showing archived' : 'Show archived') : 'Archived'}
            </Button>
          </div>

          {items.length > 0 && (
            <p className="hidden lg:block font-body text-body-md text-on-surface-variant tabular-nums">
              <span className="font-mono text-on-surface">{items.length}</span>{' '}
              {items.length === 1 ? 'property' : 'properties'} ·{' '}
              <span className="font-mono text-on-surface">{totalUnits}</span>{' '}
              {totalUnits === 1 ? 'flat' : 'flats'} ·{' '}
              <span className="font-mono text-on-surface">{totalOccupied}</span> occupied
            </p>
          )}
        </div>

        {/* Content States */}
        {propertiesQuery.isPending ? (
          <div
            aria-busy="true"
            aria-label="Loading properties"
            className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4"
          >
            <PropertyCardSkeleton />
            <PropertyCardSkeleton />
            <PropertyCardSkeleton />
          </div>
        ) : propertiesQuery.isError ? (
          <ErrorState
            title="Could not load properties"
            message={
              isApiError(propertiesQuery.error)
                ? propertiesQuery.error.message
                : 'Unable to fetch your properties.'
            }
            requestId={
              isApiError(propertiesQuery.error) ? propertiesQuery.error.requestId : undefined
            }
            onRetry={() => {
              void propertiesQuery.refetch();
            }}
          />
        ) : items.length === 0 ? (
          debouncedQuery.trim() ? (
            <EmptyState
              icon={<Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
              title="No matching properties"
              description={`No properties matched "${debouncedQuery.trim()}".`}
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearchText('');
                    setDebouncedQuery('');
                  }}
                >
                  Clear search
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
              title="Add your first property"
              description="Start by adding an apartment building, independent house, or villa. You can then add flats and utility meter numbers."
              action={
                <Button
                  disabled={!isOnline}
                  leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setAddOpen(true)}
                >
                  Add property
                </Button>
              }
            />
          )
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
              {items.map((property) => (
                <Card
                  key={property.id}
                  interactive
                  padding="md"
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/properties/${property.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void navigate(`/properties/${property.id}`);
                    }
                  }}
                  className={cn(
                    'flex items-center gap-4 text-left',
                    property.archived_at && 'opacity-75'
                  )}
                >
                  <OccupancyRing occupied={property.occupied_count} total={property.unit_count} />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h2 className="font-headline text-title-md text-on-surface truncate">
                        {property.name}
                      </h2>
                    </div>
                    <p className="mt-0.5 flex items-center gap-1.5 font-body text-label-sm text-on-surface-variant truncate">
                      <span className="truncate">{property.city}</span>
                      <span aria-hidden="true" className="text-outline-variant">
                        ·
                      </span>
                      <span className="inline-flex items-center rounded bg-secondary-container/45 px-1.5 py-0.5 font-label text-[11px] text-on-secondary-container shrink-0">
                        {PROPERTY_TYPE_LABELS[property.type]}
                      </span>
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                        {property.occupied_count}/{property.unit_count} occupied
                      </span>
                      {getPropertyStatusChip(property)}
                    </div>
                  </div>

                  <ChevronRight className="h-4 w-4 text-outline shrink-0" aria-hidden="true" />
                </Card>
              ))}
            </div>

            {propertiesQuery.hasNextPage && (
              <div className="flex justify-center pt-2">
                <Button
                  variant="secondary"
                  loading={propertiesQuery.isFetchingNextPage}
                  onClick={() => {
                    void propertiesQuery.fetchNextPage();
                  }}
                >
                  Load more properties
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Mobile Floating Action Button */}
      <button
        type="button"
        aria-label="Add property"
        disabled={!isOnline}
        onClick={() => setAddOpen(true)}
        className={cn(
          'fixed right-4 bottom-[calc(80px+env(safe-area-inset-bottom))] z-sticky lg:hidden',
          'flex h-14 w-14 items-center justify-center rounded bg-primary text-on-primary border border-primary-container',
          'transition-colors duration-state-change ease-state-change hover:bg-primary-container active:scale-95 disabled:opacity-45'
        )}
      >
        <Plus className="h-6 w-6" aria-hidden="true" />
      </button>

      <PropertyFormSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        onSuccess={(created) => navigate(`/properties/${created.id}`)}
      />
    </>
  );
}
