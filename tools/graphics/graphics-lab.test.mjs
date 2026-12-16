import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import {
  LAB_PRESETS,
  computeLabPose,
  computePairDiff,
  createLabParams,
  linearToGamma22,
  linearToSrgb,
  renderCpuReference,
} from '../../apps/examples/studio-compare/src/lab-core.ts';
import { checkLabReport } from './test-graphics-lab.mjs';

test('P2 Lab CPU reference is deterministic and distinguishes gamma 2.2 from piecewise sRGB', () => {
  const params = createLabParams('encoding-greyscale');
  const a = renderCpuReference(params, 64, 64, 2);
  const b = renderCpuReference(params, 64, 64, 2);
  assert.deepEqual(a, b, 'CPU reference must be bitwise deterministic');

  const gammaRef = renderCpuReference({ ...params, cpuEncoding: 'gamma22' }, 64, 64, 2);
  const srgbRef = renderCpuReference({ ...params, cpuEncoding: 'srgb' }, 64, 64, 2);
  const diff = computePairDiff(gammaRef, srgbRef);
  // Linear 0.003 encodes to ~18/255 in gamma 2.2 vs ~10/255 in piecewise sRGB.
  assert.ok(diff.maxDiff >= 7, 'expected >= 7/255 encoding separation, got ' + diff.maxDiff);
  assert.ok(Math.round(linearToGamma22(0.003) * 255) - Math.round(linearToSrgb(0.003) * 255) >= 7);
});

test('P2 Lab camera orbit maintains distance and adapts cleanly to portrait aspect', () => {
  for (const preset of LAB_PRESETS) {
    const p = createLabParams(preset.id);
    const base = computeLabPose(p, 1);
    const turned = computeLabPose({ ...p, yaw: 72, elevation: 25 }, 1);
    const r0 = Math.hypot(...base.eye);
    const r1 = Math.hypot(...turned.eye);
    assert.ok(Math.abs(r0 - r1) < 1e-9);
    const portrait = computeLabPose(p, 0.5);
    assert.ok(portrait.distance > base.distance);
  }
});

test('archived Intel P2 Graphics Lab capture replays and rejects fallback or broken parity', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P2-lab-intel.json', import.meta.url),
      'utf8',
    ),
  );
  checkLabReport(report);

  const fallbackReport = globalThis.structuredClone(report);
  fallbackReport.backends.webgpu.fallback = true;
  assert.throws(() => checkLabReport(fallbackReport), /fell back/);

  const badParity = globalThis.structuredClone(report);
  badParity.samples[1].metrics['gl2-gpu'].exceed10Pct = 1.2;
  assert.throws(() => checkLabReport(badParity), /exceed10Pct/);
});
