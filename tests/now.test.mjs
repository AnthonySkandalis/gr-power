import test from 'node:test';
import assert from 'node:assert/strict';
import { average, extremes, rank, yesterday, change, clock } from '../now.js';
import { HOUR, addDays } from '../time.js';

test('daily averages and windows require every hour, including a 25th hour', () => {
  for (const n of [23, 24, 25]) {
    const values = Array(n).fill(10);
    assert.equal(average(values), 10);
    values[n - 1] = null;
    assert.equal(average(values), null);
    assert.equal(extremes(values, 3), null);
  }
  assert.equal(average([]), null);
});

test('windows keep the earliest tie and support negative and zero prices', () => {
  const values = [-4, 0, -4, 16, 20];
  assert.deepEqual(extremes(values, 2), { low: { index: 0, value: -2 }, high: { index: 3, value: 18 } });
  assert.equal(extremes(values, 6), null);
  assert.equal(change(-3, 0).percent, null);
  assert.equal(change(-3, -4).delta, 1);
  assert.equal(change(6, 4).percent, 50);
});

test('Athens yesterday follows wall time, skipping ambiguous or absent matches', () => {
  const tz = 'Europe/Athens';
  for (const [date, hrs] of [['2026-03-30', 23], ['2026-10-26', 25]]) {
    const t = Date.parse(date + 'T09:00Z');
    assert.equal(yesterday(t, tz), t - 24 * HOUR);
    assert.equal(yesterday(t - 24 * HOUR, tz), t - (24 + hrs) * HOUR);
    assert.equal(yesterday(addDays(t, 0, tz) + 3 * HOUR, tz), null);
  }
  const t = Date.parse('2026-10-25T00:00Z');
  assert.equal(clock(t, tz), '03:00 UTC+3');
  assert.equal(clock(t + HOUR, tz), '03:00 UTC+2');
});

test('ranks exclude missing zones and identify ties', () => {
  assert.deepEqual(rank([{v: null}, {v: 4}, {v: 4}, {v: 1}], 4), {position: 2, count: 3, tied: true});
});
