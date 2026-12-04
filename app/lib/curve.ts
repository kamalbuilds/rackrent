import { phiInv } from '@pm-amm/sdk/math';
import type { Gpu, Kind, LiveMarket, PolyLadder } from './types';

export interface Fit { F: number; sigma: number; n: number }

// phiInv(P_i) = intercept + slope * K_i, slope = -1/sigma_T, intercept = F/sigma_T, so F = -intercept/slope.
// Strikes at the rails (P < 2% or > 98%) carry no information about F and are dropped.
export function fitForward(pts: { k: number; p: number }[]): Fit | null {
  const use = pts.filter((q) => q.p > 0.02 && q.p < 0.98 && Number.isFinite(q.k));
  if (new Set(use.map((q) => q.k)).size < 2) return null;
  const n = use.length;
  const z = use.map((q) => phiInv(q.p));
  const mk = use.reduce((s, q) => s + q.k, 0) / n;
  const mz = z.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, sxz = 0;
  use.forEach((q, i) => { sxx += (q.k - mk) ** 2; sxz += (q.k - mk) * (z[i] - mz); });
  if (sxx === 0) return null;
  const slope = sxz / sxx;
  const intercept = mz - slope * mk;
  const F = -intercept / slope;
  const sigma = -1 / slope;
  if (!(slope < 0) || !Number.isFinite(F) || !Number.isFinite(sigma) || sigma <= 0) return null;
  return { F, sigma, n };
}

export interface Expiry {
  key: string; label: string; kind: Kind; endTs: number; ym: string;
  markets: LiveMarket[];
  fit: Fit | null;
  poly: Fit | null;
  atm: LiveMarket;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayLabel = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
export const monthLabel = (ym: string) => MON[Number(ym.slice(5, 7)) - 1];
export const expiryLabel = (m: { kind: Kind; dates: string[] }) =>
  m.kind === 'daily' ? dayLabel(m.dates[0]) : m.kind === 'avg' ? `${dayLabel(m.dates[0])}-${Number(m.dates[m.dates.length - 1].slice(8, 10))} avg` : `${monthLabel(m.dates[0])} avg`;
const KIND_ORDER: Record<Kind, number> = { daily: 0, avg: 1, month: 2 };

export function buildExpiries(markets: LiveMarket[], gpu: Gpu, now: number, poly: Record<string, PolyLadder>): Expiry[] {
  const groups = new Map<string, LiveMarket[]>();
  for (const m of markets) {
    if (m.gpu !== gpu || !m.found || m.resolved || m.endTs <= now || m.price === null) continue;
    const key = `${m.kind}:${m.dates[0]}:${m.dates[m.dates.length - 1]}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(m);
  }
  const out: Expiry[] = [];
  for (const [key, ms] of groups) {
    ms.sort((a, b) => a.strike - b.strike);
    const first = ms[0];
    const ym = first.dates[0].slice(0, 7);
    const fit = fitForward(ms.map((m) => ({ k: m.strike, p: m.price as number })));
    const pl = first.kind === 'month' && gpu === 'H100' && poly[ym] ? fitForward(poly[ym].strikes) : null;
    const ref = fit?.F ?? ms.reduce((s, m) => s + m.strike, 0) / ms.length;
    const atm = ms.reduce((b, m) => (Math.abs(m.strike - ref) < Math.abs(b.strike - ref) ? m : b), ms[0]);
    out.push({ key, label: expiryLabel(first), kind: first.kind, endTs: first.endTs, ym, markets: ms, fit, poly: pl, atm });
  }
  return out.sort((a, b) => a.endTs - b.endTs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}
