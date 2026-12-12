// GR Power: reads data.json / history.json (made by `python -m entsoe_tp dashboard`) and shows them.
// All data is UTC; it is shown in Athens time or UTC (Settings).

import { axisNumber, columnChart, h, segmentedBar, sparkline, timeChart } from './charts.js';
import { DAY, HOUR, addDays, dayKey, fmtDay, fmtDayHour, fmtHour, fmtMonth, local, monthKey, relativeDay, startOfDay } from './time.js';

const ZONES = [
  { code: 'GR', name: 'Greece', short: 'GR', color: 'var(--c-blue)' },
  { code: 'BG', name: 'Bulgaria', short: 'BG', color: 'var(--c-orange)' },
  { code: 'IT_SOUTH', name: 'Italy South', short: 'IT-South', color: 'var(--c-aqua)' },
  { code: 'AL', name: 'Albania', short: 'AL', color: 'var(--c-yellow)' },
  { code: 'MK', name: 'North Macedonia', short: 'MK', color: 'var(--c-magenta)' },
];
const AREAS = [
  { code: 'GR', name: 'Greece' }, { code: 'BG', name: 'Bulgaria' }, { code: 'IT_SOUTH', name: 'Italy South' },
  { code: 'IT', name: 'Italy' }, { code: 'AL', name: 'Albania' }, { code: 'MK', name: 'North Macedonia' },
  { code: 'TR', name: 'Türkiye' },
];
// Greece's neighbours, with their place on the border diagram.
const BORDERS = [
  { code: 'IT_SOUTH', name: 'Italy South', short: 'IT', x: 42, y: 150 },
  { code: 'AL', name: 'Albania', short: 'AL', x: 78, y: 52 },
  { code: 'MK', name: 'North Macedonia', short: 'MK', x: 170, y: 26 },
  { code: 'BG', name: 'Bulgaria', short: 'BG', x: 268, y: 40 },
  { code: 'TR', name: 'Türkiye', short: 'TR', x: 304, y: 132 },
];
// Production types folded into eight groups. Stack order (bottom first) and colors were checked for
// colour-blind separation of neighbouring layers in light and dark mode.
const FUELS = [
  { key: 'nuclear', name: 'Nuclear', color: 'var(--c-red)', psr: ['B14'] },
  { key: 'coal', name: 'Lignite & coal', color: 'var(--c-violet)', psr: ['B02', 'B03', 'B05'] },
  { key: 'gas', name: 'Gas', color: 'var(--c-orange)', psr: ['B04'] },
  { key: 'hydro', name: 'Hydro', color: 'var(--c-blue)', psr: ['B10', 'B11', 'B12'] },
  { key: 'wind', name: 'Wind', color: 'var(--c-aqua)', psr: ['B18', 'B19'] },
  { key: 'solar', name: 'Solar', color: 'var(--c-yellow)', psr: ['B16'], dark: true },
  { key: 'other', name: 'Oil & other', color: 'var(--c-magenta)', psr: null },
  { key: 'storage', name: 'Storage', color: 'var(--c-green)', psr: ['B25'] },
];
const KNOWN_PSR = new Set(FUELS.flatMap((f) => f.psr || []));
const RENEWABLE = new Set(['B01', 'B09', 'B11', 'B12', 'B13', 'B15', 'B16', 'B18', 'B19']);
const TITLES = { now: 'Now', prices: 'Prices', power: 'Power', flows: 'Flows' };
const STALE_HOURS = 15; // two downloads a day; older than this means one was missed

// ---------------------------------------------------------------- state

const saved = (k, fallback) => { try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

const state = {
  tab: saved('tab', 'now'),
  tz: saved('tz', 'Europe/Athens'),
  theme: saved('theme', 'auto'),
  priceRange: saved('priceRange', '3d'),
  priceZones: new Set(JSON.parse(saved('priceZones', '["GR","BG","IT_SOUTH"]'))),
  powerArea: saved('powerArea', 'GR'),
  powerRange: saved('powerRange', '3d'),
  flowRange: saved('flowRange', '3d'),
  data: null,
  history: null,
  fetchedAt: 0,
  offline: false,
};
if (!TITLES[state.tab]) state.tab = 'now';

let T0 = 0;      // first hour of data.json
let N = 0;       // hours in data.json
const idx = (ms) => Math.floor((ms - T0) / HOUR);
const timeAt = (i) => T0 + i * HOUR;

// ---------------------------------------------------------------- formatting

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const minus = (v, s) => (v < 0 ? '−' + s : s);
const fmtPrice = (v) => (v == null ? '–' : minus(v, '€' + nf2.format(Math.abs(v))));
const fmtMW = (v) => (v == null ? '–' : minus(v, nf0.format(Math.abs(v)) + ' MW'));
const pct = (x) => (x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);
const fmtGWh = (v) => (v == null ? '–' : nf1.format(v));
const tzName = () => (state.tz === 'UTC' ? 'UTC' : 'Athens time');
// "16:42" today, "yesterday 16:42", or "Tue 9 Dec 16:42".
const when = (ms) => {
  const r = relativeDay(ms, Date.now(), state.tz);
  const day = r === 'Today' ? '' : r === 'Yesterday' || r === 'Tomorrow' ? r.toLowerCase() + ' ' : r + ' ';
  return day + fmtHour(ms, state.tz);
};

// ---------------------------------------------------------------- data helpers

const range = (i0, i1) => Array.from({ length: Math.max(0, i1 - i0) }, (_, k) => i0 + k);
const slice = (arr, i0, i1) => range(i0, i1).map((i) => (arr && i >= 0 && i < arr.length ? arr[i] : null));
const sumOrNull = (vals) => { let s = null; for (const v of vals) if (v != null) s = (s ?? 0) + v; return s; };
const mean = (vals) => { const v = vals.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const lastIndex = (arr, upto) => { for (let i = Math.min(upto, (arr?.length ?? 0) - 1); i >= 0; i--) if (arr[i] != null) return i; return -1; };

// Hour window [i0, i1) for a range preset, in local days: yesterday..tomorrow, the last week, or everything.
function hourWindow(preset) {
  const now = Date.now();
  const back = { '3d': -1, '7d': -5, '14d': -13 }[preset] ?? -1;
  const i0 = Math.max(0, idx(addDays(now, back, state.tz)));
  const i1 = Math.min(N, idx(addDays(now, 2, state.tz)));
  return { i0, i1, minEnd: Math.min(N, idx(addDays(now, 1, state.tz))) };
}
// Cut off the empty tail (e.g. tomorrow before its prices are out), but keep at least up to `minEnd`.
function trimEnd(i0, i1, minEnd, arrays) {
  let last = -1;
  for (const a of arrays) last = Math.max(last, lastIndex(a, i1 - 1));
  return Math.max(minEnd, Math.min(i1, last + 1), i0 + 2);
}

function fuelGroups(area) {
  const gen = state.data.generation?.[area]?.gen || {};
  const out = [];
  for (const f of FUELS) {
    const keys = Object.keys(gen).filter((k) => (f.psr ? f.psr.includes(k) : !KNOWN_PSR.has(k)));
    if (!keys.length) continue;
    const values = new Array(N).fill(null);
    for (let i = 0; i < N; i++) values[i] = sumOrNull(keys.map((k) => gen[k][i]));
    out.push({ ...f, values, keys });
  }
  return out;
}

// Latest hour at which (nearly) every production type of the area has reported.
function lastGenIndex(area, upto) {
  const gen = state.data.generation?.[area]?.gen;
  if (!gen) return -1;
  const keys = Object.keys(gen);
  const from = Math.max(0, upto - 96);
  const counts = {};
  let target = 0;
  for (let i = from; i <= upto; i++) {
    counts[i] = keys.reduce((a, k) => a + (gen[k][i] != null ? 1 : 0), 0);
    target = Math.max(target, counts[i]);
  }
  if (!target) return -1;
  const need = target >= 6 ? target - 1 : target;
  for (let i = upto; i >= from; i--) if (counts[i] >= need) return i;
  return -1;
}

function totalGen(area, i) {
  const gen = state.data.generation?.[area]?.gen || {};
  return sumOrNull(Object.values(gen).map((a) => a[i]));
}
function renewableShare(area, i) {
  const gen = state.data.generation?.[area]?.gen || {};
  const total = totalGen(area, i);
  if (!total) return null;
  const ren = sumOrNull(Object.entries(gen).filter(([k]) => RENEWABLE.has(k)).map(([, a]) => a[i])) ?? 0;
  return ren / total;
}

function borderSeries(code, measure) {
  const b = state.data.flows?.[code]?.[measure];
  if (!b) return null;
  const out = new Array(N).fill(null);
  for (let i = 0; i < N; i++) {
    const o = b.out?.[i], n = b.in?.[i];
    out[i] = o == null && n == null ? null : (o ?? 0) - (n ?? 0);
  }
  return out;
}
// Latest hour with physical flows on (nearly) every border.
function lastFlowIndex(upto) {
  const lasts = BORDERS.map((b) => lastIndex(borderSeries(b.code, 'physical'), upto)).filter((i) => i >= 0);
  if (!lasts.length) return -1;
  const newest = Math.max(...lasts);
  return Math.min(...lasts.filter((i) => newest - i <= 24));
}
function netImport(i) {
  let total = null;
  for (const b of BORDERS) {
    const v = borderSeries(b.code, 'physical')?.[i];
    if (v != null) total = (total ?? 0) - v;
  }
  return total;
}

// ---------------------------------------------------------------- loading

async function fetchJson(name) {
  const r = await fetch(name, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return r.json();
}

async function loadData() {
  document.getElementById('view').classList.add('loading');
  try {
    const data = await fetchJson('data.json');
    state.data = data;
    state.history = null;
    T0 = Date.parse(data.start);
    N = data.hours;
    state.fetchedAt = Date.now();
    state.offline = false;
  } catch (err) {
    state.offline = true;
    console.warn(err);
  }
  document.getElementById('view').classList.remove('loading');
  render();
}

async function ensureHistory() {
  if (state.history) return state.history;
  state.history = await fetchJson('history.json');
  return state.history;
}

// ---------------------------------------------------------------- shell

const view = document.getElementById('view');

function setTab(tab) {
  state.tab = tab;
  save('tab', tab);
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  render();
  window.scrollTo({ top: 0 });
}

// The last download's result; a run still "running" 4 hours after it started crashed without saying so.
function runState(run) {
  if (!run) return null;
  if (run.status === 'running' && Date.now() - Date.parse(run.started_at) > 4 * HOUR) return 'unfinished';
  return run.status;
}

function statusInfo() {
  const d = state.data;
  if (!d) return { state: 'error', text: state.offline ? 'Offline' : 'Loading…' };
  const made = Date.parse(d.generated_at);
  const age = (Date.now() - made) / HOUR;
  const rs = runState(d.last_run);
  const st = age > STALE_HOURS || rs === 'failed' || rs === 'unfinished' ? 'stale' : 'ok';
  return { state: st, text: `Updated ${when(made)}` };
}

function renderChrome() {
  const st = statusInfo();
  const btn = document.getElementById('status');
  btn.dataset.state = st.state;
  document.getElementById('status-text').textContent = st.text;
  document.getElementById('title').textContent = TITLES[state.tab];
  const area = state.tab === 'power' ? AREAS.find((a) => a.code === state.powerArea)?.name : 'Greece';
  document.getElementById('subtitle').textContent = `${area} · ${fmtDay(Date.now(), state.tz)} · ${tzName()}`;

  const banner = document.getElementById('banner');
  const msgs = [];
  if (state.offline && state.data) msgs.push('No connection. Showing the data loaded earlier.');
  else if (state.offline) msgs.push('Could not load the data. Check the connection and pull the app back up to try again.');
  if (state.data) {
    const age = (Date.now() - Date.parse(state.data.generated_at)) / HOUR;
    const rs = runState(state.data.last_run);
    const started = state.data.last_run ? when(Date.parse(state.data.last_run.started_at)) : '';
    if (age > STALE_HOURS) msgs.push(`The data is ${Math.round(age)} hours old: the last scheduled download may not have run.`);
    else if (rs === 'unfinished') msgs.push(`The last download (started ${started}) did not finish, so some recent values are missing. The next download fills them in.`);
    else if (rs === 'failed') msgs.push(`The last download (started ${started}) failed, so some recent values are missing. The next download fills them in.`);
    else if (rs === 'completed_with_errors') msgs.push('The last download had some errors; a few values may be missing.');
    else if (rs === 'running') msgs.push('A download was running when this data was made; the next update includes its results.');
  }
  banner.hidden = !msgs.length;
  banner.replaceChildren(...(msgs.length ? [infoIcon(), h('div', { text: msgs.join(' ') })] : []));
}

function infoIcon() {
  const span = h('span', { class: 'icon' });
  span.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>';
  return span;
}

function render() {
  renderChrome();
  if (!state.data) {
    view.replaceChildren(h('div', { class: 'empty', text: state.offline ? 'No data available yet.' : 'Loading…' }));
    return;
  }
  const build = { now: nowView, prices: pricesView, power: powerView, flows: flowsView }[state.tab];
  try {
    view.replaceChildren(...build());
  } catch (err) {
    console.error(err);
    view.replaceChildren(h('div', { class: 'empty', text: `Something went wrong drawing this page: ${err.message}` }));
  }
}

// ---------------------------------------------------------------- small UI pieces

function segControl(options, value, onChange, label) {
  return h('div', { class: 'seg-control', role: 'group', 'aria-label': label },
    options.map(([v, text]) => h('button', {
      type: 'button', 'aria-pressed': String(v === value), text,
      onclick: () => { if (v !== value) onChange(v); },
    })));
}

function card(title, sub, ...body) {
  return h('section', { class: 'card' },
    typeof title === 'string' ? h('h2', { text: title }) : title,
    sub ? h('p', { class: 'sub', text: sub }) : null,
    ...body);
}

function legend(items) {
  return h('div', { class: 'legend' }, items.map((it) => {
    const k = h('span', { class: `key key-${it.shape || 'line'}${it.dash ? ' key-dash' : ''}` });
    k.style.setProperty('--k', it.color);
    return h('span', {}, k, it.name);
  }));
}

function tableView(summary, head, rows) {
  return h('details', { class: 'table-view' },
    h('summary', { text: summary }),
    h('div', { class: 'table-wrap' },
      h('table', {},
        h('thead', {}, h('tr', {}, head.map((c) => h('th', { text: c })))),
        h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', { text: c }))))))));
}

function tile({ label, value, unit, detail, spark, sparkColor, tab }) {
  return h('button', { type: 'button', class: 'tile', onclick: tab ? () => setTab(tab) : null },
    h('span', { class: 'label', text: label }),
    h('span', { class: 'value' }, value, unit ? h('small', { text: unit }) : null),
    h('span', { class: 'detail' }, detail || ''),
    spark ? sparkline(spark, { color: sparkColor || 'var(--accent)' }) : null);
}

// Days (local) that overlap [i0, i1), each with its hour indexes.
function daysIn(i0, i1) {
  const days = [];
  let cur = null;
  for (let i = i0; i < i1; i++) {
    const k = dayKey(timeAt(i), state.tz);
    if (!cur || cur.key !== k) { cur = { key: k, t: startOfDay(timeAt(i), state.tz), hours: [] }; days.push(cur); }
    cur.hours.push(i);
  }
  return days;
}

// Index of local midnight on or before hour `i` of a series starting at `t0`.
function startOfDayIndex(i, t0) {
  return Math.max(0, Math.floor((startOfDay(t0 + i * HOUR, state.tz) - t0) / HOUR));
}

// ---------------------------------------------------------------- Now

function nowView() {
  const d = state.data;
  const now = Date.now();
  const iNow = idx(now);
  const out = [];

  // Hero: Greek day-ahead price this hour, with today and tomorrow as columns.
  const gr = d.prices?.GR;
  const today = idx(startOfDay(now, state.tz));
  const tomorrow = idx(addDays(now, 1, state.tz));
  const dayAfter = Math.min(N, idx(addDays(now, 2, state.tz)));
  const todayVals = slice(gr, today, tomorrow);
  const tomorrowVals = slice(gr, tomorrow, dayAfter);
  const hasTomorrow = tomorrowVals.some((v) => v != null);
  const stats = (vals, i0) => {
    const v = vals.map((x, k) => [x, i0 + k]).filter(([x]) => x != null);
    if (!v.length) return null;
    const lo = v.reduce((a, b) => (b[0] < a[0] ? b : a)), hi = v.reduce((a, b) => (b[0] > a[0] ? b : a));
    return { avg: mean(vals), lo, hi };
  };
  const todayCount = todayVals.filter((v) => v != null).length;
  const st = todayCount >= 20 ? stats(todayVals, today) : null;
  const stT = tomorrowVals.filter((v) => v != null).length >= 20 ? stats(tomorrowVals, tomorrow) : null;
  // This hour's price, or the latest one in the data when this hour's is missing (e.g. a download failed).
  let iPrice = iNow;
  if (gr?.[iNow] == null) {
    const j = lastIndex(gr, iNow);
    if (j >= 0 && iNow - j <= 48) iPrice = j;
  }
  const price = gr?.[iPrice];
  const priceHours = `${fmtHour(timeAt(iPrice), state.tz)}–${fmtHour(timeAt(iPrice + 1), state.tz)}`;
  const end = hasTomorrow ? dayAfter : tomorrow;
  const colTimes = range(today, end).map(timeAt);
  const fact = (label, v) => h('span', {}, `${label} `, h('b', { text: v }));
  out.push(h('section', { class: 'card' },
    h('div', { class: 'hero-label', text: iPrice === iNow ? `Day-ahead price, Greece · ${priceHours}` : `Latest day-ahead price in the data, Greece · ${relativeDay(timeAt(iPrice), now, state.tz).toLowerCase()} ${priceHours}` }),
    h('div', { class: 'hero' },
      h('span', { class: 'value', text: price == null ? '–' : fmtPrice(price) }),
      h('span', { class: 'unit', text: '/MWh' })),
    st ? h('div', { class: 'facts' },
      fact('Today avg', fmtPrice(st.avg)),
      fact('min', `${fmtPrice(st.lo[0])} at ${fmtHour(timeAt(st.lo[1]), state.tz)}`),
      fact('max', `${fmtPrice(st.hi[0])} at ${fmtHour(timeAt(st.hi[1]), state.tz)}`),
      stT ? fact('Tomorrow avg', fmtPrice(stT.avg)) : null)
      : h('div', { class: 'facts', text: `Today: ${todayCount} of ${todayVals.length} hours in the data so far.` }),
    colTimes.length ? columnChart({
      times: colTimes, values: slice(gr, today, end), highlight: iNow - today, fmt: fmtPrice, tz: state.tz,
      name: 'Greece', label: 'Hourly day-ahead prices in Greece, today' + (hasTomorrow ? ' and tomorrow' : ''),
      dividers: [{ t: timeAt(today), label: 'Today' }, ...(hasTomorrow ? [{ t: timeAt(tomorrow), label: 'Tomorrow' }] : [])],
    }) : null,
    hasTomorrow ? null : h('p', { class: 'note', text: 'Tomorrow’s prices are added by the afternoon download (14:17 UTC), after the auction results are out.' })));

  // Tiles.
  const load = d.load?.GR;
  const iLoad = lastIndex(load?.actual, iNow);
  const iGen = lastGenIndex('GR', Math.min(iNow, N - 1));
  const iFlow = lastFlowIndex(Math.min(iNow, N - 1));
  const tiles = [];
  if (iLoad >= 0) {
    const a = load.actual[iLoad], f = load.forecast?.[iLoad];
    const diff = f ? (a - f) / f : null;
    tiles.push(tile({
      label: 'Load', value: nf0.format(a), unit: 'MW', tab: 'power',
      detail: `${when(timeAt(iLoad))}${diff == null ? '' : ` · ${diff >= 0 ? '+' : '−'}${nf1.format(Math.abs(diff * 100))}% vs forecast`}`,
      spark: slice(load.actual, iLoad - 47, iLoad + 1),
    }));
  }
  if (iGen >= 0) {
    const share = renewableShare('GR', iGen);
    tiles.push(tile({
      label: 'Renewables', value: share == null ? '–' : `${Math.round(share * 100)}`, unit: '%', tab: 'power',
      detail: `of generation · ${when(timeAt(iGen))}`,
      spark: range(iGen - 47, iGen + 1).map((i) => (i >= 0 ? renewableShare('GR', i) : null)), sparkColor: 'var(--c-aqua)',
    }));
  }
  if (iFlow >= 0) {
    const net = netImport(iFlow);
    tiles.push(tile({
      label: net >= 0 ? 'Net imports' : 'Net exports', value: nf0.format(Math.abs(net ?? 0)), unit: 'MW', tab: 'flows',
      detail: `physical · ${when(timeAt(iFlow))}`,
      spark: range(iFlow - 47, iFlow + 1).map((i) => (i >= 0 ? netImport(i) : null)), sparkColor: 'var(--c-violet)',
    }));
  }
  const ws = d.wind_solar_forecast?.GR;
  if (ws) {
    const sum = (i) => sumOrNull(Object.values(ws).map((a) => a[i]));
    const v = sum(iNow);
    tiles.push(tile({
      label: 'Wind + solar', value: v == null ? '–' : nf0.format(v), unit: 'MW', tab: 'power',
      detail: `day-ahead forecast · ${fmtHour(timeAt(iNow), state.tz)}`,
      spark: range(iNow - 23, iNow + 25).map((i) => (i >= 0 && i < N ? sum(i) : null)), sparkColor: 'var(--c-yellow)',
    }));
  }
  if (tiles.length) out.push(h('div', { class: 'tiles' }, tiles));

  // Generation mix at the latest complete hour.
  if (iGen >= 0) {
    const groups = fuelGroups('GR').map((g) => ({ ...g, value: g.values[iGen] ?? 0 })).filter((g) => g.value > 0.5);
    groups.sort((a, b) => b.value - a.value);
    const total = groups.reduce((a, g) => a + g.value, 0);
    out.push(card(
      h('div', { class: 'card-head' }, h('h2', { text: 'Generation mix' }), h('span', { class: 'aside', text: when(timeAt(iGen)) })),
      `Greece, actual generation by type. Total ${fmtMW(total)}.`,
      segmentedBar(groups, { fmt: fmtMW }),
      h('div', { class: 'list' }, groups.map((g) => {
        const sw = h('span', { class: 'swatch' });
        sw.style.setProperty('--k', g.color);
        return h('div', { class: 'row' }, sw, h('span', { class: 'name', text: g.name }),
          h('span', { class: 'num' }, nf0.format(g.value), h('small', { text: pct(g.value / total) })));
      }))));
  }

  // Neighbours' prices this hour.
  const zoneNow = ZONES.map((z) => ({ ...z, v: d.prices?.[z.code]?.[iPrice] })).filter((z) => z.v != null);
  if (zoneNow.length > 1) {
    const maxAbs = Math.max(...zoneNow.map((z) => Math.abs(z.v)));
    out.push(card(
      h('div', { class: 'card-head' }, h('h2', { text: 'Prices next door' }), h('span', { class: 'aside', text: (iPrice === iNow ? '' : relativeDay(timeAt(iPrice), now, state.tz).toLowerCase() + ' ') + priceHours })),
      'Day-ahead price of the same hour, €/MWh.',
      h('div', { class: 'list' }, zoneNow.map((z) => {
        const bar = h('i');
        bar.style.width = `${(Math.abs(z.v) / maxAbs) * 100}%`;
        bar.style.background = z.code === 'GR' ? 'var(--accent)' : 'var(--muted)';
        const diff = z.code === 'GR' || price == null ? null : z.v - price;
        return h('div', { class: 'row plain' + (z.code === 'GR' ? ' hl' : '') },
          h('span', { class: 'name', text: z.name }),
          h('span', { class: 'num' }, fmtPrice(z.v), diff == null ? null : h('small', { text: `${diff >= 0 ? '+' : '−'}${nf2.format(Math.abs(diff))} vs GR` })),
          h('span', { class: 'meter' }, bar));
      }))));
  }
  return out;
}

// ---------------------------------------------------------------- Prices

function pricesView() {
  const out = [];
  const preset = state.priceRange;
  out.push(h('div', { class: 'filters' },
    segControl([['3d', '3D'], ['7d', '7D'], ['30d', '30D'], ['1y', '1Y']], preset, (v) => {
      state.priceRange = v; save('priceRange', v); render();
    }, 'Time range')));
  const zones = ZONES.filter((z) => state.data.prices?.[z.code]);
  out.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'Bidding zones' }, zones.map((z) => {
    const on = state.priceZones.has(z.code);
    const key = h('span', { class: 'key key-line' });
    key.style.setProperty('--k', z.color);
    return h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(on),
      onclick: () => {
        if (on && state.priceZones.size === 1) return;
        on ? state.priceZones.delete(z.code) : state.priceZones.add(z.code);
        save('priceZones', JSON.stringify([...state.priceZones]));
        render();
      },
    }, key, z.short);
  })));
  const shown = zones.filter((z) => state.priceZones.has(z.code));
  const holder = h('div');
  out.push(holder);

  const draw = (src, t0, hours, i0, i1, daily) => {
    // src: {prices}, arrays aligned with t0 hourly.
    const tAt = (i) => t0 + i * HOUR;
    let times, series, step = HOUR;
    if (daily) {
      // Daily averages over local days (at least 20 hours present).
      const days = new Map();
      for (let i = i0; i < i1; i++) {
        const t = tAt(i);
        const k = dayKey(t, state.tz);
        if (!days.has(k)) days.set(k, { t: startOfDay(t, state.tz), idx: [] });
        days.get(k).idx.push(i);
      }
      const list = [...days.values()];
      times = list.map((x) => x.t);
      step = DAY;
      series = shown.map((z) => ({
        name: z.name, color: z.color, width: z.code === 'GR' ? 2.25 : 1.75,
        values: list.map((x) => { const v = x.idx.map((i) => src.prices[z.code]?.[i]).filter((v) => v != null); return v.length >= 20 ? mean(v) : null; }),
      }));
    } else {
      times = range(i0, i1).map(tAt);
      series = shown.map((z) => ({
        name: z.name, color: z.color, width: z.code === 'GR' ? 2.25 : 1.75, curve: i1 - i0 <= 8 * 24 ? 'step' : 'linear',
        values: slice(src.prices[z.code], i0, i1),
      }));
    }
    // Draw Greece on top.
    series.sort((a, b) => (a.name === 'Greece') - (b.name === 'Greece'));
    const chart = timeChart({
      times, step, series, fmt: fmtPrice, tz: state.tz, now: Date.now(), height: 210, showYear: daily,
      label: `Day-ahead prices of ${shown.map((z) => z.name).join(', ')}`,
    });
    const rangeText = { '3d': 'Yesterday to tomorrow', '7d': 'Last 7 days', '30d': 'Last 30 days', '1y': 'Last 12 months' }[preset];
    const sub = `${rangeText} · ${daily ? 'daily averages' : 'hourly'} · ${tzName()}`;

    // Averages over the range, and a table of daily (or monthly) averages.
    const upToNow = Math.min(i1, Math.floor((Date.now() - t0) / HOUR) + 1);
    const avgs = shown.map((z) => ({ ...z, v: mean(slice(src.prices[z.code], i0, upToNow)) }));
    const rows = [];
    const groupKey = daily ? (t) => monthKey(t, state.tz) : (t) => dayKey(t, state.tz);
    const groups = new Map();
    for (let i = i0; i < i1; i++) {
      const k = groupKey(tAt(i));
      if (!groups.has(k)) groups.set(k, { t: tAt(i), idx: [] });
      groups.get(k).idx.push(i);
    }
    for (const g of [...groups.values()].reverse()) {
      rows.push([daily ? fmtMonth(g.t, state.tz, { year: true }) : fmtDay(g.t, state.tz),
        ...shown.map((z) => { const v = mean(g.idx.map((i) => src.prices[z.code]?.[i])); return v == null ? '–' : nf2.format(v); })]);
    }
    const maxAbs = Math.max(1, ...avgs.map((a) => Math.abs(a.v ?? 0)));
    holder.replaceChildren(
      card('Day-ahead prices, €/MWh', sub, chart,
        tableView(daily ? 'Monthly averages' : 'Daily averages', [daily ? 'Month' : 'Day', ...shown.map((z) => z.short)], rows)),
      card('Average over the period', 'Up to the current hour, €/MWh.',
        h('div', { class: 'list' }, avgs.map((a) => {
          const bar = h('i');
          bar.style.width = `${(Math.abs(a.v ?? 0) / maxAbs) * 100}%`;
          bar.style.background = a.code === 'GR' ? 'var(--accent)' : 'var(--muted)';
          return h('div', { class: 'row plain' + (a.code === 'GR' ? ' hl' : '') }, h('span', { class: 'name', text: a.name }),
            h('span', { class: 'num', text: fmtPrice(a.v) }), h('span', { class: 'meter' }, bar));
        }))));
  };

  if (preset === '3d' || preset === '7d') {
    const w = hourWindow(preset);
    const i1 = trimEnd(w.i0, w.i1, w.minEnd, shown.map((z) => state.data.prices[z.code]));
    draw(state.data, T0, N, w.i0, i1, false);
  } else {
    holder.append(h('div', { class: 'empty', text: 'Loading price history…' }));
    ensureHistory().then((hist) => {
      if (state.tab !== 'prices' || state.priceRange !== preset) return;
      const t0 = Date.parse(hist.start);
      const now = Date.now();
      const from = preset === '30d' ? addDays(now, -29, state.tz) : addDays(now, -364, state.tz);
      let i0 = Math.max(0, Math.floor((from - t0) / HOUR));
      // Start where the stored history starts.
      const first = Math.min(...shown.map((z) => (hist.prices[z.code] || []).findIndex((v, i) => i >= i0 && v != null)).filter((i) => i >= 0));
      if (isFinite(first)) i0 = startOfDayIndex(first, t0);
      let i1 = Math.min(hist.hours, Math.floor((addDays(now, 2, state.tz) - t0) / HOUR));
      const minEnd = Math.min(hist.hours, Math.floor((addDays(now, 1, state.tz) - t0) / HOUR));
      i1 = trimEnd(i0, i1, minEnd, shown.map((z) => hist.prices[z.code]));
      draw(hist, t0, hist.hours, i0, i1, preset === '1y');
    }).catch((err) => {
      holder.replaceChildren(h('div', { class: 'empty', text: `Could not load the price history (${err.message}).` }));
    });
  }
  return out;
}

// ---------------------------------------------------------------- Power

function powerView() {
  const d = state.data;
  const out = [];
  const areas = AREAS.filter((a) => d.generation?.[a.code] || d.load?.[a.code]);
  if (!areas.some((a) => a.code === state.powerArea)) state.powerArea = areas[0]?.code || 'GR';
  const area = state.powerArea;
  out.push(h('div', { class: 'filters' },
    segControl([['3d', '3D'], ['7d', '7D'], ['14d', '14D']], state.powerRange, (v) => {
      state.powerRange = v; save('powerRange', v); render();
    }, 'Time range')));
  out.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'Area' }, areas.map((a) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(a.code === area), text: a.name,
    onclick: () => { state.powerArea = a.code; save('powerArea', a.code); render(); },
  }))));

  const w = hourWindow(state.powerRange);
  const load = d.load?.[area] || {};
  const groups = fuelGroups(area);
  const ws = d.wind_solar_forecast?.[area] || {};
  const i1 = trimEnd(w.i0, w.i1, w.minEnd, [load.actual, load.forecast, ...groups.map((g) => g.values), ...Object.values(ws)]);
  const times = range(w.i0, i1).map(timeAt);
  const now = Date.now();
  const rangeText = { '3d': 'Yesterday to tomorrow', '7d': 'Last 7 days', '14d': 'Last 14 days' }[state.powerRange];

  // Generation by type, with actual load drawn over it.
  if (groups.length) {
    const stack = groups.map((g) => ({ name: g.name, color: g.color, values: slice(g.values, w.i0, i1) }));
    const series = load.actual ? [{ name: 'Load', color: 'var(--ink)', values: slice(load.actual, w.i0, i1), width: 1.5 }] : [];
    const days = daysIn(w.i0, i1);
    const rows = days.slice().reverse().map((dd) => {
      const cells = groups.map((g) => sumOrNull(dd.hours.map((i) => g.values[i])));
      const n = dd.hours.filter((i) => groups.some((g) => g.values[i] != null)).length;
      const total = sumOrNull(cells);
      return [fmtDay(dd.t, state.tz) + (n && n < dd.hours.length ? ' *' : ''), ...cells.map((v) => fmtGWh(v == null ? null : v / 1000)), fmtGWh(total == null ? null : total / 1000)];
    }).filter((r) => r.slice(1).some((c) => c !== '–'));
    const cons = d.generation?.[area]?.cons;
    out.push(card('Generation by type, MW', `${rangeText} · actual · ${tzName()}`,
      timeChart({ times, stack, series, fmt: fmtMW, tz: state.tz, now, height: 220, total: 'Total generation', zero: true,
        label: `Actual generation by type in ${AREAS.find((a) => a.code === area).name}` }),
      legend([...groups.map((g) => ({ name: g.name, color: g.color, shape: 'area' })), ...(series.length ? [{ name: 'Load', color: 'var(--ink)' }] : [])]),
      h('p', { class: 'note', text: 'Actual values arrive with a delay, so the latest hours are empty until the next download.' + (cons ? ' Pumping and battery charging are not included.' : '') }),
      rows.length ? tableView('Daily energy, GWh', ['Day', ...groups.map((g) => g.name), 'Total'], rows) : null));
  }

  // Load: actual and day-ahead forecast.
  if (load.actual || load.forecast) {
    out.push(card('Load, MW', `${rangeText} · ${tzName()}`,
      timeChart({ times, fmt: fmtMW, tz: state.tz, now, height: 170,
        series: [
          ...(load.forecast ? [{ name: 'Day-ahead forecast', color: 'var(--accent)', values: slice(load.forecast, w.i0, i1), dash: true }] : []),
          ...(load.actual ? [{ name: 'Actual', color: 'var(--accent)', values: slice(load.actual, w.i0, i1) }] : []),
        ], label: 'Actual load and day-ahead forecast' }),
      legend([{ name: 'Actual', color: 'var(--accent)' }, { name: 'Day-ahead forecast', color: 'var(--accent)', dash: true }])));
  }

  // Wind and solar: actual and day-ahead forecast.
  const actualOf = (psrs) => {
    const gen = d.generation?.[area]?.gen || {};
    const keys = psrs.filter((k) => gen[k]);
    if (!keys.length) return null;
    return range(w.i0, i1).map((i) => sumOrNull(keys.map((k) => gen[k][i])));
  };
  const fcOf = (psrs) => {
    const keys = psrs.filter((k) => ws[k]);
    if (!keys.length) return null;
    return range(w.i0, i1).map((i) => sumOrNull(keys.map((k) => ws[k][i])));
  };
  const wsSeries = [];
  const wsLegend = [];
  for (const [name, psrs, color] of [['Solar', ['B16'], 'var(--c-yellow)'], ['Wind', ['B18', 'B19'], 'var(--c-aqua)']]) {
    const a = actualOf(psrs), f = fcOf(psrs);
    if (f) wsSeries.push({ name: `${name} forecast`, color, values: f, dash: true });
    if (a) wsSeries.push({ name: `${name} actual`, color, values: a });
    if (a || f) wsLegend.push({ name, color });
  }
  if (wsSeries.length) {
    out.push(card('Wind and solar, MW', `${rangeText} · solid: actual, dashed: day-ahead forecast`,
      timeChart({ times, series: wsSeries, fmt: fmtMW, tz: state.tz, now, height: 170, zero: true, label: 'Wind and solar, actual and forecast' }),
      legend([...wsLegend, { name: 'Forecast', color: 'var(--ink-2)', dash: true }])));
  }
  if (out.length === 2) out.push(h('div', { class: 'empty', text: 'No data for this area in this period.' }));
  return out;
}

// ---------------------------------------------------------------- Flows

function flowsView() {
  const d = state.data;
  const out = [];
  out.push(h('div', { class: 'filters' },
    segControl([['3d', '3D'], ['7d', '7D'], ['14d', '14D']], state.flowRange, (v) => {
      state.flowRange = v; save('flowRange', v); render();
    }, 'Time range')));
  const now = Date.now();
  const iFlow = lastFlowIndex(Math.min(idx(now), N - 1));
  const borders = BORDERS.filter((b) => d.flows?.[b.code]);

  if (iFlow >= 0) {
    const net = netImport(iFlow);
    out.push(card(
      h('div', { class: 'card-head' }, h('h2', { text: 'Cross-border flows' }), h('span', { class: 'aside', text: when(timeAt(iFlow)) })),
      `Physical flows, MW. Greece is ${net >= 0 ? 'importing' : 'exporting'} ${fmtMW(Math.abs(net))} in total.`,
      borderMap(borders, iFlow)));
  }

  const w = hourWindow(state.flowRange);
  const all = borders.flatMap((b) => ['physical', 'scheduled', 'ntc'].map((m) => borderSeries(b.code, m)));
  const i1 = trimEnd(w.i0, w.i1, w.minEnd, all);
  const times = range(w.i0, i1).map(timeAt);
  const rangeText = { '3d': 'Yesterday to tomorrow', '7d': 'Last 7 days', '14d': 'Last 14 days' }[state.flowRange];
  out.push(h('h3', { class: 'section-title', text: 'By border' }));
  out.push(h('p', { class: 'small', text: `${rangeText} · ${tzName()} · above zero: Greece exports, below zero: Greece imports.` }));
  for (const b of borders) {
    const phys = borderSeries(b.code, 'physical');
    const sched = borderSeries(b.code, 'scheduled');
    const ntc = d.flows[b.code].ntc;
    const series = [];
    if (ntc?.out) series.push({ name: 'Export capacity (NTC)', color: 'var(--ink-3)', width: 1, values: slice(ntc.out, w.i0, i1), curve: 'step' });
    if (ntc?.in) series.push({ name: 'Import capacity (NTC)', color: 'var(--ink-3)', width: 1, values: slice(ntc.in, w.i0, i1).map((v) => (v == null ? null : -v)), curve: 'step' });
    if (sched) series.push({ name: 'Scheduled (commercial)', color: 'var(--c-orange)', width: 1.5, dash: true, values: slice(sched, w.i0, i1) });
    if (phys) series.push({ name: 'Physical', color: 'var(--accent)', values: slice(phys, w.i0, i1) });
    const iLast = lastIndex(phys, Math.min(idx(now), N - 1));
    const v = iLast >= 0 ? phys[iLast] : null;
    const latest = v == null ? 'No recent physical flow data.' : `Latest: Greece ${v >= 0 ? 'exports' : 'imports'} ${fmtMW(Math.abs(v))} (${when(timeAt(iLast))}).`;
    out.push(card(`Greece – ${b.name}`, latest,
      timeChart({ times, series, fmt: fmtMW, tz: state.tz, now, height: 140, zero: true, label: `Flows between Greece and ${b.name}` }),
      legend([
        ...(phys ? [{ name: 'Physical', color: 'var(--accent)' }] : []),
        ...(sched ? [{ name: 'Scheduled', color: 'var(--c-orange)', dash: true }] : []),
        ...(ntc ? [{ name: 'Capacity (NTC)', color: 'var(--ink-3)' }] : []),
      ])));
  }
  // Daily net flows.
  const days = daysIn(w.i0, Math.min(i1, idx(now) + 1));
  const rows = days.slice().reverse().map((dd) => [fmtDay(dd.t, state.tz),
    ...borders.map((b) => { const s = sumOrNull(dd.hours.map((i) => borderSeries(b.code, 'physical')?.[i])); return fmtGWh(s == null ? null : s / 1000); })]);
  if (rows.length) out.push(h('section', { class: 'card' }, h('h2', { text: 'Daily net physical flow, GWh' }),
    h('p', { class: 'sub', text: 'Positive: Greece exports.' }),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Day', ...borders.map((b) => b.short)].map((c) => h('th', { text: c })))),
      h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', { text: c })))))))));
  return out;
}

function borderMap(borders, i) {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    parent?.append(n);
    return n;
  };
  const svg = el('svg', { viewBox: '0 0 346 200', role: 'img', 'aria-label': 'Physical flows on Greece\'s borders' });
  const home = { x: 172, y: 128 };
  const R = 22, r = 17;
  const labels = [];
  for (const b of borders) {
    const v = borderSeries(b.code, 'physical')?.[i];
    const line = el('line', { x1: home.x, y1: home.y, x2: b.x, y2: b.y, class: 'link' + (v ? ' active' : '') }, svg);
    line.style.strokeWidth = v ? String(1.5 + Math.min(4, Math.abs(v) / 400)) : '1.5';
    if (v) {
      // Arrow towards the receiving side, two thirds of the way along.
      const [fx, fy, tx, ty] = v >= 0 ? [home.x, home.y, b.x, b.y] : [b.x, b.y, home.x, home.y];
      const len = Math.hypot(tx - fx, ty - fy);
      const ux = (tx - fx) / len, uy = (ty - fy) / len;
      // Two thirds of the way from the sending side, clear of the label in the middle.
      const px = fx + (tx - fx) * 0.68, py = fy + (ty - fy) * 0.68;
      const s = 9;
      el('path', { d: `M${px + ux * s},${py + uy * s}L${px - uy * s * 0.8 - ux * s * 0.4},${py + ux * s * 0.8 - uy * s * 0.4}L${px + uy * s * 0.8 - ux * s * 0.4},${py - ux * s * 0.8 - uy * s * 0.4}Z`, class: 'arrowhead' }, svg);
    }
    labels.push([b, v]);
  }
  // Labels sit beside the line, below it (or to the right of a steep one), at its middle.
  for (const [b, v] of labels) {
    const len = Math.hypot(b.x - home.x, b.y - home.y);
    const ux = (b.x - home.x) / len, uy = (b.y - home.y) / len;
    let [nx, ny] = [-uy, ux];
    if (Math.abs(ux) < 0.35 ? nx < 0 : ny < 0) { nx = -nx; ny = -ny; }
    const mx = home.x + (b.x - home.x) * 0.5 + nx * 13, my = home.y + (b.y - home.y) * 0.5 + ny * 13;
    const t = el('text', { x: mx, y: my, class: 'flow-label', 'dominant-baseline': 'central' }, svg);
    t.textContent = v == null ? 'n/a' : nf0.format(Math.abs(v));
  }
  const node = (x, y, text, cls, name) => {
    const g = el('g', { class: 'node ' + cls }, svg);
    el('circle', { cx: x, cy: y, r: cls === 'home' ? R : r }, g);
    el('text', { x, y }, g).textContent = text;
    if (name) el('text', { x, y: y + (cls === 'home' ? R : r) + 11, class: 'name' }, svg).textContent = name;
  };
  node(home.x, home.y, 'GR', 'home', null);
  for (const b of borders) node(b.x, b.y, b.short, '', b.y > 100 ? b.name : null);
  const wrap = h('div', { class: 'map' });
  wrap.append(svg);
  wrap.append(h('p', { class: 'note', text: 'Arrows point the way the power flows. Line width grows with the flow.' }));
  return wrap;
}

// ---------------------------------------------------------------- settings sheet

function openSheet() {
  const d = state.data;
  const body = document.getElementById('sheet-body');
  const row = (k, v) => h('div', { class: 'group-row' }, h('span', { text: k }), h('span', { class: 'v', text: v }));
  const fmtFull = (iso) => (iso ? `${fmtDay(Date.parse(iso), state.tz)}, ${fmtHour(Date.parse(iso), state.tz)}` : '–');
  const run = d?.last_run;
  const statusText = { succeeded: 'Succeeded', completed_with_errors: 'Finished with some errors', failed: 'Failed', running: 'Running', unfinished: 'Did not finish' };
  body.replaceChildren(
    h('p', { class: 'group-title', text: 'Data' }),
    h('div', { class: 'group' },
      row('Last download', run ? fmtFull(run.started_at) : '–'),
      row('Result', run ? statusText[runState(run)] || run.status : '–'),
      row('Page data made', fmtFull(d?.generated_at)),
      row('Covers', d ? `${fmtDay(T0, state.tz)} – ${fmtDay(T0 + (N - 1) * HOUR, state.tz)}` : '–')),
    h('p', { class: 'group-title', text: 'Settings' }),
    h('div', { class: 'group' },
      h('div', { class: 'group-row' }, h('span', { text: 'Time zone' }),
        segControl([['Europe/Athens', 'Athens'], ['UTC', 'UTC']], state.tz, (v) => { state.tz = v; save('tz', v); openSheet(); render(); }, 'Time zone')),
      h('div', { class: 'group-row' }, h('span', { text: 'Appearance' }),
        segControl([['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], state.theme, (v) => { setTheme(v); openSheet(); }, 'Appearance'))),
    h('div', { class: 'group' },
      h('div', { class: 'group-row' }, h('button', { type: 'button', class: 'link-button', text: 'Reload data', onclick: () => { document.getElementById('sheet').close(); loadData(); } }))),
    h('p', { class: 'small' },
      'Source: ',
      h('a', { href: 'https://transparency.entsoe.eu/', target: '_blank', rel: 'noopener', text: 'ENTSO-E Transparency Platform' }),
      '. Downloaded twice a day into the project’s database; this page shows a snapshot made after each download. ',
      'Times are stored in UTC and shown in the zone chosen above.'),
  );
  const dlg = document.getElementById('sheet');
  if (!dlg.open) dlg.showModal();
}

function setTheme(v) {
  state.theme = v;
  save('theme', v);
  if (v === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = v;
}

// ---------------------------------------------------------------- start

for (const b of document.querySelectorAll('.tabs button')) {
  b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  b.addEventListener('click', () => (b.dataset.tab === state.tab ? window.scrollTo({ top: 0, behavior: 'smooth' }) : setTab(b.dataset.tab)));
}
document.getElementById('status').addEventListener('click', openSheet);
document.getElementById('sheet-close').addEventListener('click', () => document.getElementById('sheet').close());
document.getElementById('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') e.target.close(); });

// Refresh when the app comes back to the foreground, and redraw as the hours pass.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - state.fetchedAt > 10 * 60e3) loadData();
});
let lastHour = Math.floor(Date.now() / HOUR);
setInterval(() => {
  const hr = Math.floor(Date.now() / HOUR);
  if (hr !== lastHour) { lastHour = hr; render(); }
}, 60e3);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker:', err));
}

loadData();
