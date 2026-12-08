'use strict';
// Devnet end-to-end proof: create -> trade -> price moves -> keeper resolves with memo evidence -> claim.
//   node scripts/e2e.cjs                 two markets (YES case, NO case) in parallel, about 6 minutes
//   BREAK_SETTLE=1 node scripts/e2e.cjs  settle() inverts its outcome: must exit non-zero at the resolve step
// Exits non-zero on any failed assert and prints every signature.
const fs = require('fs'), path = require('path');
const { getAssociatedTokenAddressSync } = require('@solana/spl-token');
const c = require('../lib/chain.cjs');
const S = require('../lib/settle.cjs');
const { tick } = require('../keeper/keeper.cjs');

const KEYS = path.join(c.ROOT, '.keys');
const TMP = path.join(c.ROOT, '.e2e');
const sigs = [];
const note = (label, sig) => { sigs.push([label, sig]); console.log('  tx', label, sig); };
let step = 0;
const ok = (cond, msg) => { if (!cond) { console.error('FAIL step ' + step + ': ' + msg); printSigs(); process.exit(1); } console.log('  ok:', msg); };
const printSigs = () => { console.log('\nSIGNATURES'); for (const [l, s] of sigs) console.log(l.padEnd(28), s, 'https://solscan.io/tx/' + s + '?cluster=devnet'); };
const stepLog = (s) => { step++; console.log('\n[' + step + '] ' + s); };

function loadOrMake(name) {
  fs.mkdirSync(KEYS, { recursive: true });
  const p = path.join(KEYS, name + '.json');
  if (fs.existsSync(p)) return c.loadKeypair(p);
  const kp = c.Keypair.generate();
  fs.writeFileSync(p, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  return kp;
}

(async () => {
  const conn = c.connection();
  const funder = c.operatorKeypair();
  const opKp = loadOrMake('e2e-operator'), trKp = loadOrMake('e2e-trader');
  const opClient = c.clientFor(opKp, conn), trClient = c.clientFor(trKp, conn);
  const cases = ['YES', 'NO'];

  stepLog('fund fresh operator and trader (faucet mUSDC, SOL from the keypair at OPERATOR_KEYPAIR)');
  for (const kp of [opKp, trKp]) {
    if ((await c.usdcBalance(conn, kp.publicKey)) < 200) { const r = await c.faucet(conn, kp.publicKey); note('faucet ' + kp.publicKey.toBase58().slice(0, 6), r.signature); }
  }
  const needSol = process.env.E2E_ONLY_STALE === '1' ? [[trKp, 0.01]] : [[opKp, 0.065], [trKp, 0.01]]; // two markets cost 0.028 SOL rent each; the stale-market case needs no operator wallet
  for (const [kp, want] of needSol) {
    const have = (await conn.getBalance(kp.publicKey)) / 1e9;
    if (have < want) note('sol -> ' + kp.publicKey.toBase58().slice(0, 6), await c.transferSol(conn, funder, kp.publicKey, want - have));
  }
  ok((await c.usdcBalance(conn, opKp.publicKey)) >= 100 && (await c.usdcBalance(conn, trKp.publicKey)) >= 100, 'operator and trader hold mUSDC');

  stepLog('stale market: a quote from the SDK formula reverts on chain, the simulated quote pays exactly what it quoted');
  {
    const { estimateSwapOutput } = require('@pm-amm/sdk/math');
    const live = c.readJson(path.join(c.ROOT, 'markets.json'), { markets: [] }).markets.filter((x) => x.endTs > Math.floor(Date.now() / 1000) + 600);
    let pick = null, pickAge = 0;
    for (const lm of live) {
      const mk = await opClient.fetchMarket(new c.PublicKey(lm.pda));
      if (!mk || mk.resolved) continue;
      const age = Math.floor(Date.now() / 1000) - Number(mk.lastAccrualTs.toString());
      if (age > pickAge) { pick = { lm, mk }; pickAge = age; }
    }
    ok(pick && pickAge >= 600, 'found a registry market untouched for ' + pickAge + ' s (>= 600 s)');
    const pda = new c.PublicKey(pick.lm.pda);
    const st = c.marketState(pick.mk);
    const amount = 2_000_000;
    const formula = Math.floor(estimateSwapOutput(st.x, st.y, st.lEff, amount * 0.98, 'yes').output);
    const bad = await c.simulateSwap(trClient, pda, 'usdcToYes', amount, Math.floor(formula * 0.99));
    console.log('   ', pick.lm.name, 'stale', pickAge, 's; SDK formula', formula, 'tokens');
    console.log('    formula-minOut simulation:', bad.err ? bad.err.slice(0, 200) : 'no error, would pay ' + bad.out);
    ok(bad.err && /6007|0x1777|SlippageExceeded/.test(bad.err), 'minOut = 0.99 x SDK formula reverts with SlippageExceeded (6007)');
    const quote = await c.quoteSwap(trClient, pda, 'usdcToYes', amount);
    const yesM = trClient.yesMint(pda);
    const b0 = await c.tokenBalanceRaw(conn, yesM, trKp.publicKey);
    const sig = await c.buy(trClient, pda, 'yes', amount);
    note('swap stale market', sig);
    const got = (await c.tokenBalanceRaw(conn, yesM, trKp.publicKey)) - b0;
    const diff = got > quote ? got - quote : quote - got;
    console.log('    simulated', quote.toString(), 'actual', got.toString(), 'formula over actual %', ((formula / Number(got) - 1) * 100).toFixed(2));
    ok(diff <= quote / 1000n + 1n, 'simulated quote equals the tokens received (within 0.1%)');
    ok(formula > Number(got) * 1.01, 'the SDK formula overstated the payout by more than the 1% slippage guard');
  }

  if (process.env.E2E_ONLY_STALE === '1') { console.log('\nE2E STALE PASS'); printSigs(); return; }

  stepLog('read live Ornn H100 history');
  const ornn = await c.fetchOrnn(S.ORNN('H100'));
  const hist = S.byDate(ornn.json.data);
  const { date: D0, value: v0 } = S.latest(hist);
  console.log('  latest point', D0, v0);

  stepLog('operator creates replay markets (300 s), seeded by the formula with h = 1');
  // Markets survive a red run (the guard fires before any resolve tx), so the next run resumes them instead of paying rent again.
  const STATE = path.join(TMP, 'state.json');
  const prev = c.readJson(STATE, { markets: [] });
  const markets = [];
  for (const pm of prev.markets) {
    if (!cases.includes(pm.kase)) continue;
    const chain = await opClient.fetchMarket(new c.PublicKey(pm.pda));
    if (chain && (!chain.resolved || !pm.claimedSig)) { markets.push({ ...pm, resumed: true, wasResolved: chain.resolved }); console.log('  resuming', pm.kase, pm.name, pm.pda, '(created and traded in an earlier run: swap', pm.swapSig + ')'); }
  }
  const endTs = Math.floor(Date.now() / 1000) + 310;
  for (const kase of cases.filter((k) => !markets.find((m) => m.kase === k))) {
    const K = kase === 'YES' ? Math.round((Math.floor(v0 * 10) / 10 - 0.1) * 100) / 100 : v0;
    const seedRule = { gpu: 'H100', kind: 'daily', dates: [S.addDays(D0, 1)], strike: K };
    const bps = S.seedBps(seedRule, hist);
    const name = 'H100 ' + S.dayLabel(D0) + ' > ' + S.fmtK(K) + '/hr (Ornn) [replay]';
    const r = await c.createBinary(opClient, { name, endTs, bps, depositUsdc: 50 });
    note('create ' + kase, r.signature);
    markets.push({ kase, K, bps, name, pda: r.pda, marketId: r.marketId, gpu: 'H100', kind: 'daily', dates: [D0], strike: K, endTs, seedBps: bps, deposit: 50, createSig: r.signature });
    fs.mkdirSync(TMP, { recursive: true }); c.writeJson(STATE, { markets });
    console.log('  ', name, 'seed', bps, 'bps', r.pda);
  }
  fs.mkdirSync(TMP, { recursive: true });
  c.writeJson(STATE, { markets });
  c.writeJson(path.join(TMP, 'markets.json'), { markets: markets.map(({ kase, K, resumed, yesBal, swapSig, ...m }) => ({ ...m, endTs: m.endTs })), groups: [] });
  const pending = markets.filter((m) => !m.wasResolved);
  const lastEnd = Math.max(...pending.map((m) => m.endTs), 0);
  const settledPath = path.join(TMP, 'settled.json');

  stepLog('trader buys YES for 5 mUSDC; price must move; operator creator-fee delta must be exactly 0.05 mUSDC per swap');
  const opAta = getAssociatedTokenAddressSync(c.USDC_MINT, opKp.publicKey);
  const yesOf = (m) => trClient.yesMint(new c.PublicKey(m.pda));
  for (const m of markets.filter((x) => !x.resumed)) {
    const pda = new c.PublicKey(m.pda);
    const before = c.marketState(await opClient.fetchMarket(pda)).price;
    const opBefore = BigInt((await conn.getTokenAccountBalance(opAta)).value.amount);
    const sig = await c.buy(trClient, pda, 'yes', 5_000_000);
    note('swap ' + m.kase, sig); m.swapSig = sig;
    const after = c.marketState(await opClient.fetchMarket(pda)).price;
    const opAfter = BigInt((await conn.getTokenAccountBalance(opAta)).value.amount);
    m.yesBal = await c.tokenBalanceRaw(conn, yesOf(m), trKp.publicKey);
    console.log('   ', m.kase, 'price', before.toFixed(4), '->', after.toFixed(4), 'yes tokens', m.yesBal.toString());
    ok(m.yesBal > 0n, m.kase + ': trader YES balance > 0'); m.yesBal = m.yesBal.toString();
    ok(after > before, m.kase + ': YES price moved up');
    ok(opAfter - opBefore === 50000n, m.kase + ': operator ATA up by exactly 0.05 mUSDC (creator half of the 2% fee)');
    c.writeJson(STATE, { markets });
  }
  for (const m of markets.filter((x) => x.resumed && !x.wasResolved)) { m.yesBal = (await c.tokenBalanceRaw(conn, yesOf(m), trKp.publicKey)).toString(); ok(BigInt(m.yesBal) > 0n, m.kase + ' (resumed): trader holds YES ' + m.yesBal); }

  stepLog('keeper tick one second before the earliest endTs must send nothing');
  const reg = { registry: path.join(TMP, 'markets.json'), settledPath: path.join(TMP, 'settled.json'), snapshots: path.join(TMP, 'snapshots'), gpus: ['H100'], conn, kp: opKp, client: opClient };
  const t0 = pending.length ? await tick({ ...reg, now: Math.min(...pending.map((m) => m.endTs)) - 1 }) : { sent: 0, resolved: [] };
  ok(t0.sent === 0 && t0.resolved.length === 0, 'tick before endTs: sent ' + t0.sent + ', resolved ' + t0.resolved.length);

  stepLog('wait for endTs + 5 s, then one production keeper tick');
  const waitMs = pending.length ? (lastEnd + 5) * 1000 - Date.now() : 0;
  if (waitMs > 0) { console.log('  sleeping', Math.ceil(waitMs / 1000), 's'); await c.sleep(waitMs); }
  // Guard before any irreversible tx: the keeper's planned outcome must equal the outcome derived independently from the strike rule.
  const dry = pending.length ? await tick({ ...reg, dryRun: true }) : { planned: [] };
  ok(dry.planned.length === pending.length, 'dry run plans ' + dry.planned.length + ' resolutions (' + (markets.length - pending.length) + ' already resolved in an earlier run)');
  for (const m of pending) {
    const p = dry.planned.find((x) => x.pda === m.pda);
    ok(p && p.outcome === m.kase.toLowerCase(), m.kase + ': keeper plans outcome ' + (p && p.outcome) + ' (expected ' + m.kase.toLowerCase() + ')');
  }
  let t1 = { resolved: [] };
  for (let i = 0; i < 8 && pending.length && t1.resolved.length < pending.length; i++) {
    try { t1 = await tick(reg); } catch (e) { console.log('  tick error (chain clock may lag):', String(e.message).split('\n')[0]); }
    if (t1.resolved.length < pending.length) await c.sleep(10000);
  }
  ok(t1.resolved.length === pending.length, 'keeper resolved ' + t1.resolved.length + ' of ' + pending.length + ' pending');
  const allRes = c.readJson(settledPath, { entries: [] }).entries;
  for (const m of markets) {
    const res = allRes.find((r) => r.pda === m.pda);
    ok(!!res, m.kase + ': settlement recorded');
    note('resolve ' + m.kase, res.sig);
    const chain = await opClient.fetchMarket(new c.PublicKey(m.pda));
    const want = m.kase === 'YES' ? 1 : 2;
    ok(chain.resolved && Number(chain.winningSide) === want, m.kase + ': on chain resolved, winningSide ' + chain.winningSide + ' (want ' + want + ')');
    const snapSha = c.sha256(fs.readFileSync(path.join(TMP, res.snapshot)));
    const tx = await conn.getParsedTransaction(res.sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
    const memo = tx.transaction.message.instructions.find((i) => i.programId.toBase58() === c.MEMO_PROGRAM.toBase58());
    console.log('    memo:', memo.parsed);
    ok(memo.parsed.includes('sha256=' + snapSha), m.kase + ': memo carries the sha256 of the snapshot file (' + snapSha.slice(0, 12) + '...)');
    ok(memo.parsed.includes(m.kase) && memo.parsed.includes('v=' + v0.toFixed(2)), m.kase + ': memo carries outcome and value');
    const resolveIx = tx.transaction.message.instructions.length >= 2;
    ok(resolveIx, m.kase + ': memo and resolve share one transaction');
  }

  stepLog('trader claims (USDC delta read from the claim transaction itself)');
  const usdcDelta = async (sig) => {
    const tx = await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
    const pick = (arr) => { const b = (arr || []).find((x) => x.mint === c.USDC_MINT.toBase58() && x.owner === trKp.publicKey.toBase58()); return b ? BigInt(b.uiTokenAmount.amount) : 0n; };
    return pick(tx.meta.postTokenBalances) - pick(tx.meta.preTokenBalances);
  };
  for (const m of markets) {
    const pda = new c.PublicKey(m.pda);
    const yes = m.yesBal ? BigInt(m.yesBal) : await c.tokenBalanceRaw(conn, yesOf(m), trKp.publicKey);
    if (!m.claimedSig) { m.claimedSig = await trClient.send.claimWinnings(pda); c.writeJson(STATE, { markets }); }
    note('claim ' + m.kase, m.claimedSig);
    const delta = await usdcDelta(m.claimedSig);
    console.log('   ', m.kase, 'yes tokens held', yes.toString(), 'claim usdc delta', delta.toString());
    if (m.kase === 'YES') ok(delta >= yes - 1n && delta <= yes + 1n, 'YES case: claim pays 1 mUSDC per YES token (delta ' + delta + ' vs ' + yes + ')');
    else ok(delta === 0n, 'NO case: the YES claim pays 0');
  }
  // Write the resolutions into the store: replay markets join markets.json (replays), their snapshots join snapshots/ so
  // /settled and scripts/verify.cjs show them from chain and recompute them.
  const storePath = path.join(c.ROOT, 'markets.json');
  const store = c.readJson(storePath, { markets: [], groups: [], replays: [] });
  store.replays = store.replays || [];
  for (const m of markets) {
    if (!store.replays.find((r) => r.pda === m.pda)) store.replays.push({ name: m.name, pda: m.pda, gpu: m.gpu, kind: m.kind, dates: m.dates, strike: m.strike, endTs: m.endTs, replay: true });
  }
  c.writeJson(storePath, store);
  const rootSnaps = path.join(c.ROOT, 'snapshots');
  const idx = c.readJson(path.join(rootSnaps, 'index.json'), {});
  for (const [sha, rel] of Object.entries(c.readJson(path.join(TMP, 'snapshots', 'index.json'), {}))) {
    if (idx[sha] && fs.existsSync(path.join(rootSnaps, idx[sha]))) continue;
    fs.mkdirSync(path.dirname(path.join(rootSnaps, rel)), { recursive: true });
    fs.copyFileSync(path.join(TMP, 'snapshots', rel), path.join(rootSnaps, rel));
    idx[sha] = rel;
  }
  c.writeJson(path.join(rootSnaps, 'index.json'), idx);
  fs.rmSync(STATE);
  console.log('\nE2E PASS');
  printSigs();
})().catch((e) => { console.error('E2E ERROR', e); process.exit(1); });
