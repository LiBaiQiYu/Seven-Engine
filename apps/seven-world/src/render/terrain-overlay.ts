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
 * derived from local terrain gradient (ramps/ridge folds get a little extra breathing room).
 */
export function sampleTerrainOverlayY(
  map: Pick<CompiledMap, 'getHeightAt'>,
  x: number,
  z: number,
  baseLift: number,
): number {
  const h = map.getHeightAt(x, z);
  const eps = 0.4;
  const dhx = map.getHeightAt(x + eps, z) - map.getHeightAt(x - eps, z);
  const dhz = map.getHeightAt(x, z + eps) - map.getHeightAt(x, z - eps);
  const slope = Math.hypot(dhx, dhz) / (eps * 2);
  return h + baseLift + Math.min(0.2, slope * 0.42);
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
      writeVert(buf, i * 2, ix, sampleTerrainOverlayY(this.map, ix, iz, baseLift), iz, i / segs, 0);
      writeVert(
        buf,
        i * 2 + 1,
        ox,
        sampleTerrainOverlayY(this.map, ox, oz, baseLift),
        oz,
        i / segs,
        1,
      );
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

  public update(cx: number, cz: number, radius: number, baseLift: number, angleOffset = 0): void {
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
          sampleTerrainOverlayY(this.map, px, pz, baseLift),
          pz,
          c / this.angSegs,
          r / this.radRings,
        );
      }
    }
    this.renderer.updateMeshVertices(this.mesh.id, 0, buf);
  }
}
