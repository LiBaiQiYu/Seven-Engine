import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { analyze, f0Values, reference, samples, wrongPow4 } from './fresnel-model.ts';
import { glslFresnel, wgslFresnel } from './fresnel-source.ts';
import { evaluateFresnelCapture } from './test-fresnel.mjs';

const contract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G002-fresnel.contract.json', import.meta.url), 'utf8'),
);

test('G002 v1 CPU Float32 polynomial passes limits and rejects wrong-exponent counterexample', () => {
  const { pairs } = samples();
  const n = pairs.length / 2;
  const good = new Float32Array(n);
  const badPow4 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const f0 = pairs[2 * i];
    const x = pairs[2 * i + 1];
    good[i] = Math.fround(reference(f0, x));
    badPow4[i] = Math.fround(wrongPow4(f0, x));
  }
  const ok = analyze(good);
  assert.equal(ok.matchesStandard, true);
  assert.equal(ok.endpointsOk, true);
  assert.equal(ok.nonFinite, 0);
  assert.equal(ok.outOfRange, 0);
  assert.equal(ok.nonMonotonic, 0);

  // Verify the contract counterexample point explicitly.
  const ce = contract.counterexample;
  assert.ok(Math.abs(reference(ce.f0, ce.x) - ce.expected) < 1e-12);
  assert.ok(Math.abs(wrongPow4(ce.f0, ce.x) - ce.wrongPow4) < 1e-12);

  const bad = analyze(badPow4);
  assert.equal(bad.matchesStandard, false);
  assert.ok(bad.standard.absolute.error > 0.05);
});

test('G002 rejects out-of-range reflectance, non-monotonic output, and broken grazing limit', () => {
  const { pairs } = samples();
  const n = pairs.length / 2;
  const vals = new Float32Array(n);
  for (let i = 0; i < n; i++) vals[i] = Math.fround(reference(pairs[2 * i], pairs[2 * i + 1]));

  const brokenGrazing = new Float32Array(vals);
  brokenGrazing[4096 + 1] = 0.5;
  assert.equal(analyze(brokenGrazing).endpointsOk, false);
  assert.equal(analyze(brokenGrazing).matchesStandard, false);

  const nonMono = new Float32Array(vals);
  nonMono[100] = 0.9999;
  assert.ok(analyze(nonMono).nonMonotonic > 0);
  assert.equal(analyze(nonMono).matchesStandard, false);
});

test('G002 extracts unique named production fresnelSchlick from both WebGL2 and WebGPU', () => {
  const glSrc = readFileSync(
    new URL('../../packages/renderer-webgl2/src/shader-chunks.ts', import.meta.url),
    'utf8',
  );
  const wgSrc = readFileSync(
    new URL('../../packages/renderer-webgpu/src/wgsl-pbr.ts', import.meta.url),
    'utf8',
  );
  const gl = glslFresnel(glSrc);
  const wg = wgslFresnel(wgSrc);
  assert.ok(gl.includes('t2 * t2 * t'));
  assert.ok(wg.includes('t2*t2*t'));
  assert.ok(!wg.includes('pow('));
  assert.throws(() => glslFresnel('void main(){}'), /Expected exactly one/);
  assert.throws(() => wgslFresnel('fn brdf()->vec3f{return vec3f(0);}'), /Expected exactly one/);
});

test('archived Intel G002 dual-backend capture replays cleanly and rejects fallback', () => {
  const raw = gunzipSync(
    readFileSync(new URL('../../docs/graphics/evidence/G002-intel.json.gz', import.meta.url)),
  ).toString('utf8');
  const report = evaluateFresnelCapture(raw);
  assert.equal(report.targets.length, 2);
  assert.deepEqual(f0Values, contract.cpu.f0Values);
  for (const t of report.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, true);
    assert.equal(t.endpointsOk, true);
    assert.equal(t.count, 41050);
  }
  assert.ok(report.cross.absolute.error < 1e-6);

  const spoofed = JSON.parse(raw);
  spoofed.results[1].fallback = true;
  assert.throws(() => evaluateFresnelCapture(JSON.stringify(spoofed)), /fallback forbidden/);
});
