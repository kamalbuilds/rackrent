import './polyfill';
import { Connection, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { MIN_DIRECT_SOL } from './constants';
import { getConnection } from './chain-client';

export interface RackSigner {
  publicKey: PublicKey;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
  kind: 'burner' | 'adapter';
}

let sponsorAddr: Promise<PublicKey | null> | null = null;
export const getSponsor = () =>
  (sponsorAddr ??= fetch('/api/sponsor', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j?.address ? new PublicKey(j.address) : null))
    .catch(() => null)
    .then((v) => { if (!v) sponsorAddr = null; return v; }));

async function prepare(conn: Connection, ixs: TransactionInstruction[], feePayer: PublicKey) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = feePayer;
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  return tx;
}

async function waitConfirmed(conn: Connection, signature: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    const st = (await conn.getSignatureStatuses([signature])).value[0];
    if (st?.err) throw new Error('Transaction failed on chain: ' + JSON.stringify(st.err));
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Transaction not confirmed in time: ' + signature);
}

export class UserCancelled extends Error {}

async function sign(signer: RackSigner, tx: Transaction) {
  try { return await signer.signTransaction(tx); } catch (e) { throw new UserCancelled((e as Error).message || 'Signature declined'); }
}

// build(payer) returns the instructions with every rent payer set to `payer`, so the same call serves
// the sponsored path (payer = sponsor) and the direct path (payer = the wallet).
export async function sendTx(build: (payer: PublicKey) => Promise<TransactionInstruction[]>, signer: RackSigner, solBalance: number): Promise<{ signature: string; sponsored: boolean }> {
  const conn = getConnection();
  const sponsor = await getSponsor();
  let sponsorError = 'sponsor unavailable';
  if (sponsor) {
    const tx = await prepare(conn, await build(sponsor), sponsor);
    const signed = await sign(signer, tx);
    const res = await fetch('/api/sponsor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tx: signed.serialize({ requireAllSignatures: false }).toString('base64') }) });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.signature) return { signature: body.signature as string, sponsored: true };
    sponsorError = body.error ?? `sponsor answered ${res.status}`;
  }
  if (solBalance < MIN_DIRECT_SOL) throw new Error(sponsorError);
  const tx = await prepare(conn, await build(signer.publicKey), signer.publicKey);
  const signed = await sign(signer, tx);
  const signature = await conn.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
  await waitConfirmed(conn, signature);
  return { signature, sponsored: false };
}
