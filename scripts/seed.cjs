'use strict';
// Creates the opening catalogue on devnet, idempotent by name, writes markets.json after every market.
const path = require('path');
const c = require('../lib/chain.cjs');
const S = require('../lib/settle.cjs');
const K = require('../lib/catalogue.cjs');
const { ComputeBudgetProgram } = require('@solana/web3.js');
const { CU } = require('@pm-amm/sdk');

const REG = path.join(c.ROOT, 'markets.json');
const ONLY = process.env.SEED_ONLY ? process.env.SEED_ONLY.split(',') : null; // dailies,weeks,months,group
const DRY = process.env.DRY_RUN === '1';

async function main() {
  const conn = c.connection(), kp = c.operatorKeypair(), client = c.clientFor(kp, conn);
  const reg = c.readJson(REG, { markets: [], groups: [] });
  const hist = {};
  for (const g of ['H100', 'B200']) { const r = await c.fetchOrnn(S.ORNN(g)); hist[g] = S.byDate(r.json.data); }
  const last = { H100: S.latest(hist.H100), B200: S.latest(hist.B200) };
  console.log('ornn last', JSON.stringify(last));
  const specs = [];
  const want = (k) => !ONLY || ONLY.includes(k);
  if (want('dailies')) for (const g of ['H100', 'B200']) specs.push(...K.dailySpecs(g, ['2026-12-05', '2026-12-06', '2026-12-07'].filter((d) => d > last[g].date), hist[g]));
  if (want('weeks')) { specs.push(...K.weekSpecs('H100', '2026-12-01', '2026-12-07', [2.9, 3.0], hist.H100)); specs.push(...K.weekSpecs('B200', '2026-12-01', '2026-12-07', [8.75, 9.0], hist.B200)); }
  let ladDec = new Map(), ladJan = new Map();
  if (want('months') || want('group')) { ladDec = await K.polyLadder('2026-12'); ladJan = await K.polyLadder('2027-01'); }
  if (want('months')) {
    specs.push(...K.monthSpecs('H100', '2026-12', [2.8, 2.9, 3.0, 3.1, 3.2], hist.H100, ladDec));
    specs.push(...K.monthSpecs('H100', '2027-01', [2.8, 3.0, 3.2], hist.H100, ladJan));
    specs.push(...K.monthSpecs('B200', '2026-12', [8.5, 9.0, 9.5], hist.B200, null));
  }
  if (process.env.SEED_NAME) { const keep = specs.filter((s) => s.name.includes(process.env.SEED_NAME)); specs.length = 0; specs.push(...keep); }
  const need = specs.filter((s) => !reg.markets.find((m) => m.name === s.name)).reduce((a, s) => a + s.deposit, 0);
  console.log('binaries planned', specs.length, 'mUSDC needed for the missing ones', need);
  if (DRY) { for (const s of specs) console.log(s.name, s.bps, s.deposit, s.seedSource || ''); return; }

  for (const s of specs) {
    if (reg.markets.find((m) => m.name === s.name)) continue;
    let bal = await c.usdcBalance(conn, kp.publicKey);
    if (bal < s.deposit) { try { await c.faucet(conn, kp.publicKey); bal = await c.usdcBalance(conn, kp.publicKey); console.log('faucet ->', bal, 'mUSDC'); } catch (e) { console.log('STOP: need mUSDC, ' + e.message); break; } }
    const sol0 = await conn.getBalance(kp.publicKey);
    if (sol0 < 0.06e9) { console.log('STOP: operator SOL low', sol0 / 1e9); break; }
    const r = await c.createBinary(client, { name: s.name, endTs: s.endTs, bps: s.bps, depositUsdc: s.deposit });
    const sol1 = await conn.getBalance(kp.publicKey);
    reg.markets.push({ name: s.name, pda: r.pda, marketId: r.marketId, gpu: s.gpu, kind: s.kind, dates: s.dates, strike: s.strike, endTs: s.endTs, seedBps: s.bps, seedSource: s.seedSource || 'model', deposit: s.deposit, createSig: r.signature });
    c.writeJson(REG, reg);
    console.log('created', s.name, s.bps + 'bps', r.pda, 'sol cost', ((sol0 - sol1) / 1e9).toFixed(4));
  }

  const existing = reg.groups.find((g) => g.name === 'H100 Dec 2026 avg $/hr bucket');
  if (want('group') && !(existing && existing.legs.length === 6)) {
    const g = K.groupSpec('2026-12', ladDec);
    console.log('group legs', g.legs.map((l) => l.bps).join(','));
    const { randomU48 } = require('@pm-amm/sdk');
    const authority = kp.publicKey, groupId = existing ? existing.groupId : randomU48(), group = client.groupPda(groupId);
    let bal = await c.usdcBalance(conn, kp.publicKey);
    if (bal < g.deposit * 6) { try { await c.faucet(conn, kp.publicKey); } catch (e) { console.log('STOP group: ' + e.message); return; } }
    const entry = existing || { name: g.name, pda: group.toBase58(), groupId, gpu: g.gpu, ym: g.ym, endTs: g.endTs, dates: g.dates, deposit: g.deposit, legs: [] };
    if (!existing) {
      reg.groups.push(entry);
      entry.createSig = await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }), await client.ix.initializeGroupMarket({ authority, groupId, endTs: g.endTs, name: g.name, legCount: g.legs.length })]);
      c.writeJson(REG, reg);
    }
    for (let i = entry.legs.length; i < g.legs.length; i++) {
      const L = g.legs[i], marketId = randomU48(), market = client.marketPda(marketId);
      const sig = await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
        await client.ix.initializeMarket({ authority, marketId, endTs: g.endTs, name: L.name, initialPriceBps: L.bps, collateralMint: c.USDC_MINT }),
        await client.ix.depositLiquidity({ signer: authority, market, amount: g.deposit * 1e6, collateralMint: c.USDC_MINT }),
        await client.ix.attachLegToGroup({ authority, group, market, legIndex: i })]);
      entry.legs.push({ ...L, pda: market.toBase58(), marketId, createSig: sig });
      c.writeJson(REG, reg);
      console.log('leg', i, L.name, L.bps + 'bps', market.toBase58());
    }
  }
  console.log('done: binaries', reg.markets.length, 'groups', reg.groups.length);
}
main().catch((e) => { console.error(e); process.exit(1); });
