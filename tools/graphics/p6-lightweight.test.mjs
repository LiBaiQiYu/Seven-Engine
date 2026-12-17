import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { checkP6Report } from './test-p6-lightweight.mjs';

test('archived Intel P6 lightweight evidence replays cleanly and rejects regressions', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P6-lightweight-intel.json', import.meta.url),
      'utf8',
    ),
  );
  checkP6Report(report);

  // Counterexample 1: leaking terrain module into Core bundle must fail.
  const leaked = globalThis.structuredClone(report);
  leaked.bundles.entries.sevenCoreWebgl2Cube.leakedKeywords.push('terrain');
  assert.throws(() => checkP6Report(leaked), /leaked unrelated modules/);

  // Counterexample 2: compiling more than 1 program for minimal cube must fail.
  const extraProgs = globalThis.structuredClone(report);
  extraProgs.hardware.cube.coreWebgl2.compiledPrograms = 38;
  assert.throws(() => checkP6Report(extraProgs), /compile 1 WebGL2 program/);

  // Counterexample 3: Core diverging from Full on FM Radio must fail.
  const diverged = globalThis.structuredClone(report);
  diverged.hardware.radio.parity.coreGl2VsFullGl2.maxDiff = 2;
  assert.throws(() => checkP6Report(diverged), /FM Radio diverged/);
});

test('archived NVIDIA RTX 4080 P6 lightweight evidence verifies cross-vendor parity and records shadow-edge delta', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P6-lightweight-nvidia.json', import.meta.url),
      'utf8',
    ),
  );
  const hw = report.hardware;
  assert.match(hw.devices.webgl2, /RTX 4080/i);
  assert.match(hw.devices.webgpu, /nvidia/i);
  assert.deepEqual(hw.validationErrors.fullWebgpuCube, []);
  assert.deepEqual(hw.validationErrors.coreWebgpuCube, []);
  assert.deepEqual(hw.validationErrors.coreWebgpuRadio, []);
  assert.equal(hw.cube.coreWebgl2.compiledPrograms, 1);
  assert.equal(hw.cube.coreWebgpu.compiledPrograms, 1);
  assert.equal(hw.radio.coreWebgl2Programs, 3);
  assert.equal(hw.radio.coreWebgpuPrograms, 3);
  assert.equal(hw.cube.parity.coreGl2VsFullGl2.maxDiff, 0);
  assert.equal(hw.cube.parity.coreGpuVsFullGpu.maxDiff, 0);
  assert.equal(hw.cube.parity.coreGpuVsCoreGl2.maxDiff, 0);
  assert.equal(hw.radio.parity.coreGpuVsCoreGl2.maxDiff, 0);
  // NVIDIA D3D11 PCF shadow-edge FMA boundary: 8 / 76,800 px (0.0104% <= 0.5% parity budget)
  assert.ok(hw.radio.parity.coreGl2VsFullGl2.exceed10Pct <= 0.02);
  assert.ok(hw.radio.parity.coreGl2VsFullGl2.mae < 0.02);
  assert.throws(() => checkP6Report(report), /FM Radio diverged/);
});
