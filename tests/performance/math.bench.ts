import { bench, describe } from 'vitest';
import { AABB, Frustum, Matrix3, Matrix4, OBB, Quaternion, Vector3, degToRad } from '@ure/math';

const matA = new Matrix4().compose(
  { x: 3, y: -2, z: 5 },
  new Quaternion().fromEuler(0.4, 0.8, -0.2),
  { x: 1.5, y: 2, z: 0.75 },
);
const matB = new Matrix4().compose(
  { x: -1, y: 4, z: 2 },
  new Quaternion().fromEuler(-0.3, 1.1, 0.5),
  { x: 1, y: 1, z: 1 },
);
const matOut = new Matrix4();
const matInvertScratch = new Matrix4();

const quatA = new Quaternion().fromAxisAngle(Vector3.UP, 0.2);
const quatB = new Quaternion().fromAxisAngle({ x: 0.6, y: 0.8, z: 0 }, 1.4);
const quatOut = new Quaternion();

const view = new Matrix4().lookAt({ x: 0, y: 5, z: 12 }, Vector3.ZERO, Vector3.UP);
const proj = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 100);
const vp = new Matrix4().multiplyMatrices(proj, view);
const frustum = new Frustum().setFromViewProjection(vp);
const box = new AABB({ x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 });

const obbA = new OBB(
  { x: 0, y: 0, z: 0 },
  { x: 1, y: 1, z: 1 },
  new Matrix3().fromQuaternion(quatA),
);
const obbB = new OBB(
  { x: 1.2, y: 0.3, z: -0.4 },
  { x: 0.8, y: 1.1, z: 0.9 },
  new Matrix3().fromQuaternion(quatB),
);

describe('@ure/math hot-path micro-benchmarks', () => {
  bench('Matrix4.multiplyMatrices (in-place)', () => {
    matOut.multiplyMatrices(matA, matB);
  });

  bench('Matrix4.invert (in-place)', () => {
    matInvertScratch.copy(matA).invert();
  });

  bench('Quaternion.slerpQuaternions (in-place)', () => {
    quatOut.slerpQuaternions(quatA, quatB, 0.35);
  });

  bench('Frustum.intersectsAABB (p-vertex)', () => {
    frustum.intersectsAABB(box);
  });

  bench('OBB.intersectsOBB (15-axis SAT)', () => {
    obbA.intersectsOBB(obbB);
  });
});
