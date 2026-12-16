import { HOUR, local, dayKey, addDays } from './time.js';

export const pad = n => String(n).padStart(2, '0');
export const average = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const valid = Number.isFinite;

// Each row represents one elapsed hour. Never group by a wall clock hour alone:
// Athens has two distinct 03:00s in autumn and none on the spring transition.
export function priceRows(data, from, end, tz) {
  const origin = Date.parse(data.start);
  const codes = Object.keys(data.prices);
  const rows = [];
  for (let t = from; t < end; t += HOUR) {
    const i = (t - origin) / HOUR;
    const { wd, H } = local(t, tz);
    const row = { t, date: dayKey(t, tz), hour: H, peak: wd >= 1 && wd <= 5 && H >= 8 && H < 20 };
    for (const code of codes) {
      const value = data.prices[code]?.[i];
      row[code] = valid(value) ? value : null;
    }
    rows.push(row);
  }
  return rows;
}

export function groups(rows, length) {
  const buckets = new Map();
  for (const row of rows) {
    const name = row.date.slice(0, length);
    if (!buckets.has(name)) buckets.set(name, []);
    buckets.get(name).push(row);
  }
  return [...buckets.entries()];
}

export function completeMean(rows, key) {
  return rows.every(row => valid(row[key])) ? average(rows.map(row => row[key])) : null;
}

// ENTSO-E prices are published to cents. Work in integer cents for equality.
export function spreads(rows, code) {
  const result = rows.map(r => ({
    ...r, spread: valid(r.GR) && valid(r[code]) ? (Math.round(100 * r.GR) - Math.round(100 * r[code])) / 100 : null,
  }));
  const paired = result.map(r => r.spread).filter(valid);
  const fraction = test => paired.length ? paired.filter(test).length / paired.length : null;
  return { rows: result, count: paired.length, avg: average(paired),
    premium: fraction(x => x > 0), equal: fraction(x => x === 0) };
}

export function priceCSV(rows, codes, compare, tz) {
  const header = ['utc_start', 'local_date', 'local_hour', 'timezone', 'block',
    ...codes.map(c => c + '_EUR_MWh'), 'GR_minus_' + compare + '_EUR_MWh'];
  const body = rows.map(r => [new Date(r.t).toISOString(), r.date, pad(r.hour) + ':00', tz,
    r.peak ? 'peak' : 'off_peak', ...codes.map(c => r[c]), r.spread]);
  return [header, ...body].map(r => r.join(',')).join('\r\n') + '\r\n';
}

export function comparisons(data, end, tz, code) {
  const last = end - HOUR;
  const { y, m, d } = local(last, tz);
  // Clamp 29 February to the prior February's final day.
  const prior = Date.UTC(y - 1, m, Math.min(d, new Date(Date.UTC(y - 1, m + 1, 0)).getUTCDate()), 12);
  return [end, addDays(last, -6, tz), addDays(prior, 1, tz)].map(stop => {
    const from = addDays(stop, -7, tz);
    const rows = priceRows(data, from, stop, tz);
    return { from, end: stop, avg: completeMean(rows, code), count: rows.filter(r => valid(r[code])).length, total: rows.length };
  });
}

// Preserve current published hours if the cached archive is an older snapshot.
export function mergePrices(history, data) {
  if (!history || history.generated_at === data.generated_at) return history || data;
  const shift = (Date.parse(data.start) - Date.parse(history.start)) / HOUR;
  if (shift < 0 || !Number.isInteger(shift)) return data;
  const prices = {};
  for (const [code, values] of Object.entries(data.prices)) {
    const merged = (history.prices[code] || []).slice(0, shift);
    values.forEach((value, i) => { merged[shift + i] = value; });
    prices[code] = merged;
  }
  return { start: history.start, hours: shift + data.hours, prices };
}
