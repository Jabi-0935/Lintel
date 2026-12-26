import type { RequestHandler } from 'msw';
import { authHandlers } from '@/features/auth/mocks';

// Append-only handler registry: Wave 2+ features import and spread their handlers below.
export const handlers: RequestHandler[] = [...authHandlers];
