import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, summarize } from './cpu-report.mjs';

test('separates control noise, alternates order and detects repeat losses', () => {
  const row = summarize([80, 120, 100, 90, 89, 101, 99, 91, 90, 100, 100, 120]);
  assert.equal(row.aa, 50);
  assert.equal(row.A, 100);
  assert.equal(row.B, 90);
  assert.equal(row.delta, -10);
  assert.equal(row.repeats, 4);
  assert.equal(row.alert, true);
  assert.equal(row.noisy, true);
});
test('flags a 5% cost increase independently of throughput and ignores a lone outlier in the median', () => {
  const row = summarize([100, 100, 100, 95.2, 95.2, 100, 100, 95.2, 95.2, 100, 100, 1]);
  assert.equal(row.alert, true);
  assert.ok(row.delta > -5 && row.cost >= 5);
  assert.equal(row.MADb, 0);
  assert.equal(row.repeats, 1);
});
test('rejects incomplete or invalid runs', () => {
  for (const values of [[], Array(12).fill(0), Array(12).fill(NaN), Array(11).fill(1)])
    assert.throws(() => summarize(values));
});

test('uses the full case path, preserves values and rejects missing or duplicate names', () => {
  const entry = { name: 'one, two', hz: 100, mean: 10, p99: 12, rme: 1, sampleCount: 50 };
  const left = { fullName: 'left', benchmarks: [entry] };
  const right = { fullName: 'right', benchmarks: [{ ...entry, hz: 200, mean: 5 }] };
  const reports = (other) => (run) => ({
    files: [{ groups: run === '05B' ? other : [left, right] }],
  });
  const { rows, csv } = collect(reports([right, left]));
  assert.deepEqual(
    rows.map((row) => row.B),
    [100, 200],
  );
  assert.deepEqual(
    rows.map((row) => [row.meanA, row.meanB, row.p99A, row.p99B]),
    [
      [10, 10, 12, 12],
      [5, 5, 12, 12],
    ],
  );
  assert.equal(csv.trim().split('\n').length, 25);
  assert.match(csv, /"left > one, two"/);
  assert.throws(() => collect(reports([right])), /Missing/);
  assert.throws(() => collect(reports([left, left])), /Duplicate/);
});
