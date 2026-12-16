import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  analyze,
  encodeCount,
  interiorCount,
  legacyGamma22ToLinear,
  legacyLinearToGamma22,
  linearToSrgb,
  samples,
  srgbToLinear,
  totalCount,
} from './srgb-model.ts';
import { glslSrgb, wgslSrgb } from './srgb-source.ts';
import { evaluateSrgbCapture } from './test-srgb.mjs';

const contract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G006-srgb.contract.json', import.meta.url), 'utf8'),
);

test('G006 v1 CPU Float32 IEC sRGB passes limits and rejects gamma 2.2 and double-encode counterexamples', () => {
  const { pairs } = samples();
  const good = new Float32Array(totalCount);
  const legacy = new Float32Array(totalCount);
  const doubled = new Float32Array(totalCount);
  for (let i = 0; i < totalCount; i++) {
    const x = pairs[2 * i];
    const mode = pairs[2 * i + 1];
    if (mode < 0.5) {
      good[i] = Math.fround(linearToSrgb(x));
      legacy[i] = Math.fround(legacyLinearToGamma22(x));
      doubled[i] = Math.fround(linearToSrgb(linearToSrgb(x)));
    } else if (mode < 1.5) {
      good[i] = Math.fround(srgbToLinear(x));
      legacy[i] = Math.fround(legacyGamma22ToLinear(x));
      doubled[i] = Math.fround(srgbToLinear(x));
    } else {
      good[i] = Math.fround(srgbToLinear(linearToSrgb(x)));
      legacy[i] = Math.fround(legacyGamma22ToLinear(legacyLinearToGamma22(x)));
      doubled[i] = Math.fround(srgbToLinear(linearToSrgb(x)));
    }
  }

  const ok = analyze(good);
  assert.equal(ok.matchesStandard, true);
  assert.equal(ok.endpointsOk, true);
  assert.equal(ok.thresholdsOk, true);
  assert.equal(ok.nonFinite, 0);
  assert.equal(ok.outOfRange, 0);
  assert.equal(ok.nonMonotonic, 0);

  // Verify contract counterexample numbers explicitly.
  const ce = contract.counterexamples;
  assert.ok(
    Math.abs(linearToSrgb(ce.gamma22DarkEncode.linear) - ce.gamma22DarkEncode.expectedSrgb) < 1e-12,
  );
  assert.ok(
    Math.abs(
      legacyLinearToGamma22(ce.gamma22DarkEncode.linear) - ce.gamma22DarkEncode.legacyGamma22,
    ) < 1e-12,
  );
  assert.ok(
    Math.abs(srgbToLinear(ce.gamma22DarkDecode.srgb) - ce.gamma22DarkDecode.expectedLinear) < 1e-12,
  );
  assert.ok(
    Math.abs(
      legacyGamma22ToLinear(ce.gamma22DarkDecode.srgb) - ce.gamma22DarkDecode.legacyGamma22,
    ) < 1e-12,
  );
  assert.ok(Math.abs(linearToSrgb(ce.doubleEncode.linear) - ce.doubleEncode.singleSrgb) < 1e-12);
  assert.ok(
    Math.abs(linearToSrgb(linearToSrgb(ce.doubleEncode.linear)) - ce.doubleEncode.doubleSrgb) <
      1e-12,
  );

  const badLegacy = analyze(legacy);
  assert.equal(badLegacy.matchesStandard, false);
  assert.ok(badLegacy.encode.error > 0.03);
  assert.ok(badLegacy.decode.error > 0.008);

  const badDoubled = analyze(doubled);
  assert.equal(badDoubled.matchesStandard, false);
  assert.ok(badDoubled.encode.error > 0.25);
});

test('G006 rejects broken endpoints, threshold discontinuity, and non-monotonic transfer', () => {
  const { pairs } = samples();
  const vals = new Float32Array(totalCount);
  for (let i = 0; i < totalCount; i++) {
    const x = pairs[2 * i];
    const mode = pairs[2 * i + 1];
    vals[i] = Math.fround(
      mode < 0.5 ? linearToSrgb(x) : mode < 1.5 ? srgbToLinear(x) : srgbToLinear(linearToSrgb(x)),
    );
  }

  const brokenEnd = new Float32Array(vals);
  brokenEnd[interiorCount] = 0.05;
  assert.equal(analyze(brokenEnd).endpointsOk, false);
  assert.equal(analyze(brokenEnd).matchesStandard, false);

  const brokenThreshold = new Float32Array(vals);
  brokenThreshold[encodeCount + interiorCount + 8] = 0.02;
  assert.equal(analyze(brokenThreshold).thresholdsOk, false);
  assert.equal(analyze(brokenThreshold).matchesStandard, false);

  const nonMono = new Float32Array(vals);
  nonMono[100] = 0.95;
  assert.ok(analyze(nonMono).nonMonotonic > 0);
  assert.equal(analyze(nonMono).matchesStandard, false);
});

test('G006 extracts unique named production linearToSrgb and srgbToLinear from both backends', () => {
  const glSrc = readFileSync(
    new URL('../../packages/renderer-webgl2/src/shader-chunks.ts', import.meta.url),
    'utf8',
  );
  const wgSrc = readFileSync(
    new URL('../../packages/renderer-webgpu/src/wgsl-common.ts', import.meta.url),
    'utf8',
  );
  const gl = glslSrgb(glSrc);
  const wg = wgslSrgb(wgSrc);
  for (const token of ['0.0031308', '0.04045', '12.92', '1.055', '0.055']) {
    assert.ok(gl.includes(token), `GLSL missing ${token}`);
    assert.ok(wg.includes(token), `WGSL missing ${token}`);
  }
  assert.ok(glSrc.includes('abs(gamma - 2.2) < 0.01'));
  assert.ok(wgSrc.includes('abs(u.encoding.z-2.2)<0.01'));
  assert.throws(() => glslSrgb('void main(){}'), /Expected exactly one/);
  assert.throws(() => wgslSrgb('fn encode(c:vec3f)->vec3f{return c;}'), /Expected exactly one/);
});

test('archived NVIDIA G006 legacy counterexample and IEC standard captures both replay cleanly', () => {
  const legacyRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G006-legacy-nvidia.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const legacyReport = evaluateSrgbCapture(legacyRaw);
  assert.equal(legacyReport.targets.length, 2);
  for (const t of legacyReport.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, false);
    assert.ok(t.encode.error > 0.03);
    assert.ok(t.decode.error > 0.008);
  }

  const standardRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G006-standard-nvidia.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const standardReport = evaluateSrgbCapture(standardRaw);
  assert.equal(standardReport.targets.length, 2);
  for (const t of standardReport.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, true);
    assert.equal(t.endpointsOk, true);
    assert.equal(t.thresholdsOk, true);
    assert.equal(t.count, totalCount);
  }
  assert.ok(standardReport.cross.error < 1e-6);

  const spoofed = JSON.parse(standardRaw);
  spoofed.results[1].fallback = true;
  assert.throws(() => evaluateSrgbCapture(JSON.stringify(spoofed)), /fallback forbidden/);
});
