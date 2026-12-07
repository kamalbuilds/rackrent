'use strict';
// Keeps the sponsor wallet stocked with test mUSDC for first-time wallets: claims the shared devnet faucet when the balance is low.
const c = require('../lib/chain.cjs');
(async () => {
  const conn = c.connection(), sponsor = c.loadKeypair(process.env.SPONSOR_KEYPAIR);
  const have = await c.usdcBalance(conn, sponsor.publicKey);
  if (have >= 500) { console.log('sponsor mUSDC', have, 'ok'); return; }
  try { const r = await c.faucet(conn, sponsor.publicKey, 'player'); console.log('sponsor restocked from the faucet', JSON.stringify(r).slice(0, 120)); }
  catch (e) { console.log('sponsor mUSDC', have, 'faucet not available now:', e.message.slice(0, 100)); }
})().catch((e) => { console.error(e.message); process.exit(1); });
