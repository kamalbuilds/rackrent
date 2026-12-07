'use strict';
// node scripts/xfer.cjs <from-keypair.json> <to-pubkey> <mUSDC> [SOL]: moves devnet mUSDC (and optionally SOL) between wallets.
const { Transaction, SystemProgram, PublicKey, LAMPORTS_PER_SOL } = require('@solana/web3.js');
const { createTransferInstruction, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } = require('@solana/spl-token');
const c = require('../lib/chain.cjs');
(async () => {
  const [from, to, usdc, sol] = process.argv.slice(2);
  if (!from || !to || usdc === undefined) { console.error('usage: node scripts/xfer.cjs <from-keypair.json> <to-pubkey> <mUSDC> [SOL]'); process.exit(2); }
  const conn = c.connection(), kp = c.loadKeypair(from), dest = new PublicKey(to);
  const tx = new Transaction();
  if (Number(usdc) > 0) {
    const a = getAssociatedTokenAddressSync(c.USDC_MINT, dest, true);
    tx.add(createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, a, dest, c.USDC_MINT),
      createTransferInstruction(getAssociatedTokenAddressSync(c.USDC_MINT, kp.publicKey), a, kp.publicKey, BigInt(Math.round(Number(usdc) * 1e6))));
  }
  if (sol && Number(sol) > 0) tx.add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: dest, lamports: Math.round(Number(sol) * LAMPORTS_PER_SOL) }));
  tx.feePayer = kp.publicKey; tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash; tx.sign(kp);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction(sig, 'confirmed');
  console.log('sent', usdc, 'mUSDC', sol || 0, 'SOL to', to, sig);
})().catch((e) => { console.error(e.message); process.exit(1); });
