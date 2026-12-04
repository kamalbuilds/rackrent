import type { Gpu, OrnnResponse } from '../types';

const PATH: Record<Gpu, string> = { H100: 'H100%20SXM', B200: 'B200' };
export const ORNN_PAGE: Record<Gpu, string> = { H100: 'https://data.ornn.com/markets/h100-sxm', B200: 'https://data.ornn.com/markets/b200' };
const TTL = 60_000;
const cache = new Map<Gpu, { at: number; value: OrnnResponse }>();
const inflight = new Map<Gpu, Promise<OrnnResponse>>();

async function load(gpu: Gpu): Promise<OrnnResponse> {
  const res = await fetch(`https://data.ornn.com/api/public-index/gpu/${PATH[gpu]}/index-history?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Ornn ${gpu} index-history answered ${res.status}`);
  const body = (await res.json()) as { success?: boolean; data?: { timestamp: string; index_value: number }[] };
  if (!body.success || !Array.isArray(body.data) || body.data.length === 0) throw new Error(`Ornn ${gpu} index-history returned no data`);
  const data = body.data.map((p) => ({ date: String(p.timestamp).slice(0, 10), value: Number(p.index_value) })).sort((a, b) => a.date.localeCompare(b.date));
  return { gpu, fetchedAt: Date.now(), data, sourcePage: ORNN_PAGE[gpu] };
}

export async function getOrnn(gpu: Gpu): Promise<OrnnResponse> {
  const hit = cache.get(gpu);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  let p = inflight.get(gpu);
  if (!p) {
    p = load(gpu).then((v) => { cache.set(gpu, { at: Date.now(), value: v }); return v; }).finally(() => inflight.delete(gpu));
    inflight.set(gpu, p);
  }
  try {
    return await p;
  } catch (e) {
    if (hit) return hit.value;
    throw e;
  }
}
