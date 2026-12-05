#!/bin/sh
# Refresh the published site: re-index swaps from chain into stats-snapshot.json (local app must be running on :3199 with RPC_URL),
# commit it, then deploy. Run after the keeper resolves or opens markets.
set -e
cd "$(dirname "$0")/.."
node scripts/stats-snapshot.cjs "${1:-http://localhost:3199}"
git add stats-snapshot.json markets.json settled.json snapshots 2>/dev/null || true
git commit -m "publish: refresh stats snapshot and registry" || true
vercel deploy --prod --yes
