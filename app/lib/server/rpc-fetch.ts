import { PUBLIC_RPC } from '../constants';

// RPC_URL first, the public devnet endpoint as a fallback. Attempts rotate through both.
export const rpcEndpoints = () => [...new Set([process.env.RPC_URL, PUBLIC_RPC].filter((u): u is string => !!u))];

// fetch with exponential backoff on 429 / 5xx / network errors (the shared devnet RPC rate-limits hard).
// Pass the RPC base URL as `input`; each retry moves to the next endpoint.
export async function retryFetch(input: string | URL | Request, init?: RequestInit, tries = 6): Promise<Response> {
  const urls = rpcEndpoints();
  let delay = 500;
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(urls.length > 1 ? urls[i % urls.length] : input, init);
      if ((res.status !== 429 && res.status < 500) || i === tries - 1) return res;
    } catch (e) {
      if (i === tries - 1) throw e;
    }
    await new Promise((r) => setTimeout(r, Math.min(delay, 5000) + Math.random() * 300));
    delay *= 2;
  }
}
