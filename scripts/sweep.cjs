// Returns leftover SOL from the e2e wallets to the operator, keeping 0.003 SOL in each. node scripts/sweep.cjs
const c = require('../lib/chain.cjs');
(async () => {
  const conn = c.connection(), op = c.operatorKeypair();
  for (const n of ['e2e-operator']) {
    const kp = c.loadKeypair(c.ROOT + '/.keys/' + n + '.json');
    const bal = await conn.getBalance(kp.publicKey);
    const send = bal - 3_000_000;
    if (send > 100_000) console.log(n, 'swept', send / 1e9, await c.transferSol(conn, kp, op.publicKey, send / 1e9));
  }
})().catch((e) => { console.error(e.message); process.exit(1); });