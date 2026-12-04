import fs from 'node:fs';
import path from 'node:path';
import type { RegGroup, RegMarket, SettledEntry } from '../types';

const read = <T,>(file: string, fallback: T): T => {
  try {
    return JSON.parse(fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), file), 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw e;
  }
};

// markets.json grows while the app runs, so it is read at request time.
export const readRegistry = () => {
  const j = read<{ markets: RegMarket[]; groups: RegGroup[] }>('markets.json', { markets: [], groups: [] });
  return { markets: j.markets ?? [], groups: (j.groups ?? []).map((g) => ({ ...g, legs: g.legs ?? [] })) };
};
export const readSettled = (): SettledEntry[] => read<{ entries?: SettledEntry[] }>('settled.json', {}).entries ?? [];
