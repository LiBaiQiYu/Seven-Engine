import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import {
  Matrix4,
  type Quaternion,
  type SeededRandom,
  type Vec3Like,
  type Vector3,
  clamp,
} from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  type BillboardShadingMode,
  type InstancedBillboardBatch,
  type MeshHandle,
} from '@ure/renderer-core/contract';
import {
  Material,
  createDissolveParams,
  createSubsurfaceParams,
} from '@ure/renderer-core/material';
import type { RenderSubmissionItem } from '@ure/renderer-core/pipeline';
import type { VfxParticleTrack, VfxShardTrack } from './types';
import { type ParticleState, emitVfxParticleTrack } from './vfx-tracks';

/**
 * Faceted 6-sided Crystalline Ice Spike geometry (20 triangles, outward CCW winding, ADR-0024).
 * Base sits at `y = 0`, razor apex reaches `y = 1.0` for ground-erupting glacial spikes.
 */
export function createIceShardMesh(id: string = '__ure_vfx_ice_shard__'): Mesh {
  const sides = 6;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const pushTri = (
    a: Vec3Like,
    b: Vec3Like,
    c: Vec3Like,
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
  ): void => {
    const e1x = b.x - a.x;
    const e1y = b.y - a.y;
    const e1z = b.z - a.z;
    const e2x = c.x - a.x;
    const e2y = c.y - a.y;
    const e2z = c.z - a.z;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const base = pos.length / 3;
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uv.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
    idx.push(base, base + 1, base + 2);
  };

  const baseRing: Vec3Like[] = [];
  const midRing: Vec3Like[] = [];
  for (let i = 0; i < sides; i++) {
    const ang = (i / sides) * Math.PI * 2;
    const wobble = 0.85 + (i % 2) * 0.24;
    baseRing.push({ x: Math.cos(ang) * 0.22 * wobble, y: 0, z: Math.sin(ang) * 0.22 * wobble });
    midRing.push({
      x: Math.cos(ang + 0.14) * 0.27 * wobble,
      y: 0.36 + (i % 3) * 0.04,
      z: Math.sin(ang + 0.14) * 0.27 * wobble,
    });
  }
  const apex: Vec3Like = { x: 0.02, y: 1.0, z: -0.02 };

  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    const b0 = baseRing[i];
    const b1 = baseRing[next];
    const m0 = midRing[i];
    const m1 = midRing[next];
    if (!b0 || !b1 || !m0 || !m1) continue;
    const u0 = i / sides;
    const u1 = (i + 1) / sides;
    // Outward CCW facets (theta increases clockwise in XZ around +Y, so (b0, m0, b1) faces outward)
    pushTri(b0, m0, b1, [u0, 0], [u0, 0.4], [u1, 0]);
    pushTri(b1, m0, m1, [u1, 0], [u0, 0.4], [u1, 0.4]);
    pushTri(m0, apex, m1, [u0, 0.4], [0.5, 1.0], [u1, 0.4]);
  }

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(pos),
        Float32Array.from(norm),
        Float32Array.from(uv),
      ),
      indices: createIndexArray(idx, pos.length / 3),
    }),
  ]);
}

export interface ShardInstanceState {
  readonly offsetX: number;
  readonly offsetZ: number;
  readonly rotY: number;
  readonly tiltX: number;
  readonly tiltZ: number;
  readonly scaleXZ: number;
  readonly scaleY: number;
  readonly delay: number;
}

export function initVfxShards(tr: VfxShardTrack, rng: SeededRandom): ShardInstanceState[] {
  const list: ShardInstanceState[] = [];
  const count = Math.max(1, Math.min(24, tr.count));
  for (let i = 0; i < count; i++) {
    const ringT = count > 1 ? i / count : 0;
    const ang = ringT * Math.PI * 2 + (rng.nextFloat() - 0.5) * 0.45;
    const isCenter = i < Math.min(2, count);
    const radius = isCenter
      ? rng.nextFloat() * tr.spawnRadius * 0.25
      : tr.spawnRadius * (0.35 + 0.65 * rng.nextFloat());
    const splay = isCenter ? 0.14 : 0.28 + 0.34 * rng.nextFloat();
    list.push({
      offsetX: Math.cos(ang) * radius,
      offsetZ: Math.sin(ang) * radius,
      rotY: rng.nextFloat() * Math.PI * 2,
      tiltX: Math.sin(ang) * splay,
      tiltZ: -Math.cos(ang) * splay,
      scaleXZ:
        (tr.scaleMin ?? 0.55) + rng.nextFloat() * ((tr.scaleMax ?? 1.25) - (tr.scaleMin ?? 0.55)),
      scaleY:
        (isCenter ? 1.35 : 0.85) *
        ((tr.heightMin ?? 0.9) + rng.nextFloat() * ((tr.heightMax ?? 2.1) - (tr.heightMin ?? 0.9))),
      delay: isCenter ? 0 : rng.nextFloat() * 0.18,
    });
  }
  return list;
}

export function createVfxShardMaterial(instId: number, ti: number, tr: VfxShardTrack): Material {
  return new Material({
    id: `vfx-shard-${instId}-${ti}`,
    shadingModel: 'pbr',
    baseColor: tr.color,
    emissiveColor: tr.emissiveColor ?? { r: 0.18, g: 0.68, b: 1.0, a: 1 },
    metallic: 0.08,
    roughness: 0.12,
    doubleSided: true,
    subsurface: createSubsurfaceParams({
      strength: 1.5,
      color: tr.emissiveColor ?? { r: 0.48, g: 0.92, b: 1.0, a: 1 },
      power: 2.8,
      distortion: 0.55,
    }),
    dissolve: createDissolveParams({
      progress: 0,
      edgeWidth: 0.14,
      edgeColor: tr.emissiveColor ?? { r: 0.58, g: 0.95, b: 1.0, a: 1 },
      edgeIntensity: 3.4,
      noiseScale: 3.6,
    }),
    castShadow: true,
    receiveShadow: true,
  });
}

export function appendVfxShardSubmissions(
  mesh: MeshHandle,
  mat: Material,
  shards: readonly ShardInstanceState[],
  matrices: Matrix4[],
  tr: VfxShardTrack,
  instPos: Vec3Like,
  instScale: number,
  localAge: number,
  dur: number,
  out: RenderSubmissionItem[],
  scratchPos: Vector3,
  scratchRot: Quaternion,
  scratchScale: Vector3,
): void {
  const normT = clamp(localAge / Math.max(0.05, dur), 0, 1);
  if (mat.dissolve) {
    mat.dissolve.progress = normT > 0.72 ? clamp((normT - 0.72) / 0.28, 0, 1) : 0;
  }
  const off = tr.offset ?? { x: 0, y: 0, z: 0 };

  for (let i = 0; i < shards.length; i++) {
    const s = shards[i];
    if (!s) continue;
    const tPop = clamp((localAge - s.delay) / 0.14, 0, 1);
    if (tPop <= 0.001) continue;
    // Snappy overshoot pop-up curve for violent ice spike eruption
    const ease = 1 - (1 - tPop) * (1 - tPop) * (1 - tPop);
    let m = matrices[i];
    if (!m) {
      m = new Matrix4();
      matrices[i] = m;
    }
    scratchPos.set(
      instPos.x + (off.x + s.offsetX) * instScale,
      instPos.y + (off.y - 0.18 * (1 - ease)) * instScale,
      instPos.z + (off.z + s.offsetZ) * instScale,
    );
    scratchRot.fromEuler(s.tiltX, s.rotY, s.tiltZ);
    scratchScale.set(
      s.scaleXZ * instScale * (0.4 + 0.6 * ease),
      s.scaleY * instScale * ease,
      s.scaleXZ * instScale * (0.4 + 0.6 * ease),
    );
    m.compose(scratchPos, scratchRot, scratchScale);
    out.push({ mesh, material: mat, worldMatrix: m, castShadow: true });
  }
}

export interface StylizedParticleBucket {
  readonly id: string;
  readonly shadingMode: BillboardShadingMode;
  readonly blendMode: 'additive' | 'alpha' | 'premultiplied';
  readonly stretched: boolean;
  readonly softFadeDistance: number;
  readonly data: Float32Array;
  readonly velocities: Float32Array | null;
  count: number;
}

export function emitParticleTrackToBuckets(
  buckets: readonly StylizedParticleBucket[],
  list: ParticleState[],
  tr: VfxParticleTrack,
  instPos: Vec3Like,
  instScale: number,
): void {
  const mode = tr.shadingMode ?? 'standard';
  const bIdx =
    mode === 'fire'
      ? 2
      : mode === 'smoke'
        ? 3
        : mode === 'spark'
          ? 4
          : mode === 'frost'
            ? 5
            : mode === 'electric'
              ? 6
              : tr.additive !== false
                ? 0
                : 1;
  const bucket = buckets[bIdx];
  if (!bucket) return;
  bucket.count = emitVfxParticleTrack(
    list,
    tr,
    instPos,
    instScale,
    bucket.data,
    bucket.count,
    bucket.data.length / BILLBOARD_INSTANCE_FLOATS,
    bucket.velocities,
  );
}

export function createVfxParticleBuckets(capacity: number): StylizedParticleBucket[] {
  const mk = (
    id: string,
    shadingMode: BillboardShadingMode,
    blendMode: 'additive' | 'alpha' | 'premultiplied',
    stretched: boolean,
    softFadeDistance: number,
    cap: number,
  ): StylizedParticleBucket => ({
    id,
    shadingMode,
    blendMode,
    stretched,
    softFadeDistance,
    data: new Float32Array(cap * BILLBOARD_INSTANCE_FLOATS),
    velocities: stretched ? new Float32Array(cap * 3) : null,
    count: 0,
  });

  return [
    mk('__ure_vfx_additive__', 'standard', 'additive', false, 0.75, capacity),
    mk('__ure_vfx_alpha__', 'standard', 'alpha', false, 0.9, capacity),
    mk('__ure_vfx_fire__', 'fire', 'premultiplied', false, 0.72, 768),
    mk('__ure_vfx_smoke__', 'smoke', 'alpha', false, 1.15, 512),
    mk('__ure_vfx_spark__', 'spark', 'additive', true, 0.35, 1024),
    mk('__ure_vfx_frost__', 'frost', 'premultiplied', false, 0.95, 512),
    mk('__ure_vfx_electric__', 'electric', 'additive', true, 0.3, 768),
  ];
}

export function flushVfxParticleBuckets(
  buckets: readonly StylizedParticleBucket[],
  elapsed: number,
  out: InstancedBillboardBatch[],
): number {
  let total = 0;
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    if (!b || b.count <= 0) continue;
    total += b.count;
    out.push({
      id: b.id,
      instanceData: b.data,
      instanceCount: b.count,
      blendMode: b.blendMode,
      shadingMode: b.shadingMode,
      velocityData: b.velocities,
      stretchFactor: b.stretched ? 0.22 : 0,
      time: elapsed,
      softFadeDistance: b.softFadeDistance,
    });
  }
  return total;
}
