import { Matrix4, Vector3 } from '@ure/math';
import { type Skeleton, multiplyMat4At, writeTrsMatrix } from './bone';
import { AnimationPose } from './pose';

/**
 * Per-character mutable skeleton pose and skinning matrix buffers (zero hot-path allocations).
 * `skinMatrices` packs `boneCount * 16` column-major floats ready for both CPU and GPU skinning.
 */
export class SkeletonInstance {
  public readonly skeleton: Skeleton;
  public readonly pose: AnimationPose;
  public readonly localMatrices: Float32Array;
  public readonly worldMatrices: Float32Array;
  public readonly skinMatrices: Float32Array;

  public constructor(skeleton: Skeleton) {
    this.skeleton = skeleton;
    const count = skeleton.boneCount;
    this.pose = new AnimationPose(count).resetToBindPose(skeleton);
    this.localMatrices = new Float32Array(count * 16);
    this.worldMatrices = new Float32Array(count * 16);
    this.skinMatrices = new Float32Array(count * 16);
    this.updateMatrices();
  }

  public get boneCount(): number {
    return this.skeleton.boneCount;
  }

  /** Reset local pose back to bind pose and refresh all world/skin matrices. */
  public resetToBindPose(): this {
    this.pose.resetToBindPose(this.skeleton);
    this.updateMatrices();
    return this;
  }

  /**
   * Propagate local TRS -> local matrices -> world joint matrices -> final skinning matrices
   * (`skin[i] = world[i] * inverseBind[i]`) in precomputed topological order.
   */
  public updateMatrices(rootMatrix?: Matrix4): this {
    const order = this.skeleton.topologicalOrder;
    const bones = this.skeleton.bones;
    const ibm = this.skeleton.inverseBindMatrices;
    const t = this.pose.translations;
    const r = this.pose.rotations;
    const s = this.pose.scales;
    const local = this.localMatrices;
    const world = this.worldMatrices;
    const skin = this.skinMatrices;

    for (let k = 0; k < order.length; k++) {
      const idx = order[k] ?? 0;
      const bone = bones[idx];
      if (!bone) continue;
      const tOff = idx * 3;
      const rOff = idx * 4;
      const mOff = idx * 16;

      writeTrsMatrix(
        t[tOff] ?? 0,
        t[tOff + 1] ?? 0,
        t[tOff + 2] ?? 0,
        r[rOff] ?? 0,
        r[rOff + 1] ?? 0,
        r[rOff + 2] ?? 0,
        r[rOff + 3] ?? 1,
        s[tOff] ?? 1,
        s[tOff + 1] ?? 1,
        s[tOff + 2] ?? 1,
        local,
        mOff,
      );

      if (bone.parentIndex < 0) {
        if (rootMatrix) {
          multiplyMat4At(rootMatrix.elements, 0, local, mOff, world, mOff);
        } else {
          for (let j = 0; j < 16; j++) {
            world[mOff + j] = local[mOff + j] ?? 0;
          }
        }
      } else {
        multiplyMat4At(world, bone.parentIndex * 16, local, mOff, world, mOff);
      }

      multiplyMat4At(world, mOff, ibm, mOff, skin, mOff);
    }

    return this;
  }

  public getBoneWorldMatrix(boneIndex: number, out: Matrix4 = new Matrix4()): Matrix4 {
    if (boneIndex < 0 || boneIndex >= this.skeleton.boneCount) {
      return out.identity();
    }
    const off = boneIndex * 16;
    out.elements.set(this.worldMatrices.subarray(off, off + 16));
    return out;
  }

  public getBoneWorldPosition(boneIndex: number, out: Vector3 = new Vector3()): Vector3 {
    if (boneIndex < 0 || boneIndex >= this.skeleton.boneCount) {
      return out.set(0, 0, 0);
    }
    const off = boneIndex * 16;
    return out.set(
      this.worldMatrices[off + 12] ?? 0,
      this.worldMatrices[off + 13] ?? 0,
      this.worldMatrices[off + 14] ?? 0,
    );
  }

  public getSkinMatrix(boneIndex: number, out: Matrix4 = new Matrix4()): Matrix4 {
    if (boneIndex < 0 || boneIndex >= this.skeleton.boneCount) {
      return out.identity();
    }
    const off = boneIndex * 16;
    out.elements.set(this.skinMatrices.subarray(off, off + 16));
    return out;
  }
}
