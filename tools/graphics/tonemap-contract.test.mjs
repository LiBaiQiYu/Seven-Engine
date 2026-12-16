import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  analyze,
  samples,
  toneMapAces,
  toneMapReinhard,
  totalCount,
  unclampedAcesFloat32,
} from './tonemap-model.ts';
import { glslTonemap, wgslTonemap } from './tonemap-source.ts';
import { evaluateTonemapCapture } from './test-tonemap.mjs';

const contract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G009-tonemap.contract.json', import.meta.url), 'utf8'),
);

test('G009 v1 CPU Float32 Reinhard & ACES pass limits and reject raw clamp and unclamped ACES overflow', () => {
  const { pairs } = samples();
  const good = new Float32Array(totalCount);
  const rawClamp = new Float32Array(totalCount);
  const badAces = new Float32Array(totalCount);
  for (let i = 0; i < totalCount; i++) {
    const x = pairs[2 * i];
    const isAces = pairs[2 * i + 1] >= 3.5;
    good[i] = Math.fround(isAces ? toneMapAces(x) : toneMapReinhard(x));
    rawClamp[i] = Math.fround(Math.min(Math.max(x, 0), 1));
    badAces[i] = isAces ? unclampedAcesFloat32(x) : Math.fround(toneMapReinhard(x));
  }

  const ok = analyze(good);
  assert.equal(ok.matchesStandard, true);
  assert.equal(ok.endpointsOk, true);
  assert.equal(ok.nonFinite, 0);
  assert.equal(ok.outOfRange, 0);
  assert.equal(ok.nonMonotonic, 0);

  // Counterexample 1: raw clamp destroys highlights above 1.0.
  const ceClamp = contract.counterexamples.rawClamp;
  assert.equal(toneMapReinhard(ceClamp.x), ceClamp.reinhardExpected);
  assert.equal(analyze(rawClamp).matchesStandard, false);
  assert.ok(analyze(rawClamp).maxReinhardError >= 0.49);

  // Counterexample 2: unclamped ACES overshoots > 1.0 in saturation and overflows to NaN at 1e20.
  const ceAces = contract.counterexamples.unclampedAcesOverflow;
  assert.ok(unclampedAcesFloat32(ceAces.saturationX) > 1.03);
  assert.ok(Number.isNaN(unclampedAcesFloat32(ceAces.overflowX)));
  const badReport = analyze(badAces);
  assert.equal(badReport.matchesStandard, false);
  assert.ok(badReport.nonFinite > 0);
  assert.ok(badReport.outOfRange > 0);
});

test('G009 rejects non-monotonic shoulder and extracts unique named tone mapping from both backends', () => {
  const { pairs } = samples();
  const vals = new Float32Array(totalCount);
  for (let i = 0; i < totalCount; i++) {
    vals[i] = Math.fround(
      pairs[2 * i + 1] >= 3.5 ? toneMapAces(pairs[2 * i]) : toneMapReinhard(pairs[2 * i]),
    );
  }
  vals[120] = 0.01;
  assert.ok(analyze(vals).nonMonotonic > 0);
  assert.equal(analyze(vals).matchesStandard, false);

  const glSrc = readFileSync(
    new URL('../../packages/renderer-webgl2/src/shader-chunks.ts', import.meta.url),
    'utf8',
  );
  const wgSrc = readFileSync(
    new URL('../../packages/renderer-webgpu/src/wgsl-common.ts', import.meta.url),
    'utf8',
  );
  const gl = glslTonemap(glSrc);
  const wg = wgslTonemap(wgSrc);
  assert.ok(gl.includes('65504.0'));
  assert.ok(wg.includes('65504.0'));
  assert.throws(() => glslTonemap('void main(){}'), /Expected exactly one/);
  assert.throws(() => wgslTonemap('fn main(){}'), /Expected exactly one/);
});

test('archived NVIDIA G009 dual-backend capture replays cleanly and rejects fallback', () => {
  const raw = gunzipSync(
    readFileSync(new URL('../../docs/graphics/evidence/G009-nvidia.json.gz', import.meta.url)),
  ).toString('utf8');
  const report = evaluateTonemapCapture(raw);
  assert.equal(report.targets.length, 2);
  for (const t of report.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, true);
    assert.equal(t.endpointsOk, true);
    assert.equal(t.nonFinite, 0);
    assert.equal(t.outOfRange, 0);
    assert.equal(t.nonMonotonic, 0);
    assert.equal(t.count, totalCount);
  }
  assert.ok(report.maxPeerDiff < 1e-6);

  const spoofed = JSON.parse(raw);
  spoofed.results[1].fallback = true;
  assert.throws(() => evaluateTonemapCapture(JSON.stringify(spoofed)), /fallback forbidden/);
});
