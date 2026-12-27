import { useMemo, useState } from 'react';
import { Archive, MessageCircle, Phone, Plus, ShieldCheck, Users } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { Skeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SearchInput } from '@/components/ui/SearchInput';
import { useTenanciesListQuery } from '@/features/tenancies/api';
import {
  getTenancyPropertyName,
  getTenancyUnitName,
  type TenancyOut,
} from '@/features/tenancies/schemas';
import { isApiError } from '@/lib/apiClient';
import { cn, useIsDesktop } from '@/lib/utils';
import { useInfiniteTenantsQuery } from './api';
import { TenantFormSheet } from './TenantFormSheet';
import { formatTelHref, formatWhatsAppHref, maskIdDisplay, type TenantOut } from './schemas';

function TenantRowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-4 py-3.5">
      <Skeleton className="h-10 w-10 rounded-full shrink-0" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 w-56" />
      </div>
      <Skeleton className="h-9 w-9 rounded shrink-0" />
    </div>
  );
}

export function TenantsListPage() {
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();

  const [searchText, setSearchText] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const tenantsQuery = useInfiniteTenantsQuery({
    q: debouncedQuery,
    includeArchived: showArchived,
    limit: 20,
  });

  const activeTenanciesQuery = useTenanciesListQuery({ status: 'active', limit: 100 });

  const activeTenanciesByTenant = useMemo(() => {
    const map = new Map<string, TenancyOut[]>();
    for (const ten of activeTenanciesQuery.data?.items ?? []) {
      const list = map.get(ten.tenant_id) ?? [];
      list.push(ten);
      map.set(ten.tenant_id, list);
    }
    return map;
  }, [activeTenanciesQuery.data?.items]);

  const items = tenantsQuery.data?.pages.flatMap((p) => p.items) ?? [];

  const renderFlatLabel = (tenant: TenantOut): string => {
    const active = activeTenanciesByTenant.get(tenant.id);
    if (active && active.length > 0) {
      const first = active[0]!;
      const flatText = [getTenancyUnitName(first), getTenancyPropertyName(first)]
        .filter(Boolean)
        .join(' · ');
      if (active.length > 1) {
        return `${flatText || 'Active tenancy'} (+${active.length - 1} more)`;
      }
      return flatText || 'Active tenancy';
    }
    return tenant.occupation || 'No active flat';
  };

  return (
    <>
      <PageHeader
        title="Tenants"
        subtitle={
          items.length > 0
            ? isDesktop
              ? 'Offline tenant profiles & tenancy assignments'
              : `${items.length} ${showArchived ? 'records' : 'active'} · Offline profiles`
            : 'Offline tenant records'
        }
        actions={
          <Button
            className="hidden lg:inline-flex"
            disabled={!isOnline}
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => setAddOpen(true)}
          >
            Add tenant
          </Button>
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-5 px-gutter-md py-gutter-md lg:space-y-6 lg:px-page-margin lg:py-gutter-lg">
        <div className="flex flex-col gap-3 border-b border-outline-variant pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 items-center gap-2.5">
            <SearchInput
              value={searchText}
              onChange={setSearchText}
              onDebouncedChange={setDebouncedQuery}
              placeholder={
                isDesktop ? 'Search by name or phone...' : 'Search tenant name or phone...'
              }
              aria-label="Search tenants"
              containerClassName="flex-1 lg:max-w-md"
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
              {items.length === 1 ? 'tenant' : 'tenants'}
            </p>
          )}
        </div>

        {tenantsQuery.isPending ? (
          <Card
            padding="none"
            aria-busy="true"
            aria-label="Loading tenants"
            className="divide-y divide-outline-variant overflow-hidden"
          >
            <TenantRowSkeleton />
            <TenantRowSkeleton />
            <TenantRowSkeleton />
            <TenantRowSkeleton />
          </Card>
        ) : tenantsQuery.isError ? (
          <ErrorState
            title="Could not load tenants"
            message={
              isApiError(tenantsQuery.error)
                ? tenantsQuery.error.message
                : 'Unable to fetch tenant records.'
            }
            requestId={isApiError(tenantsQuery.error) ? tenantsQuery.error.requestId : undefined}
            onRetry={() => {
              void tenantsQuery.refetch();
            }}
          />
        ) : items.length === 0 ? (
          debouncedQuery.trim() ? (
            <EmptyState
              icon={<Users className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
              title="No matching tenants"
              description={`No tenant records matched "${debouncedQuery.trim()}".`}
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
              icon={<Users className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
              title="Add your first tenant"
              description="Save tenant phone numbers, emergency contacts, and ID proof details so assigning them to a flat takes seconds."
              action={
                <Button
                  disabled={!isOnline}
                  leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setAddOpen(true)}
                >
                  Add tenant
                </Button>
              }
            />
          )
        ) : (
          <>
            <Card padding="none" className="divide-y divide-outline-variant overflow-hidden">
              {items.map((tenant) => {
                const activeCount = activeTenanciesByTenant.get(tenant.id)?.length ?? 0;
                const isArchived = Boolean(tenant.archived_at);
                const maskedId = tenant.id_number ? maskIdDisplay(tenant.id_number) : null;

                return (
                  <div
                    key={tenant.id}
                    className={cn(
                      'flex items-center gap-2 bg-surface-container-lowest pr-3 transition-colors duration-state-change ease-state-change hover:bg-surface-container-low',
                      isArchived && 'opacity-75'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/tenants/${tenant.id}`)}
                      className="flex min-h-[68px] min-w-0 flex-1 items-center gap-3.5 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                    >
                      <Avatar name={tenant.full_name} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-title text-title-md text-on-surface truncate">
                            {tenant.full_name}
                          </span>
                          {isArchived ? (
                            <Badge tone="neutral">
                              <Archive className="mr-1 h-3 w-3" aria-hidden="true" />
                              Archived
                            </Badge>
                          ) : activeCount > 0 ? (
                            <StatusChip
                              status="occupied"
                              label={activeCount > 1 ? `Active (${activeCount})` : 'Active'}
                            />
                          ) : (
                            <StatusChip status="vacant" label="Past / Unassigned" />
                          )}
                          {maskedId && !isArchived && (
                            <span className="hidden sm:inline-flex items-center gap-1 rounded bg-paid-container/70 px-1.5 py-0.5 font-label text-[11px] text-paid-on-container">
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              KYC
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-body text-label-sm text-on-surface-variant truncate">
                          {renderFlatLabel(tenant)} ·{' '}
                          <span className="font-mono text-mono-sm tabular-nums">
                            {tenant.phone}
                          </span>
                          {maskedId ? (
                            <>
                              {' '}
                              · <span className="font-mono text-mono-sm">ID {maskedId}</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={formatTelHref(tenant.phone)}
                        aria-label={`Call ${tenant.full_name}`}
                        title={`Call ${tenant.phone}`}
                        className="flex h-11 w-11 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-primary hover:bg-surface-container-low transition-colors duration-state-change ease-state-change"
                      >
                        <Phone className="h-4 w-4" aria-hidden="true" />
                      </a>
                      <a
                        href={formatWhatsAppHref(tenant.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`WhatsApp ${tenant.full_name}`}
                        title="Open in WhatsApp"
                        className="flex h-11 w-11 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-paid hover:bg-paid-container/40 transition-colors duration-state-change ease-state-change"
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </Card>

            {tenantsQuery.hasNextPage && (
              <div className="flex justify-center pt-2">
                <Button
                  variant="secondary"
                  loading={tenantsQuery.isFetchingNextPage}
                  onClick={() => {
                    void tenantsQuery.fetchNextPage();
                  }}
                >
                  Load more tenants
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Mobile FAB */}
      <button
        type="button"
        aria-label="Add tenant"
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

      <TenantFormSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        onSuccess={(created) => navigate(`/tenants/${created.id}`)}
      />
    </>
  );
}
