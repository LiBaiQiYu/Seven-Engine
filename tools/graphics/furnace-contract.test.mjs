import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  analyze,
  gridCount,
  referenceSingleScatter,
  referenceTable,
  totalCount,
} from './furnace-model.ts';
import { evaluateFurnaceCapture } from './test-furnace.mjs';

const contract = JSON.parse(
  readFileSync(
    new URL('../../docs/graphics/G010-white-furnace.contract.json', import.meta.url),
    'utf8',
  ),
);

test('G010 v1 Float64 white furnace distinguishes single-scattering loss from multi-scattering restoration', () => {
  const refEss = referenceTable();
  const good = new Float32Array(totalCount);
  const energyGain = new Float32Array(totalCount);
  const uncompensatedAsMulti = new Float32Array(totalCount);
  for (let i = 0; i < gridCount; i++) {
    const ess = refEss[i];
    good[i] = Math.fround(ess);
    good[gridCount + i] = 1.0;
    // Counterexample 1: energy-gaining BRDF (e.g. missing normalization) exceeds 1.0.
    energyGain[i] = Math.fround(ess * 1.25);
    energyGain[gridCount + i] = 1.0;
    // Counterexample 2: claiming single-scattering satisfies white furnace E_ms == 1.0.
    uncompensatedAsMulti[i] = Math.fround(ess);
    uncompensatedAsMulti[gridCount + i] = Math.fround(ess);
  }

  const ok = analyze(good);
  assert.equal(ok.matchesStandard, true);
  assert.equal(ok.physicsOk, true);
  assert.equal(ok.nonFinite, 0);
  // Verify exact analytical 1 - ln(2) ~= 0.30685 at N.V = 1, r = 1 within QMC tolerance.
  assert.ok(
    Math.abs(referenceSingleScatter(1.0, 1.0) - contract.expectations.roughNormalAnalyticalEss) <
      1e-3,
  );

  // Reject energy-gaining BRDF.
  const gainReport = analyze(energyGain);
  assert.equal(gainReport.matchesStandard, false);
  assert.ok(gainReport.maxOvershoot > 0.2);

  // Reject confusing single-scattering with energy-conserving multi-scattering.
  const uncompReport = analyze(uncompensatedAsMulti);
  assert.equal(uncompReport.matchesStandard, false);
  assert.ok(uncompReport.maxMultiScatterError > 0.65);
});

test('archived NVIDIA G010 dual-backend white furnace capture replays cleanly and rejects fallback', () => {
  const raw = gunzipSync(
    readFileSync(new URL('../../docs/graphics/evidence/G010-nvidia.json.gz', import.meta.url)),
  ).toString('utf8');
  const report = evaluateFurnaceCapture(raw);
  assert.equal(report.targets.length, 2);
  for (const t of report.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, true);
    assert.equal(t.physicsOk, true);
    assert.equal(t.nonFinite, 0);
    assert.equal(t.count, totalCount);
    assert.ok(t.maxSingleScatterError < 1e-5);
    assert.ok(t.maxMultiScatterError < 1e-6);
  }
  assert.ok(report.maxPeerDiff < 1e-5);

  const spoofed = JSON.parse(raw);
  spoofed.results[1].fallback = true;
  assert.throws(() => evaluateFurnaceCapture(JSON.stringify(spoofed)), /fallback forbidden/);
});
