import { AABB, Sphere, Vector3 } from '@ure/math';
import {
  type IndexArray,
  type PrimitiveTopology,
  type SkinningVertexData,
  VERTEX_ATTRIBUTE_LOCATIONS,
  type VertexAttributeDesc,
  type VertexBufferData,
} from './types';

/**
 * Pack position (3), optional normal (3), and optional uv (2) arrays into a single cache-friendly
 * interleaved `Float32Array` vertex buffer with canonical attribute descriptors.
 */
export function createInterleavedVertexBuffer(
  positions: ArrayLike<number>,
  normals?: ArrayLike<number>,
  uvs?: ArrayLike<number>,
): VertexBufferData {
  const vertexCount = Math.floor(positions.length / 3);
  const hasNormals = normals !== undefined && normals.length >= vertexCount * 3;
  const hasUvs = uvs !== undefined && uvs.length >= vertexCount * 2;

  const floatsPerVertex = 3 + (hasNormals ? 3 : 0) + (hasUvs ? 2 : 0);
  const strideBytes = floatsPerVertex * 4;
  const data = new Float32Array(vertexCount * floatsPerVertex);

  const attributes: VertexAttributeDesc[] = [
    {
      semantic: 'POSITION',
      location: VERTEX_ATTRIBUTE_LOCATIONS.POSITION,
      components: 3,
      type: 'float32',
      strideBytes,
      offsetBytes: 0,
    },
  ];

  let nextOffsetFloats = 3;
  const normalOffset = nextOffsetFloats;
  if (hasNormals) {
    attributes.push({
      semantic: 'NORMAL',
      location: VERTEX_ATTRIBUTE_LOCATIONS.NORMAL,
      components: 3,
      type: 'float32',
      strideBytes,
      offsetBytes: normalOffset * 4,
    });
    nextOffsetFloats += 3;
  }

  const uvOffset = nextOffsetFloats;
  if (hasUvs) {
    attributes.push({
      semantic: 'TEXCOORD_0',
      location: VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_0,
      components: 2,
      type: 'float32',
      strideBytes,
      offsetBytes: uvOffset * 4,
    });
  }

  for (let i = 0; i < vertexCount; i++) {
    const dst = i * floatsPerVertex;
    const pIdx = i * 3;
    data[dst] = positions[pIdx] ?? 0;
    data[dst + 1] = positions[pIdx + 1] ?? 0;
    data[dst + 2] = positions[pIdx + 2] ?? 0;

    if (hasNormals && normals) {
      data[dst + normalOffset] = normals[pIdx] ?? 0;
      data[dst + normalOffset + 1] = normals[pIdx + 1] ?? 1;
      data[dst + normalOffset + 2] = normals[pIdx + 2] ?? 0;
    }

    if (hasUvs && uvs) {
      const uvIdx = i * 2;
      data[dst + uvOffset] = uvs[uvIdx] ?? 0;
      data[dst + uvOffset + 1] = uvs[uvIdx + 1] ?? 0;
    }
  }

  return {
    data,
    vertexCount,
    strideBytes,
    attributes,
  };
}

/** Compute tight local `AABB` and enclosing `Sphere` from a `VertexBufferData`. */
export function computeVertexBufferBounds(
  buffer: VertexBufferData,
  outBox: AABB = new AABB(),
  outSphere: Sphere = new Sphere(),
): { readonly bounds: AABB; readonly boundingSphere: Sphere } {
  outBox.makeEmpty();
  outSphere.makeEmpty();

  const posAttr = buffer.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr || buffer.vertexCount === 0) {
    return { bounds: outBox, boundingSphere: outSphere };
  }

  const bytes = posAttr.type === 'float32' ? 4 : posAttr.type === 'uint16' ? 2 : 1;
  const stride = posAttr.strideBytes || posAttr.components * bytes;
  const offset = posAttr.offsetBytes;
  if (
    !Number.isSafeInteger(stride) ||
    stride <= 0 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset + (buffer.vertexCount - 1) * stride + posAttr.components * bytes > buffer.data.byteLength
  )
    throw new RangeError('Position attribute exceeds vertex buffer');
  if (bytes !== 4 || posAttr.components < 3 || stride % 4 || offset % 4) {
    const { data } = buffer;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const scale = posAttr.normalized && bytes < 4 ? (bytes === 1 ? 255 : 65535) : 1;
    const point = new Vector3();
    const read = (at: number) =>
      bytes === 4
        ? view.getFloat32(at, true)
        : Math.fround((bytes === 1 ? view.getUint8(at) : view.getUint16(at, true)) / scale);
    const position = (at: number) =>
      point.set(
        read(at),
        posAttr.components > 1 ? read(at + bytes) : 0,
        posAttr.components > 2 ? read(at + 2 * bytes) : 0,
      );
    for (let i = 0; i < buffer.vertexCount; i++)
      outBox.expandByPoint(position(offset + i * stride));
    const center = outBox.getCenter(new Vector3());
    let radiusSq = 0;
    for (let i = 0; i < buffer.vertexCount; i++) {
      radiusSq = Math.max(radiusSq, position(offset + i * stride).distanceToSq(center));
    }
    outSphere.set(center, Math.sqrt(radiusSq));
    return { bounds: outBox, boundingSphere: outSphere };
  }

  const strideFloats = stride / 4;
  const offsetFloats = posAttr.offsetBytes / 4;
  const data = buffer.data;
  const tmp = new Vector3();

  for (let i = 0; i < buffer.vertexCount; i++) {
    const base = i * strideFloats + offsetFloats;
    tmp.set(data[base] ?? 0, data[base + 1] ?? 0, data[base + 2] ?? 0);
    outBox.expandByPoint(tmp);
  }

  const center = outBox.getCenter(new Vector3());
  let maxDistSq = 0;
  for (let i = 0; i < buffer.vertexCount; i++) {
    const base = i * strideFloats + offsetFloats;
    const dx = (data[base] ?? 0) - center.x;
    const dy = (data[base + 1] ?? 0) - center.y;
    const dz = (data[base + 2] ?? 0) - center.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq > maxDistSq) {
      maxDistSq = distSq;
    }
  }
  outSphere.set(center, Math.sqrt(maxDistSq));
  return { bounds: outBox, boundingSphere: outSphere };
}

export interface MeshPrimitiveInit {
  readonly id: string;
  readonly vertices: VertexBufferData;
  readonly indices?: IndexArray | undefined;
  readonly topology?: PrimitiveTopology | undefined;
  readonly skinning?: SkinningVertexData | undefined;
}

/**
 * Single draw primitive with vertex/index data, optional skinning weights, and cached bounding volumes.
 */
export class MeshPrimitive {
  public readonly id: string;
  public readonly topology: PrimitiveTopology;
  public readonly vertices: VertexBufferData;
  public readonly indices: IndexArray | undefined;
  public readonly skinning: SkinningVertexData | undefined;
  public readonly bounds: AABB;
  public readonly boundingSphere: Sphere;

  public constructor(init: MeshPrimitiveInit) {
    this.id = init.id;
    this.topology = init.topology ?? 'triangles';
    this.vertices = init.vertices;
    this.indices = init.indices;
    this.skinning = init.skinning;
    const { bounds, boundingSphere } = computeVertexBufferBounds(init.vertices);
    this.bounds = bounds;
    this.boundingSphere = boundingSphere;
  }

  public get vertexCount(): number {
    return this.vertices.vertexCount;
  }

  public get indexCount(): number {
    return this.indices ? this.indices.length : 0;
  }

  public get triangleCount(): number {
    if (this.topology !== 'triangles') {
      return 0;
    }
    const count = this.indices ? this.indices.length : this.vertices.vertexCount;
    return Math.floor(count / 3);
  }
}

/**
 * Backend-agnostic geometry container holding one or more `MeshPrimitive`s and aggregate bounds.
 */
export class Mesh {
  public readonly id: string;
  public readonly name: string;
  public readonly primitives: readonly MeshPrimitive[];
  public readonly bounds: AABB;
  public readonly boundingSphere: Sphere;
  public readonly totalVertexCount: number;
  public readonly totalTriangleCount: number;

  public constructor(id: string, name: string, primitives: readonly MeshPrimitive[]) {
    this.id = id;
    this.name = name;
    this.primitives = Object.freeze([...primitives]);
    this.bounds = new AABB();
    this.boundingSphere = new Sphere();

    let vCount = 0;
    let tCount = 0;
    for (const prim of primitives) {
      vCount += prim.vertexCount;
      tCount += prim.triangleCount;
      if (!prim.bounds.isEmpty()) {
        this.bounds.expandByAABB(prim.bounds);
      }
    }
    this.totalVertexCount = vCount;
    this.totalTriangleCount = tCount;

    if (primitives.length === 1 && primitives[0] && !primitives[0].boundingSphere.isEmpty()) {
      this.boundingSphere.copy(primitives[0].boundingSphere);
    } else if (!this.bounds.isEmpty()) {
      const center = this.bounds.getCenter(new Vector3());
      let maxRadius = 0;
      for (const prim of primitives) {
        if (prim.boundingSphere.isEmpty()) continue;
        const dist = center.distanceTo(prim.boundingSphere.center) + prim.boundingSphere.radius;
        if (dist > maxRadius) {
          maxRadius = dist;
        }
      }
      this.boundingSphere.set(center, maxRadius);
    }
  }
}

/** Choose compact `Uint16Array` when vertex count <= 65535, otherwise `Uint32Array`. */
export function createIndexArray(indices: readonly number[], vertexCount: number): IndexArray {
  return vertexCount > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
}

/**
 * Pack per-vertex `(joints, weights)` into an interleaved 8-float GPU skinning buffer
 * `[j0, j1, j2, j3, w0, w1, w2, w3]` with normalized weights.
 */
export function packSkinningBuffer(
  skinning: SkinningVertexData,
  vertexCount: number,
): Float32Array {
  const out = new Float32Array(vertexCount * 8);
  for (let i = 0; i < vertexCount; i++) {
    const src = i * 4;
    const dst = i * 8;
    out[dst] = skinning.joints[src] ?? 0;
    out[dst + 1] = skinning.joints[src + 1] ?? 0;
    out[dst + 2] = skinning.joints[src + 2] ?? 0;
    out[dst + 3] = skinning.joints[src + 3] ?? 0;

    const w0 = skinning.weights[src] ?? 0;
    const w1 = skinning.weights[src + 1] ?? 0;
    const w2 = skinning.weights[src + 2] ?? 0;
    const w3 = skinning.weights[src + 3] ?? 0;
    const sum = w0 + w1 + w2 + w3;
    if (sum > 1e-6) {
      const inv = 1 / sum;
      out[dst + 4] = w0 * inv;
      out[dst + 5] = w1 * inv;
      out[dst + 6] = w2 * inv;
      out[dst + 7] = w3 * inv;
    } else {
      out[dst + 4] = 1;
      out[dst + 5] = 0;
      out[dst + 6] = 0;
      out[dst + 7] = 0;
    }
  }
  return out;
}
