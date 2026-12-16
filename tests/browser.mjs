import { chromium, webkit } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import assert from 'node:assert/strict';

const snapshot = JSON.parse(await readFile(new URL('../data.json', import.meta.url)));
const types = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.webmanifest':'application/manifest+json', '.png':'image/png', '.svg':'image/svg+xml' };
let unavailable = false;
const server = createServer(async (req, res) => {
  if (unavailable) return res.writeHead(503).end();
  const file = req.url === '/' ? 'index.html' : req.url.slice(1);
  try {
    if (!/^(icons\/)?[\w.-]+$/.test(file) || !types[extname(file)]) throw Error();
    const data = await readFile(new URL('../' + file, import.meta.url));
    res.writeHead(200, {'Content-Type':types[extname(file)]}).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const url = 'http://127.0.0.1:' + server.address().port;
const errors = [];
let browser;
try {
  browser = process.env.ENGINE === 'webkit' ? await webkit.launch() : await chromium.launch({ channel:process.env.CHANNEL || 'chrome' });
  for (const width of [390, 1280, 320]) {
    const context = await browser.newContext({ viewport:{width,height:844}, colorScheme:width===1280?'dark':'light', hasTouch:width<500 });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>{errors.push(e.message);console.error(e)});
    page.on('console',m=>{if(m.type()==='error') {errors.push(m.text());console.error(m.text())}});
    const locator = s => page.locator(s);
    const click = s => locator(s).first().click();
    const tab = name => click('button[data-tab="'+name+'"]');
    const button = name => page.getByRole('button',{name,exact:true}).first().click();
    const check = async name => {
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,name+' overflow at '+width);
      assert.doesNotMatch(await locator('#view').innerText(),/NaN|undefined|Something went wrong/);
      if (process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'/'+name+width+'.png'});
      console.log(width,name);
    };
    await page.clock.setFixedTime(new Date(snapshot.generated_at));
    // Record notification calls in this isolated context. Never prompt the tester.
    await page.addInitScript(() => {
      window.sent = [];
      window.actions = [];
      const realFetch = window.fetch;
      window.fetch = async (target,options) => {
        if (!String(target).startsWith('https://gr-power-notifications.')) return realFetch(target,options);
        const path = new URL(target).pathname;
        if (path === '/key') return Response.json({key:'A'.repeat(87)});
        window.actions.push([path,JSON.parse(options.body)]);
        return Response.json({ok:true});
      };
      window.PushManager ||= class {};
      Object.defineProperty(ServiceWorkerRegistration.prototype,'pushManager',{get:()=>({
        getSubscription:async()=>null,subscribe:async()=>({toJSON:()=>({}),unsubscribe:async()=>true}),
      })});
      window.Notification = class {
        static permission = 'granted';
        static async requestPermission() { return 'granted'; }
        constructor(title, options) { window.sent.push(options.body); }
      };
      ServiceWorkerRegistration.prototype.showNotification = async (_, options) => window.sent.push(options.body);
    });
    await page.goto(url);
    await locator('.now-hero svg').first().waitFor();
    await check('now');
    await button('2h');
    await click('.now-customize summary');
    await page.getByLabel('Generation mix',{exact:true}).uncheck();
    assert.equal(await locator('.now-mix').isVisible(),false);
    const hit = locator('.now-hero .hit');
    await hit.scrollIntoViewIfNeeded();
    const rect = await hit.boundingBox();
    await page.mouse.move(rect.x + rect.width * 0.995, rect.y + 30);
    assert.match(await locator('.now-hero .tip-head').innerText(),/23:00/);
    await click('.expand-chart');
    await locator('dialog[open] svg').first().waitFor();
    await page.setViewportSize({width:844,height:390});
    await page.waitForTimeout(150);
    assert.ok(await locator('.focus-chart .chart-svg').evaluate(e=>e.clientWidth>700));
    await page.keyboard.press('Escape');
    await page.setViewportSize({width,height:844});
    await click('#status');
    await button('Send Test Notification');
    await page.getByLabel('Morning Market Briefing').check();
    await page.getByLabel('Time in Athens').fill('07:43');
    await page.getByLabel('Data update failure warning').check();
    await button('Save notifications');
    await page.getByText(/Briefing at 07:43/).waitFor();
    await button('Disable on this device');
    await page.getByText('Background notifications disabled.').waitFor();
    const actions = await page.evaluate(()=>window.actions);
    assert.deepEqual(actions.map(a=>a[0]),['/test','/save','/remove']);
    assert.equal(actions[1][1].time,'07:43');
    assert.ok(actions[1][1].morning && actions[1][1].failures);
    await page.getByLabel('At or above €/MWh').fill('1');
    await page.getByLabel('In-app price alerts').check();
    await page.getByLabel('Also notify this device').check();
    await button('Save alerts');
    await button('Done');
    await locator('#signals').waitFor();
    await tab('prices');
    await locator('.price-heat button').first().waitFor();
    await check('prices');
    assert.equal(await page.evaluate(()=>window.sent.length),1);
    await page.getByLabel('Compare Greece with').selectOption('IT_SOUTH');
    await button('1Y');
    await locator('.price-heat button').first().waitFor();
    await check('annual');
    await button('Custom');
    const day = snapshot.generated_at.slice(0,10);
    await page.getByLabel('From',{exact:true}).fill(day);
    await page.getByLabel('Through',{exact:true}).fill(day);
    await button('Apply');
    const [download] = await Promise.all([page.waitForEvent('download'),button('Export CSV')]);
    assert.match(await readFile(await download.path(),'utf8'),/IT_SOUTH/);
    await click('.price-heat button');
    assert.match(await locator('.price-readout').innerText(),/€/);
    if (await locator('.prior-data').count()) {
      await click('.prior-data summary');
      const priorEnd = new Date(day + 'T00:00Z');
      priorEnd.setUTCFullYear(priorEnd.getUTCFullYear()-1);
      const csv = ['timestamp,eur_mwh'];
      for (let i=-180;i<=24;i++) csv.push(new Date(+priorEnd+i*3600000).toISOString()+',20');
      await locator('.prior-data input').setInputFiles({name:'prior.csv',mimeType:'text/csv',buffer:Buffer.from(csv.join('\n'))});
      await page.getByText(/hours added from prior.csv/).waitFor();
      assert.match(await locator('.price-compare').last().innerText(),/€20.00/);
      await button('Remove prior-year file');
    }
    await click('.external summary');
    await locator('.external input').setInputFiles({name:'sample.csv',mimeType:'text/csv',buffer:Buffer.from('timestamp,eur_mwh\n'+day+'T12:00Z,10')});
    await locator('.external .chart-svg').waitFor();
    await tab('power');
    await page.getByText('Residual load, MW',{exact:true}).waitFor();
    await check('power');
    await button('14D');
    for (const chip of await locator('.chips button').all()) await chip.click();
    await tab('flows');
    await check('flows');
    await page.getByLabel('Bulgaria flow hour').selectOption({index:1});
    await click('#status');
    await button('UTC');
    await button('Done');
    await page.waitForFunction(()=>navigator.serviceWorker.controller);

    // WebKit's offline emulation blocks top-level navigation before the worker.
    // Instead make all origin requests fail while the app reloads from cache.
    if (process.env.ENGINE === 'webkit') unavailable = true;
    else await context.setOffline(true);
    await page.reload();
    await locator('#banner').waitFor();
    assert.match(await locator('#banner').innerText(),/saved snapshot/);
    await tab('prices');
    await page.getByText('Using saved price history.').waitFor();
    await context.close();
    unavailable = false;
  }
  assert.deepEqual(errors,[]);
} finally { await browser?.close(); server.close(); }
