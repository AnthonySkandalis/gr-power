// Time zone helpers. The data is in UTC; the page shows it in the chosen zone (Athens or UTC).

const HOUR = 3600e3;
const DAY = 864e5;
export { HOUR, DAY };

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const formatters = new Map();
function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatters.set(tz, f);
  }
  return f;
}

// Offset of `tz` from UTC at instant `ms`, in minutes.
function exactOffset(ms, tz) {
  const parts = {};
  for (const p of formatter(tz).formatToParts(new Date(ms))) parts[p.type] = p.value;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

// Cached per UTC day: one Intl call per day boundary, exact calls only on days the offset changes.
const offsets = new Map();
export function offset(ms, tz) {
  if (tz === 'UTC') return 0;
  const day = Math.floor(ms / DAY);
  const key = `${tz}|${day}`;
  let pair = offsets.get(key);
  if (!pair) {
    pair = [exactOffset(day * DAY, tz), exactOffset(day * DAY + DAY - 1000, tz)];
    offsets.set(key, pair);
  }
  return pair[0] === pair[1] ? pair[0] : exactOffset(ms, tz);
}

// Calendar fields of instant `ms` in `tz`.
export function local(ms, tz) {
  const d = new Date(ms + offset(ms, tz) * 60000);
  return {
    y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(),
    H: d.getUTCHours(), M: d.getUTCMinutes(), wd: d.getUTCDay(),
  };
}

const pad = (n) => String(n).padStart(2, '0');

export function dayKey(ms, tz) {
  const l = local(ms, tz);
  return `${l.y}-${pad(l.m + 1)}-${pad(l.d)}`;
}

export function monthKey(ms, tz) {
  const l = local(ms, tz);
  return `${l.y}-${pad(l.m + 1)}`;
}

// The instant of local midnight on the local day containing `ms`.
export function startOfDay(ms, tz) {
  const l = local(ms, tz);
  let t = Math.floor(ms / 60000) * 60000 - (l.H * 60 + l.M) * 60000;
  // A daylight-saving change between midnight and `ms` leaves us an hour off: step to the real midnight.
  for (let i = 0; i < 2; i++) {
    const h = local(t, tz).H;
    if (h === 0) break;
    t += h > 12 ? HOUR : -HOUR;
  }
  return t;
}

export function addDays(ms, n, tz) {
  // Noon avoids daylight-saving edges; then snap back to that day's midnight.
  return startOfDay(startOfDay(ms, tz) + n * DAY + 12 * HOUR, tz);
}

export function fmtHour(ms, tz) {
  const l = local(ms, tz);
  return `${pad(l.H)}:${pad(l.M)}`;
}

export function fmtDay(ms, tz, { weekday = true, year = false } = {}) {
  const l = local(ms, tz);
  return `${weekday ? WEEKDAYS[l.wd] + ' ' : ''}${l.d} ${MONTHS[l.m]}${year ? ' ' + l.y : ''}`;
}

export function fmtDayHour(ms, tz) {
  return `${fmtDay(ms, tz)}, ${fmtHour(ms, tz)}`;
}

export function fmtMonth(ms, tz, { year = false } = {}) {
  const l = local(ms, tz);
  return `${MONTHS[l.m]}${year ? ' ' + l.y : ''}`;
}

// "Today", "Yesterday", "Tomorrow" or the date, for the local day of `ms` relative to `now`.
export function relativeDay(ms, now, tz) {
  const diff = Math.round((startOfDay(ms, tz) - startOfDay(now, tz)) / DAY);
  if (diff === 0) return 'Today';
  if (diff === -1) return 'Yesterday';
  if (diff === 1) return 'Tomorrow';
  return fmtDay(ms, tz);
}
