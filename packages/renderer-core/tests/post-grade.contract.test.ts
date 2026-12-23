import { describe, expect, it } from 'vitest';
import {
  createDefaultPostProcessConfig,
  evalToneMapAgx,
  evalToneMapNeutral,
  resolvePhysicalDofParams,
  toneMappingModeToInt,
} from '../src/index';

describe('post-grade contract (ADR-0122 / GAP-R06)', () => {
  it('maps all ToneMappingMode values to unique shader integers', () => {
    expect(toneMappingModeToInt('none')).toBe(0);
    expect(toneMappingModeToInt('reinhard')).toBe(1);
    expect(toneMappingModeToInt('aces')).toBe(2);
    expect(toneMappingModeToInt('agx')).toBe(3);
    expect(toneMappingModeToInt('neutral')).toBe(4);
  });

  it('Khronos PBR Neutral preserves mid-range colors linearly and compresses highlights smoothly', () => {
    const mid = evalToneMapNeutral(0.3, 0.2, 0.1);
    // For x = 0.1 >= 0.08, offset is constant 0.04; peak = 0.26 < 0.76 -> exact linear subtraction
    expect(mid[0]).toBeCloseTo(0.26, 6);
    expect(mid[1]).toBeCloseTo(0.16, 6);
    expect(mid[2]).toBeCloseTo(0.06, 6);

    const hi = evalToneMapNeutral(10, 5, 2);
    expect(hi[0]).toBeGreaterThan(0.8);
    expect(hi[0]).toBeLessThan(1.0);
    expect(hi[0]).toBeGreaterThanOrEqual(hi[1]);
    expect(hi[1]).toBeGreaterThanOrEqual(hi[2]);

    const zero = evalToneMapNeutral(0, 0, 0);
    expect(zero).toEqual([0, 0, 0]);
  });

  it('AgX is bounded in [0, 1], monotonic on neutral greys, and guards extreme HDR values', () => {
    const dark = evalToneMapAgx(0.01, 0.01, 0.01);
    const mid = evalToneMapAgx(0.18, 0.18, 0.18);
    const bright = evalToneMapAgx(4, 4, 4);
    const extreme = evalToneMapAgx(1e9, 1e9, 1e9);

    for (const sample of [dark, mid, bright, extreme]) {
      for (const ch of sample) {
        expect(Number.isFinite(ch)).toBe(true);
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(1);
      }
    }
    expect(mid[0]).toBeGreaterThan(dark[0]);
    expect(bright[0]).toBeGreaterThan(mid[0]);
    expect(extreme[0]).toBeGreaterThanOrEqual(bright[0]);
  });

  it('resolves artistic DOF by default and physical thin-lens DOF when aperture/focalLength are set', () => {
    const base = createDefaultPostProcessConfig();
    base.dofFocusDistance = 6;
    base.dofFocusRange = 3.2;
    base.dofMaxBlur = 9;
    expect(resolvePhysicalDofParams(base)).toEqual({
      focusDistance: 6,
      focusRange: 3.2,
      maxBlur: 9,
    });

    const wideAperture = { ...base, dofAperture: 1.4, dofFocalLengthMm: 50 };
    const narrowAperture = { ...base, dofAperture: 8.0, dofFocalLengthMm: 50 };
    const telephoto = { ...base, dofAperture: 2.8, dofFocalLengthMm: 85 };
    const wideAngle = { ...base, dofAperture: 2.8, dofFocalLengthMm: 24 };

    expect(resolvePhysicalDofParams(wideAperture).focusRange).toBeLessThan(
      resolvePhysicalDofParams(narrowAperture).focusRange,
    );
    expect(resolvePhysicalDofParams(telephoto).focusRange).toBeLessThan(
      resolvePhysicalDofParams(wideAngle).focusRange,
    );
  });
});
