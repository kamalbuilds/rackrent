'use strict';
// Market catalogue plans: the same code seeds the opening board and the keeper's daily boards.
const S = require('./settle.cjs');

const MONTH_SLUG = { '01': 'january', '02': 'february', '03': 'march', '04': 'april', '05': 'may', '06': 'june', '07': 'july', '08': 'august', '09': 'september', '10': 'october', '11': 'november', '12': 'december' };
const polySlug = (ym) => 'h100-average-rental-price-in-' + MONTH_SLUG[ym.slice(5, 7)] + '-' + ym.slice(0, 4);
const polyMarketSlug = (ym, k) => polySlug(ym) + '-above-' + Number(k).toFixed(2).replace('.', 'pt');

// Polymarket mid for each strike of a monthly H100 event: {strike: yesProb}. Empty map when the event is not listed.
async function polyLadder(ym) {
  const res = await fetch('https://gamma-api.polymarket.com/events?slug=' + polySlug(ym));
  if (!res.ok) return new Map();
  const ev = (await res.json())[0];
  const out = new Map();
  for (const m of (ev && ev.markets) || []) {
    const mm = String(m.slug || '').match(/-above-(\d+)pt(\d+)$/);
    if (!mm) continue;
    out.set(Number(mm[1] + '.' + mm[2]), Number(JSON.parse(m.outcomePrices)[0]));
  }
  return out;
}

const DAILY_STRIKES = { H100: [2.8, 2.9, 3.0], B200: [8.5, 8.75, 9.0] };

function dailySpecs(gpu, dates, history, strikes) {
  const out = [];
  for (const date of dates) for (const k of strikes || DAILY_STRIKES[gpu]) {
    const rule = { gpu, kind: 'daily', dates: [date], strike: k, endTs: S.endTsOfDate(date) };
    out.push({ ...rule, name: S.dailyName(gpu, date, k), bps: S.seedBps(rule, history), deposit: 20 });
  }
  return out;
}
function weekSpecs(gpu, a, b, strikes, history) {
  const dates = []; for (let d = a; d <= b; d = S.addDays(d, 1)) dates.push(d);
  return strikes.map((k) => {
    const rule = { gpu, kind: 'avg', dates, strike: k, endTs: S.endTsOfDate(b) };
    return { ...rule, name: S.weekName(gpu, a, b, k), bps: S.seedBps(rule, history), deposit: 60 };
  });
}
// ladder: Map strike -> polymarket prob (H100 only); B200 and unlisted strikes use the model.
function monthSpecs(gpu, ym, strikes, history, ladder) {
  const dates = S.monthDates(ym);
  return strikes.map((k) => {
    const rule = { gpu, kind: 'month', dates, strike: k, endTs: S.monthEndTs(ym) };
    const pm = gpu === 'H100' && ladder && ladder.has(k) ? ladder.get(k) : null;
    return { ...rule, name: S.monthName(gpu, ym, k), bps: pm !== null ? S.toBps(pm) : S.seedBps(rule, history), seedSource: pm !== null ? 'polymarket ' + polyMarketSlug(ym, k) : 'model', deposit: 100 };
  });
}

// Group: H100 December average bucket. Leg probabilities are differences of the Polymarket ladder.
const GROUP_EDGES = [2.8, 2.9, 3.0, 3.1, 3.2];
function groupSpec(ym, ladder) {
  const P = (k) => ladder.get(k);
  for (const k of GROUP_EDGES) if (P(k) === undefined) throw new Error('polymarket ladder missing ' + k);
  const raw = [1 - P(2.8)];
  for (let i = 0; i < GROUP_EDGES.length - 1; i++) raw.push(P(GROUP_EDGES[i]) - P(GROUP_EDGES[i + 1]));
  raw.push(P(3.2));
  const bps = raw.map((p) => Math.max(100, Math.round(p * 100) * 100));
  let drift = 10000 - bps.reduce((a, b) => a + b, 0), i = 0;
  while (drift !== 0) { const j = i % bps.length; const step = drift > 0 ? 100 : -100; if (bps[j] + step >= 100) { bps[j] += step; drift -= step; } i++; }
  // The program forces every leg to be seeded at floor(10000/n); the ladder differences are kept as 'target' for the UI.
  const target = bps.slice();
  const labels = ['< $2.80', '$2.80-2.90', '$2.90-3.00', '$3.00-3.10', '$3.10-3.20', '>= $3.20'];
  const bounds = [[null, 2.8], [2.8, 2.9], [2.9, 3.0], [3.0, 3.1], [3.1, 3.2], [3.2, null]];
  return { gpu: 'H100', ym, name: 'H100 Dec 2026 avg $/hr bucket', endTs: S.monthEndTs(ym), dates: S.monthDates(ym), deposit: 40,
    legs: labels.map((l, n) => ({ name: 'H100 Dec avg ' + l, lo: bounds[n][0], hi: bounds[n][1], bps: Math.floor(10000 / labels.length), polymarketBps: target[n] })) };
}
// Bucket winner from a December average value.
const winningLeg = (value, g) => g.legs.findIndex((l) => (l.lo === null || value >= l.lo) && (l.hi === null || value < l.hi));

module.exports = { polySlug, polyMarketSlug, polyLadder, DAILY_STRIKES, dailySpecs, weekSpecs, monthSpecs, groupSpec, winningLeg };
