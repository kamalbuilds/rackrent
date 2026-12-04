'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Expiry } from '@/lib/curve';
import { dayLabel } from '@/lib/curve';
import type { OrnnPoint } from '@/lib/types';
import { countdown, etDateTime, pct, usd } from '@/lib/format';

function useTween(target: number[], ms = 750): number[] {
  const [cur, setCur] = useState(target);
  const curRef = useRef(target);
  const sig = target.join(',');
  useEffect(() => {
    const from = curRef.current;
    if (from.length !== target.length || matchMedia('(prefers-reduced-motion: reduce)').matches) { curRef.current = target; setCur(target); return; }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      const next = target.map((v, i) => from[i] + (v - from[i]) * e);
      curRef.current = next;
      setCur(next);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return cur;
}

function niceTicks(lo: number, hi: number): number[] {
  const span = hi - lo;
  const step = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5].find((s) => span / s <= 6) ?? 5;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

interface Slot { exp: Expiry; F: number; sigma: number; point: boolean; polyF: number | null }
type Hover = { t: 'slot'; i: number; poly: boolean } | { t: 'hist'; j: number } | null;

export function CurveChart({ gpu, history, expiries, todayIso, nowSecs }: { gpu: string; history: OrnnPoint[]; expiries: Expiry[]; todayIso: string; nowSecs: number }) {
  const router = useRouter();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(1100);
  const [hover, setHover] = useState<Hover>(null);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(300, Math.floor(el.clientWidth))));
    ro.observe(el);
    setW(Math.max(300, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const slots: Slot[] = useMemo(() => expiries.map((exp) => {
    if (exp.fit) return { exp, F: exp.fit.F, sigma: exp.fit.sigma, point: false, polyF: exp.poly?.F ?? null };
    const near = exp.markets.reduce((b, m) => (Math.abs((m.price as number) - 0.5) < Math.abs((b.price as number) - 0.5) ? m : b), exp.markets[0]);
    return { exp, F: near.strike, sigma: 0, point: true, polyF: exp.poly?.F ?? null };
  }), [expiries]);
  const flat = useTween(slots.flatMap((s) => [s.F, s.sigma, s.polyF ?? NaN]).map((v) => (Number.isNaN(v) ? -1 : v)));
  const tw = slots.map((s, i) => ({ F: flat[i * 3] ?? s.F, sigma: flat[i * 3 + 1] ?? s.sigma, polyF: s.polyF === null ? null : flat[i * 3 + 2] ?? s.polyF }));

  const small = w < 640;
  const H = small ? 380 : w < 1000 ? 440 : 500;
  const pad = { l: small ? 40 : 52, r: small ? 12 : 24, t: 44, b: 62 };
  const histFrac = small ? 0.46 : 0.56;
  const innerW = w - pad.l - pad.r;
  const xSplit = pad.l + innerW * histFrac;
  const d2n = (iso: string) => Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000);
  const d0 = history.length ? d2n(history[0].date) : 0;
  const dT = Math.max(d2n(todayIso), history.length ? d2n(history[history.length - 1].date) + 1 : 1);
  const xOf = (iso: string) => pad.l + ((d2n(iso) - d0) / Math.max(dT - d0, 1)) * (xSplit - 10 - pad.l);
  const fA = xSplit + (small ? 22 : 40), fB = w - pad.r - (small ? 14 : 28);
  const slotX = (i: number) => fA + ((i + 0.5) / Math.max(slots.length, 1)) * (fB - fA);

  const vals: number[] = history.map((p) => p.value);
  slots.forEach((s) => { vals.push(s.F); if (s.sigma) vals.push(s.F - s.sigma, s.F + s.sigma); if (s.polyF) vals.push(s.polyF); });
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  const padV = (hi - lo) * 0.1 || 0.2;
  lo -= padV; hi += padV;
  const yOf = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const clampY = (y: number) => Math.max(pad.t, Math.min(H - pad.b, y));
  const ticks = niceTicks(lo, hi);
  const slotW = (fB - fA) / Math.max(slots.length, 1);
  const roomy = slotW >= 64;

  const last = history[history.length - 1];
  const histPath = history.map((p, i) => `${i ? 'L' : 'M'}${xOf(p.date).toFixed(1)} ${yOf(p.value).toFixed(1)}`).join('');
  const lastX = last ? xOf(last.date) : pad.l;
  const lastY = last ? yOf(last.value) : 0;
  const curvePts = tw.map((t, i) => `${slotX(i).toFixed(1)},${yOf(t.F).toFixed(1)}`);

  const go = (s: Slot) => router.push(`/m/${s.exp.atm.pda}`);
  const hovSlot = hover?.t === 'slot' ? slots[hover.i] : null;
  const hovHist = hover?.t === 'hist' ? history[hover.j] : null;
  const onHistMove = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left + pad.l;
    let best = 0, bd = Infinity;
    history.forEach((p, j) => { const d = Math.abs(xOf(p.date) - x); if (d < bd) { bd = d; best = j; } });
    setHover({ t: 'hist', j: best });
  };

  const tipPos = (x: number, y: number) => ({ left: Math.min(Math.max(x, 110), w - 110), top: Math.max(y - 12, 8) });

  return (
    <div ref={wrapRef} style={{ position: 'relative', width: '100%' }}>
      <svg width={w} height={H} role="img" aria-label={`${gpu} rent: Ornn 90 day history and the forward curve implied by Rackrent markets`} style={{ display: 'block', overflow: 'visible' }} onPointerLeave={() => setHover(null)}>
        {/* forward region: one rack slot per expiry */}
        <rect x={xSplit} y={pad.t - 14} width={w - pad.r - xSplit} height={H - pad.t - pad.b + 14} className="fill-panel" />
        {slots.map((_, i) => i % 2 === 0 && <rect key={i} x={slotX(i) - (fB - fA) / slots.length / 2} y={pad.t - 14} width={(fB - fA) / slots.length} height={H - pad.t - pad.b + 14} className="fill-panel-2" opacity={0.55} />)}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={yOf(t)} y2={yOf(t)} className="stroke-rule" strokeWidth={1} />
            <text x={pad.l - 8} y={yOf(t) + 4} textAnchor="end" className="fill-ink-3 font-mono" fontSize={11}>{usd(t, 2)}</text>
          </g>
        ))}
        <line x1={xSplit} x2={xSplit} y1={pad.t - 14} y2={H - pad.b} className="stroke-ink" strokeWidth={1} />
        <text x={xSplit - 8} y={pad.t - 22} textAnchor="end" className="fill-ink-3 font-mono" fontSize={11} letterSpacing="0.08em">ORNN INDEX, 90 DAYS</text>
        <text x={xSplit + 8} y={pad.t - 22} className="fill-ember-ink font-mono" fontSize={11} letterSpacing="0.08em">RACKRENT FORWARD</text>

        {/* history */}
        {history.length > 0 && <path d={histPath} fill="none" className="stroke-ink" strokeWidth={1.6} strokeLinejoin="round" />}
        {history.map((p) => <circle key={p.date} cx={xOf(p.date)} cy={yOf(p.value)} r={1.7} className="fill-ink" />)}
        {(small ? [0, history.length - 1] : [0, Math.floor(history.length / 2), history.length - 1]).filter((j, k, a) => history[j] && a.indexOf(j) === k).map((j) => (
          <text key={j} x={xOf(history[j].date)} y={H - pad.b + 18} textAnchor={j === 0 ? 'start' : j === history.length - 1 ? 'end' : 'middle'} className="fill-ink-3 font-mono" fontSize={11}>{dayLabel(history[j].date)}</text>
        ))}
        <rect x={pad.l} y={pad.t - 14} width={Math.max(xSplit - pad.l, 0)} height={H - pad.t - pad.b + 14} fill="transparent" onPointerMove={onHistMove} />

        {last && (
          <g pointerEvents="none">
            <line x1={lastX} x2={fB + 18} y1={lastY} y2={lastY} className="stroke-ink-3" strokeWidth={1} strokeDasharray="2 4" />
            <circle cx={lastX} cy={lastY} r={5} className="fill-ink stroke-paper" strokeWidth={2} />
            <text x={lastX - 10} y={lastY + 22} textAnchor="end" className="fill-ink font-mono" fontSize={12} fontWeight={600} stroke="var(--color-panel)" strokeWidth={4} paintOrder="stroke">{usd(last.value)}</text>
            {!small && <text x={fB + 16} y={lastY - 6} textAnchor="end" className="fill-ink-3 font-mono" fontSize={11}>spot {dayLabel(last.date)}</text>}
          </g>
        )}
        {hovHist && (
          <g pointerEvents="none">
            <line x1={xOf(hovHist.date)} x2={xOf(hovHist.date)} y1={pad.t - 14} y2={H - pad.b} className="stroke-ink-3" strokeWidth={1} />
            <circle cx={xOf(hovHist.date)} cy={yOf(hovHist.value)} r={4} className="fill-ink stroke-paper" strokeWidth={2} />
          </g>
        )}

        {/* forward curve */}
        {slots.length > 0 && last && <polyline points={`${lastX.toFixed(1)},${lastY.toFixed(1)} ${curvePts.join(' ')}`} fill="none" className="stroke-ember" strokeWidth={1.5} strokeDasharray="5 4" pointerEvents="none" />}
        {slots.map((s, i) => {
          const x = slotX(i), t = tw[i];
          const y = yOf(t.F);
          const secs = s.exp.endTs - nowSecs;
          return (
            <g key={s.exp.key}>
              {!s.point && t.sigma > 0 && (
                <g pointerEvents="none">
                  <rect x={x - 5} width={10} y={clampY(yOf(t.F + t.sigma))} height={Math.max(clampY(yOf(t.F - t.sigma)) - clampY(yOf(t.F + t.sigma)), 1)} className="fill-ember" opacity={0.2} />
                  <line x1={x - 8} x2={x + 8} y1={clampY(yOf(t.F + t.sigma))} y2={clampY(yOf(t.F + t.sigma))} className="stroke-ember" strokeWidth={1.5} />
                  <line x1={x - 8} x2={x + 8} y1={clampY(yOf(t.F - t.sigma))} y2={clampY(yOf(t.F - t.sigma))} className="stroke-ember" strokeWidth={1.5} />
                </g>
              )}
              {t.polyF !== null && (
                <g role="link" tabIndex={0} aria-label={`Polymarket implied ${usd(t.polyF)}`} onPointerEnter={() => setHover({ t: 'slot', i, poly: true })} style={{ cursor: 'default' }}>
                  <circle cx={x + 16} cy={yOf(t.polyF)} r={6.5} fill="var(--color-paper)" className="stroke-ink" strokeWidth={2} />
                </g>
              )}
              <g role="link" tabIndex={0} aria-label={`${s.exp.label}: implied ${usd(s.F)} per hour. Open market`} style={{ cursor: 'pointer' }}
                onClick={() => go(s)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') go(s); }}
                onPointerEnter={() => setHover({ t: 'slot', i, poly: false })} onFocus={() => setHover({ t: 'slot', i, poly: false })} onBlur={() => setHover(null)}>
                <circle cx={x} cy={y} r={20} fill="transparent" />
                {s.point ? <rect x={x - 6} y={y - 6} width={12} height={12} transform={`rotate(45 ${x} ${y})`} className="fill-ember stroke-paper" strokeWidth={2} /> : <circle cx={x} cy={y} r={8} className="fill-ember stroke-paper" strokeWidth={2.5} />}
                {roomy && <text x={x} y={y - 16} textAnchor="middle" className="fill-ember-ink font-mono" fontSize={12} fontWeight={600} pointerEvents="none" stroke="var(--color-panel)" strokeWidth={4} paintOrder="stroke">{s.point ? `${usd(s.F)} \u00b7 P ${pct(s.exp.markets.find((m) => m.strike === s.F)?.price ?? 0)}` : usd(t.F)}</text>}
              </g>
              <text x={x} y={H - pad.b + 18} textAnchor="middle" className="fill-ink font-mono" fontSize={small ? 10 : 12} fontWeight={600}>{s.exp.label}</text>
              {roomy && <text x={x} y={H - pad.b + 33} textAnchor="middle" className="fill-ink-3 font-mono" fontSize={10}>{secs > 86400 ? `${Math.floor(secs / 86400)}d left` : `${countdown(secs).slice(0, 5)} left`}</text>}
            </g>
          );
        })}
        {slots.length === 0 && <text x={(xSplit + w - pad.r) / 2} y={(H - pad.b + pad.t) / 2} textAnchor="middle" className="fill-ink-3 font-sans" fontSize={14}>No open expiries for {gpu}. Settled boards are on the Settled page.</text>}
      </svg>

      <div className="num" style={{ display: 'flex', gap: 22, flexWrap: 'wrap', fontSize: 11, color: 'var(--color-ink-2)', marginTop: 6, alignItems: 'center' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><svg width="22" height="10"><line x1="0" x2="22" y1="5" y2="5" className="stroke-ink" strokeWidth="1.6" /></svg>Ornn index</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><svg width="14" height="14"><circle cx="7" cy="7" r="6" className="fill-ember" /></svg>Rackrent implied forward, band = one sigma of the fit</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><svg width="14" height="14"><circle cx="7" cy="7" r="5.5" fill="var(--color-paper)" className="stroke-ink" strokeWidth="2" /></svg>Polymarket implied</span>
      </div>

      {hovSlot && hover?.t === 'slot' && (
        <div className="panel" style={{ position: 'absolute', transform: 'translate(-50%, -100%)', pointerEvents: 'none', padding: '10px 12px', minWidth: 210, zIndex: 5, background: 'var(--color-ink)', color: 'var(--color-paper)', border: 0, ...tipPos(slotX(hover.i), yOf(hover.poly && tw[hover.i].polyF !== null ? (tw[hover.i].polyF as number) : tw[hover.i].F) - 10) }}>
          <div className="label" style={{ color: '#cfc9b8' }}>{hovSlot.exp.label} &middot; {hover.poly ? 'Polymarket' : 'Rackrent'}</div>
          <div className="fig" style={{ fontSize: 30, margin: '4px 0' }}>{usd(hover.poly && hovSlot.polyF !== null ? hovSlot.polyF : hovSlot.F)}<span className="num" style={{ fontSize: 12, color: '#cfc9b8' }}> /hr</span></div>
          {!hover.poly && !hovSlot.point && <div className="num" style={{ fontSize: 11, color: '#cfc9b8' }}>one-sigma {usd(hovSlot.sigma)} &middot; fit on {hovSlot.exp.fit?.n} strikes</div>}
          {!hover.poly && <div className="num" style={{ fontSize: 11, color: '#cfc9b8' }}>closes {etDateTime(hovSlot.exp.endTs)}</div>}
          {!hover.poly && <div className="num" style={{ fontSize: 11, color: 'var(--color-ember)', marginTop: 6 }}>Click to trade the {usd(hovSlot.exp.atm.strike)} strike</div>}
        </div>
      )}
      {hovHist && hover?.t === 'hist' && (
        <div className="panel" style={{ position: 'absolute', transform: 'translate(-50%, -100%)', pointerEvents: 'none', padding: '8px 10px', zIndex: 5, background: 'var(--color-ink)', color: 'var(--color-paper)', border: 0, ...tipPos(xOf(hovHist.date), yOf(hovHist.value)) }}>
          <div className="label" style={{ color: '#cfc9b8' }}>{dayLabel(hovHist.date)} print</div>
          <div className="fig" style={{ fontSize: 26 }}>{usd(hovHist.value)}</div>
        </div>
      )}
    </div>
  );
}
