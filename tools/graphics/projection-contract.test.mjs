import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  CAMERA_SPECS,
  analyze,
  cameraDepthSamples,
  depthBufferFromLinear,
  limits,
  projectNdcZ,
  referenceLinearDepth,
  samplesPerCamera,
  totalSamples,
} from './projection-model.ts';
import { glslLinearDepth, wgslLinearDepth } from './projection-source.ts';
import { evaluateProjectionCapture } from './test-projection.mjs';

const contract = JSON.parse(
  readFileSync(
    new URL('../../docs/graphics/G008-projection.contract.json', import.meta.url),
    'utf8',
  ),
);

test('G008 v1 clip-depth conventions map near/far endpoints and agree in hardware depth buffer [0,1]', () => {
  for (const spec of CAMERA_SPECS) {
    assert.ok(
      Math.abs(projectNdcZ(spec.near, spec.near, spec.far, spec.isOrtho, 'minus-one-to-one') - -1) <
        1e-12,
    );
    assert.ok(
      Math.abs(projectNdcZ(spec.far, spec.near, spec.far, spec.isOrtho, 'minus-one-to-one') - 1) <
        1e-12,
    );
    assert.ok(
      Math.abs(projectNdcZ(spec.near, spec.near, spec.far, spec.isOrtho, 'zero-to-one') - 0) <
        1e-12,
    );
    assert.ok(
      Math.abs(projectNdcZ(spec.far, spec.near, spec.far, spec.isOrtho, 'zero-to-one') - 1) < 1e-12,
    );

    for (let j = 0; j < 32; j++) {
      const t = j / 31;
      const d = spec.near * (spec.far / spec.near) ** t;
      const zGl = depthBufferFromLinear(d, spec.near, spec.far, spec.isOrtho, 'minus-one-to-one');
      const zGpu = depthBufferFromLinear(d, spec.near, spec.far, spec.isOrtho, 'zero-to-one');
      assert.ok(Math.abs(zGl - zGpu) < limits.maxClipDepthMismatch);
    }
  }
});

test('G008 v1 CPU Float32 cancellation-free linearization passes and rejects mismatch and linear-mix counterexamples', () => {
  const good = new Float32Array(totalSamples);
  const badLinearMix = new Float32Array(totalSamples);
  let cursor = 0;
  for (const spec of CAMERA_SPECS) {
    const { zBufs } = cameraDepthSamples(spec);
    for (let j = 0; j < samplesPerCamera; j++) {
      const z = zBufs[j];
      good[cursor] = Math.fround(
        spec.isOrtho
          ? spec.near + (spec.far - spec.near) * z
          : (spec.near * spec.far) / (spec.far * (1 - z) + spec.near * z),
      );
      badLinearMix[cursor] = Math.fround(spec.near + (spec.far - spec.near) * z);
      cursor++;
    }
  }
  const ok = analyze(good);
  assert.equal(ok.matchesStandard, true);
  assert.equal(ok.endpointsOk, true);
  assert.equal(ok.nonFinite, 0);
  assert.equal(ok.nonMonotonic, 0);
  assert.ok(ok.maxRelativeError < 1e-6);

  // Counterexample 1: clip-depth mismatch (zero-to-one z=0 interpreted as minus-one-to-one ndc=0).
  const ce1 = contract.counterexamples.clipDepthMismatch;
  const wrongNear = (2 * ce1.near * ce1.far) / (ce1.far + ce1.near);
  assert.ok(Math.abs(wrongNear - ce1.near) / ce1.near >= ce1.minRelativeError);

  // Counterexample 2: orthographic linear mix applied to perspective depth.
  const ce2 = contract.counterexamples.linearMixForPerspective;
  const zPersp = depthBufferFromLinear(ce2.linearDepth, ce2.near, ce2.far, false, 'zero-to-one');
  const wrongLin = ce2.near + (ce2.far - ce2.near) * zPersp;
  assert.ok(Math.abs(wrongLin - ce2.linearDepth) / ce2.linearDepth >= ce2.minRelativeError);
  assert.equal(analyze(badLinearMix).matchesStandard, false);
  assert.ok(referenceLinearDepth(zPersp, ce2.near, ce2.far, false) - ce2.linearDepth < 1e-9);
});

test('G008 extracts unique named cancellation-free linear depth from both WebGL2 and WebGPU', () => {
  const glSrc = readFileSync(
    new URL('../../packages/renderer-webgl2/src/shader-chunks.ts', import.meta.url),
    'utf8',
  );
  const wgSrc = readFileSync(
    new URL('../../packages/renderer-webgpu/src/wgsl-common.ts', import.meta.url),
    'utf8',
  );
  const gl = glslLinearDepth(glSrc);
  const wg = wgslLinearDepth(wgSrc);
  assert.ok(gl.includes('far * (1.0 - depthBuf) + near * depthBuf'));
  assert.ok(wg.includes('f*(1.0-z)+n*z'));
  assert.throws(() => glslLinearDepth('void main(){}'), /Expected exactly one/);
  assert.throws(() => wgslLinearDepth('fn main(){}'), /Expected exactly one/);
});

test('archived NVIDIA G008 legacy cancellation and standard captures both replay cleanly', () => {
  const legacyRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G008-legacy-nvidia.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const legacyReport = evaluateProjectionCapture(legacyRaw);
  assert.equal(legacyReport.targets.length, 2);
  for (const t of legacyReport.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, false);
    assert.equal(t.endpointsOk, false);
    assert.ok(t.maxRelativeError > 5e-4);
  }

  const standardRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G008-standard-nvidia.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const standardReport = evaluateProjectionCapture(standardRaw);
  assert.equal(standardReport.targets.length, 2);
  for (const t of standardReport.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, true);
    assert.equal(t.endpointsOk, true);
    assert.equal(t.nonFinite, 0);
    assert.equal(t.count, totalSamples);
    assert.ok(t.maxRelativeError < 1e-6);
  }
  assert.ok(standardReport.maxPeerRelativeDiff < 1e-6);

  const spoofed = JSON.parse(standardRaw);
  spoofed.results[1].fallback = true;
  assert.throws(() => evaluateProjectionCapture(JSON.stringify(spoofed)), /fallback forbidden/);
});
