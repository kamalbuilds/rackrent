import type { LagPoint, PendingRow, SettledRow, SettledView } from '@/lib/server/stats';
import { closeAt, closeLabel, etFull, isoShort, usd } from '@/lib/format';
import { short, solscanTx } from '@/lib/constants';
import { CopyButton, Countdown } from './settled-parts';

const dur = (secs: number) => {
  const sign = secs < 0 ? '-' : '';
  const a = Math.abs(secs), h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60);
  return h > 0 ? `${sign}${h}h ${String(m).padStart(2, '0')}m` : `${sign}${m}m`;
};
const dateLabel = (dates: string[]) => (dates.length > 1 ? `${isoShort(dates[0])} to ${isoShort(dates[dates.length - 1])}` : isoShort(dates[0]));
const toSecs = (t: string | number) => (typeof t === 'number' ? (t > 1e12 ? Math.floor(t / 1000) : t) : Math.floor(Date.parse(t) / 1000));
const snapHref = (p: string) => '/api/snapshot/' + p.replace(/^snapshots\//, '');

function revised(r: SettledRow['revisedLater']): string | null {
  if (r === undefined || r === null || r === false) return null;
  if (Array.isArray(r)) return r.length ? 'revised later: ' + (r as { date: string; was: number; now: number }[]).map((x) => `${isoShort(x.date)} ${usd(x.was)} to ${usd(x.now)}`).join(', ') : null;
  if (r === true) return 'revised later';
  return `revised later to ${typeof r === 'number' ? usd(r) : r}`;
}

function Outcome({ o }: { o: string }) {
  const cls = o === 'yes' ? 'yes' : o === 'no' ? 'no' : 'live';
  return <span className={`chip ${cls}`} style={{ height: 34, padding: '0 16px', fontSize: 18, fontFamily: 'var(--font-display)', fontWeight: 700, letterSpacing: '.08em', borderWidth: 2 }}>{o.toUpperCase()}</span>;
}

function Cell({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div style={{ padding: '14px 20px', borderLeft: '1px solid var(--color-rule)', minWidth: 0 }}>
      <div className="label">{label}</div>
      <div className="fig" style={{ fontSize: 48, marginTop: 6 }}>{children}</div>
      {sub ? <div className="num" style={{ fontSize: 12, marginTop: 6, color: 'var(--color-ink-2)' }}>{sub}</div> : null}
    </div>
  );
}

function Slip({ e }: { e: SettledRow }) {
  const kind: string = e.kind;
  const group = kind === 'group';
  const margin = e.value - (e.strike ?? 0);
  const rev = revised(e.revisedLater);
  return (
    <article className="panel" style={{ boxShadow: 'inset 3px 0 0 var(--color-ember)', marginTop: 12 }}>
      <div className="panel-h" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div className="label">{e.gpu} · {kind === 'avg' ? 'weekly average' : kind === 'month' ? 'monthly average' : group ? 'monthly ladder' : 'daily'} · {dateLabel(e.dates)}</div>
          <h3 className="fig" style={{ fontSize: 30, marginTop: 6, overflowWrap: 'anywhere' }}>{e.name}</h3>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {e.replay ? <span className="chip warn">replay</span> : null}
          {e.onChain === true ? <span className="chip live"><span className="led live" />resolved on chain</span> : e.onChain === false ? <span className="chip warn">chain not confirmed</span> : null}
          <Outcome o={e.outcome} />
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', borderBottom: '1px solid var(--color-rule)' }}>
        <Cell label={group ? 'Ornn average' : e.dates.length > 1 ? 'Ornn average read' : 'Ornn value read'} sub={`as first published, ${e.dates.length > 1 ? e.dates.length + ' dated values' : 'dated ' + e.dates[0]}`}>{usd(e.value)}<span className="num" style={{ fontSize: 12, color: 'var(--color-ink-3)' }}> /hr</span></Cell>
        {group
          ? <Cell label="Winning bucket">{e.outcome}</Cell>
          : <>
              <Cell label="Strike" sub="YES only if strictly above">{usd(e.strike)}<span className="num" style={{ fontSize: 12, color: 'var(--color-ink-3)' }}> /hr</span></Cell>
              <Cell label="Margin" sub={margin > 0 ? 'above strike: YES' : margin === 0 ? 'equal is not above: NO' : 'below strike: NO'}>
                <span className={margin > 0 ? 'up' : 'down'}>{margin >= 0 ? '+' : '-'}{usd(Math.abs(margin))}</span>
              </Cell>
            </>}
      </div>
      <div className="panel-b" style={{ display: 'grid', gap: 16 }}>
        {e.replay ? <div className="num" style={{ fontSize: 12, color: 'var(--color-ink-2)' }}>an e2e replay of an already published Ornn value</div> : null}
        <div className="inset" style={{ padding: '4px 14px' }}>
          <div className="kv"><span>Memo on the resolve tx</span><span style={{ maxWidth: '72%', wordBreak: 'break-all', textAlign: 'left', fontSize: 12 }}>{e.memo}</span></div>
          <div className="kv"><span>sha256 of the Ornn response</span><span style={{ maxWidth: '72%', wordBreak: 'break-all', textAlign: 'left', fontSize: 12 }}>{e.sha256}</span></div>
          <div className="kv"><span>{e.fromChain ? 'Resolved (block time)' : 'Fetched'}</span><span>{etFull(toSecs(e.fetchedAt))}</span></div>
          <div className="kv"><span>Closed</span><span>{closeAt(e.endTs)}</span></div>
          <div className="kv"><span>Resolve tx</span><span>{short(e.sig, 6)}</span></div>
          {e.source ? <div className="kv"><span>Source</span><span style={{ maxWidth: '72%', wordBreak: 'break-all', textAlign: 'left', fontSize: 12 }}>{e.source}</span></div> : null}
        </div>
        {rev ? <div className="chip warn" style={{ height: 'auto', padding: '6px 12px', whiteSpace: 'normal' }}>{rev}. The market stays resolved on the value first published.</div> : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a className="btn btn-primary btn-sm" href={solscanTx(e.sig)} target="_blank" rel="noreferrer">Resolve tx and memo on Solscan</a>
          {e.snapshot ? <a className="btn btn-ghost btn-sm" href={snapHref(e.snapshot)} target="_blank" rel="noreferrer">Raw snapshot</a> : null}
          {e.sourcePage ? <a className="btn btn-ghost btn-sm" href={e.sourcePage} target="_blank" rel="noreferrer">Ornn page</a> : null}
          <CopyButton text={`node scripts/verify.cjs ${e.pda}`} label="Copy verify command" />
        </div>
      </div>
    </article>
  );
}

function Awaiting({ rows, total }: { rows: PendingRow[]; total: number }) {
  return (
    <div>
      {rows.map((m) => (
        <div key={m.pda} className="unit" style={{ gridTemplateColumns: 'minmax(180px, 1.4fr) minmax(150px, 1fr) auto' }}>
          <div style={{ minWidth: 0 }}>
            <div className="label">{m.gpu} · {dateLabel(m.dates)}</div>
            <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</div>
          </div>
          <div className="num" style={{ fontSize: 12 }}>{closeLabel(m.endTs)}</div>
          <span className="chip"><span className="led" />awaiting Ornn print</span>
        </div>
      ))}
      {total > rows.length ? <div className="num muted" style={{ fontSize: 12, marginTop: 10 }}>and {total - rows.length} more markets closing later</div> : null}
    </div>
  );
}

function Lag({ lag }: { lag: SettledView['lag'] }) {
  const has = lag.points.length > 0;
  return (
    <section className="panel" style={{ marginTop: 12 }}>
      <div className="panel-h">
        <div>
          <div className="label">Measured Ornn publication lag</div>
          <div style={{ fontSize: 13, marginTop: 4, color: 'var(--color-ink-2)', maxWidth: 640 }}>
            The keeper logs the first moment each dated point appears in Ornn's index. Lag is that time minus the start of the following ET day, the earliest a date's value could exist.
          </div>
        </div>
        <span className={`chip ${has ? 'live' : ''}`}>{lag.points.length} live {lag.points.length === 1 ? 'point' : 'points'}</span>
      </div>
      {has ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderBottom: '1px solid var(--color-rule)' }}>
            {([['Min', lag.min], ['Median', lag.median], ['Max', lag.max]] as const).map(([l, v]) => (
              <div key={l} style={{ padding: '14px 20px', borderLeft: l === 'Min' ? 0 : '1px solid var(--color-rule)' }}>
                <div className="label">{l}</div>
                <div className="fig" style={{ fontSize: 44, marginTop: 6 }}>{dur(v as number)}</div>
              </div>
            ))}
          </div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>GPU</th><th>Dated</th><th className="r">Value</th><th>First seen (ET)</th><th className="r">Lag</th></tr></thead>
              <tbody>
                {lag.points.map((p: LagPoint) => (
                  <tr key={p.gpu + p.date}>
                    <td><span className="chip">{p.gpu}</span></td>
                    <td className="num">{p.date}</td>
                    <td className="r num">{usd(p.value)}</td>
                    <td className="num">{etFull(Math.floor(Date.parse(p.firstSeenAt) / 1000))}</td>
                    <td className="r num">{dur(p.lagSecs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="panel-b" style={{ display: 'grid', gap: 12 }}>
          <div style={{ fontSize: 13 }}>
            The keeper's first look at Ornn set the baseline. Each new dated point it sees after that adds a lag reading here. What the baseline already shows:
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            {lag.baseline.map((b) => (
              <div key={b.gpu} className="inset" style={{ padding: 14 }}>
                <div className="label">{b.gpu} · latest dated {b.latestDate}</div>
                <div className="fig" style={{ fontSize: 44, marginTop: 6 }}>within {dur(b.upperBoundSecs)}</div>
                <div className="num" style={{ fontSize: 12, marginTop: 6, color: 'var(--color-ink-2)' }}>
                  {usd(b.latestValue)} was already published when the keeper first fetched, {etFull(Math.floor(Date.parse(b.seenAt) / 1000))}. Upper bound across {b.points} stored points.
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function SettledPage({ v }: { v: SettledView }) {
  const real = v.entries.filter((e) => !e.replay);
  const replays = v.entries.filter((e) => e.replay);
  const yes = real.filter((e) => e.outcome === 'yes').length;
  const no = real.filter((e) => e.outcome === 'no').length;
  const next = v.pending[0];
  return (
    <div className="wrap" style={{ paddingTop: 40 }}>
      <div className="label">Settlement ledger</div>
      <h1 className="h-serif" style={{ fontSize: 'clamp(44px, 7vw, 76px)', marginTop: 10, maxWidth: 900 }}>
        Every resolution, <em>with its receipt.</em>
      </h1>
      <p style={{ fontSize: 16, maxWidth: 680, margin: '16px 0 0', color: 'var(--color-ink-2)' }}>
        Each market resolves in one transaction that carries its own evidence: the Ornn value, the strike, the outcome and the sha256 of the raw response it was decided from. Open the memo on Solscan, open the snapshot, run the verify command.
      </p>

      <div className="panel" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', marginTop: 28 }}>
        <div style={{ padding: '14px 20px' }}><div className="label">Resolved</div><div className="fig" style={{ fontSize: 56, marginTop: 6 }}>{real.length}</div>{replays.length > 0 ? <div className="num" style={{ fontSize: 12, marginTop: 6, color: 'var(--color-ink-2)' }}>plus {replays.length} replay{replays.length === 1 ? '' : 's'} below</div> : null}</div>
        <div style={{ padding: '14px 20px', borderLeft: '1px solid var(--color-rule)' }}>
          <div className="label">YES / NO</div>
          <div className="fig" style={{ fontSize: 56, marginTop: 6 }}><span className="up">{yes}</span><span style={{ color: 'var(--color-ink-3)' }}> / </span><span className="down">{no}</span></div>
        </div>
        <div style={{ padding: '14px 20px', borderLeft: '1px solid var(--color-rule)' }}><div className="label">Awaiting print</div><div className="fig" style={{ fontSize: 56, marginTop: 6 }}>{v.pendingTotal}</div></div>
        <div style={{ padding: '14px 20px', borderLeft: '1px solid var(--color-rule)' }}>
          <div className="label">Next close</div>
          <div style={{ marginTop: 6 }}>{next ? <Countdown target={next.endTs} now={v.now} size={44} /> : <span className="fig" style={{ fontSize: 44 }}>None open</span>}</div>
        </div>
      </div>

      <h2 className="label" style={{ margin: '40px 0 0' }}>Resolved markets</h2>
      {real.length > 0 ? (
        real.map((e) => <Slip key={e.pda} e={e} />)
      ) : (
        <section className="panel" style={{ marginTop: 12, padding: '28px 24px', display: 'grid', gap: 12 }}>
          <div className="fig" style={{ fontSize: 34 }}>Nothing has resolved yet.</div>
          <p style={{ margin: 0, maxWidth: 640, fontSize: 15 }}>
            {next
              ? <>The first market to close is <b>{next.name}</b>, at {closeAt(next.endTs)}. It resolves as soon as Ornn publishes the value dated {isoShort(next.dates[0])}; the keeper then writes the memo and the outcome in one transaction and this page fills with that slip.</>
              : <>No open market is left to resolve. New slips appear here as each market closes.</>}
          </p>
          {next ? <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}><Countdown target={next.endTs} now={v.now} /><span className="label">until the first close</span></div> : null}
        </section>
      )}

      {v.pending.length > 0 ? (
        <>
          <h2 className="label" style={{ margin: '40px 0 12px' }}>Closing next</h2>
          <Awaiting rows={v.pending} total={v.pendingTotal} />
        </>
      ) : null}

      {replays.length > 0 ? (
        <>
          <h2 className="label" style={{ margin: '40px 0 0' }}>Replays</h2>
          {replays.map((e) => <Slip key={e.pda} e={e} />)}
        </>
      ) : null}

      <h2 className="label" style={{ margin: '40px 0 0' }}>Publication lag</h2>
      <Lag lag={v.lag} />

      <section style={{ marginTop: 40, background: 'var(--color-ink)', color: 'var(--color-paper)', borderRadius: 'var(--radius)', borderTop: '3px solid var(--color-ember)', padding: '20px 24px', display: 'grid', gap: 12 }}>
        <div className="label" style={{ color: '#cfc9b8' }}>Verify a resolution yourself</div>
        <div className="fig" style={{ fontSize: 28 }}>Recompute the memo from the snapshot.</div>
        <p style={{ margin: 0, fontSize: 14, color: '#cfc9b8', maxWidth: 720 }}>
          The script reads the committed snapshot, applies the settlement rule to the first-published values, rebuilds the memo text and compares it with the memo on the resolve transaction.
        </p>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <code className="num" style={{ background: '#2b2820', padding: '10px 14px', borderRadius: 'var(--radius)', fontSize: 14 }}>node scripts/verify.cjs &lt;marketPda&gt;</code>
          <CopyButton text="node scripts/verify.cjs " label="Copy command" primary />
        </div>
      </section>
    </div>
  );
}
