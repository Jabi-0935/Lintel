import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CursorPage } from '@/features/properties/schemas';
import { apiClient, isApiError } from '@/lib/apiClient';
import type { TenantCreatePayload, TenantOut, TenantUpdatePayload } from './schemas';

export interface TenantsListParams {
  q?: string;
  includeArchived?: boolean;
  limit?: number;
}

export const tenantKeys = {
  all: ['tenants'] as const,
  lists: () => [...tenantKeys.all, 'list'] as const,
  list: (params: TenantsListParams) => [...tenantKeys.lists(), params] as const,
  details: () => [...tenantKeys.all, 'detail'] as const,
  detail: (id: string) => [...tenantKeys.details(), id] as const,
  tenancies: (id: string) => [...tenantKeys.detail(id), 'tenancies'] as const,
};

function buildTenantsQueryString(params: TenantsListParams, cursor?: string | null): string {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (cursor) sp.set('cursor', cursor);
  if (params.q && params.q.trim()) sp.set('q', params.q.trim());
  if (params.includeArchived) sp.set('include_archived', 'true');
  return sp.toString();
}

export function fetchTenantsPage(
  params: TenantsListParams,
  cursor?: string | null
): Promise<CursorPage<TenantOut>> {
  const qs = buildTenantsQueryString(params, cursor);
  return apiClient.get<CursorPage<TenantOut>>(`/tenants?${qs}`);
}

export function fetchTenant(id: string): Promise<TenantOut> {
  return apiClient.get<TenantOut>(`/tenants/${encodeURIComponent(id)}`);
}

export function useInfiniteTenantsQuery(params: TenantsListParams) {
  return useInfiniteQuery({
    queryKey: tenantKeys.list(params),
    queryFn: ({ pageParam }) => fetchTenantsPage(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
}

export function useTenantQuery(id: string | undefined) {
  return useQuery({
    queryKey: tenantKeys.detail(id ?? ''),
    queryFn: () => fetchTenant(id!),
    enabled: Boolean(id),
  });
}

export function useCreateTenantMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: TenantCreatePayload) => apiClient.post<TenantOut>('/tenants', payload),
    onSuccess: (created) => {
      qc.setQueryData(tenantKeys.detail(created.id), created);
      void qc.invalidateQueries({ queryKey: tenantKeys.lists() });
    },
  });
}

export function useUpdateTenantMutation(tenantId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: TenantUpdatePayload) =>
      apiClient.patch<TenantOut>(`/tenants/${encodeURIComponent(tenantId)}`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(tenantKeys.detail(tenantId), updated);
      void qc.invalidateQueries({ queryKey: tenantKeys.lists() });
    },
  });
}

export function useArchiveTenantMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tenantId: string) =>
      apiClient.post<TenantOut>(`/tenants/${encodeURIComponent(tenantId)}/archive`),
    onSuccess: (updated) => {
      qc.setQueryData(tenantKeys.detail(updated.id), updated);
      void qc.invalidateQueries({ queryKey: tenantKeys.lists() });
    },
  });
}

export function useUnarchiveTenantMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tenantId: string) =>
      apiClient.post<TenantOut>(`/tenants/${encodeURIComponent(tenantId)}/unarchive`),
    onSuccess: (updated) => {
      qc.setQueryData(tenantKeys.detail(updated.id), updated);
      void qc.invalidateQueries({ queryKey: tenantKeys.lists() });
    },
  });
}

export function useDeleteTenantMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tenantId: string) =>
      apiClient.delete<void>(`/tenants/${encodeURIComponent(tenantId)}`),
    onSuccess: (_data, tenantId) => {
      qc.removeQueries({ queryKey: tenantKeys.detail(tenantId) });
      void qc.invalidateQueries({ queryKey: tenantKeys.lists() });
    },
  });
}

export function mapTenantApiError(err: unknown): {
  field?: 'full_name' | 'phone' | 'email';
  message: string;
  code?: string;
} {
  if (!isApiError(err)) {
    return { message: 'Unable to save tenant. Please try again.' };
  }
  switch (err.code) {
    case 'entity_in_use':
      return {
        code: err.code,
        message:
          'This tenant has tenancy history and cannot be permanently deleted. Archive the profile instead to preserve records.',
      };
    case 'validation_error':
      return {
        code: err.code,
        message: err.message || 'Please review the highlighted tenant details.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
