import type { PolyLadder } from '../types';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export const polySlug = (ym: string) => `h100-average-rental-price-in-${MONTHS[Number(ym.slice(5, 7)) - 1]}-${ym.slice(0, 4)}`;
const TTL = 60_000;
const cache = new Map<string, { at: number; value: PolyLadder }>();

// Polymarket mid per strike for one H100 monthly event (YES mid = outcomePrices[0]).
export async function getPolyLadder(ym: string): Promise<PolyLadder> {
  const hit = cache.get(ym);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const slug = polySlug(ym);
  try {
    const res = await fetch(`https://gamma-api.polymarket.com/events?slug=${slug}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Polymarket gamma answered ${res.status}`);
    const ev = ((await res.json()) as { markets?: { slug?: string; outcomePrices?: string }[] }[])[0];
    const strikes: { k: number; p: number }[] = [];
    for (const m of ev?.markets ?? []) {
      const mm = String(m.slug ?? '').match(/-above-(\d+)pt(\d+)$/);
      if (!mm || !m.outcomePrices) continue;
      const p = Number(JSON.parse(m.outcomePrices)[0]);
      if (Number.isFinite(p)) strikes.push({ k: Number(`${mm[1]}.${mm[2]}`), p });
    }
    strikes.sort((a, b) => a.k - b.k);
    const value = { ym, slug, strikes };
    cache.set(ym, { at: Date.now(), value });
    return value;
  } catch (e) {
    if (hit) return hit.value;
    throw e;
  }
}
