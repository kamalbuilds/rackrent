'use strict';
// Pure settlement + seed math for Rackrent. No network, no chain.
// Dates are ISO strings YYYY-MM-DD, keyed from Ornn timestamps (04:00Z = 00:00 ET of the dated day).
const { capitalPhi } = require('@pm-amm/sdk/math');

const SIGMA = { H100: 0.16, B200: 0.18 };
const GRID = { H100: 0.1, B200: 0.25 };
const GPU_PATH = { H100: 'H100%20SXM', B200: 'B200' };
const ORNN = (gpu) => 'https://data.ornn.com/api/public-index/gpu/' + GPU_PATH[gpu] + '/index-history';
const ORNN_PAGE = { H100: 'https://data.ornn.com/markets/h100-sxm', B200: 'https://data.ornn.com/markets/b200' };
const GRACE_DAYS = 7;

const DAY = 86400;
const dayNum = (iso) => Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000);
const isoOf = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const addDays = (iso, k) => isoOf(dayNum(iso) + k);
const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
// Trading closes 23:59:59 ET on the dated day: next day 05:00:00Z (EST, Dec to Feb).
const endTsOfDate = (iso) => Math.floor(Date.parse(addDays(iso, 1) + 'T05:00:00Z') / 1000);
const monthDates = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  const out = [];
  for (let d = new Date(Date.UTC(y, m - 1, 1)); d.getUTCMonth() === m - 1; d = new Date(d.getTime() + 86400000)) out.push(d.toISOString().slice(0, 10));
  return out;
};
const monthEndTs = (ym) => { const ds = monthDates(ym); return endTsOfDate(ds[ds.length - 1]); };

// history: [{timestamp, index_value}] -> Map date -> value
function byDate(history) {
  const m = new Map();
  for (const p of history) m.set(String(p.timestamp).slice(0, 10), Number(p.index_value));
  return m;
}
const latest = (map) => { const ks = [...map.keys()].sort(); const d = ks[ks.length - 1]; return { date: d, value: map.get(d) }; };
const latestBefore = (map, date) => { const ks = [...map.keys()].filter((k) => k < date).sort(); const d = ks[ks.length - 1]; return d === undefined ? null : { date: d, value: map.get(d) }; };

// rule: {kind:'daily'|'avg'|'month', gpu, dates:[iso...], strike, endTs}
// returns {ready:false, reason} | {ready:true, value, outcome:'yes'|'no', dates, used:[{date,value,fallback}]}
function settle(rule, history, nowSecs) {
  const map = history instanceof Map ? history : byDate(history);
  if (nowSecs < rule.endTs) return { ready: false, reason: 'before endTs' };
  const graceOver = nowSecs >= rule.endTs + GRACE_DAYS * DAY;
  const used = [];
  for (const d of rule.dates) {
    const v = map.get(d);
    if (rule.kind === 'month') {
      // finalized once the next day's value is published
      const fin = v !== undefined && map.has(addDays(d, 1));
      if (fin) { used.push({ date: d, value: v, fallback: false }); continue; }
    } else if (v !== undefined) { used.push({ date: d, value: v, fallback: false }); continue; }
    if (!graceOver) return { ready: false, reason: 'waiting for ' + d };
    const fb = latestBefore(map, d);
    if (!fb) return { ready: false, reason: 'no fallback for ' + d };
    used.push({ date: d, value: fb.value, fallback: true, fallbackDate: fb.date });
  }
  const value = rule.kind === 'daily' ? used[0].value : r2(used.reduce((s, u) => s + u.value, 0) / used.length);
  let outcome = value > rule.strike ? 'yes' : 'no';
  if (process.env.BREAK_SETTLE === '1') outcome = outcome === 'yes' ? 'no' : 'yes';
  return { ready: true, value, outcome, dates: rule.dates, used };
}

// Seed: p = Phi((mean - K)/sd) under a Gaussian random walk from the last published value.
function seedProb(rule, history) {
  const map = history instanceof Map ? history : byDate(history);
  const { date: d0, value: S } = latest(map);
  const sigma = SIGMA[rule.gpu];
  const K = rule.strike;
  let mean, sd;
  if (rule.kind === 'daily') {
    const h = dayNum(rule.dates[0]) - dayNum(d0);
    if (h < 1) throw new Error('date already published: ' + rule.dates[0]);
    mean = S; sd = sigma * Math.sqrt(h);
  } else {
    const known = rule.dates.filter((d) => map.has(d));
    const missing = rule.dates.filter((d) => !map.has(d)).map((d) => dayNum(d) - dayNum(d0));
    if (missing.some((o) => o < 1)) throw new Error('hole inside published range');
    const n = missing.length, k = known.length;
    const sumKnown = known.reduce((s, d) => s + map.get(d), 0);
    mean = (sumKnown + n * S) / (n + k);
    let v = 0;
    const J = Math.max(0, ...missing);
    for (let j = 1; j <= J; j++) { const c = missing.filter((o) => o >= j).length; v += c * c; }
    sd = (sigma * Math.sqrt(v)) / (n + k);
  }
  if (sd === 0) return mean > K ? 0.99 : 0.01;
  return capitalPhi((mean - K) / sd);
}
const toBps = (p) => Math.min(9900, Math.max(100, Math.round(p * 100) * 100));
const seedBps = (rule, history) => toBps(seedProb(rule, history));

// Strike rule for a daily: last value rounded to the grid, plus one step either side.
function dailyStrikes(gpu, lastValue) {
  const g = GRID[gpu];
  const c = Math.round(lastValue / g) * g;
  return [c - g, c, c + g].map((x) => Math.round(x * 100) / 100);
}
const fmtK = (k) => '$' + Number(k).toFixed(2);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (iso) => MONTHS[Number(iso.slice(5, 7)) - 1] + ' ' + Number(iso.slice(8, 10));
const dailyName = (gpu, date, k) => gpu + ' ' + dayLabel(date) + ' > ' + fmtK(k) + '/hr (Ornn)';
const weekName = (gpu, a, b, k) => gpu + ' avg ' + dayLabel(a) + '-' + Number(b.slice(8, 10)) + ' > ' + fmtK(k) + '/hr (Ornn)';
const monthName = (gpu, ym, k) => gpu + ' ' + MONTHS[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4) + ' avg > ' + fmtK(k) + '/hr';

function memoText(rule, res, sha) {
  const d = rule.kind === 'daily' ? rule.dates[0] : rule.dates[0] + '..' + rule.dates[rule.dates.length - 1];
  const fb = res.used.some((u) => u.fallback) ? ' fallback' : '';
  return 'rackrent v1 ' + rule.gpu + ' ' + d + ' v=' + res.value.toFixed(2) + ' k=' + Number(rule.strike).toFixed(2) + ' ' + res.outcome.toUpperCase() + fb + ' sha256=' + sha;
}

module.exports = { SIGMA, GRID, ORNN, ORNN_PAGE, GRACE_DAYS, dayNum, isoOf, addDays, r2, endTsOfDate, monthDates, monthEndTs, byDate, latest, latestBefore, settle, seedProb, seedBps, toBps, dailyStrikes, fmtK, dayLabel, dailyName, weekName, monthName, memoText };

if (require.main === module) {
  const assert = require('assert');
  const hist = (arr) => arr.map(([d, v]) => ({ timestamp: d + 'T04:00:00.000Z', index_value: v }));
  const H = hist([['2026-11-27', 3.07], ['2026-11-28', 3.13], ['2026-11-29', 3.2], ['2026-11-30', 3.13], ['2026-12-01', 2.87], ['2026-12-02', 2.98], ['2026-12-03', 2.92]]);
  const t = (iso) => endTsOfDate(iso);
  const rule = (o) => ({ gpu: 'H100', kind: 'daily', ...o });
  // strictly above
  assert.strictEqual(settle(rule({ dates: ['2026-12-03'], strike: 2.9, endTs: t('2026-12-03') }), H, t('2026-12-03')).outcome, 'yes');
  assert.strictEqual(settle(rule({ dates: ['2026-12-03'], strike: 2.92, endTs: t('2026-12-03') }), H, t('2026-12-03')).outcome, 'no');
  // not before endTs
  assert.strictEqual(settle(rule({ dates: ['2026-12-03'], strike: 2.9, endTs: t('2026-12-03') }), H, t('2026-12-03') - 1).ready, false);
  // missing date not ready; 7-day fallback picks latest earlier value
  const miss = rule({ dates: ['2026-12-05'], strike: 2.9, endTs: t('2026-12-05') });
  assert.strictEqual(settle(miss, H, t('2026-12-05') + 3600).ready, false);
  const fb = settle(miss, H, t('2026-12-05') + 7 * DAY);
  assert.ok(fb.ready && fb.value === 2.92 && fb.used[0].fallback);
  // week average with a missing day is not ready; mean rounds to the cent
  const wk = { gpu: 'H100', kind: 'avg', dates: ['2026-12-01', '2026-12-02', '2026-12-03'], strike: 2.9, endTs: t('2026-12-03') };
  const w = settle(wk, H, t('2026-12-03'));
  assert.ok(w.ready && w.value === 2.92 && w.outcome === 'yes'); // (2.87+2.98+2.92)/3 = 2.9233
  assert.strictEqual(settle({ ...wk, dates: [...wk.dates, '2026-12-04'], endTs: t('2026-12-04') }, H, t('2026-12-04')).ready, false);
  // monthly: a value is final only after the next day prints
  const mo = { gpu: 'H100', kind: 'month', dates: ['2026-12-01', '2026-12-02', '2026-12-03'], strike: 2.9, endTs: t('2026-12-03') };
  assert.strictEqual(settle(mo, H, t('2026-12-03')).ready, false); // 12-03 not final: 12-04 missing
  assert.ok(settle(mo, hist([...H.map((p) => [p.timestamp.slice(0, 10), p.index_value]), ['2026-12-04', 2.95]]), t('2026-12-03')).ready);
  // seed formula: H100 Dec 5 > 2.90 from S=2.92 at Dec 3 (h=2) is 5400 bps; Dec 6 and 7 and weekly
  const sb = (o) => seedBps({ gpu: 'H100', kind: 'daily', ...o }, H);
  assert.strictEqual(sb({ dates: ['2026-12-05'], strike: 2.9 }), 5400);
  assert.strictEqual(sb({ dates: ['2026-12-05'], strike: 2.8 }), 7000);
  assert.strictEqual(sb({ dates: ['2026-12-05'], strike: 3.0 }), 3600);
  assert.strictEqual(sb({ dates: ['2026-12-06'], strike: 2.9 }), 5300);
  assert.strictEqual(seedBps({ gpu: 'H100', kind: 'avg', strike: 2.9, dates: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'] }, H), 5700);
  assert.deepStrictEqual(dailyStrikes('H100', 2.92), [2.8, 2.9, 3.0]);
  assert.deepStrictEqual(dailyStrikes('B200', 8.77), [8.5, 8.75, 9.0]);
  assert.strictEqual(endTsOfDate('2026-12-05'), 1796533200);
  assert.strictEqual(monthEndTs('2026-12'), 1798779600);
  assert.strictEqual(dailyName('H100', '2026-12-05', 2.8), 'H100 Dec 5 > $2.80/hr (Ornn)');
  process.env.BREAK_SETTLE = '1';
  assert.strictEqual(settle(rule({ dates: ['2026-12-03'], strike: 2.9, endTs: t('2026-12-03') }), H, t('2026-12-03')).outcome, 'no'); // must-fail switch flips it
  delete process.env.BREAK_SETTLE;
  console.log('settle self-check OK');
}
