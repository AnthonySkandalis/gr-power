import { h, timeChart } from './charts.js';
import { HOUR, fmtDayHour, dayKey } from './time.js';
import { readMarket, priceSignal } from './market.js';

let imported;
export function externalMarket(state, fmtPrice) {
  const src = state.history || state.data;
  const base = Date.parse(src.start);
  const result = h('div', { role: 'status' });
  const input = h('input', { type: 'file', accept: '.csv,.json', 'aria-label': 'Import comparison prices' });
  const start = dayKey(Date.parse(state.data.start), 'UTC');
  const end = dayKey(Date.parse(state.data.start) + (state.data.hours - 1)*HOUR, 'UTC');
  const links = ['HU', 'IT-North', 'DE-LU', 'FR'].map(bzn => h('a', {
    href: 'https://api.energy-charts.info/price?' + new URLSearchParams({ bzn, start, end }),
    target: '_blank', rel: 'noopener noreferrer', text: bzn,
  }));
  function show() {
    result.replaceChildren();
    if (!imported) return;
    const { data, name } = imported;
    const indices = src.prices.GR.flatMap((v,i) => Number.isFinite(v) && data.has(base+i*HOUR) ? [i] : []);
    const clear = h('button', { type: 'button', class: 'link-button', text: 'Remove comparison', onclick: () => {
      imported = null; input.value = ''; show();
    } });
    if (!indices.length) {
      result.append('No hours overlap the available Greek prices. ', clear);
      return;
    }
    const times = Array.from({ length: indices.at(-1) - indices[0] + 1 }, (_,i) => base + (i+indices[0])*HOUR);
    const values = times.map(t => data.has(t) && Number.isFinite(src.prices.GR[(t-base)/HOUR])
      ? src.prices.GR[(t-base)/HOUR] - data.get(t) : null);
    const mean = values.reduce((s,v) => s + (v ?? 0), 0) / indices.length;
    result.append(h('h2', { text: 'Greece − ' + name }),
      h('p', { class: 'sub', text: fmtDayHour(times[0], state.tz) + ' – ' + fmtDayHour(times.at(-1), state.tz)
        + ' · ' + indices.length + '/' + times.length + ' matching hours · mean spread ' + fmtPrice(mean) + '/MWh' }),
      timeChart({ times, series: [{ name: 'GR − import', values, color: 'var(--c-violet)' }], curve: 'step',
        symmetric: true, tz: state.tz, fmt: fmtPrice, label: 'Greek minus imported price, €/MWh' }), clear);
  }
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 4000000) throw new Error('Please use a file under 4 MB.');
      imported = { name: file.name, data: readMarket(await file.text()) };
      show();
    } catch (e) { imported = null; input.value = ''; result.textContent = e.message; }
  };
  show();
  return h('details', { class: 'card external', open: !!imported },
    h('summary', { text: 'Compare another market' }),
    h('p', {}, 'Save a price file from Energy-Charts, then choose it below. Each link covers the current snapshot.'),
    h('div', { class: 'sources' }, links),
    h('p', { class: 'note' }, 'Bundesnetzagentur | SMARD.de via Energy-Charts · ',
      h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', text: 'CC BY 4.0' }),
      '. Subhourly prices are averaged over complete hours.'),
    h('p', {}, 'Or import hourly CSV from another provider. Use the header ', h('code', {text:'timestamp,eur_mwh'}),
      ' and rows like ', h('code',{text:'2026-12-16T12:00Z,98.70'}), '. Files stay on this device until reload.'),
    input, result);
}

export function updateAlerts({ state, saved, save, fmtPrice }) {
  const box = document.getElementById('signals');
  const signal = state.data && saved('alerts','off') === 'on' &&
    priceSignal(state.data, Date.now(), +saved('lowPrice','0'), +saved('highPrice','300'));
  box.hidden = !signal;
  if (!signal) return;
  const body = signal.kind + ' Greek day-ahead price · ' + fmtPrice(signal.value) + '/MWh · ' + fmtDayHour(signal.t,state.tz);
  box.textContent = body;
  const id = signal.t + '/' + signal.value;
  if (state.offline || saved('notifications','off') !== 'on' || saved('lastSignal','') === id ||
      globalThis.Notification?.permission !== 'granted') return;
  save('lastSignal',id);
  const fail = () => { save('lastSignal',''); box.textContent += ' · Device notification unavailable'; };
  const options = { body, tag: 'gr-price', icon: 'icons/icon-192.png' };
  if (navigator.serviceWorker?.controller)
    navigator.serviceWorker.ready.then(r => r.showNotification('GR Power',options)).catch(fail);
  else {
    try { new Notification('GR Power',options); } catch { fail(); }
  }
}

export function alertSettings(saved, save, render) {
  const low = h('input', { type:'number', step:'0.01', required:true, value:saved('lowPrice','0') });
  const high = h('input', { type:'number', step:'0.01', required:true, value:saved('highPrice','300') });
  const enabled = h('input', { type:'checkbox', checked:saved('alerts','off')==='on' });
  const notify = h('input', { type:'checkbox', disabled:!globalThis.Notification,
    checked:saved('notifications','off')==='on' && globalThis.Notification?.permission === 'granted' });
  const row = (text,input) => h('label', { class:'group-row' },text,input);
  const feedback = h('p', { class:'small', role:'status' });
  return h('form', { class:'group', onsubmit:async e => {
    e.preventDefault();
    if (+low.value >= +high.value) { feedback.textContent = 'Low must be less than high.'; return; }
    let permitted = false;
    if (enabled.checked && notify.checked) {
      try { permitted = await Notification.requestPermission() === 'granted'; } catch { /* in-app alerts still work */ }
    }
    feedback.textContent = enabled.checked && notify.checked && !permitted ? 'Saved in-app alerts. Device permission unavailable.' : 'Saved.';
    notify.checked = permitted;
    save('lowPrice', low.value); save('highPrice', high.value);
    save('alerts',enabled.checked?'on':'off'); save('notifications',permitted?'on':'off');
    render();
  } }, row('At or below €/MWh',low), row('At or above €/MWh',high),
  row('In-app price alerts',enabled), row('Also notify this device',notify),
  h('p',{ class:'small',text:'Checks the next 24 hours of Greek prices while the app is open. Uses the loaded snapshot. Device notifications require permission and browser support.'}),
  h('button',{class:'link-button',type:'submit',text:'Save alerts'}),feedback);
}
