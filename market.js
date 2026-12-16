import { HOUR } from './time.js';

// Compare local exports without uploading them or polling another endpoint.
export function readMarket(text) {
  const clean = text.trim();
  const prices = new Map();
  function insert(t, v) {
    if (!Number.isFinite(t) || t % HOUR || !Number.isFinite(v) || prices.has(t))
      throw new Error('Use unique hourly timestamps with a UTC offset and numeric EUR/MWh prices.');
    prices.set(t, v);
  }
  if (clean.startsWith('{')) {
    const { unix_seconds: times, price, unit } = JSON.parse(clean);
    if (!Array.isArray(times) || !Array.isArray(price) || price.length !== times.length ||
        !/^EUR\/MWh$/i.test(String(unit).replace(/\s/g, ''))) throw new Error('Expected Energy-Charts price JSON in EUR/MWh.');
    const buckets = new Map();
    let step = HOUR;
    for (let i = 0; i < times.length; i++) {
      const t = times[i] * 1000;
      if (!Number.isFinite(times[i]) || t % 900000 || (i && times[i] <= times[i - 1]))
        throw new Error('Invalid or duplicate market interval.');
      if (i) step = Math.min(step, t - times[i-1]*1000);
      const hour = Math.floor(t / HOUR) * HOUR;
      if (!buckets.has(hour)) buckets.set(hour, []);
      buckets.get(hour).push({ offset: t-hour, value: price[i] });
    }
    const size = HOUR / step;
    if (![1, 2, 4].includes(size)) throw new Error('Incomplete market intervals.');
    for (const [t, values] of buckets) {
      if (values.length === size && values.every((x,i) => x.offset === i*step && Number.isFinite(x.value)))
        insert(t, values.reduce((a,b) => a+b.value, 0) / size);
    }
  } else {
    const [head, ...rows] = clean.split(/\r?\n/);
    if (head.trim().toLowerCase() !== 'timestamp,eur_mwh') throw new Error('Expected timestamp,eur_mwh as the first line.');
    for (const line of rows) {
      const [stamp, value, ...extra] = line.trim().split(',');
      if (extra.length || !/(Z|[+-]\d\d:\d\d)$/.test(stamp) || !value?.trim())
        throw new Error('Expected one timestamp with UTC offset and one price per line.');
      insert(Date.parse(stamp), Number(value));
    }
  }
  if (!prices.size) throw new Error('No complete hourly prices found.');
  return prices;
}

export function priceSignal(data, now, low, high) {
  const start = Date.parse(data.start);
  const index = Math.floor((now - start) / HOUR);
  if (index < 0 || !Number.isFinite(index)) return null;
  const prices = data.prices?.GR || [];
  for (let i = index; i < Math.min(index + 24, prices.length); i++) {
    const value = prices[i];
    if (Number.isFinite(value) && (value <= low || value >= high))
      return { t: start + i * HOUR, value, kind: value <= low ? 'Low' : 'High' };
  }
  return null;
}
