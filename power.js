// Inputs are hourly MW. A missing reading is never evidence of zero output.
export function strictSum(values) {
  return values.length && values.every(Number.isFinite)
    ? values.reduce((sum, v) => sum + v, 0) : null;
}

export function windSolar(series, i) {
  const wind = ['B18', 'B19'].filter(k => series?.[k]);
  return wind.length ? strictSum([series.B16?.[i], ...wind.map(k => series[k][i])]) : null;
}

export function difference(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) ? a - b : null;
}

export function residual(load, series, i) {
  return difference(load?.[i], windSolar(series, i));
}

// Largest one-hour rise between the supplied endpoints inclusive.
// Do not compare incomplete evenings against each other.
export function eveningRamp(values) {
  if (values.length < 2 || !values.every(Number.isFinite)) return null;
  let best = { mw: 0 };
  for (let i = 1; i < values.length; i++) {
    const mw = values[i] - values[i - 1];
    if (mw > best.mw) best = { mw, start: i - 1 };
  }
  return best;
}

// All flows are positive out of Greece. A reported zero in both directions
// differs from an unavailable interconnector observation.
export function net(series, i) {
  return difference(series?.out?.[i], series?.in?.[i]);
}

export function netImports(flows, borders, i) {
  const sum = strictSum(borders.map(b => net(flows?.[b.code]?.physical, i)));
  return sum === null ? null : sum === 0 ? 0 : -sum;
}

// NTC is a commercial limit. Compare it with the net schedule, not the
// physical flow. These estimates do not account for allocations or outages.
export function capacity(limit, schedule) {
  if (!(limit >= 0) || !Number.isFinite(limit) || !Number.isFinite(schedule)) return null;
  const used = Math.max(0, schedule);
  return { ratio: limit ? used / limit : null, margin: limit - used };
}

export function flowMetrics(data, code, i) {
  const b = data.flows?.[code];
  const physical = net(b?.physical, i);
  const scheduled = net(b?.scheduled, i);
  const spread = difference(data.prices?.GR?.[i], data.prices?.[code]?.[i]);
  return {
    physical, scheduled, spread,
    deviation: difference(physical, scheduled),
    counter: spread == null || !physical || !spread ? null : spread * physical > 0,
    imports: capacity(b?.ntc?.in?.[i], scheduled == null ? null : -scheduled),
    exports: capacity(b?.ntc?.out?.[i], scheduled),
  };
}
