import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { propertyKeys } from '@/features/properties/api';
import type { CursorPage } from '@/features/properties/schemas';
import { tenantKeys } from '@/features/tenants/api';
import { unitKeys } from '@/features/units/api';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  EndTenancyPayload,
  RentRevisionCreatePayload,
  TenancyCreatePayload,
  TenancyOut,
  TenancyPreviewRequest,
  TenancyPreviewResponse,
  TenancyStatus,
  TenancyUpdatePayload,
} from './schemas';

export interface TenanciesListParams {
  status?: TenancyStatus | 'all';
  unitId?: string;
  tenantId?: string;
  limit?: number;
}

export const tenancyKeys = {
  all: ['tenancies'] as const,
  lists: () => [...tenancyKeys.all, 'list'] as const,
  list: (params: TenanciesListParams) => [...tenancyKeys.lists(), params] as const,
  details: () => [...tenancyKeys.all, 'detail'] as const,
  detail: (id: string) => [...tenancyKeys.details(), id] as const,
  unitHistory: (unitId: string) => [...tenancyKeys.all, 'unit-history', unitId] as const,
  tenantHistory: (tenantId: string) => [...tenancyKeys.all, 'tenant-history', tenantId] as const,
  preview: (payload: TenancyPreviewRequest) => [...tenancyKeys.all, 'preview', payload] as const,
};

function buildTenanciesQueryString(params: TenanciesListParams): string {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 50));
  if (params.status && params.status !== 'all') sp.set('status', params.status);
  if (params.unitId) sp.set('unit_id', params.unitId);
  if (params.tenantId) sp.set('tenant_id', params.tenantId);
  return sp.toString();
}

export async function fetchTenanciesList(
  params: TenanciesListParams = {}
): Promise<CursorPage<TenancyOut>> {
  const qs = buildTenanciesQueryString(params);
  return apiClient.get<CursorPage<TenancyOut>>(`/tenancies?${qs}`);
}

export function fetchTenancy(id: string): Promise<TenancyOut> {
  return apiClient.get<TenancyOut>(`/tenancies/${encodeURIComponent(id)}`);
}

export async function fetchUnitTenancies(unitId: string): Promise<TenancyOut[]> {
  const res = await apiClient.get<TenancyOut[] | CursorPage<TenancyOut>>(
    `/units/${encodeURIComponent(unitId)}/tenancies`
  );
  return Array.isArray(res) ? res : res.items;
}

export async function fetchTenantTenancies(tenantId: string): Promise<TenancyOut[]> {
  const res = await apiClient.get<TenancyOut[] | CursorPage<TenancyOut>>(
    `/tenants/${encodeURIComponent(tenantId)}/tenancies`
  );
  return Array.isArray(res) ? res : res.items;
}

export function fetchTenancyPreview(
  payload: TenancyPreviewRequest
): Promise<TenancyPreviewResponse> {
  return apiClient.post<TenancyPreviewResponse>('/tenancies/preview', payload);
}

export function useTenanciesListQuery(params: TenanciesListParams = {}, enabled = true) {
  return useQuery({
    queryKey: tenancyKeys.list(params),
    queryFn: () => fetchTenanciesList(params),
    enabled,
  });
}

export function useTenancyQuery(id: string | undefined) {
  return useQuery({
    queryKey: tenancyKeys.detail(id ?? ''),
    queryFn: () => fetchTenancy(id!),
    enabled: Boolean(id),
  });
}

export function useUnitTenanciesQuery(unitId: string | undefined) {
  return useQuery({
    queryKey: tenancyKeys.unitHistory(unitId ?? ''),
    queryFn: () => fetchUnitTenancies(unitId!),
    enabled: Boolean(unitId),
  });
}

export function useTenantTenanciesHistoryQuery(tenantId: string | undefined) {
  return useQuery({
    queryKey: tenancyKeys.tenantHistory(tenantId ?? ''),
    queryFn: () => fetchTenantTenancies(tenantId!),
    enabled: Boolean(tenantId),
  });
}

export function useTenancyPreviewQuery(payload: TenancyPreviewRequest | null) {
  return useQuery({
    queryKey: payload ? tenancyKeys.preview(payload) : [...tenancyKeys.all, 'preview', 'idle'],
    queryFn: () => fetchTenancyPreview(payload!),
    enabled: Boolean(payload),
    staleTime: 30_000,
  });
}

export function useCreateTenancyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: TenancyCreatePayload) =>
      apiClient.post<TenancyOut>('/tenancies', payload),
    onSuccess: (created) => {
      qc.setQueryData(tenancyKeys.detail(created.id), created);
      void qc.invalidateQueries({ queryKey: tenancyKeys.all });
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.all });
      void qc.invalidateQueries({ queryKey: tenantKeys.all });
    },
  });
}

export function useUpdateTenancyMutation(tenancyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: TenancyUpdatePayload) =>
      apiClient.patch<TenancyOut>(`/tenancies/${encodeURIComponent(tenancyId)}`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(tenancyKeys.detail(tenancyId), updated);
      void qc.invalidateQueries({ queryKey: tenancyKeys.all });
      void qc.invalidateQueries({ queryKey: unitKeys.detail(updated.unit_id) });
    },
  });
}

export function useAddRentRevisionMutation(tenancyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: RentRevisionCreatePayload) =>
      apiClient.post<TenancyOut>(
        `/tenancies/${encodeURIComponent(tenancyId)}/rent-revisions`,
        payload
      ),
    onSuccess: (updated) => {
      qc.setQueryData(tenancyKeys.detail(tenancyId), updated);
      void qc.invalidateQueries({ queryKey: tenancyKeys.all });
      void qc.invalidateQueries({ queryKey: unitKeys.all });
    },
  });
}

export function useDeleteRentRevisionMutation(tenancyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (index: number) =>
      apiClient.delete<TenancyOut>(
        `/tenancies/${encodeURIComponent(tenancyId)}/rent-revisions/${index}`
      ),
    onSuccess: (updated) => {
      qc.setQueryData(tenancyKeys.detail(tenancyId), updated);
      void qc.invalidateQueries({ queryKey: tenancyKeys.all });
      void qc.invalidateQueries({ queryKey: unitKeys.all });
    },
  });
}

export function useEndTenancyMutation(tenancyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: EndTenancyPayload) =>
      apiClient.post<TenancyOut>(`/tenancies/${encodeURIComponent(tenancyId)}/end`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(tenancyKeys.detail(tenancyId), updated);
      void qc.invalidateQueries({ queryKey: tenancyKeys.all });
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.all });
      void qc.invalidateQueries({ queryKey: tenantKeys.all });
    },
  });
}

export function mapTenancyApiError(err: unknown): {
  code?: string;
  message: string;
  requiresForce?: boolean;
} {
  if (!isApiError(err)) {
    return { message: 'Unable to complete tenancy action. Please try again.' };
  }
  switch (err.code) {
    case 'unit_has_active_tenancy':
      return {
        code: err.code,
        message:
          'This flat already has an active tenancy. End the current tenancy first before creating another active one.',
      };
    case 'tenancy_dates_overlap':
      return {
        code: err.code,
        message:
          'These tenancy dates overlap with an existing tenancy on this flat. Choose a non-overlapping start or end date.',
      };
    case 'billing_day_locked':
      return {
        code: err.code,
        message: 'Billing day cannot be changed after the first rent charge has been generated.',
      };
    case 'rent_revision_invalid':
      return {
        code: err.code,
        message: err.message || 'Check the effective date and rent amount for this revision.',
        requiresForce:
          err.message.toLowerCase().includes('force') ||
          err.message.toLowerCase().includes('generated'),
      };
    default:
      return { code: err.code, message: err.message };
  }
}
