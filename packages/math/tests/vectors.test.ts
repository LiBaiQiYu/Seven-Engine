import { describe, expect, it } from 'vitest';
import { Vector2, Vector3, Vector4 } from '@ure/math';

describe('Vector2', () => {
  it('supports in-place arithmetic, dot, cross, normalize, and buffer interop', () => {
    const a = new Vector2(3, 4);
    expect(a.length()).toBeCloseTo(5, 6);
    expect(a.dot({ x: 2, y: -1 })).toBe(2);
    expect(a.cross({ x: 1, y: 2 })).toBe(2);

    a.normalize();
    expect(a.length()).toBeCloseTo(1, 6);
    expect(a.x).toBeCloseTo(0.6, 6);
    expect(a.y).toBeCloseTo(0.8, 6);

    const zero = new Vector2(0, 0).normalize();
    expect(zero.equals(Vector2.ZERO)).toBe(true);

    const buf = new Float32Array(4);
    a.toArray(buf, 2);
    const restored = new Vector2().fromArray(buf, 2);
    expect(restored.equals(a, 1e-5)).toBe(true);
  });
});

describe('Vector3', () => {
  it('follows right-handed cross product rules', () => {
    const out = new Vector3().crossVectors(Vector3.UNIT_X, Vector3.UNIT_Y);
    expect(out.equals(Vector3.UNIT_Z)).toBe(true);

    const up = new Vector3().crossVectors(Vector3.UNIT_Z, Vector3.UNIT_X);
    expect(up.equals(Vector3.UNIT_Y)).toBe(true);
  });

  it('handles reflect, projectOnVector, lerp, min/max, and frozen constants', () => {
    expect(Object.isFrozen(Vector3.UP)).toBe(true);
    expect(Vector3.FORWARD).toEqual({ x: 0, y: 0, z: -1 });

    const incident = new Vector3(1, -1, 0).normalize();
    incident.reflect(Vector3.UP);
    expect(incident.x).toBeCloseTo(Math.SQRT1_2, 6);
    expect(incident.y).toBeCloseTo(Math.SQRT1_2, 6);

    const proj = new Vector3(3, 4, 0).projectOnVector(Vector3.UNIT_X);
    expect(proj.equals({ x: 3, y: 0, z: 0 })).toBe(true);

    const lerped = new Vector3(0, 0, 0).lerp({ x: 10, y: 20, z: 30 }, 0.5);
    expect(lerped.equals({ x: 5, y: 10, z: 15 })).toBe(true);
  });
});

describe('Vector4', () => {
  it('performs arithmetic, dot, normalize, and Float32Array serialization', () => {
    const v = new Vector4(1, 2, 3, 4);
    expect(v.dot({ x: 1, y: 0, z: -1, w: 2 })).toBe(6);

    const buf = new Float32Array(4);
    v.toArray(buf);
    expect(Array.from(buf)).toEqual([1, 2, 3, 4]);

    const normalized = v.clone().normalize();
    expect(normalized.length()).toBeCloseTo(1, 6);
  });
});
