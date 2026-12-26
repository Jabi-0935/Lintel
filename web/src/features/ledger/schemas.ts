import type { components } from '@/api';

export type NextDueOut = components['schemas']['NextDueRead'];
export type TenancyBalanceOut = components['schemas']['TenancyBalanceRead'];
export type TimelineEntryOut = components['schemas']['TimelineEntryRead'];
export type TenancyLedgerOut = components['schemas']['TenancyLedgerRead'];
export type GenerateRentOut = components['schemas']['GenerateRentResponse'];
export type AuditAction = components['schemas']['AuditLogRead']['action'];
export type AuditLogOut = components['schemas']['AuditLogRead'];
export type AuditLogPage = components['schemas']['CursorPage_AuditLogRead_'];

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  create: 'Created',
  update: 'Edited',
  archive: 'Archived',
  cancel: 'Cancelled',
  settle: 'Settled',
  delete: 'Deleted',
};
