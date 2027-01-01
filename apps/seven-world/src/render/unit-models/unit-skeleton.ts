import {
  AnimationClip,
  KeyframeTrack,
  Skeleton,
  bakeBoneAnimationVat,
  type BakedBoneVatData,
} from '@ure/animation';
import { Quaternion } from '@ure/math';
import { createVatTextureDesc, type ForwardRenderer, type TextureHandle } from '@ure/renderer-core';

export const H_BONE = {
  pelvis: 0,
  spine: 1,
  head: 2,
  armL: 3,
  armR: 4,
  legL: 5,
  legR: 6,
  cape: 7,
  weaponR: 8,
  offhandL: 9,
} as const;

export const E_BONE = {
  root: 0,
  torso: 1,
  head: 2,
  crown: 3,
  armL: 4,
  armR: 5,
} as const;

/** Exact model-space rest pivots (feet rest on `y = 0`). */
export const HUMANOID_PIVOTS = {
  pelvis: { x: 0, y: 0.56, z: 0 },
  spine: { x: 0, y: 0.66, z: 0 },
  head: { x: 0, y: 1.14, z: 0 },
  armL: { x: -0.34, y: 1.08, z: 0 },
  armR: { x: 0.34, y: 1.08, z: 0 },
  legL: { x: -0.14, y: 0.56, z: 0 },
  legR: { x: 0.14, y: 0.56, z: 0 },
  cape: { x: 0, y: 1.06, z: -0.16 },
  weaponR: { x: 0.34, y: 0.64, z: 0.08 },
  offhandL: { x: -0.34, y: 0.74, z: 0.08 },
} as const;

export const ENIGMA_PIVOTS = {
  root: { x: 0, y: 0.72, z: 0 },
  torso: { x: 0, y: 0.84, z: 0 },
  head: { x: 0, y: 1.34, z: 0 },
  crown: { x: 0, y: 1.4, z: 0 },
  armL: { x: -0.38, y: 1.28, z: 0 },
  armR: { x: 0.38, y: 1.28, z: 0 },
} as const;

export function createHumanoidSkeleton(): Skeleton {
  return new Skeleton('sw.skel.humanoid', [
    { name: 'pelvis', parentIndex: -1, restTranslation: { x: 0, y: 0.56, z: 0 } },
    { name: 'spine', parentIndex: H_BONE.pelvis, restTranslation: { x: 0, y: 0.1, z: 0 } },
    { name: 'head', parentIndex: H_BONE.spine, restTranslation: { x: 0, y: 0.48, z: 0 } },
    { name: 'armL', parentIndex: H_BONE.spine, restTranslation: { x: -0.34, y: 0.42, z: 0 } },
    { name: 'armR', parentIndex: H_BONE.spine, restTranslation: { x: 0.34, y: 0.42, z: 0 } },
    { name: 'legL', parentIndex: H_BONE.pelvis, restTranslation: { x: -0.14, y: 0, z: 0 } },
    { name: 'legR', parentIndex: H_BONE.pelvis, restTranslation: { x: 0.14, y: 0, z: 0 } },
    { name: 'cape', parentIndex: H_BONE.spine, restTranslation: { x: 0, y: 0.4, z: -0.16 } },
    { name: 'weaponR', parentIndex: H_BONE.armR, restTranslation: { x: 0, y: -0.44, z: 0.08 } },
    { name: 'offhandL', parentIndex: H_BONE.armL, restTranslation: { x: 0, y: -0.34, z: 0.08 } },
  ]);
}

export function createEnigmaSkeleton(): Skeleton {
  return new Skeleton('sw.skel.enigma', [
    { name: 'root', parentIndex: -1, restTranslation: { x: 0, y: 0.72, z: 0 } },
    { name: 'torso', parentIndex: E_BONE.root, restTranslation: { x: 0, y: 0.12, z: 0 } },
    { name: 'head', parentIndex: E_BONE.torso, restTranslation: { x: 0, y: 0.5, z: 0 } },
    { name: 'crown', parentIndex: E_BONE.torso, restTranslation: { x: 0, y: 0.56, z: 0 } },
    { name: 'armL', parentIndex: E_BONE.torso, restTranslation: { x: -0.38, y: 0.44, z: 0 } },
    { name: 'armR', parentIndex: E_BONE.torso, restTranslation: { x: 0.38, y: 0.44, z: 0 } },
  ]);
}

function qEulerTrack(
  boneIndex: number,
  times: readonly number[],
  eulers: readonly [number, number, number][],
): KeyframeTrack {
  const vals: number[] = [];
  const q = new Quaternion();
  for (const [rx, ry, rz] of eulers) {
    q.fromEuler(rx, ry, rz);
    vals.push(q.x, q.y, q.z, q.w);
  }
  return new KeyframeTrack({ boneIndex, property: 'rotation', times, values: vals });
}

export type VatMinionArchetype = 'minion_melee' | 'minion_ranged' | 'minion_super';

export function buildMinionVatClips(archetype: VatMinionArchetype): AnimationClip[] {
  const isRanged = archetype === 'minion_ranged';
  const isSuper = archetype === 'minion_super';

  const idle = new AnimationClip('idle', 'idle', [
    new KeyframeTrack({
      boneIndex: H_BONE.pelvis,
      property: 'translation',
      times: [0, 0.5, 1.0],
      values: [0, 0.56, 0, 0, 0.585, 0, 0, 0.56, 0],
    }),
    qEulerTrack(
      H_BONE.armL,
      [0, 0.5, 1.0],
      [
        [isRanged ? 0.04 : -0.18, 0, 0],
        [isRanged ? -0.05 : -0.24, 0, 0],
        [isRanged ? 0.04 : -0.18, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.armR,
      [0, 0.5, 1.0],
      [
        [0.06, 0, 0],
        [-0.08, 0, 0],
        [0.06, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.cape,
      [0, 0.5, 1.0],
      [
        [0.14, 0, 0],
        [0.24, 0, 0],
        [0.14, 0, 0],
      ],
    ),
  ]);

  const walk = new AnimationClip('walk', 'walk', [
    new KeyframeTrack({
      boneIndex: H_BONE.pelvis,
      property: 'translation',
      times: [0, 0.2, 0.4, 0.6, 0.8],
      values: [0, 0.56, 0, 0, 0.62, 0, 0, 0.56, 0, 0, 0.62, 0, 0, 0.56, 0],
    }),
    qEulerTrack(
      H_BONE.spine,
      [0, 0.4, 0.8],
      [
        [0.11, -0.06, 0],
        [0.11, 0.06, 0],
        [0.11, -0.06, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.legL,
      [0, 0.2, 0.4, 0.6, 0.8],
      [
        [0.62, 0, 0],
        [0, 0, 0],
        [-0.62, 0, 0],
        [0, 0, 0],
        [0.62, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.legR,
      [0, 0.2, 0.4, 0.6, 0.8],
      [
        [-0.62, 0, 0],
        [0, 0, 0],
        [0.62, 0, 0],
        [0, 0, 0],
        [-0.62, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.armL,
      [0, 0.2, 0.4, 0.6, 0.8],
      [
        [isRanged ? -0.45 : -0.35, 0, 0],
        [isRanged ? 0 : -0.25, 0, 0],
        [isRanged ? 0.45 : -0.15, 0, 0],
        [isRanged ? 0 : -0.25, 0, 0],
        [isRanged ? -0.45 : -0.35, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.armR,
      [0, 0.2, 0.4, 0.6, 0.8],
      [
        [0.45, 0, 0],
        [0, 0, 0],
        [-0.45, 0, 0],
        [0, 0, 0],
        [0.45, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.cape,
      [0, 0.2, 0.4, 0.6, 0.8],
      [
        [0.36, 0, 0],
        [0.48, 0, 0],
        [0.36, 0, 0],
        [0.48, 0, 0],
        [0.36, 0, 0],
      ],
    ),
  ]);

  const windup = new AnimationClip('windup', 'windup', [
    qEulerTrack(
      H_BONE.spine,
      [0, 0.4],
      [
        [0, 0, 0],
        [isRanged ? -0.18 : -0.16, isSuper ? -0.42 : -0.3, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.armR,
      [0, 0.4],
      [
        [0, 0, 0],
        [isRanged ? -1.45 : isSuper ? -2.05 : -1.78, 0, isSuper ? -0.18 : 0],
      ],
    ),
    qEulerTrack(
      H_BONE.armL,
      [0, 0.4],
      [
        [0, 0, 0],
        [isRanged ? 0.35 : -0.58, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.cape,
      [0, 0.4],
      [
        [0.14, 0, 0],
        [0.08, 0, 0],
      ],
    ),
  ]);

  const backswing = new AnimationClip('backswing', 'backswing', [
    new KeyframeTrack({
      boneIndex: H_BONE.pelvis,
      property: 'translation',
      times: [0, 0.14, 0.4],
      values: [0, 0.56, 0.1, 0, 0.53, 0.18, 0, 0.56, 0],
    }),
    qEulerTrack(
      H_BONE.spine,
      [0, 0.16, 0.4],
      [
        [-0.16, -0.3, 0],
        [isRanged ? 0.2 : 0.26, isSuper ? 0.44 : 0.36, 0],
        [0, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.armR,
      [0, 0.14, 0.4],
      [
        [isRanged ? -1.45 : -1.82, 0, 0],
        [isRanged ? -0.62 : -0.18, 0, 0],
        [0.08, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.armL,
      [0, 0.16, 0.4],
      [
        [-0.5, 0, 0],
        [isRanged ? -0.36 : 0.16, 0, 0],
        [-0.14, 0, 0],
      ],
    ),
    qEulerTrack(
      H_BONE.cape,
      [0, 0.16, 0.4],
      [
        [0.18, 0, 0],
        [0.48, 0, 0],
        [0.16, 0, 0],
      ],
    ),
  ]);

  return [idle, walk, windup, backswing];
}

export interface UploadedMinionVat {
  readonly data: BakedBoneVatData;
  readonly texture: TextureHandle;
}

export function bakeAndUploadMinionVat(
  renderer: ForwardRenderer,
  id: string,
  skeleton: Skeleton,
  archetype: VatMinionArchetype,
): UploadedMinionVat {
  const data = bakeBoneAnimationVat(skeleton, buildMinionVatClips(archetype), { fps: 24 });
  const texture = renderer.uploadTexture(
    createVatTextureDesc(id, data.width, data.height, data.data),
  );
  return { data, texture };
}
