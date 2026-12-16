// Small SVG charts: time series (lines, stacked areas), columns, sparklines and a segmented bar.
// Colors are CSS custom properties, so charts follow light and dark mode without being redrawn.
// Every chart has a crosshair or per-mark tooltip that works with touch (tap or drag sideways).

import { DAY, HOUR, MONTHS, fmtDay, fmtDayHour, fmtHour, fmtMonth, local } from './time.js';

const SVG = 'http://www.w3.org/2000/svg';

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

function s(tag, attrs = {}, parent) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
  if (parent) parent.append(node);
  return node;
}

export function niceTicks(min, max, count = 4) {
  if (!isFinite(min) || !isFinite(max)) { min = 0; max = 1; }
  if (min === max) { const d = Math.abs(min) * 0.1 || 1; min -= d; max += d; }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const step = (f >= 7.5 ? 10 : f >= 3.5 ? 5 : f >= 1.5 ? 2 : 1) * mag;
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : +v.toFixed(10));
  return { lo, hi, ticks };
}

export function axisNumber(v) {
  const a = Math.abs(v);
  if (a >= 1e4) return `${+(v / 1000).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return v.toLocaleString('en-US', { maximumFractionDigits: a < 10 && v % 1 ? 1 : 0 });
}

// Tick positions along a time axis, at local midnights / hours / month starts, spaced for the width.
function timeTicks(t0, t1, width, tz) {
  const span = t1 - t0;
  const pxPerDay = width / (span / DAY);
  const ticks = [];
  if (pxPerDay >= 100) {
    // Every 3, 6 or 12 hours; midnights get the day name.
    const every = pxPerDay >= 300 ? 3 : pxPerDay >= 170 ? 6 : 12;
    for (let t = Math.ceil(t0 / HOUR) * HOUR; t <= t1; t += HOUR) {
      const l = local(t, tz);
      if (l.M !== 0 || l.H % every !== 0) continue;
      ticks.push({ t, label: l.H === 0 ? fmtDay(t, tz, { weekday: true }).replace(/ \w+$/, '') : fmtHour(t, tz), major: l.H === 0 });
    }
    return ticks;
  }
  if (pxPerDay >= 6) {
    // Midnights, labelled every n days.
    const n = [1, 2, 7, 14].find((k) => k * pxPerDay >= 40) || 14;
    let count = 0;
    for (let t = Math.ceil(t0 / HOUR) * HOUR; t <= t1; t += HOUR) {
      const l = local(t, tz);
      if (l.H !== 0 || l.M !== 0) continue;
      const show = n === 7 || n === 14 ? l.wd === 1 && (n === 7 || count++ % 2 === 0) : count++ % n === 0;
      ticks.push({
        t, major: show,
        label: show ? (n === 1 ? `${['S', 'M', 'T', 'W', 'T', 'F', 'S'][l.wd]} ${l.d}` : `${l.d} ${MONTHS[l.m]}`) : '',
      });
    }
    return ticks;
  }
  // Month starts.
  const n = [1, 2, 3].find((k) => k * 30 * pxPerDay >= 34) || 3;
  for (let t = Math.ceil(t0 / HOUR) * HOUR; t <= t1; t += HOUR) {
    const l = local(t, tz);
    if (l.d !== 1 || l.H !== 0) continue;
    ticks.push({ t, major: l.m % n === 0, label: l.m % n === 0 ? fmtMonth(t, tz, { year: l.m === 0 }) : '' });
    t += 27 * DAY;
  }
  return ticks;
}

// A tap anywhere outside a chart closes its tooltip. One document listener serves every chart.
const dismissers = new Map();
document.addEventListener('pointerdown', (e) => {
  for (const [root, close] of dismissers) {
    if (!root.isConnected) dismissers.delete(root);
    else if (!root.contains(e.target)) close();
  }
}, { passive: true });

// One tooltip per chart, placed beside the crosshair, away from the finger.
function tooltip(root) {
  const box = h('div', { class: 'tip', role: 'status', 'aria-live': 'polite' });
  box.hidden = true;
  root.append(box);
  return {
    show(x, head, rows) {
      box.replaceChildren(h('div', { class: 'tip-head', text: head }));
      for (const r of rows) {
        const key = h('span', { class: `key key-${r.shape || 'line'}${r.dash ? ' key-dash' : ''}` });
        key.style.setProperty('--k', r.color || 'var(--ink-2)');
        box.append(h('div', { class: 'tip-row' + (r.strong ? ' tip-total' : '') },
          key, h('span', { class: 'tip-val', text: r.value }), h('span', { class: 'tip-name', text: r.name })));
      }
      box.hidden = false;
      const w = box.offsetWidth, W = root.clientWidth;
      let left = x + 14;
      if (left + w > W) left = x - w - 14;
      if (left < 0) left = Math.max(0, Math.min(W - w, x - w / 2));
      box.style.left = `${left}px`;
    },
    hide() { box.hidden = true; },
  };
}

// Pointer handling shared by charts: mouse hover, touch tap and sideways drag; vertical drags scroll.
function track(target, root, onAt, onLeave) {
  let touching = false;
  const at = (e) => {
    const r = target.getBoundingClientRect();
    onAt(e.clientX - r.left + Number(target.getAttribute('x')), e);
  };
  target.addEventListener('pointerdown', (e) => { touching = e.pointerType !== 'mouse'; at(e); });
  target.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || touching) at(e); });
  target.addEventListener('pointerup', () => { touching = false; });
  target.addEventListener('pointercancel', () => { touching = false; onLeave(); });
  target.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') onLeave(); });
  dismissers.set(root, onLeave);
}

function observeWidth(root, draw) {
  let last = 0;
  const ro = new ResizeObserver(() => {
    const w = Math.round(root.clientWidth);
    if (w > 0 && w !== last) {
      last = w;
      requestAnimationFrame(() => { if (root.isConnected && w === last) draw(w); });
    }
  });
  ro.observe(root);
}

/**
 * Time series chart.
 * opts.times     instants (ms) of the points; opts.step the length of one point (HOUR or DAY)
 * opts.series    [{name, color, values, dash, width, curve}] drawn as lines
 * opts.stack     [{name, color, values}] drawn as stacked areas, bottom first
 * opts.fmt       value -> text for the tooltip; opts.zero: always show 0 on the y axis
 * opts.now       instant of the "now" marker, if inside the range
 * opts.total     label of the tooltip's total row for the stack
 */
export function timeChart(opts) {
  const { times, step = HOUR, series = [], stack = null, height = 220, fmt, tz, now = null,
    zero = false, total = null, label = 'Chart' } = opts;
  const root = h('div', { class: 'chart', role: 'img', 'aria-label': label });
  if (!times.length) return h('p', { class: 'note', text: 'No hours in this range.' });
  const tip = tooltip(root);
  const n = times.length;
  const stepped = (sr) => (sr.curve || opts.curve) === 'step';

  // Draw only complete stacks.
  let cum = null;
  if (stack && stack.length) {
    cum = stack.map(() => new Array(n).fill(null));
    for (let i = 0; i < n; i++) {
      if (!stack.every((l) => l.values[i] != null)) continue;
      let acc = 0;
      stack.forEach((l, k) => { acc += Math.max(0, l.values[i] ?? 0); cum[k][i] = acc; });
    }
  }
  let min = Infinity, max = -Infinity;
  for (const sr of series) for (const v of sr.values) if (v != null) { if (v < min) min = v; if (v > max) max = v; }
  if (cum) for (const v of cum[cum.length - 1]) if (v != null) { if (v > max) max = v; min = Math.min(min, 0); }
  if (min === Infinity) { min = 0; max = 1; }
  if (zero) { min = Math.min(min, 0); max = Math.max(max, 0); }
  if (opts.symmetric) { max = Math.max(Math.abs(min), Math.abs(max), 1); min = -max; }
  const { lo, hi, ticks } = niceTicks(min, max, height < 140 ? 3 : 4);

  const t0 = times[0];
  const anyStep = series.some(stepped) || opts.curve === 'step';
  const t1 = times[n - 1] + (anyStep ? step : 0);

  function draw(width) {
    root.querySelector('svg')?.remove();
    const labelW = Math.max(...ticks.map((v) => axisNumber(v).length)) * 6.3 + 8;
    const m = { l: Math.max(30, labelW), r: 6, t: 10, b: 22 };
    const W = width, H = height + m.t + m.b;
    const pw = W - m.l - m.r, ph = height;
    const x = (t) => m.l + ((t - t0) / (t1 - t0 || 1)) * pw;
    const y = (v) => m.t + (1 - (v - lo) / (hi - lo || 1)) * ph;
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });

    // Grid and axes.
    const grid = s('g', { class: 'grid' }, svg);
    for (const v of ticks) {
      s('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === 0 && lo < 0 ? 'zero' : 'gridline' }, grid);
      s('text', { x: m.l - 6, y: y(v), class: 'ytick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, grid)
        .textContent = axisNumber(v);
    }
    // Labels never overlap: day names are placed first, then the hours that still fit between them.
    const tks = timeTicks(t0, t1, pw, tz).filter((tk) => x(tk.t) >= m.l - 0.5 && x(tk.t) <= W - m.r + 0.5);
    const placed = [];
    const span = (tx, label, anchor) => {
      const w = label.length * 6.2;
      const left = anchor === 'start' ? tx : anchor === 'end' ? tx - w : tx - w / 2;
      return [left, left + w];
    };
    for (const pass of [true, false]) {
      for (const tk of tks) {
        if (!!tk.major !== pass || !tk.label) continue;
        const tx = x(tk.t);
        const anchor = tx < m.l + 16 ? 'start' : tx > W - m.r - 16 ? 'end' : 'middle';
        const [a, b] = span(tx, tk.label, anchor);
        if (placed.some(([pa, pb]) => a < pb + 8 && b > pa - 8)) continue;
        placed.push([a, b]);
        s('text', { x: tx, y: H - 6, class: 'xtick', 'text-anchor': anchor }, grid).textContent = tk.label;
      }
    }
    for (const tk of tks) {
      if (tk.major) s('line', { x1: x(tk.t), x2: x(tk.t), y1: m.t, y2: m.t + ph, class: 'gridline' }, grid);
    }

    // Stacked areas, then lines on top.
    if (cum) {
      const g = s('g', { class: 'stack' }, svg);
      stack.forEach((layer, k) => {
        const upper = cum[k], lower = k ? cum[k - 1] : upper.map((v) => (v == null ? null : 0));
        let d = '';
        let run = [];
        const flush = () => {
          if (!run.length) return;
          const pts = [];
          for (const i of run) {
            pts.push([x(times[i]), y(upper[i])]);
            if (opts.curve === 'step') pts.push([x(times[i] + step), y(upper[i])]);
          }
          for (let j = run.length - 1; j >= 0; j--) {
            const i = run[j];
            if (opts.curve === 'step') pts.push([x(times[i] + step), y(lower[i])]);
            pts.push([x(times[i]), y(lower[i])]);
          }
          d += 'M' + pts.map((p) => p.map((c) => c.toFixed(1)).join(',')).join('L') + 'Z';
          run = [];
        };
        for (let i = 0; i < n; i++) { if (upper[i] == null) flush(); else run.push(i); }
        flush();
        const p = s('path', { d, class: 'area' }, g);
        p.style.fill = layer.color;
      });
      // Surface-colored edges keep neighbouring layers apart.
      stack.forEach((layer, k) => {
        if (k === stack.length - 1) return;
        const p = s('path', { d: linePath(cum[k], opts.curve === 'step'), class: 'area-edge' }, g);
        p.style.stroke = 'var(--card)';
      });
    }
    function linePath(values, isStep) {
      let d = '', open = false;
      for (let i = 0; i < n; i++) {
        const v = values[i];
        if (v == null) { open = false; continue; }
        const px = x(times[i]).toFixed(1), py = y(v).toFixed(1);
        d += (open ? 'L' : 'M') + px + ',' + py;
        if (isStep) d += 'H' + x(times[i] + step).toFixed(1);
        open = true;
      }
      return d;
    }
    for (const sr of series) {
      const p = s('path', { d: linePath(sr.values, stepped(sr)), class: 'line' + (sr.dash ? ' dash' : '') }, svg);
      p.style.stroke = sr.color;
      if (sr.width) p.style.strokeWidth = sr.width;
    }

    if (now != null && now >= t0 && now <= t1) {
      const nx = x(now);
      s('line', { x1: nx, x2: nx, y1: m.t - 4, y2: m.t + ph, class: 'now' }, svg);
      s('text', { x: nx + 3, y: m.t + 1, class: 'now-label' }, svg).textContent = 'now';
    }

    // Crosshair and tooltip.
    const cross = s('g', { class: 'cross', visibility: 'hidden' }, svg);
    const cl = s('line', { y1: m.t, y2: m.t + ph }, cross);
    const dots = series.map((sr) => { const c = s('circle', { r: 4 }, cross); c.style.fill = sr.color; return c; });
    const hit = s('rect', { x: m.l, y: 0, width: pw, height: H, class: 'hit' }, svg);
    root.prepend(svg);

    const indexAt = (px) => {
      const t = t0 + ((px - m.l) / pw) * (t1 - t0);
      let i = anyStep ? Math.floor((t - t0) / step) : Math.round((t - t0) / step);
      i = Math.max(0, Math.min(n - 1, i));
      // Snap to the nearest point that has data.
      const has = (j) => series.some((sr) => sr.values[j] != null) || (cum && cum[cum.length - 1][j] != null);
      if (!has(i)) {
        for (let d = 1; d < n; d++) {
          if (i - d >= 0 && has(i - d)) { i -= d; break; }
          if (i + d < n && has(i + d)) { i += d; break; }
        }
      }
      return i;
    };
    track(hit, root, (px) => {
      const i = indexAt(px);
      const cx = anyStep ? x(times[i] + step / 2) : x(times[i]);
      cl.setAttribute('x1', cx); cl.setAttribute('x2', cx);
      series.forEach((sr, k) => {
        const v = sr.values[i];
        dots[k].setAttribute('visibility', v == null ? 'hidden' : 'visible');
        if (v != null) { dots[k].setAttribute('cx', cx); dots[k].setAttribute('cy', y(v)); }
      });
      cross.setAttribute('visibility', 'visible');
      const rows = [];
      for (const sr of series) {
        if (sr.tooltip === false) continue;
        rows.push({ color: sr.color, dash: sr.dash, name: sr.name, value: sr.values[i] == null ? '–' : fmt(sr.values[i]) });
      }
      if (cum) {
        if (total && cum[cum.length - 1][i] != null) rows.push({ name: total, value: fmt(cum[cum.length - 1][i]), strong: true, shape: 'none' });
        for (let k = stack.length - 1; k >= 0; k--) {
          const v = stack[k].values[i];
          if (v != null && Math.abs(v) >= 0.5) rows.push({ color: stack[k].color, shape: 'area', name: stack[k].name, value: fmt(v) });
        }
      }
      const head = step >= DAY ? fmtDay(times[i], tz, { year: opts.showYear }) : fmtDayHour(times[i], tz);
      tip.show(cx, head, rows);
    }, () => { cross.setAttribute('visibility', 'hidden'); tip.hide(); });
  }
  observeWidth(root, draw);
  if (opts.expanded) return root;
  return expandable(root, opts, timeChart);
}

/**
 * Hourly columns (e.g. prices of today and tomorrow), one highlighted.
 * opts.times, opts.values, opts.highlight (index), opts.fmt, opts.tz, opts.dividers [{t, label}]
 */
export function columnChart(opts) {
  const { times, values, highlight = -1, height = 180, fmt, tz, dividers = [], label = 'Chart' } = opts;
  const root = h('div', { class: 'chart', role: 'img', 'aria-label': label });
  if (!times.length) return h('p', { class: 'note', text: 'No hours in this range.' });
  const tip = tooltip(root);
  const n = times.length;
  const vals = values.filter((v) => v != null);
  const { lo, hi, ticks } = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 3);
  let iMax = -1, iMin = -1;
  values.forEach((v, i) => {
    if (v == null) return;
    if (iMax < 0 || v > values[iMax]) iMax = i;
    if (iMin < 0 || v < values[iMin]) iMin = i;
  });

  function draw(width) {
    root.querySelector('svg')?.remove();
    const labelW = Math.max(...ticks.map((v) => axisNumber(v).length)) * 6.3 + 8;
    const m = { l: Math.max(28, labelW), r: 4, t: 28, b: 20 };
    const W = width, H = height + m.t + m.b, pw = W - m.l - m.r;
    const slot = pw / n;
    const bw = Math.min(24, Math.max(2, slot - 2));
    const x = (i) => m.l + i * slot + (slot - bw) / 2;
    const y = (v) => m.t + (1 - (v - lo) / (hi - lo || 1)) * height;
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart-svg' });
    const grid = s('g', { class: 'grid' }, svg);
    for (const v of ticks) {
      s('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === 0 ? 'zero' : 'gridline' }, grid);
      s('text', { x: m.l - 6, y: y(v), class: 'ytick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, grid)
        .textContent = axisNumber(v);
    }
    for (const dv of dividers) {
      const i = times.indexOf(dv.t);
      if (i < 0) continue;
      const dx = m.l + i * slot;
      if (i > 0) s('line', { x1: dx, x2: dx, y1: 2, y2: m.t + height, class: 'divider' }, grid);
      s('text', { x: dx + 3, y: 10, class: 'xtick strong' }, grid).textContent = dv.label;
    }
    // Hour labels every 6 hours.
    for (let i = 0; i < n; i++) {
      const l = local(times[i], tz);
      if (l.H % 6 !== 0 || slot * 6 < 26) continue;
      s('text', { x: m.l + i * slot + slot / 2, y: H - 5, class: 'xtick', 'text-anchor': 'middle' }, grid)
        .textContent = String(l.H).padStart(2, '0');
    }
    const bars = s('g', {}, svg);
    const marks = [];
    values.forEach((v, i) => {
      if (v == null) { marks.push(null); return; }
      const y0 = y(0), y1 = y(v);
      const r = Math.min(4, bw / 2, Math.abs(y1 - y0));
      const top = Math.min(y0, y1), bot = Math.max(y0, y1), xl = x(i), xr = xl + bw;
      // Rounded at the data end, square at the baseline.
      const d = v >= 0
        ? `M${xl},${bot}V${top + r}Q${xl},${top} ${xl + r},${top}H${xr - r}Q${xr},${top} ${xr},${top + r}V${bot}Z`
        : `M${xl},${top}V${bot - r}Q${xl},${bot} ${xl + r},${bot}H${xr - r}Q${xr},${bot} ${xr},${bot - r}V${top}Z`;
      const tone = v < 0 ? ' bar-negative' : v >= opts.threshold ? ' bar-high' : '';
      const p = s('path', { d, class: 'bar' + tone + (i === highlight ? ' bar-hl' : '') }, bars);
      marks.push(p);
    });
    // Label the extremes only.
    for (const [i, cls] of [[iMax, 'max'], [iMin, 'min']]) {
      if (i < 0 || (cls === 'min' && iMin === iMax)) continue;
      const v = values[i];
      const ty = v >= 0 ? y(v) - 4 : y(v) + 11;
      const tx = Math.max(m.l + 12, Math.min(W - m.r - 12, x(i) + bw / 2));
      s('text', { x: tx, y: ty, class: 'bar-label', 'text-anchor': 'middle' }, svg).textContent = axisNumber(Math.round(v));
    }
    const hit = s('rect', { x: m.l, y: 0, width: pw, height: H, class: 'hit' }, svg);
    root.prepend(svg);
    let active = -1;
    track(hit, root, (px) => {
      const i = Math.max(0, Math.min(n - 1, Math.floor((px - m.l) / slot)));
      if (active >= 0 && marks[active]) marks[active].classList.remove('bar-active');
      active = i;
      if (marks[i]) marks[i].classList.add('bar-active');
      const v = values[i];
      tip.show(m.l + i * slot + slot / 2, fmtDayHour(times[i], tz),
        [{ color: i === highlight ? 'var(--accent)' : v < 0 ? 'var(--good)' : v >= opts.threshold ? 'var(--critical)' : 'var(--muted)', shape: 'area', name: opts.name || '', value: v == null ? '–' : fmt(v) }]);
    }, () => {
      if (active >= 0 && marks[active]) marks[active].classList.remove('bar-active');
      active = -1;
      tip.hide();
    });
  }
  observeWidth(root, draw);
  if (opts.expanded) return root;
  return expandable(root, opts, columnChart);
}

export function sparkline(values, { color = 'var(--ink-2)', height = 30, highlightLast = true } = {}) {
  const W = 120, H = height;
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'spark', 'aria-hidden': 'true' });
  if (pts.length < 2) return svg;
  const vs = pts.map((p) => p[1]);
  const min = Math.min(...vs), max = Math.max(...vs);
  const x = (i) => 2 + (i / (values.length - 1)) * (W - 6);
  const y = (v) => 3 + (1 - (v - min) / (max - min || 1)) * (H - 6);
  let d = '', prev = -2;
  for (const [i, v] of pts) { d += (i === prev + 1 ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1); prev = i; }
  const p = s('path', { d, class: 'spark-line' }, svg);
  p.style.stroke = color;
  if (highlightLast) {
    const [i, v] = pts[pts.length - 1];
    const c = s('circle', { cx: x(i), cy: y(v), r: 2.6, class: 'spark-dot' }, svg);
    c.style.fill = color;
  }
  return svg;
}

const measureCtx = document.createElement('canvas').getContext('2d');
function textWidth(text, font = '600 11px -apple-system, system-ui, sans-serif') {
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

// One whole split into parts: [{name, color, value, ink}] -> tall segmented bar with shares printed where they fit.
export function segmentedBar(parts, { fmt } = {}) {
  const total = parts.reduce((a, p) => a + Math.max(0, p.value), 0);
  const root = h('div', { class: 'segbar', role: 'img',
    'aria-label': parts.map((p) => `${p.name} ${Math.round((p.value / total) * 100)}%`).join(', ') });
  const tip = tooltip(root);
  const draw = (width) => {
    root.querySelector('.segbar-row')?.remove();
    const row = h('div', { class: 'segbar-row' });
    const gaps = 2 * (parts.filter((p) => p.value > 0).length - 1);
    for (const p of parts) {
      if (!(p.value > 0)) continue;
      const share = p.value / total;
      const w = share * (width - gaps);
      const label = `${Math.round(share * 100)}%`;
      const seg = h('div', { class: 'seg', tabindex: '0' });
      seg.style.width = `${w}px`;
      seg.style.background = p.color;
      if (textWidth(label) + 10 <= w) seg.append(h('span', { class: 'seg-label' + (p.dark ? ' dark' : ''), text: label }));
      const show = () => {
        const r = seg.getBoundingClientRect(), pr = root.getBoundingClientRect();
        tip.show(r.left - pr.left + r.width / 2, p.name,
          [{ color: p.color, shape: 'area', name: `${share < 0.005 ? '<1' : Math.round(share * 100)}% of total`, value: fmt ? fmt(p.value) : String(p.value) }]);
      };
      seg.addEventListener('pointerdown', show);
      seg.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') show(); });
      seg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') tip.hide(); });
      seg.addEventListener('focus', show);
      seg.addEventListener('blur', () => tip.hide());
      row.append(seg);
    }
    root.prepend(row);
  };
  dismissers.set(root, () => tip.hide());
  observeWidth(root, draw);
  return root;
}

// A modal works in standalone iOS apps too. Redraw for orientation changes.
export function expandable(root, opts, build) {
  const title = opts.label || 'Chart';
  const button = h('button', { type: 'button', class: 'expand-chart', text: '⤢  Expand',
    'aria-label': 'Expand ' + title, onclick: () => {
      const close = h('button', { type: 'button', class: 'link-button', text: 'Done', onclick: () => dialog.close() });
      const stage = h('div', { class: 'chart-stage' });
      const dialog = h('dialog', { class: 'focus-chart', 'aria-label': title },
        h('div', { class: 'card-head' }, h('strong', { text: title }), close), stage);
      const sibling = root.parentElement?.querySelector('.legend') || root.parentElement?.nextElementSibling;
      const legend = sibling?.matches('.legend') ? sibling : null;
      if (legend) dialog.append(legend.cloneNode(true));
      const observer = new ResizeObserver(() => requestAnimationFrame(() => {
        if (stage.clientHeight) stage.replaceChildren(build({ ...opts, expanded: true, height: Math.max(108, stage.clientHeight - 52) }));
      }));
      dialog.addEventListener('close', () => {
        observer.disconnect();
        dialog.remove();
        button.focus({ preventScroll: true });
      });
      document.body.append(dialog);
      dialog.showModal();
      observer.observe(stage);
    } });
  return h('div', { class: 'plot' }, root, button);
}
