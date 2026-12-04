'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Expiry } from '@/lib/curve';
import { dayLabel } from '@/lib/curve';
import type { OrnnPoint } from '@/lib/types';
import { usd } from '@/lib/format';

// The question drawn: Ornn's recent prints against this market's strike (or bucket edges), with the live implied forward at the right.
export function MarketChart({ history, lines, counted, expiry, label }: { history: OrnnPoint[]; lines: { v: number; label: string }[]; counted: string[]; expiry: Expiry | null; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.floor(el.clientWidth))));
    ro.observe(el);
    setW(Math.max(280, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);
  const pts = history.slice(-35);
  const H = w < 520 ? 240 : 280;
  const pad = { l: 46, r: 16, t: 20, b: 34 };
  const xr = w - pad.r - 70;
  const xAt = (i: number) => pad.l + (i / Math.max(pts.length - 1, 1)) * (xr - pad.l);
  const fx = w - pad.r - 30;
  const vals = [...pts.map((p) => p.value), ...lines.map((l) => l.v)];
  if (expiry?.fit) vals.push(expiry.fit.F - expiry.fit.sigma, expiry.fit.F + expiry.fit.sigma);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const padV = (hi - lo) * 0.12 || 0.2;
  lo -= padV; hi += padV;
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const step = [0.05, 0.1, 0.25, 0.5, 1, 2].find((s) => (hi - lo) / s <= 5) ?? 2;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(Math.round(v * 100) / 100);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${xAt(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join('');
  const countedIdx = pts.map((p, i) => (counted.includes(p.date) ? i : -1)).filter((i) => i >= 0);
  const last = pts[pts.length - 1];
  const f = expiry?.fit;
  return (
    <div ref={ref} style={{ width: '100%' }}>
      <svg width={w} height={H} role="img" aria-label={label} style={{ display: 'block', overflow: 'visible' }}>
        {countedIdx.length > 0 && <rect x={xAt(countedIdx[0]) - 4} width={xAt(countedIdx[countedIdx.length - 1]) - xAt(countedIdx[0]) + 8} y={pad.t - 6} height={H - pad.t - pad.b + 6} className="fill-panel-2" />}
        {ticks.map((t) => (
          <g key={t}><line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} className="stroke-rule" /><text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="fill-ink-3 font-mono" fontSize={11}>{usd(t)}</text></g>
        ))}
        <line x1={xr + 20} x2={xr + 20} y1={pad.t - 6} y2={H - pad.b} className="stroke-ink" />
        <path d={path} fill="none" className="stroke-ink" strokeWidth={1.6} strokeLinejoin="round" />
        {pts.map((p, i) => <circle key={p.date} cx={xAt(i)} cy={y(p.value)} r={counted.includes(p.date) ? 3 : 1.8} className="fill-ink" />)}
        {lines.map((l) => (
          <g key={l.label}><line x1={pad.l} x2={w - pad.r} y1={y(l.v)} y2={y(l.v)} className="stroke-ember" strokeWidth={1.5} strokeDasharray="6 4" />
            <text x={pad.l + 4} y={y(l.v) - 6} className="fill-ember-ink font-mono" fontSize={11} fontWeight={600}>{l.label}</text></g>
        ))}
        {last && <g><circle cx={xAt(pts.length - 1)} cy={y(last.value)} r={5} className="fill-ink stroke-paper" strokeWidth={2} /><text x={xAt(pts.length - 1) - 10} y={y(last.value) - 12} textAnchor="end" className="fill-ink font-mono" fontSize={12} fontWeight={600} stroke="var(--color-panel)" strokeWidth={4} paintOrder="stroke">{usd(last.value)}</text></g>}
        {f && (
          <g>
            <rect x={fx - 5} width={10} y={y(f.F + f.sigma)} height={Math.max(y(f.F - f.sigma) - y(f.F + f.sigma), 1)} className="fill-ember" opacity={0.2} />
            <line x1={fx - 8} x2={fx + 8} y1={y(f.F + f.sigma)} y2={y(f.F + f.sigma)} className="stroke-ember" strokeWidth={1.5} />
            <line x1={fx - 8} x2={fx + 8} y1={y(f.F - f.sigma)} y2={y(f.F - f.sigma)} className="stroke-ember" strokeWidth={1.5} />
            <circle cx={fx} cy={y(f.F)} r={7} className="fill-ember stroke-paper" strokeWidth={2.5} />
            <text x={fx} y={H - pad.b + 18} textAnchor="middle" className="fill-ember-ink font-mono" fontSize={11} fontWeight={600}>{usd(f.F)}</text>
            <text x={fx} y={H - pad.b + 31} textAnchor="middle" className="fill-ink-3 font-mono" fontSize={10}>implied</text>
          </g>
        )}
        {[0, Math.floor(pts.length / 2), pts.length - 1].filter((j, k, a) => pts[j] && a.indexOf(j) === k).map((j) => (
          <text key={j} x={xAt(j)} y={H - pad.b + 18} textAnchor={j === 0 ? 'start' : j === pts.length - 1 ? 'end' : 'middle'} className="fill-ink-3 font-mono" fontSize={11}>{dayLabel(pts[j].date)}</text>
        ))}
      </svg>
    </div>
  );
}
