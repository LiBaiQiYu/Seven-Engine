import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import type { ForwardRenderer, MeshHandle } from '@ure/renderer-core';
import type { CompiledMap } from '../sim/map-compiler';

/**
 * Shared terrain-conforming ground overlay meshes for slope-safe skill telegraphs,
 * vortex capture rings and other world-space range indicators.
 *
 * All vertices sample `CompiledMap.getHeightAt` directly and add a small slope-aware clearance so
 * large curved overlays (radii up to ~16m) cannot sink under ramp edges or convex terrain folds.
 */

const VERT_STRIDE = 8; // pos(3) + normal(3) + uv(2)

function writeVert(
  buf: Float32Array,
  vIdx: number,
  x: number,
  y: number,
  z: number,
  u: number,
  v: number,
): void {
  const o = vIdx * VERT_STRIDE;
  buf[o] = x;
  buf[o + 1] = y;
  buf[o + 2] = z;
  buf[o + 3] = 0;
  buf[o + 4] = 1;
  buf[o + 5] = 0;
  buf[o + 6] = u;
  buf[o + 7] = v;
}

function buildRingIndices(segs: number): number[] {
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  return idx;
}

function buildGridIndices(cols: number, rows: number): number[] {
  const idx: number[] = [];
  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * stride + c;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  return idx;
}

function makeDynamicMesh(
  renderer: ForwardRenderer,
  id: string,
  vertexCount: number,
  indices: readonly number[],
): { mesh: MeshHandle; data: Float32Array } {
  const pos = new Array<number>(vertexCount * 3).fill(0);
  const nor = new Array<number>(vertexCount * 3).fill(0);
  const uv = new Array<number>(vertexCount * 2).fill(0);
  for (let i = 0; i < vertexCount; i++) nor[i * 3 + 1] = 1;
  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  const mesh = new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray([...indices], vertexCount),
    }),
  ]);
  return { mesh: renderer.uploadMesh(mesh), data: vertices.data };
}

/**
 * Height for a terrain-conforming overlay vertex: surface height + base lift + bounded clearance
 * derived from local terrain gradient and convex crest curvature (ramps/ridge folds never clip).
 */
export function sampleTerrainOverlayY(
  map: Pick<CompiledMap, 'getHeightAt'>,
  x: number,
  z: number,
  baseLift: number,
  slopeScale = 0.42,
): number {
  const h = map.getHeightAt(x, z);
  const eps = 0.45;
  const hxP = map.getHeightAt(x + eps, z);
  const hxM = map.getHeightAt(x - eps, z);
  const hzP = map.getHeightAt(x, z + eps);
  const hzM = map.getHeightAt(x, z - eps);
  const slope = Math.hypot(hxP - hxM, hzP - hzM) / (eps * 2);
  const convexX = Math.max(0, h - 0.5 * (hxP + hxM));
  const convexZ = Math.max(0, h - 0.5 * (hzP + hzM));
  const convexity = convexX + convexZ;
  return h + baseLift + Math.min(0.2, slope * slopeScale) + Math.min(0.14, convexity * 0.85);
}

/** Probe center + 4 cardinal neighbors to detect whether a small footprint touches a slope or fold. */
export function isTerrainSlopedAt(
  map: Pick<CompiledMap, 'getHeightAt'>,
  cx: number,
  cz: number,
  radius: number,
  threshold = 0.014,
): boolean {
  const h0 = map.getHeightAt(cx, cz);
  return (
    Math.abs(map.getHeightAt(cx + radius, cz) - h0) >= threshold ||
    Math.abs(map.getHeightAt(cx - radius, cz) - h0) >= threshold ||
    Math.abs(map.getHeightAt(cx, cz + radius) - h0) >= threshold ||
    Math.abs(map.getHeightAt(cx, cz - radius) - h0) >= threshold
  );
}

/** Write unit terrain normal at `(x, z)` into `out[offset..offset+2]` and return slope magnitude. */
export function sampleTerrainNormal(
  map: Pick<CompiledMap, 'getHeightAt'>,
  x: number,
  z: number,
  out: Float32Array,
  offset: number,
): number {
  const eps = 0.45;
  const dhdx = (map.getHeightAt(x + eps, z) - map.getHeightAt(x - eps, z)) / (eps * 2);
  const dhdz = (map.getHeightAt(x, z + eps) - map.getHeightAt(x, z - eps)) / (eps * 2);
  const nx = -dhdx;
  const ny = 1;
  const nz = -dhdz;
  const invLen = 1 / Math.hypot(nx, ny, nz);
  out[offset] = nx * invLen;
  out[offset + 1] = ny * invLen;
  out[offset + 2] = nz * invLen;
  return Math.hypot(dhdx, dhdz);
}

/** Build a static world-space terrain-conforming annulus (optionally skipping `'void'` quads). */
export function buildStaticTerrainRingMesh(
  map: Pick<CompiledMap, 'getHeightAt' | 'getZoneAt'>,
  id: string,
  cx: number,
  cz: number,
  innerR: number,
  outerR: number,
  baseLift: number,
  segments = 72,
  clipVoid = false,
  slopeScale = 0.32,
): Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const ix = cx + ca * innerR;
    const iz = cz + sa * innerR;
    const ox = cx + ca * outerR;
    const oz = cz + sa * outerR;
    const iy = sampleTerrainOverlayY(map, ix, iz, baseLift, slopeScale);
    const oy = sampleTerrainOverlayY(map, ox, oz, baseLift, slopeScale);
    pos.push(ix, iy, iz, ox, oy, oz);
    nor.push(0, 1, 0, 0, 1, 0);
    uv.push(i / segments, 0, i / segments, 1);
  }
  for (let i = 0; i < segments; i++) {
    if (clipVoid) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const am = (a0 + a1) * 0.5;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const cm = Math.cos(am);
      const sm = Math.sin(am);
      if (
        map.getZoneAt(cx + c0 * innerR, cz + s0 * innerR) === 'void' ||
        map.getZoneAt(cx + c0 * outerR, cz + s0 * outerR) === 'void' ||
        map.getZoneAt(cx + c1 * innerR, cz + s1 * innerR) === 'void' ||
        map.getZoneAt(cx + c1 * outerR, cz + s1 * outerR) === 'void' ||
        map.getZoneAt(cx + cm * innerR, cz + sm * innerR) === 'void' ||
        map.getZoneAt(cx + cm * outerR, cz + sm * outerR) === 'void'
      ) {
        continue;
      }
    }
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  if (idx.length === 0) {
    idx.push(0, 0, 0);
  }
  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray(idx, vertices.vertexCount),
    }),
  ]);
}

/** Dynamic world-space annulus that conforms to terrain every frame. */
export class TerrainRingMesh {
  public readonly mesh: MeshHandle;
  private readonly data: Float32Array;

  public constructor(
    private readonly renderer: ForwardRenderer,
    private readonly map: Pick<CompiledMap, 'getHeightAt'>,
    id: string,
    public readonly segments = 80,
  ) {
    const slot = makeDynamicMesh(renderer, id, (segments + 1) * 2, buildRingIndices(segments));
    this.mesh = slot.mesh;
    this.data = slot.data;
  }

  public update(
    cx: number,
    cz: number,
    innerR: number,
    outerR: number,
    baseLift: number,
    angleOffset = 0,
    slopeScale = 0.42,
  ): void {
    const buf = this.data;
    const segs = this.segments;
    for (let i = 0; i <= segs; i++) {
      const a = angleOffset + (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ix = cx + ca * innerR;
      const iz = cz + sa * innerR;
      const ox = cx + ca * outerR;
      const oz = cz + sa * outerR;
      writeVert(
        buf,
        i * 2,
        ix,
        sampleTerrainOverlayY(this.map, ix, iz, baseLift, slopeScale),
        iz,
        i / segs,
        0,
      );
      writeVert(
        buf,
        i * 2 + 1,
        ox,
        sampleTerrainOverlayY(this.map, ox, oz, baseLift, slopeScale),
        oz,
        i / segs,
        1,
      );
    }
    this.renderer.updateMeshVertices(this.mesh.id, 0, buf);
  }
}

/** Dynamic world-space rotated quad subdivided into `divs x divs` cells to drape over slopes. */
export class TerrainQuadMesh {
  public readonly mesh: MeshHandle;
  private readonly data: Float32Array;

  public constructor(
    private readonly renderer: ForwardRenderer,
    private readonly map: Pick<CompiledMap, 'getHeightAt'>,
    id: string,
    public readonly divs = 3,
  ) {
    const count = (divs + 1) * (divs + 1);
    const slot = makeDynamicMesh(renderer, id, count, buildGridIndices(divs, divs));
    this.mesh = slot.mesh;
    this.data = slot.data;
  }

  public update(
    cx: number,
    cz: number,
    halfWidth: number,
    halfDepth: number,
    yaw: number,
    baseLift: number,
    slopeScale = 0.08,
  ): void {
    const buf = this.data;
    const divs = this.divs;
    const stride = divs + 1;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (let r = 0; r <= divs; r++) {
      const v = r / divs;
      const lz = (v - 0.5) * 2 * halfDepth;
      for (let c = 0; c <= divs; c++) {
        const u = c / divs;
        const lx = (u - 0.5) * 2 * halfWidth;
        const wx = cx + lx * cosY + lz * sinY;
        const wz = cz - lx * sinY + lz * cosY;
        writeVert(
          buf,
          r * stride + c,
          wx,
          sampleTerrainOverlayY(this.map, wx, wz, baseLift, slopeScale),
          wz,
          u,
          v,
        );
      }
    }
    this.renderer.updateMeshVertices(this.mesh.id, 0, buf);
  }
}

/** Dynamic world-space polar disc that conforms to terrain every frame. */
export class TerrainDiscMesh {
  public readonly mesh: MeshHandle;
  private readonly data: Float32Array;

  public constructor(
    private readonly renderer: ForwardRenderer,
    private readonly map: Pick<CompiledMap, 'getHeightAt'>,
    id: string,
    public readonly angSegs = 48,
    public readonly radRings = 8,
  ) {
    const count = (angSegs + 1) * (radRings + 1);
    const slot = makeDynamicMesh(renderer, id, count, buildGridIndices(angSegs, radRings));
    this.mesh = slot.mesh;
    this.data = slot.data;
  }

  public update(
    cx: number,
    cz: number,
    radius: number,
    baseLift: number,
    angleOffset = 0,
    slopeScale = 0.42,
  ): void {
    const buf = this.data;
    const stride = this.angSegs + 1;
    const safeRadius = Math.max(0.02, radius);
    for (let r = 0; r <= this.radRings; r++) {
      const rr = (r / this.radRings) * safeRadius;
      for (let c = 0; c <= this.angSegs; c++) {
        const a = angleOffset + (c / this.angSegs) * Math.PI * 2;
        const px = cx + Math.cos(a) * rr;
        const pz = cz + Math.sin(a) * rr;
        writeVert(
          buf,
          r * stride + c,
          px,
          sampleTerrainOverlayY(this.map, px, pz, baseLift, slopeScale),
          pz,
          c / this.angSegs,
          r / this.radRings,
        );
      }
    }
    this.renderer.updateMeshVertices(this.mesh.id, 0, buf);
  }
}
