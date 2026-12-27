import { History } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { Skeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { Card } from '@/components/ui/Card';
import { TimelineRow } from '@/components/ui/TimelineRow';
import { isApiError } from '@/lib/apiClient';
import { formatDate } from '@/lib/format';
import { useUnitTenanciesQuery } from './api';
import { getTenancyTenantName, TENANCY_STATUS_LABELS, type TenancyStatus } from './schemas';

function getTone(status: TenancyStatus): 'primary' | 'warning' | 'neutral' {
  if (status === 'active') return 'primary';
  if (status === 'upcoming') return 'warning';
  return 'neutral';
}

function getStatusChipKind(status: TenancyStatus): 'occupied' | 'due' | 'vacant' {
  if (status === 'active') return 'occupied';
  if (status === 'upcoming') return 'due';
  return 'vacant';
}

export interface FlatHistoryTimelineProps {
  unitId: string;
}

export function FlatHistoryTimeline({ unitId }: FlatHistoryTimelineProps) {
  const historyQuery = useUnitTenanciesQuery(unitId);
  const items = historyQuery.data ?? [];

  return (
    <Card className="space-y-3" data-slot="tenancy-history">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
          <h2 className="font-headline text-title-md text-on-surface">
            Tenancy History {items.length > 0 ? `(${items.length})` : ''}
          </h2>
        </div>
      </div>

      {historyQuery.isPending ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading tenancy history">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : historyQuery.isError ? (
        <ErrorState
          title="Could not load flat history"
          message={
            isApiError(historyQuery.error)
              ? historyQuery.error.message
              : 'Unable to fetch flat tenancy history.'
          }
          onRetry={() => {
            void historyQuery.refetch();
          }}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="No past or current tenancies"
          description="Once you assign a tenant to this flat, the complete occupant timeline will be recorded here."
        />
      ) : (
        <div>
          {items.map((tenancy, idx) => (
            <TimelineRow
              key={tenancy.id}
              date={tenancy.start_date}
              tone={getTone(tenancy.status)}
              isEdited={Boolean(tenancy.is_edited)}
              isLast={idx === items.length - 1}
              title={getTenancyTenantName(tenancy)}
              subtitle={`${formatDate(tenancy.start_date)} – ${
                tenancy.end_date ? formatDate(tenancy.end_date) : 'Present'
              }`}
              trailing={
                <div className="flex flex-col items-end gap-1">
                  <div className="font-mono text-mono-sm font-semibold text-on-surface tabular-nums">
                    <MoneyText paise={tenancy.current_rent_paise} size="sm" className="text-xs" />
                    <span className="text-on-surface-variant">/mo</span>
                  </div>
                  <StatusChip
                    status={getStatusChipKind(tenancy.status)}
                    label={TENANCY_STATUS_LABELS[tenancy.status]}
                  />
                </div>
              }
            >
              <Link
                to={`/tenancies/${tenancy.id}`}
                className="inline-flex items-center font-label text-label-sm font-semibold text-primary hover:underline"
              >
                View tenancy details →
              </Link>
            </TimelineRow>
          ))}
        </div>
      )}
    </Card>
  );
}
