import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import {
  HDR_CASES,
  compareFrameToReference,
  frameMetrics,
  renderReferenceFrame,
  summarizeSequence,
  toneMapReinhardSrgb,
} from './specular-hdr-reference.mjs';
import { checkHdrReport } from './test-specular-hdr.mjs';

test('Float64 supersampled linear HDR reference converges on distant subpixel highlight', () => {
  const cfg = HDR_CASES.find((c) => c.id === 'distant-81');
  const f256 = renderReferenceFrame(cfg, 0.04, 0, { baseGrid: 8, maxGrid: 256 });
  const f512 = renderReferenceFrame(cfg, 0.04, 0, { baseGrid: 8, maxGrid: 512 });
  const m256 = frameMetrics(f256, cfg.size);
  const m512 = frameMetrics(f512, cfg.size);
  const diff = compareFrameToReference(f256, f512, cfg.size);
  assert.ok(m512.fluxLuma > 0.1, 'expected non-trivial linear flux');
  assert.ok(
    Math.abs(m256.fluxLuma - m512.fluxLuma) / m512.fluxLuma < 1e-4,
    'flux did not converge',
  );
  assert.ok(diff.hdrRmse < 1e-5, 'HDR RMSE did not converge: ' + diff.hdrRmse);
  assert.ok(diff.ldrMaxAbs < 0.01, 'LDR max diff did not converge: ' + diff.ldrMaxAbs);
});

test('linear accumulation before tone mapping differs from averaging post-tonemap samples', () => {
  // Two subsamples: one dark (0.0) and one bright HDR specular hit (20.0).
  const linearAvg = 10.0;
  const srgbLinearFirst = new Float64Array(3);
  const srgbBright = new Float64Array(3);
  toneMapReinhardSrgb(linearAvg, linearAvg, linearAvg, srgbLinearFirst);
  toneMapReinhardSrgb(20.0, 20.0, 20.0, srgbBright);
  const tonemapFirstAvg = 0.5 * srgbBright[1];
  // Linear-first (10/11)^(1/2.2) ≈ 0.958 vs tonemap-first 0.5*(20/21)^(1/2.2) ≈ 0.489.
  assert.ok(srgbLinearFirst[1] - tonemapFirstAvg > 0.4);
});

test('summarizeSequence flags missing highlight and excessive linear flux bias', () => {
  const cfg = HDR_CASES.find((c) => c.id === 'distant-81');
  const ref = [renderReferenceFrame(cfg, 0.04, 0, { baseGrid: 8, maxGrid: 256 })];
  const dark = [new Float64Array(cfg.size * cfg.size * 3)];
  const summary = summarizeSequence(dark, ref, cfg.size);
  assert.equal(summary.fluxRatio, 0);
  assert.ok(summary.ldrPeakErrMax >= 80);
});

test('archived Intel linear HDR capture replays cleanly and validates cross-backend parity', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/G001-hdr-intel.json', import.meta.url),
      'utf8',
    ),
  );
  checkHdrReport(report);
  // Ensure the archived report rejects mutated backend mismatch or empty flux.
  const broken = globalThis.structuredClone(report);
  broken.cases[0].rows[0].webgpu.filtered.meanFlux = 0;
  assert.throws(() => checkHdrReport(broken), /invalid flux/);
});
