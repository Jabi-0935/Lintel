import { useQuery } from '@tanstack/react-query';
import { Building2, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { HealthResponse } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatCard } from '@/components/StatCard';
import { Button } from '@/components/ui/Button';
import { apiClient, isApiError } from '@/lib/apiClient';
import { useAuth } from '@/lib/auth';
import { formatDate } from '@/lib/format';
import { useIsDesktop } from '@/lib/utils';

function getGreeting(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function HomeStubPage() {
  const { user } = useAuth();
  const isDesktop = useIsDesktop();
  const firstName = user?.name?.trim().split(/\s+/)[0] || 'Owner';
  const monthLabel = formatDate(new Date().toISOString().slice(0, 10), { style: 'monthYear' });
  const greeting = getGreeting(new Date().getHours());

  const healthQuery = useQuery({
    queryKey: ['system', 'health'],
    queryFn: () => apiClient.get<HealthResponse>('/health', { skipAuth: true }),
    staleTime: 60_000,
    retry: 1,
  });

  return (
    <>
      <PageHeader
        title="Home"
        subtitle={isDesktop ? `${monthLabel} · Owner overview` : monthLabel}
        actions={
          <Link to="/properties" className="hidden lg:inline-flex">
            <Button leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}>Add property</Button>
          </Link>
        }
      />

      <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-4 lg:space-y-5 lg:px-7 lg:py-6">
        {healthQuery.isPending ? (
          <PageSkeleton />
        ) : healthQuery.isError ? (
          <ErrorState
            title="Unable to load dashboard"
            message={
              isApiError(healthQuery.error)
                ? healthQuery.error.message
                : 'Unable to reach the server.'
            }
            requestId={isApiError(healthQuery.error) ? healthQuery.error.requestId : undefined}
            onRetry={() => {
              void healthQuery.refetch();
            }}
          />
        ) : (
          <>
            {/* Mobile Hero Summary Card */}
            <div className="rounded-xl bg-gradient-to-br from-brand-600 to-brand-700 p-5 text-white shadow-md lg:hidden">
              <p className="text-sm font-medium text-brand-100">
                {greeting}, {firstName}
              </p>
              <div className="mt-2">
                <MoneyText paise={0} size="hero" tone="inverse" />
              </div>
              <p className="mt-1.5 text-xs text-brand-100/90">
                Expected this month · Add your first flat to begin
              </p>
            </div>

            {/* Desktop 3-column StatCards */}
            <div className="hidden gap-4 lg:grid lg:grid-cols-3">
              <StatCard
                label="Collected this month"
                moneyPaise={0}
                sublabel="No active tenancies yet"
              />
              <StatCard label="Overdue" moneyPaise={0} sublabel="0 tenancies" />
              <StatCard label="Occupancy" value="0 / 0" sublabel="0 properties" />
            </div>

            {/* Empty Onboarding CTA */}
            <EmptyState
              icon={<Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
              title={isDesktop ? `Welcome to House, ${firstName}` : 'Add your first property'}
              description={
                isDesktop
                  ? 'Your rent ledger is ready. Add your first property and flats to start tracking tenancies, monthly rent, and utility bills.'
                  : 'Start by adding an apartment building, independent house, or villa, then add flats and tenants.'
              }
              action={
                <Link to="/properties" className="block sm:inline-block">
                  <Button fullWidth leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}>
                    {isDesktop ? 'Add your first property' : 'Add property'}
                  </Button>
                </Link>
              }
            />
          </>
        )}
      </div>
    </>
  );
}
