import {
  Mesh,
  MeshPrimitive,
  VERTEX_ATTRIBUTE_LOCATIONS,
  createIndexArray,
  type VertexAttributeDesc,
  type VertexBufferData,
} from '@ure/geometry';
import { Vector3 } from '@ure/math';

export interface StaticArrays {
  pos: number[];
  nor: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

const STRIDE = 12;

function attr(
  semantic: VertexAttributeDesc['semantic'],
  components: 1 | 2 | 3 | 4,
  offset: number,
): VertexAttributeDesc {
  return {
    semantic,
    location: VERTEX_ATTRIBUTE_LOCATIONS[semantic],
    components,
    type: 'float32',
    strideBytes: STRIDE * 4,
    offsetBytes: offset * 4,
  };
}

export function emptyStaticArrays(): StaticArrays {
  return { pos: [], nor: [], uv: [], col: [], idx: [] };
}

/** POSITION(3) + NORMAL(3) + TEXCOORD_0(2) + COLOR_0(4) static mesh. */
export function buildStaticMesh(id: string, a: StaticArrays): Mesh {
  const vertexCount = Math.floor(a.pos.length / 3);
  const data = new Float32Array(vertexCount * STRIDE);
  for (let i = 0; i < vertexCount; i++) {
    const dst = i * STRIDE;
    data[dst] = a.pos[i * 3] ?? 0;
    data[dst + 1] = a.pos[i * 3 + 1] ?? 0;
    data[dst + 2] = a.pos[i * 3 + 2] ?? 0;
    data[dst + 3] = a.nor[i * 3] ?? 0;
    data[dst + 4] = a.nor[i * 3 + 1] ?? 1;
    data[dst + 5] = a.nor[i * 3 + 2] ?? 0;
    data[dst + 6] = a.uv[i * 2] ?? 0;
    data[dst + 7] = a.uv[i * 2 + 1] ?? 0;
    data[dst + 8] = a.col[i * 3] ?? 1;
    data[dst + 9] = a.col[i * 3 + 1] ?? 1;
    data[dst + 10] = a.col[i * 3 + 2] ?? 1;
    data[dst + 11] = 1;
  }
  const vertices: VertexBufferData = {
    data,
    vertexCount,
    strideBytes: STRIDE * 4,
    attributes: [
      attr('POSITION', 3, 0),
      attr('NORMAL', 3, 3),
      attr('TEXCOORD_0', 2, 6),
      attr('COLOR_0', 4, 8),
    ],
  };
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray(a.idx, vertexCount),
    }),
  ]);
}

/** Append a smooth ellipsoid to an existing static array set. */
export function addEllipsoid(
  a: StaticArrays,
  center: { x: number; y: number; z: number },
  rx: number,
  ry: number,
  rz: number,
  color: { r: number; g: number; b: number },
  segW = 14,
  segH = 10,
): void {
  const start = a.pos.length / 3;
  for (let iy = 0; iy <= segH; iy++) {
    const v = iy / segH;
    const theta = v * Math.PI;
    const sy = Math.cos(theta);
    const sr = Math.sin(theta);
    for (let ix = 0; ix <= segW; ix++) {
      const u = ix / segW;
      const phi = u * Math.PI * 2;
      const nx = sr * Math.cos(phi);
      const ny = sy;
      const nz = sr * Math.sin(phi);
      a.pos.push(center.x + nx * rx, center.y + ny * ry, center.z + nz * rz);
      const n = new Vector3(nx / rx, ny / ry, nz / rz).normalize();
      a.nor.push(n.x, n.y, n.z);
      a.uv.push(u, v);
      a.col.push(color.r * 0.82, color.g * 0.86, color.b * 0.82);
    }
  }
  for (let iy = 0; iy < segH; iy++) {
    for (let ix = 0; ix < segW; ix++) {
      const i0 = start + iy * (segW + 1) + ix;
      const i1 = i0 + segW + 1;
      a.idx.push(i0, i1, i0 + 1, i1, i1 + 1, i0 + 1);
    }
  }
}

export type { StaticArrays as StaticMeshArrays };
export type StaticColor = { r: number; g: number; b: number };
