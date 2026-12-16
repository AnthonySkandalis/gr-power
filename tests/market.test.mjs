import test from 'node:test';
import assert from 'node:assert/strict';
import { readMarket, priceSignal } from '../market.js';
import { HOUR, startOfDay } from '../time.js';

test('Energy-Charts quarter hours require full coverage and EUR units', () => {
  const data = { unix_seconds:[0,900,1800,2700,3600,4500,5400,6300,7200], price:[-2,0,2,4,null,0,5,4,0], unit:'EUR / MWh' };
  assert.deepEqual([...readMarket(JSON.stringify(data))], [[0,1]]);
  assert.throws(()=>readMarket(JSON.stringify({...data,unit:'USD/MWh'})));
  assert.throws(()=>readMarket(JSON.stringify({...data,price:[]})));
});

test('Local CSV timestamps align by instant and reject duplicates or missing values', () => {
  const input = 'timestamp,eur_mwh\n1970-01-01T02:00+02:00,-10';
  assert.equal(readMarket(input).get(0),-10);
  assert.throws(()=>readMarket(input+'\n1970-01-01T00:00Z,5'));
  assert.throws(()=>readMarket(input+'\n1970-01-01T01:00Z,'));
});

test('Alert finds first qualifying delivery hour and ignores absent, past and distant hours', () => {
  const d = {start:'1970-01-01T00:00Z',prices:{GR:[-1,null,100,300,0,...Array(24).fill(100),-20]}};
  assert.deepEqual(priceSignal(d, HOUR,0,300), { t:3*HOUR, value:300, kind:'High' });
  assert.equal(priceSignal(d, 4*HOUR,0,300).kind,'Low');
  assert.equal(priceSignal(d, 5*HOUR,0,300),null);
  assert.equal(priceSignal(d, 30*HOUR,0,300),null);
});

test('Local midnight does not inherit seconds from the refresh clock', () => {
  assert.equal(startOfDay(Date.parse('2026-03-29T15:22:13.003Z'),'Europe/Athens'),Date.parse('2026-03-28T22:00Z'));
});
