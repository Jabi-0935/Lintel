import type { components } from '@/api';

export type DashboardOccupancyRead = components['schemas']['DashboardOccupancyRead'];
export type DashboardSummaryRead = components['schemas']['DashboardSummaryRead'];
export type OverdueTenancyItem = components['schemas']['OverdueTenancyItem'];
export type OverduePage = components['schemas']['OverduePage'];
export type OverdueSort = components['schemas']['OverdueSort'];
export type WhoOwesItem = components['schemas']['WhoOwesItem'];
export type WhoOwesPage = components['schemas']['WhoOwesPage'];
export type WhoOwesSort = components['schemas']['WhoOwesSort'];
export type RecentPaymentItem = components['schemas']['RecentPaymentItem'];
export type RecentPaymentsResponse = components['schemas']['RecentPaymentsResponse'];
export type UpcomingDueItem = components['schemas']['UpcomingDueItem'];
export type UpcomingDuesResponse = components['schemas']['UpcomingDuesResponse'];
export type VacantUnitItem = components['schemas']['VacantUnitItem'];
export type VacantUnitsResponse = components['schemas']['VacantUnitsResponse'];

export const PROPERTY_FILTER_STORAGE_KEY = 'house:dashboard:property_id';
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidMonthParam(value: string | null | undefined): value is string {
  return Boolean(value && MONTH_PATTERN.test(value));
}

export function getCurrentMonthIst(): string {
  try {
    const iso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    return iso.slice(0, 7);
  } catch {
    return new Date().toISOString().slice(0, 7);
  }
}

export function shiftMonth(month: string, deltaMonths: number): string {
  const safe = isValidMonthParam(month) ? month : getCurrentMonthIst();
  const [yStr = '2026', mStr = '1'] = safe.split('-');
  const year = Number.parseInt(yStr, 10);
  const mIdx = Number.parseInt(mStr, 10) - 1;
  const shifted = new Date(Date.UTC(year, mIdx + deltaMonths, 1));
  const outYear = shifted.getUTCFullYear();
  const outMonth = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  return `${outYear}-${outMonth}`;
}

export function formatMonthShort(month: string): string {
  const safe = isValidMonthParam(month) ? month : getCurrentMonthIst();
  const [yStr = '2026', mStr = '1'] = safe.split('-');
  const dt = new Date(Date.UTC(Number.parseInt(yStr, 10), Number.parseInt(mStr, 10) - 1, 1));
  return new Intl.DateTimeFormat('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatMonthLong(month: string): string {
  const safe = isValidMonthParam(month) ? month : getCurrentMonthIst();
  const [yStr = '2026', mStr = '1'] = safe.split('-');
  const dt = new Date(Date.UTC(Number.parseInt(yStr, 10), Number.parseInt(mStr, 10) - 1, 1));
  return new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function readStoredPropertyFilter(): string {
  if (typeof window === 'undefined') return 'all';
  try {
    const val = window.localStorage.getItem(PROPERTY_FILTER_STORAGE_KEY);
    return val && val.trim().length > 0 ? val : 'all';
  } catch {
    return 'all';
  }
}

export function writeStoredPropertyFilter(propertyId: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (!propertyId || propertyId === 'all') {
      window.localStorage.removeItem(PROPERTY_FILTER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PROPERTY_FILTER_STORAGE_KEY, propertyId);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
