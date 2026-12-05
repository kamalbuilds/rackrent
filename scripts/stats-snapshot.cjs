'use strict';
// Builds stats-snapshot.json from chain by letting the app's own indexer finish locally, then copying its swap index.
//   pnpm build && STATS_SOURCE= pnpm start -p 3111   (any port)   then   node scripts/stats-snapshot.cjs [http://localhost:3111]
// Commit the file and redeploy: hosted /stats serves it with its time.
const fs = require('fs'), os = require('os'), path = require('path');
const base = process.argv[2] || 'http://localhost:3111';
(async () => {
  let s;
  for (let i = 0; i < 400; i++) {
    s = await (await fetch(base + '/api/stats')).json();
    if (!s.computing && s.done === s.total && s.total > 0 && !s.snapshot) break;
    await new Promise((r) => setTimeout(r, 6000));
  }
  if (s.computing || s.done !== s.total) { console.error('indexing did not finish', s.done, '/', s.total); process.exit(1); }
  const cache = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'rackrent-stats-v1.json'), 'utf8'));
  const out = { at: s.at, total: s.total, swaps: cache.swaps };
  fs.writeFileSync(path.join(__dirname, '..', 'stats-snapshot.json'), JSON.stringify(out) + '\n');
  console.log('stats-snapshot.json written:', Object.keys(cache.swaps).length, 'swap txs,', s.total, 'markets, at', new Date(s.at).toISOString());
})().catch((e) => { console.error(e.message); process.exit(1); });
