import { describe, expect, it } from 'vitest';
import { formatDate, formatMoney, paiseToRupeeInput, parseRupeesToPaise } from './format';

describe('formatMoney', () => {
  it('formats whole rupees without decimals', () => {
    expect(formatMoney(0)).toBe('₹0');
    expect(formatMoney(1250000)).toBe('₹12,500');
    expect(formatMoney(14850000)).toBe('₹1,48,500');
    expect(formatMoney(10000000)).toBe('₹1,00,000');
  });

  it('formats fractional paise with 2 decimals', () => {
    expect(formatMoney(1250050)).toBe('₹12,500.50');
    expect(formatMoney(5)).toBe('₹0.05');
  });

  it('supports negative values and explicit sign', () => {
    expect(formatMoney(-50000)).toBe('-₹500');
    expect(formatMoney(50000, { showSign: true })).toBe('+₹500');
    expect(formatMoney(0, { showSign: true })).toBe('₹0');
    expect(formatMoney(10000, { alwaysShowPaise: true })).toBe('₹100.00');
  });
});

describe('parseRupeesToPaise', () => {
  it('parses valid rupee strings into exact integer paise', () => {
    expect(parseRupeesToPaise('12500')).toBe(1250000);
    expect(parseRupeesToPaise('12,500.50')).toBe(1250050);
    expect(parseRupeesToPaise('₹ 99.5')).toBe(9950);
    expect(parseRupeesToPaise('0.05')).toBe(5);
  });

  it('returns null for empty or invalid strings', () => {
    expect(parseRupeesToPaise('')).toBeNull();
    expect(parseRupeesToPaise('abc')).toBeNull();
    expect(parseRupeesToPaise('-100')).toBeNull();
    expect(parseRupeesToPaise('10.123')).toBeNull();
  });

  it('round-trips paiseToRupeeInput', () => {
    expect(paiseToRupeeInput(1250000)).toBe('12500');
    expect(paiseToRupeeInput(1250050)).toBe('12500.50');
    expect(paiseToRupeeInput(0)).toBe('');
  });
});

describe('formatDate', () => {
  it('formats YYYY-MM-DD dates in Indian format', () => {
    expect(formatDate('2026-03-05')).toBe('5 Mar 2026');
    expect(formatDate('2026-03-05', { style: 'short' })).toBe('05 Mar');
    expect(formatDate('2026-03-05', { style: 'monthYear' })).toBe('March 2026');
  });

  it('handles missing or invalid dates gracefully', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate(undefined)).toBe('—');
    expect(formatDate('not-a-date')).toBe('not-a-date');
  });
});
