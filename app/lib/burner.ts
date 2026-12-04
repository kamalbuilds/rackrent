import './polyfill';
import { Keypair, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';

// DEVNET ONLY: the secret key lives in this browser's localStorage so a first visit trades in one tap.
const KEY = 'rackrent-burner';
const FUND_KEY = 'rackrent-burner-funded-at';

export function loadOrCreateBurner(): Keypair {
  const saved = localStorage.getItem(KEY);
  if (saved) {
    try { return Keypair.fromSecretKey(bs58.decode(saved)); } catch { /* corrupted entry: replaced below */ }
  }
  const kp = Keypair.generate();
  localStorage.setItem(KEY, bs58.encode(kp.secretKey));
  return kp;
}
export const exportBurner = () => localStorage.getItem(KEY);
export function importBurner(secret: string): Keypair {
  const kp = Keypair.fromSecretKey(bs58.decode(secret.trim()));
  localStorage.setItem(KEY, bs58.encode(kp.secretKey));
  localStorage.removeItem(FUND_KEY);
  return kp;
}
export function resetBurner() { localStorage.removeItem(KEY); localStorage.removeItem(FUND_KEY); }
export const burnerSign = (kp: Keypair) => async (tx: Transaction) => { tx.partialSign(kp); return tx; };
export const lastFundAttempt = () => Number(localStorage.getItem(FUND_KEY) ?? 0);
export const markFundAttempt = () => localStorage.setItem(FUND_KEY, String(Date.now()));
