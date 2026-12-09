import { describe, expect, it } from 'vitest';
import { HALF_PI, Matrix3, Matrix4, PI, Quaternion, Transform, Vector3, degToRad } from '@ure/math';

describe('Quaternion', () => {
  it('rotates vectors consistently with right-handed Y-up convention', () => {
    // +90 deg around +Y maps +X -> -Z
    const q = new Quaternion().fromAxisAngle(Vector3.UP, HALF_PI);
    const rotated = q.rotateVector3(Vector3.UNIT_X, new Vector3());
    expect(rotated.equals({ x: 0, y: 0, z: -1 }, 1e-5)).toBe(true);

    // Inverse rotates back
    const inv = q.clone().invert();
    const back = inv.rotateVector3(rotated, new Vector3());
    expect(back.equals(Vector3.UNIT_X, 1e-5)).toBe(true);
  });

  it('interpolates along shortest path via slerp and handles antipodal quaternions', () => {
    const a = new Quaternion().identity();
    const b = new Quaternion().fromAxisAngle(Vector3.UP, HALF_PI);
    // Negated quaternion represents the same rotation
    const negB = new Quaternion(-b.x, -b.y, -b.z, -b.w);

    const mid = new Quaternion().slerpQuaternions(a, negB, 0.5);
    const expected = new Quaternion().fromAxisAngle(Vector3.UP, HALF_PI * 0.5);
    expect(Math.abs(mid.dot(expected))).toBeCloseTo(1, 5);
  });

  it('extracts unit quaternion from Matrix3 and Matrix4 consistently', () => {
    const q = new Quaternion().fromEuler(0.3, 0.8, -0.4, 'YXZ');
    const m3 = new Matrix3().fromQuaternion(q);
    const m4 = new Matrix4().compose(Vector3.ZERO, q, Vector3.ONE);

    const fromM3 = new Quaternion().fromRotationMatrix(m3);
    const fromM4 = new Quaternion().fromRotationMatrix(m4);
    expect(Math.abs(fromM3.dot(q))).toBeCloseTo(1, 5);
    expect(Math.abs(fromM4.dot(q))).toBeCloseTo(1, 5);
  });
});

describe('Matrix3', () => {
  it('inverts non-singular matrix and rejects singular matrix', () => {
    const m = new Matrix3().set(2, 1, 0, 0, 3, 1, 1, 0, 2);
    const inv = m.clone();
    expect(inv.invert()).toBe(true);

    const prod = new Matrix3().multiplyMatrices(m, inv);
    expect(prod.equals(new Matrix3(), 1e-5)).toBe(true);

    const singular = new Matrix3().set(1, 2, 3, 2, 4, 6, 0, 0, 0);
    expect(singular.invert()).toBe(false);
  });

  it('computes accurate normal matrix under non-uniform scaling', () => {
    const model = new Matrix4().makeScale(2, 1, 1);
    const normalMat = new Matrix3();
    expect(normalMat.normalFromMatrix4(model)).toBe(true);

    // Surface with normal (1, 1, 0) and tangent (1, -1, 0)
    const transformedTangent = model.transformDirection({ x: 1, y: -1, z: 0 }, new Vector3());
    const transformedNormal = normalMat.transformVector3({ x: 1, y: 1, z: 0 }, new Vector3());
    expect(transformedNormal.dot(transformedTangent)).toBeCloseTo(0, 5);
  });
});

describe('Matrix4', () => {
  it('stores column-major layout and satisfies M * M^-1 = I', () => {
    const pos = new Vector3(4, -2, 7);
    const rot = new Quaternion().fromEuler(0.4, -0.9, 0.25, 'YXZ');
    const scale = new Vector3(2, 0.5, 3);
    const m = new Matrix4().compose(pos, rot, scale);

    // Column-major translation lives at indices 12, 13, 14
    expect(m.elements[12]).toBeCloseTo(4, 5);
    expect(m.elements[13]).toBeCloseTo(-2, 5);
    expect(m.elements[14]).toBeCloseTo(7, 5);

    const inv = m.clone();
    expect(inv.invert()).toBe(true);
    const identity = new Matrix4().multiplyMatrices(m, inv);
    expect(identity.equals(new Matrix4(), 1e-4)).toBe(true);

    // Decompose round-trip
    const outPos = new Vector3();
    const outRot = new Quaternion();
    const outScale = new Vector3();
    m.decompose(outPos, outRot, outScale);
    expect(outPos.equals(pos, 1e-4)).toBe(true);
    expect(outScale.equals(scale, 1e-4)).toBe(true);
    expect(Math.abs(outRot.dot(rot))).toBeCloseTo(1, 4);
  });

  it('builds right-handed lookAt, perspective, and orthographic projections for both clip depths', () => {
    const view = new Matrix4().lookAt({ x: 0, y: 0, z: 10 }, { x: 0, y: 0, z: 0 }, Vector3.UP);
    const originInView = view.transformPoint(Vector3.ZERO, new Vector3());
    expect(originInView.equals({ x: 0, y: 0, z: -10 }, 1e-5)).toBe(true);

    // Perspective WebGL2 [-1, 1]
    const perspGL = new Matrix4().perspective(degToRad(60), 16 / 9, 1, 100, 'minus-one-to-one');
    expect(perspGL.transformPoint({ x: 0, y: 0, z: -1 }, new Vector3()).z).toBeCloseTo(-1, 5);
    expect(perspGL.transformPoint({ x: 0, y: 0, z: -100 }, new Vector3()).z).toBeCloseTo(1, 5);

    // Perspective WebGPU [0, 1]
    const perspGPU = new Matrix4().perspective(degToRad(60), 9 / 16, 1, 100, 'zero-to-one');
    expect(perspGPU.transformPoint({ x: 0, y: 0, z: -1 }, new Vector3()).z).toBeCloseTo(0, 5);
    expect(perspGPU.transformPoint({ x: 0, y: 0, z: -100 }, new Vector3()).z).toBeCloseTo(1, 5);

    // Orthographic both clip spaces
    const orthoGL = new Matrix4().orthographic(-10, 10, -5, 5, 0.5, 50, 'minus-one-to-one');
    expect(
      orthoGL
        .transformPoint({ x: 10, y: 5, z: -0.5 }, new Vector3())
        .equals({ x: 1, y: 1, z: -1 }, 1e-5),
    ).toBe(true);
    expect(
      orthoGL
        .transformPoint({ x: -10, y: -5, z: -50 }, new Vector3())
        .equals({ x: -1, y: -1, z: 1 }, 1e-5),
    ).toBe(true);

    const orthoGPU = new Matrix4().orthographic(-10, 10, -5, 5, 0.5, 50, 'zero-to-one');
    expect(orthoGPU.transformPoint({ x: 0, y: 0, z: -0.5 }, new Vector3()).z).toBeCloseTo(0, 5);
    expect(orthoGPU.transformPoint({ x: 0, y: 0, z: -50 }, new Vector3()).z).toBeCloseTo(1, 5);
  });
});

describe('Transform', () => {
  it('lazily caches local matrix via dirty flag', () => {
    const t = new Transform();
    expect(t.isDirty).toBe(true);
    const m = t.getLocalMatrix();
    expect(t.isDirty).toBe(false);
    expect(m.equals(new Matrix4())).toBe(true);

    t.setPosition(3, 4, 5).rotateBy(new Quaternion().fromAxisAngle(Vector3.UP, PI / 2));
    expect(t.isDirty).toBe(true);
    const updated = t.getLocalMatrix();
    expect(t.isDirty).toBe(false);
    const p = updated.transformPoint({ x: 1, y: 0, z: 0 }, new Vector3());
    expect(p.equals({ x: 3, y: 4, z: 4 }, 1e-5)).toBe(true);
  });
});
