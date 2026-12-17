import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { checkP5Report } from './test-p5-standalone.mjs';

test('archived Intel P5 standalone FM Radio evidence replays cleanly and rejects regressions', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P5-standalone-intel.json', import.meta.url),
      'utf8',
    ),
  );
  checkP5Report(report);

  // Counterexample 1: standalone diverging from legacy Engine must fail.
  const brokenEngineDiff = globalThis.structuredClone(report);
  brokenEngineDiff.comparisons.standaloneGl2VsEngineGl2.maxDiff = 1;
  assert.throws(() => checkP5Report(brokenEngineDiff), /Standalone WebGL2 diverged/);

  // Counterexample 2: WebGPU validation error must fail.
  const brokenValidation = globalThis.structuredClone(report);
  brokenValidation.backends.webgpu.validationErrors = ['Invalid bind group'];
  assert.throws(() => checkP5Report(brokenValidation), /WebGPU validation errors/);

  // Counterexample 3: missing WebGPU recovery transition must fail.
  const brokenRecovery = globalThis.structuredClone(report);
  brokenRecovery.backends.webgpu.states = ['lost', 'failed'];
  assert.throws(() => checkP5Report(brokenRecovery), /Unexpected WebGPU recovery state sequence/);

  // Counterexample 4: software adapter masquerading as real hardware must fail.
  const brokenSoftware = globalThis.structuredClone(report);
  brokenSoftware.backends.webgl2.device = 'Google SwiftShader';
  assert.throws(() => checkP5Report(brokenSoftware), /Software device rejected/);

  // Counterexample 5: silent fallback without audit flag must fail.
  const brokenFallback = globalThis.structuredClone(report);
  brokenFallback.fallback.fallbackUsed = false;
  assert.throws(() => checkP5Report(brokenFallback));
});

test('archived NVIDIA RTX 4080 P5 standalone FM Radio evidence replays cleanly', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P5-standalone-nvidia.json', import.meta.url),
      'utf8',
    ),
  );
  checkP5Report(report);
  assert.match(report.backends.webgl2.device, /RTX 4080/i);
  assert.match(report.backends.webgpu.device, /nvidia/i);
});
