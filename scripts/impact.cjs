'use strict';
// node scripts/impact.cjs [marketPda...]   price move of a $10 buy on each open market (or the ones named)
// Exits 1 when any of them moves by more than 3 cents.
const c = require('../lib/chain.cjs');
const D = require('../lib/depth.cjs');

(async () => {
  const reg = c.readJson(c.ROOT + '/markets.json', { markets: [] });
  const pick = process.argv.slice(2);
  const list = pick.length ? reg.markets.filter((m) => pick.includes(m.pda)) : reg.markets.filter((m) => m.endTs > Date.now() / 1000);
  if (!list.length) throw new Error('no open market to measure');
  const client = c.clientFor(c.operatorKeypair());
  // the simulated buy needs $10 in the signing wallet; the operator's is mostly in the pools
  const who = (await c.usdcBalance(client.connection, client.walletPubkey())) >= D.USD || !process.env.SPONSOR_KEYPAIR ? client.walletPubkey() : c.loadKeypair(process.env.SPONSOR_KEYPAIR).publicKey;
  let worst = 0;
  for (const m of list) {
    const r = await D.impact(client, new c.PublicKey(m.pda), D.USD, who);
    worst = Math.max(worst, r.cents);
    console.log(m.name.padEnd(34), m.pda.padEnd(44), 'p', r.before.toFixed(3), 'YES', r.yes.cents.toFixed(2) + 'c', 'NO', r.no.cents.toFixed(2) + 'c');
  }
  console.log(list.length, 'markets, worst', worst.toFixed(2) + 'c');
  if (worst > D.MAX) { console.log('FAIL: over ' + D.MAX + 'c'); process.exit(1); }
  console.log('OK');
})().catch((e) => { console.error(e.message); process.exit(1); });
