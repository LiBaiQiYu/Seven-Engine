import { describe, expect, it } from 'vitest';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { ARENA_V1_VISTA } from '../../apps/seven-world/src/data/vista-blueprint';
import { M0SandboxWorld } from '../../apps/seven-world/src/sim/m0-sandbox';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';

describe('Seven World M0 — MapBlueprint compiler & headless 30Hz sandbox', () => {
  it('compiles mirror-symmetric terrain with valid elevation tiers, <= 18 deg ramps, and blocked parapets', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    expect(map.stats.maxRampSlopeDeg).toBeLessThanOrEqual(18);
    expect(map.stats.walkableCells).toBeGreaterThan(2000);
    expect(map.stats.blockedCells).toBeGreaterThan(2000);

    // Exact elevation tiers (260m playable arena).
    expect(map.getHeightAt(-105, 0)).toBeCloseTo(2.4, 3);
    expect(map.getHeightAt(105, 0)).toBeCloseTo(2.4, 3);
    expect(map.getHeightAt(-55, 0)).toBeCloseTo(0.0, 3);
    expect(map.getHeightAt(0, 0)).toBeCloseTo(0.0, 3);
    expect(map.getHeightAt(0, -12)).toBeCloseTo(-1.4, 3);
    expect(map.getHeightAt(0, 12)).toBeCloseTo(-1.4, 3);

    // Bridge side parapets are strictly unwalkable.
    expect(map.isWalkable(0, 5.5)).toBe(false);
    expect(map.isWalkable(0, -5.5)).toBe(false);
    expect(map.isWalkable(0, 0)).toBe(true);
    expect(map.isWalkable(0, 12)).toBe(true);
    expect(map.isWalkable(0, -12)).toBe(true);

    // Mirror symmetry across X for cell-center coordinates (avoids integer seam floor asymmetry).
    const pts: readonly [number, number][] = [
      [15.5, 10.5],
      [28.5, -8.5],
      [50.5, 3.5],
      [62.5, -11.5],
      [80.5, 0.5],
      [5.5, 12.5],
      [5.5, 5.5],
      [40.5, 20.5],
    ];
    for (const [x, z] of pts) {
      expect(map.sampleAt(x, z).height).toBeCloseTo(map.sampleAt(-x, z).height, 6);
      // Fixed heightmap triangle diagonal yields slight sub-cell difference on curved outer cliffs.
      const decimals = map.sampleAt(x, z).zone === 'void' ? 1 : 3;
      expect(map.getHeightAt(x, z)).toBeCloseTo(map.getHeightAt(-x, z), decimals);
      expect(map.isWalkable(x, z)).toBe(map.isWalkable(-x, z));
    }
  });

  it('guides lane-to-lane A* paths over the central bridge while keeping both shallows reachable', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const laneRes = map.pathfinder.findPath(-25, 0, 25, 0, { smooth: true });
    expect(laneRes.found).toBe(true);
    for (const wp of laneRes.waypoints) {
      expect(Math.abs(wp.z)).toBeLessThanOrEqual(4.5);
    }

    const northRes = map.pathfinder.findPath(-25, 0, 0, -12, { smooth: true });
    const southRes = map.pathfinder.findPath(-25, 0, 0, 12, { smooth: true });
    expect(northRes.found).toBe(true);
    expect(southRes.found).toBe(true);
  });

  it('dynamically updates NavGrid obstacles and enforces structure DAG unlock rules', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new M0SandboxWorld(map, 'blue');

    // Initial state: outer_1 vulnerable & blocks its footprint; outer_2/inner/nexus locked.
    expect(world.isStructureVulnerable('blue_outer_1')).toBe(true);
    expect(world.isStructureVulnerable('blue_outer_2')).toBe(false);
    expect(world.isStructureVulnerable('blue_inner_1')).toBe(false);
    expect(world.isStructureVulnerable('blue_nexus')).toBe(false);
    expect(map.isWalkable(-36, 0)).toBe(false);
    expect(map.isWalkable(-70, 0)).toBe(false);

    // Destroy outer_1 -> obstacle removed & outer_2 unlocked.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_outer_1' },
    });
    world.step();
    expect(world.isStructureAlive('blue_outer_1')).toBe(false);
    expect(map.isWalkable(-36, 0)).toBe(true);
    expect(world.isStructureVulnerable('blue_outer_2')).toBe(true);
    expect(world.isStructureVulnerable('blue_inner_1')).toBe(false);

    // Destroy outer_2 -> unlocks inner_1.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_outer_2' },
    });
    world.step();
    expect(map.isWalkable(-70, 0)).toBe(true);
    expect(world.isStructureVulnerable('blue_inner_1')).toBe(true);

    // Destroy inner_1 -> unlocks crystal (twin base towers still locked).
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_inner_1' },
    });
    world.step();
    expect(world.isStructureVulnerable('blue_crystal')).toBe(true);
    expect(world.isStructureVulnerable('blue_base_1')).toBe(false);
    expect(world.isStructureVulnerable('blue_base_2')).toBe(false);

    // Destroy crystal -> unlocks both twin Nexus turrets (nexus still locked).
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_crystal' },
    });
    world.step();
    expect(world.isStructureVulnerable('blue_base_1')).toBe(true);
    expect(world.isStructureVulnerable('blue_base_2')).toBe(true);
    expect(world.isStructureVulnerable('blue_nexus')).toBe(false);

    // LoL ARAM rule ('all'): destroying only ONE twin tower keeps nexus locked!
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_base_1' },
    });
    world.step();
    expect(world.isStructureVulnerable('blue_base_2')).toBe(true);
    expect(world.isStructureVulnerable('blue_nexus')).toBe(false);

    // Destroying BOTH twin towers unlocks the main nexus crystal.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_base_2' },
    });
    world.step();
    expect(world.isStructureVulnerable('blue_nexus')).toBe(true);
  });

  it('enforces one-way highground vision for river<->bridge and lane<->base highground', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);

    // Isolate observer vision by using a fresh viewshed query directly.
    map.viewshed.evaluate([
      {
        x: 0,
        z: -12,
        radius: 18,
        eyeHeight: 1.2,
        targetHeight: 0.35,
        maxElevationGain: 0.85,
        elevationBlend: 0.25,
        tacticalDownhill: true,
      },
    ]);
    expect(map.viewshed.isVisible(0, 0, 0.25)).toBe(false);

    map.viewshed.evaluate([
      {
        x: 0,
        z: 0,
        radius: 18,
        eyeHeight: 1.2,
        targetHeight: 0.35,
        maxElevationGain: 0.85,
        elevationBlend: 0.25,
        tacticalDownhill: true,
      },
    ]);
    expect(map.viewshed.isVisible(0, -12, 0.25)).toBe(true);

    map.viewshed.evaluate([
      {
        x: -78,
        z: 0,
        radius: 26,
        eyeHeight: 1.2,
        targetHeight: 0.35,
        maxElevationGain: 0.85,
        elevationBlend: 0.25,
        tacticalDownhill: true,
      },
    ]);
    expect(map.viewshed.isVisible(-98, 0, 0.25)).toBe(false);

    map.viewshed.evaluate([
      {
        x: -98,
        z: 0,
        radius: 26,
        eyeHeight: 1.2,
        targetHeight: 0.35,
        maxElevationGain: 0.85,
        elevationBlend: 0.25,
        tacticalDownhill: true,
      },
    ]);
    expect(map.viewshed.isVisible(-78, 0, 0.25)).toBe(true);
  });

  it('matches all 8 brush polygons via getBrushAt()', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    expect(map.blueprint.brushPolygons.length).toBe(8);
    const centers: readonly [string, number, number][] = [
      ['blue_lane_north', -29.5, -9.0],
      ['red_lane_north', 29.5, -9.0],
      ['blue_lane_south', -55.0, 9.0],
      ['red_lane_south', 55.0, 9.0],
      ['blue_river_north', -12.0, -14.8],
      ['red_river_north', 12.0, -14.8],
      ['blue_river_south', -12.0, 14.8],
      ['red_river_south', 12.0, 14.8],
    ];
    for (const [id, x, z] of centers) {
      expect(map.getBrushAt(x, z)?.id).toBe(id);
    }
    expect(map.getBrushAt(0, 0)).toBeNull();
  });

  it('produces identical deterministic state hashes on replay of identical SimCommand sequences', () => {
    const runReplay = (): { hash: number; x: number; z: number } => {
      const world = new M0SandboxWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue');
      world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: -24, z: 0 } });
      world.enqueueCommand({ tick: 0, actorId: 0, kind: 'move', payload: { x: 24, z: 0 } });
      for (let t = 0; t < 120; t++) {
        if (t === 40) {
          world.enqueueCommand({
            tick: t,
            actorId: 0,
            kind: 'toggleStructure',
            payload: { id: 'blue_outer_1' },
          });
        }
        world.step();
      }
      const snap = world.getSnapshot();
      return { hash: world.computeStateHash(), x: snap.hero.x, z: snap.hero.z };
    };

    const a = runReplay();
    const b = runReplay();
    expect(a.hash).toBe(b.hash);
    expect(a.x).toBe(b.x);
    expect(a.z).toBe(b.z);
    expect(a.x).toBeGreaterThan(-24);
  });

  it('generates deep mirror-symmetric outer abyss cliffs outside the playable corridor', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    expect(map.getHeightAt(0, 32)).toBeLessThanOrEqual(-10);
    expect(map.getHeightAt(0, -32)).toBeLessThanOrEqual(-10);
    expect(map.getHeightAt(156, 0)).toBeLessThanOrEqual(-12);
    expect(map.getHeightAt(156, 0)).toBeCloseTo(map.getHeightAt(-156, 0), 4);
    expect(map.getHeightAt(60, 28)).toBeCloseTo(map.getHeightAt(-60, 28), 4);
    expect(map.isWalkable(0, 32)).toBe(false);
    expect(map.isWalkable(156, 0)).toBe(false);
  });

  it('places spawn and shop zones inside the walkable rear base courtyard', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    for (const sp of map.blueprint.spawnZones) {
      expect(map.isWalkable(sp.x, sp.z)).toBe(true);
      expect(map.getHeightAt(sp.x, sp.z)).toBeCloseTo(2.4, 3);
    }
    for (const sz of map.blueprint.shopZones) {
      expect(map.isWalkable(sz.x, sz.z)).toBe(true);
      expect(map.isWalkable(sz.stallX, sz.stallZ)).toBe(true);
      expect(map.getHeightAt(sz.x, sz.z)).toBeCloseTo(2.4, 3);
    }
    const world = new M0SandboxWorld(map, 'blue');
    const snap = world.getSnapshot();
    expect(snap.hero.x).toBeCloseTo(-137.0, 2);
    expect(snap.hero.inShopZone).toBe(true);
  });

  it('links Hexgate fast-travel destinations to alive structures and flies deterministically', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const gate = map.blueprint.fastTravelGates.find((g) => g.id === 'blue_hexgate');
    expect(gate).toBeDefined();
    if (!gate) return;

    const world = new M0SandboxWorld(map, 'blue');
    expect(world.resolveGateDestination(gate)?.requiredStructureId).toBe('blue_outer_1');

    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_outer_1' },
    });
    world.step();
    expect(world.resolveGateDestination(gate)?.requiredStructureId).toBe('blue_outer_2');

    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_outer_2' },
    });
    world.step();
    expect(world.resolveGateDestination(gate)?.requiredStructureId).toBe('blue_inner_1');

    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_inner_1' },
    });
    world.step();
    expect(world.resolveGateDestination(gate)?.requiredStructureId).toBe('blue_crystal');

    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'blue_crystal' },
    });
    world.step();
    expect(world.resolveGateDestination(gate)).toBeNull();

    // Test full deterministic flight sequence on a fresh world (0.45s channel + 1.25s flight = 51 ticks).
    const runGateFlight = (): { apexY: number; endX: number; endZ: number; hash: number } => {
      const w = new M0SandboxWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue');
      w.enqueueCommand({
        tick: 0,
        actorId: 0,
        kind: 'teleport',
        payload: { x: gate.x, z: gate.z },
      });
      w.enqueueCommand({ tick: 0, actorId: 0, kind: 'useGate', payload: { gateId: gate.id } });
      let apexY = -Infinity;
      for (let i = 0; i < 70; i++) {
        const snap = w.step();
        if (snap.hero.y > apexY) apexY = snap.hero.y;
      }
      const end = w.getSnapshot().hero;
      return { apexY, endX: end.x, endZ: end.z, hash: w.computeStateHash() };
    };

    const r1 = runGateFlight();
    const r2 = runGateFlight();
    expect(r1.apexY).toBeGreaterThan(8);
    expect(r1.endX).toBeCloseTo(-41.0, 2);
    expect(r1.endZ).toBeCloseTo(0, 2);
    expect(r1.hash).toBe(r2.hash);
  });

  it('keeps Abyssal Vista blueprint decoupled and outside the playable corridor', () => {
    expect(ARENA_V1_VISTA.cameraFar).toBeGreaterThanOrEqual(1200);
    expect(ARENA_V1_VISTA.cameraNear).toBeGreaterThan(0);
    expect(ARENA_V1_VISTA.pierDepth).toBeGreaterThanOrEqual(50);

    for (const s of ARENA_V1_VISTA.spires) {
      const outsideZ = Math.abs(s.z) >= 42;
      const outsideX = Math.abs(s.x) >= 165;
      expect(outsideZ || outsideX).toBe(true);
      expect(s.topY).toBeGreaterThan(s.baseY);
    }

    for (const span of ARENA_V1_VISTA.deepSpans) {
      expect(span.y).toBeLessThanOrEqual(-16);
      expect(span.zEnd).toBeGreaterThan(span.zStart);
    }

    expect(ARENA_V1_VISTA.mistLayers.length).toBeGreaterThanOrEqual(3);
    for (const mist of ARENA_V1_VISTA.mistLayers) {
      expect(mist.y).toBeLessThanOrEqual(-12);
    }
  });
});
