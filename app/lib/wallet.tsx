'use client';
import '@/lib/polyfill';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WalletProvider, useWallet } from '@solana/wallet-adapter-react';
import { Keypair, PublicKey } from '@solana/web3.js';
import { FAUCET_URL } from './constants';
import { getBalances, type Balances } from './chain-client';
import { burnerSign, exportBurner, importBurner, lastFundAttempt, loadOrCreateBurner, markFundAttempt, resetBurner } from './burner';
import type { RackSigner } from './tx';

type Mode = 'burner' | 'adapter';
export type FundState = { s: 'idle' } | { s: 'funding' } | { s: 'error'; reason: string };

interface Ctx {
  signer: RackSigner | null;
  mode: Mode;
  walletName: string | null;
  balances: Balances | null;
  fund: FundState;
  refresh: () => Promise<void>;
  useBurner: () => void;
  adapters: { name: string; icon: string; installed: boolean }[];
  useAdapter: (name: string) => Promise<void>;
  claimFaucet: () => Promise<void>;
  exportKey: () => string | null;
  importKey: (s: string) => void;
  resetKey: () => void;
}
const WalletCtx = createContext<Ctx | null>(null);
export const useRackWallet = () => {
  const c = useContext(WalletCtx);
  if (!c) throw new Error('RackWalletProvider missing');
  return c;
};

async function askFaucet(owner: PublicKey): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const own = await fetch('/api/fund', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: owner.toBase58() }) });
    if (own.ok) return { ok: true };
  } catch { /* the shared faucet below is the fallback */ }
  try {
    const res = await fetch(FAUCET_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: owner.toBase58(), role: 'player' }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, reason: body.error ?? `faucet answered ${res.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: `faucet unreachable (${(e as Error).message})` };
  }
}

function Inner({ children }: { children: ReactNode }) {
  const w = useWallet();
  const [mode, setMode] = useState<Mode>('burner');
  const [kp, setKp] = useState<Keypair | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [fund, setFund] = useState<FundState>({ s: 'idle' });
  const funding = useRef(false);

  useEffect(() => {
    setKp(loadOrCreateBurner());
    if (localStorage.getItem('rackrent-mode') === 'adapter') setMode('adapter');
  }, []);

  const adapterKey = w.publicKey?.toBase58() ?? null;
  const active = useMemo<RackSigner | null>(() => {
    if (mode === 'adapter' && w.publicKey && w.signTransaction) {
      const sign = w.signTransaction;
      return { publicKey: w.publicKey, kind: 'adapter', signTransaction: async (tx) => sign(tx) as never };
    }
    if (kp) return { publicKey: kp.publicKey, kind: 'burner', signTransaction: burnerSign(kp) };
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, kp, adapterKey, w.signTransaction]);
  const activeKey = active?.publicKey.toBase58() ?? null;

  const refresh = useCallback(async () => {
    if (!active) return;
    try { setBalances(await getBalances(active.publicKey)); } catch { /* next poll retries */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  useEffect(() => {
    setBalances(null);
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  const claimFaucet = useCallback(async () => {
    if (!active || funding.current) return;
    funding.current = true;
    setFund({ s: 'funding' });
    markFundAttempt();
    const r = await askFaucet(active.publicKey);
    if (r.ok) {
      for (let i = 0; i < 12; i++) {
        await new Promise((res) => setTimeout(res, 1500));
        const b = await getBalances(active.publicKey).catch(() => null);
        if (b) { setBalances(b); if (b.usdc >= 1) break; }
      }
      setFund({ s: 'idle' });
    } else setFund({ s: 'error', reason: r.reason });
    funding.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  // First visit: the burner funds itself once its balance reads empty (one attempt per hour per browser).
  useEffect(() => {
    if (active?.kind !== 'burner' || !balances || balances.usdc >= 10) return;
    if (Date.now() - lastFundAttempt() < 3_600_000) return;
    void claimFaucet();
  }, [active?.kind, balances, claimFaucet]);

  const value: Ctx = {
    signer: active, mode, walletName: mode === 'adapter' ? w.wallet?.adapter.name ?? null : null, balances, fund, refresh, claimFaucet,
    useBurner: () => { localStorage.setItem('rackrent-mode', 'burner'); setMode('burner'); void w.disconnect().catch(() => {}); },
    adapters: w.wallets.map((x) => ({ name: x.adapter.name, icon: x.adapter.icon, installed: x.readyState === 'Installed' || x.readyState === 'Loadable' })),
    useAdapter: async (name) => {
      w.select(name as never);
      localStorage.setItem('rackrent-mode', 'adapter');
      setMode('adapter');
      // select() is applied on the next render; connect from the adapter object directly.
      const target = w.wallets.find((x) => x.adapter.name === name);
      await target?.adapter.connect();
    },
    exportKey: exportBurner,
    importKey: (s) => { setKp(importBurner(s)); setFund({ s: 'idle' }); },
    resetKey: () => { resetBurner(); setKp(loadOrCreateBurner()); setFund({ s: 'idle' }); },
  };
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function RackWalletProvider({ children }: { children: ReactNode }) {
  return (
    <WalletProvider wallets={[]} autoConnect onError={(e) => console.warn('wallet', e.message)}>
      <Inner>{children}</Inner>
    </WalletProvider>
  );
}
