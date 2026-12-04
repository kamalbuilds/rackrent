'use strict';
// Quote vs actual on a stale market: simulate the swap, send it, compare the tokens received.
const c = require('../lib/chain.cjs');
const { estimateSwapOutput } = require('@pm-amm/sdk/math');
(async () => {
  const conn = c.connection();
  const tr = c.loadKeypair(c.ROOT + '/.keys/e2e-trader.json');
  const cl = c.clientFor(tr, conn);
  const reg = c.readJson(c.ROOT + '/markets.json', { markets: [] });
  const m = reg.markets.find((x) => x.name === (process.argv[2] || 'H100 Dec 7 > $2.90/hr (Ornn)'));
  const pda = new c.PublicKey(m.pda);
  const mk = await cl.fetchMarket(pda);
  const st = c.marketState(mk);
  const lastAccr = Number(mk.lastAccrualTs.toString());
  console.log(m.name, 'seconds since last accrual', Math.floor(Date.now() / 1000) - lastAccr);
  const amount = 5_000_000;
  const sdkEst = estimateSwapOutput(st.x, st.y, st.lEff, amount * 0.98, 'yes').output;
  const q = await c.quoteSwap(cl, pda, 'usdcToYes', amount);
  const yes = cl.yesMint(pda);
  const b0 = await c.tokenBalanceRaw(conn, yes, tr.publicKey);
  const sig = await c.buy(cl, pda, 'yes', amount);
  const got = (await c.tokenBalanceRaw(conn, yes, tr.publicKey)) - b0;
  console.log('sdk formula', Math.round(sdkEst), 'simulated', q.toString(), 'actual', got.toString(), 'formula over actual %', ((sdkEst / Number(got) - 1) * 100).toFixed(2), 'sim vs actual %', ((Number(q) / Number(got) - 1) * 100).toFixed(3));
  console.log('tx', sig);
})().catch((e) => { console.error(e.message); process.exit(1); });