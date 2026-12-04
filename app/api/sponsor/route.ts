import { Transaction } from '@solana/web3.js';
import { serverConnection } from '@/lib/server/chain';
import { checkSponsoredTx, sponsorKeypair, takeSlot } from '@/lib/server/sponsor';

export const dynamic = 'force-dynamic';

const fail = (error: string, status: number, headers?: Record<string, string>) => Response.json({ error }, { status, headers });

export async function GET() {
  try {
    const kp = sponsorKeypair();
    return Response.json({ address: kp.publicKey.toBase58() });
  } catch (e) {
    return fail((e as Error).message, 503);
  }
}

export async function POST(req: Request) {
  let sponsor;
  try { sponsor = sponsorKeypair(); } catch (e) { return fail((e as Error).message, 503); }
  const body = (await req.json().catch(() => null)) as { tx?: string } | null;
  if (!body?.tx || body.tx.length > 4000) return fail('body must be {tx: base64}', 400);
  let tx: Transaction;
  try { tx = Transaction.from(Buffer.from(body.tx, 'base64')); } catch { return fail('unreadable transaction', 400); }
  const v = checkSponsoredTx(tx, sponsor.publicKey);
  if (!v.ok) return fail(v.error, 400);
  const conn = serverConnection();
  let balance: number;
  try { balance = await conn.getBalance(sponsor.publicKey); } catch { return fail('Solana RPC is busy, try again in a moment', 503); }
  if (balance < 5_000_000) return fail('sponsor wallet is refilling, try again shortly', 503);
  const slot = takeSlot(v.user.toBase58());
  if (!slot.ok) return fail(`sponsored transaction limit reached for this wallet, retry in ${Math.ceil(slot.retryAfterSecs / 60)} min`, 429, { 'retry-after': String(slot.retryAfterSecs) });
  tx.partialSign(sponsor);
  if (!tx.verifySignatures()) return fail('signature check failed', 400);
  try {
    const signature = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
    for (let i = 0; i < 60; i++) {
      const st = (await conn.getSignatureStatuses([signature])).value[0];
      if (st?.err) return fail('transaction failed on chain: ' + JSON.stringify(st.err), 422);
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return Response.json({ signature });
      await new Promise((r) => setTimeout(r, 750));
    }
    return fail('transaction not confirmed in time: ' + signature, 504);
  } catch (e) {
    const err = e as Error & { logs?: string[] };
    const hint = err.logs?.filter((l) => /Error|failed/i.test(l)).slice(-2).join(' | ');
    return fail((hint || err.message).slice(0, 300), 422);
  }
}
