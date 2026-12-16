import { describe, it, expect } from 'vitest';
import { PigmentField } from '@ure/water';
describe('wet pigment', () => {
  it('advects a drop, stains the page and replays in place', () => {
    const ink = new PigmentField(48, 32);
    const pixels = ink.rgba;
    function run() {
      ink.splat(12, 16, 4, 2, 0, 1);
      for (let i = 0; i < 12; i++) ink.step();
      ink.pack();
    }
    run();
    const saved = pixels.slice();
    expect(pixels[4 * (16 * 48 + 18) + 3]).toBeGreaterThan(0);
    expect(pixels[4 * (16 * 48 + 12) + 3]).toBeGreaterThan(0);
    expect(pixels[3]).toBe(0);
    ink.reset();
    ink.pack();
    expect(pixels.every((v, i) => i % 4 !== 3 || v === 0)).toBe(true);
    run();
    expect(ink.rgba).toBe(pixels);
    expect(pixels).toEqual(saved);
  });
  it('guards dimensions and bounded deposition', () => {
    expect(() => new PigmentField(-1, 6)).toThrow();
    const ink = new PigmentField(12, 12);
    expect(() => ink.splat(NaN, 1, 1, 0, 0, 1)).toThrow();
    ink.splat(0, 0, 4, 0, 0, 1);
    ink.step();
    ink.pack();
    expect(ink.rgba[4 * 11 * 12 + 3]).toBeGreaterThan(0);
    expect(ink.rgba[3]).toBe(0);
    expect(ink.rgba.at(-1)).toBe(0);
  });
});
