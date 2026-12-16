import { HOUR, addDays, dayKey, fmtDay, fmtHour, startOfDay } from '../time.js';

const zone = 'Europe/Athens';
export function due(now, time, last, enabledAt) {
  const day = dayKey(now, zone);
  if (day === last) return false;
  // Find the first matching local minute. On a spring clock jump use
  // the first available minute after the missing hour.
  const [hour, minute] = time.split(':').map(Number);
  const midnight = startOfDay(now, zone);
  let target = midnight + hour * HOUR + minute * 60000;
  if (fmtHour(target, zone) < time) target += HOUR;
  else if (fmtHour(target, zone) > time) {
    target -= HOUR;
    if (fmtHour(target, zone) !== time) target = midnight + 3 * HOUR;
  }
  return target >= enabledAt && now >= target && now - target < 30 * 60000;
}

export function failure(data, now) {
  if (!data) return 'GR Power cannot read the latest snapshot.';
  const run = data.last_run;
  if (run?.status === 'failed') return 'The latest data update failed.';
  if (run?.status === 'completed_with_errors') return 'The update finished with errors. Some readings may be missing.';
  if (run?.status === 'running' && now - Date.parse(run.started_at) > 4 * HOUR)
    return 'The update has been running for over four hours.';
  if (now - Date.parse(data.generated_at) > 15 * HOUR)
    return 'The latest snapshot is over 15 hours old. An update may have been missed.';
  return null;
}

export function briefing(data, now) {
  const start = startOfDay(now, zone);
  const end = addDays(now, 1, zone);
  const title = 'Morning Market Briefing · ' + fmtDay(now, zone);
  const values = [];
  for (let t = start; t < end; t += HOUR) {
    const price = data?.prices?.GR?.[(t - Date.parse(data?.start)) / HOUR];
    if (Number.isFinite(price)) values.push({ price, t });
  }
  const total = (end - start) / HOUR;
  if (values.length !== total) return { title, body: 'Greek day-ahead prices incomplete · ' + values.length + '/' + total + ' hours available.' };
  const average = values.reduce((s,v) => s + v.price, 0) / total;
  values.sort((a,b) => a.price - b.price);
  const at = v => '€' + v.price.toFixed(2) + ' at ' + fmtHour(v.t,zone);
  return { title, body: 'Greece · €' + average.toFixed(2) + '/MWh avg. Low ' + at(values[0]) +
    ' · High ' + at(values.at(-1)) + ' (Athens).' + (failure(data,now) ? ' Check update status.' : '') };
}

export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    const approved = ['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com'];
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
      approved.includes(url.hostname) && url.pathname.length > 1 && sub.endpoint === url.href &&
      /^[A-Za-z0-9_-]{87}=?$/.test(sub.keys.p256dh) && /^[A-Za-z0-9_-]{22}={0,2}$/.test(sub.keys.auth);
  } catch { return false; }
}

export function plan(device, data, now, unreadable) {
  const messages = [];
  const day = dayKey(now, zone);
  if (device.morning && due(now, device.time, device.day, device.enabledAt))
    messages.push({ ...briefing(data,now), tag:'morning', day });
  const problem = failure(unreadable ? null : data,now);
  if (device.failures && problem && !device.warned)
    messages.push({ title:'GR Power · Data update warning', body:problem, tag:'update' });
  return { messages, healthy: !problem };
}
