import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkMotion } from './specular-motion.mjs';

const capture = JSON.parse(
  readFileSync(
    new URL('../../docs/graphics/evidence/G001-motion-intel.json', import.meta.url),
    'utf8',
  ),
);

test('the Intel sweep rejects unfiltered flicker and preserves resolved highlights', () => {
  const { before, after } = capture;
  checkMotion(after);
  assert.throws(() => checkMotion(before), /unstable narrow/);
  for (const [i, run] of after.entries()) {
    for (const [j, row] of run.rows.entries()) {
      const old = before[i].rows[j];
      if (row.r >= 0.31) assert.deepEqual(row.peaks, old.peaks);
      if (row.r === 0.04) assert.ok(row.maxStep < old.maxStep / 2);
    }
  }
});

test('stable dark output or missing samples cannot pass the motion checks', () => {
  const runs = globalThis.structuredClone(capture.after);
  const row = runs[0].rows[0];
  row.peaks.fill(0);
  row.maxStep = 0;
  assert.throws(() => checkMotion(runs), /lost highlight/);
  row.peaks.pop();
  assert.throws(() => checkMotion(runs));
});
