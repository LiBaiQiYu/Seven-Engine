/**
 * Backend-agnostic vertex layout, topology, and canonical attribute location contracts.
 * Geometry never binds to a specific Shader, Material, or WebGL2/WebGPU API (URE-TD-001 §10).
 */

export type VertexSemantic =
  | 'POSITION'
  | 'NORMAL'
  | 'TEXCOORD_0'
  | 'TANGENT'
  | 'COLOR_0'
  | 'JOINTS_0'
  | 'WEIGHTS_0'
  | 'TEXCOORD_1';

export const VERTEX_ATTRIBUTE_LOCATIONS: Readonly<Record<VertexSemantic, number>> = Object.freeze({
  POSITION: 0,
  NORMAL: 1,
  TEXCOORD_0: 2,
  TANGENT: 3,
  COLOR_0: 4,
  JOINTS_0: 5,
  WEIGHTS_0: 6,
  /** Free slot across WebGL2/WebGPU (7..11 reserved for instanced mesh matrices/colors). */
  TEXCOORD_1: 12,
});

export type VertexComponentType = 'float32' | 'uint16' | 'uint8';

export type PrimitiveTopology = 'triangles' | 'lines' | 'line-strip' | 'points';

export type IndexArray = Uint16Array | Uint32Array;

export interface VertexAttributeDesc {
  readonly semantic: VertexSemantic;
  readonly location: number;
  /** Number of scalar components (1..4). */
  readonly components: 1 | 2 | 3 | 4;
  readonly type: VertexComponentType;
  readonly normalized?: boolean | undefined;
  /** Byte stride between consecutive vertices in the interleaved buffer. */
  readonly strideBytes: number;
  /** Byte offset of this attribute within a vertex record. */
  readonly offsetBytes: number;
}

export interface SkinningVertexData {
  /** 4 joint indices per vertex (`vertexCount * 4`). */
  readonly joints: Uint16Array;
  /** 4 normalized skinning weights per vertex (`vertexCount * 4`). */
  readonly weights: Float32Array;
}

export interface VertexBufferData {
  readonly data: Float32Array;
  readonly vertexCount: number;
  readonly strideBytes: number;
  readonly attributes: readonly VertexAttributeDesc[];
}
