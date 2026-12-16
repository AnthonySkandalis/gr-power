import test from 'node:test';
import assert from 'node:assert/strict';
import * as grid from '../power.js';

test('load less solar, onshore and offshore wind keeps observed zero and gaps distinct', () => {
  const gen = { B16: [0, 3, 5], B18: [1, null, 2], B19: [2, 1, 0] };
  assert.equal(grid.residual([4], gen, 0), 1);
  assert.equal(grid.residual([4, 5], gen, 1), null);
  assert.equal(grid.residual([4, 5, 6], gen, 2), -1);
  assert.equal(grid.residual([], gen, 0), null);
  assert.equal(grid.windSolar({B16: [1]}, 0), null);
  assert.equal(grid.strictSum([0, null]), null);
  assert.equal(grid.strictSum([]), null);
  assert.equal(grid.strictSum([0, 0]), 0);
});

test('evening ramp uses adjacent hours, with no interpolation or spurious negative rise', () => {
  assert.deepEqual(grid.eveningRamp([3, 2, 5, 7]), { mw: 3, start: 1 });
  assert.deepEqual(grid.eveningRamp([7, 6, 4]), { mw: 0 });
  assert.equal(grid.eveningRamp([2, null, 7]), null);
});

test('national imports require both directions and all borders in same hour', () => {
  const flows = { A: { physical: { in: [3, 4], out: [1, 0] } }, B: { physical: { in: [0, null], out: [3, 1] } } };
  const borders = [{code: 'A'}, {code: 'B'}];
  assert.equal(grid.netImports(flows, borders, 0), -1);
  assert.equal(grid.netImports(flows, borders, 1), null);
  assert.equal(grid.netImports(flows, [...borders, {code: 'C'}], 0), null);
});

test('capacity uses net scheduled direction while spread follows physical flow', () => {
  const data = {
    prices: { GR: [100, 50, 50], BG: [90, 60, 50] },
    flows: { BG: {
      physical: { out: [30, 0, 5], in: [0, 5, 0] },
      scheduled: { out: [10, 5, null], in: [15, 2, 0] },
      ntc: { in: [10, 0, 10], out: [5, 2, 10] },
    } },
  };
  assert.deepEqual(grid.flowMetrics(data, 'BG', 0), {
    physical: 30, scheduled: -5, deviation: 35, spread: 10, counter: true,
    imports: {ratio: 0.5, margin: 5}, exports: {ratio: 0, margin: 5},
  });
  const hour = grid.flowMetrics(data, 'BG', 1);
  assert.equal(hour.counter, true);
  assert.deepEqual(hour.exports, {ratio: 1.5, margin: -1});
  assert.deepEqual(hour.imports, {ratio: null, margin: 0});
  const gap = grid.flowMetrics(data, 'BG', 2);
  assert.equal(gap.counter, null);
  assert.equal(gap.deviation, null);
  assert.equal(gap.imports, null);
  assert.equal(gap.exports, null);
  assert.equal(grid.flowMetrics(data, 'TR', 0).spread, null);
});
