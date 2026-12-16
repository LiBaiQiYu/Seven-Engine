import assert from 'node:assert/strict';

// Local diagnostic budgets for the fixed low-light sphere sweep, in green codes.
// Require visible smooth highlights as well as temporal stability: a black frame
// or constant roughness must not pass by minimizing differences.
export function checkMotion(rows) {
  const cases = [
    [81, 4],
    [81, 10],
    [161, 4],
    [161, 10],
  ];
  assert.equal(rows.length, cases.length * 2);
  for (const [index, [size, distance]] of cases.entries()) {
    const pair = rows.slice(2 * index, 2 * index + 2);
    assert.deepEqual(
      pair.map((x) => x.backend),
      ['WebGL2', 'WebGPU'],
    );
    for (const run of pair) {
      assert.equal(run.size, size);
      assert.equal(run.distance, distance);
      assert.deepEqual(
        run.rows.map((x) => x.r),
        [0.04, 0.1, 0.2, 0.25, 0.31, 0.5],
      );
      for (const row of run.rows) {
        const { peaks, r } = row;
        assert.equal(peaks.length, 33);
        assert.ok(peaks.every((p) => Number.isInteger(p) && p >= 0 && p <= 255));
        const step = Math.max(...peaks.slice(1).map((p, i) => Math.abs(p - peaks[i])));
        assert.equal(row.maxStep, step);
        if (r <= 0.1) {
          assert.ok(step <= 32, 'unstable narrow highlight');
          assert.ok(Math.min(...peaks) >= 80 && Math.max(...peaks) >= 150, 'lost highlight');
        }
        if (r >= 0.31) assert.ok(step <= 5, 'unstable broad highlight');
      }
      assert.ok(
        Math.max(...run.rows[0].peaks) > Math.max(...run.rows[4].peaks),
        'lost material contrast',
      );
    }
    for (const [j, row] of pair[0].rows.entries()) {
      assert.ok(
        row.peaks.every((p, k) => Math.abs(p - pair[1].rows[j].peaks[k]) <= 10),
        'backend mismatch',
      );
    }
  }
}
