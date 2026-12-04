import { PUBLIC_RPC } from '@/lib/constants';
import { retryFetch } from '@/lib/server/rpc-fetch';

export const dynamic = 'force-dynamic';

// Read-only JSON-RPC passthrough so browsers share the server's RPC quota and key. Allowlisted methods only.
const ALLOW = new Set(['getAccountInfo', 'getMultipleAccounts', 'getLatestBlockhash', 'getBalance', 'getTokenAccountBalance', 'simulateTransaction', 'sendTransaction', 'getSignatureStatuses', 'getBlockHeight', 'getSlot', 'getMinimumBalanceForRentExemption']);

export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 20_000) return Response.json({ error: 'too large' }, { status: 413 });
  let body: { method?: string } | { method?: string }[];
  try { body = JSON.parse(raw); } catch { return Response.json({ error: 'bad json' }, { status: 400 }); }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > 10 || calls.some((c) => !c.method || !ALLOW.has(c.method))) return Response.json({ error: 'method not allowed' }, { status: 403 });
  const res = await retryFetch(PUBLIC_RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw, cache: 'no-store' });
  return new Response(await res.text(), { status: res.status, headers: { 'content-type': 'application/json' } });
}
