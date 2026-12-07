'use strict';
// Rackrent keeper: fetches the Ornn index, keeps raw snapshots + first-seen times, resolves markets
// (Memo evidence + resolveMarket in ONE transaction), claims LP residuals, opens the next daily board.
//   node keeper/keeper.cjs            one tick
//   node keeper/keeper.cjs --loop 600 tick every 600 s
//   --boards                          also open the next daily boards (costs operator SOL + mUSDC)
const fs = require('fs');
const path = require('path');
const { ComputeBudgetProgram } = require('@solana/web3.js');
const { CU } = require('@pm-amm/sdk');
const c = require('../lib/chain.cjs');
const S = require('../lib/settle.cjs');
const K = require('../lib/catalogue.cjs');

const ROOT = c.ROOT;
const DEFAULTS = {
  registry: path.join(ROOT, 'markets.json'),
  settledPath: path.join(ROOT, 'settled.json'),
  snapshots: path.join(ROOT, 'snapshots'),
  gpus: ['H100', 'B200'],
  boards: false,
  boardDays: { H100: 5, B200: 3 }, // dailies opened ahead of today (ET), per GPU
};
const todayET = (now) => new Date((now - 5 * 3600) * 1000).toISOString().slice(0, 10); // EST, Dec-Feb

function ingest(gpu, ornn, o, now) {
  // raw snapshot (only when the body is new) + first-seen log
  const dir = path.join(o.snapshots, gpu);
  fs.mkdirSync(dir, { recursive: true });
  const idxPath = path.join(o.snapshots, 'index.json');
  const idx = c.readJson(idxPath, {});
  let rel = idx[ornn.sha];
  if (!rel || !fs.existsSync(path.join(o.snapshots, rel))) {
    rel = gpu + '/' + new Date(now * 1000).toISOString().replace(/[:.]/g, '-') + '.json';
    fs.writeFileSync(path.join(o.snapshots, rel), ornn.body);
    idx[ornn.sha] = rel;
    c.writeJson(idxPath, idx);
  }
  const logPath = path.join(o.snapshots, 'first-seen.jsonl');
  const rows = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const seen = new Set(rows.filter((r) => r.gpu === gpu).map((r) => r.date));
  const baseline = seen.size === 0;
  const fresh = [];
  for (const p of ornn.json.data) {
    const date = String(p.timestamp).slice(0, 10);
    if (seen.has(date)) continue;
    fresh.push({ gpu, date, value: Number(p.index_value), first_seen_at: new Date(now * 1000).toISOString(), baseline, sha256: ornn.sha, snapshot: rel });
  }
  if (fresh.length) fs.appendFileSync(logPath, fresh.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return { rel, fresh };
}

// "As first published": first-seen values win over the current body.
function firstPublished(gpu, o, currentMap) {
  const logPath = path.join(o.snapshots, 'first-seen.jsonl');
  const m = new Map(currentMap);
  if (fs.existsSync(logPath)) for (const l of fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean)) { const r = JSON.parse(l); if (r.gpu === gpu) m.set(r.date, r.value); }
  return m;
}

// The memo cites the response in which the settled value was first seen, not the resolve-time fetch.
function firstSeenSha(gpu, o, res, fallbackSha) {
  const logPath = path.join(o.snapshots, 'first-seen.jsonl');
  if (!fs.existsSync(logPath)) return fallbackSha;
  const rows = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.gpu === gpu);
  const lastDate = res.used.filter((u) => !u.fallback).map((u) => u.date).sort().pop();
  const row = rows.find((r) => r.date === lastDate);
  return row ? row.sha256 : fallbackSha;
}

const ruleOf = (m) => ({ gpu: m.gpu, kind: m.kind, dates: m.dates, strike: m.strike, endTs: m.endTs });

function tweet(entry) {
  const d = entry.kind === 'daily' ? S.dayLabel(entry.dates[0]) : entry.name;
  return 'Ornn ' + entry.gpu + ' printed $' + entry.value.toFixed(2) + ' for ' + d + '. "' + entry.name + '" paid ' + entry.outcome.toUpperCase() + '. Tomorrow\'s board is open. https://solscan.io/tx/' + entry.sig + '?cluster=devnet';
}

async function tick(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const now = o.now || Math.floor(Date.now() / 1000);
  const conn = o.conn || c.connection();
  const kp = o.kp || c.operatorKeypair();
  const client = o.client || c.clientFor(kp, conn);
  const log = o.log || ((...a) => console.log(new Date().toISOString(), ...a));
  const out = { sent: 0, resolved: [], created: [], skipped: [], planned: [] };

  const raw = {}, merged = {}, snap = {};
  for (const g of o.gpus) {
    const ornn = await c.fetchOrnn(S.ORNN(g)); // throws unless success === true: the tick is refused
    const ing = ingest(g, ornn, o, now);
    raw[g] = S.byDate(ornn.json.data);
    merged[g] = firstPublished(g, o, raw[g]);
    snap[g] = { sha: ornn.sha, rel: ing.rel, fresh: ing.fresh };
    if (ing.fresh.length && !ing.fresh[0].baseline) log('new ' + g + ' points', ing.fresh.map((r) => r.date + '=' + r.value).join(' '));
  }

  const reg = c.readJson(o.registry, { markets: [], groups: [] });
  const settled = c.readJson(o.settledPath, { entries: [] });
  const done = new Set(settled.entries.map((e) => e.pda));

  for (const m of reg.markets) {
    if (done.has(m.pda) || now < m.endTs || !o.gpus.includes(m.gpu)) continue;
    const chainM = await client.fetchMarket(new c.PublicKey(m.pda));
    if (!chainM) { out.skipped.push({ pda: m.pda, why: 'not on chain' }); continue; }
    if (chainM.resolved) { out.skipped.push({ pda: m.pda, why: 'already resolved on chain' }); continue; }
    const rule = ruleOf(m);
    const res = S.settle(rule, merged[m.gpu], now);
    if (!res.ready) { out.skipped.push({ pda: m.pda, why: res.reason }); continue; }
    const sha = firstSeenSha(m.gpu, o, res, snap[m.gpu].sha);
    const snapRel = c.readJson(path.join(o.snapshots, 'index.json'), {})[sha] || snap[m.gpu].rel;
    const memo = S.memoText(rule, res, sha);
    if (o.dryRun) { out.planned.push({ pda: m.pda, name: m.name, outcome: res.outcome, value: res.value, memo }); continue; }
    const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }), c.memoIx(memo, kp.publicKey),
      await client.ix.resolveMarket({ signer: kp.publicKey, market: new c.PublicKey(m.pda), side: res.outcome })];
    const sig = await c.sendIxsRetry(client, ixs);
    out.sent++;
    const after = await client.fetchMarket(new c.PublicKey(m.pda));
    const want = res.outcome === 'yes' ? 1 : 2;
    if (!after.resolved || Number(after.winningSide) !== want) { log('ALERT resolve post-condition failed for', m.name, 'resolved=' + after.resolved, 'side=' + after.winningSide); continue; }
    const entry = { pda: m.pda, name: m.name, gpu: m.gpu, kind: m.kind, dates: m.dates, strike: m.strike, value: res.value, used: res.used, outcome: res.outcome, sig, memo, sha256: sha, snapshot: 'snapshots/' + snapRel, fetchedAt: new Date(now * 1000).toISOString(), endTs: m.endTs, source: S.ORNN(m.gpu), sourcePage: S.ORNN_PAGE[m.gpu] };
    settled.entries.push(entry); done.add(m.pda);
    c.writeJson(o.settledPath, settled);
    out.resolved.push({ ...entry });
    log('RESOLVED', m.name, '->', res.outcome.toUpperCase(), 'v=' + res.value, sig);
    console.log('TWEET: ' + tweet(entry));
    // operator is the LP: release its residual tokens
    try { await client.send.claimLpResiduals(new c.PublicKey(m.pda)); out.sent++; } catch (e) { log('lp residual claim skipped:', String(e.message).split('\n')[0]); }
  }

  // Groups: resolve the winning bucket once every December value is final.
  for (const g of reg.groups || []) {
    if (done.has(g.pda) || now < g.endTs || g.legs.length !== 6 || !o.gpus.includes(g.gpu)) continue;
    const rule = { gpu: g.gpu, kind: 'month', dates: g.dates, strike: 0, endTs: g.endTs };
    const res = S.settle(rule, merged[g.gpu], now);
    if (!res.ready) { out.skipped.push({ pda: g.pda, why: res.reason }); continue; }
    const win = K.winningLeg(res.value, g);
    const sha = snap[g.gpu].sha;
    const memo = 'rackrent v1 ' + g.gpu + ' ' + g.dates[0] + '..' + g.dates[g.dates.length - 1] + ' avg=' + res.value.toFixed(2) + ' bucket=' + g.legs[win].name + ' sha256=' + sha;
    const group = new c.PublicKey(g.pda);
    const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }), c.memoIx(memo, kp.publicKey), await client.ix.resolveGroup({ authority: kp.publicKey, group, winningLeg: win })];
    for (let i = 0; i < g.legs.length; i++) ixs.push(await client.ix.resolveGroupLeg({ group, market: new c.PublicKey(g.legs[i].pda), legIndex: i }));
    const sig = await client.sendIxs(ixs);
    out.sent++;
    const after = await client.fetchGroup(group);
    if (!after.resolved || after.winningLeg !== win) { log('ALERT group resolve post-condition failed', g.name); continue; }
    const entry = { pda: g.pda, name: g.name, gpu: g.gpu, kind: 'group', dates: g.dates, value: res.value, outcome: g.legs[win].name, winningLeg: win, used: res.used, sig, memo, sha256: sha, snapshot: 'snapshots/' + snap[g.gpu].rel, fetchedAt: new Date(now * 1000).toISOString(), endTs: g.endTs, source: S.ORNN(g.gpu), sourcePage: S.ORNN_PAGE[g.gpu] };
    settled.entries.push(entry); done.add(g.pda);
    c.writeJson(o.settledPath, settled);
    out.resolved.push(entry);
    log('RESOLVED GROUP', g.name, '->', g.legs[win].name, sig);
  }

  // "revised later to X": compare what each settlement used with the live body.
  let changed = false;
  for (const e of settled.entries) {
    if (e.kind === 'group' || !raw[e.gpu]) continue;
    const rev = (e.used || []).filter((u) => !u.fallback && raw[e.gpu].has(u.date) && raw[e.gpu].get(u.date) !== u.value).map((u) => ({ date: u.date, was: u.value, now: raw[e.gpu].get(u.date) }));
    const next = rev.length ? rev : undefined;
    if (JSON.stringify(next) !== JSON.stringify(e.revisedLater)) { e.revisedLater = next; changed = true; }
  }
  if (changed) c.writeJson(o.settledPath, settled);

  // Next daily board, first tick after 14:00Z.
  if (o.boards && new Date(now * 1000).getUTCHours() >= 14) {
    const today = todayET(now);
    for (const g of o.gpus) {
      const lastPub = S.latest(raw[g]);
      const dates = Array.from({ length: o.boardDays[g] + 1 }, (_, k) => S.addDays(today, k)).filter((d) => d > lastPub.date);
      const strikes = S.dailyStrikes(g, lastPub.value).slice(g === 'H100' ? 0 : 1, g === 'H100' ? 3 : 2); // H100 full ladder, B200 centre strike
      for (const spec of K.dailySpecs(g, dates, raw[g], strikes)) {
        if (reg.markets.find((m) => m.name === spec.name)) continue;
        if ((await conn.getBalance(kp.publicKey)) < 0.06e9 || (await c.usdcBalance(conn, kp.publicKey)) < spec.deposit) { log('board creation paused: operator low on SOL or mUSDC'); break; }
        const r = await c.createBinary(client, { name: spec.name, endTs: spec.endTs, bps: spec.bps, depositUsdc: spec.deposit });
        reg.markets.push({ name: spec.name, pda: r.pda, marketId: r.marketId, gpu: g, kind: 'daily', dates: spec.dates, strike: spec.strike, endTs: spec.endTs, seedBps: spec.bps, seedSource: 'model', deposit: spec.deposit, createSig: r.signature });
        c.writeJson(o.registry, reg);
        out.created.push(spec.name); out.sent++;
        log('CREATED', spec.name, spec.bps + 'bps', r.pda);
      }
    }
  }
  out.snapshots = snap;
  return out;
}

module.exports = { tick, firstPublished, ruleOf };

if (require.main === module) {
  const a = process.argv.slice(2);
  const li = a.indexOf('--loop');
  const loop = li >= 0 ? Number(a[li + 1]) : 0;
  const boards = a.includes('--boards');
  (async () => {
    for (;;) {
      try { const r = await tick({ boards }); console.log(new Date().toISOString(), 'tick ok: sent', r.sent, 'resolved', r.resolved.length, 'created', r.created.length, 'waiting', r.skipped.length); }
      catch (e) { console.error(new Date().toISOString(), 'tick failed:', e.message); if (!loop) process.exit(1); }
      if (!loop) break;
      await c.sleep(loop * 1000);
    }
  })();
}
