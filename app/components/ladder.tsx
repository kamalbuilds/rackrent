'use client';
import Link from 'next/link';
import type { LiveMarket } from '@/lib/types';
import { usd } from '@/lib/format';

export function Ladder({ markets, activePda }: { markets: LiveMarket[]; activePda?: string }) {
  const rows = [...markets].sort((a, b) => b.strike - a.strike);
  return (
    <div role="list">
      {rows.map((m) => {
        const p = m.price ?? 0;
        return (
          <Link key={m.pda} href={`/m/${m.pda}`} role="listitem" className={`unit${m.pda === activePda ? ' here' : ''}`} aria-label={`${m.name}, YES ${(p * 100).toFixed(0)} cents`}>
            <div>
              <div className="fig" style={{ fontSize: 28 }}>&gt; {usd(m.strike)}</div>
              <div className="label" style={{ marginTop: 3 }}>{m.kind === 'daily' ? 'per hour' : 'avg per hour'}</div>
            </div>
            <div className="bar" aria-hidden><i style={{ width: `${(p * 100).toFixed(1)}%` }} /><b style={{ left: '50%' }} /></div>
            <div style={{ textAlign: 'right' }}>
              <div className="num" style={{ fontSize: 20, fontWeight: 600 }}>{(p * 100).toFixed(1)}&cent;</div>
              <div className="label">YES</div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
