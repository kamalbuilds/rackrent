'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Stats } from '@/lib/server/stats';
import { etFull, micro, num } from '@/lib/format';
import { short, solscanAcct, solscanTx } from '@/lib/constants';

const DIR: Record<string, string> = { UsdcToYes: 'Buy YES', UsdcToNo: 'Buy NO', YesToUsdc: 'Sell YES', NoToUsdc: 'Sell NO', YesToNo: 'YES to NO', NoToYes: 'NO to YES' };

function Headline({ label, value, note, ember }: { label: string; value: string; note: string; ember?: boolean }) {
  return (
    <div style={{ padding: '24px 28px', minWidth: 0 }}>
      <div className="label" style={{ color: '#cfc9b8' }}>{label}</div>
      <div className="fig" style={{ fontSize: 'clamp(88px, 14vw, 160px)', marginTop: 8, color: ember ? 'var(--color-ember)' : 'var(--color-paper)' }}>{value}</div>
      <div style={{ fontSize: 13, color: '#cfc9b8', marginTop: 10, maxWidth: 380 }}>{note}</div>
    </div>
  );
}

function Mini({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub: string }) {
  return (
    <div style={{ padding: '14px 20px', borderLeft: '1px solid var(--color-rule)', minWidth: 0 }}>
      <div className="label">{label}</div>
      <div className="fig" style={{ fontSize: 44, marginTop: 6 }}>{value}{unit ? <span className="num" style={{ fontSize: 12, color: 'var(--color-ink-3)' }}> {unit}</span> : null}</div>
      <div className="num" style={{ fontSize: 12, marginTop: 6, color: 'var(--color-ink-2)' }}>{sub}</div>
    </div>
  );
}

const dim = (n: number, s: string) => (n > 0 ? s : <span style={{ color: 'var(--color-ink-3)' }}>0</span>);

export function StatsView({ initial }: { initial: Stats }) {
  const [s, setS] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await fetch('/api/stats', { cache: 'no-store' });
        if (!r.ok) throw new Error('stats answered ' + r.status);
        const j = (await r.json()) as Stats;
        if (alive) { setS(j); setErr(null); }
      } catch (e) { if (alive) setErr((e as Error).message); }
    };
    const id = setInterval(tick, s.computing ? 6000 : 30000);
    return () => { alive = false; clearInterval(id); };
  }, [s.computing]);

  const t = s.totals;
  const names = new Map(s.markets.map((m) => [m.pda, m.name]));
  const rows = [...s.markets].sort((a, b) => b.trades - a.trades || a.name.localeCompare(b.name));
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
  const feeRate = t.volume > 0 ? (t.fees / t.volume) * 100 : null;

  return (
    <div className="wrap" style={{ paddingTop: 40 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div>
          <div className="label">Traction, read from chain</div>
          <h1 className="h-serif" style={{ fontSize: 'clamp(44px, 7vw, 76px)', marginTop: 10 }}>Who is <em>trading</em> rent.</h1>
        </div>
        <Link href="/" className="btn btn-ember btn-lg">Trade a market</Link>
      </div>

      <section style={{ marginTop: 28, background: 'var(--color-ink)', color: 'var(--color-paper)', borderRadius: 'var(--radius)', borderTop: '3px solid var(--color-ember)', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
        <Headline ember label="Outside wallets" value={String(t.outsideWallets)} note={`Distinct wallets that signed a swap, not counting the ${s.teamWallets} team wallets.`} />
        <div style={{ borderLeft: '1px solid #3a362b' }}>
          <Headline label="Trades" value={String(t.outsideTrades)} note={`Swaps signed by outside wallets. ${t.trades} swaps in total, team included.`} />
        </div>
      </section>

      <div className="panel" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', marginTop: 12 }}>
        <Mini label="Volume" value={micro(t.volume)} unit="mUSDC" sub={`${micro(t.outsideVolume)} from outside wallets`} />
        <Mini label="Creator fees earned" value={micro(t.fees, 2)} unit="mUSDC" sub={feeRate === null ? 'paid to the market creator on every swap' : `${num(feeRate, 2)}% of volume, paid to the creator`} />
        <Mini label="Markets traded" value={String(t.marketsTraded)} unit={`of ${s.markets.length}`} sub="markets with at least one swap" />
        <Mini label="Last trade" value={t.last ? new Date(t.last * 1000).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) : 'None yet'} sub={t.last ? etFull(t.last) : 'the first swap lands here'} />
      </div>

      {s.computing ? (
        <div style={{ marginTop: 12 }} role="status" aria-live="polite">
          <div className="num" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}><span>Reading market {Math.min(s.done + 1, s.total)} of {s.total} from the chain</span><span>{pct}%</span></div>
          <div style={{ height: 4, background: 'var(--color-panel-2)', marginTop: 6 }}><div style={{ height: 4, width: pct + '%', background: 'var(--color-ember)', transition: 'width .4s' }} /></div>
        </div>
      ) : null}

      <h2 className="label" style={{ margin: '40px 0 12px' }}>Per market</h2>
      <div className="panel tbl-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Market</th><th className="r">Trades</th><th className="r">Outside</th><th className="r">Outside wallets</th><th className="r">Volume (mUSDC)</th><th className="r">Creator fees</th></tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.pda}>
                <td style={{ minWidth: 240 }}>
                  <div style={{ fontWeight: 600 }}>{m.name}</div>
                  <a className="num" style={{ fontSize: 11, color: 'var(--color-ink-3)', textDecoration: 'underline', textUnderlineOffset: 3 }} href={solscanAcct(m.pda)} target="_blank" rel="noreferrer">{short(m.pda, 5)}</a>
                </td>
                <td className="r num">{dim(m.trades, String(m.trades))}</td>
                <td className="r num">{dim(m.outsideTrades, String(m.outsideTrades))}</td>
                <td className="r num">{dim(m.outsideWallets, String(m.outsideWallets))}</td>
                <td className="r num">{dim(m.volume, micro(m.volume))}</td>
                <td className="r num">{dim(m.fees, micro(m.fees, 3))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td style={{ padding: '12px 14px', borderTop: '1px solid var(--color-ink)' }}><span className="label">Total</span></td>
              {[t.trades, t.outsideTrades, t.outsideWallets].map((n, i) => <td key={i} className="r num" style={{ padding: '12px 14px', borderTop: '1px solid var(--color-ink)', fontWeight: 600 }}>{n}</td>)}
              <td className="r num" style={{ padding: '12px 14px', borderTop: '1px solid var(--color-ink)', fontWeight: 600 }}>{micro(t.volume)}</td>
              <td className="r num" style={{ padding: '12px 14px', borderTop: '1px solid var(--color-ink)', fontWeight: 600 }}>{micro(t.fees, 3)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <h2 className="label" style={{ margin: '40px 0 12px' }}>Latest swaps</h2>
      {s.recent.length > 0 ? (
        <div className="panel tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Time (ET)</th><th>Trader</th><th>Side</th><th>Market</th><th className="r">mUSDC</th><th>Tx</th></tr></thead>
            <tbody>
              {s.recent.map((r) => (
                <tr key={r.sig + r.market}>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>{etFull(r.ts)}</td>
                  <td className="num"><a href={solscanAcct(r.signer)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>{short(r.signer, 4)}</a>{r.team ? <span className="chip" style={{ marginLeft: 8 }}>team</span> : null}</td>
                  <td><span className={`chip ${r.dir === 'UsdcToYes' ? 'yes' : r.dir === 'UsdcToNo' ? 'no' : ''}`}>{DIR[r.dir] ?? r.dir}</span></td>
                  <td style={{ minWidth: 200 }}>{names.get(r.market) ?? short(r.market, 5)}</td>
                  <td className="r num">{micro(r.usdc)}</td>
                  <td className="num"><a href={solscanTx(r.sig)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>{short(r.sig, 4)}</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="panel" style={{ padding: '24px', display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <div className="fig" style={{ fontSize: 30 }}>The tape is empty.</div>
            <p style={{ margin: '8px 0 0', maxWidth: 520 }}>The first swap on any market appears here within a minute, with the trader, the side and the Solscan link. The burner wallet funds itself with 1,000 mUSDC and the sponsor pays the fee.</p>
          </div>
          <Link href="/" className="btn btn-primary">Place the first trade</Link>
        </div>
      )}

      <section className="panel" style={{ marginTop: 40, padding: '16px 20px', display: 'grid', gap: 6 }}>
        <div className="label">How this is counted</div>
        <div style={{ fontSize: 13, maxWidth: 820 }}>
          For every market account in the registry the server reads the signature history, then the parsed transactions, and keeps each successful pm-AMM <span className="num">swap</span> instruction. The trader is the instruction's signer, not the fee payer, because the sponsor pays fees. Volume is the change in the trader's mUSDC balance. Creator fees are the inbound mUSDC to the creator account in the same transaction. Team wallets are listed in <span className="num">team-wallets.json</span>.
        </div>
        <div className="num" style={{ fontSize: 12, color: 'var(--color-ink-3)' }}>
          {s.snapshot ? 'indexed from chain ' : 'as of '}{etFull(Math.floor(s.at / 1000))}{s.snapshot ? ' · published with the deploy' : ' · refreshed every 60 s'} · {s.done}/{s.total} markets read{err ? ' · ' + err : ''}{s.errors.length ? ' · rpc retry: ' + s.errors.length : ''}
        </div>
      </section>
    </div>
  );
}
