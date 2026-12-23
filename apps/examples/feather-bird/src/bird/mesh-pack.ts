import {
  Mesh,
  MeshPrimitive,
  VERTEX_ATTRIBUTE_LOCATIONS,
  createIndexArray,
  type SkinningVertexData,
  type VertexAttributeDesc,
  type VertexBufferData,
} from '@ure/geometry';
import { Vector3 } from '@ure/math';

function attr(
  semantic: VertexAttributeDesc['semantic'],
  components: 1 | 2 | 3 | 4,
  strideFloats: number,
  offsetFloats: number,
): VertexAttributeDesc {
  return {
    semantic,
    location: VERTEX_ATTRIBUTE_LOCATIONS[semantic],
    components,
    type: 'float32',
    strideBytes: strideFloats * 4,
    offsetBytes: offsetFloats * 4,
  };
}

export interface FeatherArrays {
  readonly pos: number[];
  readonly nor: number[];
  readonly uv: number[];
  readonly root: number[];
  readonly hinge: number[];
  readonly data: number[];
  readonly iriN: number[];
  readonly cBase: number[];
  readonly cTip: number[];
  readonly cIri: number[];
  readonly cIri2: number[];
  readonly si: number[];
  readonly sw: number[];
  readonly idx: number[];
}

const FEATHER_STRIDE = 40;
const CUSTOM_ORDER = [
  'CUSTOM_0',
  'CUSTOM_1',
  'CUSTOM_2',
  'CUSTOM_3',
  'CUSTOM_4',
  'CUSTOM_5',
  'CUSTOM_6',
  'CUSTOM_7',
] as const;

/** Builds the 40-float interleaved feather vertex buffer from the 8 custom streams. */
export function buildFeatherBuffer(a: FeatherArrays): VertexBufferData {
  const vertexCount = Math.floor(a.pos.length / 3);
  const data = new Float32Array(vertexCount * FEATHER_STRIDE);
  for (let i = 0; i < vertexCount; i++) {
    const dst = i * FEATHER_STRIDE;
    data[dst] = a.pos[i * 3] ?? 0;
    data[dst + 1] = a.pos[i * 3 + 1] ?? 0;
    data[dst + 2] = a.pos[i * 3 + 2] ?? 0;
    data[dst + 3] = a.nor[i * 3] ?? 0;
    data[dst + 4] = a.nor[i * 3 + 1] ?? 1;
    data[dst + 5] = a.nor[i * 3 + 2] ?? 0;
    data[dst + 6] = a.uv[i * 2] ?? 0;
    data[dst + 7] = a.uv[i * 2 + 1] ?? 0;
    // ADR-0107 vertex contract: pack the reference authoring streams into CUSTOM_0..7.
    // CUSTOM_0: root.xyz, rand
    let o = dst + 8;
    data[o] = a.root[i * 3] ?? 0;
    data[o + 1] = a.root[i * 3 + 1] ?? 0;
    data[o + 2] = a.root[i * 3 + 2] ?? 0;
    data[o + 3] = a.data[i * 4] ?? 0;
    // CUSTOM_1: hinge.xyz, bodyCoordOrWingId
    o += 4;
    data[o] = a.hinge[i * 3] ?? 0;
    data[o + 1] = a.hinge[i * 3 + 1] ?? 0;
    data[o + 2] = a.hinge[i * 3 + 2] ?? 0;
    data[o + 3] = a.data[i * 4 + 1] ?? 0;
    // CUSTOM_2: liftGain, channel, 0, 0
    o += 4;
    data[o] = a.data[i * 4 + 2] ?? 0;
    data[o + 1] = a.data[i * 4 + 3] ?? 0;
    data[o + 2] = 0;
    data[o + 3] = 0;
    // CUSTOM_3: platelet normal xyz, 0
    o += 4;
    data[o] = a.iriN[i * 3] ?? 0;
    data[o + 1] = a.iriN[i * 3 + 1] ?? 0;
    data[o + 2] = a.iriN[i * 3 + 2] ?? 0;
    data[o + 3] = 0;
    // CUSTOM_4..7: rgba colour/parameter blocks
    const blocks = [a.cBase, a.cTip, a.cIri, a.cIri2];
    for (let s = 0; s < 4; s++) {
      const src = blocks[s];
      o += 4;
      data[o] = src?.[i * 4] ?? 0;
      data[o + 1] = src?.[i * 4 + 1] ?? 0;
      data[o + 2] = src?.[i * 4 + 2] ?? 0;
      data[o + 3] = src?.[i * 4 + 3] ?? 0;
    }
  }
  const attributes: VertexAttributeDesc[] = [
    attr('POSITION', 3, FEATHER_STRIDE, 0),
    attr('NORMAL', 3, FEATHER_STRIDE, 3),
    attr('TEXCOORD_0', 2, FEATHER_STRIDE, 6),
  ];
  for (let s = 0; s < 8; s++) {
    const semantic = CUSTOM_ORDER[s];
    if (!semantic) continue;
    attributes.push(attr(semantic, 4, FEATHER_STRIDE, 8 + s * 4));
  }
  return { data, vertexCount, strideBytes: FEATHER_STRIDE * 4, attributes };
}

export function buildFeatherMesh(id: string, a: FeatherArrays): Mesh {
  const vertices = buildFeatherBuffer(a);
  const vertexCount = vertices.vertexCount;
  const skinning: SkinningVertexData = {
    joints: new Uint16Array(a.si),
    weights: new Float32Array(a.sw),
  };
  const primitive = new MeshPrimitive({
    id: `${id}:p`,
    vertices,
    indices: createIndexArray(a.idx, vertexCount),
    skinning,
  });
  return new Mesh(id, id, [primitive]);
}

export interface ColoredArrays {
  readonly pos: number[];
  readonly nor: number[];
  readonly col: number[];
  readonly uv: number[];
  readonly si: number[];
  readonly sw: number[];
  readonly idx: number[];
}

const COLORED_STRIDE = 12;

/** POSITION(3) + NORMAL(3) + TEXCOORD_0(2) + COLOR_0(4) skinned mesh. */
export function buildColoredMesh(id: string, a: ColoredArrays): Mesh {
  const vertexCount = Math.floor(a.pos.length / 3);
  const data = new Float32Array(vertexCount * COLORED_STRIDE);
  for (let i = 0; i < vertexCount; i++) {
    const dst = i * COLORED_STRIDE;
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
    strideBytes: COLORED_STRIDE * 4,
    attributes: [
      attr('POSITION', 3, COLORED_STRIDE, 0),
      attr('NORMAL', 3, COLORED_STRIDE, 3),
      attr('TEXCOORD_0', 2, COLORED_STRIDE, 6),
      attr('COLOR_0', 4, COLORED_STRIDE, 8),
    ],
  };
  const skinning: SkinningVertexData = {
    joints: new Uint16Array(a.si),
    weights: new Float32Array(a.sw),
  };
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray(a.idx, vertexCount),
      skinning,
    }),
  ]);
}

/** Skin mesh: POSITION + NORMAL + skinning, normals computed from indexed triangles. */
export function buildSkinnedSurfaceMesh(
  id: string,
  pos: number[],
  idx: number[],
  si: number[],
  sw: number[],
): Mesh {
  const nor = computeVertexNormals(pos, idx);
  const vertexCount = Math.floor(pos.length / 3);
  const stride = 6;
  const data = new Float32Array(vertexCount * stride);
  for (let i = 0; i < vertexCount; i++) {
    const dst = i * stride;
    data[dst] = pos[i * 3] ?? 0;
    data[dst + 1] = pos[i * 3 + 1] ?? 0;
    data[dst + 2] = pos[i * 3 + 2] ?? 0;
    data[dst + 3] = nor[i * 3] ?? 0;
    data[dst + 4] = nor[i * 3 + 1] ?? 1;
    data[dst + 5] = nor[i * 3 + 2] ?? 0;
  }
  const vertices: VertexBufferData = {
    data,
    vertexCount,
    strideBytes: stride * 4,
    attributes: [attr('POSITION', 3, stride, 0), attr('NORMAL', 3, stride, 3)],
  };
  const skinning: SkinningVertexData = {
    joints: new Uint16Array(si),
    weights: new Float32Array(sw),
  };
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray(idx, vertexCount),
      skinning,
    }),
  ]);
}

/** Area-weighted smooth normals for an indexed triangle mesh. */
export function computeVertexNormals(pos: readonly number[], idx: readonly number[]): Float32Array {
  const count = Math.floor(pos.length / 3);
  const out = new Float32Array(count * 3);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const ab = new Vector3();
  const ac = new Vector3();
  const n = new Vector3();
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const ia = idx[t] ?? 0;
    const ib = idx[t + 1] ?? 0;
    const ic = idx[t + 2] ?? 0;
    a.set(pos[ia * 3] ?? 0, pos[ia * 3 + 1] ?? 0, pos[ia * 3 + 2] ?? 0);
    b.set(pos[ib * 3] ?? 0, pos[ib * 3 + 1] ?? 0, pos[ib * 3 + 2] ?? 0);
    c.set(pos[ic * 3] ?? 0, pos[ic * 3 + 1] ?? 0, pos[ic * 3 + 2] ?? 0);
    ab.copy(b).sub(a);
    ac.copy(c).sub(a);
    n.crossVectors(ab, ac);
    for (const i of [ia, ib, ic]) {
      out[i * 3] = (out[i * 3] ?? 0) + n.x;
      out[i * 3 + 1] = (out[i * 3 + 1] ?? 0) + n.y;
      out[i * 3 + 2] = (out[i * 3 + 2] ?? 0) + n.z;
    }
  }
  for (let i = 0; i < count; i++) {
    const x = out[i * 3] ?? 0;
    const y = out[i * 3 + 1] ?? 0;
    const z = out[i * 3 + 2] ?? 0;
    const len = Math.hypot(x, y, z);
    if (len > 1e-12) {
      out[i * 3] = x / len;
      out[i * 3 + 1] = y / len;
      out[i * 3 + 2] = z / len;
    } else {
      out[i * 3] = 0;
      out[i * 3 + 1] = 1;
      out[i * 3 + 2] = 0;
    }
  }
  return out;
}
