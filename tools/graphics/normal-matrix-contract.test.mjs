import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  NORMAL_CASES,
  TEST_FRAMES,
  analyze,
  inverseTransposeMat3,
  legacyScaleSqNormal,
  mulMat3Vec3,
  mulStd140Mat3Vec3,
  packStd140Mat3,
  rawModelNormal,
  referenceNormal,
  totalFloats,
} from './normal-matrix-model.ts';
import { glslNormalMatrix, wgslNormalMatrix } from './normal-matrix-source.ts';
import { evaluateNormalMatrixCapture } from './test-normal-matrix.mjs';

const contract = JSON.parse(
  readFileSync(
    new URL('../../docs/graphics/G007-normal-matrix.contract.json', import.meta.url),
    'utf8',
  ),
);

test('G007 v1 CPU Float32 inverse-transpose passes limits and rejects scaleSq shear and raw M3 counterexamples', () => {
  const good = new Float32Array(totalFloats);
  const legacy = new Float32Array(totalFloats);
  const raw = new Float32Array(totalFloats);
  let cursor = 0;
  for (const tc of NORMAL_CASES) {
    for (const frame of TEST_FRAMES) {
      const g = referenceNormal(tc.m, frame.normal);
      const l = legacyScaleSqNormal(tc.m, frame.normal);
      const r = rawModelNormal(tc.m, frame.normal);
      for (let ch = 0; ch < 3; ch++) {
        good[cursor] = Math.fround(g[ch]);
        legacy[cursor] = Math.fround(l[ch]);
        raw[cursor] = Math.fround(r[ch]);
        cursor++;
      }
    }
  }
  const ok = analyze(good);
  assert.equal(ok.matchesStandard, true);
  assert.equal(ok.nonFinite, 0);
  assert.ok(ok.maxAngleErrorDeg < 1e-4);
  assert.ok(ok.maxOrthogonalityError < 1e-6);

  const badLegacy = analyze(legacy);
  assert.equal(badLegacy.matchesStandard, false);
  assert.ok(
    badLegacy.shearCase.angleErrorDeg >=
      contract.counterexamples.scaleSqShear.minExpectedAngleErrorDeg,
  );
  assert.ok(badLegacy.maxAngleErrorDeg > 85);

  const badRaw = analyze(raw);
  assert.equal(badRaw.matchesStandard, false);
  const nonUniformRow = badRaw.rows.find(
    (row) => row.id === contract.counterexamples.rawModel3x3.caseId && row.normalIndex === 1,
  );
  assert.ok(
    nonUniformRow &&
      nonUniformRow.angleErrorDeg >= contract.counterexamples.rawModel3x3.minExpectedAngleErrorDeg,
  );
});

test('G007 verifies packed 9-float (WebGL2) and std140 12-float (WebGPU) normal matrix layouts agree', () => {
  const meshUniformsSrc = readFileSync(
    new URL('../../packages/renderer-webgpu/src/mesh-uniforms.ts', import.meta.url),
    'utf8',
  );
  assert.ok(meshUniformsSrc.includes('dst[32 + i + Math.floor(i / 3)] = normal[i] ?? 0'));
  const matrix3Src = readFileSync(
    new URL('../../packages/math/src/matrix3.ts', import.meta.url),
    'utf8',
  );
  assert.ok(matrix3Src.includes('public normalFromMatrix4('));

  for (const tc of NORMAL_CASES) {
    const refMat = inverseTransposeMat3(tc.m);
    const packed9 = Float32Array.from(refMat);
    const packed12 = packStd140Mat3(Array.from(packed9));
    assert.equal(packed12[3], 0);
    assert.equal(packed12[7], 0);
    assert.equal(packed12[11], 0);
    for (const frame of TEST_FRAMES) {
      const v9 = mulMat3Vec3(Array.from(packed9), frame.normal);
      const v12 = mulStd140Mat3Vec3(packed12, frame.normal);
      const len9 = Math.hypot(v9[0], v9[1], v9[2]);
      const len12 = Math.hypot(v12[0], v12[1], v12[2]);
      const expected = referenceNormal(tc.m, frame.normal);
      for (let ch = 0; ch < 3; ch++) {
        assert.ok(Math.abs(v9[ch] / len9 - expected[ch]) < 1e-5);
        assert.ok(Math.abs(v12[ch] / len12 - expected[ch]) < 1e-5);
        assert.equal(v9[ch], v12[ch]);
      }
    }
  }
});

test('G007 extracts unique named production normalMatrixFromMat3 from both WebGL2 and WebGPU', () => {
  const glSrc = readFileSync(
    new URL('../../packages/renderer-webgl2/src/instanced-mesh-shader.ts', import.meta.url),
    'utf8',
  );
  const wgSrc = readFileSync(
    new URL('../../packages/renderer-webgpu/src/wgsl-pbr.ts', import.meta.url),
    'utf8',
  );
  const gl = glslNormalMatrix(glSrc);
  const wg = wgslNormalMatrix(wgSrc);
  assert.ok(gl.includes('cross(m[1], m[2])'));
  assert.ok(wg.includes('cross(m[1],m[2])'));
  assert.ok(!glSrc.includes('scaleSq'));
  assert.ok(!wgSrc.includes('scaleSq'));
  assert.throws(() => glslNormalMatrix('void main(){}'), /Expected exactly one/);
  assert.throws(() => wgslNormalMatrix('fn vs_instanced(){}'), /Expected exactly one/);
});

test('archived NVIDIA G007 legacy counterexample and standard captures both replay cleanly', () => {
  const legacyRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G007-legacy-nvidia.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const legacyReport = evaluateNormalMatrixCapture(legacyRaw);
  assert.equal(legacyReport.targets.length, 2);
  for (const t of legacyReport.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, false);
    assert.equal(t.nonFinite, 1);
    assert.ok(t.shearCase.angleErrorDeg > 60);
    assert.ok(t.maxAngleErrorDeg > 85);
  }

  const standardRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G007-standard-nvidia.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const standardReport = evaluateNormalMatrixCapture(standardRaw);
  assert.equal(standardReport.targets.length, 2);
  for (const t of standardReport.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, true);
    assert.equal(t.nonFinite, 0);
    assert.equal(t.count, totalFloats);
    assert.ok(t.maxOrthogonalityError < 1e-6);
    assert.ok(t.maxAngleErrorDeg < 1e-4);
  }
  assert.ok(standardReport.maxPeerDiff < 1e-6);

  const spoofed = JSON.parse(standardRaw);
  spoofed.results[1].fallback = true;
  assert.throws(() => evaluateNormalMatrixCapture(JSON.stringify(spoofed)), /fallback forbidden/);
});
