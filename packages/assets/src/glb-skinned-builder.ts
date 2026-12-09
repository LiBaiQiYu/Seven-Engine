import { EngineError } from '@ure/core';
import type { Mesh } from '@ure/geometry';
import { type GltfAccessorJson, type GltfBufferViewJson, encodeUtf8 } from './gltf-accessor';
import type { GltfAnimationInterpolation, GltfAnimationPath, GltfMaterialAsset } from './types';

const GLB_MAGIC = 0x46546c67;
const GLB_JSON_CHUNK = 0x4e4f534a;
const GLB_BIN_CHUNK = 0x004e4942;

export interface SkinnedGlbJointSpec {
  readonly name: string;
  /** Parent joint index inside `joints` array, or `-1` for root joint. */
  readonly parentJointIndex: number;
  readonly translation?: readonly [number, number, number] | undefined;
  readonly rotation?: readonly [number, number, number, number] | undefined;
  readonly scale?: readonly [number, number, number] | undefined;
  /** Column-major 16-float inverse bind matrix. */
  readonly inverseBindMatrix: ArrayLike<number>;
}

export interface SkinnedGlbChannelSpec {
  readonly jointIndex: number;
  readonly path: GltfAnimationPath;
  readonly interpolation?: GltfAnimationInterpolation | undefined;
  readonly times: readonly number[] | Float32Array;
  readonly values: readonly number[] | Float32Array;
}

export interface SkinnedGlbAnimationSpec {
  readonly name: string;
  readonly channels: readonly SkinnedGlbChannelSpec[];
}

export interface BuildSkinnedGlbOptions {
  readonly mesh: Mesh;
  readonly joints: readonly SkinnedGlbJointSpec[];
  readonly animations?: readonly SkinnedGlbAnimationSpec[] | undefined;
  readonly material?:
    | Partial<
        Pick<
          GltfMaterialAsset,
          'name' | 'baseColor' | 'metallicFactor' | 'roughnessFactor' | 'alphaMode' | 'doubleSided'
        >
      >
    | undefined;
}

class BinaryChunkWriter {
  private readonly chunks: Uint8Array[] = [];
  private offset = 0;

  public append(bytes: Uint8Array): { readonly byteOffset: number; readonly byteLength: number } {
    const aligned = (this.offset + 3) & ~3;
    if (aligned > this.offset) {
      this.chunks.push(new Uint8Array(aligned - this.offset));
      this.offset = aligned;
    }
    const byteOffset = this.offset;
    this.chunks.push(bytes);
    this.offset += bytes.byteLength;
    return { byteOffset, byteLength: bytes.byteLength };
  }

  public finish(): Uint8Array {
    const total = (this.offset + 3) & ~3;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of this.chunks) {
      out.set(c, pos);
      pos += c.byteLength;
    }
    return out;
  }
}

/**
 * Pack a skinned `@ure/geometry` `Mesh` (with `skinning`), joint hierarchy, `inverseBindMatrices`,
 * and animation clips into a spec-compliant glTF 2.0 `.glb` binary `ArrayBuffer`.
 */
export function buildSkinnedGlb(options: BuildSkinnedGlbOptions): ArrayBuffer {
  const { mesh, joints, animations = [], material } = options;
  const prim = mesh.primitives[0];
  if (!prim || !prim.skinning) {
    throw new EngineError(
      'buildSkinnedGlb requires a Mesh whose first primitive has skinning data.',
      {
        code: 'CONFIGURATION_INVALID',
        moduleName: 'assets',
      },
    );
  }

  const writer = new BinaryChunkWriter();
  const bufferViews: GltfBufferViewJson[] = [];
  const accessors: GltfAccessorJson[] = [];

  const pushAccessor = (
    bytes: Uint8Array,
    componentType: number,
    count: number,
    type: string,
  ): number => {
    const loc = writer.append(bytes);
    const bvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: loc.byteOffset, byteLength: loc.byteLength });
    const accIdx = accessors.length;
    accessors.push({ bufferView: bvIdx, componentType, count, type });
    return accIdx;
  };

  const vCount = prim.vertexCount;
  const stride = prim.vertices.strideBytes / 4;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);

  for (let i = 0; i < vCount; i++) {
    const src = i * stride;
    positions[i * 3] = prim.vertices.data[src] ?? 0;
    positions[i * 3 + 1] = prim.vertices.data[src + 1] ?? 0;
    positions[i * 3 + 2] = prim.vertices.data[src + 2] ?? 0;
    normals[i * 3] = prim.vertices.data[src + 3] ?? 0;
    normals[i * 3 + 1] = prim.vertices.data[src + 4] ?? 1;
    normals[i * 3 + 2] = prim.vertices.data[src + 5] ?? 0;
    uvs[i * 2] = prim.vertices.data[src + 6] ?? 0;
    uvs[i * 2 + 1] = prim.vertices.data[src + 7] ?? 0;
  }

  const posAcc = pushAccessor(new Uint8Array(positions.buffer), 5126, vCount, 'VEC3');
  const normAcc = pushAccessor(new Uint8Array(normals.buffer), 5126, vCount, 'VEC3');
  const uvAcc = pushAccessor(new Uint8Array(uvs.buffer), 5126, vCount, 'VEC2');
  const jointsBytes = new Uint8Array(
    prim.skinning.joints.buffer,
    prim.skinning.joints.byteOffset,
    prim.skinning.joints.byteLength,
  );
  const weightsBytes = new Uint8Array(
    prim.skinning.weights.buffer,
    prim.skinning.weights.byteOffset,
    prim.skinning.weights.byteLength,
  );
  const jointsAcc = pushAccessor(jointsBytes, 5123, vCount, 'VEC4');
  const weightsAcc = pushAccessor(weightsBytes, 5126, vCount, 'VEC4');

  const primObj: { attributes: Record<string, number>; material: number; indices?: number } = {
    attributes: {
      POSITION: posAcc,
      NORMAL: normAcc,
      TEXCOORD_0: uvAcc,
      JOINTS_0: jointsAcc,
      WEIGHTS_0: weightsAcc,
    },
    material: 0,
  };

  if (prim.indices && prim.indices.length > 0) {
    const idxBytes = new Uint8Array(
      prim.indices.buffer,
      prim.indices.byteOffset,
      prim.indices.byteLength,
    );
    primObj.indices = pushAccessor(
      idxBytes,
      prim.indices instanceof Uint32Array ? 5125 : 5123,
      prim.indices.length,
      'SCALAR',
    );
  }

  // Inverse bind matrices accessor
  const ibmArray = new Float32Array(joints.length * 16);
  for (let j = 0; j < joints.length; j++) {
    const m = joints[j]?.inverseBindMatrix;
    if (!m) continue;
    for (let k = 0; k < 16; k++) ibmArray[j * 16 + k] = m[k] ?? 0;
  }
  const ibmAcc = pushAccessor(new Uint8Array(ibmArray.buffer), 5126, joints.length, 'MAT4');

  // Node 0 = skinned mesh node; Nodes 1..joints.length = joint nodes
  const jointChildren: number[][] = joints.map(() => []);
  const rootJointNodes: number[] = [];
  for (let j = 0; j < joints.length; j++) {
    const parent = joints[j]?.parentJointIndex ?? -1;
    const nodeIdx = j + 1;
    if (parent >= 0 && parent < joints.length) {
      jointChildren[parent]?.push(nodeIdx);
    } else {
      rootJointNodes.push(nodeIdx);
    }
  }

  const nodes: Record<string, unknown>[] = [{ name: mesh.name, mesh: 0, skin: 0 }];
  for (let j = 0; j < joints.length; j++) {
    const spec = joints[j];
    if (!spec) continue;
    const nodeObj: Record<string, unknown> = {
      name: spec.name,
      translation: spec.translation ?? [0, 0, 0],
      rotation: spec.rotation ?? [0, 0, 0, 1],
      scale: spec.scale ?? [1, 1, 1],
    };
    const ch = jointChildren[j];
    if (ch && ch.length > 0) nodeObj['children'] = ch;
    nodes.push(nodeObj);
  }

  const animationsJson = animations.map((anim) => {
    const samplers: { input: number; output: number; interpolation: string }[] = [];
    const channels: { sampler: number; target: { node: number; path: string } }[] = [];

    for (const ch of anim.channels) {
      const times = ch.times instanceof Float32Array ? ch.times : new Float32Array(ch.times);
      const values = ch.values instanceof Float32Array ? ch.values : new Float32Array(ch.values);
      const interp = ch.interpolation ?? 'linear';
      const compCount = ch.path === 'rotation' ? 4 : 3;
      const outType = ch.path === 'rotation' ? 'VEC4' : 'VEC3';
      const inAcc = pushAccessor(new Uint8Array(times.buffer), 5126, times.length, 'SCALAR');
      const outAcc = pushAccessor(
        new Uint8Array(values.buffer),
        5126,
        Math.floor(values.length / compCount),
        outType,
      );
      const samplerIdx = samplers.length;
      samplers.push({
        input: inAcc,
        output: outAcc,
        interpolation:
          interp === 'step' ? 'STEP' : interp === 'cubicspline' ? 'CUBICSPLINE' : 'LINEAR',
      });
      channels.push({
        sampler: samplerIdx,
        target: { node: ch.jointIndex + 1, path: ch.path },
      });
    }
    return { name: anim.name, samplers, channels };
  });

  const binData = writer.finish();
  const alphaModeRaw =
    material?.alphaMode === 'blend' ? 'BLEND' : material?.alphaMode === 'mask' ? 'MASK' : 'OPAQUE';

  const gltfDoc = {
    asset: { version: '2.0', generator: '@ure/assets' },
    scene: 0,
    scenes: [{ nodes: [0, ...rootJointNodes] }],
    nodes,
    meshes: [{ name: mesh.name, primitives: [primObj] }],
    skins: [
      {
        name: `${mesh.name}:skin`,
        joints: joints.map((_, j) => j + 1),
        skeleton: rootJointNodes[0],
        inverseBindMatrices: ibmAcc,
      },
    ],
    animations: animationsJson,
    materials: [
      {
        name: material?.name ?? `${mesh.name}:material`,
        pbrMetallicRoughness: {
          baseColorFactor: material?.baseColor ?? [1, 1, 1, 1],
          metallicFactor: material?.metallicFactor ?? 0.35,
          roughnessFactor: material?.roughnessFactor ?? 0.45,
        },
        alphaMode: alphaModeRaw,
        doubleSided: material?.doubleSided ?? false,
      },
    ],
    bufferViews,
    accessors,
    buffers: [{ byteLength: binData.byteLength }],
  };

  const jsonRaw = encodeUtf8(JSON.stringify(gltfDoc));
  const jsonPaddedLen = (jsonRaw.byteLength + 3) & ~3;
  const totalLength = 12 + 8 + jsonPaddedLen + 8 + binData.byteLength;
  const out = new ArrayBuffer(totalLength);
  const view = new DataView(out);
  const outBytes = new Uint8Array(out);

  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);

  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, GLB_JSON_CHUNK, true);
  outBytes.set(jsonRaw, 20);
  for (let i = jsonRaw.byteLength; i < jsonPaddedLen; i++) outBytes[20 + i] = 0x20;

  const binStart = 20 + jsonPaddedLen;
  view.setUint32(binStart, binData.byteLength, true);
  view.setUint32(binStart + 4, GLB_BIN_CHUNK, true);
  outBytes.set(binData, binStart + 8);
  return out;
}
