'use client';
import { useCallback, useEffect, useState } from 'react';
import { PublicKey } from '@solana/web3.js';
import { expectedDailyLvr, i80f48ToNumber, poolValue, simulateLpDeposit } from '@pm-amm/sdk/math';
import { solscanTx } from '@/lib/constants';
import { getClient } from '@/lib/chain-client';
import { depositIxs, withdrawIxs } from '@/lib/trade';
import { sendTx, UserCancelled } from '@/lib/tx';
import { useRackWallet } from '@/lib/wallet';
import { useToast } from '@/lib/toast';
import { useLive, useNow } from '@/lib/live';
import { num, usd } from '@/lib/format';
import type { TradeTarget } from './trade-panel';

interface Lp { shares: number; sharesRaw: string; deposited: number }

export function LpPanel({ m }: { m: TradeTarget }) {
  const w = useRackWallet();
  const toast = useToast();
  const { refresh } = useLive();
  const nowSecs = Math.floor(useNow(1000) / 1000);
  const [amt, setAmt] = useState('25');
  const [lp, setLp] = useState<Lp | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const user = w.signer?.publicKey ?? null;
  const userKey = user?.toBase58() ?? '';
  const price = m.price ?? 0.5;
  const remaining = Math.max(m.endTs - nowSecs, 0);
  const amount = Number(amt) || 0;

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const a = await getClient().fetchLpPosition(new PublicKey(m.pda), user);
      setLp(a ? { shares: i80f48ToNumber(a.shares), sharesRaw: a.shares.toString(), deposited: Number(BigInt(a.collateralDeposited.toString())) } : null);
    } catch { /* next load */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey, m.pda]);
  useEffect(() => { void load(); }, [load]);

  const sim = amount > 0 ? simulateLpDeposit(amount * 1e6, price, m.lEff, m.totalLpShares, remaining, m.lZero) : null;
  const act = async (build: Parameters<typeof sendTx>[0], done: string) => {
    if (!w.signer) return;
    setBusy(true);
    try {
      const r = await sendTx(build, w.signer, w.balances?.sol ?? 0);
      toast({ tone: 'ok', title: done, href: solscanTx(r.signature), hrefLabel: 'View on Solscan' });
      await Promise.all([w.refresh(), load(), refresh()]);
    } catch (e) {
      if (e instanceof UserCancelled) toast({ tone: 'info', title: 'Signature declined' });
      else toast({ tone: 'err', title: 'Transaction did not go through', body: ((e as Error).message ?? '').slice(0, 220) });
    } finally { setBusy(false); }
  };
  const closed = m.resolved || nowSecs >= m.endTs;

  return (
    <div className="panel-b" style={{ display: 'grid', gap: 14 }}>
      <div className="inset" style={{ padding: '10px 14px' }}>
        <div className="kv"><span>Pool value</span><span>{usd(poolValue(price, m.lEff) / 1e6)}</span></div>
        <div className="kv"><span>Depth L_eff</span><span>{num(m.lEff / 1e6, 2)}</span></div>
        <div className="kv"><span>Expected LVR per day</span><span>{usd(expectedDailyLvr(price, m.lEff, remaining) / 1e6)}</span></div>
        <div className="kv"><span>Total LP shares</span><span>{num(m.totalLpShares / 1e6, 2)}</span></div>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Depth L_eff shrinks with the square root of time left, so a pool that quotes a daily strike all day is not drained by whoever watches the last hour. Expected LVR is the rebalancing cost the pool absorbs per day at this price.</p>
      <div>
        <div className="label" style={{ marginBottom: 6 }}>Deposit mUSDC</div>
        <div className="field"><span>$</span><input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ''))} aria-label="Deposit amount" /></div>
      </div>
      {sim && !closed && (
        <div className="inset" style={{ padding: '10px 14px' }}>
          <div className="kv"><span>Pool share after</span><span>{sim.poolSharePct.toFixed(1)}%</span></div>
          <div className="kv"><span>Pool value after</span><span>{usd(sim.newPoolValue / 1e6)}</span></div>
          <div className="kv"><span>Est. daily yield</span><span>{usd(sim.estDailyYield / 1e6)}</span></div>
        </div>
      )}
      <button className="btn btn-primary btn-lg btn-block" disabled={busy || closed || !user || amount <= 0 || (w.balances ? w.balances.usdc < amount : true)}
        onClick={() => user && void act((payer) => depositIxs(user, payer, new PublicKey(m.pda), Math.floor(amount * 1e6)), `Deposited ${usd(amount)} of liquidity`)}>
        {closed ? 'Market closed' : busy ? 'Confirming on Solana...' : `Deposit ${usd(amount)}`}
      </button>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>Opening an LP position creates an account that holds about 0.003 SOL of rent, paid from this wallet's SOL balance.</p>
      <div style={{ borderTop: '1px dashed var(--color-rule)', paddingTop: 12 }}>
        <div className="label" style={{ marginBottom: 8 }}>Your LP position</div>
        {lp === undefined ? <div className="muted">...</div> : lp === null ? <div className="muted" style={{ fontSize: 13 }}>No LP position in this market from this wallet.</div> : (
          <>
            <div className="kv"><span>Shares</span><span>{num(lp.shares / 1e6, 2)}</span></div>
            <div className="kv"><span>Deposited</span><span>{usd(lp.deposited / 1e6)}</span></div>
            <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} disabled={busy} onClick={() => user && void act((payer) => withdrawIxs(user, payer, new PublicKey(m.pda), lp.sharesRaw), 'Withdrew liquidity')}>Withdraw all shares</button>
          </>
        )}
      </div>
    </div>
  );
}
