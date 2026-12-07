'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLive, useNow } from '@/lib/live';
import { buildExpiries } from '@/lib/curve';
import { useOrnn } from '@/lib/ornn-client';
import type { Gpu, OrnnResponse } from '@/lib/types';
import { closeLabel, countdown, etClock, usd } from '@/lib/format';
import { dayLabel } from '@/lib/curve';
import { CurveChart } from './curve-chart';
import { Ladder } from './ladder';

const NAME: Record<Gpu, string> = { H100: 'H100 SXM', B200: 'B200' };

function Gauge({ label, value, sub, tone }: { label: string; value: string; sub: React.ReactNode; tone?: 'up' | 'down' }) {
  return (
    <div style={{ padding: '14px 18px', borderLeft: '1px solid var(--color-rule)', minWidth: 0 }}>
      <div className="label">{label}</div>
      <div className="fig" style={{ fontSize: 56, marginTop: 6 }}>{value}<span className="num" style={{ fontSize: 12, color: 'var(--color-ink-3)' }}> /hr</span></div>
      <div className={`num ${tone ?? ''}`} style={{ fontSize: 12, marginTop: 6, color: tone ? undefined : 'var(--color-ink-2)' }}>{sub}</div>
    </div>
  );
}

export function HomeView({ ornn }: { ornn: Record<Gpu, OrnnResponse | null> }) {
  const [gpu, setGpu] = useState<Gpu>('H100');
  const { state, error, updatedAt, refresh } = useLive();
  const now = useNow(1000);
  const { data: hist, error: ornnErr } = useOrnn(gpu, ornn[gpu]);
  const nowSecs = Math.floor(now / 1000);

  const expiries = useMemo(() => (state ? buildExpiries(state.markets, gpu, state.now, state.polymarket) : []), [state, gpu]);
  const ladderExp = expiries.find((e) => e.kind === 'daily') ?? expiries[0];
  const last = hist?.data[hist.data.length - 1];
  const todayIso = new Date(now).toISOString().slice(0, 10);
  const spot = last?.value;

  const gauges: { label: string; value: string; sub: React.ReactNode; tone?: 'up' | 'down' }[] = [];
  if (last) gauges.push({ label: `Spot, Ornn ${dayLabel(last.date)} print`, value: usd(last.value), sub: <>last published index value</> });
  const shown = [expiries[0], ...expiries.filter((e) => e.kind === 'month')].filter((e, i, a) => e && a.indexOf(e) === i).slice(0, 3);
  for (const e of shown) {
    const F = e.fit?.F;
    if (F === undefined) continue;
    const d = spot !== undefined ? F - spot : null;
    let sub: React.ReactNode = d === null ? '' : `${d >= 0 ? '+' : ''}${(d * 100).toFixed(0)}\u00a2 vs spot`;
    if (e.poly) { const gap = F - e.poly.F; sub = <>{sub} &middot; Polymarket {usd(e.poly.F)} ({gap >= 0 ? '+' : ''}{(gap * 100).toFixed(0)}&cent;)</>; }
    gauges.push({ label: `${e.label} forward`, value: usd(F), sub, tone: d === null || Math.abs(d) < 0.005 ? undefined : d > 0 ? 'up' : 'down' });
  }

  return (
    <div className="wrap" style={{ paddingTop: 28 }}>
      <section style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
        <div style={{ maxWidth: 640 }}>
          <div className="label">Ornn OCPI &middot; {NAME[gpu]} &middot; $ per GPU-hour</div>
          <h1 className="h-serif" style={{ fontSize: 'clamp(44px, 6.6vw, 80px)', margin: '10px 0 0' }}>Where {gpu} rent goes <em>next</em>.</h1>
          <p style={{ margin: '12px 0 0', maxWidth: 560, fontSize: 18, lineHeight: 1.4 }}>Polymarket&apos;s compute ladders settle monthly; Rackrent settles tomorrow&apos;s Ornn print, on Solana, with a hash of the source in every settlement.</p>
          <p className="muted" style={{ margin: '10px 0 0', maxWidth: 540, fontSize: 15 }}>Every dot is a live market. Buy YES above a strike or NO below it and the curve moves. Tap a dot to trade it.</p>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="seg" role="group" aria-label="GPU">
            {(['H100', 'B200'] as Gpu[]).map((g) => <button key={g} aria-pressed={gpu === g} onClick={() => setGpu(g)}>{g}</button>)}
          </div>
          <div className="num" style={{ fontSize: 11, color: 'var(--color-ink-3)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className={`led ${error ? 'bad' : 'live'}`} /> {error ? 'chain read failed' : `chain ${updatedAt ? etClock(updatedAt) : '...'} ET`}
          </div>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 24 }}>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(gauges.length, 1)}, minmax(0, 1fr))` }} className="gauges">
          {gauges.length === 0 && <div style={{ padding: 18 }} className="muted">{ornnErr ? 'Ornn index unreachable.' : 'Reading the index and the chain...'}</div>}
          {gauges.map((g, i) => <Gauge key={i} {...g} />)}
        </div>
        <hr className="rule" />
        <div style={{ padding: '8px 14px 14px' }}>
          {state && hist ? (
            <CurveChart gpu={gpu} history={hist.data} expiries={expiries} todayIso={todayIso} nowSecs={nowSecs} />
          ) : (
            <div style={{ minHeight: 420, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
              {ornnErr && !hist ? <div><div className="h-serif" style={{ fontSize: 28 }}>Ornn index unreachable</div><p className="muted">{ornnErr}</p></div>
                : error && !state ? <div><div className="h-serif" style={{ fontSize: 28 }}>Chain read failed</div><p className="muted">{error}</p><button className="btn btn-primary btn-sm" onClick={() => void refresh()}>Retry</button></div>
                : <div className="skeleton" style={{ width: '100%', height: 420 }} />}
            </div>
          )}
        </div>
      </section>

      <section style={{ marginTop: 40 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <div className="label">Live ladder</div>
            <h2 className="h-serif" style={{ fontSize: 44, margin: '6px 0 0' }}>{ladderExp ? `${gpu} ${ladderExp.label}` : `${gpu} ladder`}</h2>
          </div>
          {ladderExp && (
            <div className="num" style={{ fontSize: 13, textAlign: 'right' }}>
              <div>{closeLabel(ladderExp.endTs)}</div>
              <div style={{ color: 'var(--color-ember-ink)', fontWeight: 600 }}>{countdown(ladderExp.endTs - nowSecs)} left</div>
            </div>
          )}
        </div>
        {ladderExp ? <Ladder markets={ladderExp.markets} /> : <div className="panel panel-b muted">{state ? `No open ${gpu} markets right now.` : 'Reading the chain...'}</div>}
        {ladderExp && <p className="muted" style={{ fontSize: 13, margin: '12px 0 0' }}>Bar = YES price. Tick = 50&cent;. YES pays $1 per token when the index prints above the strike; NO pays when it does not. <Link href={`/m/${ladderExp.atm.pda}`} style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>Trade the {usd(ladderExp.atm.strike)} strike</Link>.</p>}
      </section>
      <style>{`@media (max-width: 760px) { .gauges { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } .gauges > div:nth-child(odd) { border-left: 0 !important; } }`}</style>
    </div>
  );
}

