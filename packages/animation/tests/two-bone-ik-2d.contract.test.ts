import { describe, expect, it } from 'vitest';
import { TwoBoneIK2D } from '@ure/animation';

describe('Contract: TwoBoneIK2D', () => {
  it('selects mirrored elbows with the requested perpendicular and keeps instances isolated', () => {
    const a = new TwoBoneIK2D(5, 5);
    const b = new TwoBoneIK2D(5, 5);
    expect(a.solve(2, 1, 2, 7, 1)).toBe(true);
    expect(b.solve(2, 1, 2, 7, -1)).toBe(true);
    expect(a.jointX).toBeCloseTo(6);
    expect(b.jointX).toBeCloseTo(-2);
    expect(a.jointY).toBeCloseTo(4);
    expect(b.jointY).toBeCloseTo(4);
  });

  it('preserves both lengths through a moving target and a translated root', () => {
    const ik = new TwoBoneIK2D(4, 3);
    for (let i = 0; i < 360; i++) {
      const t = (i * Math.PI) / 180;
      const x = 2 + 5 * Math.cos(t);
      const y = -3 + 5 * Math.sin(t);
      expect(ik.solve(2, -3, x, y, 1)).toBe(true);
      expect(ik.endX).toBe(x);
      expect(ik.endY).toBe(y);
      expect(Math.hypot(ik.jointX - 2, ik.jointY + 3)).toBeCloseTo(4, 12);
      expect(Math.hypot(ik.jointX - x, ik.jointY - y)).toBeCloseTo(3, 12);
    }
  });

  it('clamps both ends of the reach interval and accepts the bounds', () => {
    const ik = new TwoBoneIK2D(2, 5);
    for (const [goal, reached, joint, end] of [
      [14, false, 2, 7],
      [7, true, 2, 7],
      [3, true, -2, 3],
      [1, false, -2, 3],
      [0, false, -2, 3],
    ] as const) {
      expect(ik.solve(0, 0, goal, 0, 1)).toBe(reached);
      expect([ik.jointX, ik.jointY, ik.endX, ik.endY]).toEqual([joint, 0, end, 0]);
    }
  });

  it('folds at coincident targets deterministically and retains precision near the fold', () => {
    const ik = new TwoBoneIK2D(3, 3);
    expect(ik.solve(1, 1, 1, 1, 1)).toBe(true);
    expect([ik.jointX, ik.jointY, ik.endX, ik.endY]).toEqual([1, -2, 1, 1]);
    expect(ik.solve(0, 0, 1e-12, 0, -1)).toBe(true);
    expect(ik.jointX).toBeCloseTo(5e-13, 15);
    expect(ik.jointY).toBeCloseTo(3);
  });

  it('rejects invalid lengths and preserves the last valid pose on invalid input', () => {
    for (const bad of [-1, 0, NaN, Infinity]) {
      expect(() => new TwoBoneIK2D(1, bad)).toThrow(RangeError);
      expect(() => new TwoBoneIK2D(bad, 1)).toThrow(RangeError);
    }
    const ik = new TwoBoneIK2D(3, 4);
    expect(ik.solve(1, 2, 8, 2, 1)).toBe(true);
    expect(ik.solve(1, NaN, 0, 1, 1)).toBe(false);
    expect(ik.solve(0, 1, Infinity, 1, -1)).toBe(false);
    expect(Reflect.apply(ik.solve, ik, [0, 0, 2, 3, 0])).toBe(false);
    expect([ik.jointX, ik.jointY, ik.endX, ik.endY]).toEqual([4, 2, 8, 2]);
  });
});
