import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { chargeKeys } from '@/features/charges/api';
import { ledgerKeys } from '@/features/ledger/api';
import type { UtilityType } from '@/features/properties/schemas';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  BillCancelPayload,
  BillCreatePayload,
  BillOut,
  BillPage,
  BillPreviewSplitOut,
  BillPreviewSplitPayload,
  BillUpdatePayload,
} from './schemas';

export interface BillsListParams {
  propertyId?: string;
  unitId?: string;
  tenancyId?: string;
  type?: UtilityType | 'all';
  period?: string;
  includeCancelled?: boolean;
  limit?: number;
  cursor?: string;
}

export const billKeys = {
  all: ['bills'] as const,
  lists: () => [...billKeys.all, 'list'] as const,
  list: (params: BillsListParams) => [...billKeys.lists(), params] as const,
  details: () => [...billKeys.all, 'detail'] as const,
  detail: (id: string) => [...billKeys.details(), id] as const,
  previews: () => [...billKeys.all, 'preview-split'] as const,
  previewSplit: (payload: BillPreviewSplitPayload) => [...billKeys.previews(), payload] as const,
};

function buildBillsQueryString(params: BillsListParams, cursorOverride?: string): string {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (params.propertyId && params.propertyId !== 'all') sp.set('property_id', params.propertyId);
  if (params.unitId) sp.set('unit_id', params.unitId);
  if (params.tenancyId) sp.set('tenancy_id', params.tenancyId);
  if (params.type && params.type !== 'all') sp.set('type', params.type);
  if (params.period) sp.set('period', params.period);
  if (params.includeCancelled !== undefined) {
    sp.set('include_cancelled', String(params.includeCancelled));
  }
  const cursor = cursorOverride ?? params.cursor;
  if (cursor) sp.set('cursor', cursor);
  return sp.toString();
}

export function fetchBillsList(params: BillsListParams = {}): Promise<BillPage> {
  const qs = buildBillsQueryString(params);
  return apiClient.get<BillPage>(`/bills?${qs}`);
}

export function fetchBill(id: string): Promise<BillOut> {
  return apiClient.get<BillOut>(`/bills/${encodeURIComponent(id)}`);
}

export function previewBillSplit(payload: BillPreviewSplitPayload): Promise<BillPreviewSplitOut> {
  return apiClient.post<BillPreviewSplitOut>('/bills/preview-split', payload);
}

export function useBillsListQuery(params: BillsListParams = {}, enabled = true) {
  return useQuery({
    queryKey: billKeys.list(params),
    queryFn: () => fetchBillsList(params),
    enabled,
  });
}

export function useInfiniteBillsQuery(
  params: Omit<BillsListParams, 'cursor'> = {},
  enabled = true
) {
  return useInfiniteQuery({
    queryKey: billKeys.list(params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.get<BillPage>(`/bills?${buildBillsQueryString(params, pageParam)}`),
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    enabled,
  });
}

export function useBillQuery(id: string | undefined) {
  return useQuery({
    queryKey: billKeys.detail(id ?? ''),
    queryFn: () => fetchBill(id!),
    enabled: Boolean(id),
  });
}

export function usePreviewBillSplitQuery(payload: BillPreviewSplitPayload | null, enabled = true) {
  return useQuery({
    queryKey: payload ? billKeys.previewSplit(payload) : [...billKeys.previews(), 'idle'],
    queryFn: () => previewBillSplit(payload!),
    enabled: Boolean(payload && enabled),
    placeholderData: (prev) => prev,
    retry: false,
  });
}

function invalidateAfterBillChange(qc: ReturnType<typeof useQueryClient>, billId?: string) {
  if (billId) {
    void qc.invalidateQueries({ queryKey: billKeys.detail(billId) });
  }
  void qc.invalidateQueries({ queryKey: billKeys.all });
  void qc.invalidateQueries({ queryKey: chargeKeys.all });
  void qc.invalidateQueries({ queryKey: ledgerKeys.all });
  void qc.invalidateQueries({ queryKey: ['dashboard'] });
  void qc.invalidateQueries({ queryKey: ['tenancies'] });
  void qc.invalidateQueries({ queryKey: ['deposits'] });
}

export function useCreateBillMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: BillCreatePayload) => apiClient.post<BillOut>('/bills', payload),
    onSuccess: (created) => {
      qc.setQueryData(billKeys.detail(created.id), created);
      invalidateAfterBillChange(qc, created.id);
    },
  });
}

export function useUpdateBillMutation(billId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: BillUpdatePayload) =>
      apiClient.patch<BillOut>(`/bills/${encodeURIComponent(billId)}`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(billKeys.detail(billId), updated);
      invalidateAfterBillChange(qc, updated.id);
    },
  });
}

export function useCancelBillMutation(billId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload?: BillCancelPayload) =>
      apiClient.post<BillOut>(`/bills/${encodeURIComponent(billId)}/cancel`, payload ?? {}),
    onSuccess: (updated) => {
      qc.setQueryData(billKeys.detail(billId), updated);
      invalidateAfterBillChange(qc, updated.id);
    },
  });
}

export function mapBillApiError(err: unknown): { code?: string; message: string } {
  if (!isApiError(err)) {
    return { message: 'Unable to save utility bill. Please try again.' };
  }
  switch (err.code) {
    case 'bill_period_invalid':
      return {
        code: err.code,
        message: 'Billing period end date must be on or after the start date.',
      };
    case 'bill_split_invalid':
      return {
        code: err.code,
        message: err.message || 'Check the split amounts — flat shares cannot exceed bill total.',
      };
    case 'not_found':
      return {
        code: err.code,
        message: err.message || 'Property, flat, or bill could not be found.',
      };
    case 'conflict':
      return {
        code: err.code,
        message: err.message || 'This bill has already been cancelled and cannot be edited.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
