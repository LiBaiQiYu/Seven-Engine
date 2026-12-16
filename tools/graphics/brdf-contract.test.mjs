import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  BRASS_BASE,
  BRDF_CASES,
  dirFromAngles,
  directionalHemisphericalReflectance,
  evaluateBrdfF64,
  lambertHemisphericalIntegral,
  limits,
} from './brdf-model.ts';
import { glslDirectBrdf, wgslDirectBrdf } from './brdf-source.ts';
import { evaluateBrdfCapture } from './test-brdf.mjs';

const lambertContract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G005-lambert.contract.json', import.meta.url), 'utf8'),
);

test('G004 Cook-Torrance BRDF satisfies Helmholtz reciprocity and directional hemispherical energy bound <= 1', () => {
  for (const tc of BRDF_CASES) {
    const V = dirFromAngles(tc.thetaV, tc.phiV);
    const L = dirFromAngles(tc.thetaL, tc.phiL);
    const fwd = evaluateBrdfF64(V, L, tc.base, tc.metallic, tc.roughness, 'gltf2');
    const rev = evaluateBrdfF64(L, V, tc.base, tc.metallic, tc.roughness, 'gltf2');
    for (let c = 0; c < 3; c++) {
      const rel = Math.abs(fwd[c] - rev[c]) / Math.max(fwd[c], rev[c], 1e-12);
      assert.ok(rel < 1e-12, `reciprocity violated on ${tc.id}: ${rel}`);
    }
  }

  // 1. Pure specular GGX microfacet lobe (metallic=1, F0=1) never exceeds 1.0 at any angle.
  for (const roughness of [0.1, 0.35, 0.75, 1.0]) {
    for (const thetaV of [0.05, 0.5, 1.1]) {
      const rdh = directionalHemisphericalReflectance(
        thetaV,
        [1, 1, 1],
        1,
        roughness,
        'gltf2',
        64,
        48,
      );
      for (const ch of rdh) {
        assert.ok(ch > 0 && ch <= 1.001, `Pure specular R_dh out of energy bound: ${ch}`);
      }
    }
  }

  // 2. Realistic PBR dielectric/semi-metal albedos (<= 0.85) stay <= 1.0 at all angles;
  //    white (1.0) stays <= 1.0 at normal/mid incidence (grazing white dielectric has the
  //    well-known ~4% excess of reciprocal single-scattering kD = 1 - F(H.V)).
  for (const metallic of [0, 0.84]) {
    for (const roughness of [0.1, 0.35, 0.75, 1.0]) {
      for (const thetaV of [0.05, 0.5, 1.1]) {
        const rdhPbr = directionalHemisphericalReflectance(
          thetaV,
          [0.85, 0.85, 0.85],
          metallic,
          roughness,
          'gltf2',
          64,
          48,
        );
        for (const ch of rdhPbr) {
          assert.ok(ch > 0 && ch <= 1.0, `PBR dielectric/semi-metal R_dh out of bound: ${ch}`);
        }
        if (thetaV <= 0.5) {
          const rdhWhite = directionalHemisphericalReflectance(
            thetaV,
            [1, 1, 1],
            metallic,
            roughness,
            'gltf2',
            64,
            48,
          );
          for (const ch of rdhWhite) {
            assert.ok(ch > 0 && ch <= 1.001, `Normal/mid white R_dh out of bound: ${ch}`);
          }
        }
      }
    }
  }
});

test('G004 semi-metallic brass counterexample exposes legacy greenish hue corruption vs glTF 2.0', () => {
  const V = dirFromAngles(0.2, 0);
  const L = dirFromAngles(1.15, 0.9);
  const legacy = evaluateBrdfF64(V, L, BRASS_BASE, 0.84, 0.29, 'legacy');
  const gltf2 = evaluateBrdfF64(V, L, BRASS_BASE, 0.84, 0.29, 'gltf2');
  // Legacy brass turns greenish (G > R) while glTF 2.0 keeps warm golden R > G > B.
  assert.ok(legacy[1] > legacy[0], 'expected legacy brass G > R counterexample');
  assert.ok(gltf2[0] > gltf2[1] * 1.7 && gltf2[1] > gltf2[2] * 3, 'expected warm glTF2 brass hue');
});

test('G005 Lambert diffuse preserves exact 1/pi factor, albedo integral, and rejects missing 1/pi', () => {
  for (const albedo of lambertContract.cpu.albedos) {
    const integral = lambertHemisphericalIntegral(albedo, false);
    assert.ok(Math.abs(integral - albedo) < limits.lambertIntegral);
  }
  const ce = lambertContract.counterexample;
  const badIntegral = lambertHemisphericalIntegral(ce.albedo, true);
  assert.ok(Math.abs(badIntegral - ce.missingPiIntegral) < 1e-6);
  assert.ok(badIntegral > 1.0, 'missing 1/pi must violate energy conservation for albedo=0.5');
});

test('G004/G005 extracts production direct BRDF with achromatic dielectric kD from both backends', () => {
  const glSrc = readFileSync(
    new URL('../../packages/renderer-webgl2/src/shader-chunks.ts', import.meta.url),
    'utf8',
  );
  const wgSrc = readFileSync(
    new URL('../../packages/renderer-webgpu/src/wgsl-pbr.ts', import.meta.url),
    'utf8',
  );
  const gl = glslDirectBrdf(glSrc);
  const wg = wgslDirectBrdf(wgSrc);
  assert.ok(gl.includes('fDiel') && gl.includes('0.04'));
  assert.ok(wg.includes('fDiel') && wg.includes('0.04'));
});

test('archived Intel G004 legacy counterexample and glTF 2.0 standard captures both replay cleanly', () => {
  const legacyRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G004-legacy-intel.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const legacyRep = evaluateBrdfCapture(legacyRaw);
  for (const t of legacyRep.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesLegacy, true);
    assert.equal(t.matchesStandard, false);
  }

  const stdRaw = gunzipSync(
    readFileSync(
      new URL('../../docs/graphics/evidence/G004-standard-intel.json.gz', import.meta.url),
    ),
  ).toString('utf8');
  const stdRep = evaluateBrdfCapture(stdRaw);
  for (const t of stdRep.targets) {
    assert.equal(t.hardware, true);
    assert.equal(t.matchesStandard, true);
    assert.equal(t.matchesLegacy, false);
    assert.equal(t.reciprocal, true);
  }
  assert.ok(stdRep.maxPeerRel < 1e-5);

  const spoofed = JSON.parse(stdRaw);
  spoofed.results[1].fallback = true;
  assert.throws(() => evaluateBrdfCapture(JSON.stringify(spoofed)), /fallback forbidden/);
});
