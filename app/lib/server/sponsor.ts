import fs from 'node:fs';
import { ASSOCIATED_TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import idl from '@pm-amm/sdk/idl/pm_amm.json';
import { PROGRAM_ID, SPONSOR_PER_HOUR, USDC_MINT } from '../constants';

const ALLOWED_IX = ['swap', 'deposit_liquidity', 'withdraw_liquidity', 'claim_winnings'];
const DISC = new Map<string, string>();
for (const ix of (idl as { instructions: { name: string; discriminator: number[] }[] }).instructions) {
  if (ALLOWED_IX.includes(ix.name)) DISC.set(Buffer.from(ix.discriminator).toString('hex'), ix.name);
}

const g = globalThis as unknown as { __rrSponsor?: Keypair; __rrHits?: Map<string, number[]> };

// The keypair file path comes from env SPONSOR_KEYPAIR; the secret never leaves this module.
export function sponsorKeypair(): Keypair {
  if (g.__rrSponsor) return g.__rrSponsor;
  const inline = process.env.SPONSOR_KEYPAIR_JSON; // hosted deployments inject the key as a server-side secret
  const p = process.env.SPONSOR_KEYPAIR;
  if (!inline && !p) throw new Error('SPONSOR_KEYPAIR is not set');
  g.__rrSponsor = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(inline ?? fs.readFileSync(p as string, 'utf8'))));
  return g.__rrSponsor;
}

export type Verdict = { ok: true; user: PublicKey; ixNames: string[] } | { ok: false; error: string };

// Every instruction must be ComputeBudget(limit), an ATA create paid by the sponsor for an account the
// pm-AMM instruction uses, or exactly one allowlisted pm-AMM instruction signed by the user. The sponsor
// key may appear only as fee payer and ATA payer, so no instruction can move its SOL.
export function checkSponsoredTx(tx: Transaction, sponsor: PublicKey): Verdict {
  const no = (error: string): Verdict => ({ ok: false, error });
  if (!tx.feePayer || !tx.feePayer.equals(sponsor)) return no('fee payer must be the sponsor');
  if (!tx.recentBlockhash) return no('missing blockhash');
  if (tx.instructions.length === 0 || tx.instructions.length > 12) return no('instruction count out of range');
  const msg = tx.compileMessage();
  if (msg.header.numRequiredSignatures !== 2) return no('expected exactly two signers');
  const user = msg.accountKeys[1];
  if (user.equals(sponsor)) return no('user signer missing');
  if (!tx.signatures[1]?.signature) return no('user signature missing');
  const pm = tx.instructions.filter((i) => i.programId.equals(PROGRAM_ID));
  if (pm.length !== 1) return no('exactly one pm-AMM instruction required');
  const pmKeys = new Set(pm[0].keys.map((k) => k.pubkey.toBase58()));
  const names: string[] = [];
  for (const ix of tx.instructions) {
    if (ix.programId.equals(ComputeBudgetProgram.programId)) {
      if (ix.keys.length !== 0 || ix.data.length !== 5 || ix.data[0] !== 2 || ix.data.readUInt32LE(1) > 1_400_000) return no('only setComputeUnitLimit up to 1.4M is allowed');
      names.push('compute_budget');
    } else if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      if (!(ix.data.length === 0 || (ix.data.length === 1 && (ix.data[0] === 0 || ix.data[0] === 1)))) return no('only ATA create is allowed');
      if (ix.keys.length < 6 || !ix.keys[0].pubkey.equals(sponsor)) return no('ATA payer must be the sponsor');
      const mint = ix.keys[3].pubkey;
      if (!mint.equals(USDC_MINT) && !pmKeys.has(mint.toBase58())) return no('ATA mint is not used by the trade');
      if (!pmKeys.has(ix.keys[1].pubkey.toBase58())) return no('ATA is not used by the trade');
      names.push('create_ata');
    } else if (ix.programId.equals(PROGRAM_ID)) {
      const name = DISC.get(ix.data.subarray(0, 8).toString('hex'));
      if (!name) return no('pm-AMM instruction not allowed');
      if (!ix.keys[0]?.isSigner || !ix.keys[0].pubkey.equals(user)) return no('pm-AMM signer must be the user');
      if (ix.keys.some((k) => k.pubkey.equals(sponsor))) return no('sponsor cannot appear in a pm-AMM instruction');
      names.push(name);
    } else {
      return no('program not allowed: ' + ix.programId.toBase58());
    }
  }
  return { ok: true, user, ixNames: names };
}

// In-memory sliding window: SPONSOR_PER_HOUR sponsored transactions per wallet per hour.
export function takeSlot(wallet: string, now = Date.now()): { ok: boolean; retryAfterSecs: number } {
  const hits = (g.__rrHits ??= new Map());
  const live = (hits.get(wallet) ?? []).filter((t: number) => now - t < 3_600_000);
  if (live.length >= SPONSOR_PER_HOUR) return { ok: false, retryAfterSecs: Math.ceil((live[0] + 3_600_000 - now) / 1000) };
  live.push(now);
  hits.set(wallet, live);
  return { ok: true, retryAfterSecs: 0 };
}
