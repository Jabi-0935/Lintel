import type { RequestHandler } from 'msw';
import { authHandlers } from '@/features/auth/mocks';
import { billsHandlers } from '@/features/bills/mocks';
import { chargesHandlers } from '@/features/charges/mocks';
import { dashboardHandlers } from '@/features/dashboard/mocks';
import { depositsHandlers } from '@/features/deposits/mocks';
import { documentsHandlers } from '@/features/documents/mocks';
import { ledgerHandlers } from '@/features/ledger/mocks';
import { moveoutHandlers } from '@/features/moveout/mocks';
import { paymentsHandlers } from '@/features/payments/mocks';
import { propertiesHandlers } from '@/features/properties/mocks';
import { tenanciesHandlers } from '@/features/tenancies/mocks';
import { tenantsHandlers } from '@/features/tenants/mocks';
import { unitsHandlers } from '@/features/units/mocks';

// Append-only handler registry: Wave 2+ features import and spread their handlers below.
export const handlers: RequestHandler[] = [
  ...authHandlers,
  ...propertiesHandlers,
  ...unitsHandlers,
  ...tenantsHandlers,
  ...tenanciesHandlers,
  ...ledgerHandlers,
  ...chargesHandlers,
  ...paymentsHandlers,
  ...billsHandlers,
  ...dashboardHandlers,
  ...depositsHandlers,
  ...moveoutHandlers,
  ...documentsHandlers,
];
