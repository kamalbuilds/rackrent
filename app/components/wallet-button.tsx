'use client';
import { useEffect, useRef, useState } from 'react';
import { useRackWallet } from '@/lib/wallet';
import { short, solscanAcct } from '@/lib/constants';
import { num } from '@/lib/format';
import { useToast } from '@/lib/toast';

export function WalletButton() {
  const w = useRackWallet();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [secret, setSecret] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const addr = w.signer?.publicKey.toBase58() ?? '';
  const led = w.fund.s === 'error' ? 'bad' : w.fund.s === 'funding' || !w.balances ? 'warn' : 'live';
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast({ tone: 'ok', title: `${what} copied` }));

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="btn btn-sm" style={{ background: 'var(--color-paper)', color: 'var(--color-ink)', gap: 10 }} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog">
        <span className={`led ${led}`} />
        <span className="num" style={{ fontSize: 12 }}>{addr ? short(addr, 4) : 'Wallet'}</span>
        {w.balances && <span className="num bal" style={{ fontSize: 12, color: 'var(--color-ink-2)' }}>{num(w.balances.usdc, 2)} mUSDC</span>}
      </button>
      {open && (
        <div className="pop" role="dialog" aria-label="Wallet">
          <div className="panel-b" style={{ borderBottom: '1px solid var(--color-rule)' }}>
            <div className="label">{w.mode === 'burner' ? 'Burner wallet, lives in this browser' : w.walletName ?? 'Connected wallet'}</div>
            <div className="num" style={{ margin: '8px 0 4px', fontSize: 13, wordBreak: 'break-all' }}>{addr}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => copy(addr, 'Address')}>Copy address</button>
              <a className="btn btn-ghost btn-sm" href={solscanAcct(addr)} target="_blank" rel="noreferrer">Solscan &#8599;</a>
            </div>
            <div style={{ marginTop: 12 }}>
              <div className="kv"><span>mUSDC</span><span>{w.balances ? num(w.balances.usdc, 2) : '...'}</span></div>
              <div className="kv"><span>SOL (fees are sponsored)</span><span>{w.balances ? num(w.balances.sol, 4) : '...'}</span></div>
            </div>
            {w.fund.s === 'funding' && <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>Requesting 1,000 mUSDC from the faucet...</p>}
            {w.fund.s === 'error' && <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--color-no)' }}>Faucet: {w.fund.reason}</p>}
            <button className="btn btn-primary btn-sm btn-block" style={{ marginTop: 12 }} disabled={w.fund.s === 'funding'} onClick={() => void w.claimFaucet()}>Get 1,000 mUSDC</button>
          </div>
          <div className="panel-b" style={{ borderBottom: '1px solid var(--color-rule)' }}>
            <div className="label" style={{ marginBottom: 8 }}>Use another wallet</div>
            <div style={{ display: 'grid', gap: 6 }}>
              {w.mode !== 'burner' && <button className="btn btn-ghost btn-sm" onClick={w.useBurner}>One-tap burner wallet</button>}
              {w.adapters.filter((a) => a.installed).map((a) => (
                <button key={a.name} className="btn btn-ghost btn-sm" onClick={() => void w.useAdapter(a.name).then(() => setOpen(false)).catch((e) => toast({ tone: 'err', title: 'Wallet did not connect', body: (e as Error).message }))}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.icon} alt="" width={16} height={16} /> Connect {a.name}
                </button>
              ))}
              {!w.adapters.some((a) => a.installed) && <p className="muted" style={{ margin: 0, fontSize: 12 }}>Phantom or Solflare (set to devnet) appear here when installed.</p>}
            </div>
          </div>
          {w.mode === 'burner' && (
            <div className="panel-b">
              <div className="label" style={{ marginBottom: 8 }}>Burner key</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-ghost btn-sm" onClick={() => { const k = w.exportKey(); if (k) copy(k, 'Secret key'); }}>Copy secret key</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setImporting((v) => !v)}>Import</button>
                <button className="btn btn-ghost btn-sm" onClick={() => { if (confirm('Discard this burner wallet and its tokens, and start a new one?')) w.resetKey(); }}>New burner</button>
              </div>
              {importing && (
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <div className="field" style={{ height: 32, flex: 1 }}><input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="base58 secret key" aria-label="Secret key" /></div>
                  <button className="btn btn-primary btn-sm" onClick={() => { try { w.importKey(secret); setSecret(''); setImporting(false); } catch { toast({ tone: 'err', title: 'Not a valid secret key' }); } }}>Load</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
