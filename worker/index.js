import { DurableObject } from 'cloudflare:workers';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { due, plan, validSubscription } from './briefing.js';

const origin = 'https://anthonyskandalis.github.io';
const source = 'https://raw.githubusercontent.com/AnthonySkandalis/gr-power/gh-pages/data.json';
const cors = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};
const response = (data, status=200) => Response.json(data, { headers:cors, status });
const store = env => env.STORE.getByName('gr-power');
const hash = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),
  b=>b.toString(16).padStart(2,'0')).join('');

async function readInput(req) {
  if (!req.body) return null;
  const reader = req.body.getReader();
  const bytes = new Uint8Array(4096);
  let length = 0;
  while (true) {
    const {value,done} = await reader.read();
    if (done) return JSON.parse(new TextDecoder().decode(bytes.subarray(0,length)));
    if (length + value.length > bytes.length) { await reader.cancel(); return null; }
    bytes.set(value,length);
    length += value.length;
  }
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (path === '/key' && req.method === 'GET') return response({ key:await store(env).publicKey() });
    if (req.headers.get('Origin') !== origin) return response({},403);
    if (req.method === 'OPTIONS') return new Response(null,{headers:cors});
    if (req.method !== 'POST' || !['/save','/test','/remove'].includes(path)) return response({},404);
    if (!req.headers.get('Content-Type')?.startsWith('application/json') ||
        Number(req.headers.get('Content-Length')) > 4096)
      return response({},400);
    const input = await readInput(req).catch(()=>null);
    if (!validSubscription(input?.subscription)) return response({error:'Unsupported push subscription.'},400);
    if (path === '/save' && (typeof input.morning !== 'boolean' || typeof input.failures !== 'boolean' ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.time) || !(input.morning || input.failures)))
      return response({error:'Choose a time and at least one notification.'},400);
    const status = await store(env).change(path,input,await hash(req.headers.get('CF-Connecting-IP') || 'local'));
    return response({ok:status===200},status);
  },
  async scheduled(event,env) { await store(env).tick(); },
};

async function send(key,subscription,payload) {
  try {
    const request = await buildPushPayload({
      data:payload, options:{ ttl:payload.tag === 'test' ? 120 : 3600, urgency:'high', topic:payload.tag }
    },subscription,{subject:origin+'/gr-power/',publicKey:key.public,privateKey:key.jwk.d});
    const res = await fetch(subscription.endpoint,{ ...request, redirect:'manual', signal:AbortSignal.timeout(8000) });
    await res.body?.cancel();
    return res.ok ? 200 : res.status >= 400 ? res.status : 502;
  } catch { return 502; }
}

// The private signing key and subscriptions never leave this storage namespace.
export class Notifications extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.db = ctx.storage;
    ctx.blockConcurrencyWhile(async()=>{
      this.key = await this.db.get('signing');
      if (!this.key) {
        const pair = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
        this.key = { jwk:await crypto.subtle.exportKey('jwk',pair.privateKey),
          public:btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey))))
            .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'') };
        await this.db.put('signing',this.key);
      }
    });
  }
  publicKey() { return this.key.public; }

  async change(path,input,ip) {
    const { subscription, morning, failures, time } = input;
    const id = 'device:'+await hash(subscription.endpoint);
    const now = Date.now();
    const status = await this.db.transaction(async tx=>{
      const old = await tx.get(id);
      if (old && (old.subscription.keys.auth !== subscription.keys.auth ||
          old.subscription.keys.p256dh !== subscription.keys.p256dh)) return 403;
      if (path === '/remove') { await tx.delete(id); return 200; }
      const rateKey = 'rate:'+ip;
      let rate = await tx.get(rateKey);
      if (!rate || rate.until <= now) rate = { until:now+600000, count:0 };
      if (rate.count >= 20 || (path === '/test' && rate.nextTest > now)) return 429;
      rate.count++;
      if (path === '/test') rate.nextTest = now+30000;
      await tx.put(rateKey,rate);
      if (path === '/save') {
        await tx.put(id,{ ...old, subscription, morning, failures, time,
          enabledAt:old?.morning && time === old.time ? old.enabledAt : Math.floor(now/60000)*60000,
          warned:!!(failures && old?.warned), revision:crypto.randomUUID() });
      }
      return 200;
    });
    if (status !== 200 || path !== '/test') return status;
    return send(this.key,subscription,{tag:'test',title:'GR Power',body:'Test notification received. Background delivery is working.'});
  }

  async tick() {
    const now = Date.now();
    for (const [k,v] of await this.db.list({prefix:'rate:'})) if (v.until <= now) await this.db.delete(k);
    const devices = await this.db.list({prefix:'device:'});
    if (!devices.size) return;
    let snapshot = await this.db.get('summary');
    const dueSoon = [...devices.values()].some(d=>d.morning && due(now,d.time,d.day,d.enabledAt));
    // Revalidate the already published JSON only. No new ENTSO-E jobs.
    if (dueSoon || ([...devices.values()].some(d=>d.failures) && (!snapshot || now-snapshot.checked >= 30*60000))) {
      try {
        const headers = snapshot?.etag ? {'If-None-Match':snapshot.etag} : {};
        const r = await fetch(source,{ headers, signal:AbortSignal.timeout(10000) });
        if (r.status !== 304 || !snapshot?.data) {
          if (!r.ok) throw Error();
          const d = await r.json();
          if (!Number.isFinite(Date.parse(d.generated_at)) || !Number.isFinite(Date.parse(d.start)) ||
              !Array.isArray(d.prices?.GR) || d.prices.GR.length !== d.hours) throw Error();
          snapshot = { etag:r.headers.get('etag'), data:{ generated_at:d.generated_at,start:d.start,
            last_run:{status:d.last_run?.status,started_at:d.last_run?.started_at},prices:{GR:d.prices.GR} } };
        }
        snapshot.errors = 0;
      } catch {
        snapshot ||= {};
        snapshot.errors = (snapshot.errors || 0)+1;
      }
      snapshot.checked = now;
      await this.db.put('summary',snapshot);
    }
    if (!snapshot) return;
    let sent = 0;
    for (const [id,device] of devices) {
      const {messages,healthy} = plan(device,snapshot.data,now,snapshot.errors>=2);
      if (healthy && device.warned && !snapshot.errors) {
        device.warned = false;
        await this.db.put(id,device);
      }
      for (const m of messages) {
        if (m.tag === 'update' && !snapshot.data && snapshot.errors < 2) continue;
        if (sent++ >= 40) return;
        const current = await this.db.get(id);
        if (current?.revision !== device.revision) break;
        const code = await send(this.key,device.subscription,m);
        await this.db.transaction(async tx=>{
          const latest = await tx.get(id);
          if (latest?.revision !== device.revision) return;
          if (code === 404 || code === 410) await tx.delete(id);
          else if (code === 200) {
            if (m.tag === 'morning') latest.day = m.day;
            else latest.warned = true;
            await tx.put(id,latest);
          }
        });
      }
    }
  }
}
