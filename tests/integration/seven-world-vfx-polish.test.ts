import { describe, expect, it } from 'vitest';
import {
  BILLBOARD_INSTANCE_FLOATS,
  RIBBON_VERTEX_FLOATS,
  type InstancedBillboardBatch,
  type TextureHandle,
} from '@ure/renderer-core';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { HERO_ROSTER } from '../../apps/seven-world/src/data/heroes-defs';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SimWorld } from '../../apps/seven-world/src/sim/sim-world';
import {
  HeroAbilityVfxLayer,
  isPointInRiverWater,
} from '../../apps/seven-world/src/render/vfx/hero-ability-vfx';
import { UnitStatusVfxLayer } from '../../apps/seven-world/src/render/vfx/unit-status-vfx';
import {
  VFX_FRAME,
  buildArrowBoltMesh,
  buildBackdoorShieldMesh,
  buildCollapseDebrisMesh,
  buildCrystalPrismMesh,
  buildDireTowerBoltMesh,
  buildRadiantTowerBoltMesh,
  buildSeismicCrestMesh,
  buildShurikenMesh,
  buildSiegeShellMesh,
  buildVoidOrbMesh,
  createVfxAtlasTextureDesc,
} from '../../apps/seven-world/src/render/vfx/vfx-atlas';
import {
  ABILITY_VFX_STYLES,
  HERO_VFX_PALETTES,
  resolveAbilityVfxStyle,
  resolveProjectileVfxSpec,
} from '../../apps/seven-world/src/render/vfx/vfx-catalog';
import { VfxDynamicLightPool } from '../../apps/seven-world/src/render/vfx/vfx-dynamic-lights';
import { VfxParticleBank } from '../../apps/seven-world/src/render/vfx/vfx-particle-bank';
import { VfxRibbonBank } from '../../apps/seven-world/src/render/vfx/vfx-ribbon-bank';

function assertValidMesh(mesh: ReturnType<typeof buildRadiantTowerBoltMesh>): void {
  expect(mesh.primitives.length).toBeGreaterThan(0);
  for (const prim of mesh.primitives) {
    expect(prim.vertexCount).toBeGreaterThan(0);
    expect(prim.indices?.length ?? 0).toBeGreaterThan(0);
    const data = prim.vertices.data;
    expect(data.length).toBeGreaterThan(0);
    for (let i = 0; i < data.length; i++) {
      expect(Number.isFinite(data[i])).toBe(true);
    }
    if (prim.indices) {
      for (let i = 0; i < prim.indices.length; i++) {
        expect(prim.indices[i]).toBeLessThan(prim.vertexCount);
      }
    }
  }
}

describe('Seven World P0/P1 VFX infrastructure & structure combat metadata', () => {
  it('generates a 256x256 4x4 RGBA8 linear VFX atlas with non-empty alpha in all 16 tiles', () => {
    const desc = createVfxAtlasTextureDesc('test.atlas');
    expect(desc.width).toBe(256);
    expect(desc.height).toBe(256);
    expect(desc.format).toBe('rgba8');
    expect(desc.colorSpace).toBe('linear');
    expect(desc.data).not.toBeNull();
    const data = desc.data;
    if (!data) return;
    expect(data.length).toBe(256 * 256 * 4);

    for (let ty = 0; ty < 4; ty++) {
      for (let tx = 0; tx < 4; tx++) {
        let alphaSum = 0;
        for (let py = 0; py < 64; py++) {
          for (let px = 0; px < 64; px++) {
            const idx = ((ty * 64 + py) * 256 + (tx * 64 + px)) * 4 + 3;
            alphaSum += data[idx] ?? 0;
          }
        }
        expect(alphaSum).toBeGreaterThan(2000);
      }
    }
  });

  it('builds finite, valid procedural 3D meshes for tower bolts, siege shell, backdoor shield & debris', () => {
    const shield = buildBackdoorShieldMesh('test.shield');
    assertValidMesh(buildRadiantTowerBoltMesh('test.rad'));
    assertValidMesh(buildDireTowerBoltMesh('test.dire'));
    assertValidMesh(buildSiegeShellMesh('test.siege'));
    assertValidMesh(shield);
    assertValidMesh(buildCollapseDebrisMesh('test.debris'));

    // Shield UVs must span [0, 1] so clamp-to-edge hexagonal fade covers the whole curved patch.
    const prim = shield.primitives[0];
    expect(prim).toBeDefined();
    if (prim) {
      const data = prim.vertices.data;
      const stride = prim.vertices.strideBytes / 4;
      let maxU = -Infinity;
      let maxV = -Infinity;
      for (let v = 0; v < prim.vertexCount; v++) {
        const u = data[v * stride + 6] ?? 0;
        const w = data[v * stride + 7] ?? 0;
        expect(u).toBeGreaterThanOrEqual(0);
        expect(u).toBeLessThanOrEqual(1);
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1);
        if (u > maxU) maxU = u;
        if (w > maxV) maxV = w;
      }
      expect(maxU).toBeCloseTo(1, 3);
      expect(maxV).toBeCloseTo(1, 3);
    }
  });

  it('packs 5 particle channels, sets life01 for procedural modes, culls by camTargetX & obeys capacity', () => {
    const fakeTex: TextureHandle = { id: 'fake.atlas', width: 256, height: 256 };
    const bank = new VfxParticleBank(fakeTex);
    bank.setQuality({ vfxParticleScale: 1, vfxSoftParticles: true, vfxCullHalfSpan: 40 });
    bank.beginFrame();

    bank.spawn({
      channel: 'additive',
      x: 0,
      y: 1,
      z: 0,
      duration: 1,
      size0: 1,
      size1: 2,
      r: 1,
      g: 1,
      b: 1,
      a: 1,
      frame: VFX_FRAME.STAR_FLARE,
      alwaysSpawn: true,
    });
    bank.spawn({
      channel: 'spark',
      x: 2,
      y: 1,
      z: 0,
      vx: 5,
      vy: 3,
      vz: -1,
      duration: 1,
      size0: 0.4,
      size1: 0.1,
      r: 2,
      g: 1,
      b: 0.2,
      a: 1,
      frame: VFX_FRAME.SPARK_DROP,
      alwaysSpawn: true,
    });
    bank.spawn({
      channel: 'fire',
      x: 0,
      y: 1,
      z: 0,
      duration: 1,
      size0: 0.8,
      size1: 0.2,
      r: 2.5,
      g: 0.8,
      b: 0.2,
      a: 1,
      frame: VFX_FRAME.FLAME_TONGUE,
      alwaysSpawn: true,
    });
    bank.spawn({
      channel: 'smoke',
      x: 0,
      y: 2,
      z: 0,
      duration: 1,
      size0: 0.7,
      size1: 1.5,
      r: 0.2,
      g: 0.2,
      b: 0.2,
      a: 0.5,
      frame: VFX_FRAME.SMOKE_PUFF,
      alwaysSpawn: true,
    });
    bank.spawnGroundRing(0, 0.2, 0, 1, 3, 1, 0.4, 1.5, 2.2, 0.8, VFX_FRAME.SHOCK_RING);
    // Out-of-range particle should be culled relative to camTargetX = 0.
    bank.spawn({
      channel: 'additive',
      x: 80,
      y: 1,
      z: 0,
      duration: 1,
      size0: 1,
      size1: 1,
      r: 1,
      g: 1,
      b: 1,
      a: 1,
      alwaysSpawn: true,
    });

    const batches: InstancedBillboardBatch[] = [];
    const total = bank.stepAndPack(0.25, 1.0, 0, batches);
    expect(total).toBe(5);
    expect(batches.length).toBe(5);

    const add = batches.find((b) => b.id === 'sw.vfx.bank.additive');
    const spark = batches.find((b) => b.id === 'sw.vfx.bank.spark');
    const fire = batches.find((b) => b.id === 'sw.vfx.bank.fire');
    const smoke = batches.find((b) => b.id === 'sw.vfx.bank.smoke');
    const ground = batches.find((b) => b.id === 'sw.vfx.bank.ground');

    expect(add?.instanceData[9]).toBe(VFX_FRAME.STAR_FLARE);
    expect(spark?.velocityData).toBeDefined();
    expect(spark?.instanceData[9]).toBeCloseTo(0.25, 4);
    expect(fire?.instanceData[9]).toBeCloseTo(0.25, 4);
    expect(smoke?.halfRes).toBe(true);
    expect(smoke?.instanceData[9]).toBeCloseTo(0.25, 4);
    expect(ground?.surfaceAligned).toBe(true);
    expect(ground?.velocityData?.[1]).toBe(1);

    // Ensure flooding additive channel never overflows buffer capacity.
    bank.beginFrame();
    for (let i = 0; i < 1600; i++) {
      bank.pushFrameAdditive(0, 0, 0, 0.5, 1, 1, 1, 1, 0, 0);
    }
    const overflowBatches: InstancedBillboardBatch[] = [];
    bank.stepAndPack(0.016, 1.016, 0, overflowBatches);
    const overAdd = overflowBatches.find((b) => b.id === 'sw.vfx.bank.additive');
    expect((overAdd?.instanceCount ?? 0) * BILLBOARD_INSTANCE_FLOATS).toBeLessThanOrEqual(
      overAdd?.instanceData.length ?? 0,
    );
  });

  it('emits finite beam, spiral helix & fractal lightning ribbons bounded by 4800 vertices', () => {
    const ribbons = new VfxRibbonBank();
    ribbons.beginFrame();
    ribbons.emitBeam(0, 6, 0, 10, 1, 0, 0.16, 0.1, 0.4, 1.8, 2.4, 0.9);
    ribbons.emitSpiralHelix(0, 6, 0, 10, 1, 0, 0.25, 2.2, 0.5, 0.06, 1.8, 1.5, 0.6, 0.8, 14);
    ribbons.emitFractalLightning(
      0,
      6,
      0,
      10,
      1,
      0,
      10,
      2,
      2,
      0.3,
      0.11,
      1.25,
      1.1,
      { r: 2.9, g: 0.7, b: 0.2 },
      { r: 2.2, g: 0.3, b: 0.1 },
      0.9,
    );
    const outBatches: Parameters<VfxRibbonBank['finalize']>[2] = [];
    ribbons.finalize(1.25, 0.45, outBatches);
    const batch = outBatches[0];
    expect(batch).toBeDefined();
    if (!batch) return;
    expect(batch.vertexCount).toBeGreaterThan(0);
    expect(batch.vertexCount).toBeLessThanOrEqual(4800);
    for (let i = 0; i < batch.vertexCount * RIBBON_VERTEX_FLOATS; i++) {
      expect(Number.isFinite(batch.vertices[i])).toBe(true);
    }

    // Flood check: never exceeds 4800 vertices.
    for (let i = 0; i < 1200; i++) {
      ribbons.emitBeam(0, 0, 0, 1, 1, 1, 0.1, 0.1, 1, 1, 1, 1);
    }
    expect(ribbons.getVertexCount()).toBeLessThanOrEqual(4800);
  });

  it('enforces dynamic light pool budget cap, preemption, and fade-out cleanup', () => {
    const pool = new VfxDynamicLightPool();
    pool.setBudget(0, 50);
    pool.triggerFlash(0, 2, 0, 1, 1, 1, 10, 16, 0.3, 10);
    expect(pool.update(0.016, 0)).toBe(0);

    pool.setBudget(2, 50);
    pool.triggerFlash(0, 2, 0, 1, 0.5, 0.2, 8, 12, 0.2, 2);
    pool.triggerFlash(4, 2, 0, 0.4, 0.8, 1, 9, 14, 0.2, 5);
    expect(pool.getActiveCount()).toBe(2);
    // Higher priority preempts lower-score slot.
    pool.triggerFlash(2, 2, 0, 1, 1, 1, 15, 22, 0.4, 10);
    expect(pool.getActiveCount()).toBe(2);
    // Out-of-cull-range lights disable without throwing.
    expect(pool.update(0.05, 100)).toBe(0);
    // After duration expires all slots turn inactive.
    pool.update(0.5, 0);
    expect(pool.getActiveCount()).toBe(0);
  });

  it('maps tower/siege projectile VFX specs cleanly for both factions', () => {
    const radTower = resolveProjectileVfxSpec('tower-shot', 'blue', 'physical', false);
    const direTower = resolveProjectileVfxSpec('tower-shot', 'red', 'physical', false);
    const siege = resolveProjectileVfxSpec('siege-shell', 'red', 'physical', false);
    expect(radTower.coreColor.b).toBeGreaterThan(radTower.coreColor.r);
    expect(direTower.fireTrail).toBe(true);
    expect(direTower.smokeTrail).toBe(true);
    expect(siege.smokeTrail).toBe(true);
  });

  it('emits apex-aligned towerFire metadata deterministically without altering replay hashes', () => {
    const runSim = () => {
      const map = compileMap(ARENA_V1_BLUEPRINT);
      const world = new SimWorld(map, 'blue', 0x4242, {
        matchLoop: true,
        aiHeroes: false,
        enableAugments: false,
      });
      const blueT1 = world
        .step()
        .structures.find((s) => s.def.team === 'blue' && s.def.kind === 'outer');
      expect(blueT1).toBeDefined();
      const tx = (blueT1?.def.x ?? -41) + 5.5;
      const tz = blueT1?.def.z ?? 0;
      world.spawnMinion('red', 'melee', tx, tz);
      const groundY = map.getHeightAt(blueT1?.def.x ?? -41, blueT1?.def.z ?? 0);

      let towerFireY: number | null = null;
      let projStartY: number | null = null;
      let sawCharge = false;
      let finalHash = 0;

      for (let t = 0; t < 120; t++) {
        const snap = world.step();
        finalHash = world.computeStateHash();
        const st = snap.structures.find((s) => s.def.id === blueT1?.def.id);
        if (st && st.attackChargeProgress !== undefined) {
          expect(st.attackChargeProgress).toBeGreaterThanOrEqual(0);
          expect(st.attackChargeProgress).toBeLessThanOrEqual(1);
          if (st.attackChargeProgress > 0) sawCharge = true;
        }
        const ev = snap.combatEvents.find((e) => e.kind === 'towerFire');
        if (ev && ev.kind === 'towerFire' && towerFireY === null) {
          towerFireY = ev.y;
        }
        const pr = snap.projectiles.find((p) => p.kind === 'tower-shot');
        if (pr && projStartY === null) {
          projStartY = pr.y;
        }
        if (towerFireY !== null && projStartY !== null && sawCharge) break;
      }

      return { groundY, towerFireY, projStartY, sawCharge, finalHash };
    };

    const a = runSim();
    const b = runSim();
    expect(a.sawCharge).toBe(true);
    expect(a.towerFireY).not.toBeNull();
    expect(a.projStartY).not.toBeNull();
    expect(a.towerFireY ?? 0).toBeGreaterThan(a.groundY + 4.5);
    expect(a.projStartY ?? 0).toBeGreaterThan(a.groundY + 4.5);
    expect(a.finalHash).toBe(b.finalHash);
  });

  it('emits compact dashed aggro sightlines and bounded frame-only ground lock rings', () => {
    const ribbons = new VfxRibbonBank();
    ribbons.beginFrame();
    ribbons.emitSubtleSightline(0, 6, 0, 10, 1, 0, 0.032, 7, 0.2, 1.45, 0.38, 0.14, 0.28);
    const outRibbons: Parameters<VfxRibbonBank['finalize']>[2] = [];
    ribbons.finalize(0.5, 0.45, outRibbons);
    expect(outRibbons.length).toBe(1);
    const vertCount = outRibbons[0]?.vertexCount ?? 0;
    expect(vertCount).toBeGreaterThan(0);
    expect(vertCount).toBeLessThanOrEqual(7 * 6);
    for (let i = 0; i < vertCount * RIBBON_VERTEX_FLOATS; i++) {
      expect(Number.isFinite(outRibbons[0]?.vertices[i])).toBe(true);
    }

    const fakeTex: TextureHandle = { id: 'fake.atlas', width: 256, height: 256 };
    const bank = new VfxParticleBank(fakeTex);
    bank.beginFrame();
    bank.pushFrameGround(3, 0.1, 4, 1.5, 0.32, 1.05, 1.42, 0.34, 0.2, VFX_FRAME.SHOCK_RING);
    const batches: InstancedBillboardBatch[] = [];
    bank.stepAndPack(0.016, 0.5, 3, batches);
    const ground = batches.find((b) => b.id === 'sw.vfx.bank.ground');
    expect(ground?.surfaceAligned).toBe(true);
    expect(ground?.instanceCount).toBe(1);
    expect(ground?.velocityData?.[1]).toBe(1);

    // Ensure flooding frame-only ground rings stays strictly capped at MAX_GROUND (80).
    bank.beginFrame();
    for (let i = 0; i < 150; i++) {
      bank.pushFrameGround(0, 0.1, 0, 1.0, 1, 1, 1, 0.2, 0, VFX_FRAME.SHOCK_RING);
    }
    const over: InstancedBillboardBatch[] = [];
    bank.stepAndPack(0.016, 0.516, 0, over);
    expect(over.find((b) => b.id === 'sw.vfx.bank.ground')?.instanceCount).toBe(80);
  });

  it('builds valid P2/P3 procedural projectile meshes and maps all 7 heroes & 35 abilities', () => {
    assertValidMesh(buildArrowBoltMesh('test.arrow'));
    assertValidMesh(buildShurikenMesh('test.shuriken'));
    assertValidMesh(buildCrystalPrismMesh('test.prism'));
    assertValidMesh(buildSeismicCrestMesh('test.crest'));
    assertValidMesh(buildVoidOrbMesh('test.voidOrb'));

    // Every single hero & ability in HERO_ROSTER must have a registered palette & VFX style.
    let abilityCount = 0;
    for (const hero of HERO_ROSTER) {
      expect(HERO_VFX_PALETTES[hero.id]).toBeDefined();
      for (const ab of hero.abilities) {
        abilityCount++;
        const style = ABILITY_VFX_STYLES[ab.id];
        expect(style).toBeDefined();
        expect(style?.heroId).toBe(hero.id);
        expect(resolveAbilityVfxStyle(ab.id)?.id).toBe(ab.id);
      }
    }
    expect(HERO_ROSTER.length).toBe(7);
    expect(abilityCount).toBe(35);

    // Verify skillshot & ranged auto-attack specs.
    expect(
      resolveProjectileVfxSpec('skillshot', 'blue', 'physical', false, 'van_q_wave').meshKind,
    ).toBe('seismic-crest');
    expect(
      resolveProjectileVfxSpec('skillshot', 'blue', 'magical', false, 'con_q_orb').meshKind,
    ).toBe('crystal-prism');
    expect(
      resolveProjectileVfxSpec('skillshot', 'blue', 'physical', false, 'mar_q_pierce').meshKind,
    ).toBe('arrow-bolt');
    expect(
      resolveProjectileVfxSpec('skillshot', 'red', 'physical', false, 'ass_q_shuriken').meshKind,
    ).toBe('shuriken');
    expect(
      resolveProjectileVfxSpec('skillshot', 'blue', 'magical', false, 'enc_q_lumen').meshKind,
    ).toBe('crystal-prism');
    expect(
      resolveProjectileVfxSpec('unit-auto', 'blue', 'physical', true, '', 'hero_marksman').meshKind,
    ).toBe('arrow-bolt');
    expect(
      resolveProjectileVfxSpec('unit-auto', 'blue', 'magical', true, '', 'hero_controller')
        .meshKind,
    ).toBe('crystal-prism');
    expect(
      resolveProjectileVfxSpec('unit-auto', 'blue', 'magical', true, '', 'hero_enchanter').meshKind,
    ).toBe('crystal-prism');
    expect(
      resolveProjectileVfxSpec('unit-auto', 'red', 'magical', true, '', 'hero_enigma').meshKind,
    ).toBe('void-orb');
    expect(
      resolveProjectileVfxSpec('unit-auto', 'red', 'magical', true, '', null, 'summon_eidolon')
        .meshKind,
    ).toBe('void-orb');
    expect(
      resolveProjectileVfxSpec('unit-auto', 'blue', 'magical', true, '', null, 'minion_ranged').id,
    ).toBe('auto.minion_ranged.blue');
  });

  it('emits finite bounded VFX across HeroAbilityVfxLayer events/zones/river and all 9 UnitStatusVfxLayer states', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x7777, {
      matchLoop: true,
      aiHeroes: false,
      enableAugments: false,
    });
    const baseSnap = world.step();
    const waterLevel = map.blueprint.waterLevel;
    expect(isPointInRiverWater(0, waterLevel, -10, waterLevel)).toBe(true);
    expect(isPointInRiverWater(0, 0.8, 0, waterLevel)).toBe(false);

    const pUnit = baseSnap.units.find((u) => u.isPlayer);
    expect(pUnit).toBeDefined();
    if (!pUnit) return;

    const fakeTex: TextureHandle = { id: 'fake.p4.atlas', width: 256, height: 256 };
    const particles = new VfxParticleBank(fakeTex);
    const ribbons = new VfxRibbonBank();
    const lights = new VfxDynamicLightPool();
    lights.setBudget(4, 64);
    const heroVfx = new HeroAbilityVfxLayer(waterLevel);
    const statusVfx = new UnitStatusVfxLayer();

    const snap = {
      ...baseSnap,
      tick: 999,
      units: [
        {
          ...pUnit,
          id: 1,
          x: -4,
          y: waterLevel,
          z: -8,
          stunned: true,
          debuffFlags: ['stun', 'root', 'slow'] as const,
          castPhase: 'channel' as const,
          castAbilityId: 'eni_r_blackhole',
          castProgress: 0.5,
        },
        {
          ...pUnit,
          id: 2,
          x: 4,
          y: 0.5,
          z: 0,
          shield: 200,
          inStasis: true,
          debuffFlags: ['silence', 'disarm', 'grievous', 'revealed'] as const,
        },
      ],
      delayedAoes: [
        {
          id: 1,
          sourceId: 1,
          team: 'blue' as const,
          abilityId: 'van_e_quake',
          x: 0,
          y: 0.5,
          z: 0,
          radius: 4,
          remainingSec: 0.3,
          delaySec: 0.7,
        },
      ],
      zones: [
        {
          id: 10,
          sourceId: 1,
          team: 'red' as const,
          abilityId: 'bru_w_maelstrom',
          x: -6,
          y: 0.5,
          z: 0,
          radius: 4,
          remainingSec: 2,
          durationSec: 3,
          isHealZone: false,
          visualStyle: 'default' as const,
        },
        {
          id: 11,
          sourceId: 1,
          team: 'blue' as const,
          abilityId: 'con_e_frost',
          x: 0,
          y: 0.5,
          z: 2,
          radius: 4,
          remainingSec: 2,
          durationSec: 3,
          isHealZone: false,
          visualStyle: 'default' as const,
        },
        {
          id: 12,
          sourceId: 1,
          team: 'blue' as const,
          abilityId: 'mar_r_volley',
          x: 6,
          y: 0.5,
          z: -2,
          radius: 4,
          remainingSec: 2,
          durationSec: 3,
          isHealZone: false,
          visualStyle: 'default' as const,
        },
        {
          id: 13,
          sourceId: 1,
          team: 'red' as const,
          abilityId: 'ass_e_smoke',
          x: 4,
          y: 0.5,
          z: 3,
          radius: 4,
          remainingSec: 2,
          durationSec: 3,
          isHealZone: false,
          visualStyle: 'default' as const,
        },
        {
          id: 14,
          sourceId: 1,
          team: 'blue' as const,
          abilityId: 'enc_r_sanctuary',
          x: -4,
          y: 0.5,
          z: 3,
          radius: 4,
          remainingSec: 2,
          durationSec: 3,
          isHealZone: true,
          visualStyle: 'heal' as const,
        },
        {
          id: 15,
          sourceId: 1,
          team: 'red' as const,
          abilityId: 'eni_e_pulse',
          x: 0,
          y: 0.5,
          z: -3,
          radius: 4,
          remainingSec: 2,
          durationSec: 3,
          isHealZone: false,
          visualStyle: 'void' as const,
        },
      ],
      vortices: [
        {
          id: 50,
          sourceId: 1,
          team: 'blue' as const,
          abilityId: 'eni_r_blackhole',
          x: 0,
          y: waterLevel,
          z: -10,
          outerPullRadius: 7.5,
          controlRadius: 4.4,
          durationSec: 3.2,
          remainingSec: 1.5,
          elapsedSec: 1.7,
          channeled: true,
          visionRadius: 8.5,
        },
      ],
      visionZones: [
        {
          id: 70,
          team: 'blue' as const,
          x: 2,
          z: -4,
          radius: 10,
          remainingSec: 3,
          durationSec: 4,
          flying: true,
        },
      ],
      combatEvents: [
        {
          kind: 'damage' as const,
          tick: 999,
          sourceId: 1,
          targetId: 2,
          abilityId: 'ass_r_execute',
          damageType: 'true' as const,
          amount: 220,
          absorbed: 40,
          x: 4,
          y: 0.5,
          z: 0,
        },
        {
          kind: 'aoeDetonate' as const,
          tick: 999,
          abilityId: 'bru_r_cleave',
          radius: 4,
          x: 0,
          y: waterLevel,
          z: -9,
        },
        {
          kind: 'aoeDetonate' as const,
          tick: 999,
          abilityId: 'ass_r_execute',
          radius: 3.5,
          x: 3,
          y: 0.5,
          z: 0,
        },
        {
          kind: 'projectileHit' as const,
          tick: 999,
          projectileId: 1,
          abilityId: 'mar_q_pierce',
          targetId: 2,
          hitWall: false,
          x: 0,
          y: waterLevel,
          z: -8,
        },
        {
          kind: 'blink' as const,
          tick: 999,
          unitId: 1,
          abilityId: 'con_d_blink',
          fromX: -2,
          fromZ: -8,
          toX: 4,
          toZ: -10,
        },
        {
          kind: 'pullTether' as const,
          tick: 999,
          sourceId: 1,
          targetId: 2,
          fromX: -4,
          fromZ: -8,
          toX: 4,
          toZ: 0,
        },
        {
          kind: 'dispel' as const,
          tick: 999,
          targetId: 2,
          tier: 'strong' as const,
          removedCount: 2,
          x: 4,
          y: 0.5,
          z: 0,
        },
        { kind: 'heal' as const, tick: 999, targetId: 2, amount: 120, x: 4, y: 0.5, z: 0 },
        {
          kind: 'shield' as const,
          tick: 999,
          targetId: 2,
          shieldId: 'shield_enc_ward',
          amount: 150,
          x: 4,
          y: 0.5,
          z: 0,
        },
        { kind: 'levelUp' as const, tick: 999, unitId: 1, level: 2, x: -4, y: waterLevel, z: -8 },
      ],
    };

    particles.beginFrame();
    ribbons.beginFrame();
    heroVfx.updateAndEmit(snap, 0.16, 1.0, 0.2, 0, particles, ribbons, lights);
    statusVfx.updateAndEmit(snap, 0.16, 1.0, 0.2, 0, particles);

    const outBb: InstancedBillboardBatch[] = [];
    const outRb: Parameters<VfxRibbonBank['finalize']>[2] = [];
    const count = particles.stepAndPack(0.016, 1.016, 0, outBb);
    ribbons.finalize(1.016, 0.45, outRb);
    expect(count).toBeGreaterThan(40);
    expect(outRb.length).toBe(1);
    expect(outRb[0]?.vertexCount ?? 0).toBeGreaterThan(24);
    expect(outRb[0]?.vertexCount ?? 0).toBeLessThanOrEqual(4800);
    for (let i = 0; i < (outRb[0]?.vertexCount ?? 0) * RIBBON_VERTEX_FLOATS; i++) {
      expect(Number.isFinite(outRb[0]?.vertices[i])).toBe(true);
    }
  });
});
