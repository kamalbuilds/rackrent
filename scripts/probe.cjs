const c = require('../lib/chain.cjs');
(async () => {
  const conn = c.connection(); const kp = c.operatorKeypair();
  console.log('operator', kp.publicKey.toBase58(), 'sol', (await conn.getBalance(kp.publicKey)) / 1e9, 'musdc', await c.usdcBalance(conn, kp.publicKey));
  const r = await c.faucet(conn, kp.publicKey).catch((e) => e.message);
  console.log('faucet', r);
  console.log('sol', (await conn.getBalance(kp.publicKey)) / 1e9, 'musdc', await c.usdcBalance(conn, kp.publicKey));
})();