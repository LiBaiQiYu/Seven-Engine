import { describe, expect, it } from 'vitest';
import {
  LocalShadowAtlasPrep,
  MAX_LOCAL_SHADOW_TILES,
  createDefaultEnvironment,
  createPointLight,
  createSpotLight,
  getLocalShadowTileViewport,
  hasShadowCastingLocalLights,
  selectPointShadowCubeFace,
} from '../src/index';

describe('local shadow atlas contract (ADR-0124)', () => {
  it('allocates 1:1 square viewports on a 4x4 grid with clear only on tile 0', () => {
    const t0 = getLocalShadowTileViewport(0, 1024);
    const t3 = getLocalShadowTileViewport(3, 1024);
    const t4 = getLocalShadowTileViewport(4, 1024);
    expect(t0).toEqual({ x: 0, y: 0, width: 256, height: 256, clear: true });
    expect(t3).toEqual({ x: 768, y: 0, width: 256, height: 256, clear: false });
    expect(t4).toEqual({ x: 0, y: 256, width: 256, height: 256, clear: false });
  });

  it('selects cube faces in standard +X,-X,+Y,-Y,+Z,-Z order', () => {
    expect(selectPointShadowCubeFace(3, 1, 0)).toBe(0);
    expect(selectPointShadowCubeFace(-3, 1, 0)).toBe(1);
    expect(selectPointShadowCubeFace(0, 5, 1)).toBe(2);
    expect(selectPointShadowCubeFace(0, -5, 1)).toBe(3);
    expect(selectPointShadowCubeFace(0, 1, 4)).toBe(4);
    expect(selectPointShadowCubeFace(0, 1, -4)).toBe(5);
  });

  it('packs shadowed spots (1 tile) and points (6 tiles) without exceeding MAX_LOCAL_SHADOW_TILES', () => {
    const env = createDefaultEnvironment();
    expect(hasShadowCastingLocalLights(env)).toBe(false);

    const s1 = createSpotLight(
      { x: 0, y: 4, z: 0 },
      { x: 0, y: -1, z: 0 },
      { r: 1, g: 1, b: 1, a: 1 },
      10,
      15,
    );
    s1.castShadow = true;
    const s2 = createSpotLight(
      { x: 2, y: 4, z: 0 },
      { x: 0, y: -1, z: 0 },
      { r: 1, g: 1, b: 1, a: 1 },
      10,
      15,
    );
    s2.castShadow = true;
    const p1 = createPointLight({ x: -2, y: 2, z: 0 }, { r: 1, g: 0.9, b: 0.8, a: 1 }, 8, 12);
    p1.castShadow = true;
    const p2 = createPointLight({ x: 3, y: 2, z: 0 }, { r: 0.8, g: 0.9, b: 1, a: 1 }, 8, 12);
    p2.castShadow = true;

    env.spotLights.push(s1, s2);
    env.pointLights.push(p1, p2);
    expect(hasShadowCastingLocalLights(env)).toBe(true);

    const prep = new LocalShadowAtlasPrep();
    const res = prep.resolve(env, 1024);
    expect(res).not.toBeNull();
    if (!res) return;
    // 2 spots (2 tiles) + 1 point (6 tiles) = 8; p2 does not fit and is skipped safely.
    expect(res.tileCount).toBe(MAX_LOCAL_SHADOW_TILES);
    expect(res.slotMap.get(s1)).toBe(0);
    expect(res.slotMap.get(s2)).toBe(1);
    expect(res.slotMap.get(p1)).toBe(2);
    expect(res.slotMap.has(p2)).toBe(false);
  });
});
