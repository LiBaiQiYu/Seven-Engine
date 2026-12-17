import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { checkP8Report } from './test-p8-capability-selection.mjs';

test('archived NVIDIA RTX 4080 P8 capability selection & rollback ledgers replay cleanly', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P8-capability-selection-nvidia.json', import.meta.url),
      'utf8',
    ),
  );
  checkP8Report(report);

  // Counterexample 1: tampering selectedId in rollback ledger must be rejected by offline replay.
  const tampered = globalThis.structuredClone(report);
  tampered.ledgers.rollbackToLkg.selectedId = 'webgpu-compute-ibl-fast-bad-v1';
  assert.throws(() => checkP8Report(tampered), /selectedId mismatch/);

  // Counterexample 2: relaxing maxPrimaryError in archived ledger must be rejected.
  const relaxed = globalThis.structuredClone(report);
  relaxed.ledgers.webgpuOptimal.policy.maxPrimaryError = 0.5;
  assert.throws(() => checkP8Report(relaxed), /Relaxed maxPrimaryError/);
});
