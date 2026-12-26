import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  CursorPage,
  PropertyCreatePayload,
  PropertyOut,
  PropertyUpdatePayload,
} from './schemas';

export interface PropertiesListParams {
  q?: string;
  includeArchived?: boolean;
  limit?: number;
}

export const propertyKeys = {
  all: ['properties'] as const,
  lists: () => [...propertyKeys.all, 'list'] as const,
  list: (params: PropertiesListParams) => [...propertyKeys.lists(), params] as const,
  details: () => [...propertyKeys.all, 'detail'] as const,
  detail: (id: string) => [...propertyKeys.details(), id] as const,
};

function buildPropertiesQueryString(params: PropertiesListParams, cursor?: string | null): string {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (cursor) sp.set('cursor', cursor);
  if (params.q && params.q.trim()) sp.set('q', params.q.trim());
  if (params.includeArchived) sp.set('include_archived', 'true');
  return sp.toString();
}

export function fetchPropertiesPage(
  params: PropertiesListParams,
  cursor?: string | null
): Promise<CursorPage<PropertyOut>> {
  const qs = buildPropertiesQueryString(params, cursor);
  return apiClient.get<CursorPage<PropertyOut>>(`/properties?${qs}`);
}

export function fetchProperty(id: string): Promise<PropertyOut> {
  return apiClient.get<PropertyOut>(`/properties/${encodeURIComponent(id)}`);
}

export function useInfinitePropertiesQuery(params: PropertiesListParams) {
  return useInfiniteQuery({
    queryKey: propertyKeys.list(params),
    queryFn: ({ pageParam }) => fetchPropertiesPage(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
}

export function usePropertyQuery(id: string | undefined) {
  return useQuery({
    queryKey: propertyKeys.detail(id ?? ''),
    queryFn: () => fetchProperty(id!),
    enabled: Boolean(id),
  });
}

export function useCreatePropertyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: PropertyCreatePayload) =>
      apiClient.post<PropertyOut>('/properties', payload),
    onSuccess: (created) => {
      qc.setQueryData(propertyKeys.detail(created.id), created);
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
    },
  });
}

export function useUpdatePropertyMutation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: PropertyUpdatePayload) =>
      apiClient.patch<PropertyOut>(`/properties/${encodeURIComponent(id)}`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(propertyKeys.detail(id), updated);
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
      void qc.invalidateQueries({ queryKey: ['units'] });
    },
  });
}

export function useArchivePropertyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.post<PropertyOut>(`/properties/${encodeURIComponent(id)}/archive`),
    onSuccess: (updated) => {
      qc.setQueryData(propertyKeys.detail(updated.id), updated);
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
      void qc.invalidateQueries({ queryKey: ['units'] });
    },
  });
}

export function useUnarchivePropertyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.post<PropertyOut>(`/properties/${encodeURIComponent(id)}/unarchive`),
    onSuccess: (updated) => {
      qc.setQueryData(propertyKeys.detail(updated.id), updated);
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
      void qc.invalidateQueries({ queryKey: ['units'] });
    },
  });
}

export function useDeletePropertyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete<void>(`/properties/${encodeURIComponent(id)}`),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: propertyKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
    },
  });
}

export function mapPropertyApiError(err: unknown): {
  field?: 'name';
  message: string;
  code?: string;
} {
  if (!isApiError(err)) {
    return { message: 'Unable to save property. Please try again.' };
  }
  switch (err.code) {
    case 'property_name_taken':
      return {
        field: 'name',
        code: err.code,
        message: 'You already have an active property with this name.',
      };
    case 'unit_has_active_tenancy':
      return {
        code: err.code,
        message:
          'This property has flats with active tenancies. End those tenancies before archiving.',
      };
    case 'entity_in_use':
      return {
        code: err.code,
        message:
          'This property has flats or historical records and cannot be permanently deleted. Archive it instead to hide it while preserving history.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
