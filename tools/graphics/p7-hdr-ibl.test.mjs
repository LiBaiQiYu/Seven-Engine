import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { checkP7Report } from './test-p7-hdr-ibl.mjs';

test('archived Intel P7 HDR IBL evidence replays cleanly and rejects regressions', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P7-hdr-ibl-intel.json', import.meta.url),
      'utf8',
    ),
  );
  checkP7Report(report);

  // Counterexample 1: multi-scatter failing to recover white-furnace energy at r=1 must fail.
  const energyLoss = globalThis.structuredClone(report);
  energyLoss.whiteFurnace.r1.multiLuma = 90;
  assert.throws(() => checkP7Report(energyLoss), /multi-scatter white furnace/);

  // Counterexample 2: WebGPU validation error must fail.
  const valErr = globalThis.structuredClone(report);
  valErr.validationErrors.coreWebgpu.push('Invalid cube texture view');
  assert.throws(() => checkP7Report(valErr), /WebGPU validation errors/);

  // Counterexample 3: dual-backend parity drift on FM Radio metal must fail.
  const drifted = globalThis.structuredClone(report);
  drifted.fmRadio.coreGpuVsCoreGl2.exceed10Pct = 1.2;
  assert.throws(() => checkP7Report(drifted), /Parity exceeded 0.5%/);
});

test('archived NVIDIA RTX 4080 P7 HDR IBL evidence replays cleanly', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P7-hdr-ibl-nvidia.json', import.meta.url),
      'utf8',
    ),
  );
  checkP7Report(report);
  assert.match(report.devices.webgl2, /RTX 4080/i);
  assert.match(report.devices.webgpu, /nvidia/i);
  assert.equal(report.fmRadio.coreGpuVsCoreGl2.maxDiff, 0);
  assert.equal(report.coastal.coreGpuVsCoreGl2.exceed10Pct, 0);
});
