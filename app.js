// GR Power: reads data.json / history.json (made by `python -m entsoe_tp dashboard`) and shows them.
// All data is UTC; it is shown in Athens time or UTC (Settings).

import { columnChart, h, segmentedBar, sparkline, timeChart } from './charts.js';
import { HOUR, addDays, dayKey, fmtDay, fmtDayHour, fmtHour, local, relativeDay, startOfDay } from './time.js';

import * as dashboard from './now.js';
import * as grid from './power.js';
import { priceDashboard } from './prices.js';
import { notificationSettings } from './notifications.js';
import { alertSettings, updateAlerts, externalMarket } from './extras.js';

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

function selectedZones() {
  try {
    const codes = JSON.parse(saved('priceZones', 'null'));
    if (Array.isArray(codes)) return new Set(codes);
  } catch { /* Discard malformed preferences. */ }
  return new Set(['GR', 'BG', 'IT_SOUTH']);
}

const state = {
  tab: saved('tab', 'now'),
  tz: saved('tz', 'Europe/Athens'),
  theme: saved('theme', 'auto'),
  priceRange: saved('priceRange', '3d'),
  priceZones: selectedZones(),
  powerArea: saved('powerArea', 'GR'),
  powerRange: saved('powerRange', '3d'),
  flowRange: saved('flowRange', '3d'),
  data: null,
  history: null,
  fetchedAt: 0,
  offline: false,
};
if (!Object.hasOwn(TITLES, state.tab)) state.tab = 'now';
if (!['UTC','Europe/Athens'].includes(state.tz)) state.tz = 'Europe/Athens';
if (!['3d','7d','30d','1y','custom'].includes(state.priceRange)) state.priceRange = '3d';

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
const lastIndex = (arr, upto) => { for (let i = Math.min(upto, (arr?.length ?? 0) - 1); i >= 0; i--) if (arr[i] != null) return i; return -1; };

// Hour window [i0, i1) for a range preset, in local days: yesterday..tomorrow, the last week, or everything.
function hourWindow(preset) {
  const now = Math.max(T0, Math.min(Date.now(), timeAt(N - 1)));
  const back = { '3d': -1, '7d': -5, '14d': -12 }[preset] ?? -1;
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
    for (let i = 0; i < N; i++) values[i] = grid.strictSum(keys.map((k) => gen[k][i]));
    out.push({ ...f, values, keys });
  }
  return out;
}

function lastGenIndex(area, upto) {
  for (let i = Math.min(upto, N - 1); i >= 0; i--) {
    if (totalGen(area, i) != null) return i;
  }
  return -1;
}

function totalGen(area, i) {
  const gen = state.data.generation?.[area]?.gen || {};
  return grid.strictSum(Object.values(gen).map(a => a[i]));
}

function renewableShare(area, i) {
  const gen = state.data.generation?.[area]?.gen || {};
  const total = totalGen(area, i);
  if (!total) return null;
  const keys = Object.keys(gen).filter(k => RENEWABLE.has(k));
  return keys.reduce((sum, k) => sum + gen[k][i], 0) / total;
}

function borderSeries(code, measure) {
  const b = state.data.flows?.[code]?.[measure];
  return b ? range(0, N).map(i => grid.net(b, i)) : null;
}

function lastFlowIndex(upto) {
  for (let i = Math.min(upto, N - 1); i >= 0; i--) {
    if (netImport(i) != null) return i;
  }
  return -1;
}

function netImport(i) {
  return grid.netImports(state.data.flows, BORDERS, i);
}

// ---------------------------------------------------------------- loading

async function fetchJson(name) {
  const firstVisit = navigator.serviceWorker && !navigator.serviceWorker.controller;
  // The publisher can replace gh-pages wholesale. Only consume its JSON.
  const source = location.hostname === 'anthonyskandalis.github.io'
    ? 'https://raw.githubusercontent.com/AnthonySkandalis/gr-power/gh-pages/' + name
    : name;
  const r = await fetch(source, { cache: 'no-cache', credentials: 'omit' });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  const data = await r.json();
  if (!Number.isFinite(Date.parse(data.start)) || !Number.isInteger(data.hours) || data.hours < 1 ||
      !Array.isArray(data.prices?.GR) || data.prices.GR.length !== data.hours ||
      !Number.isFinite(Date.parse(data.generated_at))) throw new Error('Invalid snapshot');
  // The initial request may finish before the service worker controls this tab.
  // Seed the same cache with this response without making another request.
  if (firstVisit && globalThis.caches) {
    const scope = new URL('./', location.href).href;
    caches.open('gr-power-v2-' + scope).then(async cache => {
      if (!(await cache.match(name))) await cache.put(name, new Response(JSON.stringify(data)));
    }).catch(() => {});
  }
  return { data, cached: r.headers.get('X-GR-Cached') === '1' };
}

async function loadData() {
  document.getElementById('view').classList.add('loading');
  try {
    const { data, cached } = await fetchJson('data.json');
    state.data = data;
    state.history = null;
    T0 = Date.parse(data.start);
    N = data.hours;
    state.fetchedAt = Date.now();
    state.offline = cached;
  } catch (err) {
    state.offline = true;
    console.warn(err);
  }
  document.getElementById('view').classList.remove('loading');
  render();
}

async function ensureHistory() {
  if (state.history) return state.history;
  const { data, cached } = await fetchJson('history.json');
  state.history = data;
  state.historyCached = cached;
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
  if (state.offline) return { state: 'stale', text: 'Saved · ' + when(Date.parse(d.generated_at)) };
  const made = Date.parse(d.generated_at);
  const age = (Date.now() - made) / HOUR;
  const rs = runState(d.last_run);
  const st = age > STALE_HOURS || rs === 'failed' || rs === 'unfinished' || rs === 'completed_with_errors' ? 'stale' : 'ok';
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
  if (state.offline && state.data) msgs.push('Refresh unavailable. Showing a saved snapshot.');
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
  view.dataset.tab = state.tab;
  renderChrome();
  updateAlerts({ state, saved, save, fmtPrice });
  if (!state.data) {
    view.replaceChildren(h('div', { class: 'empty', text: state.offline ? 'No data available yet.' : 'Loading…' }));
    return;
  }
  const build = { now: nowView, prices: pricesView, power: powerView, flows: flowsView }[state.tab];
  try {
    view.replaceChildren(...build());
    if (state.tab === 'prices') view.append(externalMarket(state, fmtPrice));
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

// ---------------------------------------------------------------- Now

function nowView() {
  const d = state.data;
  const now = Date.now();
  const iNow = idx(now);
  const out = [];
  const tz = state.tz;
  const clock = i => dashboard.clock(timeAt(i), tz);
  const gr = d.prices?.GR;
  const today = idx(startOfDay(now, tz));
  const tomorrow = idx(addDays(now, 1, tz));
  const dayAfter = idx(addDays(now, 2, tz));
  const todayVals = slice(gr, today, tomorrow);
  const tomorrowVals = slice(gr, tomorrow, dayAfter);
  const count = vals => vals.filter(Number.isFinite).length;
  const coverage = vals => `${count(vals)}/${vals.length} h`;
  const hasTomorrow = count(tomorrowVals) > 0;
  const avg = dashboard.average(todayVals);
  const next = dashboard.average(tomorrowVals);
  const week = slice(gr, iNow - 167, iNow + 1);
  const threshold = Number(saved('highPrice', '300'));

  const last = lastIndex(gr, iNow);
  const iPrice = last >= 0 && iNow - last <= 48 ? last : iNow;
  const price = gr?.[iPrice];
  const priceHours = `${clock(iPrice)}–${clock(iPrice + 1)}`;
  const end = hasTomorrow ? dayAfter : tomorrow;
  const previous = dashboard.yesterday(timeAt(iNow), tz);
  const delta = (value, ref) => {
    const diff = dashboard.change(value, ref);
    if (!diff) return null;
    const sign = diff.delta > 0 ? '+' : '';
    return h('span', { class: 'now-delta', text: sign + fmtPrice(diff.delta) +
      (diff.percent == null ? '' : ` (${sign}${nf2.format(diff.percent)}%)`) });
  };
  const metric = (name, value, detail) => h('div', {}, h('span', { text: name }),
    h('strong', { text: fmtPrice(value) }), h('small', {}, detail));
  const extremes = dashboard.extremes(todayVals);
  const hero = h('section', { class: 'card now-hero' },
    h('div', { class: 'hero-label', text: iPrice === iNow ? `Day-ahead price, Greece · ${priceHours}` :
      `Latest available price, Greece · ${relativeDay(timeAt(iPrice), now, tz)} ${priceHours}` }),
    h('div', { class: 'hero' },
      h('span', { class: 'value', text: fmtPrice(price) }),
      h('span', { class: 'unit', text: '/MWh' }),
      price < 0 ? h('b', { class: 'now-negative', text: 'Negative' }) :
        price != null && price >= threshold ? h('b', { class: 'now-high', text: 'High' }) : null),
    iPrice === iNow && price != null ? h('div', { class: 'facts' },
      previous != null && gr?.[idx(previous)] != null
        ? h('span', {}, delta(price, gr[idx(previous)]), ' vs yesterday at this hour')
        : 'No matching price yesterday') : null,
    h('div', { class: 'now-averages' },
      metric('Today', avg, coverage(todayVals)),
      metric('Tomorrow', next, next != null && avg != null ? h('span', {}, delta(next, avg), ' vs today') : coverage(tomorrowVals)),
      metric('7-day average', dashboard.average(week), count(week) === 168 ? 'Through this hour' : coverage(week))),
    count(todayVals) || hasTomorrow ? columnChart({
      times: range(today, end).map(timeAt), values: slice(gr, today, end), highlight: iNow - today, threshold, fmt: fmtPrice, tz,
      name: 'Greece', label: 'Hourly day-ahead prices in Greece, today' + (hasTomorrow ? ' and tomorrow' : ''),
      dividers: [{ t: timeAt(today), label: 'Today' }, ...(hasTomorrow ? [{ t: timeAt(tomorrow), label: 'Tomorrow' }] : [])],
    }) : null,
    extremes ? h('div', { class: 'facts' },
      h('span', {}, 'Low ', h('b', { text: fmtPrice(extremes.low.value) }), ' at ' + clock(today + extremes.low.index)),
      h('span', {}, 'High ', h('b', { text: fmtPrice(extremes.high.value) }), ' at ' + clock(today + extremes.high.index))) :
      h('p', { class: 'note', text: 'Today is incomplete. Daily statistics require every hour.' }),
    hasTomorrow ? null : h('p', { class: 'note', text: 'Tomorrow’s prices are pending the afternoon update.' }));
  const plot = hero.querySelector('.plot');
  if (plot) plot.append(legend([
    { name: 'Current', color: 'var(--accent)', shape: 'area' },
    { name: 'Negative', color: 'var(--good)', shape: 'area' },
    { name: '≥ ' + fmtPrice(threshold), color: 'var(--critical)', shape: 'area' },
  ]));
  out.push(hero);

  const readings = i => `${when(timeAt(i))} · ${iNow === i ? 'this hour' : (iNow - i) + 'h ago'}`;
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
      detail: `actual · ${readings(iLoad)}${diff == null ? '' : ` · ${diff >= 0 ? '+' : '−'}${nf1.format(Math.abs(diff * 100))}% vs forecast`}`,
      spark: slice(load.actual, iLoad - 47, iLoad + 1),
    }));
  } else tiles.push(tile({ label: 'Load', value: '–', tab: 'power', detail: 'No actual readings' }));
  if (iGen >= 0) {
    const share = renewableShare('GR', iGen);
    tiles.push(tile({
      label: 'Renewables', value: share == null ? '–' : `${Math.round(share * 100)}`, unit: '%', tab: 'power',
      detail: `actual · ${readings(iGen)}`,
      spark: range(iGen - 47, iGen + 1).map((i) => (i >= 0 ? renewableShare('GR', i) : null)), sparkColor: 'var(--c-aqua)',
    }));
  } else tiles.push(tile({ label: 'Renewables', value: '–', tab: 'power', detail: 'Incomplete generation' }));
  if (iFlow >= 0) {
    const net = netImport(iFlow);
    tiles.push(tile({
      label: net >= 0 ? 'Net imports' : 'Net exports', value: net == null ? '–' : nf0.format(Math.abs(net)), unit: 'MW', tab: 'flows',
      detail: `physical · ${readings(iFlow)}`,
      spark: range(iFlow - 47, iFlow + 1).map((i) => (i >= 0 ? netImport(i) : null)), sparkColor: 'var(--c-violet)',
    }));
  } else tiles.push(tile({ label: 'Net flows', value: '–', tab: 'flows', detail: 'Incomplete border data' }));
  const ws = d.wind_solar_forecast?.GR;
  if (ws) {
    const sum = (i) => grid.windSolar(ws, i);
    const v = sum(iNow);
    tiles.push(tile({
      label: 'Wind + solar', value: v == null ? '–' : nf0.format(v), unit: 'MW', tab: 'power',
      detail: `day-ahead forecast · ${fmtHour(timeAt(iNow), state.tz)}`,
      spark: range(iNow - 23, iNow + 25).map((i) => (i >= 0 && i < N ? sum(i) : null)), sparkColor: 'var(--c-yellow)',
    }));
  } else tiles.push(tile({ label: 'Wind + solar', value: '–', tab: 'power', detail: 'No forecast' }));

  const tileGroup = h('div', { class: 'tiles' }, tiles);
  out.push(tileGroup);

  // Daily blocks are elapsed delivery hours, including both repeated hours in autumn.
  const windows = card('Price windows', 'Average €/MWh over consecutive hours');
  windows.classList.add('now-windows');
  const results = h('div', { 'aria-live': 'polite' });
  const sizes = [1, 2, 3, 4, 6, 8];
  let length = Number(saved('nowWindow', '3'));
  if (!sizes.includes(length)) length = 3;
  const showWindows = () => {
    const day = (label, values, start) => {
      const pair = dashboard.extremes(values, length);
      const row = (name, { index, value }) => h('div', { class: 'now-period' }, name,
        h('span', { text: clock(start + index) + '–' + clock(start + index + length) }),
        h('strong', { text: fmtPrice(value) }));
      const negative = values.filter(v => v < 0).length;
      const high = values.filter(v => v != null && v >= threshold).length;
      return h('div', { class: 'now-day' },
        h('div', { class: 'card-head' }, h('strong', { text: label }),
          pair ? h('span', {},
            h('span', { class: negative ? 'now-negative' : '', text: negative + 'h negative' }), ' · ',
            h('span', { class: high ? 'now-high' : '', text: high + 'h high' }))
            : h('span', { text: count(values) ? coverage(values) + ' · incomplete' : 'Unavailable' })),
        pair ? row('Cheapest', pair.low) : null,
        pair ? row('Costliest', pair.high) : null);
    };
    results.replaceChildren(day('Today', todayVals, today), day('Tomorrow', tomorrowVals, tomorrow));
  };
  const chooser = h('div', { class: 'seg-control', role: 'group', 'aria-label': 'Window length' },
    sizes.map(size => h('button', { type: 'button', text: size + 'h', 'aria-pressed': String(size === length),
      onclick: event => {
        length = size;
        save('nowWindow', length);
        for (const option of chooser.children) option.setAttribute('aria-pressed', String(option === event.currentTarget));
        showWindows();
      } })));
  showWindows();
  windows.append(chooser, results, h('p', { class: 'note', text: `High ≥ ${fmtPrice(threshold)}/MWh · First window shown on ties` }));
  out.push(windows);

  // Generation mix at the latest complete hour.
  if (iGen >= 0) {
    const groups = fuelGroups('GR').map((g) => ({ ...g, value: g.values[iGen] ?? 0 })).filter((g) => g.value > 0);
    groups.sort((a, b) => b.value - a.value);
    const total = groups.reduce((a, g) => a + g.value, 0);
    out.push(card(
      h('div', { class: 'card-head' }, h('h2', { text: 'Generation mix' }), h('span', { class: 'aside', text: readings(iGen) })),
      `Greece, actual generation by type. Total ${fmtMW(total)}.`,
      segmentedBar(groups, { fmt: fmtMW }),
      h('div', { class: 'list' }, groups.map((g) => {
        const sw = h('span', { class: 'swatch' });
        sw.style.setProperty('--k', g.color);
        return h('div', { class: 'row' }, sw, h('span', { class: 'name', text: g.name }),
          h('span', { class: 'num' }, nf0.format(g.value), h('small', { text: pct(g.value / total) })));
      }))));
  }

  if (iGen < 0) out.push(card('Generation mix', 'No complete generation hour available.'));
  const generation = out.at(-1);
  generation.classList.add('now-mix');

  const zoneNow = ZONES.map(z => ({ ...z, v: d.prices?.[z.code]?.[iPrice] }))
    .filter(z => Number.isFinite(z.v)).sort((a, b) => a.v - b.v);
  const rank = dashboard.rank(zoneNow, price);
  const minPrice = Math.min(0, ...zoneNow.map(z => z.v));
  const span = Math.max(0, ...zoneNow.map(z => z.v)) - minPrice || 1;
  const region = card('Prices next door',
    (rank ? `Greece ${rank.tied ? 'tied ' : ''}#${rank.position} of ${rank.count} reporting zones, cheapest first` :
      'No Greek price for this hour') + ' · ' + when(timeAt(iPrice)) + ' · €/MWh',
    h('div', { class: 'list' }, zoneNow.map(z => {
      const bar = h('i');
      bar.style.marginLeft = ((Math.min(z.v, 0) - minPrice) / span * 100) + '%';
      bar.style.width = (Math.abs(z.v) / span * 100) + '%';
      bar.style.background = z.code === 'GR' ? 'var(--accent)' : 'var(--muted)';
      const diff = z.code === 'GR' || price == null ? null : z.v - price;
      return h('div', { class: 'row plain' + (z.code === 'GR' ? ' hl' : '') },
        h('span', { class: 'name', text: z.name }),
        h('span', { class: 'num' }, fmtPrice(z.v), diff == null ? null :
          h('small', { text: `${diff >= 0 ? '+' : '−'}${nf2.format(Math.abs(diff))} vs GR` })),
        h('span', { class: 'meter' }, bar));
    })),
    zoneNow.length < ZONES.length ? h('p', { class: 'note', text: 'Missing prices for ' +
      ZONES.filter(z => !zoneNow.some(r => r.code === z.code)).map(z => z.name).join(', ') }) : null);
  region.classList.add('now-region');
  out.push(region);

  // Keep the headline fixed so there's always a way back to customization.
  const options = [['chart', 'Price chart', hero.querySelector('.plot, .chart')],
    ['tiles', 'System indicators', tileGroup], ['windows', 'Price windows', windows],
    ['mix', 'Generation mix', generation], ['region', 'Prices next door', region]];
  out.push(h('details', { class: 'now-customize' }, h('summary', { text: 'Customize dashboard' }),
    h('div', {}, options.filter(([, , node]) => node).map(([key, title, node]) => {
      const setting = 'nowCard.' + key;
      node.classList.add('now-optional');
      node.hidden = saved(setting, 'show') === 'hide';
      return h('label', {}, h('input', { type: 'checkbox', checked: !node.hidden,
        onchange: event => {
          node.hidden = !event.target.checked;
          save(setting, node.hidden ? 'hide' : 'show');
        } }), title);
    }))));
  return out;
}

// ---------------------------------------------------------------- Prices

function pricesView() {
  return priceDashboard({
    state, zones: ZONES, ensureHistory, render, saved, save, segControl, card, tableView, legend, fmtPrice,
  });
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
  const rangeText = fmtDay(times[0], state.tz) + ' – ' + fmtDay(times.at(-1), state.tz);

  const latestText = i => i < 0 ? 'unavailable' : when(timeAt(i));
  const upto = idx(now);
  const gen = d.generation?.[area]?.gen;
  const observed = range(w.i0, i1).map(i => grid.residual(load.actual, gen, i));
  const predicted = range(w.i0, i1).map(i => grid.residual(load.forecast, ws, i));
  const price = slice(d.prices?.[area], w.i0, i1);
  if (observed.some(Number.isFinite) || predicted.some(Number.isFinite)) {
    const tomorrow = idx(addDays(now, 1, state.tz));
    const evening = range(tomorrow, tomorrow + 25).filter(i => {
      const hour = local(timeAt(i), state.tz).H;
      return hour >= 16 && hour <= 22;
    });
    const ramp = grid.eveningRamp(evening.map(i => grid.residual(load.forecast, ws, i)));
    const rampText = !ramp ? 'Incomplete forecast' : !ramp.mw ? 'No increase'
      : `+${fmtMW(ramp.mw)} · ${fmtHour(timeAt(evening[ramp.start]), state.tz)}–${fmtHour(timeAt(evening[ramp.start+1]), state.tz)}`;
    const series = [
      { name: 'Actual', values: observed, color: 'var(--accent)' },
      { name: 'Forecast', values: predicted, color: 'var(--c-violet)', dash: true },
    ].filter(s => s.values.some(Number.isFinite));
    const last = lastIndex(observed, idx(now) - w.i0);
    out.push(card('Residual load, MW', `${rangeText} · Load less wind and solar · ${tzName()}`,
      h('div', { class: 'power-readings' },
        gridReading(last < 0 ? 'Actual' : 'Actual · ' + when(times[last]), fmtMW(observed[last])),
        gridReading('Tomorrow · steepest rise, 16–22h', rampText)),
      timeChart({ times, series, fmt: fmtMW, tz: state.tz, now, height: 190, label: 'Residual load' }),
      legend(series),
      price.some(Number.isFinite) ? [
        h('p', { class: 'grid-caption', text: 'Day-ahead price, €/MWh' }),
        timeChart({ times, series: [{ name: 'Price', values: price, color: 'var(--c-orange)' }],
          fmt: fmtPrice, tz: state.tz, now, height: 132, label: 'Day-ahead price alongside residual load' }),
      ] : null,
      h('p', { class: 'note', text: 'Gaps indicate missing inputs. The ramp compares consecutive forecast hours.' })));
  }

  // Generation by type, with actual load drawn over it.
  if (groups.length) {
    const stack = groups.map((g) => ({ name: g.name, color: g.color, values: slice(g.values, w.i0, i1) }));
    const series = load.actual ? [{ name: 'Load', color: 'var(--ink)', values: slice(load.actual, w.i0, i1), width: 1.5 }] : [];
    const days = daysIn(w.i0, i1);
    const rows = days.slice().reverse().map((dd) => {
      const full = dd.hours.length === (addDays(dd.t, 1, state.tz) - dd.t) / HOUR;
      const cells = groups.map(g => full ? grid.strictSum(dd.hours.map(i => g.values[i])) : null);
      const total = grid.strictSum(cells);
      return [fmtDay(dd.t, state.tz), ...cells.map((v) => fmtGWh(v == null ? null : v / 1000)), fmtGWh(total == null ? null : total / 1000)];
    }).filter((r) => r.slice(1).some((c) => c !== '–'));
    const cons = d.generation?.[area]?.cons;
    out.push(card('Generation by type, MW', `${rangeText} · latest complete mix ${latestText(lastGenIndex(area, upto))} · ${tzName()}`,
      timeChart({ times, stack, series, fmt: fmtMW, tz: state.tz, now, height: 220, total: 'Reported generation', zero: true,
        label: `Actual generation by type in ${AREAS.find((a) => a.code === area).name}` }),
      legend([...groups.map((g) => ({ name: g.name, color: g.color, shape: 'area' })), ...(series.length ? [{ name: 'Load', color: 'var(--ink)' }] : [])]),
      h('p', { class: 'note', text: 'Stacks show reported groups only. Daily totals require complete data.' + (cons ? ' Pumping and battery charging are not included.' : '') }),
      rows.length ? tableView('Daily energy, GWh', ['Day', ...groups.map((g) => g.name), 'Total'], rows) : null));
  }

  // Load: actual and day-ahead forecast.
  if (load.actual || load.forecast) {
    out.push(card('Load, MW', `${rangeText} · actual ${latestText(lastIndex(load.actual, upto))} · ${tzName()}`,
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
    return range(w.i0, i1).map((i) => grid.strictSum(keys.map((k) => gen[k][i])));
  };
  const fcOf = (psrs) => {
    const keys = psrs.filter((k) => ws[k]);
    if (!keys.length) return null;
    return range(w.i0, i1).map((i) => grid.strictSum(keys.map((k) => ws[k][i])));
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
    const actual = range(0, N).map(i => grid.windSolar(gen, i));
    out.push(card('Wind and solar, MW', `${rangeText} · latest combined actual ${latestText(lastIndex(actual, upto))} · dashed forecast`,
      timeChart({ times, series: wsSeries, fmt: fmtMW, tz: state.tz, now, height: 170, zero: true, label: 'Wind and solar, actual and forecast' }),
      legend([...wsLegend, { name: 'Forecast', color: 'var(--ink-2)', dash: true }])));
  }
  if (out.length === 2) out.push(h('div', { class: 'empty', text: 'No data for this area in this period.' }));
  return out;
}

// ---------------------------------------------------------------- Flows

function gridReading(label, value, tone = '') {
  return h('div', {}, h('span', { text: label }), h('strong', { text: value, class: tone }));
}

function gridDirection(mw) {
  if (mw == null) return '–';
  return mw === 0 ? 'Balanced' : (mw > 0 ? 'Export ' : 'Import ') + fmtMW(Math.abs(mw));
}

function gridMargin(cap) {
  if (!cap) return 'Unavailable';
  const used = cap.ratio == null ? 'Zero NTC' : nf1.format(cap.ratio * 100) + '%';
  return used + ' · ' + fmtMW(Math.abs(cap.margin)) + (cap.margin < 0 ? ' over' : ' left');
}

function borderReadings(d, b, i) {
  const m = grid.flowMetrics(d, b.code, i);
  const alignment = m.counter === null ? '' : m.counter ? ' · uphill' : ' · downhill';
  return h('div', { class: 'power-readings' },
    gridReading('Physical', gridDirection(m.physical), m.physical > 0 ? 'exporting' : m.physical < 0 ? 'importing' : ''),
    gridReading('Net schedule', gridDirection(m.scheduled)),
    gridReading('Physical − scheduled', m.deviation == null ? '–' : (m.deviation > 0 ? '+' : '') + fmtMW(m.deviation)),
    gridReading('Import NTC · scheduled', gridMargin(m.imports)),
    gridReading('Export NTC · scheduled', gridMargin(m.exports)),
    gridReading('GR − ' + b.short + ' · €/MWh', fmtPrice(m.spread) + alignment, m.counter ? 'uphill' : ''));
}

function borderInspector(d, b, i0, i1, latest) {
  const hours = range(i0, i1).filter(i => {
    const m = grid.flowMetrics(d, b.code, i);
    return m.physical != null || m.scheduled != null;
  });
  if (!hours.length) return null;
  const initial = hours.includes(latest) ? latest : hours[0];
  const label = i => fmtDayHour(timeAt(i), state.tz);
  // Distinguish the repeated local hour when daylight saving ends.
  const hourLabel = i => label(i) === label(i - 1) || label(i) === label(i + 1)
    ? label(i) + ' (' + fmtHour(timeAt(i), 'UTC') + ' UTC)' : label(i);
  const selection = h('select', { 'aria-label': b.name + ' flow hour' },
    hours.map(i => h('option', {
      value: String(i), selected: i === initial,
      text: hourLabel(i) + (i === latest ? ' · latest physical' : ''),
    })));
  const panel = h('div', { 'aria-live': 'polite' }, borderReadings(d, b, initial));
  selection.addEventListener('change', () => panel.replaceChildren(borderReadings(d, b, Number(selection.value))));
  return h('div', {}, h('label', { class: 'flow-hour' }, 'Inspect', selection), panel);
}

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
    const actual = d.load?.GR?.actual?.[iFlow];
    const dependency = actual > 0 ? nf1.format(100 * net / actual) + '%' : '–';
    out.push(card(
      h('div', { class: 'card-head' }, h('h2', { text: 'Cross-border flows' }), h('span', { class: 'aside', text: when(timeAt(iFlow)) })),
      'Latest hour with all five physical flows · MW',
      h('div', { class: 'power-readings' },
        gridReading('Greece · net physical', gridDirection(-net), net > 0 ? 'importing' : net < 0 ? 'exporting' : ''),
        gridReading('Net imports / actual load', dependency)),
      borderMap(borders, iFlow)));
  } else {
    out.push(card('Cross-border flows', 'No common hour across all five borders. Net imports and import dependency unavailable.'));
  }

  const w = hourWindow(state.flowRange);
  const all = borders.flatMap((b) => [borderSeries(b.code, 'physical'), borderSeries(b.code, 'scheduled'),
    d.flows[b.code].ntc?.in, d.flows[b.code].ntc?.out]);
  const i1 = trimEnd(w.i0, w.i1, w.minEnd, all);
  const times = range(w.i0, i1).map(timeAt);
  const rangeText = fmtDay(times[0], state.tz) + ' – ' + fmtDay(times.at(-1), state.tz);
  out.push(h('h3', { class: 'section-title', text: 'By border' }));
  out.push(h('p', { class: 'small', text: `${rangeText} · ${tzName()} · above zero: Greece exports, below zero: Greece imports.` }));
  out.push(h('p', { class: 'small', text: 'Uphill means physical flow toward the cheaper market. NTC use compares net schedules with directional limits. Remaining margins are estimates, not published available capacity.' }));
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
    const latest = v == null ? 'No recent physical flow data.' : `Physical · ${gridDirection(v)} · ${when(timeAt(iLast))}`;
    out.push(card(`Greece – ${b.name}`, latest,
      borderInspector(d, b, w.i0, i1, iLast),
      timeChart({ times, series, fmt: v => v === 0 ? '0 MW' : gridDirection(v), tz: state.tz, now, height: 180, zero: true, label: `Flows between Greece and ${b.name}` }),
      legend([
        ...(phys ? [{ name: 'Physical', color: 'var(--accent)' }] : []),
        ...(sched ? [{ name: 'Scheduled', color: 'var(--c-orange)', dash: true }] : []),
        ...(ntc ? [{ name: 'Capacity (NTC)', color: 'var(--ink-3)' }] : []),
      ])));
  }
  // Daily net flows.
  const days = daysIn(w.i0, Math.min(i1, idx(now) + 1));
  const rows = days.slice().reverse().map(dd => [fmtDay(dd.t, state.tz),
    ...borders.map(b => {
      const values = dd.hours.map(i => grid.net(d.flows[b.code].physical, i));
      const expected = (addDays(dd.t, 1, state.tz) - dd.t) / HOUR;
      const count = values.filter(Number.isFinite).length;
      return count === expected ? fmtGWh(grid.strictSum(values) / 1000) : `${count}/${expected} h`;
    })]);
  if (rows.length) out.push(h('section', { class: 'card' }, h('h2', { text: 'Daily net physical flow, GWh' }),
    h('p', { class: 'sub', text: 'Positive values indicate exports, negative values imports. Incomplete days show hours reported.' }),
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
    const color = v > 0 ? 'var(--c-violet)' : 'var(--accent)';
    if (v) line.style.stroke = color;
    line.style.strokeWidth = v ? String(1.5 + Math.min(4, Math.abs(v) / 400)) : '1.5';
    if (v) {
      // Arrow towards the receiving side, two thirds of the way along.
      const [fx, fy, tx, ty] = v >= 0 ? [home.x, home.y, b.x, b.y] : [b.x, b.y, home.x, home.y];
      const len = Math.hypot(tx - fx, ty - fy);
      const ux = (tx - fx) / len, uy = (ty - fy) / len;
      // Two thirds of the way from the sending side, clear of the label in the middle.
      const px = fx + (tx - fx) * 0.68, py = fy + (ty - fy) * 0.68;
      const s = 9;
      el('path', { d: `M${px + ux * s},${py + uy * s}L${px - uy * s * 0.8 - ux * s * 0.4},${py + ux * s * 0.8 - uy * s * 0.4}L${px + uy * s * 0.8 - ux * s * 0.4},${py - ux * s * 0.8 - uy * s * 0.4}Z`, class: 'arrowhead' }, svg).style.fill = color;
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
  wrap.append(h('p', { class: 'note', text: 'Blue arrows show imports, violet arrows show exports. Thicker lines indicate larger flows.' }));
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
    ...notificationSettings(saved,save),
    h('p', { class: 'group-title', text: 'Greek price alerts' }),
    alertSettings(saved, save, render),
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

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker:', err));
}

loadData();
