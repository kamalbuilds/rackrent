import fs from 'node:fs';
import path from 'node:path';
import type { PublicKey } from '@solana/web3.js';
import { PublicKey as Pk } from '@solana/web3.js';
import { serverConnection } from './chain';
import type { RegMarket, SettledEntry } from '../types';

const MEMO_PROGRAMS = new Set(['MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo']);
// Same grammar the keeper writes and scripts/verify.cjs checks (lib/chainsettle.cjs).
const MEMO_RE = /^rackrent v1 (\S+) (\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))? v=([\d.]+) k=([\d.]+) (YES|NO)( fallback)? sha256=([0-9a-f]{64})$/;
const PAUSE = 250;
const RETRY_AFTER = 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const g = globalThis as unknown as { __rrChainSettled?: Map<string, SettledEntry>; __rrChainFail?: Map<string, number>; __rrChainInflight?: Map<string, Promise<SettledEntry | null>> };
const done = () => (g.__rrChainSettled ??= new Map());
const failed = () => (g.__rrChainFail ??= new Map());
const inflight = () => (g.__rrChainInflight ??= new Map());
// One market at a time: the shared devnet RPC rate limits parallel readers.
let queue: Promise<unknown> = Promise.resolve();

let snapIndex: { at: number; map: Record<string, string> } | null = null;
// snapshots/index.json maps sha256 to a path relative to snapshots/; read per request window (the keeper appends to it).
function snapshotFor(sha: string): string {
  if (!snapIndex || Date.now() - snapIndex.at > 10_000) {
    let map: Record<string, string> = {};
    try { map = JSON.parse(fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), 'snapshots', 'index.json'), 'utf8')); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    snapIndex = { at: Date.now(), map };
  }
  const rel = snapIndex.map[sha];
  return rel ? 'snapshots/' + rel : '';
}

async function findMemo(pda: PublicKey): Promise<{ memo: string; sig: string; blockTime: number } | null> {
  const conn = serverConnection();
  const sigs = await conn.getSignaturesForAddress(pda, { limit: 25 }, 'confirmed');
  for (const s of sigs) {
    if (s.err) continue;
    await sleep(PAUSE);
    // one call at a time: the shared devnet RPC rejects JSON-RPC batches
    const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
    if (!tx || tx.meta?.err) continue;
    const msg = tx.transaction.message;
    const keys = msg.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses });
    for (const ix of msg.compiledInstructions) {
      const prog = keys.get(ix.programIdIndex);
      if (prog && MEMO_PROGRAMS.has(prog.toBase58())) {
        const memo = Buffer.from(ix.data).toString('utf8');
        if (memo.startsWith('rackrent v1 ')) return { memo, sig: s.signature, blockTime: tx.blockTime ?? s.blockTime ?? 0 };
      }
    }
  }
  return null;
}

async function load(m: RegMarket): Promise<SettledEntry | null> {
  const found = await findMemo(new Pk(m.pda));
  if (!found) return null;
  const p = MEMO_RE.exec(found.memo);
  if (!p) return null;
  const [, gpu, d0, d1, value, strike, outcome, fallback, sha256] = p;
  return {
    pda: m.pda, name: m.name, gpu: gpu as SettledEntry['gpu'], kind: m.kind, dates: m.dates?.length ? m.dates : d1 ? [d0, d1] : [d0],
    strike: Number(strike), value: Number(value), outcome: outcome.toLowerCase(), sig: found.sig, memo: found.memo, sha256,
    snapshot: snapshotFor(sha256), fetchedAt: found.blockTime, endTs: m.endTs, fromChain: true, replay: !!m.replay, fallback: !!fallback,
  };
}

// A resolved market never changes, so each pda is read from the chain once. A failed read is retried after 60 s.
export async function chainSettled(resolved: RegMarket[], budgetMs: number): Promise<Map<string, SettledEntry>> {
  const todo = resolved.filter((m) => !done().has(m.pda) && Date.now() - (failed().get(m.pda) ?? 0) > RETRY_AFTER);
  const runs = todo.map((m) => {
    let p = inflight().get(m.pda);
    if (!p) {
      const run: Promise<SettledEntry | null> = queue.then(() => load(m));
      queue = run.catch(() => null);
      p = run
        .then((e) => { if (e) done().set(m.pda, e); else failed().set(m.pda, Date.now()); return e; })
        .catch((e: Error) => { console.error('settled memo read failed', m.pda, e.message); failed().set(m.pda, Date.now()); return null; })
        .finally(() => inflight().delete(m.pda));
      inflight().set(m.pda, p);
    }
    return p;
  });
  // The caller waits up to budgetMs; reads keep going in the background and a later request finds them cached.
  await Promise.race([Promise.all(runs), sleep(budgetMs)]);
  return done();
}
