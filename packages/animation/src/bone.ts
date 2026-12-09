import { EngineError } from '@ure/core';
import { Matrix4, type QuatLike, Quaternion, type Vec3Like, Vector3 } from '@ure/math';

/**
 * Bone definition and immutable shared `Skeleton` template (URE-TD-001 §13, ADR-0007).
 * Parent-before-child topological evaluation order is precomputed once at creation.
 */

export interface BoneDefinition {
  readonly name: string;
  /** Parent bone index inside `Skeleton.bones`, or `-1` for a root bone. */
  readonly parentIndex: number;
  readonly restTranslation?: Vec3Like | undefined;
  readonly restRotation?: QuatLike | undefined;
  readonly restScale?: Vec3Like | undefined;
  /** Optional column-major 4x4 inverse bind matrix (auto-computed from rest pose when omitted). */
  readonly inverseBindMatrix?: Matrix4 | ArrayLike<number> | undefined;
}

export interface BoneData {
  readonly index: number;
  readonly name: string;
  readonly parentIndex: number;
  readonly restTranslation: readonly [number, number, number];
  readonly restRotation: readonly [number, number, number, number];
  readonly restScale: readonly [number, number, number];
}

function writeTrsMatrix(
  tx: number,
  ty: number,
  tz: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  sx: number,
  sy: number,
  sz: number,
  out: Float32Array,
  offset: number,
): void {
  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;
  const wx = qw * x2;
  const wy = qw * y2;
  const wz = qw * z2;

  out[offset] = (1 - (yy + zz)) * sx;
  out[offset + 1] = (xy + wz) * sx;
  out[offset + 2] = (xz - wy) * sx;
  out[offset + 3] = 0;

  out[offset + 4] = (xy - wz) * sy;
  out[offset + 5] = (1 - (xx + zz)) * sy;
  out[offset + 6] = (yz + wx) * sy;
  out[offset + 7] = 0;

  out[offset + 8] = (xz + wy) * sz;
  out[offset + 9] = (yz - wx) * sz;
  out[offset + 10] = (1 - (xx + yy)) * sz;
  out[offset + 11] = 0;

  out[offset + 12] = tx;
  out[offset + 13] = ty;
  out[offset + 14] = tz;
  out[offset + 15] = 1;
}

export function multiplyMat4At(
  a: Float32Array,
  aOff: number,
  b: Float32Array,
  bOff: number,
  out: Float32Array,
  outOff: number,
): void {
  const a00 = a[aOff] ?? 0;
  const a10 = a[aOff + 1] ?? 0;
  const a20 = a[aOff + 2] ?? 0;
  const a30 = a[aOff + 3] ?? 0;
  const a01 = a[aOff + 4] ?? 0;
  const a11 = a[aOff + 5] ?? 0;
  const a21 = a[aOff + 6] ?? 0;
  const a31 = a[aOff + 7] ?? 0;
  const a02 = a[aOff + 8] ?? 0;
  const a12 = a[aOff + 9] ?? 0;
  const a22 = a[aOff + 10] ?? 0;
  const a32 = a[aOff + 11] ?? 0;
  const a03 = a[aOff + 12] ?? 0;
  const a13 = a[aOff + 13] ?? 0;
  const a23 = a[aOff + 14] ?? 0;
  const a33 = a[aOff + 15] ?? 0;

  for (let col = 0; col < 4; col++) {
    const bo = bOff + col * 4;
    const oo = outOff + col * 4;
    const b0 = b[bo] ?? 0;
    const b1 = b[bo + 1] ?? 0;
    const b2 = b[bo + 2] ?? 0;
    const b3 = b[bo + 3] ?? 0;
    out[oo] = a00 * b0 + a01 * b1 + a02 * b2 + a03 * b3;
    out[oo + 1] = a10 * b0 + a11 * b1 + a12 * b2 + a13 * b3;
    out[oo + 2] = a20 * b0 + a21 * b1 + a22 * b2 + a23 * b3;
    out[oo + 3] = a30 * b0 + a31 * b1 + a32 * b2 + a33 * b3;
  }
}

export { writeTrsMatrix };

/**
 * Immutable shared skeleton rig storing bones, precomputed parent-before-child topological order,
 * and contiguous column-major `inverseBindMatrices` (`boneCount * 16` floats).
 */
export class Skeleton {
  public readonly id: string;
  public readonly name: string;
  public readonly bones: readonly BoneData[];
  public readonly topologicalOrder: Uint16Array;
  public readonly inverseBindMatrices: Float32Array;
  private readonly indexByName = new Map<string, number>();

  public constructor(id: string, bones: readonly BoneDefinition[], name?: string) {
    this.id = id;
    this.name = name ?? id;

    const count = bones.length;
    const frozenBones: BoneData[] = [];
    for (let i = 0; i < count; i++) {
      const def = bones[i];
      if (!def) continue;
      if (def.parentIndex >= count || def.parentIndex < -1 || def.parentIndex === i) {
        throw new EngineError(`Bone "${def.name}" has invalid parentIndex ${def.parentIndex}.`, {
          code: 'CONFIGURATION_INVALID',
          moduleName: 'animation',
        });
      }
      const rot = new Quaternion(
        def.restRotation?.x ?? 0,
        def.restRotation?.y ?? 0,
        def.restRotation?.z ?? 0,
        def.restRotation?.w ?? 1,
      ).normalize();
      const data: BoneData = Object.freeze({
        index: i,
        name: def.name,
        parentIndex: def.parentIndex,
        restTranslation: [
          def.restTranslation?.x ?? 0,
          def.restTranslation?.y ?? 0,
          def.restTranslation?.z ?? 0,
        ] as const,
        restRotation: [rot.x, rot.y, rot.z, rot.w] as const,
        restScale: [def.restScale?.x ?? 1, def.restScale?.y ?? 1, def.restScale?.z ?? 1] as const,
      });
      frozenBones.push(data);
      this.indexByName.set(def.name, i);
    }
    this.bones = Object.freeze(frozenBones);

    // Precompute parent-before-child evaluation order (detecting cycles)
    const order = new Uint16Array(count);
    const state = new Uint8Array(count); // 0=unvisited, 1=visiting, 2=done
    let cursor = 0;

    const visit = (idx: number): void => {
      if (state[idx] === 2) return;
      if (state[idx] === 1) {
        throw new EngineError(`Cycle detected in Skeleton "${id}" bone hierarchy.`, {
          code: 'CONFIGURATION_INVALID',
          moduleName: 'animation',
        });
      }
      state[idx] = 1;
      const parent = frozenBones[idx]?.parentIndex ?? -1;
      if (parent >= 0) {
        visit(parent);
      }
      state[idx] = 2;
      order[cursor++] = idx;
    };

    for (let i = 0; i < count; i++) {
      visit(i);
    }
    this.topologicalOrder = order;

    // Build contiguous column-major inverse bind matrices (auto-invert rest world pose when omitted)
    const restLocal = new Float32Array(count * 16);
    const restWorld = new Float32Array(count * 16);
    const ibm = new Float32Array(count * 16);
    const tmpMat = new Matrix4();

    for (let k = 0; k < count; k++) {
      const idx = order[k] ?? 0;
      const bone = frozenBones[idx];
      if (!bone) continue;
      const off = idx * 16;
      writeTrsMatrix(
        bone.restTranslation[0],
        bone.restTranslation[1],
        bone.restTranslation[2],
        bone.restRotation[0],
        bone.restRotation[1],
        bone.restRotation[2],
        bone.restRotation[3],
        bone.restScale[0],
        bone.restScale[1],
        bone.restScale[2],
        restLocal,
        off,
      );
      if (bone.parentIndex < 0) {
        restWorld.set(restLocal.subarray(off, off + 16), off);
      } else {
        multiplyMat4At(restWorld, bone.parentIndex * 16, restLocal, off, restWorld, off);
      }
    }

    for (let i = 0; i < count; i++) {
      const def = bones[i];
      const off = i * 16;
      const provided = def?.inverseBindMatrix;
      if (provided instanceof Matrix4) {
        ibm.set(provided.elements, off);
      } else if (provided && provided.length >= 16) {
        for (let m = 0; m < 16; m++) {
          ibm[off + m] = provided[m] ?? 0;
        }
      } else {
        tmpMat.elements.set(restWorld.subarray(off, off + 16));
        if (!tmpMat.invert()) {
          tmpMat.identity();
        }
        ibm.set(tmpMat.elements, off);
      }
    }

    this.inverseBindMatrices = ibm;
  }

  public get boneCount(): number {
    return this.bones.length;
  }

  public findBoneIndex(name: string): number {
    return this.indexByName.get(name) ?? -1;
  }

  public getInverseBindMatrix(boneIndex: number, out: Matrix4 = new Matrix4()): Matrix4 {
    const off = boneIndex * 16;
    if (boneIndex < 0 || boneIndex >= this.bones.length) {
      return out.identity();
    }
    out.elements.set(this.inverseBindMatrices.subarray(off, off + 16));
    return out;
  }

  public getRestPosition(boneIndex: number, out: Vector3 = new Vector3()): Vector3 {
    const b = this.bones[boneIndex];
    if (!b) return out.set(0, 0, 0);
    return out.set(b.restTranslation[0], b.restTranslation[1], b.restTranslation[2]);
  }
}
