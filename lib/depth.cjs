'use strict';
// Pool depth. A pm-AMM pool's liquidity decays with sqrt(time left), so open markets are topped up each keeper tick
// until a $10 buy on either side moves the price by at most MAX cents.
const c = require('./chain.cjs');
const { TransactionMessage, VersionedTransaction, ComputeBudgetProgram } = require('@solana/web3.js');
const { getAssociatedTokenAddressSync, createAssociatedTokenAccountInstruction } = require('@solana/spl-token');
const { CU, PROTOCOL_DAO } = require('@pm-amm/sdk');
const { priceFromReserves, poolValue } = require('@pm-amm/sdk/math');

const USD = 10;
const MAX = 3; // cents
const TRIGGER = 2.9; // top up above this
const TARGET = 2.5; // and aim here, leaving room for decay between ticks
const FLOOR = 25; // mUSDC the operator never deposits
const BUDGET = 200; // mUSDC a new market takes to reach depth: the keeper opens one only when it holds that

const lEffAt = (m, ts) => c.i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(Number(m.endTs) - ts, 1));
const priceOf = (m) => priceFromReserves(c.i80f48ToNumber(m.reserveYes), c.i80f48ToNumber(m.reserveNo), lEffAt(m, Number(m.lastAccrualTs)));

// One account read plus two simulations per market: the shared devnet RPC is rate limited.
// Nothing is signed or sent, so `signer` can be any wallet holding the $10.
async function impact(client, market, usd = USD, signer = client.walletPubkey()) {
  const m = await client.fetchMarket(market);
  const before = priceOf(m);
  const need = [[client.yesMint(market), signer], [client.noMint(market), signer], [c.USDC_MINT, signer], [c.USDC_MINT, PROTOCOL_DAO]];
  if (!m.authority.equals(signer)) need.push([c.USDC_MINT, m.authority]);
  const atas = need.map(([mint, owner]) => getAssociatedTokenAddressSync(mint, owner, true));
  const have = await client.connection.getMultipleAccountsInfo(atas);
  const pre = need.flatMap(([mint, owner], i) => (have[i] ? [] : [createAssociatedTokenAccountInstruction(signer, atas[i], owner, mint)]));
  const out = { before };
  for (const [side, direction] of [['yes', 'usdcToYes'], ['no', 'usdcToNo']]) {
    const swap = await client.ix.swap({ signer, market, direction, amountIn: Math.round(usd * 1e6), minOutput: 1, creatorAuthority: m.authority, collateralMint: c.USDC_MINT });
    const instructions = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }), ...pre, swap];
    const msg = new TransactionMessage({ payerKey: client.walletPubkey(), recentBlockhash: '11111111111111111111111111111111', instructions }).compileToLegacyMessage();
    const sim = await client.connection.simulateTransaction(new VersionedTransaction(msg), { replaceRecentBlockhash: true, sigVerify: false, accounts: { encoding: 'base64', addresses: [market.toBase58()] } });
    if (sim.value.err) throw new Error(side + ' simulation failed: ' + JSON.stringify(sim.value.err) + ' ' + (sim.value.logs || []).slice(-3).join(' | '));
    const after = priceOf(client.program.coder.accounts.decode('market', Buffer.from(sim.value.accounts[0].data[0], 'base64')));
    out[side] = { after, cents: Math.abs(after - before) * 100 };
  }
  out.cents = Math.max(out.yes.cents, out.no.cents);
  return out;
}

// mUSDC to add so the pool's present value grows by the ratio the impact has to shrink.
async function needed(client, market, r) {
  const m = await client.fetchMarket(market);
  const value = poolValue(r.before, lEffAt(m, Math.floor(Date.now() / 1000))) / 1e6;
  return Math.ceil(Math.max(1, value * (r.cents / TARGET - 1)));
}

async function deposit(client, market, usdc) {
  const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }), await client.ix.depositLiquidity({ signer: client.walletPubkey(), market, amount: Math.round(usdc * 1e6), collateralMint: c.USDC_MINT })];
  return c.sendIxsRetry(client, ixs);
}

// Turns what the operator's positions have released back into mUSDC: winnings of resolved markets, and YES+NO pairs
// the decaying pools have paid out.
async function recycle(client, markets, log) {
  const me = client.walletPubkey();
  for (const m of markets) {
    const pk = new c.PublicKey(m.pda);
    try {
      const a = await client.fetchMarket(pk);
      const bal = async () => [await c.tokenBalanceRaw(client.connection, client.yesMint(pk), me), await c.tokenBalanceRaw(client.connection, client.noMint(pk), me)];
      if (a.resolved) {
        const win = (await bal())[a.winningSide === 1 ? 0 : 1];
        if (win >= 1000000n) { await client.send.claimWinnings(pk); log('recycled winnings', m.name, Number(win) / 1e6); }
        continue;
      }
      if (Number(a.endTs) > Date.now() / 1000) await client.send.claimLpResiduals(pk).catch(() => {}); // nothing accrued yet is not an error
      const [y, n] = await bal();
      const pair = y < n ? y : n;
      if (pair >= 1000000n) { await client.send.redeemPair(pk, Number(pair)); log('recycled pair', m.name, Number(pair) / 1e6); }
    } catch (e) { log('recycle skipped', m.name, String(e.message).split('\n')[0]); }
  }
}

// Nearest close first: that is the board a visitor reads first.
async function topUp(client, markets, log, now = Math.floor(Date.now() / 1000)) {
  const open = markets.filter((m) => m.endTs > now + 60).sort((a, b) => a.endTs - b.endTs);
  let recycled = false, claimed = false, deposits = 0;
  for (const m of open) {
    const pk = new c.PublicKey(m.pda);
    try {
      for (let i = 0; i < 6; i++) { // impact is not linear in depth far from the target: re-measure after each add
        const r = await impact(client, pk);
        if (r.cents <= TRIGGER) break;
        const want = await needed(client, pk, r);
        let have = await c.usdcBalance(client.connection, client.walletPubkey()) - FLOOR;
        if (have < want && !recycled) { await recycle(client, markets, log); recycled = true; have = await c.usdcBalance(client.connection, client.walletPubkey()) - FLOOR; }
        if (have < want && !claimed) { // devnet faucet: 1000 mUSDC per wallet per hour, refusals are expected
          claimed = true;
          try { await c.faucet(client.connection, client.walletPubkey()); log('faucet claim for depth'); } catch (e) { log('faucet not available:', e.message.slice(0, 120)); }
          have = await c.usdcBalance(client.connection, client.walletPubkey()) - FLOOR;
        }
        const add = Math.min(want, Math.floor(have));
        if (add < 1) { log('ALERT depth: operator out of mUSDC, thin:', m.name, r.cents.toFixed(2) + 'c, wants', want); return deposits; }
        const sig = await deposit(client, pk, add);
        deposits++;
        log('DEPTH', m.name, r.cents.toFixed(2) + 'c, added', add, sig);
      }
    } catch (e) { log('depth skipped', m.name, String(e.message).split('\n')[0]); }
  }
  return deposits;
}

module.exports = { USD, MAX, FLOOR, BUDGET, impact, needed, deposit, recycle, topUp };
