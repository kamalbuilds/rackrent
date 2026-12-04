'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import { findByPda, useLive, useNow } from '@/lib/live';
import { buildExpiries, dayLabel } from '@/lib/curve';
import { useOrnn } from '@/lib/ornn-client';
import { questionOf, rulesOf, TRUST } from '@/lib/rules';
import { closeAt, countdown, usd } from '@/lib/format';
import { short, solscanAcct, solscanTx } from '@/lib/constants';
import type { Gpu, Live, LiveGroup, LiveLeg, LiveMarket, OrnnResponse, SettledEntry } from '@/lib/types';
import { Ladder } from './ladder';
import { MarketChart } from './market-chart';
import { TradePanel, type TradeTarget } from './trade-panel';

const legLabel = (l: { lo: number | null; hi: number | null }) =>
  l.lo === null ? `< $${l.hi!.toFixed(2)}` : l.hi === null ? `\u2265 $${l.lo.toFixed(2)}` : `$${l.lo.toFixed(2)} to $${l.hi.toFixed(2)}`;

function Status({ live, closed }: { live: Live; closed: boolean }) {
  if (live.resolved) return <span className={`chip ${live.winningSide === 1 ? 'yes' : 'no'}`}>Resolved {live.winningSide === 1 ? 'YES' : live.winningSide === 2 ? 'NO' : ''}</span>;
  if (closed) return <span className="chip warn"><span className="led warn" /> Closed, awaiting print</span>;
  return <span className="chip live"><span className="led live" /> Open</span>;
}

function Evidence({ e }: { e: SettledEntry }) {
  return (
    <section className="panel" style={{ marginTop: 20 }}>
      <div className="panel-h"><div className="label">Resolution evidence</div><span className={`chip ${String(e.outcome).toLowerCase() === 'yes' ? 'yes' : 'no'}`}>{String(e.outcome).toUpperCase()}</span></div>
      <div className="panel-b">
        <div className="kv"><span>Ornn value used</span><span>{usd(e.value)} /hr</span></div>
        <div className="kv"><span>Strike</span><span>{usd(e.strike)}</span></div>
        <div className="kv"><span>Resolve transaction</span><span><a href={solscanTx(e.sig)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>{short(e.sig, 6)} &#8599;</a></span></div>
        <div className="kv"><span>Snapshot</span><span style={{ wordBreak: 'break-all' }}>{e.snapshot}</span></div>
        <div className="kv"><span>sha256</span><span style={{ wordBreak: 'break-all', fontSize: 12 }}>{e.sha256}</span></div>
        <div className="num" style={{ marginTop: 10, padding: 10, background: 'var(--color-panel-2)', fontSize: 12, wordBreak: 'break-all' }}>{e.memo}</div>
      </div>
    </section>
  );
}

function GroupView({ group }: { group: LiveGroup }) {
  const now = Math.floor(useNow(1000) / 1000);
  return (
    <div className="wrap" style={{ paddingTop: 28 }}>
      <Link href="/" className="label" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>&larr; Curve</Link>
      <div style={{ display: 'flex', gap: 8, margin: '14px 0 8px', flexWrap: 'wrap' }}><span className="chip">{group.gpu}</span><span className="chip">Bucket group</span><Status live={{ ...group.legs[0], resolved: group.resolved, winningSide: 0 } as Live} closed={now >= group.endTs} /></div>
      <h1 className="h-serif" style={{ fontSize: 'clamp(32px, 5vw, 52px)', margin: 0, maxWidth: 900 }}>{group.gpu} {new Date(group.dates[0] + 'T00:00:00Z').toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })} average, by bucket</h1>
      <p className="muted" style={{ maxWidth: 640, fontSize: 16 }}>Six buckets, one winner. Each bucket is its own market: buy the range you expect the month&apos;s average to land in. Closes in <span className="num">{countdown(group.endTs - now)}</span>.</p>
      <div style={{ marginTop: 24, maxWidth: 820 }}>
        {group.legs.length === 0 && <div className="panel panel-b muted">Buckets for this group are being listed on chain.</div>}
        {group.legs.map((l, i) => <LegRow key={l.pda} leg={l} winning={group.resolved && group.winningLeg === i} />)}
      </div>
      <section className="panel panel-b" style={{ marginTop: 24, maxWidth: 820 }}>
        <div className="label" style={{ marginBottom: 8 }}>Rules</div>
        {rulesOf('bucket').map((t) => <p key={t} style={{ margin: '0 0 8px' }}>{t}</p>)}
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>{TRUST}</p>
      </section>
    </div>
  );
}

function LegRow({ leg, winning, activePda }: { leg: LiveLeg; winning?: boolean; activePda?: string }) {
  const p = leg.price ?? 0;
  return (
    <Link href={`/m/${leg.pda}`} className={`unit${leg.pda === activePda ? ' here' : ''}`}>
      <div><div className="fig" style={{ fontSize: 24 }}>{legLabel(leg)}</div><div className="label" style={{ marginTop: 3 }}>{winning ? 'winning bucket' : 'avg per hour'}</div></div>
      <div className="bar"><i style={{ width: `${(p * 100).toFixed(1)}%` }} />{leg.polymarketBps > 0 && <b style={{ left: `${leg.polymarketBps / 100}%` }} title="Polymarket-implied bucket probability" />}</div>
      <div style={{ textAlign: 'right' }}><div className="num" style={{ fontSize: 20, fontWeight: 600 }}>{(p * 100).toFixed(1)}&cent;</div><div className="label">YES</div></div>
    </Link>
  );
}

export function MarketView({ pda, ornn }: { pda: string; ornn: OrnnResponse | null }) {
  const { state, error } = useLive();
  const now = Math.floor(useNow(1000) / 1000);
  const found = findByPda(state, pda);
  const gpu: Gpu = (found?.type === 'market' ? found.m.gpu : found?.type === 'leg' ? found.group.gpu : found?.type === 'group' ? found.group.gpu : ornn?.gpu ?? 'H100') as Gpu;
  const { data: hist } = useOrnn(gpu, ornn);

  const m: (LiveMarket | LiveLeg) | null = found?.type === 'market' ? found.m : found?.type === 'leg' ? found.leg : null;
  const expiry = useMemo(() => (state && found?.type === 'market' ? buildExpiries(state.markets, gpu, state.now, state.polymarket).find((e) => e.markets.some((x) => x.pda === pda)) ?? null : null), [state, found, gpu, pda]);

  if (!state) return <div className="wrap" style={{ paddingTop: 40 }}><div className="panel panel-b">{error ? `Chain read failed: ${error}` : 'Reading the chain...'}</div></div>;
  if (!found) return <div className="wrap" style={{ paddingTop: 40 }}><div className="panel panel-b"><div className="h-serif" style={{ fontSize: 32 }}>No market at this address</div><p className="muted">Check the link, or pick a market from the <Link href="/" style={{ textDecoration: 'underline' }}>curve</Link>.</p></div></div>;
  if (found.type === 'group') return <GroupView group={found.group} />;

  const isLeg = found.type === 'leg';
  const kind = isLeg ? 'bucket' : (found.type === 'market' ? found.m.kind : 'bucket');
  const dates = isLeg ? found.group.dates : (found as { m: LiveMarket }).m.dates;
  const strike = isLeg ? undefined : (found as { m: LiveMarket }).m.strike;
  const lo = isLeg ? found.leg.lo : null, hi = isLeg ? found.leg.hi : null;
  const mm = m as LiveMarket | LiveLeg;
  const endTs = isLeg ? found.group.endTs : (found as { m: LiveMarket }).m.endTs;
  const closed = now >= endTs;
  const last = hist?.data[hist.data.length - 1];
  const question = questionOf({ gpu, kind, dates, strike, lo, hi });
  const price = mm.price;
  const ym = dates[0].slice(0, 7);
  const polyP = kind === 'month' && gpu === 'H100' && strike !== undefined ? state.polymarket[ym]?.strikes.find((s) => Math.abs(s.k - strike) < 1e-9)?.p : undefined;
  const settledEntry = state.settled.find((s) => s.pda === pda);
  const lines = isLeg ? [lo, hi].flatMap((v) => (v === null ? [] : [{ v, label: `$${v.toFixed(2)}` }])) : strike !== undefined ? [{ v: strike, label: `strike ${usd(strike)}` }] : [];
  const counted = dates;
  const target: TradeTarget = { ...mm, pda, name: isLeg ? found.leg.name : (found as { m: LiveMarket }).m.name, endTs };

  return (
    <div className="wrap" style={{ paddingTop: 28 }}>
      <Link href="/" className="label" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>&larr; Curve</Link>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 400px', gap: 28, marginTop: 14 }} className="mkt-grid">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <span className="chip">{gpu}</span>
            <span className="chip">{kind === 'daily' ? 'Daily' : kind === 'avg' ? 'Week average' : kind === 'month' ? 'Month average' : 'Bucket'}</span>
            <Status live={mm} closed={closed} />
          </div>
          <h1 className="h-serif" style={{ fontSize: 'clamp(40px, 5.4vw, 68px)', margin: '12px 0 0' }}>{question}</h1>

          <div className="panel" style={{ marginTop: 22, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <div style={{ padding: '14px 18px' }}>
              <div className="label">{mm.resolved ? 'Final' : 'YES price'}</div>
              <div className="fig" style={{ fontSize: 52, marginTop: 6 }}>{price === null ? '-' : `${(price * 100).toFixed(1)}`}<span className="num" style={{ fontSize: 16, color: 'var(--color-ink-3)' }}>&cent;</span></div>
              <div className="num muted" style={{ fontSize: 12, marginTop: 6 }}>implied chance, from the pm-AMM pool</div>
            </div>
            <div style={{ padding: '14px 18px', borderLeft: '1px solid var(--color-rule)' }}>
              <div className="label">{closed ? 'Closed' : 'Closes in'}</div>
              <div className="fig" style={{ fontSize: 40, marginTop: 10 }}>{closed ? '00:00:00' : countdown(endTs - now)}</div>
              <div className="num muted" style={{ fontSize: 12, marginTop: 8 }}>{closeAt(endTs)}</div>
            </div>
            <div style={{ padding: '14px 18px', borderLeft: '1px solid var(--color-rule)' }}>
              <div className="label">Last Ornn print</div>
              <div className="fig" style={{ fontSize: 40, marginTop: 10 }}>{last ? usd(last.value) : '-'}<span className="num" style={{ fontSize: 12, color: 'var(--color-ink-3)' }}> /hr</span></div>
              <div className="num muted" style={{ fontSize: 12, marginTop: 8 }}>{last ? `dated ${dayLabel(last.date)}${strike !== undefined ? ` · ${last.value > strike ? 'above' : last.value === strike ? 'at' : 'below'} the strike by ${Math.abs((last.value - strike) * 100).toFixed(0)}\u00a2` : ''}` : 'Ornn index unreachable'}</div>
            </div>
            {kind === 'month' && gpu === 'H100' && (
              <div style={{ padding: '14px 18px', borderLeft: '1px solid var(--color-rule)' }}>
                <div className="label">Polymarket, same strike</div>
                <div className="fig" style={{ fontSize: 40, marginTop: 10 }}>{polyP === undefined ? '-' : `${(polyP * 100).toFixed(1)}`}{polyP !== undefined && <span className="num" style={{ fontSize: 14, color: 'var(--color-ink-3)' }}>&cent;</span>}</div>
                <div className={`num ${polyP !== undefined && price !== null ? ((price - polyP) >= 0 ? 'up' : 'down') : 'muted'}`} style={{ fontSize: 12, marginTop: 8 }}>
                  {polyP !== undefined && price !== null ? `gap ${price - polyP >= 0 ? '+' : ''}${((price - polyP) * 100).toFixed(1)}\u00a2 (Rackrent minus Polymarket)` : 'no Polymarket listing at this strike'}
                </div>
              </div>
            )}
          </div>

          <section className="panel" style={{ marginTop: 20 }}>
            <div className="panel-h"><div className="label">{kind === 'bucket' ? 'Ornn prints against the bucket edges' : 'Ornn prints against the strike'}</div></div>
            <div style={{ padding: '10px 14px 14px' }}>
              {hist ? <MarketChart history={hist.data} lines={lines} counted={counted} expiry={expiry} label={question} /> : <div className="skeleton" style={{ height: 260 }} />}
              <div className="num muted" style={{ fontSize: 11, marginTop: 6 }}>Shaded days count toward this market. Ember dot = the forward the live strikes of this expiry imply.</div>
            </div>
          </section>

          {settledEntry && <Evidence e={settledEntry} />}

          <section className="panel" style={{ marginTop: 20 }}>
            <div className="panel-h"><div className="label">Rules</div><a className="label" href={hist?.sourcePage ?? '#'} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>Ornn source &#8599;</a></div>
            <div className="panel-b">
              {rulesOf(kind, strike).map((t) => <p key={t} style={{ margin: '0 0 8px' }}>{t}</p>)}
              <p className="muted" style={{ margin: '10px 0 0', fontSize: 13 }}>{TRUST}</p>
              <div className="kv" style={{ marginTop: 10 }}><span>Market account</span><span><a href={solscanAcct(pda)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>{short(pda, 6)} &#8599;</a></span></div>
            </div>
          </section>

          <section style={{ marginTop: 28 }}>
            <div className="label" style={{ marginBottom: 10 }}>{isLeg ? 'Other buckets in this group' : 'Other strikes, same expiry'}</div>
            {isLeg ? found.group.legs.map((l, i) => <LegRow key={l.pda} leg={l} activePda={pda} winning={found.group.resolved && found.group.winningLeg === i} />)
              : expiry ? <Ladder markets={expiry.markets} activePda={pda} /> : <div className="muted">No sibling strikes are open.</div>}
          </section>
        </div>

        <aside style={{ position: 'sticky', top: 76, alignSelf: 'start' }} className="mkt-side">
          <TradePanel m={target} />
          <p className="num muted" style={{ fontSize: 11, margin: '10px 2px 0' }}>Each winning token pays 1 mUSDC. The 2% fee goes half to the protocol DAO, half to the market creator. Network fees are paid by Rackrent.</p>
        </aside>
      </div>
      <style>{`@media (max-width: 980px) { .mkt-grid { grid-template-columns: 1fr !important; } .mkt-side { position: static !important; } }`}</style>
    </div>
  );
}
