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
const connection = () => new Connection(RPC, 'confirmed');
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
  try { return Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, owner))).value.amount) / 1e6; } catch { return 0; }
}
async function tokenBalanceRaw(conn, mint, owner) {
  try { return BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner))).value.amount); } catch { return 0n; }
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

async function buy(client, market, side, amountMicro, slippage = 0.02) {
  const conn = client.connection;
  const m = await client.fetchMarket(market);
  const st = marketState(m);
  const { output } = estimateSwapOutput(st.x, st.y, st.lEff, amountMicro * 0.98, side);
  const minOut = Math.floor(output * (1 - slippage));
  return client.send.swap(market, side === 'yes' ? 'usdcToYes' : 'usdcToNo', amountMicro, minOut);
}

function memoIx(text, signer) {
  return new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data: Buffer.from(text, 'utf8') });
}

const readJson = (p, d) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d);
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n'); };

// Ornn fetch: returns {body (raw text), sha, json}
async function fetchOrnn(url) {
  const res = await fetch(url + '?t=' + Date.now(), { headers: { 'cache-control': 'no-cache' } });
  if (!res.ok) throw new Error('ornn ' + res.status + ' ' + url);
  const body = await res.text();
  const json = JSON.parse(body);
  if (json.success !== true || !Array.isArray(json.data) || !json.data.length) throw new Error('ornn success != true: ' + url);
  return { body, sha: sha256(body), json };
}

module.exports = { ROOT, PROGRAM_ID, USDC_MINT, MEMO_PROGRAM, RPC, sleep, connection, loadKeypair, operatorKeypair, clientFor, readClient, sha256, usdcBalance, tokenBalanceRaw, faucet, transferSol, marketState, createBinary, buy, memoIx, readJson, writeJson, fetchOrnn, LAMPORTS_PER_SOL, Keypair, PublicKey, i80f48ToNumber };
