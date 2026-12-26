import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  DashboardSummaryRead,
  OverduePage,
  OverdueSort,
  RecentPaymentsResponse,
  UpcomingDuesResponse,
  VacantUnitsResponse,
  WhoOwesPage,
  WhoOwesSort,
} from './schemas';

export interface DashboardScopeParams {
  propertyId?: string;
  month?: string;
}

export interface OverdueQueryParams {
  propertyId?: string;
  sort?: OverdueSort;
  limit?: number;
}

export interface WhoOwesQueryParams {
  propertyId?: string;
  sort?: WhoOwesSort;
  limit?: number;
}

export const dashboardKeys = {
  all: ['dashboard'] as const,
  summary: (params: DashboardScopeParams) => [...dashboardKeys.all, 'summary', params] as const,
  overdue: (params: OverdueQueryParams) => [...dashboardKeys.all, 'overdue', params] as const,
  whoOwes: (params: WhoOwesQueryParams) => [...dashboardKeys.all, 'who-owes', params] as const,
  recentPayments: (params: { propertyId?: string; limit?: number }) =>
    [...dashboardKeys.all, 'recent-payments', params] as const,
  upcomingDues: (params: { propertyId?: string; days?: number }) =>
    [...dashboardKeys.all, 'upcoming-dues', params] as const,
  vacantUnits: (params: { propertyId?: string }) =>
    [...dashboardKeys.all, 'vacant-units', params] as const,
};

export function fetchDashboardSummary(
  params: DashboardScopeParams = {}
): Promise<DashboardSummaryRead> {
  const sp = new URLSearchParams();
  if (params.propertyId) sp.set('property_id', params.propertyId);
  if (params.month) sp.set('month', params.month);
  const qs = sp.toString();
  return apiClient.get<DashboardSummaryRead>(`/dashboard/summary${qs ? `?${qs}` : ''}`);
}

export function fetchDashboardOverdue(
  params: OverdueQueryParams = {},
  cursor?: string | null
): Promise<OverduePage> {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (params.propertyId) sp.set('property_id', params.propertyId);
  if (params.sort) sp.set('sort', params.sort);
  if (cursor) sp.set('cursor', cursor);
  return apiClient.get<OverduePage>(`/dashboard/overdue?${sp.toString()}`);
}

export function fetchDashboardWhoOwes(
  params: WhoOwesQueryParams = {},
  cursor?: string | null
): Promise<WhoOwesPage> {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (params.propertyId) sp.set('property_id', params.propertyId);
  if (params.sort) sp.set('sort', params.sort);
  if (cursor) sp.set('cursor', cursor);
  return apiClient.get<WhoOwesPage>(`/dashboard/who-owes?${sp.toString()}`);
}

export function fetchRecentPayments(
  params: {
    propertyId?: string;
    limit?: number;
  } = {}
): Promise<RecentPaymentsResponse> {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 8));
  if (params.propertyId) sp.set('property_id', params.propertyId);
  return apiClient.get<RecentPaymentsResponse>(`/dashboard/recent-payments?${sp.toString()}`);
}

export function fetchUpcomingDues(
  params: {
    propertyId?: string;
    days?: number;
  } = {}
): Promise<UpcomingDuesResponse> {
  const sp = new URLSearchParams();
  sp.set('days', String(params.days ?? 7));
  if (params.propertyId) sp.set('property_id', params.propertyId);
  return apiClient.get<UpcomingDuesResponse>(`/dashboard/upcoming-dues?${sp.toString()}`);
}

export function fetchVacantUnits(
  params: {
    propertyId?: string;
  } = {}
): Promise<VacantUnitsResponse> {
  const sp = new URLSearchParams();
  if (params.propertyId) sp.set('property_id', params.propertyId);
  const qs = sp.toString();
  return apiClient.get<VacantUnitsResponse>(`/dashboard/vacant-units${qs ? `?${qs}` : ''}`);
}

export function useDashboardSummaryQuery(params: DashboardScopeParams, enabled = true) {
  return useQuery({
    queryKey: dashboardKeys.summary(params),
    queryFn: () => fetchDashboardSummary(params),
    enabled,
  });
}

export function useDashboardOverdueQuery(params: OverdueQueryParams, enabled = true) {
  return useInfiniteQuery({
    queryKey: dashboardKeys.overdue(params),
    queryFn: ({ pageParam }) => fetchDashboardOverdue(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    enabled,
  });
}

export function useDashboardWhoOwesQuery(params: WhoOwesQueryParams, enabled = true) {
  return useInfiniteQuery({
    queryKey: dashboardKeys.whoOwes(params),
    queryFn: ({ pageParam }) => fetchDashboardWhoOwes(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useRecentPaymentsQuery(
  params: { propertyId?: string; limit?: number },
  enabled = true
) {
  return useQuery({
    queryKey: dashboardKeys.recentPayments(params),
    queryFn: () => fetchRecentPayments(params),
    enabled,
  });
}

export function useUpcomingDuesQuery(
  params: { propertyId?: string; days?: number },
  enabled = true
) {
  return useQuery({
    queryKey: dashboardKeys.upcomingDues(params),
    queryFn: () => fetchUpcomingDues(params),
    enabled,
  });
}

export function useVacantUnitsQuery(params: { propertyId?: string }, enabled = true) {
  return useQuery({
    queryKey: dashboardKeys.vacantUnits(params),
    queryFn: () => fetchVacantUnits(params),
    enabled,
  });
}

export function mapDashboardApiError(err: unknown): {
  code?: string;
  message: string;
  requestId?: string;
} {
  if (!isApiError(err)) {
    return { message: 'Unable to load dashboard right now. Please try again.' };
  }
  return {
    code: err.code,
    message: err.message,
    requestId: err.requestId,
  };
}
