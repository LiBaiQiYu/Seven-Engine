import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { checkP11Report } from './test-p11-graphics-sdk.mjs';

test('archived NVIDIA RTX 4080 P11 standalone JS SDK evidence replays cleanly', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P11-graphics-sdk-nvidia.json', import.meta.url),
      'utf8',
    ),
  );
  checkP11Report(report);

  // Counterexample 1: bloated bundle exceeding budget must fail.
  const bloated = globalThis.structuredClone(report);
  bloated.bundles.dual.gzipBytes = 60000;
  assert.throws(() => checkP11Report(bloated), /Dual bundle too large/);

  // Counterexample 2: plain-JS dual-backend drift must fail.
  const drifted = globalThis.structuredClone(report);
  drifted.hardware.parity.webgpuVsWebgl2.maxDiff = 15;
  assert.throws(() => checkP11Report(drifted), /maxDiff too high/);
});
