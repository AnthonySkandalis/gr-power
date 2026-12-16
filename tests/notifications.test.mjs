import test from 'node:test';
import assert from 'node:assert/strict';
import { briefing, due, failure, plan, validSubscription } from '../worker/briefing.js';
import { HOUR } from '../time.js';

const now = Date.parse('2026-12-16T06:02Z');
const data = {generated_at:new Date(now).toISOString(),start:'2026-12-15T22:00Z',
  prices:{GR:Array.from({length:24},(_,i)=>i)},last_run:{status:'succeeded'}};
const device = {morning:true,failures:true,enabledAt:now-HOUR,time:'08:01'};

test('Athens time is per device, delivered once, with a bounded catch-up window',()=>{
  assert.equal(plan(device,data,now,false).messages.length,1);
  assert.equal(plan({...device,time:'08:03'},data,now,false).messages.length,0);
  assert.equal(plan({...device,day:'2026-12-16'},data,now,false).messages.length,0);
  assert.equal(due(now+HOUR,'08:01',null,0),false);
  assert.equal(due(now,'08:00',null,now),false);
});
test('Spring gap and repeated autumn hour have deterministic delivery',()=>{
  assert.ok(due(Date.parse('2026-03-29T01:00Z'),'03:45',null,0));
  assert.ok(due(Date.parse('2026-10-25T00:45Z'),'03:45',null,0));
  assert.ok(!due(Date.parse('2026-10-25T01:45Z'),'03:45',null,0));
  assert.ok(due(Date.parse('2026-07-01T05:00Z'),'08:00',null,0));
});
test('Daily figures require full local coverage',()=>{
  assert.match(briefing(data,now).body,/11.50.*0.00 at 00:00.*23.00 at 23:00/);
  assert.match(briefing({...data,prices:{GR:[0]}},now).body,/1\/24/);
  assert.match(briefing(null,Date.parse('2026-03-29T06:00Z')).body,/0\/23/);
  assert.match(briefing(null,Date.parse('2026-10-25T06:00Z')).body,/0\/25/);
});
test('Failure, partial, overdue and stuck updates warn once until recovery',()=>{
  for (const status of ['failed','completed_with_errors','running']) {
    const bad={...data,last_run:{status,started_at:new Date(now-5*HOUR).toISOString()}};
    assert.ok(failure(bad,now));
    assert.equal(plan({...device,morning:false},bad,now,false).messages.length,1);
    assert.equal(plan({...device,morning:false,warned:true},bad,now,false).messages.length,0);
  }
  assert.equal(failure(data,now),null);
  assert.ok(failure(data,now+16*HOUR));
  assert.ok(plan({...device,warned:true},data,now,false).healthy);
});
test('Push requests are confined to known HTTPS provider endpoints',()=>{
  const keys={auth:'a'.repeat(22),p256dh:'B'.repeat(87)};
  assert.ok(validSubscription({endpoint:'https://web.push.apple.com/Q',keys}));
  assert.ok(!validSubscription({endpoint:'https://example.com/Q',keys}));
  assert.ok(!validSubscription({endpoint:'https://web.push.apple.com:5000/Q',keys}));
});
