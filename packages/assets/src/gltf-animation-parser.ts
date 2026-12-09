import type { SkinningVertexData } from '@ure/geometry';
import {
  type GltfAccessorJson,
  type GltfBufferViewJson,
  readAccessorAsFloat32,
} from './gltf-accessor';
import type {
  GltfAnimationChannelAsset,
  GltfAnimationClipAsset,
  GltfAnimationInterpolation,
  GltfAnimationPath,
  GltfNodeAsset,
  GltfSkinAsset,
} from './types';

export interface GltfSkinJson {
  readonly name?: string | undefined;
  readonly joints: readonly number[];
  readonly skeleton?: number | undefined;
  readonly inverseBindMatrices?: number | undefined;
}

export interface GltfAnimationSamplerJson {
  readonly input: number;
  readonly output: number;
  readonly interpolation?: string | undefined;
}

export interface GltfAnimationChannelJson {
  readonly sampler: number;
  readonly target: {
    readonly node?: number | undefined;
    readonly path: string;
  };
}

export interface GltfAnimationJson {
  readonly name?: string | undefined;
  readonly samplers: readonly GltfAnimationSamplerJson[];
  readonly channels: readonly GltfAnimationChannelJson[];
}

/** Read glTF `JOINTS_0` and `WEIGHTS_0` accessors into normalized `SkinningVertexData`. */
export function parsePrimitiveSkinning(
  attributes: Readonly<Record<string, number>>,
  vertexCount: number,
  accessors: readonly GltfAccessorJson[],
  bufferViews: readonly GltfBufferViewJson[],
  buffers: readonly Uint8Array[],
): SkinningVertexData | undefined {
  const jointsIdx = attributes['JOINTS_0'];
  const weightsIdx = attributes['WEIGHTS_0'];
  if (jointsIdx === undefined || weightsIdx === undefined) return undefined;
  const jointsAcc = accessors[jointsIdx];
  const weightsAcc = accessors[weightsIdx];
  if (!jointsAcc || !weightsAcc) return undefined;

  const rawJoints = readAccessorAsFloat32(jointsAcc, bufferViews, buffers);
  const rawWeights = readAccessorAsFloat32(
    // glTF 2.0 UNSIGNED_BYTE / UNSIGNED_SHORT weights are normalized even if omitted
    weightsAcc.componentType === 5121 || weightsAcc.componentType === 5123
      ? { ...weightsAcc, normalized: true }
      : weightsAcc,
    bufferViews,
    buffers,
  );

  const joints = new Uint16Array(vertexCount * 4);
  const weights = new Float32Array(vertexCount * 4);

  for (let v = 0; v < vertexCount; v++) {
    const base = v * 4;
    joints[base] = Math.max(0, Math.round(rawJoints[base] ?? 0));
    joints[base + 1] = Math.max(0, Math.round(rawJoints[base + 1] ?? 0));
    joints[base + 2] = Math.max(0, Math.round(rawJoints[base + 2] ?? 0));
    joints[base + 3] = Math.max(0, Math.round(rawJoints[base + 3] ?? 0));

    const w0 = Math.max(0, rawWeights[base] ?? 0);
    const w1 = Math.max(0, rawWeights[base + 1] ?? 0);
    const w2 = Math.max(0, rawWeights[base + 2] ?? 0);
    const w3 = Math.max(0, rawWeights[base + 3] ?? 0);
    const sum = w0 + w1 + w2 + w3;
    if (sum > 1e-6) {
      const inv = 1 / sum;
      weights[base] = w0 * inv;
      weights[base + 1] = w1 * inv;
      weights[base + 2] = w2 * inv;
      weights[base + 3] = w3 * inv;
    } else {
      weights[base] = 1;
    }
  }

  return { joints, weights };
}

/** Parse glTF 2.0 `skins` resolving joint parent hierarchies and `inverseBindMatrices`. */
export function parseGltfSkins(
  skinsJson: readonly GltfSkinJson[] | undefined,
  nodes: readonly GltfNodeAsset[],
  accessors: readonly GltfAccessorJson[],
  bufferViews: readonly GltfBufferViewJson[],
  buffers: readonly Uint8Array[],
): GltfSkinAsset[] {
  if (!skinsJson || skinsJson.length === 0) return [];

  const nodeParent = new Int32Array(nodes.length).fill(-1);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n) continue;
    for (const child of n.children) {
      if (child >= 0 && child < nodes.length) {
        nodeParent[child] = i;
      }
    }
  }

  return skinsJson.map((skin, skinIdx) => {
    const jointNodes = [...skin.joints];
    const nodeToJoint = new Map<number, number>();
    for (let j = 0; j < jointNodes.length; j++) {
      const nodeIdx = jointNodes[j];
      if (nodeIdx !== undefined) nodeToJoint.set(nodeIdx, j);
    }

    const parentJointIndices: number[] = [];
    const jointNames: string[] = [];
    for (let j = 0; j < jointNodes.length; j++) {
      const nodeIdx = jointNodes[j] ?? -1;
      jointNames.push(nodes[nodeIdx]?.name ?? `joint-${j}`);

      let pNode = nodeIdx >= 0 ? (nodeParent[nodeIdx] ?? -1) : -1;
      let parentJoint = -1;
      while (pNode >= 0) {
        const found = nodeToJoint.get(pNode);
        if (found !== undefined) {
          parentJoint = found;
          break;
        }
        pNode = nodeParent[pNode] ?? -1;
      }
      parentJointIndices.push(parentJoint);
    }

    let inverseBindMatrices: Float32Array | undefined;
    if (skin.inverseBindMatrices !== undefined) {
      const acc = accessors[skin.inverseBindMatrices];
      if (acc) {
        inverseBindMatrices = readAccessorAsFloat32(acc, bufferViews, buffers);
      }
    }

    return {
      name: skin.name ?? `skin-${skinIdx}`,
      jointNodeIndices: jointNodes,
      parentJointIndices,
      jointNames,
      skeletonRootNodeIndex: skin.skeleton,
      inverseBindMatrices,
    };
  });
}

function toInterpolation(raw: string | undefined): GltfAnimationInterpolation {
  if (raw === 'STEP') return 'step';
  if (raw === 'CUBICSPLINE') return 'cubicspline';
  return 'linear';
}

function toAnimPath(raw: string): GltfAnimationPath | null {
  if (raw === 'translation' || raw === 'rotation' || raw === 'scale') return raw;
  return null;
}

/** Parse glTF 2.0 `animations` into backend-agnostic `GltfAnimationClipAsset[]`. */
export function parseGltfAnimations(
  animsJson: readonly GltfAnimationJson[] | undefined,
  accessors: readonly GltfAccessorJson[],
  bufferViews: readonly GltfBufferViewJson[],
  buffers: readonly Uint8Array[],
): GltfAnimationClipAsset[] {
  if (!animsJson || animsJson.length === 0) return [];

  return animsJson.map((anim, idx) => {
    const channels: GltfAnimationChannelAsset[] = [];
    let duration = 0;

    for (const ch of anim.channels) {
      const targetNode = ch.target.node;
      const path = toAnimPath(ch.target.path);
      if (targetNode === undefined || !path) continue;

      const sampler = anim.samplers[ch.sampler];
      if (!sampler) continue;
      const inputAcc = accessors[sampler.input];
      const outputAcc = accessors[sampler.output];
      if (!inputAcc || !outputAcc) continue;

      const times = readAccessorAsFloat32(inputAcc, bufferViews, buffers);
      const values = readAccessorAsFloat32(outputAcc, bufferViews, buffers);
      const lastTime = times.length > 0 ? (times[times.length - 1] ?? 0) : 0;
      if (lastTime > duration) duration = lastTime;

      channels.push({
        targetNodeIndex: targetNode,
        path,
        interpolation: toInterpolation(sampler.interpolation),
        times,
        values,
      });
    }

    return {
      name: anim.name ?? `animation-${idx}`,
      duration,
      channels,
    };
  });
}
