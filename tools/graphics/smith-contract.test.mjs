import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { analyze, legacyVisibility, reference, roughnessValues, samples } from './smith-model.ts';
import { glslSmithVisibility, wgslSmithVisibility } from './smith-source.ts';
import { evaluateSmithCapture } from './test-smith.mjs';

const contract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G003-smith.contract.json', import.meta.url), 'utf8'),
);

test('G003 v1 Float32 Height-Correlated Smith passes limits and rejects legacy Schlick-GGX', () => {
  const { meta } = samples();
  const n = meta.length / 3;
  const good = new Float32Array(n);
  const old = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const nv = meta[3 * i];
    const nl = meta[3 * i + 1];
    const r = meta[3 * i + 2];
    good[i] = Math.fround(reference(nv, nl, r));
    old[i] = Math.fround(legacyVisibility(nv, nl, r));
  }
  const ok = analyze(good);
  assert.equal(ok.matchesStandard, true);
  assert.equal(ok.matchesLegacy, false);
  assert.equal(ok.normalOk, true);
  assert.equal(ok.reciprocal, true);
  assert.equal(ok.g2OverOne, 0);

  const bad = analyze(old);
  assert.equal(bad.matchesStandard, false);
  assert.equal(bad.matchesLegacy, true);
  assert.ok(bad.standard.relative.error > 0.99);
});

test('G003 rejects broken reciprocity and G2 > 1 energy violations', () => {
  const { meta } = samples();
  const n = meta.length / 3;
  const vals = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    vals[i] = Math.fround(reference(meta[3 * i], meta[3 * i + 1], meta[3 * i + 2]));
  }
  const asym = new Float32Array(vals);
  asym[1] *= 1.05;
  assert.equal(analyze(asym).reciprocal, false);
  assert.equal(analyze(asym).matchesStandard, false);

  const overOne = new Float32Array(vals);
  overOne[575] = 0.3; // At nv=1, nl=1, V=0.3 => G2 = 1.2 > 1.
  assert.ok(analyze(overOne).g2OverOne > 0);
  assert.equal(analyze(overOne).matchesStandard, false);
});

test('G003 extracts unique named production visibilitySmithGGX from WebGL2 and WebGPU', () => {
  const glSrc = readFileSync(
    new URL('../../packages/renderer-webgl2/src/shader-chunks.ts', import.meta.url),
    'utf8',
  );
  const wgSrc = readFileSync(
    new URL('../../packages/renderer-webgpu/src/wgsl-pbr.ts', import.meta.url),
    'utf8',
  );
  const gl = glslSmithVisibility(glSrc);
  const wg = wgslSmithVisibility(wgSrc);
  assert.ok(gl.includes('1.0 - NdotV') && gl.includes('1.0 + NdotV'));
  assert.ok(wg.includes('1.0-nv') && wg.includes('1.0+nv'));
  assert.throws(() => glslSmithVisibility('void main(){}'), /Expected exactly one/);
  assert.throws(
    () => wgslSmithVisibility('fn brdf()->vec3f{return vec3f(0);}'),
    /Expected exactly one/,
  );
});

test('archived Intel G003 legacy counterexample and standard captures both replay cleanly', () => {
  const legacyRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G003-legacy-intel.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const legacyRep = evaluateSmithCapture(legacyRaw);
  assert.deepEqual(roughnessValues, contract.cpu.roughness);
  for (const t of legacyRep.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesLegacy, true);
    assert.equal(t.matchesStandard, false);
  }

  const stdRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G003-standard-intel.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const stdRep = evaluateSmithCapture(stdRaw);
  for (const t of stdRep.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, true);
    assert.equal(t.matchesLegacy, false);
    assert.equal(t.normalOk, true);
    assert.equal(t.reciprocal, true);
    assert.equal(t.g2OverOne, 0);
  }
  assert.ok(stdRep.cross.relative.error < 1e-6);

  const spoofed = JSON.parse(stdRaw);
  spoofed.results[0].fallback = true;
  assert.throws(() => evaluateSmithCapture(JSON.stringify(spoofed)), /fallback forbidden/);
});
