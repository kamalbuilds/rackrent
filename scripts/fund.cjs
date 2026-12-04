'use strict';
// Tops up the operator: N throwaway wallets under .keys/ claim the devnet faucet (mUSDC + SOL drip), then sweep everything to the operator.
const fs = require('fs'), path = require('path');
const { Transaction, SystemProgram } = require('@solana/web3.js');
const { createTransferInstruction, getAssociatedTokenAddressSync } = require('@solana/spl-token');
const c = require('../lib/chain.cjs');
(async () => {
  const n = Number(process.argv[2] || 1);
  const conn = c.connection(), op = c.operatorKeypair();
  const opAta = getAssociatedTokenAddressSync(c.USDC_MINT, op.publicKey);
  fs.mkdirSync(path.join(c.ROOT, '.keys'), { recursive: true });
  for (let i = 0; i < n; i++) {
    const kp = c.Keypair.generate();
    fs.writeFileSync(path.join(c.ROOT, '.keys', 'sweep-' + kp.publicKey.toBase58().slice(0, 6) + '.json'), JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
    let r; try { r = await c.faucet(conn, kp.publicKey); } catch (e) { console.log('faucet stop:', e.message); break; }
    const usdc = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(c.USDC_MINT, kp.publicKey));
    const tx = new Transaction().add(createTransferInstruction(getAssociatedTokenAddressSync(c.USDC_MINT, kp.publicKey), opAta, kp.publicKey, BigInt(usdc.value.amount)));
    tx.feePayer = kp.publicKey; tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash; tx.sign(kp);
    await conn.confirmTransaction(await conn.sendRawTransaction(tx.serialize()), 'confirmed');
    const bal = await conn.getBalance(kp.publicKey);
    if (bal > 10000) {
      const t2 = new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: op.publicKey, lamports: bal - 5000 }));
      t2.feePayer = kp.publicKey; t2.recentBlockhash = (await conn.getLatestBlockhash()).blockhash; t2.sign(kp);
      await conn.confirmTransaction(await conn.sendRawTransaction(t2.serialize()), 'confirmed');
    }
    console.log('swept', kp.publicKey.toBase58(), 'sol drip', r.sol, 'musdc', usdc.value.uiAmount);
  }
  console.log('operator', (await conn.getBalance(op.publicKey)) / 1e9, 'SOL', await c.usdcBalance(conn, op.publicKey), 'mUSDC');
})().catch((e) => { console.error(e); process.exit(1); });
