import { dayLabel } from './curve';
import type { Kind } from './types';

export const TRUST =
  'The pm-AMM program has no oracle, so the operator key resolves each market. Every resolution is one transaction carrying a Memo with the gpu, dates, values, strike, outcome and the sha256 of the raw Ornn response it was decided from; the raw snapshot is published and node scripts/verify.cjs recomputes it, so every outcome is auditable.';

export function questionOf(m: { gpu: string; kind: Kind | 'bucket'; dates: string[]; strike?: number; lo?: number | null; hi?: number | null }): string {
  const k = m.strike === undefined ? '' : `$${m.strike.toFixed(2)}`;
  const a = m.dates[0], b = m.dates[m.dates.length - 1];
  if (m.kind === 'daily') return `Will the Ornn ${m.gpu} index print above ${k}/hr for ${dayLabel(a)}?`;
  if (m.kind === 'avg') return `Will the Ornn ${m.gpu} index average above ${k}/hr across ${dayLabel(a)} to ${dayLabel(b)}?`;
  if (m.kind === 'month') return `Will the Ornn ${m.gpu} index average above ${k}/hr for ${new Date(a + 'T00:00:00Z').toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}?`;
  const mo = new Date(a + 'T00:00:00Z').toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const lo = m.lo == null ? null : `$${m.lo.toFixed(2)}`, hi = m.hi == null ? null : `$${m.hi.toFixed(2)}`;
  return lo && hi ? `Will the ${m.gpu} ${mo} average land between ${lo} and ${hi}/hr?` : hi ? `Will the ${m.gpu} ${mo} average land below ${hi}/hr?` : `Will the ${m.gpu} ${mo} average land at ${lo}/hr or above?`;
}

export function rulesOf(kind: Kind | 'bucket', strike?: number): string[] {
  const k = strike === undefined ? '' : `$${strike.toFixed(2)}`;
  const close = 'Trading closes at 23:59:59 ET on the dated day.';
  switch (kind) {
    case 'daily':
      return [`YES if the Ornn OCPI value for the date is strictly above ${k}/hr. The market settles on the value as first published, fetched at or after close.`, close, 'If no value for the date appears within 7 days of close, it settles on the latest published value dated before it.'];
    case 'avg':
      return [`YES if the arithmetic mean of the Ornn OCPI values for the listed dates, rounded to the cent, is strictly above ${k}/hr. Each value counts as first published.`, close];
    case 'month':
      return [`YES if the arithmetic mean of the finalized daily Ornn values dated in the month, rounded to the cent, is strictly above ${k}/hr. This is Polymarket's monthly rule.`, 'A daily value is finalized once the next day\u2019s value is published. Missing values have a 7 day grace period.'];
    default:
      return ['The bucket pays YES when the month\u2019s average of finalized daily Ornn values, rounded to the cent, lands inside its range. Exactly one bucket of the group wins.', 'A daily value is finalized once the next day\u2019s value is published. Missing values have a 7 day grace period.'];
  }
}
