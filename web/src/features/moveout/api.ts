import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { chargeKeys } from '@/features/charges/api';
import { depositKeys } from '@/features/deposits/api';
import { ledgerKeys } from '@/features/ledger/api';
import { paymentKeys } from '@/features/payments/api';
import { propertyKeys } from '@/features/properties/api';
import { tenancyKeys } from '@/features/tenancies/api';
import { tenantKeys } from '@/features/tenants/api';
import { unitKeys } from '@/features/units/api';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  SettlementCommitRequest,
  SettlementPreviewRead,
  SettlementPreviewRequest,
  SettlementSummaryRead,
} from './schemas';

export const moveoutKeys = {
  all: ['moveout'] as const,
  preview: (tenancyId: string, payload: SettlementPreviewRequest) =>
    [...moveoutKeys.all, 'preview', tenancyId, payload] as const,
  summary: (tenancyId: string) => [...moveoutKeys.all, 'summary', tenancyId] as const,
};

export function fetchSettlementPreview(
  tenancyId: string,
  payload: SettlementPreviewRequest
): Promise<SettlementPreviewRead> {
  return apiClient.post<SettlementPreviewRead>(
    `/tenancies/${encodeURIComponent(tenancyId)}/settlement/preview`,
    payload
  );
}

export function fetchSettlementSummary(tenancyId: string): Promise<SettlementSummaryRead> {
  return apiClient.get<SettlementSummaryRead>(
    `/tenancies/${encodeURIComponent(tenancyId)}/settlement`
  );
}

export function useSettlementPreviewQuery(
  tenancyId: string | undefined,
  payload: SettlementPreviewRequest | null
) {
  return useQuery({
    queryKey:
      tenancyId && payload
        ? moveoutKeys.preview(tenancyId, payload)
        : [...moveoutKeys.all, 'preview', 'idle'],
    queryFn: () => fetchSettlementPreview(tenancyId!, payload!),
    enabled: Boolean(tenancyId && payload),
    staleTime: 10_000,
  });
}

export function useSettlementSummaryQuery(tenancyId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: moveoutKeys.summary(tenancyId ?? ''),
    queryFn: () => fetchSettlementSummary(tenancyId!),
    enabled: Boolean(tenancyId && enabled),
  });
}

export interface CommitSettlementVariables {
  payload: SettlementCommitRequest;
  idempotencyKey: string;
}

export function useCommitSettlementMutation(tenancyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ payload, idempotencyKey }: CommitSettlementVariables) =>
      apiClient.post<SettlementSummaryRead>(
        `/tenancies/${encodeURIComponent(tenancyId)}/settlement`,
        payload,
        { idempotencyKey }
      ),
    onSuccess: (summary) => {
      qc.setQueryData(moveoutKeys.summary(tenancyId), summary);
      void qc.invalidateQueries({ queryKey: tenancyKeys.all });
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.all });
      void qc.invalidateQueries({ queryKey: tenantKeys.all });
      void qc.invalidateQueries({ queryKey: ledgerKeys.all });
      void qc.invalidateQueries({ queryKey: chargeKeys.all });
      void qc.invalidateQueries({ queryKey: paymentKeys.all });
      void qc.invalidateQueries({ queryKey: depositKeys.all });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function mapMoveoutApiError(err: unknown): { code?: string; message: string } {
  if (!isApiError(err)) {
    return { message: 'Unable to complete settlement. Please try again.' };
  }
  switch (err.code) {
    case 'deposit_already_settled':
      return {
        code: err.code,
        message: 'This tenancy has already been settled.',
      };
    case 'settlement_invalid':
      return {
        code: err.code,
        message:
          err.message ||
          'Check the move-out date and deductions; deductions cannot exceed deposit.',
      };
    case 'tenancy_dates_overlap':
      return {
        code: err.code,
        message: 'The chosen move-out date overlaps with another tenancy on this flat.',
      };
    case 'idempotency_in_flight':
      return {
        code: err.code,
        message: 'Settlement submission is already in progress. Please wait a moment.',
      };
    case 'idempotency_key_reused':
      return {
        code: err.code,
        message:
          'This settlement request collided with an earlier submission. Please review the tenancy status.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
