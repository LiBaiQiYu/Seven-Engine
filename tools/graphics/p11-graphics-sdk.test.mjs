import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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

test('standalone ES2022 single-file bundle imports and validates cleanly in plain Node JS', async (t) => {
  const bundleUrl = new URL('../../dist/graphics-sdk/seven-graphics.min.js', import.meta.url);
  if (!existsSync(bundleUrl)) {
    t.skip('dist/graphics-sdk/seven-graphics.min.js not built yet (run pnpm build:graphics-sdk)');
    return;
  }
  const sdk = await import(bundleUrl.href);
  assert.equal(typeof sdk.createGraphics, 'function');
  assert.equal(typeof sdk.createMaterial, 'function');
  assert.equal(typeof sdk.createCamera, 'function');
  assert.equal(typeof sdk.createBox, 'function');

  const mat = sdk.createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 });
  assert.equal(mat.metallic, 0.85);
  assert.equal(mat.roughness, 0.22);

  assert.throws(() => sdk.createMaterial({ roughness: 2 }), /<= 1/);
  await assert.rejects(() => sdk.createGraphics({}), /requires an HTMLCanvasElement/);
});
