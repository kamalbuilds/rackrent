'use strict';
// Shared devnet plumbing for seed, keeper, e2e, verify. CommonJS on purpose (anchor core is CJS).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram, LAMPORTS_PER_SOL } = require('@solana/web3.js');
const { AnchorProvider, Wallet } = require('@anchor-lang/core');
const { getAssociatedTokenAddressSync } = require('@solana/spl-token');
const { PmAmmClient, randomU48, CU } = require('@pm-amm/sdk');
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require('@pm-amm/sdk/math');

const ROOT = path.join(__dirname, '..');
const PROGRAM_ID = new PublicKey('GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y');
const USDC_MINT = new PublicKey('3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ');
const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const FAUCET = 'https://pm-amm-devnet.vercel.app/api/faucet';

function loadEnv() {
  for (const f of ['.env.local', '.env']) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    }
  }
}
loadEnv();
const RPC = process.env.RPC_URL || 'https://api.devnet.solana.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The public devnet endpoints answer 429 when many agents share an IP: rotate across endpoints and back off instead of failing.
const RPC_POOL = [RPC, ...(process.env.RPC_FALLBACKS || 'https://api.devnet.solana.com,https://solana-devnet.api.onfinality.io/public').split(',')].filter((u, i, a) => u && a.indexOf(u) === i);
async function retryFetch(url, init, doFetch) {
  let method = '';
  try { method = JSON.parse(init && init.body).method; } catch { /* not a json-rpc body */ }
  const sticky = method === 'sendTransaction' || method === 'simulateTransaction'; // blockhash lives on one node: do not hop
  let nodeBehind = 0;
  for (let i = 0; ; i++) {
    const target = i === 0 || sticky ? url : RPC_POOL[i % RPC_POOL.length];
    const res = await doFetch(target, init);
    if (res.status === 429 && i < 80) { await sleep(Math.min(8000, 500 * 2 ** Math.min(i, 4)) + Math.floor(Math.random() * 600)); continue; }
    if (sticky && res.ok && nodeBehind < 6) {
      const txt = await res.clone().text();
      if (/Blockhash not found|BlockhashNotFound/.test(txt)) { nodeBehind++; await sleep(1500); continue; }
    }
    return res;
  }
}
// Confirmation by polling signature statuses: the shared websocket endpoints are rate limited too.
async function pollConfirm(conn, strategy) {
  const sig = typeof strategy === 'string' ? strategy : strategy.signature;
  for (let i = 0; i < 80; i++) {
    const st = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
    if (st) {
      if (st.err) throw new Error('transaction ' + sig + ' failed: ' + JSON.stringify(st.err));
      if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') return { context: { slot: st.slot }, value: { err: null } };
    }
    await sleep(1500);
  }
  throw new Error('transaction ' + sig + ' not confirmed after 120 s');
}
const connection = () => {
  const conn = new Connection(RPC, { commitment: 'confirmed', disableRetryOnRateLimit: true, fetch: (u, i) => retryFetch(u, i, (a, b) => fetch(a, b)) });
  conn.confirmTransaction = (strategy) => pollConfirm(conn, strategy);
  return conn;
};
const loadKeypair = (p) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, 'utf8'))));
function operatorKeypair() {
  if (!process.env.OPERATOR_KEYPAIR) throw new Error('OPERATOR_KEYPAIR env var (path to keypair json) is required');
  return loadKeypair(process.env.OPERATOR_KEYPAIR);
}
function clientFor(kp, conn = connection()) {
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: 'confirmed' });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}
const readClient = (conn = connection()) => PmAmmClient.readOnly(conn, PROGRAM_ID, USDC_MINT);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function usdcBalance(conn, owner) {
  return Number(await tokenBalanceRaw(conn, USDC_MINT, owner)) / 1e6;
}
async function tokenBalanceRaw(conn, mint, owner) {
  for (let i = 0; ; i++) {
    try { return BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner))).value.amount); }
    catch (e) {
      if (/could not find account|Invalid param/i.test(String(e.message))) return 0n; // the ATA does not exist yet
      if (i >= 5) throw e;
      await sleep(1500 * (i + 1));
    }
  }
}
async function faucet(conn, wallet, role) {
  const res = await fetch(FAUCET, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: wallet.toBase58(), ...(role ? { role } : {}) }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('faucet ' + res.status + ' ' + JSON.stringify(body));
  await conn.confirmTransaction(body.signature, 'confirmed');
  return body;
}
async function transferSol(conn, from, to, sol) {
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports: Math.round(sol * LAMPORTS_PER_SOL) }));
  tx.feePayer = from.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(from);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction(sig, 'confirmed');
  return sig;
}

// Live price + effective liquidity, the way the reference app computes them.
function marketState(m, nowSecs = Math.floor(Date.now() / 1000)) {
  const endTs = Number(m.endTs.toString());
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(endTs - nowSecs, 1));
  const x = i80f48ToNumber(m.reserveYes), y = i80f48ToNumber(m.reserveNo);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff), endTs };
}

// Binary market whose endTs lands exactly on a chosen timestamp (send.createMarket only takes a duration).
async function createBinary(client, { name, endTs, bps, depositUsdc }) {
  if (Buffer.byteLength(name) > 64) throw new Error('name > 64 bytes: ' + name);
  const authority = client.walletPubkey();
  const marketId = randomU48();
  const market = client.marketPda(marketId);
  const ata = getAssociatedTokenAddressSync(USDC_MINT, authority);
  const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    await client.ix.initializeMarket({ authority, marketId, endTs, name, initialPriceBps: bps, collateralMint: USDC_MINT }),
    await client.ix.depositLiquidity({ signer: authority, market, amount: Math.floor(depositUsdc * 1e6), collateralMint: USDC_MINT })];
  void ata;
  const signature = await client.sendIxs(ixs);
  return { marketId, pda: market.toBase58(), signature };
}

// Instructions of a swap the way send.swap builds them (missing ATAs created by the signer, fee ATAs included).
async function swapIxs(client, market, direction, amountInMicro, minOutMicro, signerPk) {
  const { PROTOCOL_DAO } = require('@pm-amm/sdk');
  const { createAssociatedTokenAccountInstruction, getAssociatedTokenAddressSync: ata } = require('@solana/spl-token');
  const conn = client.connection;
  const signer = signerPk || client.walletPubkey();
  const m = await client.fetchMarket(market);
  if (!m) throw new Error('swap: market not found');
  const authority = m.authority;
  const need = [[client.yesMint(market), signer], [client.noMint(market), signer], [USDC_MINT, signer], [USDC_MINT, PROTOCOL_DAO]];
  if (!authority.equals(signer)) need.push([USDC_MINT, authority]);
  const pre = [];
  for (const [mint, owner] of need) {
    const a = ata(mint, owner, true);
    if (!(await conn.getAccountInfo(a))) pre.push(createAssociatedTokenAccountInstruction(signer, a, owner, mint));
  }
  const ix = await client.ix.swap({ signer, market, direction, amountIn: amountInMicro, minOutput: minOutMicro, creatorAuthority: authority, collateralMint: USDC_MINT });
  return [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }), ...pre, ix];
}

// Simulate a swap with a chosen minOutput; returns {err, out} where out is the token amount the program would pay.
async function simulateSwap(client, market, direction, amountInMicro, minOutMicro) {
  const conn = client.connection;
  const signer = client.walletPubkey();
  const outMint = direction === 'usdcToYes' ? client.yesMint(market) : client.noMint(market);
  const outAta = getAssociatedTokenAddressSync(outMint, signer);
  const before = await tokenBalanceRaw(conn, outMint, signer);
  const tx = new Transaction().add(...(await swapIxs(client, market, direction, amountInMicro, minOutMicro)));
  tx.feePayer = signer;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  const sim = await conn.simulateTransaction(tx, undefined, [outAta]);
  if (sim.value.err) return { err: JSON.stringify(sim.value.err) + ' ' + (sim.value.logs || []).slice(-4).join(' | '), out: 0n };
  const data = Buffer.from(sim.value.accounts[0].data[0], 'base64');
  return { err: null, out: data.readBigUInt64LE(64) - before };
}
// Exact quote: the program accrues liquidity before pricing, so only a simulation matches what the swap will pay.
async function quoteSwap(client, market, direction, amountInMicro) {
  const r = await simulateSwap(client, market, direction, amountInMicro, 1);
  if (r.err) throw new Error('quote simulation failed: ' + r.err);
  return r.out;
}

async function buy(client, market, side, amountMicro, slippage = 0.01) {
  const direction = side === 'yes' ? 'usdcToYes' : 'usdcToNo';
  const out = await quoteSwap(client, market, direction, amountMicro);
  const minOut = (out * BigInt(Math.round((1 - slippage) * 1000))) / 1000n;
  return client.sendIxs(await swapIxs(client, market, direction, amountMicro, minOut));
}

function memoIx(text, signer) {
  return new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data: Buffer.from(text, 'utf8') });
}

const readJson = (p, d) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d);
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x), 2) + '\n'); };

// Ornn fetch: returns {body (raw text), sha, json}
async function fetchOrnn(url) {
  const res = await fetch(url + '?t=' + Date.now(), { headers: { 'cache-control': 'no-cache' } });
  if (!res.ok) throw new Error('ornn ' + res.status + ' ' + url);
  const body = await res.text();
  const json = JSON.parse(body);
  if (json.success !== true || !Array.isArray(json.data) || !json.data.length) throw new Error('ornn success != true: ' + url);
  return { body, sha: sha256(body), json };
}

module.exports = { swapIxs, quoteSwap, simulateSwap, ROOT, PROGRAM_ID, USDC_MINT, MEMO_PROGRAM, RPC, sleep, connection, loadKeypair, operatorKeypair, clientFor, readClient, sha256, usdcBalance, tokenBalanceRaw, faucet, transferSol, marketState, createBinary, buy, memoIx, readJson, writeJson, fetchOrnn, LAMPORTS_PER_SOL, Keypair, PublicKey, i80f48ToNumber };
