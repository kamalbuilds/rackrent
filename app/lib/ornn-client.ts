'use client';
import { useEffect, useState } from 'react';
import type { Gpu, OrnnResponse } from './types';

export function useOrnn(gpu: Gpu, initial: OrnnResponse | null) {
  const [data, setData] = useState<OrnnResponse | null>(initial);
  const [error, setError] = useState<string | null>(initial ? null : 'loading');
  useEffect(() => {
    setData(initial);
    let live = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/ornn?gpu=${gpu}`);
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `Ornn proxy answered ${res.status}`);
        if (live) { setData(body); setError(null); }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    };
    if (!initial) void load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [gpu, initial]);
  return { data, error: data ? null : error };
}
