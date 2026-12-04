import './polyfill';
import { Connection, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PmAmmClient } from '@pm-amm/sdk';
import { PROGRAM_ID, USDC_MINT } from './constants';

let conn: Connection | null = null;
let client: PmAmmClient | null = null;

// Browser RPC goes through /api/rpc so every visitor shares the server's RPC quota.
export const getConnection = () => (conn ??= new Connection(`${window.location.origin}/api/rpc`, { commitment: 'confirmed', disableRetryOnRateLimit: true }));
export const getClient = () => (client ??= PmAmmClient.readOnly(getConnection(), PROGRAM_ID, USDC_MINT));

export interface Balances { sol: number; usdc: number }

const amountOf = (data: Buffer | Uint8Array) => Number(new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true));

export async function getBalances(owner: PublicKey): Promise<Balances> {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  const [acct, tok] = await getConnection().getMultipleAccountsInfo([owner, ata]);
  return { sol: (acct?.lamports ?? 0) / 1e9, usdc: tok && tok.data.length >= 72 ? amountOf(tok.data) / 1e6 : 0 };
}

export interface Holdings { yes: number; no: number }
export async function getHoldings(owner: PublicKey, market: PublicKey): Promise<Holdings> {
  const c = getClient();
  const [y, n] = await getConnection().getMultipleAccountsInfo([getAssociatedTokenAddressSync(c.yesMint(market), owner), getAssociatedTokenAddressSync(c.noMint(market), owner)]);
  return { yes: y && y.data.length >= 72 ? amountOf(y.data) : 0, no: n && n.data.length >= 72 ? amountOf(n.data) : 0 };
}
