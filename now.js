import { HOUR, addDays, fmtHour, local, offset } from './time.js';

export function average(values) {
  if (!values.length || !values.every(Number.isFinite)) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

// Compare the same clock hour. Skip a missing spring hour or ambiguous autumn pair.
export function yesterday(ms, tz) {
  const hour = local(ms, tz).H;
  let match = null;
  for (let t = addDays(ms, -1, tz), end = addDays(ms, 0, tz); t < end; t += HOUR) {
    if (local(t, tz).H !== hour) continue;
    if (match !== null) return null;
    match = t;
  }
  return match;
}

// Disambiguate repeated wall times when clocks go back.
export function clock(ms, tz) {
  const time = fmtHour(ms, tz);
  if ([ms - HOUR, ms + HOUR].some(t => fmtHour(t, tz) === time)) {
    return time + ' UTC+' + offset(ms, tz) / 60;
  }
  return time;
}

export function extremes(values, length = 1) {
  if (!Number.isInteger(length) || length < 1 || length > values.length || average(values) == null) return null;
  let low, high;
  for (let i = 0; i <= values.length - length; i++) {
    // DAM observations are quoted to cents. Keep the first window on ties.
    const cents = values.slice(i, i + length).reduce((s, v) => s + Math.round(v * 100), 0);
    const candidate = { index: i, value: cents / (100 * length) };
    if (!low || candidate.value < low.value) low = candidate;
    if (!high || candidate.value > high.value) high = candidate;
  }
  return { low, high };
}

export function rank(zones, price) {
  if (!Number.isFinite(price)) return null;
  const reported = zones.filter(z => Number.isFinite(z.v));
  return {
    position: 1 + reported.filter(z => z.v < price).length,
    tied: reported.filter(z => z.v === price).length > 1,
    count: reported.length,
  };
}

export function change(value, reference) {
  if (!Number.isFinite(value) || !Number.isFinite(reference)) return null;
  const delta = value - reference;
  return { delta, percent: reference > 0 ? 100 * delta / reference : null };
}
