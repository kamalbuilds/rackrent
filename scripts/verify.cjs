'use strict';
// node scripts/verify.cjs <marketPda>
// Reads the resolution memo from the chain, finds the raw Ornn snapshot whose sha256 the memo cites, recomputes the
// settlement from that snapshot (plus first-seen values), and compares the recomputed memo with the on-chain one.
const fs = require('fs'), path = require('path');
const c = require('../lib/chain.cjs');
const S = require('../lib/settle.cjs');
const { findResolution } = require('../lib/chainsettle.cjs');
const { firstPublished } = require('../keeper/keeper.cjs');

(async () => {
  const pda = process.argv[2];
  if (!pda) { console.error('usage: node scripts/verify.cjs <marketPda>'); process.exit(2); }
  const reg = c.readJson(path.join(c.ROOT, 'markets.json'), { markets: [], groups: [], replays: [] });
  const m = [...reg.markets, ...(reg.replays || [])].find((x) => x.pda === pda);
  if (!m) { console.error('market ' + pda + ' is not in markets.json'); process.exit(1); }
  const conn = c.connection();
  const res = await findResolution(conn, pda);
  if (!res) { console.error('no resolve transaction with a rackrent memo found on chain for ' + pda); process.exit(1); }
  const snaps = path.join(c.ROOT, 'snapshots');
  const idx = c.readJson(path.join(snaps, 'index.json'), {});
  const rel = idx[res.parsed.sha256];
  if (!rel) { console.error('no committed snapshot with sha256 ' + res.parsed.sha256); process.exit(1); }
  const body = fs.readFileSync(path.join(snaps, rel));
  const sha = c.sha256(body);
  const map = firstPublished(m.gpu, { snapshots: snaps }, S.byDate(JSON.parse(body.toString()).data));
  const rule = { gpu: m.gpu, kind: m.kind, dates: m.dates, strike: m.strike, endTs: m.endTs };
  const out = S.settle(rule, map, m.endTs);
  if (!out.ready) { console.error('not ready from snapshot'); process.exit(1); }
  const memo = S.memoText(rule, { ...out, outcome: process.env.BREAK_VERIFY === '1' ? (out.outcome === 'yes' ? 'no' : 'yes') : out.outcome }, sha);
  console.log('market          ', m.name);
  console.log('resolve tx      ', res.signature);
  console.log('snapshot        ', 'snapshots/' + rel, 'sha256', sha);
  console.log('recomputed memo ', memo);
  console.log('on-chain memo   ', res.memo);
  if (memo === res.memo && sha === res.parsed.sha256) console.log('VERIFIED');
  else { console.log('MISMATCH'); process.exit(1); }
})().catch((e) => { console.error(e.message); process.exit(1); });
