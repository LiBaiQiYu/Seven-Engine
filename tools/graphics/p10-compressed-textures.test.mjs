import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { checkP10Report } from './test-p10-compressed-textures.mjs';

test('archived NVIDIA RTX 4080 P10 compressed texture (BC7/KTX2) evidence replays cleanly', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P10-compressed-textures-nvidia.json', import.meta.url),
      'utf8',
    ),
  );
  checkP10Report(report);

  // Counterexample 1: BC7 diverging from RGBA8 must fail.
  const diverged = globalThis.structuredClone(report);
  diverged.parity.webgpuBc7VsRgba8.maxDiff = 12;
  assert.throws(() => checkP10Report(diverged), /BC7 parity diverged/);

  // Counterexample 2: tampering fallback ledger to claim BC7 without capability must fail.
  const tampered = globalThis.structuredClone(report);
  tampered.ledgers.uncompressedFallback.selectedId = 'bc7';
  assert.throws(() => checkP10Report(tampered), /selectedId mismatch/);
});
