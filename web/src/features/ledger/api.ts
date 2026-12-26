import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { tenancyKeys } from '@/features/tenancies/api';
import { apiClient, isApiError } from '@/lib/apiClient';
import type { AuditLogPage, GenerateRentOut, TenancyBalanceOut, TenancyLedgerOut } from './schemas';

export const ledgerKeys = {
  all: ['ledger'] as const,
  tenancyLedger: (tenancyId: string) => [...ledgerKeys.all, 'tenancy', tenancyId] as const,
  tenancyBalance: (tenancyId: string) => [...ledgerKeys.all, 'balance', tenancyId] as const,
  auditLogs: (entityType: string, entityId: string) =>
    [...ledgerKeys.all, 'audit', entityType, entityId] as const,
};

export function fetchTenancyLedger(tenancyId: string): Promise<TenancyLedgerOut> {
  return apiClient.get<TenancyLedgerOut>(`/tenancies/${encodeURIComponent(tenancyId)}/ledger`);
}

export function fetchTenancyBalance(tenancyId: string): Promise<TenancyBalanceOut> {
  return apiClient.get<TenancyBalanceOut>(`/tenancies/${encodeURIComponent(tenancyId)}/balance`);
}

export function fetchAuditLogs(
  entityType: string,
  entityId: string,
  limit = 50,
  cursor?: string
): Promise<AuditLogPage> {
  const sp = new URLSearchParams();
  sp.set('entity_type', entityType);
  sp.set('entity_id', entityId);
  sp.set('limit', String(limit));
  if (cursor) sp.set('cursor', cursor);
  return apiClient.get<AuditLogPage>(`/audit-logs?${sp.toString()}`);
}

export function useTenancyLedgerQuery(tenancyId: string | undefined) {
  return useQuery({
    queryKey: ledgerKeys.tenancyLedger(tenancyId ?? ''),
    queryFn: () => fetchTenancyLedger(tenancyId!),
    enabled: Boolean(tenancyId),
  });
}

export function useTenancyBalanceQuery(tenancyId: string | undefined) {
  return useQuery({
    queryKey: ledgerKeys.tenancyBalance(tenancyId ?? ''),
    queryFn: () => fetchTenancyBalance(tenancyId!),
    enabled: Boolean(tenancyId),
  });
}

export function useAuditLogsQuery(
  entityType: string | undefined,
  entityId: string | undefined,
  enabled = true
) {
  return useQuery({
    queryKey: ledgerKeys.auditLogs(entityType ?? '', entityId ?? ''),
    queryFn: () => fetchAuditLogs(entityType!, entityId!),
    enabled: Boolean(entityType && entityId && enabled),
  });
}

export function useGenerateRentMutation(tenancyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient.post<GenerateRentOut>(
        `/tenancies/${encodeURIComponent(tenancyId)}/generate-rent`,
        {}
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ledgerKeys.all });
      void qc.invalidateQueries({ queryKey: ['charges'] });
      void qc.invalidateQueries({ queryKey: tenancyKeys.detail(tenancyId) });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function mapLedgerApiError(err: unknown): { code?: string; message: string } {
  if (!isApiError(err)) {
    return { message: 'Unable to load ledger data. Please try again.' };
  }
  return { code: err.code, message: err.message };
}
