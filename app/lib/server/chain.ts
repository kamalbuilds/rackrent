import { Connection, PublicKey } from '@solana/web3.js';
import { PmAmmClient } from '@pm-amm/sdk';
import { i80f48ToNumber, priceFromReserves } from '@pm-amm/sdk/math';
import { PROGRAM_ID, PUBLIC_RPC, USDC_MINT } from '../constants';
import type { Live, LiveGroup, LiveLeg, LiveMarket, PolyLadder, StateResponse } from '../types';
import { getPolyLadder } from './polymarket';
import { retryFetch } from './rpc-fetch';
import { readRegistry, readSettled } from './registry';
import { discover } from './discover';
import { chainSettled } from './chain-settled';

const g = globalThis as unknown as { __rrConn?: Connection; __rrState?: { at: number; value: StateResponse }; __rrInflight?: Promise<StateResponse>; __rrReplays?: LiveMarket[] };

export const serverConnection = () => (g.__rrConn ??= new Connection(process.env.RPC_URL || PUBLIC_RPC, { commitment: 'confirmed', fetch: retryFetch as typeof fetch, disableRetryOnRateLimit: true }));
export const serverClient = () => PmAmmClient.readOnly(serverConnection(), PROGRAM_ID, USDC_MINT);

type MarketAcc = NonNullable<Awaited<ReturnType<PmAmmClient['fetchMarket']>>>;
const num = (b: { toString(): string }) => Number(BigInt(b.toString()));

const missing: Live = { found: false, price: null, lEff: 0, lZero: 0, reserveYes: 0, reserveNo: 0, lastAccrualTs: 0, totalLpShares: 0, resolved: false, winningSide: 0, authority: '' };

// Reserves are frozen at lastAccrualTs, so the price is read with L_eff at that same instant.
// (On-chain accrue rebases the reserves with L_eff and leaves the price unchanged.)
export function liveFrom(a: MarketAcc | null, now: number): Live {
  if (!a) return missing;
  const endTs = num(a.endTs);
  const lZero = i80f48ToNumber(a.lZero);
  const x = i80f48ToNumber(a.reserveYes);
  const y = i80f48ToNumber(a.reserveNo);
  const lastAccrualTs = num(a.lastAccrualTs);
  const lEffLast = lZero * Math.sqrt(Math.max(endTs - lastAccrualTs, 1));
  let price: number;
  if (a.resolved) price = a.winningSide === 1 ? 1 : a.winningSide === 2 ? 0 : 0.5;
  else if ((x > 0 || y > 0) && lEffLast > 0) price = Math.max(0.001, Math.min(0.999, priceFromReserves(x, y, lEffLast)));
  else price = a.initialPriceBps > 0 ? a.initialPriceBps / 10_000 : 0.5;
  return {
    found: true, price, lEff: lZero * Math.sqrt(Math.max(endTs - now, 1)), lZero, reserveYes: x, reserveNo: y, lastAccrualTs,
    totalLpShares: i80f48ToNumber(a.totalLpShares), resolved: a.resolved, winningSide: a.winningSide, authority: a.authority.toBase58(),
  };
}

// One getMultipleAccounts call per 100 keys; the public devnet RPC is rate limited, so the call count stays minimal.
async function fetchRaw(keys: PublicKey[]) {
  const out: (import('@solana/web3.js').AccountInfo<Buffer> | null)[] = [];
  for (let i = 0; i < keys.length; i += 100) out.push(...(await serverConnection().getMultipleAccountsInfo(keys.slice(i, i + 100))));
  return out;
}

type GroupAcc = NonNullable<Awaited<ReturnType<PmAmmClient['fetchGroup']>>>;

async function build(): Promise<StateResponse> {
  const now = Math.floor(Date.now() / 1000);
  const client = serverClient();
  await discover(client);
  const reg = readRegistry();
  const errors: string[] = [];
  const legs = reg.groups.flatMap((gr) => gr.legs.map((l) => ({ l, gp: gr.pda })));
  const mkKeys = [...reg.markets.map((m) => m.pda), ...legs.map((x) => x.l.pda)].map((p) => new PublicKey(p));
  const coder = client.program.coder.accounts;
  const raws = await fetchRaw([...mkKeys, ...reg.groups.map((x) => new PublicKey(x.pda)), ...reg.replays.map((x) => new PublicKey(x.pda))]);
  const accs = raws.slice(0, mkKeys.length).map((r) => (r ? (coder.decode('market', r.data) as MarketAcc) : null));
  const gaccs = raws.slice(mkKeys.length, mkKeys.length + reg.groups.length).map((r) => (r ? (coder.decode('groupMarket', r.data) as GroupAcc) : null));
  const markets: LiveMarket[] = reg.markets.map((m, i) => ({ ...m, ...liveFrom(accs[i], now) }));
  // Replays ride the same batched read but stay out of the state payload: only /settled shows them.
  g.__rrReplays = reg.replays.map((m, i) => {
    const r = raws[mkKeys.length + reg.groups.length + i];
    return { ...m, ...liveFrom(r ? (coder.decode('market', r.data) as MarketAcc) : null, now) } as LiveMarket;
  });
  const legLive: LiveLeg[] = legs.map((x, i) => ({ ...x.l, groupPda: x.gp, ...liveFrom(accs[reg.markets.length + i], now) }));
  const groups: LiveGroup[] = reg.groups.map((gr, i) => {
    const ga = gaccs[i];
    return { ...gr, legs: legLive.filter((l) => l.groupPda === gr.pda), found: !!ga, resolved: !!ga?.resolved, winningLeg: ga ? ga.winningLeg : 0xff };
  });
  const yms = [...new Set(markets.filter((m) => m.gpu === 'H100' && m.kind === 'month').map((m) => m.dates[0].slice(0, 7)))];
  const polymarket: Record<string, PolyLadder> = {};
  await Promise.all(yms.map(async (ym) => {
    try { polymarket[ym] = await getPolyLadder(ym); } catch (e) { errors.push(`polymarket ${ym}: ${(e as Error).message}`); }
  }));
  const replayPdas = new Set(reg.replays.map((r) => r.pda));
  // Resolutions newer than this build are read back from the memo on their resolve transaction.
  const filed = readSettled().filter((e) => !replayPdas.has(e.pda) && !e.replay);
  const have = new Set(filed.map((e) => e.pda));
  const unfiled = markets.filter((m) => m.resolved && !have.has(m.pda));
  const memos = unfiled.length ? await chainSettled(unfiled, 4000) : null;
  const settled = [...filed, ...unfiled.flatMap((m) => memos?.get(m.pda) ?? [])];
  return { now, markets, groups, settled, polymarket, errors };
}

export const lastState = (): StateResponse | null => g.__rrState?.value ?? null;
export const replayLive = (): LiveMarket[] => g.__rrReplays ?? [];

// 5 s cache, concurrent callers share one fetch. A failed refresh serves the last good state with the error attached.
export async function getState(): Promise<StateResponse> {
  const hit = g.__rrState;
  if (hit && Date.now() - hit.at < 5000) return hit.value;
  g.__rrInflight ??= build().then((v) => { g.__rrState = { at: Date.now(), value: v }; return v; }).finally(() => { g.__rrInflight = undefined; });
  try {
    return await g.__rrInflight;
  } catch (e) {
    if (hit) return { ...hit.value, errors: [...hit.value.errors, `chain: ${(e as Error).message}`] };
    throw e;
  }
}
