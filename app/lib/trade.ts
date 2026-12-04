import './polyfill';
import { ComputeBudgetProgram, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { estimateSwapOutput, priceFromReserves } from '@pm-amm/sdk/math';
import type { SwapDirection } from '@pm-amm/sdk';
import { BN } from '@anchor-lang/core';
import { PROTOCOL_DAO, SWAP_FEE_BPS, USDC_MINT } from './constants';
import { getClient, getConnection } from './chain-client';

const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 });
const ata = (mint: PublicKey, owner: PublicKey, offCurve = false) => getAssociatedTokenAddressSync(mint, owner, offCurve);

interface AtaNeed { owner: PublicKey; mint: PublicKey; offCurve?: boolean }
// Create-ATA instructions (idempotent, rent paid by `payer`) for whichever of these accounts do not exist yet.
async function missingAtas(payer: PublicKey, needs: AtaNeed[]): Promise<TransactionInstruction[]> {
  const addrs = needs.map((n) => ata(n.mint, n.owner, n.offCurve));
  const infos = await getConnection().getMultipleAccountsInfo(addrs);
  return needs.flatMap((n, i) => (infos[i] ? [] : [createAssociatedTokenAccountIdempotentInstruction(payer, addrs[i], n.owner, n.mint)]));
}

export interface SwapParams { user: PublicKey; payer: PublicKey; market: PublicKey; authority: PublicKey; direction: SwapDirection; amountIn: number; minOut: number }

export async function swapIxs(p: SwapParams): Promise<TransactionInstruction[]> {
  const c = getClient();
  const yes = c.yesMint(p.market), no = c.noMint(p.market);
  const needs: AtaNeed[] = [{ owner: p.user, mint: USDC_MINT }, { owner: p.user, mint: yes }, { owner: p.user, mint: no }, { owner: PROTOCOL_DAO, mint: USDC_MINT, offCurve: true }];
  if (!p.authority.equals(p.user)) needs.push({ owner: p.authority, mint: USDC_MINT, offCurve: true });
  const pre = await missingAtas(p.payer, needs);
  const swap = await c.ix.swap({ signer: p.user, market: p.market, direction: p.direction, amountIn: p.amountIn, minOutput: p.minOut, creatorAuthority: p.authority, collateralMint: USDC_MINT });
  return [cu(), ...pre, swap];
}

export async function claimIxs(user: PublicKey, payer: PublicKey, market: PublicKey): Promise<TransactionInstruction[]> {
  const c = getClient();
  const pre = await missingAtas(payer, [{ owner: user, mint: c.yesMint(market) }, { owner: user, mint: c.noMint(market) }, { owner: user, mint: USDC_MINT }]);
  return [cu(), ...pre, await c.ix.claimWinnings({ signer: user, market, collateralMint: USDC_MINT })];
}

export async function depositIxs(user: PublicKey, payer: PublicKey, market: PublicKey, amountRaw: number): Promise<TransactionInstruction[]> {
  const c = getClient();
  const pre = await missingAtas(payer, [{ owner: user, mint: USDC_MINT }]);
  return [cu(), ...pre, await c.ix.depositLiquidity({ signer: user, market, amount: amountRaw, collateralMint: USDC_MINT })];
}

export async function withdrawIxs(user: PublicKey, payer: PublicKey, market: PublicKey, sharesRaw: string): Promise<TransactionInstruction[]> {
  const c = getClient();
  const pre = await missingAtas(payer, [{ owner: user, mint: c.yesMint(market) }, { owner: user, mint: c.noMint(market) }]);
  return [cu(), ...pre, await c.ix.withdrawLiquidity({ signer: user, market, sharesToBurn: new BN(sharesRaw), collateralMint: USDC_MINT })];
}

export interface PoolSnapshot { reserveYes: number; reserveNo: number; lZero: number; lastAccrualTs: number; endTs: number }
export interface Estimate { output: number; priceBefore: number; priceAfter: number; fee: number }

// Same maths the program runs: 2% fee off the USDC leg, the rest trades the curve. Reserves are frozen at
// lastAccrualTs, so they are rescaled by L_eff(now)/L_eff(lastAccrual) before pricing.
export function estimateBuy(m: PoolSnapshot, nowSecs: number, side: 'yes' | 'no', amountRaw: number): Estimate {
  const lLast = m.lZero * Math.sqrt(Math.max(m.endTs - m.lastAccrualTs, 1));
  const lNow = m.lZero * Math.sqrt(Math.max(m.endTs - nowSecs, 1));
  const r = lLast > 0 ? lNow / lLast : 1;
  const x = m.reserveYes * r, y = m.reserveNo * r;
  const fee = Math.floor((amountRaw * SWAP_FEE_BPS) / 10_000);
  const est = estimateSwapOutput(x, y, lNow, amountRaw - fee, side);
  return { output: Math.floor(est.output), priceBefore: priceFromReserves(x, y, lNow), priceAfter: est.priceAfter, fee };
}

// On-chain quote: simulate the real swap and read the output account. `payer` only funds rent inside the simulation
// (nothing is signed or sent), so any funded account works; the trade panel passes the market authority.
export async function simulateBuy(p: Omit<SwapParams, 'minOut'>, outMint: PublicKey): Promise<{ out: number } | { error: string }> {
  try {
    const conn = getConnection();
    const out = ata(outMint, p.user);
    const [pre, ixs, bh] = await Promise.all([conn.getAccountInfo(out), swapIxs({ ...p, minOut: 1 }), conn.getLatestBlockhash('confirmed')]);
    const tx = new Transaction().add(...ixs);
    tx.feePayer = p.payer;
    tx.recentBlockhash = bh.blockhash;
    const sim = await conn.simulateTransaction(tx, undefined, [out]);
    if (sim.value.err) return { error: `simulation rejected: ${JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).slice(-2).join(' | ')}` };
    const data = sim.value.accounts?.[0]?.data?.[0];
    if (!data) return { error: 'simulation returned no account data' };
    const buf = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
    const post = Number(new DataView(buf.buffer).getBigUint64(64, true));
    const before = pre && pre.data.length >= 72 ? Number(new DataView(pre.data.buffer, pre.data.byteOffset).getBigUint64(64, true)) : 0;
    return { out: post - before };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
