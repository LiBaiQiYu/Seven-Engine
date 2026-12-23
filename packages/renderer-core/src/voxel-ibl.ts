import type { Mesh } from '@ure/geometry';
import { type Matrix4, type Vec3Like, Vector3 } from '@ure/math';
import type { Texture3DDesc, Texture3DHandle } from './texture3d-types';

/** Configuration for voxelized 3D texture IBL directional occlusion (ADR-0125). */
export interface IblShadowConfig {
  enabled: boolean;
  voxelTexture: Texture3DHandle | null;
  boundsMin: Vector3;
  boundsMax: Vector3;
  /** Diffuse hemisphere IBL occlusion strength `[0, 1]` (default `0.72`). */
  strength: number;
  /** Specular reflection cone IBL occlusion strength `[0, 1]` (default `0.55`). */
  specularStrength: number;
  /** Number of ray/cone marching steps per direction (default `10`). */
  maxSteps: number;
  /** Step growth factor per sample along the marching ray (default `1.35`). */
  stepScale: number;
  /** Starting offset along the surface normal in voxel units to avoid self-occlusion (default `1.15`). */
  biasVoxels: number;
}

export function createDefaultIblShadowConfig(): IblShadowConfig {
  return {
    enabled: false,
    voxelTexture: null,
    boundsMin: new Vector3(-2, 0, -2),
    boundsMax: new Vector3(2, 2.5, 2),
    strength: 0.72,
    specularStrength: 0.55,
    maxSteps: 10,
    stepScale: 1.35,
    biasVoxels: 1.15,
  };
}

export interface VoxelMeshInput {
  readonly mesh: Mesh;
  readonly worldMatrix?: Matrix4 | undefined;
}

export interface VoxelizeOptions {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly boundsMin: Vec3Like;
  readonly boundsMax: Vec3Like;
  /** Number of separable 3-tap box-filter smoothing passes over the voxel volume (default `1`). */
  readonly blurPasses?: number | undefined;
}

function readWorldPos(
  data: Float32Array,
  floatStride: number,
  floatOffset: number,
  vertIdx: number,
  m: ArrayLike<number> | null,
  out: [number, number, number],
): void {
  const base = vertIdx * floatStride + floatOffset;
  const x = data[base] ?? 0;
  const y = data[base + 1] ?? 0;
  const z = data[base + 2] ?? 0;
  if (!m) {
    out[0] = x;
    out[1] = y;
    out[2] = z;
    return;
  }
  out[0] = (m[0] ?? 1) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0);
  out[1] = (m[1] ?? 0) * x + (m[5] ?? 1) * y + (m[9] ?? 0) * z + (m[13] ?? 0);
  out[2] = (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 1) * z + (m[14] ?? 0);
}

function blurAxis(
  src: Uint8Array,
  dst: Uint8Array,
  w: number,
  h: number,
  d: number,
  axis: 0 | 1 | 2,
): void {
  const slice = w * h;
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let cnt = 0;
        for (let k = -1; k <= 1; k++) {
          const sx = axis === 0 ? x + k : x;
          const sy = axis === 1 ? y + k : y;
          const sz = axis === 2 ? z + k : z;
          if (sx < 0 || sx >= w || sy < 0 || sy >= h || sz < 0 || sz >= d) continue;
          sum += src[sz * slice + sy * w + sx] ?? 0;
          cnt++;
        }
        dst[z * slice + y * w + x] = cnt > 0 ? Math.round(sum / cnt) : 0;
      }
    }
  }
}

/**
 * Pure CPU conservative triangle surface voxelizer emitting an `r8` `Texture3DDesc`.
 * Large triangles are subdivided proportionally to voxel size so thin walls/rings have zero holes.
 */
export function voxelizeMeshesToTexture3D(
  inputs: readonly VoxelMeshInput[],
  options: VoxelizeOptions,
): Texture3DDesc {
  const w = Math.max(4, Math.floor(options.width));
  const h = Math.max(4, Math.floor(options.height));
  const d = Math.max(4, Math.floor(options.depth));
  const slice = w * h;
  const vol = new Uint8Array(w * h * d);

  const minX = options.boundsMin.x;
  const minY = options.boundsMin.y;
  const minZ = options.boundsMin.z;
  const extX = Math.max(1e-4, options.boundsMax.x - minX);
  const extY = Math.max(1e-4, options.boundsMax.y - minY);
  const extZ = Math.max(1e-4, options.boundsMax.z - minZ);
  const invX = w / extX;
  const invY = h / extY;
  const invZ = d / extZ;

  const p0: [number, number, number] = [0, 0, 0];
  const p1: [number, number, number] = [0, 0, 0];
  const p2: [number, number, number] = [0, 0, 0];

  const mark = (wx: number, wy: number, wz: number): void => {
    const ix = Math.floor((wx - minX) * invX);
    const iy = Math.floor((wy - minY) * invY);
    const iz = Math.floor((wz - minZ) * invZ);
    if (ix >= 0 && ix < w && iy >= 0 && iy < h && iz >= 0 && iz < d) {
      vol[iz * slice + iy * w + ix] = 255;
    }
  };

  for (const input of inputs) {
    const mat = input.worldMatrix ? input.worldMatrix.elements : null;
    for (const prim of input.mesh.primitives) {
      if (prim.triangleCount <= 0) continue;
      const posAttr = prim.vertices.attributes.find((a) => a.location === 0);
      if (!posAttr) continue;
      const stride = Math.max(1, prim.vertices.strideBytes >> 2);
      const offset = posAttr.offsetBytes >> 2;
      const data = prim.vertices.data;
      const indices = prim.indices;
      const triCount = prim.triangleCount;

      for (let t = 0; t < triCount; t++) {
        const i0 = indices ? (indices[t * 3] ?? 0) : t * 3;
        const i1 = indices ? (indices[t * 3 + 1] ?? 0) : t * 3 + 1;
        const i2 = indices ? (indices[t * 3 + 2] ?? 0) : t * 3 + 2;
        readWorldPos(data, stride, offset, i0, mat, p0);
        readWorldPos(data, stride, offset, i1, mat, p1);
        readWorldPos(data, stride, offset, i2, mat, p2);

        const e1 = Math.max(
          Math.abs(p1[0] - p0[0]) * invX,
          Math.abs(p1[1] - p0[1]) * invY,
          Math.abs(p1[2] - p0[2]) * invZ,
        );
        const e2 = Math.max(
          Math.abs(p2[0] - p0[0]) * invX,
          Math.abs(p2[1] - p0[1]) * invY,
          Math.abs(p2[2] - p0[2]) * invZ,
        );
        const steps = Math.max(1, Math.min(64, Math.ceil(Math.max(e1, e2) * 1.35)));
        const invS = 1 / steps;
        for (let u = 0; u <= steps; u++) {
          const fu = u * invS;
          const vMax = steps - u;
          for (let v = 0; v <= vMax; v++) {
            const fv = v * invS;
            const fw = 1 - fu - fv;
            mark(
              fw * p0[0] + fu * p1[0] + fv * p2[0],
              fw * p0[1] + fu * p1[1] + fv * p2[1],
              fw * p0[2] + fu * p1[2] + fv * p2[2],
            );
          }
        }
      }
    }
  }

  const passes = Math.max(0, Math.min(4, Math.floor(options.blurPasses ?? 1)));
  if (passes > 0) {
    const tmp = new Uint8Array(vol.length);
    for (let p = 0; p < passes; p++) {
      blurAxis(vol, tmp, w, h, d, 0);
      blurAxis(tmp, vol, w, h, d, 1);
      blurAxis(vol, tmp, w, h, d, 2);
      vol.set(tmp);
    }
  }

  return {
    id: options.id,
    width: w,
    height: h,
    depth: d,
    format: 'r8',
    minFilter: 'linear',
    magFilter: 'linear',
    wrap: 'clamp-to-edge',
    data: vol,
  };
}
