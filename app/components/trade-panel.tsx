'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PublicKey } from '@solana/web3.js';
import type { SwapDirection } from '@pm-amm/sdk';
import { USDC_MINT, solscanTx } from '@/lib/constants';
import { getClient, getHoldings, type Holdings } from '@/lib/chain-client';
import { claimIxs, estimateBuy, simulateBuy, swapIxs } from '@/lib/trade';
import { sendTx, getSponsor, UserCancelled } from '@/lib/tx';
import { useRackWallet } from '@/lib/wallet';
import { useToast } from '@/lib/toast';
import { useLive, useNow } from '@/lib/live';
import { num, usd } from '@/lib/format';
import type { Live } from '@/lib/types';
import { LpPanel } from './lp-panel';

export interface TradeTarget extends Live { pda: string; name: string; endTs: number }

const PRESETS = [5, 25];

// Hedge sizing on the monthly average: one share pays 1 mUSDC, so hours x this many dollars of shares offsets a rent move of this size per GPU-hour.
const COVER_PER_HOUR = 0.05;
const MONTH_RE = /^H100 (\w{3}) \d{4} avg > \$([\d.]+)\/hr$/;

const SLIPPAGE_RE = /Slippage|0x1777|6007/i;
function friendly(e: unknown): string {
  const m = (e as Error)?.message ?? String(e);
  if (/Slippage|0x1777|SlippageExceeded/i.test(m)) return 'The price moved while signing. Try again.';
  if (/insufficient funds|0x1\b/i.test(m)) return 'Not enough mUSDC for this trade.';
  return m.length > 220 ? m.slice(0, 220) + '...' : m;
}

export function TradePanel({ m }: { m: TradeTarget }) {
  const w = useRackWallet();
  const toast = useToast();
  const { refresh } = useLive();
  const nowMs = useNow(1000);
  const nowSecs = Math.floor(nowMs / 1000);
  const [tab, setTab] = useState<'trade' | 'lp'>('trade');
  const [side, setSide] = useState<'yes' | 'no'>('yes');
  const [preset, setPreset] = useState<number | 'custom'>(5);
  const [custom, setCustom] = useState('');
  const [hold, setHold] = useState<Holdings | null>(null);
  const [sim, setSim] = useState<{ key: string; out: number | null; error?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [hours, setHours] = useState('');
  const [role, setRole] = useState<'pay' | 'earn'>('pay');

  const closed = nowSecs >= m.endTs;
  const user = w.signer?.publicKey ?? null;
  const userKey = user?.toBase58() ?? '';
  const amount = preset === 'custom' ? Number(custom) || 0 : preset;
  const raw = Math.floor(amount * 1e6);
  const price = m.price ?? 0.5;

  const loadHold = useCallback(async () => {
    if (!user) return;
    try { setHold(await getHoldings(user, new PublicKey(m.pda))); } catch { /* next poll */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey, m.pda]);
  useEffect(() => {
    setHold(null);
    void loadHold();
    const t = setInterval(() => void loadHold(), 12_000);
    return () => clearInterval(t);
  }, [loadHold]);

  const est = useMemo(() => (raw > 0 && !closed && !m.resolved ? estimateBuy(m, nowSecs, side, raw) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw, side, m.reserveYes, m.reserveNo, m.lastAccrualTs, closed, m.resolved, Math.floor(nowSecs / 10)]);

  // Exact on-chain quote: simulate the swap, read the output token account.
  const simKey = `${m.pda}:${side}:${raw}:${userKey}:${m.reserveYes}:${m.reserveNo}:${(w.balances?.usdc ?? 0) > 0 ? 'funded' : 'empty'}`; // re-quote once the drip lands
  useEffect(() => {
    if (!user || raw <= 0 || closed || m.resolved || !m.authority) { setSim(null); return; }
    let live = true;
    const t = setTimeout(async () => {
      const direction: SwapDirection = side === 'yes' ? 'usdcToYes' : 'usdcToNo';
      const market = new PublicKey(m.pda);
      const c = getClient();
      const simPayer = (await getSponsor()) ?? new PublicKey(m.authority); // rent for first-time token accounts inside the simulation
      const r = await simulateBuy({ user, payer: simPayer, market, authority: new PublicKey(m.authority), direction, amountIn: raw }, side === 'yes' ? c.yesMint(market) : c.noMint(market));
      if (live) setSim({ key: simKey, out: 'out' in r ? r.out : null, error: 'error' in r ? r.error : undefined });
    }, 450);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simKey, closed, m.resolved]);
  const simOut = sim && sim.key === simKey ? sim.out : undefined; // undefined = still quoting, null = failed
  const simError = sim && sim.key === simKey ? sim.error : undefined;

  const out = simOut ?? est?.output ?? 0;
  const tokens = out / 1e6;
  const avg = tokens > 0 ? amount / tokens : 0;
  const after = est?.priceAfter ?? price;
  const sideAfter = side === 'yes' ? after : 1 - after;
  const sideBefore = side === 'yes' ? price : 1 - price;

  const month = MONTH_RE.exec(m.name);
  const shares = month && !closed && !m.resolved ? (Number(hours) || 0) * COVER_PER_HOUR : 0;
  // Start from shares x price, then rescale the amount until the quote returns the hedge's share count.
  useEffect(() => {
    if (!shares) return;
    const s = role === 'pay' ? 'yes' : 'no';
    setSide(s);
    setPreset('custom');
    setCustom((shares * (s === 'yes' ? price : 1 - price)).toFixed(2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shares, role]);
  useEffect(() => {
    if (!shares || simOut === undefined || tokens <= 0 || Math.abs(tokens - shares) <= Math.max(shares * 0.005, 0.05)) return;
    setCustom(((amount * shares) / tokens).toFixed(2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simOut]);

  const usdc = w.balances?.usdc ?? 0;
  const winTokens = m.resolved ? (m.winningSide === 1 ? hold?.yes : m.winningSide === 2 ? hold?.no : 0) ?? 0 : 0;

  const run = async (label: string, build: (payer: PublicKey) => Promise<import('@solana/web3.js').TransactionInstruction[]>, done: string): Promise<'ok' | 'slippage' | 'fail'> => {
    if (!w.signer) return 'fail';
    setBusy(label);
    try {
      const r = await sendTx(build, w.signer, w.balances?.sol ?? 0);
      toast({ tone: 'ok', title: done, body: r.sponsored ? 'Network fee paid by Rackrent' : undefined, href: solscanTx(r.signature), hrefLabel: 'View on Solscan' });
      await Promise.all([w.refresh(), loadHold(), refresh()]);
      setTimeout(() => void refresh(), 3000);
      return 'ok';
    } catch (e) {
      if (e instanceof UserCancelled) { toast({ tone: 'info', title: 'Signature declined' }); return 'fail'; }
      if (label === 'buy' && SLIPPAGE_RE.test(String((e as Error)?.message ?? e))) return 'slippage';
      toast({ tone: 'err', title: 'Transaction did not go through', body: friendly(e) });
      return 'fail';
    } finally { setBusy(null); }
  };

  // The program accrues liquidity before it prices a swap, so the payout drifts with time since the last touch.
  // Every attempt re-simulates right before signing (minOut = 99% of that fresh quote) and one slippage revert is retried on a fresh quote.
  const buy = async () => {
    if (!user || !m.authority || !simOut) return;
    const direction: SwapDirection = side === 'yes' ? 'usdcToYes' : 'usdcToNo';
    const market = new PublicKey(m.pda);
    const authority = new PublicKey(m.authority);
    const c = getClient();
    const outMint = side === 'yes' ? c.yesMint(market) : c.noMint(market);
    for (let attempt = 0; attempt < 3; attempt++) {
      const fresh = await simulateBuy({ user, payer: (await getSponsor()) ?? authority, market, authority, direction, amountIn: raw }, outMint);
      const q = 'out' in fresh ? fresh.out : simOut;
      const minOut = Math.floor(q * 0.99);
      const r = await run('buy', (payer) => swapIxs({ user, payer, market, authority, direction, amountIn: raw, minOut }), `Bought ${side.toUpperCase()}: ${num(q / 1e6, 2)} tokens for ${usd(amount)}`);
      if (r !== 'slippage') return;
    }
    toast({ tone: 'err', title: 'Transaction did not go through', body: 'The price kept moving. Try again.' });
  };
  const claim = () => user && void run('claim', (payer) => claimIxs(user, payer, new PublicKey(m.pda)), `Claimed ${usd(winTokens / 1e6)} mUSDC`);

  let cta: { text: string; disabled: boolean; onClick?: () => void } = { text: `Buy ${side.toUpperCase()} ${usd(amount)}`, disabled: false, onClick: buy };
  if (closed || m.resolved) cta = { text: m.resolved ? 'Market resolved' : 'Trading closed', disabled: true };
  else if (!user) cta = { text: 'Preparing wallet...', disabled: true };
  else if (amount <= 0) cta = { text: 'Enter an amount', disabled: true };
  else if (w.balances && usdc < amount) cta = { text: w.fund.s === 'funding' ? 'Funding wallet...' : 'Not enough mUSDC', disabled: true };
  else if (simOut === undefined) cta = { text: 'Quoting on chain...', disabled: true };
  else if (simOut === null) cta = { text: 'Quote unavailable', disabled: true };
  if (busy === 'buy') cta = { text: 'Confirming on Solana...', disabled: true };

  const impact = est && est.priceBefore > 0 ? Math.abs(est.priceAfter - est.priceBefore) / est.priceBefore : 0;

  return (
    <div className="panel">
      <div className="panel-h">
        <div className="seg" role="tablist" aria-label="Panel">
          <button role="tab" aria-selected={tab === 'trade'} onClick={() => setTab('trade')}>Trade</button>
          <button role="tab" aria-selected={tab === 'lp'} onClick={() => setTab('lp')}>Liquidity</button>
        </div>
        <span className="num" style={{ fontSize: 12, color: 'var(--color-ink-2)' }}>{w.balances ? `${num(usdc, 2)} mUSDC` : '...'}</span>
      </div>

      {tab === 'trade' ? (
        <div className="panel-b" style={{ display: 'grid', gap: 14 }}>
          {month && !closed && !m.resolved && (
            <div className="inset" style={{ padding: '10px 14px', display: 'grid', gap: 8 }}>
              <div className="label">Size a {month[1]} rent hedge</div>
              <div className="field">
                <input inputMode="numeric" placeholder="720" value={hours} aria-label="GPU-hours this month" onChange={(e) => setHours(e.target.value.replace(/[^0-9]/g, ''))} />
                <span>GPU-hours this month</span>
              </div>
              <div className="seg" role="group" aria-label="Your side of the rent" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                <button aria-pressed={role === 'pay'} onClick={() => setRole('pay')}>I pay rent</button>
                <button aria-pressed={role === 'earn'} onClick={() => setRole('earn')}>I earn rent</button>
              </div>
              <div style={{ fontSize: 13 }} aria-live="polite">
                {shares > 0 && tokens > 0
                  ? <><b className="num">{num(tokens, 1)} {side.toUpperCase()}</b> shares cost <b className="num">{usd(amount)}</b> and pay <b className="num">{usd(tokens)}</b> if the {month[1]} average is {side === 'yes' ? 'above' : 'at or below'} ${month[2]}/hr.</>
                  : <span className="muted">The payout is sized to ${COVER_PER_HOUR.toFixed(2)} per GPU-hour: {role === 'pay' ? 'YES pays when rent runs high' : 'NO pays when rent stays low'}.</span>}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button className={`btn btn-lg ${side === 'yes' ? 'btn-yes' : 'btn-ghost'}`} onClick={() => { setHours(''); setSide('yes'); }} aria-pressed={side === 'yes'} disabled={closed || m.resolved}>
              Buy YES <span className="num">{(price * 100).toFixed(1)}&cent;</span>
            </button>
            <button className={`btn btn-lg ${side === 'no' ? 'btn-no' : 'btn-ghost'}`} onClick={() => { setHours(''); setSide('no'); }} aria-pressed={side === 'no'} disabled={closed || m.resolved}>
              Buy NO <span className="num">{((1 - price) * 100).toFixed(1)}&cent;</span>
            </button>
          </div>

          <div>
            <div className="label" style={{ marginBottom: 6 }}>Amount in mUSDC</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.4fr', gap: 8 }}>
              {PRESETS.map((p) => <button key={p} className={`btn btn-sm ${preset === p ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setHours(''); setPreset(p); }} aria-pressed={preset === p} disabled={closed || m.resolved}>${p}</button>)}
              <div className="field" style={{ height: 32, outline: preset === 'custom' ? '2px solid var(--color-ink)' : undefined }}>
                <span>$</span>
                <input inputMode="decimal" placeholder="Custom" value={custom} aria-label="Custom amount" disabled={closed || m.resolved}
                  onFocus={() => setPreset('custom')} onChange={(e) => { setHours(''); setPreset('custom'); setCustom(e.target.value.replace(/[^0-9.]/g, '')); }} />
              </div>
            </div>
          </div>

          <div className="inset" style={{ padding: '10px 14px' }}>
            <div className="kv"><span>You receive</span><span style={{ fontWeight: 600 }}>{out > 0 ? `${num(tokens, 2)} ${side.toUpperCase()}` : '-'}{simOut === undefined && est ? ' (est.)' : ''}</span></div>
            <div className="kv"><span>Average price</span><span>{avg > 0 ? `${(avg * 100).toFixed(1)}\u00a2` : '-'}</span></div>
            <div className="kv"><span>{side.toUpperCase()} price moves</span><span>{est ? `${(sideBefore * 100).toFixed(1)}\u00a2 \u2192 ${(sideAfter * 100).toFixed(1)}\u00a2 (${(impact * 100).toFixed(1)}%)` : '-'}</span></div>
            <div className="kv"><span>Fee, 2% of amount</span><span>{est ? usd(est.fee / 1e6) : '-'}</span></div>
            <div className="kv"><span>If {side.toUpperCase()} wins</span><span className="up">{tokens > 0 ? `+${usd(tokens - amount)} (pays ${usd(tokens)})` : '-'}</span></div>
            <div className="kv"><span>If {side === 'yes' ? 'NO' : 'YES'} wins</span><span className="down">{amount > 0 ? `-${usd(amount)}` : '-'}</span></div>
          </div>

          <button className={`btn btn-lg btn-block ${side === 'yes' ? 'btn-yes' : 'btn-no'}`} disabled={cta.disabled} onClick={cta.onClick}>{cta.text}</button>
          {w.fund.s === 'error' && usdc < 1 && <p style={{ margin: 0, fontSize: 13, color: 'var(--color-no)' }}>Faucet: {w.fund.reason}</p>}
          {simOut === null && !closed && !m.resolved && <p className="muted" style={{ margin: 0, fontSize: 12, wordBreak: 'break-word' }}>The on-chain quote could not be read, so the order is held back. {simError ? simError.slice(0, 200) : ''}</p>}

          <div style={{ borderTop: '1px dashed var(--color-rule)', paddingTop: 12 }}>
            <div className="label" style={{ marginBottom: 8 }}>Your position</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div className="inset" style={{ padding: '8px 12px' }}><div className="label">YES tokens</div><div className="num" style={{ fontSize: 18, fontWeight: 600 }}>{hold ? num(hold.yes / 1e6, 2) : '...'}</div><div className="num muted" style={{ fontSize: 11 }}>{hold ? `worth ${usd((hold.yes / 1e6) * price)}` : ''}</div></div>
              <div className="inset" style={{ padding: '8px 12px' }}><div className="label">NO tokens</div><div className="num" style={{ fontSize: 18, fontWeight: 600 }}>{hold ? num(hold.no / 1e6, 2) : '...'}</div><div className="num muted" style={{ fontSize: 11 }}>{hold ? `worth ${usd((hold.no / 1e6) * (1 - price))}` : ''}</div></div>
            </div>
            {m.resolved && (
              <div style={{ marginTop: 10 }}>
                {winTokens > 0 ? <button className="btn btn-ember btn-block" disabled={busy === 'claim'} onClick={claim}>{busy === 'claim' ? 'Claiming...' : `Claim ${usd(winTokens / 1e6)} mUSDC`}</button>
                  : <p className="muted" style={{ margin: 0, fontSize: 13 }}>{hold ? 'No winning tokens in this wallet. Each winning token pays 1 mUSDC.' : ''}</p>}
              </div>
            )}
          </div>
        </div>
      ) : (
        <LpPanel m={m} />
      )}
    </div>
  );
}
