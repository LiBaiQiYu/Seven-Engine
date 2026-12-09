import { createModuleToken } from '@ure/core';
import type { AABB, Matrix4 } from '@ure/math';
import type { AnimationPose } from './pose';
import type { SkeletonInstance } from './skeleton-instance';

/**
 * Pluggable animation subsystem contracts (URE-TD-001 §13, ADR-0007).
 * Future StateMachine, BlendTree, IK, RootMotion, or Worker/WASM skinners implement these interfaces.
 */

export interface IAnimationPoseSource {
  readonly id: string;
  enabled: boolean;
  /** Advance internal state by `deltaTime` seconds and write the evaluated pose into `outPose`. */
  evaluate(deltaTime: number, outPose: AnimationPose): void;
}

export interface SkinningVertexInput {
  /** Rest-pose interleaved vertex data (`strideFloats` per vertex: `[px, py, pz, (nx, ny, nz), ...]`). */
  readonly restVertices: Float32Array;
  readonly strideFloats: number;
  readonly vertexCount: number;
  /** 4 joint indices per vertex (`vertexCount * 4`). */
  readonly joints: Uint16Array | Uint8Array;
  /** 4 normalized skinning weights per vertex (`vertexCount * 4`). */
  readonly weights: Float32Array;
  readonly hasNormals?: boolean | undefined;
  readonly normalOffsetFloats?: number | undefined;
}

export interface ISkinner {
  readonly name: string;
  /**
   * Transform rest-pose vertices (and normals if present) using contiguous column-major
   * `skinMatrices` (`jointCount * 16` floats) directly into `outVertices`.
   */
  skin(
    input: SkinningVertexInput,
    skinMatrices: Float32Array,
    outVertices: Float32Array,
    outBounds?: AABB,
  ): void;
}

export interface IAnimatableInstance {
  readonly id: string;
  readonly skeletonInstance: SkeletonInstance;
  enabled: boolean;
  update(deltaTime: number, rootMatrix?: Matrix4): SkeletonInstance;
}

export interface AnimationSystemStats {
  activeInstances: number;
  totalBonesEvaluated: number;
  updateTimeMs: number;
}

export interface IAnimationSystem {
  register(instance: IAnimatableInstance): void;
  unregister(id: string): boolean;
  get(id: string): IAnimatableInstance | undefined;
  update(deltaTime: number): void;
  getStats(): Readonly<AnimationSystemStats>;
  dispose(): void;
}

export const ANIMATION_TOKEN = createModuleToken<IAnimationSystem>(
  'ure.animation.system',
  'Active skeletal animation manager and updater',
);
