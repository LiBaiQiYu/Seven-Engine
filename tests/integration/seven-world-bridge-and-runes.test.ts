import { SeededRandom } from '@ure/math';
import { ForwardRenderer, MESH_INSTANCE_FLOATS, MockRenderBackend } from '@ure/renderer-core';
import { describe, expect, it } from 'vitest';
import { SLOW_BOLT_DEBUFF } from '../../apps/seven-world/src/data/combat-defs';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import {
  RUNE_BUFF_ID_INVIS,
  RUNE_BUFF_ID_REGEN,
  RUNE_DEFS,
  RUNE_INVIS_FADE_SEC,
  RUNE_PICKUP_RANGE,
  TOWER_TRUE_SIGHT_RADIUS,
} from '../../apps/seven-world/src/data/runes-defs';
import { buildCenterBridgeMeshes } from '../../apps/seven-world/src/render/env-assets/center-bridge-mesh';
import { RoadBorderSystem } from '../../apps/seven-world/src/render/env-assets/road-border-system';
import { TerrainBoundarySystem } from '../../apps/seven-world/src/render/env-assets/terrain-boundary-system';
import { buildGrayboxTerrainAndCliffMeshes } from '../../apps/seven-world/src/render/graybox-mesh-builder';
import { Stage1BiomePropsLayer } from '../../apps/seven-world/src/render/stage1-biome-props';
import { Stage1WaterLayer } from '../../apps/seven-world/src/render/stage1-water';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { ObjectiveSystem } from '../../apps/seven-world/src/sim/objective-system';
import { isUnitStealthConcealedFromTeam } from '../../apps/seven-world/src/sim/attack-targeting';
import { SIM_HZ, SimWorld } from '../../apps/seven-world/src/sim/sim-world';
import { computeEffectiveStats } from '../../apps/seven-world/src/sim/stats-and-modifiers';

describe('Seven World — Center Bridge Overhaul & Zero-Clipping Contract', () => {
  it('keeps walkable bridge deck strictly flat at y=0, eliminates steep walkable drops, and keeps parapets blocked', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);

    // 1. Every sample on walkable central bridge deck has exact height 0.000m (zero rim dip!)
    for (let x = -10.0; x <= 10.0; x += 0.5) {
      for (let z = -4.95; z <= 4.95; z += 0.25) {
        expect(Math.abs(map.getHeightAt(x, z))).toBeLessThan(1e-4);
      }
    }

    // 2. Parapet & bridgehead wingwall corridors strictly unwalkable; river starts at |z|=6.0.
    for (let x = -14.5; x <= 14.5; x += 1.0) {
      expect(map.isWalkable(x, 5.5)).toBe(false);
      expect(map.isWalkable(x, -5.5)).toBe(false);
    }
    expect(map.isWalkable(0, 6.5)).toBe(true);
    expect(map.isWalkable(0, -6.5)).toBe(true);

    // 3. Every pair of adjacent walkable NavGrid cells around the bridge/river/ramps has step <= 0.30m (<= 16.7 deg).
    for (let z = -18; z < 18; z++) {
      for (let x = -22; x < 22; x++) {
        const a = map.sampleAt(x + 0.5, z + 0.5);
        if (!a.walkable) continue;
        for (const [dx, dz] of [
          [1, 0],
          [0, 1],
        ] as const) {
          const b = map.sampleAt(x + dx + 0.5, z + dz + 0.5);
          if (!b.walkable) continue;
          const dh = Math.abs(a.height - b.height);
          expect(
            dh,
            `steep step (${x + 0.5},${z + 0.5})->(${x + dx + 0.5},${z + dz + 0.5})`,
          ).toBeLessThanOrEqual(0.3);
        }
      }
    }

    // 4. Bridge deck boundary triangles stay strictly inside playable mesh (no cliff verts inside |z|<=5.0).
    const meshes = buildGrayboxTerrainAndCliffMeshes(map);
    const playPrim = meshes.playable.primitives[0];
    expect(playPrim).toBeDefined();
    if (!playPrim) return;
    const stride = playPrim.vertices.strideBytes / 4;
    for (let i = 0; i < playPrim.vertices.vertexCount; i++) {
      const wx = playPrim.vertices.data[i * stride] ?? 0;
      const wy = playPrim.vertices.data[i * stride + 1] ?? 0;
      const wz = playPrim.vertices.data[i * stride + 2] ?? 0;
      if (Math.abs(wx) <= 10.0 && Math.abs(wz) <= 5.01) {
        expect(Math.abs(wy)).toBeLessThan(1e-4);
      }
    }
  });

  it('grounds stone arch bridge below riverbed, aligns banners on stone walls, keeps water flush, and avoids walkable prop clipping', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const bridgeMeshes = buildCenterBridgeMeshes(map.blueprint);
    const mPrim = bridgeMeshes.masonry.primitives[0];
    expect(mPrim).toBeDefined();
    if (!mPrim) return;
    const stride = mPrim.vertices.strideBytes / 4;

    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < mPrim.vertices.vertexCount; i++) {
      const y = mPrim.vertices.data[i * stride + 1] ?? 0;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    expect(minY).toBeLessThanOrEqual(-1.7); // embedded cleanly below -1.40m riverbed
    expect(maxY).toBeGreaterThanOrEqual(0.8); // full parapet height

    const renderer = new ForwardRenderer(new MockRenderBackend());
    const dummy = renderer.createCheckerTexture('t.br', 8, 2);
    const texSet = { albedo: dummy, normal: dummy, mr: dummy };

    const borders = new RoadBorderSystem(renderer, map, texSet, texSet, texSet);
    for (const bn of borders.getBannerAnchors()) {
      if (Math.abs(bn.x) <= 15.0) {
        // Bridgehead banners must sit solidly on wingwall stone (|z| = 5.56), NOT floating over river!
        expect(Math.abs(bn.z)).toBeCloseTo(5.56, 2);
        expect(bn.y).toBeGreaterThanOrEqual(0.0);
      }
    }

    const biomeProps = new Stage1BiomePropsLayer(renderer, map, undefined, {
      braziers: borders.getBrazierAnchors(),
      banners: borders.getBannerAnchors(),
    });
    const checkNoWalkableProps = (
      batches: ReturnType<Stage1BiomePropsLayer['getStaticInstancedBatches']>,
      blockedIds: readonly string[],
    ): void => {
      for (const b of batches) {
        if (!blockedIds.includes(b.id)) continue;
        for (let i = 0; i < b.instanceCount; i++) {
          const px = b.instanceData[i * MESH_INSTANCE_FLOATS + 12] ?? 0;
          const pz = b.instanceData[i * MESH_INSTANCE_FLOATS + 14] ?? 0;
          if (Math.abs(px) <= 22 && Math.abs(pz) <= 18) {
            expect(map.isWalkable(px, pz), `${b.id} at (${px.toFixed(2)},${pz.toFixed(2)})`).toBe(
              false,
            );
          }
        }
      }
    };
    checkNoWalkableProps(biomeProps.getStaticInstancedBatches(), [
      'sw.bio.rocks',
      'sw.bio.radPillars',
      'sw.bio.direPillars',
    ]);

    const tb = new TerrainBoundarySystem(
      renderer,
      map,
      'balanced',
      texSet,
      texSet,
      texSet,
      texSet,
      texSet,
      borders.getPlacedModulePositions(),
    );
    expect(tb.getStats().walkableViolations).toBe(0);
    // River cobbles must be grounded near riverbed (-1.4m), not floating above -1.0m.
    for (const b of tb.getInstancedBatches()) {
      if (b.id !== 'sw.tb.riverCobbles') continue;
      for (let i = 0; i < b.instanceCount; i++) {
        const px = b.instanceData[i * MESH_INSTANCE_FLOATS + 12] ?? 0;
        const py = b.instanceData[i * MESH_INSTANCE_FLOATS + 13] ?? 0;
        const pz = b.instanceData[i * MESH_INSTANCE_FLOATS + 14] ?? 0;
        if (Math.abs(px) <= 10 && Math.abs(pz) >= 6.1 && Math.abs(pz) <= 7.0) {
          expect(py).toBeLessThanOrEqual(-1.25);
        }
      }
    }

    // Water sheet must extend flush into bridge wall (|z| ∈ [5.20, 5.65] inside |x| <= 10).
    let waterMeshData: Parameters<ForwardRenderer['uploadMesh']>[0] | undefined;
    const origUploadMesh = renderer.uploadMesh.bind(renderer);
    renderer.uploadMesh = (mesh) => {
      if (mesh.id.includes('water')) {
        waterMeshData = mesh;
      }
      return origUploadMesh(mesh);
    };
    const water = new Stage1WaterLayer(renderer, map);
    expect(water.getDebugView()).toBe('final');
    expect(waterMeshData).toBeDefined();
    const waterPrim = waterMeshData?.primitives[0];
    expect(waterPrim).toBeDefined();
    if (waterPrim) {
      const wStride = waterPrim.vertices.strideBytes / 4;
      let minAbsZUnderBridge = Infinity;
      for (let i = 0; i < waterPrim.vertices.vertexCount; i++) {
        const wx = waterPrim.vertices.data[i * wStride] ?? 0;
        const wz = waterPrim.vertices.data[i * wStride + 2] ?? 0;
        if (Math.abs(wx) <= 10.0) {
          const az = Math.abs(wz);
          if (az < minAbsZUnderBridge) minAbsZUnderBridge = az;
        }
      }
      expect(minAbsZUnderBridge).toBeGreaterThanOrEqual(5.2);
      expect(minAbsZUnderBridge).toBeLessThanOrEqual(5.65);
    }
    renderer.dispose();
  });
});

describe('Seven World — Dota 2 River Runes & Immediate Right-Click Pickup', () => {
  it('spawns non-repeating Power Runes via shuffle bag across 12 cycles', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const obj = new ObjectiveSystem(map.blueprint.objectiveAnchors);
    const rng = new SeededRandom(12345);
    const spawned: string[] = [];

    // Advance 12 power rune cycles (first at 45s, subsequent every 60s), picking up each rune so slots clear cleanly.
    const pickerWorld = new SimWorld(map, 'blue', 999, { matchLoop: true });
    const picker = pickerWorld.getPlayer();
    let prev = '';
    for (let cycle = 0; cycle < 12; cycle++) {
      for (const s of obj.getSlotsSnapshot()) {
        if (s.state === 'active') {
          picker.x = s.x;
          picker.z = s.z;
          obj.tryPickup(s.anchorId, picker);
        }
      }
      const stepSec = cycle === 0 ? 45.1 : 60.1;
      for (let t = 0; t < Math.ceil(stepSec * 10); t++) {
        obj.tick(0.1, rng, false);
      }
      const power = obj
        .getSlotsSnapshot()
        .find((s) => s.state === 'active' && s.runeKind !== 'bounty');
      expect(power?.runeKind).toBeTruthy();
      const kind = power?.runeKind ?? '';
      if (prev) {
        expect(kind).not.toBe(prev);
      }
      prev = kind;
      spawned.push(kind);
    }
    expect(new Set(spawned).size).toBe(6);
  });

  it('supports distant right-click path-and-pickup and cancellation via new move command', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 909, { matchLoop: true });
    const south = world.getSnapshot().runes.find((r) => r.z > 0);
    expect(south).toBeDefined();
    if (!south) return;
    expect(south.state).toBe('active');

    // Start 6m away from rune and issue pickupRune.
    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'teleport',
      payload: { x: south.x + 6, z: south.z },
    });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'pickupRune',
      payload: { anchorId: south.anchorId },
    });
    // Cancel mid-walk with stop -> must NOT pick up rune.
    world.step();
    world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'stop', payload: {} });
    for (let i = 0; i < 60; i++) world.step();
    expect(world.getSnapshot().runes.find((r) => r.anchorId === south.anchorId)?.state).toBe(
      'active',
    );

    // Re-issue pickupRune -> walks right up and immediately consumes on entering range.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'pickupRune',
      payload: { anchorId: south.anchorId },
    });
    let picked = false;
    for (let i = 0; i < 60; i++) {
      const s = world.step();
      if (s.combatEvents.some((e) => e.kind === 'runeCaptured' && e.anchorId === south.anchorId)) {
        picked = true;
        break;
      }
    }
    expect(picked).toBe(true);
    const hero = world.getPlayer();
    expect(Math.hypot(hero.x - south.x, hero.z - south.z)).toBeLessThanOrEqual(
      RUNE_PICKUP_RANGE + 0.5,
    );
  });

  it('applies exact Dota 2 effects for all 6 power runes (DD, Haste, Regen, Invis, Arcane, Shield)', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 2026, {
      matchLoop: true,
      aiHeroes: true,
      playerHeroId: 'hero_vanguard',
    });
    const hero = world.getPlayer();
    const baseStats = { ...hero.stats };

    // 1. Double Damage (+80% AD, +45% AP)
    const ddMod = RUNE_DEFS.double_damage.modifierDef;
    const hasteMod = RUNE_DEFS.haste.modifierDef;
    const regenMod = RUNE_DEFS.regeneration.modifierDef;
    const arcaneMod = RUNE_DEFS.arcane.modifierDef;
    const shieldMod = RUNE_DEFS.shield.modifierDef;
    expect(ddMod).toBeDefined();
    expect(hasteMod).toBeDefined();
    expect(regenMod).toBeDefined();
    expect(arcaneMod).toBeDefined();
    expect(shieldMod).toBeDefined();
    if (!ddMod || !hasteMod || !regenMod || !arcaneMod || !shieldMod) return;

    const ddEff = computeEffectiveStats(
      baseStats,
      [
        {
          def: ddMod,
          sourceUnitId: hero.id,
          stacks: 1,
          remainingSec: 30,
          durationSec: 30,
        },
      ],
      1.0,
    );
    expect(ddEff.attackDamage).toBeCloseTo(baseStats.attackDamage * 1.8, 2);
    expect(ddEff.abilityPower).toBeCloseTo(baseStats.abilityPower * 1.45, 2);

    // 2. Haste (max speed 12.0, ignores river & slow)
    const hasteEff = computeEffectiveStats(
      baseStats,
      [
        {
          def: hasteMod,
          sourceUnitId: hero.id,
          stacks: 1,
          remainingSec: 22,
          durationSec: 22,
        },
        {
          def: SLOW_BOLT_DEBUFF,
          sourceUnitId: 99,
          stacks: 1,
          remainingSec: 4,
          durationSec: 4,
        },
      ],
      0.86,
    );
    expect(hasteEff.moveSpeed).toBe(12.0);

    // Advance past 1.8s AI opening hold before testing enemy hero damage breaking regen.
    for (let i = 0; i < SIM_HZ; i++) world.step();

    // 3. Regeneration (heals while hurt, stops at full HP, breaks on enemy hero damage)
    hero.hp = hero.stats.maxHp * 0.5;
    world.applyModifierToUnit(hero.id, regenMod, hero.id);
    const hpBefore = hero.hp;
    for (let i = 0; i < SIM_HZ; i++) world.step();
    expect(hero.hp).toBeGreaterThan(hpBefore + hero.stats.maxHp * 0.05);
    expect(hero.modifiers.hasModifier(RUNE_BUFF_ID_REGEN)).toBe(true);

    // Damage from enemy hero breaks regen immediately.
    const enemy = world.getAllUnits().find((u) => u.isHero && u.team === 'red');
    expect(enemy).toBeDefined();
    if (!enemy) return;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: 0, z: 0 },
    });
    world.step();
    enemy.x = 1.6;
    enemy.z = 0;
    enemy.attackCooldown = 0;
    enemy.attackTargetId = hero.id;
    enemy.attackStructureId = null;
    for (let i = 0; i < 60 && hero.modifiers.hasModifier(RUNE_BUFF_ID_REGEN); i++) {
      world.step();
    }
    expect(hero.modifiers.hasModifier(RUNE_BUFF_ID_REGEN)).toBe(false);

    // Also verify enemy tower projectile damage breaks Regeneration rune!
    hero.hp = hero.stats.maxHp * 0.5;
    world.applyModifierToUnit(hero.id, regenMod, hero.id);
    expect(hero.modifiers.hasModifier(RUNE_BUFF_ID_REGEN)).toBe(true);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: 26, z: 0 }, // inside red outer tower (36, 0) range 14m
    });
    for (let i = 0; i < 90 && hero.modifiers.hasModifier(RUNE_BUFF_ID_REGEN); i++) {
      world.step();
    }
    expect(hero.modifiers.hasModifier(RUNE_BUFF_ID_REGEN)).toBe(false);

    // 4. Invisibility (fade -> stealth -> concealed from enemy outside 12m tower true sight -> broken on cast)
    hero.x = 0;
    hero.z = 0;
    hero.runeInvisFadeSec = RUNE_INVIS_FADE_SEC;
    for (let i = 0; i < Math.ceil((RUNE_INVIS_FADE_SEC + 0.2) * SIM_HZ); i++) {
      world.step();
    }
    expect(hero.modifiers.hasModifier(RUNE_BUFF_ID_INVIS)).toBe(true);
    // At river center (0, 0), red outer tower is at (36, 0) = 36m > 12m -> concealed!
    expect(isUnitStealthConcealedFromTeam(hero, 'red', world.structures)).toBe(true);
    // Move within 12m of red outer tower (36, 0) -> revealed by tower True Sight!
    hero.x = 36 - (TOWER_TRUE_SIGHT_RADIUS - 1.5);
    hero.z = 0;
    expect(isUnitStealthConcealedFromTeam(hero, 'red', world.structures)).toBe(false);
    // Casting an ability breaks invisibility immediately.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: 40, targetZ: 0 },
    });
    world.step();
    expect(hero.modifiers.hasModifier(RUNE_BUFF_ID_INVIS)).toBe(false);

    // 5. Arcane (+65 haste, +25% AP)
    const arcEff = computeEffectiveStats(
      baseStats,
      [
        {
          def: arcaneMod,
          sourceUnitId: hero.id,
          stacks: 1,
          remainingSec: 30,
          durationSec: 30,
        },
      ],
      1.0,
    );
    expect(arcEff.cooldownHaste).toBeCloseTo(baseStats.cooldownHaste + 65, 2);
    expect(arcEff.abilityPower).toBeCloseTo(baseStats.abilityPower * 1.25, 2);

    // 6. Shield (+20% tenacity)
    const shEff = computeEffectiveStats(
      baseStats,
      [
        {
          def: shieldMod,
          sourceUnitId: hero.id,
          stacks: 1,
          remainingSec: 35,
          durationSec: 35,
        },
      ],
      1.0,
    );
    expect(shEff.tenacity).toBeCloseTo(Math.min(0.75, baseStats.tenacity + 0.2), 2);
  });

  it('produces identical deterministic state hashes across replays with right-click rune pickups', () => {
    const run = (): number => {
      const world = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue', 5555, {
        matchLoop: true,
      });
      const north = world.getSnapshot().runes[0];
      if (!north) throw new Error('Expected north rune slot at t=0');
      world.enqueueCommand({
        tick: 0,
        actorId: 0,
        kind: 'teleport',
        payload: { x: north.x, z: north.z + 2 },
      });
      world.step();
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'pickupRune',
        payload: { anchorId: north.anchorId },
      });
      for (let i = 0; i < 60; i++) world.step();
      return world.computeStateHash();
    };
    expect(run()).toBe(run());
  });
});
