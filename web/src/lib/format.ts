export interface FormatMoneyOptions {
  showSign?: boolean;
  alwaysShowPaise?: boolean;
}

/**
 * Formats integer paise into Indian Rupee display (e.g. 1250000 -> "₹12,500", 1250050 -> "₹12,500.50").
 * All money values in House v1 are integer paise.
 */
export function formatMoney(paise: number, options: FormatMoneyOptions = {}): string {
  const safePaise = Number.isFinite(paise) ? Math.round(paise) : 0;
  const isNegative = safePaise < 0;
  const absPaise = Math.abs(safePaise);
  const hasRemainder = absPaise % 100 !== 0;
  const showDecimals = options.alwaysShowPaise === true || hasRemainder;
  const rupees = absPaise / 100;

  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(rupees);

  const prefix = isNegative ? '-' : options.showSign && absPaise > 0 ? '+' : '';
  return `${prefix}₹${formatted}`;
}

/**
 * Converts a user-entered rupee string (e.g. "12,500.50" or "12500") into integer paise.
 * Returns null if input is empty or invalid.
 */
export function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;

  const [wholePart = '0', fracPart = ''] = cleaned.split('.');
  const rupees = Number.parseInt(wholePart, 10);
  const paise = Number.parseInt(fracPart.padEnd(2, '0'), 10);
  if (!Number.isSafeInteger(rupees) || !Number.isSafeInteger(paise)) return null;
  return rupees * 100 + paise;
}

export function paiseToRupeeInput(paise: number): string {
  if (!Number.isFinite(paise) || paise <= 0) return '';
  const rupees = Math.floor(paise / 100);
  const rem = paise % 100;
  return rem === 0 ? String(rupees) : `${rupees}.${String(rem).padStart(2, '0')}`;
}

export interface FormatDateOptions {
  style?: 'short' | 'medium' | 'long' | 'monthYear';
}

/**
 * Formats a YYYY-MM-DD business date (or ISO timestamp) cleanly in en-IN.
 */
export function formatDate(
  value: string | null | undefined,
  options: FormatDateOptions = {}
): string {
  if (!value) return '—';
  const style = options.style ?? 'medium';

  let date: Date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parts = value.split('-');
    const y = Number.parseInt(parts[0] ?? '0', 10);
    const m = Number.parseInt(parts[1] ?? '1', 10);
    const d = Number.parseInt(parts[2] ?? '1', 10);
    date = new Date(Date.UTC(y, m - 1, d));
  } else {
    date = new Date(value);
  }

  if (Number.isNaN(date.getTime())) return value;

  if (style === 'monthYear') {
    return new Intl.DateTimeFormat('en-IN', {
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    }).format(date);
  }

  if (style === 'short') {
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(date);
  }

  if (style === 'long') {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    }).format(date);
  }

  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(date);
}
