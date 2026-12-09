import { describe, expect, it } from 'vitest';
import {
  Color,
  PI,
  SeededRandom,
  approxEqual,
  clamp,
  degToRad,
  inverseLerp,
  isPowerOfTwo,
  lerp,
  linearToSrgbChannel,
  nextPowerOfTwo,
  radToDeg,
  saturate,
  smoothstep,
  srgbToLinearChannel,
  wrapAngle,
} from '@ure/math';

describe('scalar utilities', () => {
  it('converts angles between degrees and radians', () => {
    expect(degToRad(180)).toBeCloseTo(PI, 6);
    expect(radToDeg(PI)).toBeCloseTo(180, 6);
    expect(approxEqual(degToRad(90), PI / 2)).toBe(true);
  });

  it('clamps, saturates, interpolates, and smoothsteps', () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(4, 0, 10)).toBe(4);
    expect(saturate(-0.5)).toBe(0);
    expect(saturate(1.5)).toBe(1);
    expect(lerp(10, 20, 0.25)).toBeCloseTo(12.5, 6);
    expect(inverseLerp(10, 20, 12.5)).toBeCloseTo(0.25, 6);
    expect(inverseLerp(5, 5, 5)).toBe(0);
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5, 6);
    expect(smoothstep(0, 1, 2)).toBe(1);
  });

  it('checks power-of-two and wraps angles into [-PI, PI)', () => {
    expect(isPowerOfTwo(1)).toBe(true);
    expect(isPowerOfTwo(1024)).toBe(true);
    expect(isPowerOfTwo(0)).toBe(false);
    expect(isPowerOfTwo(3)).toBe(false);
    expect(nextPowerOfTwo(0)).toBe(1);
    expect(nextPowerOfTwo(300)).toBe(512);
    expect(nextPowerOfTwo(512)).toBe(512);
    expect(wrapAngle(3 * PI)).toBeCloseTo(-PI, 5);
    expect(wrapAngle((-3 * PI) / 2)).toBeCloseTo(PI / 2, 5);
  });
});

describe('SeededRandom', () => {
  it('produces identical sequences for identical seeds and supports snapshot restore', () => {
    const a = new SeededRandom(42);
    const b = new SeededRandom(42);

    const seqA = Array.from({ length: 10 }, () => a.nextFloat());
    const seqB = Array.from({ length: 10 }, () => b.nextFloat());
    expect(seqA).toEqual(seqB);

    const saved = a.getState();
    const expectedNext = [a.nextUint32(), a.nextInt(1, 6), a.nextRange(-10, 10)];

    const restored = new SeededRandom(999).setState(saved);
    expect([restored.nextUint32(), restored.nextInt(1, 6), restored.nextRange(-10, 10)]).toEqual(
      expectedNext,
    );
  });

  it('respects range bounds', () => {
    const rng = new SeededRandom(123456);
    for (let i = 0; i < 200; i++) {
      const f = rng.nextFloat();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      const n = rng.nextInt(5, 9);
      expect(n).toBeGreaterThanOrEqual(5);
      expect(n).toBeLessThanOrEqual(9);
      expect([-1, 1]).toContain(rng.nextSign());
    }
  });
});

describe('Color', () => {
  it('converts between hex and float channels', () => {
    const c = new Color().fromHex(0x336699, 0.5);
    expect(c.r).toBeCloseTo(0x33 / 255, 6);
    expect(c.g).toBeCloseTo(0x66 / 255, 6);
    expect(c.b).toBeCloseTo(0x99 / 255, 6);
    expect(c.a).toBe(0.5);
    expect(c.toHex()).toBe(0x336699);
  });

  it('round-trips sRGB <-> Linear accurately', () => {
    const values = [0, 0.02, 0.04045, 0.2, 0.5, 0.85, 1];
    for (const v of values) {
      const lin = srgbToLinearChannel(v);
      const back = linearToSrgbChannel(lin);
      expect(back).toBeCloseTo(v, 5);
    }

    const c = new Color(0.5, 0.25, 0.75, 0.8);
    const original = c.clone();
    c.convertSRGBToLinear();
    expect(c.r).toBeLessThan(0.5);
    expect(c.a).toBe(0.8);
    c.convertLinearToSRGB();
    expect(c.equals(original, 1e-5)).toBe(true);
  });
});
