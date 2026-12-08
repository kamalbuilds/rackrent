import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bs58 from 'bs58';
import type { ParsedTransactionWithMeta, PartiallyDecodedInstruction, ParsedInstruction } from '@solana/web3.js';
import { PublicKey } from '@solana/web3.js';
import { after } from 'next/server';
import { PROGRAM_ID, USDC_MINT } from '../constants';
import { getState, lastState, replayLive, serverClient, serverConnection } from './chain';
import { discover } from './discover';
import { chainSettled } from './chain-settled';
import { readRegistry, readSettled } from './registry';
import type { SettledEntry } from '../types';

// Swap instruction discriminator from the pm-AMM IDL (anchor sha256("global:swap")[..8]).
const SWAP_DISC = Buffer.from([248, 198, 158, 145, 225, 117, 135, 200]);
const DIRECTIONS = ['UsdcToYes', 'UsdcToNo', 'YesToUsdc', 'NoToUsdc', 'YesToNo', 'NoToYes'] as const;
// swap accounts: signer, market, collateral_mint, yes_mint, no_mint, vault, user_collateral, user_yes, user_no, dao_usdc, creator_usdc, token_program
const A = { signer: 0, market: 1, userUsdc: 6, creatorUsdc: 10 };
const TTL = process.env.VERCEL ? 90_000 : 60_000;
const PAUSE = 250;

export interface Swap { sig: string; market: string; signer: string; dir: string; usdc: number; fee: number; ts: number }
export interface MarketStat {
  pda: string; name: string; gpu: string; dates: string[]; strike: number | null;
  trades: number; outsideTrades: number; outsideWallets: number; volume: number; outsideVolume: number; fees: number; last: number;
}
export interface Stats {
  at: number; computing: boolean; done: number; total: number; errors: string[]; snapshot?: boolean;
  teamWallets: number; teamHash: string; markets: MarketStat[];
  totals: { trades: number; outsideTrades: number; wallets: number; outsideWallets: number; volume: number; outsideVolume: number; fees: number; marketsTraded: number; last: number };
  recent: (Swap & { team: boolean })[];
}

type Cache = { swaps: Map<string, Swap[]>; listed: Map<string, number>; stats: Stats | null; inflight: Promise<void> | null };
const g = globalThis as unknown as { __rrStats?: Cache };
const cache = (): Cache => (g.__rrStats ??= load());

const FILE = path.join(os.tmpdir(), 'rackrent-stats-v1.json');
function load(): Cache {
  const c: Cache = { swaps: new Map(), listed: new Map(), stats: null, inflight: null };
  seedFromSnapshot(c);
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8')) as { swaps: Record<string, Swap[]> };
    for (const [k, v] of Object.entries(j.swaps)) c.swaps.set(k, v);
    for (const [k, v] of Object.entries((j as { listed?: Record<string, number> }).listed ?? {})) c.listed.set(k, Math.max(v, c.listed.get(k) ?? 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error('stats cache unreadable, rebuilding', (e as Error).message);
  }
  return c;
}
const persist = (c: Cache) => fs.writeFileSync(FILE, JSON.stringify({ swaps: Object.fromEntries(c.swaps), listed: Object.fromEntries(c.listed) }));

// stats-snapshot.json (built from chain by scripts/stats-snapshot.cjs and shipped with the deploy) seeds the swap index, so a
// hosted instance only reads transactions newer than the snapshot instead of indexing every market from scratch.
function seedFromSnapshot(c: Cache) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), 'stats-snapshot.json'), 'utf8')) as { at: number; swaps: Record<string, Swap[]> };
    for (const [k, v] of Object.entries(j.swaps)) c.swaps.set(k, v);
    for (const m of readRegistry().markets) c.listed.set(m.pda, j.at);
  } catch { /* no snapshot shipped: the first refresh indexes everything */ }
}

export const readTeam = (): string[] => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), 'team-wallets.json'), 'utf8'));
    return Array.isArray(j) ? j.filter((x): x is string => typeof x === 'string') : [];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
};

// Identifies the team list a Stats value was classified with; a changed team-wallets.json changes it.
export const teamHash = (list: string[] = readTeam()) => crypto.createHash('sha256').update([...list].sort().join('\n')).digest('hex').slice(0, 16);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isDecoded = (i: ParsedInstruction | PartiallyDecodedInstruction): i is PartiallyDecodedInstruction => 'data' in i;

// Pull every swap instruction (top level or inner) out of one confirmed transaction.
export function swapsFrom(sig: string, tx: ParsedTransactionWithMeta): Swap[] {
  if (!tx.meta || tx.meta.err) return [];
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  const ixs = [...tx.transaction.message.instructions, ...(tx.meta.innerInstructions ?? []).flatMap((x) => x.instructions)];
  const usdc = USDC_MINT.toBase58();
  const bal = (list: typeof tx.meta.preTokenBalances, acct: string) => {
    const i = keys.indexOf(acct);
    const b = (list ?? []).find((x) => x.accountIndex === i && x.mint === usdc);
    return b ? BigInt(b.uiTokenAmount.amount) : 0n;
  };
  const out: Swap[] = [];
  const seenUserAcct = new Set<string>();
  for (const ix of ixs) {
    if (!isDecoded(ix) || !ix.programId.equals(PROGRAM_ID)) continue;
    const data = Buffer.from(bs58.decode(ix.data));
    if (data.length < 9 || !data.subarray(0, 8).equals(SWAP_DISC)) continue;
    const acc = ix.accounts.map((a) => a.toBase58());
    const userAcct = acc[A.userUsdc], creatorAcct = acc[A.creatorUsdc];
    const du = bal(tx.meta.postTokenBalances, userAcct) - bal(tx.meta.preTokenBalances, userAcct);
    const dc = bal(tx.meta.postTokenBalances, creatorAcct) - bal(tx.meta.preTokenBalances, creatorAcct);
    // two swaps in one tx share the same balance delta: attribute it once
    const first = !seenUserAcct.has(userAcct);
    seenUserAcct.add(userAcct);
    out.push({
      sig, market: acc[A.market], signer: acc[A.signer], dir: DIRECTIONS[data[8]] ?? 'Unknown',
      usdc: first ? Number(du < 0n ? -du : du) : 0, fee: first && dc > 0n ? Number(dc) : 0, ts: tx.blockTime ?? 0,
    });
  }
  return out;
}

async function listSigs(pda: PublicKey): Promise<string[]> {
  const conn = serverConnection();
  const sigs: string[] = [];
  let before: string | undefined;
  for (;;) {
    const page = await conn.getSignaturesForAddress(pda, { limit: 1000, before }, 'confirmed');
    for (const s of page) if (!s.err) sigs.push(s.signature);
    if (page.length < 1000) return sigs;
    before = page[page.length - 1].signature;
    await sleep(PAUSE);
  }
}

export function aggregate(c: Pick<Cache, 'swaps'>, reg: ReturnType<typeof readRegistry>, done: number, total: number, errors: string[], computing: boolean, teamList: string[] = readTeam()): Stats {
  const team = new Set(teamList);
  const targets = [
    ...reg.markets.map((m) => ({ pda: m.pda, name: m.name, gpu: m.gpu, dates: m.dates, strike: m.strike as number | null })),
    ...reg.groups.flatMap((gr) => gr.legs.map((l) => ({ pda: l.pda, name: l.name ? gr.name + ' / ' + l.name : gr.name, gpu: gr.gpu as string, dates: gr.dates, strike: null as number | null }))),
  ];
  const all = [...c.swaps.values()].flat();
  const byMarket = new Map<string, Swap[]>();
  for (const s of all) byMarket.set(s.market, [...(byMarket.get(s.market) ?? []), s]);
  const markets: MarketStat[] = targets.map((t) => {
    const sw = byMarket.get(t.pda) ?? [];
    const out = sw.filter((s) => !team.has(s.signer));
    return {
      ...t, trades: sw.length, outsideTrades: out.length, outsideWallets: new Set(out.map((s) => s.signer)).size,
      volume: sw.reduce((a, s) => a + s.usdc, 0), outsideVolume: out.reduce((a, s) => a + s.usdc, 0),
      fees: sw.reduce((a, s) => a + s.fee, 0), last: sw.reduce((a, s) => Math.max(a, s.ts), 0),
    };
  });
  const pdas = new Set(targets.map((t) => t.pda));
  const mine = all.filter((s) => pdas.has(s.market));
  const out = mine.filter((s) => !team.has(s.signer));
  return {
    at: Date.now(), computing, done, total, errors, teamWallets: team.size, teamHash: teamHash(teamList), markets,
    totals: {
      trades: mine.length, outsideTrades: out.length, wallets: new Set(mine.map((s) => s.signer)).size, outsideWallets: new Set(out.map((s) => s.signer)).size,
      volume: mine.reduce((a, s) => a + s.usdc, 0), outsideVolume: out.reduce((a, s) => a + s.usdc, 0), fees: mine.reduce((a, s) => a + s.fee, 0),
      marketsTraded: markets.filter((m) => m.trades > 0).length, last: mine.reduce((a, s) => Math.max(a, s.ts), 0),
    },
    recent: [...mine].sort((a, b) => b.ts - a.ts).slice(0, 12).map((s) => ({ ...s, team: team.has(s.signer) })),
  };
}

async function refresh(c: Cache) {
  await discover(serverClient());
  const reg = readRegistry();
  const pdas = [...reg.markets.map((m) => m.pda), ...reg.groups.flatMap((gr) => gr.legs.map((l) => l.pda))];
  // A market whose last full listing happened after its close has no unread swaps left.
  const endOf = new Map<string, number>([...reg.markets.map((m) => [m.pda, m.endTs] as [string, number]), ...reg.groups.flatMap((gr) => gr.legs.map((l) => [l.pda, gr.endTs] as [string, number]))]);
  const errors: string[] = [];
  let done = 0;
  c.stats = aggregate(c, reg, 0, pdas.length, errors, true);
  const readOne = async (pda: string) => {
    const closedAt = (endOf.get(pda) ?? Infinity) * 1000;
    if ((c.listed.get(pda) ?? 0) > closedAt + 3_600_000) return;
    const startedAt = Date.now();
    {
      const sigs = await listSigs(new PublicKey(pda));
      const fresh = sigs.filter((s) => !c.swaps.has(s));
      // single calls: the shared devnet RPC rejects JSON-RPC batches ("Too many requests for a specific RPC call")
      for (const sig of fresh) {
        await sleep(PAUSE);
        const tx = await serverConnection().getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
        if (tx) c.swaps.set(sig, swapsFrom(sig, tx));
      }
    }
    c.listed.set(pda, startedAt);
  };
  // a market that hits the RPC rate limit is retried after a pause; only a market that keeps failing is reported
  let queue = pdas;
  for (let round = 0; round < 4 && queue.length; round++) {
    const failed: string[] = [];
    errors.length = 0;
    for (const pda of queue) {
      try { await readOne(pda); done++; } catch (e) { failed.push(pda); errors.push(pda.slice(0, 6) + ': ' + (e as Error).message.slice(0, 100)); }
      c.stats = aggregate(c, reg, done, pdas.length, errors, true);
    }
    queue = failed;
    if (queue.length) await sleep(4000 * (round + 1));
  }
  c.stats = aggregate(c, reg, done, pdas.length, errors, false);
  persist(c);
}

// Stale-while-revalidate: callers get the last result at once; a refresh older than TTL runs on after() so the serverless
// instance stays alive until it completes. Only unread transactions are fetched (snapshot-seeded, closed markets skipped).
export async function getStats(waitMs = 25_000): Promise<Stats> {
  const c = cache();
  // classification depends on team-wallets.json: a changed file is re-aggregated from the indexed swaps at once, no RPC needed
  if (c.stats && !c.stats.computing && c.stats.teamHash !== teamHash()) c.stats = aggregate(c, readRegistry(), c.stats.done, c.stats.total, c.stats.errors, false);
  const fresh = c.stats && !c.stats.computing && Date.now() - c.stats.at < TTL;
  if (!fresh && !c.inflight) {
    c.inflight = refresh(c).catch((e) => { console.error('stats refresh failed', e); if (c.stats) c.stats = { ...c.stats, computing: false, errors: [...c.stats.errors, (e as Error).message] }; }).finally(() => { c.inflight = null; });
    const running = c.inflight;
    try { after(() => running); } catch { /* not inside a request (local scripts): the promise runs on its own */ }
  }
  // first visit: give the chain read a few seconds, then render whatever is indexed so far (the client keeps polling)
  const until = Date.now() + waitMs;
  while (c.inflight && (!c.stats || c.stats.done === 0) && Date.now() < until) await sleep(250);
  return c.stats ?? aggregate(c, readRegistry(), 0, 0, ['stats not ready'], true);
}

// ---- /settled data: settled.json joined with markets.json, chain state and the keeper's first-seen log ----

export interface SettledRow extends SettledEntry { onChain: boolean | null }
export interface PendingRow { pda: string; name: string; gpu: string; kind: string; dates: string[]; strike: number | null; endTs: number }
export interface LagPoint { gpu: string; date: string; value: number; firstSeenAt: string; lagSecs: number }
export interface BaselineRow { gpu: string; points: number; latestDate: string; latestValue: number; seenAt: string; upperBoundSecs: number }
export interface SettledView {
  now: number; entries: SettledRow[]; pending: PendingRow[]; pendingTotal: number;
  lag: { points: LagPoint[]; min: number | null; median: number | null; max: number | null; baseline: BaselineRow[] };
  chainChecked: boolean;
}

// First instant of the ET calendar day after `date` (05:00Z in winter, 04:00Z in summer).
export function nextEtMidnight(date: string): number {
  const d = Date.parse(date + 'T00:00:00Z') + 86_400_000;
  const etHour = (t: number) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hour12: false }).format(new Date(t)).replace('24', '0'));
  return [d + 4 * 3_600_000, d + 5 * 3_600_000].find((t) => etHour(t) === 0) ?? d + 5 * 3_600_000;
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

interface FirstSeenRow { gpu: string; date: string; value: number; first_seen_at: string; baseline: boolean }
function readFirstSeen(): FirstSeenRow[] {
  let txt: string;
  try { txt = fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), 'snapshots', 'first-seen.jsonl'), 'utf8'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  return txt.split('\n').filter(Boolean).map((l) => JSON.parse(l) as FirstSeenRow);
}

export async function getSettledView(): Promise<SettledView> {
  const now = Math.floor(Date.now() / 1000);
  await discover(serverClient());
  const reg = readRegistry();
  // A slow RPC falls back to the last good state: a resolved market never un-resolves.
  const st = (await Promise.race([getState().catch(() => null), sleep(9000).then(() => null)])) ?? lastState();
  const onChain = new Map<string, boolean>();
  if (st) { for (const m of st.markets) onChain.set(m.pda, m.resolved); for (const gr of st.groups) onChain.set(gr.pda, gr.resolved); }
  // Every market (and replay) the chain says is resolved gets its row from the memo on its resolve transaction;
  // settled.json, when it has the same pda, wins field by field.
  const live = st ? [...st.markets, ...replayLive()] : [];
  const resolvedOnChain = live.filter((m) => m.resolved && (m.winningSide === 1 || m.winningSide === 2));
  for (const m of replayLive()) if (st) onChain.set(m.pda, m.resolved);
  // only what settled.json does not already carry needs a memo read
  const filed = new Set(readSettled().map((e) => e.pda));
  const unfiled = resolvedOnChain.filter((m) => !filed.has(m.pda));
  const fromChain = unfiled.length ? await chainSettled(unfiled, 8_000) : new Map<string, SettledEntry>();
  const replayPdas = new Set(reg.replays.map((m) => m.pda));
  const byPda = new Map<string, SettledEntry>();
  for (const m of resolvedOnChain) { const c = fromChain.get(m.pda); if (c) byPda.set(m.pda, c); }
  for (const e of readSettled()) byPda.set(e.pda, { ...byPda.get(e.pda), ...e, replay: byPda.get(e.pda)?.replay ?? (replayPdas.has(e.pda) || e.replay) });
  const entries = [...byPda.values()];
  const done = new Set(entries.map((e) => e.pda));
  const open = [
    ...reg.markets.map((m) => ({ pda: m.pda, name: m.name, gpu: m.gpu as string, kind: m.kind as string, dates: m.dates, strike: m.strike as number | null, endTs: m.endTs })),
    ...reg.groups.map((gr) => ({ pda: gr.pda, name: gr.name, gpu: gr.gpu as string, kind: 'group', dates: gr.dates, strike: null, endTs: gr.endTs })),
  ].filter((m) => !done.has(m.pda) && onChain.get(m.pda) !== true).sort((a, b) => a.endTs - b.endTs);

  const rows = readFirstSeen();
  const points: LagPoint[] = rows.filter((r) => !r.baseline).map((r) => ({
    gpu: r.gpu, date: r.date, value: r.value, firstSeenAt: r.first_seen_at, lagSecs: Math.round((Date.parse(r.first_seen_at) - nextEtMidnight(r.date)) / 1000),
  })).sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt) || a.gpu.localeCompare(b.gpu));
  const lags = points.map((p) => p.lagSecs);
  const baseline: BaselineRow[] = [...new Set(rows.filter((r) => r.baseline).map((r) => r.gpu))].sort().map((gpu) => {
    const mine = rows.filter((r) => r.baseline && r.gpu === gpu);
    const latest = mine.reduce((a, b) => (b.date > a.date ? b : a));
    return { gpu, points: mine.length, latestDate: latest.date, latestValue: latest.value, seenAt: latest.first_seen_at, upperBoundSecs: Math.round((Date.parse(latest.first_seen_at) - nextEtMidnight(latest.date)) / 1000) };
  });
  return {
    now, chainChecked: !!st, pending: open.slice(0, 8), pendingTotal: open.length,
    entries: [...entries].sort((a, b) => b.endTs - a.endTs).map((e) => ({ ...e, onChain: st ? (onChain.get(e.pda) ?? null) : null })),
    lag: { points: points.slice(0, 30), min: lags.length ? Math.min(...lags) : null, median: lags.length ? median(lags) : null, max: lags.length ? Math.max(...lags) : null, baseline },
  };
}
