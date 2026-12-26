import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { propertyKeys } from '@/features/properties/api';
import type { CursorPage } from '@/features/properties/schemas';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  BulkUnitsCreatePayload,
  BulkUnitsResponse,
  OccupancyStatus,
  UnitCreatePayload,
  UnitOut,
  UnitUpdatePayload,
} from './schemas';

export interface UnitsListParams {
  propertyId?: string;
  occupancy?: OccupancyStatus | 'all';
  q?: string;
  includeArchived?: boolean;
  limit?: number;
}

export const unitKeys = {
  all: ['units'] as const,
  lists: () => [...unitKeys.all, 'list'] as const,
  list: (params: UnitsListParams) => [...unitKeys.lists(), params] as const,
  propertyLists: (propertyId: string) => [...unitKeys.all, 'property', propertyId] as const,
  details: () => [...unitKeys.all, 'detail'] as const,
  detail: (id: string) => [...unitKeys.details(), id] as const,
};

function buildUnitsQueryString(params: UnitsListParams, cursor?: string | null): string {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (cursor) sp.set('cursor', cursor);
  if (params.propertyId) sp.set('property_id', params.propertyId);
  if (params.occupancy && params.occupancy !== 'all') sp.set('occupancy', params.occupancy);
  if (params.q && params.q.trim()) sp.set('q', params.q.trim());
  if (params.includeArchived) sp.set('include_archived', 'true');
  return sp.toString();
}

export function fetchUnitsPage(
  params: UnitsListParams,
  cursor?: string | null
): Promise<CursorPage<UnitOut>> {
  const qs = buildUnitsQueryString(params, cursor);
  return apiClient.get<CursorPage<UnitOut>>(`/units?${qs}`);
}

export function fetchPropertyUnitsPage(
  propertyId: string,
  params: Omit<UnitsListParams, 'propertyId'>,
  cursor?: string | null
): Promise<CursorPage<UnitOut>> {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (cursor) sp.set('cursor', cursor);
  if (params.occupancy && params.occupancy !== 'all') sp.set('occupancy', params.occupancy);
  if (params.q && params.q.trim()) sp.set('q', params.q.trim());
  if (params.includeArchived) sp.set('include_archived', 'true');
  return apiClient.get<CursorPage<UnitOut>>(
    `/properties/${encodeURIComponent(propertyId)}/units?${sp.toString()}`
  );
}

export function fetchUnit(id: string): Promise<UnitOut> {
  return apiClient.get<UnitOut>(`/units/${encodeURIComponent(id)}`);
}

export function useInfiniteUnitsQuery(params: UnitsListParams) {
  return useInfiniteQuery({
    queryKey: unitKeys.list(params),
    queryFn: ({ pageParam }) => fetchUnitsPage(params, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
}

export function useInfinitePropertyUnitsQuery(
  propertyId: string | undefined,
  params: Omit<UnitsListParams, 'propertyId'> = {}
) {
  return useInfiniteQuery({
    queryKey: [...unitKeys.propertyLists(propertyId ?? ''), params] as const,
    queryFn: ({ pageParam }) => fetchPropertyUnitsPage(propertyId!, params, pageParam),
    enabled: Boolean(propertyId),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
}

export function useUnitQuery(id: string | undefined) {
  return useQuery({
    queryKey: unitKeys.detail(id ?? ''),
    queryFn: () => fetchUnit(id!),
    enabled: Boolean(id),
  });
}

export function useCreateUnitMutation(propertyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: UnitCreatePayload) =>
      apiClient.post<UnitOut>(`/properties/${encodeURIComponent(propertyId)}/units`, payload),
    onSuccess: (created) => {
      qc.setQueryData(unitKeys.detail(created.id), created);
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.detail(propertyId) });
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
    },
  });
}

export function useBulkCreateUnitsMutation(propertyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: BulkUnitsCreatePayload): Promise<UnitOut[]> => {
      const res = await apiClient.post<BulkUnitsResponse | UnitOut[]>(
        `/properties/${encodeURIComponent(propertyId)}/units/bulk`,
        payload
      );
      return Array.isArray(res) ? res : res.items;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.detail(propertyId) });
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
    },
  });
}

export function useUpdateUnitMutation(unitId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: UnitUpdatePayload) =>
      apiClient.patch<UnitOut>(`/units/${encodeURIComponent(unitId)}`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(unitKeys.detail(unitId), updated);
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.detail(updated.property_id) });
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
    },
  });
}

export function useArchiveUnitMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (unitId: string) =>
      apiClient.post<UnitOut>(`/units/${encodeURIComponent(unitId)}/archive`),
    onSuccess: (updated) => {
      qc.setQueryData(unitKeys.detail(updated.id), updated);
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.detail(updated.property_id) });
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
    },
  });
}

export function useUnarchiveUnitMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (unitId: string) =>
      apiClient.post<UnitOut>(`/units/${encodeURIComponent(unitId)}/unarchive`),
    onSuccess: (updated) => {
      qc.setQueryData(unitKeys.detail(updated.id), updated);
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.detail(updated.property_id) });
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
    },
  });
}

export function useDeleteUnitMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (unit: { id: string; property_id: string }) =>
      apiClient.delete<void>(`/units/${encodeURIComponent(unit.id)}`),
    onSuccess: (_data, unit) => {
      qc.removeQueries({ queryKey: unitKeys.detail(unit.id) });
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.detail(unit.property_id) });
      void qc.invalidateQueries({ queryKey: propertyKeys.lists() });
    },
  });
}

export function mapUnitApiError(err: unknown): { field?: 'name'; message: string; code?: string } {
  if (!isApiError(err)) {
    return { message: 'Unable to save flat. Please try again.' };
  }
  switch (err.code) {
    case 'unit_name_taken':
      return {
        field: 'name',
        code: err.code,
        message: 'This property already has an active flat with this name.',
      };
    case 'unit_has_active_tenancy':
      return {
        code: err.code,
        message: 'Cannot archive a flat with an active tenancy. End the tenancy first.',
      };
    case 'entity_in_use':
      return {
        code: err.code,
        message:
          'This flat has past tenancies or ledger history and cannot be permanently deleted. Archive it instead to hide it while preserving full history.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
