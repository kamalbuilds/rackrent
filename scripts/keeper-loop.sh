#!/bin/sh
# Keeper under launchd: one tick (resolve, open boards) every 10 minutes; when the registry or settlements changed,
# commit them, push, and redeploy so the public pages carry the new receipts and open markets.
cd "$(dirname "$0")/.."
export PATH="$HOME/.nvm/versions/node/v24.22.2/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/bin:/bin"
ID="-c user.name=kamalbuilds -c user.email=geniusamansingh@gmail.com"
while true; do
  node keeper/keeper.cjs --boards || true
  if [ -n "$(git status --porcelain markets.json settled.json snapshots)" ]; then
    git add markets.json settled.json snapshots
    git $ID commit -m "keeper: registry, settlements and snapshots" -q || true
    git push -q origin HEAD 2>&1 | tail -1 || true
    vercel deploy --prod --yes > .progress/deploy.log 2>&1 || true
  fi
  sleep 600
done
