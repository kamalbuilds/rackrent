'use strict';
// Keeper under launchd: one tick (resolve, open boards) every 10 minutes; when the registry or settlements changed,
// commit them, push, and redeploy so the public pages carry the new receipts and open markets.
const { spawnSync, spawn } = require('child_process');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: process.env });
const out = (cmd, args) => (spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', env: process.env }).stdout || '').trim();
spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true }).unref();
const ID = ['-c', 'user.name=kamalbuilds', '-c', 'user.email=geniusamansingh@gmail.com'];
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
(async () => {
  for (;;) {
    run('node', ['keeper/keeper.cjs', '--boards']);
    run('node', ['scripts/restock.cjs']);
    if (out('git', ['status', '--porcelain', 'markets.json', 'settled.json', 'snapshots'])) {
      run('git', ['add', 'markets.json', 'settled.json', 'snapshots']);
      run('git', [...ID, 'commit', '-q', '-m', 'keeper: registry, settlements and snapshots']);
      run('git', ['push', '-q', 'origin', 'HEAD']);
      run('vercel', ['deploy', '--prod', '--yes']);
    }
    await sleep(600);
  }
})();
