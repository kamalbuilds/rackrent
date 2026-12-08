'use strict';
// Keeper under launchd: one tick (resolve, open boards, keep pools deep) every 10 minutes. The site lists markets and
// settlements from chain by itself; the deploy carries the new raw snapshots, and a failed deploy is retried next tick.
const { spawnSync, spawn } = require('child_process');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const run = (cmd, args, mins = 15, env = {}) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env }, timeout: mins * 60 * 1000 });
const out = (cmd, args) => (spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', env: process.env }).stdout || '').trim();
spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true }).unref();
const ID = ['-c', 'user.name=kamalbuilds', '-c', 'user.email=geniusamansingh@gmail.com'];
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
(async () => {
  let undeployed = false;
  for (;;) {
    // a depth pass is many RPC calls: the public devnet endpoint serves them fastest (chain.cjs still rotates on 429)
    run('node', ['keeper/keeper.cjs', '--boards', '--depth'], 60, { RPC_URL: 'https://api.devnet.solana.com' });
    run('node', ['scripts/restock.cjs']);
    if (out('git', ['status', '--porcelain', 'markets.json', 'settled.json', 'snapshots'])) {
      run('git', ['add', 'markets.json', 'settled.json', 'snapshots']);
      run('git', [...ID, 'commit', '-q', '-m', 'keeper: registry, settlements and snapshots']);
      // publish only the keeper's own commits: code commits wait for their author to push them
      if (out('git', ['log', '--format=%s', 'origin/master..HEAD']).split('\n').every((s) => s.startsWith('keeper:'))) run('git', ['push', '-q', 'origin', 'HEAD']);
      undeployed = true;
    }
    if (undeployed) undeployed = run('vercel', ['deploy', '--prod', '--yes']).status !== 0;
    await sleep(600);
  }
})();
