import { bench, describe } from 'vitest';
import {
  AnimationClip,
  AnimationPlayer,
  CpuSkinner,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';
import { Quaternion, Vector3 } from '@ure/math';

const BONE_COUNT = 32;
const bones = Array.from({ length: BONE_COUNT }, (_, i) => ({
  name: `Bone_${i}`,
  parentIndex: i === 0 ? -1 : Math.floor((i - 1) / 2),
  restTranslation: { x: 0, y: i === 0 ? 0 : 0.25, z: 0 },
}));
const skeleton = new Skeleton('bench-rig', bones);
const skelInst = new SkeletonInstance(skeleton);
const player = new AnimationPlayer('bench-player', skelInst);

const qA = new Quaternion().fromAxisAngle(Vector3.FORWARD, 0.35);
const qB = new Quaternion().fromAxisAngle(Vector3.FORWARD, -0.35);

const makeClip = (id: string, q: Quaternion): AnimationClip => {
  const tracks: KeyframeTrack[] = [];
  for (let i = 0; i < BONE_COUNT; i++) {
    tracks.push(
      new KeyframeTrack({
        boneIndex: i,
        property: 'rotation',
        times: [0, 0.5, 1.0],
        values: [0, 0, 0, 1, q.x, q.y, q.z, q.w, 0, 0, 0, 1],
      }),
    );
  }
  return new AnimationClip(id, id, tracks, 1.0);
};

player.addClip(makeClip('clipA', qA)).addClip(makeClip('clipB', qB));
player.play('clipA', { weight: 0.6 });
player.play('clipB', { weight: 0.4 });

const VERTEX_COUNT = 1000;
const restVertices = new Float32Array(VERTEX_COUNT * 8);
const outVertices = new Float32Array(VERTEX_COUNT * 8);
const joints = new Uint16Array(VERTEX_COUNT * 4);
const weights = new Float32Array(VERTEX_COUNT * 4);

for (let v = 0; v < VERTEX_COUNT; v++) {
  restVertices[v * 8] = (v % 20) * 0.05;
  restVertices[v * 8 + 1] = Math.floor(v / 20) * 0.05;
  restVertices[v * 8 + 4] = 1;
  const j0 = v % BONE_COUNT;
  const j1 = (v + 1) % BONE_COUNT;
  joints[v * 4] = j0;
  joints[v * 4 + 1] = j1;
  weights[v * 4] = 0.65;
  weights[v * 4 + 1] = 0.35;
}

const skinner = new CpuSkinner();
player.update(0.25);

describe('@ure/animation hot-path benchmarks', () => {
  bench('AnimationPlayer.update (32-bone 2-clip blended rig + skin matrices)', () => {
    player.update(1 / 60);
  });

  bench('CpuSkinner.skin (1000 vertices x 32 bones, pos + normal)', () => {
    skinner.skin(
      { restVertices, strideFloats: 8, vertexCount: VERTEX_COUNT, joints, weights },
      skelInst.skinMatrices,
      outVertices,
    );
  });
});
