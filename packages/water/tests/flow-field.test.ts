import { describe, expect, it } from 'vitest';
import {
  WATER_WAVE_PRESETS,
  WaterFlowField,
  createWaterGridMesh,
  type WaterFlowSample,
} from '../src';

describe('@ure/water ADR-0136 forestStream preset & WaterFlowField', () => {
  it('exposes calm forestStream Gerstner preset', () => {
    const preset = WATER_WAVE_PRESETS.forestStream;
    expect(preset).toHaveLength(4);
    const totalSteepness = preset.reduce((sum, w) => sum + w.steepness, 0);
    expect(totalSteepness).toBeLessThan(0.05);
  });

  it('bakes bank slowdown, obstacle deflection, relief, and packs RGBA8 flow map', () => {
    const field = new WaterFlowField({
      resolution: 48,
      minX: -12,
      minZ: -12,
      sizeX: 24,
      sizeZ: 24,
      flowDirX: 0,
      flowDirZ: 1,
      bankSlowWidth: 2.2,
      deflectionStrength: 0.9,
    });
    const waterLevel = 0;
    field.bakeFromHeightmap(
      (wx) => (Math.abs(wx) > 8 ? 0.5 : Math.abs(wx) > 5 ? -0.5 : -2.0),
      waterLevel,
      [{ x: 0, z: 0, radius: 2.2, strength: 1 }],
      (wx, _wz, depth) => (Math.abs(wx) < 2 ? 0.2 : depth > 1 ? 0.75 : 0.9),
    );

    const out: WaterFlowSample = { vx: 0, vz: 0, speed: 0, relief: 0.5 };
    const dry = field.sampleFlow(-10, 0, out);
    expect(dry.speed).toBe(0);

    const mid = field.sampleFlow(0, -8, out);
    const midSpeed = mid.speed;
    expect(midSpeed).toBeGreaterThan(0.8);
    expect(mid.vz).toBeGreaterThan(0.7);
    expect(mid.relief).toBeLessThan(0.35);

    const bank = field.sampleFlow(7.0, -8, out);
    expect(bank.speed).toBeGreaterThan(0);
    expect(bank.speed).toBeLessThan(midSpeed);

    // Just upstream of circular obstacle at (0,0), streamlines deflect laterally (|vx| > 0).
    const deflected = field.sampleFlow(0.9, -2.1, out);
    expect(Math.abs(deflected.vx)).toBeGreaterThan(0.04);

    const rgba = new Uint8Array(48 * 48 * 4);
    field.packFlowTexture(rgba);
    expect(rgba.some((v) => v !== 0 && v !== 128)).toBe(true);
  });

  it('clips createWaterGridMesh strictly to regionPredicate and compacts indices', () => {
    const full = createWaterGridMesh({ width: 20, depth: 20, segmentsX: 10, segmentsZ: 10 });
    const clipped = createWaterGridMesh({
      width: 20,
      depth: 20,
      segmentsX: 10,
      segmentsZ: 10,
      strictRegionClip: true,
      regionPredicate: (lx, lz) => Math.abs(lx) <= 4 && Math.abs(lz) <= 4,
    });
    const fullPrim = full.primitives[0];
    const clipPrim = clipped.primitives[0];
    expect(fullPrim?.indices?.length).toBe(10 * 10 * 6);
    expect(clipPrim?.indices?.length).toBeGreaterThan(0);
    expect(clipPrim?.indices?.length).toBeLessThan(fullPrim?.indices?.length ?? 0);
    expect(clipPrim?.vertices.vertexCount).toBeLessThan(fullPrim?.vertices.vertexCount ?? 0);
  });
});
