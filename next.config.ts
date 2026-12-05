import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['@pm-amm/sdk', '@anchor-lang/core', '@solana/web3.js', '@solana/spl-token'],
  turbopack: {
    root: import.meta.dirname,
    // The Anchor browser bundle requires node 'fs' for its Node-only wallet loader; the browser never calls it.
    resolveAlias: { fs: { browser: './app/lib/shims/empty.ts' } },
  },
  poweredByHeader: false,
  // The registry, settlements, team list and raw Ornn snapshots are read from disk at request time.
  outputFileTracingIncludes: { '/**': ['./markets.json', './settled.json', './team-wallets.json', './stats-snapshot.json', './snapshots/**/*'] },
};

export default config;
