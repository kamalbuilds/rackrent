import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { USDC_MINT } from '@/lib/constants';
import { serverConnection } from '@/lib/server/chain';
import { sponsorKeypair } from '@/lib/server/sponsor';

export const dynamic = 'force-dynamic';

// A first-time wallet gets test mUSDC and a little SOL from the sponsor wallet, so a stranger trades in under a minute
// without the shared faucet. Caps: one drip per wallet, DRIP_PER_IP per IP per day, DRIP_PER_DAY per instance per day,
// and none once the sponsor can no longer cover fees.
const DRIP_USDC = 50;
const DRIP_LAMPORTS = 10_000_000;
const DRIP_PER_IP = 6;
const DRIP_PER_DAY = 200;
const DAY_MS = 86_400_000;
const g = globalThis as unknown as { __rrDrips?: { wallet: string; ip: string; at: number }[] };

const fail = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { wallet?: string } | null;
  let owner: PublicKey;
  try { owner = new PublicKey(String(body?.wallet)); } catch { return fail('body must be {wallet: base58 address}', 400); }
  if (!PublicKey.isOnCurve(owner.toBytes())) return fail('wallet must be a keypair address', 400);
  const ip = (req.headers.get('x-forwarded-for') ?? 'unknown').split(',')[0].trim();
  const now = Date.now();
  const drips = (g.__rrDrips = (g.__rrDrips ?? []).filter((d) => now - d.at < DAY_MS));
  if (drips.some((d) => d.wallet === owner.toBase58())) return fail('this wallet already received its test funds today', 429);
  if (drips.filter((d) => d.ip === ip).length >= DRIP_PER_IP) return fail('test funds limit reached for this network, try again tomorrow', 429);
  if (drips.length >= DRIP_PER_DAY) return fail('daily test funds budget used, try again tomorrow', 429);

  let sponsor;
  try { sponsor = sponsorKeypair(); } catch (e) { return fail((e as Error).message, 503); }
  const conn = serverConnection();
  const userAta = getAssociatedTokenAddressSync(USDC_MINT, owner);
  const sponsorAta = getAssociatedTokenAddressSync(USDC_MINT, sponsor.publicKey);
  try {
    const have = await conn.getTokenAccountBalance(userAta).then((r) => Number(r.value.uiAmount ?? 0)).catch(() => 0);
    if (have >= 10) return Response.json({ funded: false, reason: 'wallet already holds test mUSDC', usdc: have });
    const [sol, usdc] = await Promise.all([conn.getBalance(sponsor.publicKey), conn.getTokenAccountBalance(sponsorAta).then((r) => Number(r.value.uiAmount ?? 0)).catch(() => 0)]);
    if (sol < 60_000_000 || usdc < DRIP_USDC) return fail('the test funds wallet is refilling, try again shortly', 503);
    drips.push({ wallet: owner.toBase58(), ip, at: now });
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(sponsor.publicKey, userAta, owner, USDC_MINT),
      createTransferInstruction(sponsorAta, userAta, sponsor.publicKey, DRIP_USDC * 1_000_000),
      SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: owner, lamports: DRIP_LAMPORTS }),
    );
    tx.feePayer = sponsor.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
    tx.sign(sponsor);
    const signature = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    for (let i = 0; i < 60; i++) {
      const st = (await conn.getSignatureStatuses([signature])).value[0];
      if (st?.err) { drips.pop(); return fail('funding transaction failed on chain: ' + JSON.stringify(st.err), 422); }
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return Response.json({ funded: true, signature, usdc: DRIP_USDC, sol: DRIP_LAMPORTS / 1e9 });
      await new Promise((r) => setTimeout(r, 750));
    }
    return fail('funding transaction not confirmed in time: ' + signature, 504);
  } catch (e) {
    drips.pop();
    return fail(((e as Error).message || 'funding failed').slice(0, 300), 502);
  }
}
