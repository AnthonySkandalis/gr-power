import { h } from './charts.js';

const api = 'https://gr-power-notifications.gr-power-notifications.workers.dev';
const preference = 'backgroundAlerts';
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let setup;
async function prepare() {
  const reg = await navigator.serviceWorker.ready;
  const r = await fetch(api+'/key', { credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(10000) });
  if (!r.ok) throw Error('Service unavailable');
  const {key} = await r.json();
  const raw = atob(key.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-key.length%4)%4));
  return { reg, key:Uint8Array.from(raw,c=>c.charCodeAt(0)), sub:await reg.pushManager.getSubscription() };
}

export function notificationSettings(saved,save) {
  const title = h('p',{class:'group-title',text:'Background notifications'});
  const section = h('div',{class:'group push-settings'});
  const note = text => h('p',{class:'small',text});
  if (!supported()) {
    section.append(note('On iPhone, add GR Power to your Home Screen, then open it from its icon. Requires iOS 16.4 or later and notification support.'));
    return [title,section];
  }
  let prefs;
  try { prefs = JSON.parse(saved(preference,'{}')); } catch { prefs = {}; }
  const morning = h('input',{type:'checkbox',checked:prefs?.morning});
  const time = h('input',{type:'time',value:prefs?.time || '08:00',required:true});
  const failures = h('input',{type:'checkbox',checked:prefs?.failures});
  const feedback = h('p',{class:'small',role:'status',text:'Connecting…'});
  const row = (text,input) => h('label',{class:'group-row'},text,input);
  const action = (text,path) => h('button',{type:'button',class:'link-button',text,disabled:true,onclick:()=>change(path)});
  const apply = action('Save notifications','/save');
  const test = action('Send Test Notification','/test');
  const remove = action('Disable on this device','/remove');
  let session;
  const busy = value => {
    for (const control of [apply,test,remove,time,morning,failures]) control.disabled = value;
    remove.hidden = !session?.sub;
  };
  async function connect() {
    try {
      setup ||= prepare();
      session = await setup;
      if (!session.sub) morning.checked = failures.checked = false;
      busy(false);
      feedback.textContent = Notification.permission === 'denied' ? 'Allow notifications in your device settings.' :
        session.sub && (morning.checked || failures.checked) ? 'Notifications saved on this device.' : 'Tap Save or Test to allow notifications.';
    } catch {
      setup = null;
      feedback.textContent = 'Cannot reach the notification service. Close settings and try again online.';
    }
  }
  async function change(path) {
    if (path === '/save' && !morning.checked && !failures.checked) {
      feedback.textContent = 'Choose a notification or tap Disable on this device.'; return;
    }
    if (!time.value && path === '/save') { time.reportValidity(); return; }
    busy(true);
    feedback.textContent = 'Working…';
    try {
      if (path !== '/remove') {
        // Request permission directly in the button gesture on iOS.
        if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted')
          throw Error('Allow GR Power notifications in device settings and try again.');
        session.sub ||= await session.reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:session.key});
      }
      const next = {morning:morning.checked,time:time.value,failures:failures.checked};
      if (session.sub) {
        const r = await fetch(api+path,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({subscription:session.sub.toJSON(),...next}),signal:AbortSignal.timeout(15000)});
        if (r.status === 429) throw Error('Too many requests. Wait before trying again.');
        if (r.status === 410 || r.status === 404) throw Error('Subscription expired. Disable notifications and enable them again.');
        if (!r.ok) throw Error('Delivery service unavailable. Please try again.');
      }
      if (path === '/remove') {
        await session.sub?.unsubscribe();
        session.sub=null;
        morning.checked = failures.checked = false;
        save(preference,'{}');
        feedback.textContent = 'Background notifications disabled.';
      } else if (path === '/save') {
        save(preference,JSON.stringify(next));
        feedback.textContent = 'Saved for this device.' + (next.morning ? ' Briefing at '+next.time+' Athens time.' : '');
      } else feedback.textContent = 'Test accepted by the push service. Check your notifications.';
    } catch (e) { feedback.textContent = e.message || 'Please try again.'; }
    finally { busy(false); }
  }
  section.append(row('Morning Market Briefing',morning),row('Time in Athens',time),
    note('Today’s Greek average, low and high prices. Delivery is checked every five minutes.'),
    row('Data update failure warning',failures),
    note('One warning per incident for failed, incomplete or overdue updates. Works with the app closed.'),
    note('Saving stores this device’s push subscription and preferences on Cloudflare. Test sends one push without enabling a schedule.'),
    apply,test,remove,feedback);
  busy(true);
  connect();
  return [title,section];
}
