import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ledgerKeys } from '@/features/ledger/api';
import { tenancyKeys } from '@/features/tenancies/api';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  CancelPayload,
  ChargeCreatePayload,
  ChargeOut,
  ChargePage,
  ChargeStatus,
  ChargeType,
  ChargeUpdatePayload,
} from './schemas';

export interface ChargesListParams {
  tenancyId?: string;
  propertyId?: string;
  type?: ChargeType;
  status?: ChargeStatus;
  overdue?: boolean;
  period?: string;
  limit?: number;
  cursor?: string;
}

export const chargeKeys = {
  all: ['charges'] as const,
  lists: () => [...chargeKeys.all, 'list'] as const,
  list: (params: ChargesListParams) => [...chargeKeys.lists(), params] as const,
  details: () => [...chargeKeys.all, 'detail'] as const,
  detail: (id: string) => [...chargeKeys.details(), id] as const,
};

function buildChargesQueryString(params: ChargesListParams): string {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 50));
  if (params.tenancyId) sp.set('tenancy_id', params.tenancyId);
  if (params.propertyId) sp.set('property_id', params.propertyId);
  if (params.type) sp.set('type', params.type);
  if (params.status) sp.set('status', params.status);
  if (params.overdue !== undefined) sp.set('overdue', String(params.overdue));
  if (params.period) sp.set('period', params.period);
  if (params.cursor) sp.set('cursor', params.cursor);
  return sp.toString();
}

export function fetchChargesList(params: ChargesListParams = {}): Promise<ChargePage> {
  const qs = buildChargesQueryString(params);
  return apiClient.get<ChargePage>(`/charges?${qs}`);
}

export function fetchCharge(id: string): Promise<ChargeOut> {
  return apiClient.get<ChargeOut>(`/charges/${encodeURIComponent(id)}`);
}

export function useChargesListQuery(params: ChargesListParams = {}, enabled = true) {
  return useQuery({
    queryKey: chargeKeys.list(params),
    queryFn: () => fetchChargesList(params),
    enabled,
  });
}

export function useChargeQuery(id: string | undefined) {
  return useQuery({
    queryKey: chargeKeys.detail(id ?? ''),
    queryFn: () => fetchCharge(id!),
    enabled: Boolean(id),
  });
}

function invalidateAfterChargeChange(
  qc: ReturnType<typeof useQueryClient>,
  tenancyId?: string,
  chargeId?: string
) {
  if (chargeId) {
    void qc.invalidateQueries({ queryKey: chargeKeys.detail(chargeId) });
  }
  void qc.invalidateQueries({ queryKey: chargeKeys.lists() });
  void qc.invalidateQueries({ queryKey: ledgerKeys.all });
  void qc.invalidateQueries({ queryKey: ['payments'] });
  if (tenancyId) {
    void qc.invalidateQueries({ queryKey: tenancyKeys.detail(tenancyId) });
  }
  void qc.invalidateQueries({ queryKey: ['dashboard'] });
  void qc.invalidateQueries({ queryKey: ['deposits'] });
}

export function useCreateChargeMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ChargeCreatePayload) => apiClient.post<ChargeOut>('/charges', payload),
    onSuccess: (created) => {
      qc.setQueryData(chargeKeys.detail(created.id), created);
      invalidateAfterChargeChange(qc, created.tenancy_id, created.id);
    },
  });
}

export function useUpdateChargeMutation(chargeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ChargeUpdatePayload) =>
      apiClient.patch<ChargeOut>(`/charges/${encodeURIComponent(chargeId)}`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(chargeKeys.detail(chargeId), updated);
      invalidateAfterChargeChange(qc, updated.tenancy_id, updated.id);
    },
  });
}

export function useCancelChargeMutation(chargeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CancelPayload) =>
      apiClient.post<ChargeOut>(`/charges/${encodeURIComponent(chargeId)}/cancel`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(chargeKeys.detail(chargeId), updated);
      invalidateAfterChargeChange(qc, updated.tenancy_id, updated.id);
    },
  });
}

export function mapChargeApiError(err: unknown): { code?: string; message: string } {
  if (!isApiError(err)) {
    return { message: 'Unable to update charge. Please try again.' };
  }
  switch (err.code) {
    case 'charge_cancelled':
      return {
        code: err.code,
        message: 'This charge has already been cancelled and cannot be modified.',
      };
    case 'not_found':
      return {
        code: err.code,
        message: 'Charge or tenancy could not be found.',
      };
    case 'conflict':
      return {
        code: err.code,
        message: err.message || 'This charge cannot be modified due to a tenancy conflict.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
