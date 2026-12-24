import {
  type DecodedGltfImage,
  type GltfImageAsset,
  buildGltfResources,
  parseGlb,
  toGltfMaterialOptions,
} from '@ure/assets';
import type { Mesh, SurfacePixelBuffer } from '@ure/geometry';
import { Vector3 } from '@ure/math';
import { Material, type ForwardRenderer } from '@ure/renderer-core';
import type { PerchFrame } from '../bird/types';
import { perchRadiusAt } from './branch';

export interface BranchGlbEntry {
  mesh: Mesh;
  material: Material;
  castShadow: boolean;
  receiveShadow: boolean;
  name: string;
  baseColorPixels?: SurfacePixelBuffer | null | undefined;
}

export interface BranchGlbResult {
  entries: BranchGlbEntry[];
  dispose(): void;
}

export interface PerchTopFrame {
  /** top surface point at the requested x (root position for the bird) */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** slope along the twig in radians (`atan2(tangent.y, tangent.x)`) */
  readonly slope: number;
  /** local twig thickness relative to the species' rest perch radius */
  readonly scale: number;
}

interface PerchGeometry {
  readonly data: Float32Array;
  readonly stride: number;
  readonly offset: number;
  readonly count: number;
  readonly indices: Uint16Array | Uint32Array | null;
}

function readPerchGeometry(entries: readonly BranchGlbEntry[]): PerchGeometry | null {
  const perch = entries.find((e) => e.name === 'perch');
  if (!perch) return null;
  const prim = perch.mesh.primitives[0];
  if (!prim) return null;
  const pos = prim.vertices.attributes.find((a) => a.semantic === 'POSITION');
  if (!pos) return null;
  return {
    data: prim.vertices.data,
    stride: Math.max(1, Math.floor(pos.strideBytes / 4)),
    offset: Math.floor(pos.offsetBytes / 4),
    count: prim.vertices.vertexCount,
    indices: prim.indices ?? null,
  };
}

function perchVertexX(g: PerchGeometry, i: number): number {
  return g.data[i * g.stride + g.offset] ?? 0;
}

function perchMidZ(g: PerchGeometry, x: number): number {
  for (const tol of [0.006, 0.015, 0.03]) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < g.count; i++) {
      if (Math.abs(perchVertexX(g, i) - x) > tol) continue;
      const z = g.data[i * g.stride + g.offset + 2] ?? 0;
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    }
    if (lo <= hi) return (lo + hi) * 0.5;
  }
  return 0;
}

/** Raycast straight down onto the perch mesh (same result as the reference `top(x)`). */
function perchTopY(g: PerchGeometry, x: number, z: number): number | null {
  let best = -Infinity;
  const idx = g.indices;
  const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(g.count / 3);
  const readTri = (
    t: number,
    out: [number, number, number, number, number, number, number, number, number],
  ) => {
    const ia = idx ? (idx[t * 3] ?? 0) : t * 3;
    const ib = idx ? (idx[t * 3 + 1] ?? 0) : t * 3 + 1;
    const ic = idx ? (idx[t * 3 + 2] ?? 0) : t * 3 + 2;
    const sa = ia * g.stride + g.offset;
    const sb = ib * g.stride + g.offset;
    const sc = ic * g.stride + g.offset;
    out[0] = g.data[sa] ?? 0;
    out[1] = g.data[sa + 1] ?? 0;
    out[2] = g.data[sa + 2] ?? 0;
    out[3] = g.data[sb] ?? 0;
    out[4] = g.data[sb + 1] ?? 0;
    out[5] = g.data[sb + 2] ?? 0;
    out[6] = g.data[sc] ?? 0;
    out[7] = g.data[sc + 1] ?? 0;
    out[8] = g.data[sc + 2] ?? 0;
  };
  const v: [number, number, number, number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0,
  ];
  for (let t = 0; t < triCount; t++) {
    readTri(t, v);
    const ax = v[0] - x;
    const az = v[2] - z;
    const bx = v[3] - x;
    const bz = v[5] - z;
    const cx = v[6] - x;
    const cz = v[8] - z;
    // 2D point-in-triangle in XZ (vertical ray).
    const e0x = bx - ax;
    const e0z = bz - az;
    const e1x = cx - ax;
    const e1z = cz - az;
    const denom = e0x * e1z - e0z * e1x;
    if (Math.abs(denom) < 1e-14) continue;
    const px = -ax;
    const pz = -az;
    const u = (px * e1z - pz * e1x) / denom;
    if (u < 0 || u > 1) continue;
    const w = (e0x * pz - e0z * px) / denom;
    if (w < 0 || u + w > 1) continue;
    const y = v[1] + (v[4] - v[1]) * u + (v[7] - v[1]) * w;
    if (y > best) best = y;
  }
  return Number.isFinite(best) ? best : null;
}

/** Top-surface frame of the loaded `branch.glb` at world x, matching the reference perchFrames(). */
export function measurePerchTop(
  entries: readonly BranchGlbEntry[],
  x: number,
): PerchTopFrame | null {
  const g = readPerchGeometry(entries);
  if (!g) return null;
  const topAt = (px: number): { x: number; y: number; z: number } | null => {
    const z = perchMidZ(g, px);
    const y = perchTopY(g, px, z);
    return y === null ? null : { x: px, y, z };
  };
  const center = topAt(x);
  if (!center) return null;
  const left = topAt(x - 0.03);
  const right = topAt(x + 0.03);
  let slope = 0;
  if (left && right) {
    const tx = right.x - left.x;
    const ty = right.y - left.y;
    const tz = right.z - left.z;
    const len = Math.hypot(tx, ty, tz) || 1;
    slope = Math.atan2(ty / len, tx / len);
  }
  // The reference HopLayer scales the toes by perchRadiusAt(x) / restRadius.
  const scale = Math.min(1 - 0.18 * x, 2.2);
  return { x: center.x, y: center.y, z: center.z, slope, scale };
}

export type PerchSampler = (x: number, out: PerchFrame) => PerchFrame | null;

/** Cached world-space perch frames along the loaded `branch.glb` `perch` mesh. */
export function createPerchSampler(entries: readonly BranchGlbEntry[]): PerchSampler | null {
  const g = readPerchGeometry(entries);
  if (!g) return null;
  const cache = new Map<number, PerchFrame | null>();
  const sample = (x: number): PerchFrame | null => {
    const key = Math.round(x * 1000);
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const top = (px: number): { x: number; y: number; z: number } | null => {
      const z = perchMidZ(g, px);
      const y = perchTopY(g, px, z);
      return y === null ? null : { x: px, y, z };
    };
    const center = top(x);
    if (!center) {
      cache.set(key, null);
      return null;
    }
    const pa = top(x - 0.03);
    const pb = top(x + 0.03);
    const tangent = new Vector3(1, 0, 0);
    const up = new Vector3(0, 1, 0);
    if (pa && pb) {
      tangent.set(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      if (tangent.lengthSq() < 1e-12) tangent.set(1, 0, 0);
      else tangent.normalize();
      up.set(0, 1, 0).addScaledVector(tangent, -tangent.y).normalize();
    }
    const frame: PerchFrame = {
      point: new Vector3(center.x, center.y, center.z),
      up,
      tangent,
      radius: perchRadiusAt(x),
    };
    cache.set(key, frame);
    return frame;
  };
  return (x, out) => {
    const f = sample(x);
    if (!f) return null;
    out.point.copy(f.point);
    out.up.copy(f.up);
    out.tangent.copy(f.tangent);
    out.radius = f.radius;
    return out;
  };
}

async function decodeBranchImage(image: GltfImageAsset): Promise<DecodedGltfImage | null> {
  if (image.data.byteLength === 0 || typeof createImageBitmap !== 'function') return null;
  const copy = new Uint8Array(image.data.byteLength);
  copy.set(image.data);
  const blob = new Blob([copy], { type: image.mimeType || 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return null;
  }
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return {
    width: img.width,
    height: img.height,
    data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength),
  };
}

/** Loads the reference Blender perch (`branch.glb`) via `@ure/assets` `buildGltfResources` (ADR-0115). */
export async function loadBranchGlb(
  renderer: ForwardRenderer,
  url: string,
  onProgress?: (fraction: number) => void,
): Promise<BranchGlbResult> {
  onProgress?.(0.02);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  let buffer: ArrayBuffer;
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (contentLength > 0) {
          onProgress?.(Math.min(0.82, (received / contentLength) * 0.82));
        } else {
          onProgress?.(Math.min(0.75, 0.1 + received / (received + 260_000)));
        }
      }
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    buffer = merged.buffer;
  } else {
    buffer = await response.arrayBuffer();
  }
  onProgress?.(0.9);
  const asset = parseGlb(buffer, 'branch.glb');
  const decodedPixels = new Map<string, SurfacePixelBuffer>();
  const built = await buildGltfResources(
    asset,
    {
      uploadMesh: (mesh) => mesh,
      uploadTexture: (desc) => {
        const handle = renderer.uploadTexture(desc);
        if (desc.data instanceof Uint8Array && desc.width > 0 && desc.height > 0) {
          decodedPixels.set(handle.id, {
            width: desc.width,
            height: desc.height,
            data: desc.data,
            srgb: desc.colorSpace !== 'linear',
          });
        }
        return handle;
      },
      createMaterial: (input) => new Material(toGltfMaterialOptions(input)),
      releaseTexture: (handle) => {
        decodedPixels.delete(handle.id);
        renderer.destroyTexture(handle.id);
      },
    },
    { decoder: decodeBranchImage, maxAnisotropy: 8, colorSpaceMode: 'legacy' },
  );
  const entries: BranchGlbEntry[] = built.entries.map((e) => {
    const texId = e.material.baseColorTexture?.id;
    return {
      mesh: e.mesh,
      material: e.material,
      castShadow: !/perch|hairs/i.test(e.name),
      receiveShadow: true,
      name: e.name,
      baseColorPixels: texId ? (decodedPixels.get(texId) ?? null) : null,
    };
  });
  onProgress?.(1);
  return {
    entries,
    dispose() {
      built.dispose();
    },
  };
}
