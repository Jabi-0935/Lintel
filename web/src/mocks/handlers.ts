import type { RequestHandler } from 'msw';
import { authHandlers } from '@/features/auth/mocks';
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
];
