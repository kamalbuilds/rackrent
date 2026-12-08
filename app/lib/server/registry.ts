import fs from 'node:fs';
import path from 'node:path';
import type { RegGroup, RegMarket, SettledEntry } from '../types';
import { discovered } from './discover';

const read = <T,>(file: string, fallback: T): T => {
  try {
    return JSON.parse(fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), file), 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw e;
  }
};

// markets.json grows while the app runs, so it is read at request time.
// Replays (e2e re-resolutions of already published values) only ever reach /settled, and a group with no legs is not a market.
export const readRegistry = () => {
  const j = read<{ markets: RegMarket[]; groups: (RegGroup & { legCount?: number })[]; replays?: RegMarket[] }>('markets.json', { markets: [], groups: [] });
  const groups = (j.groups ?? []).map((g) => ({ ...g, legs: g.legs ?? [] })).filter((g) => g.legs.length > 0 && (g.legCount === undefined || g.legCount === g.legs.length));
  const known = new Set([...(j.markets ?? []), ...(j.replays ?? [])].map((m) => m.pda));
  for (const gr of groups) for (const l of gr.legs) known.add(l.pda);
  const fresh = discovered().filter((m) => !known.has(m.pda)).sort((a, b) => a.endTs - b.endTs || a.strike - b.strike);
  return { markets: [...(j.markets ?? []).filter((m) => !m.replay), ...fresh], groups, replays: (j.replays ?? []).map((m) => ({ ...m, replay: true })) };
};
export const readSettled = (): SettledEntry[] => read<{ entries?: SettledEntry[] }>('settled.json', {}).entries ?? [];
