import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, DAY, startOfDay, addDays, dayKey } from '../time.js';
import { priceRows, completeMean, spreads, priceCSV, comparisons, mergePrices } from '../price-math.js';

const tz = 'Europe/Athens';
for (const [date, count] of [['2026-03-29', 23], ['2026-10-25', 25]]) {
  test('Full local day and unambiguous CSV ' + date, () => {
    const from = startOfDay(Date.parse(date), tz);
    const data = { start: new Date(from).toISOString(), prices: { GR: Array(count).fill(0), BG: Array(count).fill(-1) } };
    const rows = priceRows(data, from, addDays(from, 1, tz), tz);
    assert.equal(rows.length, count);
    assert.equal(rows.filter(r => r.hour === 3).length, count - 23);
    assert.equal(completeMean(rows, 'GR'), 0);
    const csv = priceCSV(spreads(rows, 'BG').rows, ['GR', 'BG'], 'BG', tz);
    const lines = csv.trim().split('\r\n').slice(1);
    assert.equal(new Set(lines.map(l => l.split(',')[0])).size, count);
    assert.ok(lines.every(l => l.endsWith('off_peak,0,-1,1')));
    rows[10].GR = null;
    assert.equal(completeMean(rows, 'GR'), null);
  });
}

test('Incomplete price pairs are never treated as zero', () => {
  const values = [{ GR: 0, BG: 0 }, { GR: -3, BG: -4 }, { GR: 300, BG: 301 }, { GR: 1, BG: null }, { BG: 1 }];
  const s = spreads(values, 'BG');
  assert.equal(s.count, 3);
  assert.equal(s.avg, 0);
  assert.equal(s.premium, 1 / 3);
  assert.equal(s.equal, 1 / 3);
  assert.equal(spreads(values, 'MK').avg, null);
  assert.equal(spreads(values, 'MK').premium, null);
});

test('Weekday peak, seven-day periods and prior-year alignment', () => {
  const from = Date.parse('2026-01-05T00:00Z');
  const data = { start: new Date(from).toISOString(), prices: { GR: Array(336).fill(8) } };
  const rows = priceRows(data, from, from + 7 * DAY, 'UTC');
  assert.equal(rows.filter(r => r.peak).length, 60);
  assert.equal(rows[8].peak, true);
  assert.equal(rows[20].peak, false);
  const c = comparisons(data, from + 14 * DAY, 'UTC', 'GR');
  assert.deepEqual(c.map(x => x.avg), [8, 8, null]);
  assert.equal(dayKey(c[2].end - HOUR, 'UTC'), '2025-01-18');
  assert.equal(c[1].end, c[0].from);
  const leap = comparisons(data, Date.parse('2024-03-01T00:00Z'), 'UTC', 'GR');
  assert.equal(dayKey(leap[2].end - HOUR, 'UTC'), '2023-02-28');
});

test('Archive never fills holes in a later snapshot', () => {
  const archive = { generated_at: 'a', start: '2026-01-01T00:00Z', prices: { GR: [1,2,3] } };
  const latest = { generated_at: 'b', start: '2026-01-01T01:00Z', hours: 2, prices: { GR: [null,4] } };
  assert.deepEqual(mergePrices(archive, latest).prices.GR, [1,null,4]);
});
