import { MeshSurfaceSampler, createSurfaceSample, samplePixelBuffer } from '@ure/geometry';
import { Vector3, type ColorLike } from '@ure/math';
import {
  SURFACE_STRAND_FLOATS,
  type SurfaceStrandBatch,
  packSurfaceStrand,
} from '@ure/renderer-core';
import { mulberry32, smoothstep } from '../bird/util';
import { GRIP_X } from './branch';
import type { BranchGlbEntry } from './branch-glb';
import type { Sway } from './sway';

// Botanically grounded cloud-forest twig moss (Lampornis calolaemus habitat):
// Mature woody bark across tropical, temperate, and boreal zones is glabrous (bare wood),
// not carpeted in brown hair. We concentrate compact bryophyte moss cushions strictly on
// moisture-catching upper/dorsal surfaces and real UV-sampled green moss patches, leaving
// bare brown bark crisp and clean, with only sparse delicate filaments along moss cushions
// and young shoot tips. Strands are interleaved so prefix LOD preserves an even visual mix.

const TOTAL_COUNT = 10_500;
const FINE_RATIO = 0.065;
const FELT_X0 = -3.25;

/**
 * Sample localized epiphytic moss cushions and sparse fine filaments across the loaded `perch`
 * mesh into one compact GPU-instanced `SurfaceStrandBatch` (48 bytes/strand, single draw call).
 */
export function createBranchFuzz(
  entries: readonly BranchGlbEntry[],
  sway?: Sway | null,
): SurfaceStrandBatch | null {
  const perchEntry = entries.find((e) => e.name === 'perch');
  if (!perchEntry) return null;
  const sampler = MeshSurfaceSampler.fromMesh(perchEntry.mesh, 0, {
    seed: 31,
    triangleWeight: (_tri, _area, centroid) => (centroid.x <= FELT_X0 - 0.1 ? 0 : 1),
  });
  if (!sampler) return null;

  const rng = mulberry32(31);
  const sample = createSurfaceSample();
  const texColor: ColorLike = { r: 1, g: 1, b: 1, a: 1 };
  const colorMap = perchEntry.baseColorPixels && sampler.hasUv ? perchEntry.baseColorPixels : null;
  const data = new Float32Array(TOTAL_COUNT * SURFACE_STRAND_FLOATS);

  const t1 = new Vector3();
  const t2 = new Vector3();
  const along = new Vector3();
  const tipDir = new Vector3();
  const refZ = new Vector3(0, 0, 1);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let emitted = 0;

  const maxAttempts = TOTAL_COUNT * 14;
  for (let attempt = 0; emitted < TOTAL_COUNT && attempt < maxAttempts; attempt++) {
    sampler.sample(sample, rng);
    const p = sample.position;
    if (p.x <= FELT_X0) continue;
    const n = sample.normal;

    // Suppress moss cleanly under the bird's toes and fade toward the left cut end.
    const gripMask =
      (0.18 + 0.82 * smoothstep(0.14, 0.25, Math.abs(p.x - GRIP_X))) * smoothstep(-3.2, -2.55, p.x);
    if (gripMask < 0.05) continue;

    // Moisture-catching dorsal bias + organic clumping noise (bare underside & bark stay clean).
    const topFactor = smoothstep(-0.1, 0.5, n.y);
    const undersideCut = smoothstep(-0.22, 0.14, n.y);
    const clumpNoise =
      Math.sin(p.x * 7.3 + p.z * 11.1) * 0.3 +
      Math.sin(p.x * 19.7 - p.y * 15.3 + 1.7) * 0.2 +
      Math.sin(p.x * 37.9 + p.z * 29.1 + 0.6) * 0.1;

    let mossMask = smoothstep(0.12, 0.68, topFactor * 0.92 + clumpNoise) * undersideCut;
    let hasTex = false;
    if (colorMap) {
      samplePixelBuffer(colorMap, sample.uv.x, sample.uv.y, texColor);
      hasTex = true;
      const greenExcess = texColor.g - Math.max(texColor.r * 0.88, texColor.b * 1.02);
      const texAffinity = smoothstep(-0.015, 0.075, greenExcess);
      mossMask = Math.min(1, texAffinity * 0.78 + mossMask * 0.38 * texAffinity + mossMask * 0.24);
    }

    // Probabilistic bare-bark rejection: bare brown wood stays crisp and hairless.
    const accept = mossMask * mossMask * gripMask;
    if (accept < 0.05 || rng() > accept) continue;

    const allowFine = mossMask > 0.32 || (p.x > 0.35 && n.y > 0.05);
    const isFine = allowFine && rng() < FINE_RATIO;

    t1.copy(refZ);
    if (Math.abs(n.z) > 0.8) t1.set(1, 0, 0);
    t1.crossVectors(n, t1);
    if (t1.lengthSq() < 1e-8) t1.set(1, 0, 0);
    else t1.normalize();
    t2.crossVectors(n, t1);
    const phi = rng() * Math.PI * 2;
    t1.scale(Math.cos(phi)).addScaledVector(t2, Math.sin(phi));
    t2.crossVectors(n, t1);
    if (t2.lengthSq() < 1e-8) t2.copy(refZ);
    else t2.normalize();

    const hMoss = rng();
    let cr = 0.038 + 0.11 * hMoss;
    let cg = 0.072 + 0.175 * hMoss;
    let cb = 0.01 + 0.032 * hMoss;
    if (hasTex) {
      cr = cr * 0.62 + Math.min(1, texColor.r * 1.08) * 0.38;
      cg = cg * 0.62 + Math.min(1, texColor.g * 1.08) * 0.38;
      cb = cb * 0.62 + Math.min(1, texColor.b * 1.08) * 0.38;
    }

    let length: number;
    let halfWidth: number;
    let lean: number;
    let tipBoost: number;
    if (isFine) {
      length = 0.007 + rng() * 0.01;
      halfWidth = 0.00022 + rng() * 0.00018;
      lean = 0.48 + rng() * 0.42;
      const proj = 1 - n.x * n.x;
      if (Math.abs(proj) > 1e-4) {
        along.set(1 - n.x * n.x, -n.x * n.y, -n.x * n.z).normalize();
        if (rng() < 0.5) along.negate();
      } else {
        along.copy(t1);
      }
      along.addScaledVector(t1, (rng() - 0.5) * 0.8).normalize();
      t1.copy(along);
      cr = cr * 0.72 + 0.05;
      cg = cg * 0.72 + 0.07;
      cb = cb * 0.72 + 0.02;
      tipBoost = 1.45;
    } else {
      length = (0.0032 + rng() * 0.0075) * (0.55 + 0.55 * mossMask) * Math.max(0.35, gripMask);
      halfWidth = 0.00055 + rng() * 0.0005;
      lean = 0.1 + rng() * 0.52;
      tipBoost = 1.22;
    }

    tipDir
      .copy(n)
      .scale(1 - lean)
      .addScaledVector(t1, lean)
      .normalize();

    const px = p.x - n.x * 0.0007;
    const py = p.y - n.y * 0.0007;
    const pz = p.z - n.z * 0.0007;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (pz < minZ) minZ = pz;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
    if (pz > maxZ) maxZ = pz;

    packSurfaceStrand(
      data,
      emitted,
      px,
      py,
      pz,
      length,
      tipDir.x,
      tipDir.y,
      tipDir.z,
      halfWidth,
      cr,
      cg,
      cb,
      tipBoost,
    );
    emitted++;
  }

  if (emitted === 0) return null;
  const instanceData =
    emitted === TOTAL_COUNT ? data : data.subarray(0, emitted * SURFACE_STRAND_FLOATS);
  const shaderExtension = sway ? sway.createBranchSwayExtension('branch.fuzz') : null;

  return {
    id: 'branch.fuzz',
    instanceData,
    instanceCount: emitted,
    lodCenter: new Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5),
    lodNear: 2.8,
    lodFar: 7.0,
    minDensity: 0.5,
    minPixelWidth: 0.78,
    rootOcclusion: 0.38,
    tipBrightness: 1.02,
    backlitStrength: 0.5,
    backlitColor: { r: 0.78, g: 0.96, b: 0.54, a: 1 },
    roughness: 0.88,
    receiveShadow: true,
    shaderExtension,
    version: 1,
  };
}
