import { useMutation, useQueryClient } from '@tanstack/react-query';
import { propertyKeys } from '@/features/properties/api';
import { tenancyKeys } from '@/features/tenancies/api';
import { unitKeys } from '@/features/units/api';
import { apiClient, isApiError } from '@/lib/apiClient';
import type { DepositStateRead, DepositUpsertPayload } from './schemas';

export const depositKeys = {
  all: ['deposits'] as const,
  tenancy: (tenancyId: string) => [...depositKeys.all, 'tenancy', tenancyId] as const,
};

export function upsertTenancyDeposit(
  tenancyId: string,
  payload: DepositUpsertPayload
): Promise<DepositStateRead> {
  return apiClient.put<DepositStateRead>(
    `/tenancies/${encodeURIComponent(tenancyId)}/deposit`,
    payload
  );
}

export function useSetDepositMutation(tenancyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: DepositUpsertPayload) => upsertTenancyDeposit(tenancyId, payload),
    onSuccess: (updated) => {
      qc.setQueryData(depositKeys.tenancy(tenancyId), updated);
      void qc.invalidateQueries({ queryKey: depositKeys.all });
      void qc.invalidateQueries({ queryKey: tenancyKeys.detail(tenancyId) });
      void qc.invalidateQueries({ queryKey: tenancyKeys.all });
      void qc.invalidateQueries({ queryKey: unitKeys.all });
      void qc.invalidateQueries({ queryKey: propertyKeys.all });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function mapDepositApiError(err: unknown): { code?: string; message: string } {
  if (!isApiError(err)) {
    return { message: 'Unable to update security deposit. Please try again.' };
  }
  switch (err.code) {
    case 'deposit_already_settled':
      return {
        code: err.code,
        message: 'This tenancy has already been settled. Security deposit is read-only.',
      };
    case 'conflict':
      return {
        code: err.code,
        message: err.message || 'Security deposit cannot be modified for this tenancy.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
