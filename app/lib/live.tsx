'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { LiveGroup, LiveLeg, LiveMarket, StateResponse } from './types';

interface Ctx { state: StateResponse | null; error: string | null; updatedAt: number; refresh: () => Promise<void> }
const LiveCtx = createContext<Ctx | null>(null);
export const useLive = () => {
  const c = useContext(LiveCtx);
  if (!c) throw new Error('LiveProvider missing');
  return c;
};

// The server caches /api/state for 5 s; the client polls it every 10 s.
export function LiveProvider({ initial, children }: { initial: StateResponse | null; children: ReactNode }) {
  const [state, setState] = useState(initial);
  const [error, setError] = useState<string | null>(initial ? null : 'state unavailable');
  // seeded from the server clock so server and client render the same first frame
  const [updatedAt, setUpdatedAt] = useState(initial ? initial.now * 1000 : 0);
  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `state answered ${res.status}`);
      setState(body);
      setError(null);
      setUpdatedAt(Date.now());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (!initial) void refresh();
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, 10_000);
    return () => clearInterval(t);
  }, [refresh, initial]);
  return <LiveCtx.Provider value={{ state, error, updatedAt, refresh }}>{children}</LiveCtx.Provider>;
}

export type Found =
  | { type: 'market'; m: LiveMarket }
  | { type: 'leg'; leg: LiveLeg; group: LiveGroup }
  | { type: 'group'; group: LiveGroup };

export function findByPda(s: StateResponse | null, pda: string): Found | null {
  if (!s) return null;
  const m = s.markets.find((x) => x.pda === pda);
  if (m) return { type: 'market', m };
  for (const g of s.groups) {
    if (g.pda === pda) return { type: 'group', group: g };
    const leg = g.legs.find((l) => l.pda === pda);
    if (leg) return { type: 'leg', leg, group: g };
  }
  return null;
}

// First render uses the server's clock (identical in SSR and hydration), then the browser clock takes over after mount.
export function useNow(intervalMs = 1000) {
  const { state } = useLive();
  const seed = (state?.now ?? 0) * 1000;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now ?? seed;
}
