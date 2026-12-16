import { readMarket } from './market.js';
import { expandable, h, timeChart } from './charts.js';
import { HOUR, DAY, startOfDay, addDays, dayKey, fmtDay, fmtHour } from './time.js';
import { pad, average, priceRows, groups, completeMean, spreads, priceCSV, comparisons, mergePrices } from './price-math.js';

const note = text => h('p', { class: 'note', text });
const decimal = value => value == null ? '–' : value.toFixed(2);
const valid = Number.isFinite;
const pct = n => n == null ? '–' : (100 * n).toFixed(1) + '%';
const midnight = (date, tz) => startOfDay(Date.parse(date + 'T12:00Z'), tz);
const interval = (from, end, tz) => [from, end - HOUR].map(t => fmtDay(t, tz, { year: true, weekday: false })).join(' – ');

function download(csv, filename) {
  const href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = h('a', { href, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}

function stats(items) {
  return h('div', { class: 'price-stats' }, items.map(([name, value]) =>
    h('div', {}, h('span', { text: name }), h('strong', { text: value }))));
}

function selector(label, zones, selected, change) {
  return h('label', { class: 'price-select' }, label, h('select', {
    onchange: e => change(e.target.value),
  }, zones.map(z => h('option', { value: z.code, selected: z.code === selected, text: z.name }))));
}

function dateForm(state, min, max, render, save) {
  const field = (label, value) => h('input', { type: 'date', min, max, required: true, value, 'aria-label': label });
  const a = field('From', state.priceDates[0]);
  const b = field('Through', state.priceDates[1]);
  b.oninput = a.oninput = () => b.setCustomValidity('');
  return h('form', { class: 'price-dates', onsubmit: e => {
    e.preventDefault();
    if (a.value > b.value) {
      b.setCustomValidity('Choose an end date on or after the start date.');
      b.reportValidity();
      return;
    }
    state.priceDates = [a.value, b.value];
    save('priceDates', state.priceDates.join(','));
    render();
  } }, h('label', {}, 'From', a), h('label', {}, 'Through', b),
  h('button', { type: 'submit', class: 'chip', text: 'Apply' }));
}

function duration(values, fmtPrice, color) {
  const sorted = values.filter(valid).sort((a, b) => b - a);
  const high = sorted[0], low = sorted.at(-1);
  const y = v => high === low ? 50 : 100 * (high - v) / (high - low);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(svg.namespaceURI, 'path');
  const path = sorted.map((v, i) => 'V' + y(v) + 'H' + (i + 1) * 100 / sorted.length).join('');
  line.setAttribute('d', 'M0 ' + y(high) + path);
  line.setAttribute('stroke', color);
  line.setAttribute('vector-effect', 'non-scaling-stroke');
  line.setAttribute('stroke-width', '2');
  line.setAttribute('fill', 'none');
  svg.append(line);
  const marker = h('i');
  const readout = h('output');
  const slider = h('input', { type: 'range', min: 1, max: sorted.length,
    value: Math.ceil(sorted.length / 2), 'aria-label': 'Duration rank' });
  function update() {
    const rank = Number(slider.value);
    marker.style.left = (rank - 0.5) * 100 / sorted.length + '%';
    readout.textContent = 'Rank ' + rank + ' of ' + sorted.length + ' · ' + fmtPrice(sorted[rank - 1]) + '/MWh';
    slider.setAttribute('aria-valuetext', readout.textContent);
  }
  slider.oninput = update;
  update();
  return h('div', { class: 'price-duration' }, readout,
    h('div', { class: 'price-plot' }, svg, marker, h('span', { text: fmtPrice(high) }), h('span', { text: fmtPrice(low) })),
    slider, h('div', { class: 'price-ends' }, 'Highest', h('span', { text: 'Lowest' })));
}

function heatmap(rows, fmtPrice, tz) {
  const days = groups(rows, 10);
  const values = rows.map(r => r.value).filter(valid);
  const min = Math.min(...values), max = Math.max(...values);
  const selection = h('output', { class: 'price-readout', text: 'Select an hour to inspect its price.' });
  const grid = h('div', { class: 'price-heat' }, h('b', { text: 'Hour' }),
    Array.from({ length: 24 }, (_, i) => h('b', { text: pad(i) })));
  const pager = h('div', { class: 'price-ends' });
  let end = days.length;
  function paint() {
    while (grid.children.length > 25) grid.lastChild.remove();
    const start = Math.max(0, end - 14);
    for (const [date, day] of days.slice(start, end).reverse()) {
      grid.append(h('b', { text: fmtDay(day[0].t, tz, { weekday: false }), title: date }));
      for (let hour = 0; hour < 24; hour++) {
        const cell = h('div');
        const matches = day.filter(r => r.hour === hour);
        if (!matches.length) cell.textContent = '×';
        for (const r of matches) {
          const label = date + ' ' + fmtHour(r.t, tz) +
            (matches.length > 1 ? ' (' + fmtHour(r.t, 'UTC') + ' UTC)' : '') +
            ' · ' + (r.value == null ? 'Missing' : fmtPrice(r.value) + '/MWh');
          const button = h('button', { type: 'button', title: label, 'aria-label': label,
            onclick: () => { selection.textContent = label; } });
          if (r.value != null) {
            const fraction = min === max ? .5 : (r.value - min) / (max - min);
            button.style.background = 'hsl(' + (220 - 192 * fraction) + ' 76% 48%)';
          }
          cell.append(button);
        }
        grid.append(cell);
      }
    }
    pager.replaceChildren(h('button', { class: 'link-button', text: 'Older', disabled: start === 0,
      onclick: () => { end = start; paint(); } }),
    interval(days[start][1][0].t, days[end - 1][1].at(-1).t + HOUR, tz),
    h('button', { class: 'link-button', text: 'Newer', disabled: end === days.length,
      onclick: () => { end = Math.min(days.length, end + 14); paint(); } }));
  }
  paint();
  return h('div', {}, pager, h('div', { class: 'price-scroll' }, grid), selection,
    h('div', { class: 'price-ends' }, fmtPrice(min), h('i', { class: 'price-scale' }), fmtPrice(max)),
    note('Gray means missing. A split cell shows both repeated hours. × marks a skipped hour.'));
}

export function priceDashboard(ctx) {
  const { state, zones, ensureHistory, render, save, segControl } = ctx;
  const preset = state.priceRange;
  const controls = segControl([['3d', '3D'], ['7d', '7D'], ['30d', '30D'], ['1y', '1Y'], ['custom', 'Custom']],
    preset, v => { state.priceRange = v; save('priceRange', v); render(); }, 'Time range');
  const available = zones.filter(z => state.data.prices?.[z.code]);
  const shown = available.filter(z => state.priceZones.has(z.code));
  if (!shown.length && available.length) {
    shown.push(available[0]);
    state.priceZones.add(available[0].code);
  }
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Bidding zones' }, available.map(z => {
    const on = state.priceZones.has(z.code);
    const key = h('span', { class: 'key key-line' });
    key.style.setProperty('--k', z.color);
    return h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(on),
      onclick: () => {
        if (on && shown.length === 1) return;
        on ? state.priceZones.delete(z.code) : state.priceZones.add(z.code);
        save('priceZones', JSON.stringify([...state.priceZones]));
        render();
      },
    }, key, z.short);
  }));
  const holder = h('div', { class: 'price-dashboard' }, h('div', { class: 'empty', text: 'Loading price history…' }));
  async function load() {
    let history;
    try { history = await ensureHistory(); } catch { /* The recent snapshot still works offline. */ }
    if (!holder.isConnected) return;
    const source = mergePrices(history, state.data);
    holder.replaceChildren();
    if (history && state.historyCached) holder.append(note('Using saved price history.'));
    if (!history) holder.append(note('History unavailable. Showing the recent snapshot only.'));
    if (history && history.generated_at !== state.data.generated_at)
      holder.append(note('History and recent prices come from different snapshots. Recent data takes precedence.'));
    drawPrices(holder, source, shown, ctx);
  }
  load().catch(error => {
    console.error(error);
    holder.replaceChildren(note('Could not display prices. Try refreshing the data.'));
  });
  return [h('div', { class: 'filters price-range' }, controls), chips, holder];
}

function drawPrices(holder, source, shown, ctx) {
  const { state, zones, render, save, saved, card, tableView, legend, fmtPrice } = ctx;
  const { tz, priceRange: preset } = state;
  const origin = Date.parse(source.start);
  const vectors = Object.values(source.prices);
  const first = Math.min(...vectors.map(v => v.findIndex(valid)).filter(i => i >= 0));
  const last = Math.max(...vectors.map(v => v.findLastIndex(valid)));
  if (!shown.length || last < 0) { holder.append(note('No published prices.')); return; }
  const min = dayKey(origin + first * HOUR, tz), max = dayKey(origin + last * HOUR, tz);
  const today = Math.floor(Date.now() / HOUR) * HOUR;
  const anchor = Math.min(today, origin + last * HOUR);
  const daysBack = { '3d': 1, '7d': 6, '30d': 29, '1y': 364 };
  let from = addDays(anchor, -(daysBack[preset] ?? 6), tz);
  let end = Math.min(addDays(anchor, preset === '3d' ? 2 : 1, tz), addDays(origin + last * HOUR, 1, tz));
  if (preset === 'custom') {
    const dates = state.priceDates || saved('priceDates', '').split(',');
    const safeDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date) && valid(Date.parse(date)) && dayKey(midnight(date, tz), tz) === date;
    state.priceDates = dates.length === 2 && dates.every(safeDate) && min <= dates[0] && dates[0] <= dates[1] && dates[1] <= max
      ? dates : [dayKey(Math.max(from, midnight(min, tz)), tz), dayKey(end - HOUR, tz)];
    holder.append(dateForm(state, min, max, render, save));
    from = midnight(state.priceDates[0], tz);
    end = addDays(midnight(state.priceDates[1], tz), 1, tz);
  }
  if (from < midnight(min, tz)) {
    from = midnight(min, tz);
    holder.append(note('Available history starts ' + min + '.'));
  }
  if (anchor < today && preset !== 'custom') holder.append(note('Prices available through ' + max + '.'));
  const rows = priceRows(source, from, end, tz);
  if (!rows.length) { holder.append(note('No prices in this period.')); return; }
  const daily = rows.length > 31 * 24 + 1;
  const days = groups(rows, 10);
  const times = daily ? days.map(([, g]) => g[0].t) : rows.map(r => r.t);
  const seriesFor = (data, key) => daily ? groups(data, 10).map(([, g]) => completeMean(g, key)) : data.map(r => r[key]);
  const chart = (series, label, symmetric = false) => series.some(s => s.values.some(valid))
    ? timeChart({ times, series, step: daily ? DAY : HOUR, fmt: fmtPrice, tz, now: Date.now(), height: 210,
      curve: times.length <= 8 * 24 && !daily ? 'step' : 'linear', showYear: daily, label, symmetric })
    : note('No ' + (daily ? 'complete days' : 'prices') + ' in this range.');
  const series = shown.map(z => ({
    name: z.name, color: z.color, width: z.code === 'GR' ? 2.25 : 1.75, values: seriesFor(rows, z.code),
  })).sort((a, b) => (a.name === 'Greece') - (b.name === 'Greece'));
  const range = interval(from, end, tz) + ' · ' + (tz === 'UTC' ? 'UTC' : 'Athens');
  const head = shown.map(z => z.short);
  const averages = (title, length) => tableView(title, ['Period', ...head],
    groups(rows, length).reverse().map(([name, g]) => [name, ...shown.map(z => decimal(completeMean(g, z.code)))]));
  const avgRows = rows.filter(r => r.t <= today);
  const avgs = shown.map(z => {
    const values = avgRows.map(r => r[z.code]).filter(valid);
    return { ...z, value: average(values), count: values.length };
  });
  const maxAbs = Math.max(1, ...avgs.map(z => Math.abs(z.value)));
  const controls = h('div', { class: 'card-head' }, h('h2', { text: 'Day-ahead prices' }));
  holder.append(card(controls, range + ' · ' + (daily ? 'daily' : 'hourly') + ' · €/MWh',
    chart(series, 'Day-ahead prices by bidding zone'), legend(shown),
    averages('Daily averages', 10), averages('Monthly averages', 7), averages('Annual averages', 4),
    note('Calendar periods are limited to the selected dates. A dash means at least one hour is missing.')),
  card('Average over the period', 'Published hours through the current hour, €/MWh',
    h('div', { class: 'list' }, avgs.map(z => {
      const bar = h('i');
      bar.style.width = Math.abs(z.value) / maxAbs * 100 + '%';
      bar.style.background = z.color;
      return h('div', { class: 'row plain' }, h('span', { class: 'name', text: z.name }),
        h('span', { class: 'num' }, fmtPrice(z.value), h('small', { text: z.count + '/' + avgRows.length + ' h' })),
        h('span', { class: 'meter' }, bar));
    })),
    tableView('Baseload, peak and off-peak', ['Zone', 'Base', 'Peak', 'Off-peak'], shown.map(z => [z.short,
      ...[rows, rows.filter(r => r.peak), rows.filter(r => !r.peak)].map(g => decimal(completeMean(g, z.code)))])),
    note('Blocks cover the whole selection, including future prices. Base includes all hours. Peak uses weekdays 08:00–20:00 in the displayed time zone. Off-peak covers the rest. Empty or incomplete blocks show a dash.')));

  const neighbours = zones.filter(z => z.code !== 'GR' && source.prices[z.code]);
  const neighbour = neighbours.find(z => z.code === state.spreadZone) || neighbours[0];
  const spread = spreads(rows, neighbour?.code);
  if (neighbour) {
    const label = 'GR − ' + neighbour.short;
    holder.append(card('Price spread', range + ' · €/MWh',
      selector('Compare Greece with', neighbours, neighbour.code, code => { state.spreadZone = code; render(); }),
      stats([['Mean spread', fmtPrice(spread.avg)], ['GR higher', pct(spread.premium)], ['Equal prices', pct(spread.equal)]]),
      chart([{ name: label, color: 'var(--c-violet)', values: seriesFor(spread.rows, 'spread') }], label, true),
      note(label + ' · ' + spread.count + '/' + rows.length + ' paired hours. Positive means Greece costs more. Equality is to the cent. ' +
        (daily ? 'Chart shows complete daily means.' : 'Chart shows hourly spreads.')),
      tableView('Daily spreads', ['Day', 'Mean', 'Paired hours'], groups(spread.rows, 10).reverse().map(([k, g]) =>
        [k, decimal(completeMean(g, 'spread')), g.filter(r => valid(r.spread)).length + '/' + g.length]))));
    controls.append(h('button', { type: 'button', class: 'link-button', text: 'Export CSV',
      onclick: () => download(priceCSV(spread.rows, Object.keys(source.prices), neighbour.code, tz),
        'prices-' + rows[0].date + '-' + rows.at(-1).date + '.csv') }));
  }

  const zone = shown.find(z => z.code === state.detailZone) || shown[0];
  const comparison = comparisons(source, end, tz, zone.code);
  // A rolling one-year archive may have no complete prior-year week.
  // Local supplements are used only for absent hours of the selected market.
  const prior = comparison[2];
  const supplement = state.supplements?.[zone.code];
  const file = h('input', { type: 'file', accept: '.csv,.json', 'aria-label': 'Import prior-year prices for ' + zone.name });
  const feedback = h('p', { class: 'note', role: 'status' });
  const supplemental = h('details', { class: 'prior-data', open: !!supplement },
    h('summary', { text: 'Add missing prior-year hours for ' + zone.name }),
    note('Local file only. Use hourly CSV with timestamp,eur_mwh and a UTC offset, or Energy-Charts price JSON. Existing prices take precedence. Cleared on reload.'),
    file, feedback);
  file.onchange = async () => {
    const input = file.files[0];
    if (!input) return;
    try {
      if (input.size > 4000000) throw new Error('Use a file under 4 MB.');
      const prices = readMarket(await input.text());
      if (![...prices.keys()].some(t => t >= prior.from && t < prior.end))
        throw new Error('No matching hours in the previous-year week.');
      state.supplements ??= {};
      state.supplements[zone.code] = { prices, name: input.name };
      render();
    } catch (e) { feedback.textContent = e.message; file.value = ''; }
  };
  if (supplement) {
    const values = priceRows(source, prior.from, prior.end, tz).map(r => r[zone.code] ?? supplement.prices.get(r.t));
    const count = values.filter(valid).length;
    feedback.textContent = (count - prior.count) + ' hours added from ' + supplement.name;
    prior.count = count;
    prior.avg = count === prior.total ? average(values) : null;
    supplemental.append(h('button', { type: 'button', class: 'link-button', text: 'Remove prior-year file',
      onclick: () => { delete state.supplements[zone.code]; render(); } }));
  }
  const names = ['Selected week', 'Previous week', 'Previous year'];
  const current = comparison[0].avg;
  const values = rows.map(r => r[zone.code]);
  const heatRows = rows.map(r => ({ ...r, value: r[zone.code] }));
  const detail = (title, build) => values.some(valid)
    ? expandable(build(), { label: zone.name + ' · ' + title + ' · €/MWh' }, build)
    : note('No published prices in this range.');
  holder.append(card('Weekly comparisons', 'Seven days ending on the last selected date, €/MWh',
    selector('Analysis market', shown, zone.code, code => { state.detailZone = code; render(); }),
    comparison.map(({ from, end, avg, count, total }, i) => {
      const change = avg == null || current == null ? null : current - avg;
      return h('div', { class: 'price-compare' },
        h('div', {}, names[i], h('small', { text: interval(from, end, tz) })),
        h('div', {}, fmtPrice(avg), h('small', { text: count + '/' + total + ' h' })),
        h('strong', { text: i && change != null ? (change > 0 ? '+' : '') + fmtPrice(change) : '–' }));
    }),
    note('Change is the selected week minus each comparison week. A full week is required. History starts ' + min + '.'),
    prior.count < prior.total || supplement ? supplemental : null),
  card('Price duration curve', zone.name + ' · ' + rows.filter(r => valid(r[zone.code])).length + '/' + rows.length + ' hours, highest to lowest',
    detail('Price duration curve', () => duration(values, fmtPrice, zone.color))),
  card('Price heatmap', zone.name + ' · €/MWh · ' + (tz === 'UTC' ? 'UTC' : 'Athens'),
    detail('Price heatmap', () => heatmap(heatRows, fmtPrice, tz))));
}
