'use strict';
// node scripts/verify.cjs <marketPda>
// Recomputes a settlement from the committed snapshot and first-seen log, then compares it with the memo in the on-chain resolve tx.
const fs = require('fs'), path = require('path');
const c = require('../lib/chain.cjs');
const S = require('../lib/settle.cjs');
const { firstPublished } = require('../keeper/keeper.cjs');

(async () => {
  const pda = process.argv[2];
  if (!pda) { console.error('usage: node scripts/verify.cjs <marketPda>'); process.exit(2); }
  const settled = c.readJson(path.join(c.ROOT, 'settled.json'), { entries: [] });
  const reg = c.readJson(path.join(c.ROOT, 'markets.json'), { markets: [], groups: [] });
  const e = settled.entries.find((x) => x.pda === pda);
  if (!e) { console.error('no settlement recorded for ' + pda); process.exit(1); }
  const file = path.join(c.ROOT, e.snapshot);
  const body = fs.readFileSync(file);
  const sha = c.sha256(body);
  const json = JSON.parse(body.toString());
  const opts = { snapshots: path.join(c.ROOT, 'snapshots') };
  const map = firstPublished(e.gpu, opts, S.byDate(json.data));
  let memo;
  if (e.kind === 'group') {
    const g = reg.groups.find((x) => x.pda === pda);
    const res = S.settle({ gpu: g.gpu, kind: 'month', dates: g.dates, strike: 0, endTs: g.endTs }, map, e.endTs);
    const win = require('../lib/catalogue.cjs').winningLeg(res.value, g);
    memo = 'rackrent v1 ' + g.gpu + ' ' + g.dates[0] + '..' + g.dates[g.dates.length - 1] + ' avg=' + res.value.toFixed(2) + ' bucket=' + g.legs[win].name + ' sha256=' + sha;
  } else {
    const m = reg.markets.find((x) => x.pda === pda);
    const rule = { gpu: m.gpu, kind: m.kind, dates: m.dates, strike: m.strike, endTs: m.endTs };
    const res = S.settle(rule, map, e.endTs);
    if (!res.ready) { console.error('not ready from snapshot'); process.exit(1); }
    memo = S.memoText(rule, res, sha);
  }
  const tx = await c.connection().getParsedTransaction(e.sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
  const ix = tx.transaction.message.instructions.find((i) => i.programId.toBase58() === c.MEMO_PROGRAM.toBase58());
  const onchain = ix && (ix.parsed || Buffer.from(ix.data || '', 'base64').toString());
  console.log('snapshot sha256 ', sha);
  console.log('recomputed memo ', memo);
  console.log('on-chain memo   ', onchain);
  if (memo === onchain && sha === e.sha256) { console.log('VERIFIED'); } else { console.log('MISMATCH'); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
