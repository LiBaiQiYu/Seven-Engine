import { describe, expect, it } from 'vitest';
import {
  Heightmap,
  HeightmapViewshedSolver,
  type ViewshedOccluder,
  checkHeightmapLineOfSight,
} from '@ure/terrain';

/**
 * Deterministic 2-tier terraced heightmap:
 * - Low ground (x < 0): y = 0.0
 * - Crisp cliff step around x = 0..1
 * - High ground plateau (x >= 1): y = 3.0
 */
function createStepCliffHeightmap(): Heightmap {
  const n = 33;
  const world = 32;
  const heights = new Float32Array(n * n);
  const origin = -world * 0.5;
  const step = world / (n - 1);

  for (let gz = 0; gz < n; gz++) {
    for (let gx = 0; gx < n; gx++) {
      const wx = origin + gx * step;
      if (wx <= 0) {
        heights[gz * n + gx] = 0;
      } else if (wx >= 1) {
        heights[gz * n + gx] = 3.0;
      } else {
        heights[gz * n + gx] = wx * 3.0;
      }
    }
  }

  return new Heightmap({
    widthSamples: n,
    depthSamples: n,
    worldWidth: world,
    worldDepth: world,
    heights,
    originX: origin,
    originZ: origin,
  });
}

describe('@ure/terrain checkHeightmapLineOfSight & HeightmapViewshedSolver', () => {
  it('blocks low-ground observer looking onto high ground, while high-ground observer sees low ground clearly', () => {
    const hm = createStepCliffHeightmap();

    // Low ground (-4, 0) eye at y=0.9 looking at high ground (5, 0) target at y=3.2 -> blocked by cliff lip
    const lowToHigh = checkHeightmapLineOfSight(hm, -4, 0.9, 0, 5, 3.2, 0);
    expect(lowToHigh.visible).toBe(false);
    expect(lowToHigh.occluderT).toBeGreaterThan(0);
    expect(lowToHigh.occluderT).toBeLessThan(1);
    expect(lowToHigh.maxExcessHeight).toBeGreaterThan(0);

    // Standing far back on plateau (5, 3.9, 0) looking steeply down at (-4, 0.35, 0) is physically occluded by cliff lip at x=1
    const backFromLip = checkHeightmapLineOfSight(hm, 5, 3.9, 0, -4, 0.35, 0);
    expect(backFromLip.visible).toBe(false);

    // High ground near cliff rim (1.6, 3.9, 0) looking down into low ground (-4, 0.35, 0) -> clear 3D sightline!
    const highRimToLow = checkHeightmapLineOfSight(hm, 1.6, 3.9, 0, -4, 0.35, 0);
    expect(highRimToLow.visible).toBe(true);
    expect(highRimToLow.occluderT).toBe(1);
  });

  it('respects external obstacle height callbacks (pillars/trees casting vision shadows)', () => {
    const hm = createStepCliffHeightmap();
    const pillarAt = (x: number, z: number): number => (Math.hypot(x - -4, z - 0) <= 0.8 ? 3.5 : 0);

    // On flat low ground (-8, 0) -> (-1, 0), pillar at (-4, 0) occludes sightline
    const withoutPillar = checkHeightmapLineOfSight(hm, -8, 0.9, 0, -1, 0.5, 0);
    const withPillar = checkHeightmapLineOfSight(hm, -8, 0.9, 0, -1, 0.5, 0, {
      extraHeightAt: pillarAt,
    });
    expect(withoutPillar.visible).toBe(true);
    expect(withPillar.visible).toBe(false);
  });

  it('evaluates high-ground occlusion, flying vision, obstacle shadows, and multi-observer union in HeightmapViewshedSolver', () => {
    const hm = createStepCliffHeightmap();
    const pillarAt = (x: number, z: number): number => (Math.hypot(x - -5, z - 4) <= 0.9 ? 3.5 : 0);

    const solver = new HeightmapViewshedSolver(hm, {
      gridWidth: 64,
      gridHeight: 64,
      extraHeightAt: pillarAt,
    });

    // 1. Low-ground observer at (-4, 0), radius 11: sees low ground, CANNOT see high ground (5, 0)
    solver.evaluate([{ x: -4, z: 0, radius: 11, eyeHeight: 0.85, maxElevationGain: 1.05 }]);
    expect(solver.isVisible(-4, 0)).toBe(true);
    expect(solver.isVisible(-7, 0)).toBe(true);
    expect(solver.isVisible(5, 0)).toBe(false);
    // Point strictly behind pillar at (-5, 4) from (-4, 0) -> e.g. (-6.2, 8.5) is occluded
    expect(solver.isVisible(-6.2, 8.5)).toBe(false);

    // 2. Climbing onto High Ground (4, 0) reveals both high ground AND low ground valley (-4, 0) in tactical mode!
    solver.evaluate([{ x: 4, z: 0, radius: 11, eyeHeight: 0.85, maxElevationGain: 1.05 }]);
    expect(solver.isVisible(6, 0)).toBe(true);
    expect(solver.isVisible(-4, 0)).toBe(true);

    // Strict physical 3D mode (`tacticalDownhill: false`) self-occludes steep downhill base behind cliff lip
    solver.evaluate([
      { x: 4, z: 0, radius: 11, eyeHeight: 0.85, maxElevationGain: 1.05, tacticalDownhill: false },
    ]);
    expect(solver.isVisible(-4, 0)).toBe(false);

    // 3. Combining Low-Ground Hero (-4, 0) + High-Ground Ward (4, 0) illuminates both tiers!
    solver.evaluate([
      { x: -4, z: 0, radius: 9, eyeHeight: 0.85, maxElevationGain: 1.05 },
      { x: 4, z: 0, radius: 9, eyeHeight: 1.0, maxElevationGain: 1.05 },
    ]);
    expect(solver.isVisible(-8, 0)).toBe(true);
    expect(solver.isVisible(6, 0)).toBe(true);

    // 4. Flying observer at (-4, 0) ignores cliff occlusion and sees onto high ground (4, 0)
    solver.evaluate([{ x: -4, z: 0, radius: 11, flying: true }]);
    expect(solver.isVisible(4, 0)).toBe(true);
  });

  it('casts crisp shadow cones behind dense forest tree occluders while preserving narrow juke-path sight gaps', () => {
    const hm = createStepCliffHeightmap();

    // Two forest trees forming a narrow 2.6m walkable juke alley along z=0 on high ground (x=6.5),
    // plus an 80-tree perimeter grove verifying dense-forest accuracy & zero trunk-skipping
    const grove: ViewshedOccluder[] = [
      { id: 'tree-north', x: 6.5, z: -1.7, radius: 0.72, height: 3.4 },
      { id: 'tree-south', x: 6.5, z: 1.7, radius: 0.72, height: 3.4 },
    ];
    for (let i = 0; i < 80; i++) {
      const ang = (i / 80) * Math.PI * 2;
      grove.push({
        id: `ring-tree-${i}`,
        x: Math.cos(ang) * 14,
        z: Math.sin(ang) * 14,
        radius: 0.68,
        height: 3.3,
      });
    }

    const solver = new HeightmapViewshedSolver(hm, {
      gridWidth: 128,
      gridHeight: 128,
      polarRays: 360,
      occluders: grove,
    });

    // Observer on high ground (3, 0) looking east toward the two-tree juke gap at x=6.5
    solver.evaluate([{ x: 3, z: 0, radius: 10.5, eyeHeight: 0.9, maxElevationGain: 1.05 }]);

    // Narrow gap straight down the alley (9.5, 0) remains clearly visible!
    expect(solver.isVisible(9.5, 0)).toBe(true);
    // Points directly behind the north & south tree trunks cast dark shadow cones
    expect(solver.isVisible(9.5, -3.2)).toBe(false);
    expect(solver.isVisible(9.5, 3.2)).toBe(false);
    // Still sees down over the bare western cliff lip into low ground (-3, 0)
    expect(solver.isVisible(-3, 0)).toBe(true);
  });
});
