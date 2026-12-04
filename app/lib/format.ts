const ET = 'America/New_York';
export const usd = (x: number, d = 2) => `$${x.toFixed(d)}`;
export const pct = (p: number, d = 0) => `${(p * 100).toFixed(d)}%`;
export const cents = (p: number) => `${(p * 100).toFixed(1)}\u00a2`;
export const num = (x: number, d = 2) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const micro = (raw: number, d = 2) => num(raw / 1e6, d);

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: ET, ...opts });
// One close-time format everywhere: a market dated Dec 5 closes at 23:59:59 ET on Dec 5 (endTs is the next ET midnight).
export const closeAt = (endTs: number) => fmt({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date((endTs - 1) * 1000)).replace(/\u202f/g, ' ') + ' ET';
export const closeLabel = (endTs: number) => 'Closes ' + closeAt(endTs);
export const etDateTime = (ts: number) => fmt({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short' }).format(new Date(ts * 1000));
export const etClock = (ms: number) => fmt({ hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(ms));
export const etFull = (ts: number) => fmt({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZoneName: 'short' }).format(new Date(ts * 1000));

export function countdown(secs: number): string {
  if (secs <= 0) return '00:00:00';
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60), s = Math.floor(secs % 60);
  const p = (n: number) => String(n).padStart(2, '0');
  return d > 0 ? `${d}d ${p(h)}:${p(m)}:${p(s)}` : `${p(h)}:${p(m)}:${p(s)}`;
}
export const isoShort = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(iso + 'T00:00:00Z'));
