import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { chargeKeys } from '@/features/charges/api';
import { ledgerKeys } from '@/features/ledger/api';
import { tenancyKeys } from '@/features/tenancies/api';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  CancelPaymentValues,
  PaymentCreatePayload,
  PaymentMode,
  PaymentOut,
  PaymentPage,
  PaymentUpdatePayload,
} from './schemas';

export interface PaymentsListParams {
  tenancyId?: string;
  propertyId?: string;
  mode?: PaymentMode;
  includeCancelled?: boolean;
  limit?: number;
  cursor?: string;
}

export const paymentKeys = {
  all: ['payments'] as const,
  lists: () => [...paymentKeys.all, 'list'] as const,
  list: (params: PaymentsListParams) => [...paymentKeys.lists(), params] as const,
  details: () => [...paymentKeys.all, 'detail'] as const,
  detail: (id: string) => [...paymentKeys.details(), id] as const,
};

function buildPaymentsQueryString(params: PaymentsListParams): string {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 50));
  if (params.tenancyId) sp.set('tenancy_id', params.tenancyId);
  if (params.propertyId) sp.set('property_id', params.propertyId);
  if (params.mode) sp.set('mode', params.mode);
  if (params.includeCancelled !== undefined) {
    sp.set('include_cancelled', String(params.includeCancelled));
  }
  if (params.cursor) sp.set('cursor', params.cursor);
  return sp.toString();
}

export function fetchPaymentsList(params: PaymentsListParams = {}): Promise<PaymentPage> {
  const qs = buildPaymentsQueryString(params);
  return apiClient.get<PaymentPage>(`/payments?${qs}`);
}

export function fetchPayment(id: string): Promise<PaymentOut> {
  return apiClient.get<PaymentOut>(`/payments/${encodeURIComponent(id)}`);
}

export function usePaymentsListQuery(params: PaymentsListParams = {}, enabled = true) {
  return useQuery({
    queryKey: paymentKeys.list(params),
    queryFn: () => fetchPaymentsList(params),
    enabled,
  });
}

export function usePaymentQuery(id: string | undefined) {
  return useQuery({
    queryKey: paymentKeys.detail(id ?? ''),
    queryFn: () => fetchPayment(id!),
    enabled: Boolean(id),
  });
}

function invalidateAfterPaymentChange(
  qc: ReturnType<typeof useQueryClient>,
  tenancyId?: string,
  paymentId?: string
) {
  if (paymentId) {
    void qc.invalidateQueries({ queryKey: paymentKeys.detail(paymentId) });
  }
  void qc.invalidateQueries({ queryKey: paymentKeys.lists() });
  void qc.invalidateQueries({ queryKey: chargeKeys.all });
  void qc.invalidateQueries({ queryKey: ledgerKeys.all });
  if (tenancyId) {
    void qc.invalidateQueries({ queryKey: tenancyKeys.detail(tenancyId) });
  }
  void qc.invalidateQueries({ queryKey: ['dashboard'] });
  void qc.invalidateQueries({ queryKey: ['deposits'] });
}

export interface CreatePaymentVariables {
  payload: PaymentCreatePayload;
  idempotencyKey?: string;
}

export function useCreatePaymentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ payload, idempotencyKey }: CreatePaymentVariables) =>
      apiClient.post<PaymentOut>('/payments', payload, { idempotencyKey }),
    onSuccess: (created) => {
      qc.setQueryData(paymentKeys.detail(created.id), created);
      invalidateAfterPaymentChange(qc, created.tenancy_id, created.id);
    },
  });
}

export function useUpdatePaymentMutation(paymentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: PaymentUpdatePayload) =>
      apiClient.patch<PaymentOut>(`/payments/${encodeURIComponent(paymentId)}`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(paymentKeys.detail(paymentId), updated);
      invalidateAfterPaymentChange(qc, updated.tenancy_id, updated.id);
    },
  });
}

export function useCancelPaymentMutation(paymentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CancelPaymentValues) =>
      apiClient.post<PaymentOut>(`/payments/${encodeURIComponent(paymentId)}/cancel`, payload),
    onSuccess: (updated) => {
      qc.setQueryData(paymentKeys.detail(paymentId), updated);
      invalidateAfterPaymentChange(qc, updated.tenancy_id, updated.id);
    },
  });
}

export function mapPaymentApiError(err: unknown): { code?: string; message: string } {
  if (!isApiError(err)) {
    return { message: 'Unable to record or update payment. Please try again.' };
  }
  switch (err.code) {
    case 'allocation_invalid':
      return {
        code: err.code,
        message:
          err.message ||
          'One or more selected charge allocations are invalid or exceed the charge remaining balance.',
      };
    case 'payment_exceeds_allocation':
      return {
        code: err.code,
        message: err.message || 'Total allocated amount cannot exceed the payment amount received.',
      };
    case 'idempotency_in_flight':
      return {
        code: err.code,
        message: 'This payment submission is already being processed. Please wait a moment.',
      };
    case 'idempotency_key_reused':
      return {
        code: err.code,
        message:
          'This payment attempt collided with an earlier request. Please review the ledger and try again.',
      };
    case 'conflict':
      return {
        code: err.code,
        message: err.message || 'This payment cannot be modified.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
