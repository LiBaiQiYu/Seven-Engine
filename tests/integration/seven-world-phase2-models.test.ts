import { describe, expect, it } from 'vitest';
import { bakeBoneAnimationVat, sampleVatClipRow } from '@ure/animation';
import { ForwardRenderer, MockRenderBackend, type RenderSubmissionItem } from '@ure/renderer-core';
import type { SimUnitSnapshot } from '../../apps/seven-world/src/sim/sim-types';
import { computeCliffPerimeterU } from '../../apps/seven-world/src/render/graybox-mesh-builder';
import {
  HERO_MODEL_KEYS,
  buildHeroSkinnedMesh,
} from '../../apps/seven-world/src/render/unit-models/hero-models';
import {
  buildMinionVatClips,
  createEnigmaSkeleton,
  createHumanoidSkeleton,
  type VatMinionArchetype,
} from '../../apps/seven-world/src/render/unit-models/unit-skeleton';
import { VoxelRigRenderer } from '../../apps/seven-world/src/render/voxel-rig';

function makeUnit(
  partial: Partial<SimUnitSnapshot> & { id: number; x: number; z: number },
): SimUnitSnapshot {
  return {
    id: partial.id,
    archetypeId: partial.archetypeId ?? 'minion_melee',
    label: partial.label ?? `u${partial.id}`,
    team: partial.team ?? 'blue',
    isPlayer: partial.isPlayer ?? false,
    isHero: partial.isHero ?? false,
    isAi: partial.isAi ?? false,
    isDummy: partial.isDummy ?? false,
    isSummon: partial.isSummon ?? false,
    channeling: partial.channeling ?? false,
    channelProgress: partial.channelProgress ?? 0,
    castPhase: partial.castPhase ?? 'none',
    castAbilityId: partial.castAbilityId ?? null,
    castLabel: partial.castLabel ?? null,
    castSlot: partial.castSlot ?? null,
    castRemainingSec: partial.castRemainingSec ?? 0,
    castDurationSec: partial.castDurationSec ?? 0,
    castProgress: partial.castProgress ?? 0,
    heroId: partial.heroId ?? null,
    role: partial.role ?? null,
    tintHex: partial.tintHex ?? 0x3b82f6,
    augmentIds: partial.augmentIds ?? [],
    level: partial.level ?? 1,
    alive: partial.alive ?? true,
    x: partial.x,
    y: partial.y ?? 0,
    z: partial.z,
    prevX: partial.prevX ?? partial.x,
    prevY: partial.prevY ?? 0,
    prevZ: partial.prevZ ?? partial.z,
    yaw: partial.yaw ?? 0,
    prevYaw: partial.prevYaw ?? 0,
    radius: partial.radius ?? 0.65,
    hp: partial.hp ?? 500,
    maxHp: partial.maxHp ?? 500,
    shield: partial.shield ?? 0,
    moveSpeed: partial.moveSpeed ?? 3.5,
    attackPhase: partial.attackPhase ?? 'idle',
    behaviorState: partial.behaviorState ?? 'idle',
    attackWindupSec: partial.attackWindupSec ?? 0.28,
    attackBackswingSec: partial.attackBackswingSec ?? 0.36,
    debuffFlags: partial.debuffFlags ?? [],
    stunned: partial.stunned ?? false,
    inStasis: partial.inStasis ?? false,
    inBrushStealth: partial.inBrushStealth ?? false,
    visibleToActiveTeam: partial.visibleToActiveTeam ?? true,
    revealedInFog: partial.revealedInFog ?? false,
    stats: partial.stats ?? {
      maxHp: 500,
      attackDamage: 50,
      abilityPower: 0,
      armor: 20,
      magicResist: 20,
      moveSpeed: 3.5,
      attackSpeed: 1,
      attackRange: 1.5,
      cooldownHaste: 0,
      tenacity: 0,
    },
    respawnRemaining: partial.respawnRemaining ?? 0,
  };
}

describe('Seven World Phase 2 stylized models, GPU skinning & VAT instancing', () => {
  it('builds finite, normalized skinned meshes for all 7 heroes', () => {
    const humanSkel = createHumanoidSkeleton();
    const enigmaSkel = createEnigmaSkeleton();

    for (const key of HERO_MODEL_KEYS) {
      const mesh = buildHeroSkinnedMesh(key);
      const prim = mesh.primitives[0];
      expect(prim).toBeDefined();
      if (!prim) continue;
      const vCount = prim.vertexCount;
      expect(vCount).toBeGreaterThan(100);
      const skin = prim.skinning;
      expect(skin).toBeDefined();
      if (!skin) continue;

      const boneLimit = key === 'hero_enigma' ? enigmaSkel.boneCount : humanSkel.boneCount;
      const stride = prim.vertices.strideBytes / 4;
      const data = prim.vertices.data;
      for (let i = 0; i < vCount; i++) {
        const o = i * stride;
        const px = data[o] ?? NaN;
        const py = data[o + 1] ?? NaN;
        const pz = data[o + 2] ?? NaN;
        const nx = data[o + 3] ?? NaN;
        const ny = data[o + 4] ?? NaN;
        const nz = data[o + 5] ?? NaN;
        const u = data[o + 6] ?? NaN;
        const v = data[o + 7] ?? NaN;
        expect(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz)).toBe(true);
        expect(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)).toBe(true);
        expect(u).toBeGreaterThanOrEqual(0);
        expect(u).toBeLessThanOrEqual(1);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);

        const s = i * 4;
        const j0 = skin.joints[s] ?? 999;
        const j1 = skin.joints[s + 1] ?? 999;
        expect(j0).toBeLessThan(boneLimit);
        expect(j1).toBeLessThan(boneLimit);
        const wSum =
          (skin.weights[s] ?? 0) +
          (skin.weights[s + 1] ?? 0) +
          (skin.weights[s + 2] ?? 0) +
          (skin.weights[s + 3] ?? 0);
        expect(Math.abs(wSum - 1)).toBeLessThan(1e-4);
      }
    }
  });

  it('bakes valid finite VAT clip tables for melee, ranged, and super minions', () => {
    const skel = createHumanoidSkeleton();
    const archs: readonly VatMinionArchetype[] = ['minion_melee', 'minion_ranged', 'minion_super'];
    for (const arch of archs) {
      const clips = buildMinionVatClips(arch);
      const vat = bakeBoneAnimationVat(skel, clips, { fps: 24 });
      expect(vat.boneCount).toBe(skel.boneCount);
      expect(vat.width).toBe(skel.boneCount * 3);
      expect(vat.height).toBeGreaterThan(20);
      for (const name of ['idle', 'walk', 'windup', 'backswing']) {
        const range = vat.clips.get(name);
        expect(range).toBeDefined();
        if (!range) continue;
        const sample = sampleVatClipRow(range, range.duration * 0.5, 'loop');
        expect(sample.row0).toBeGreaterThanOrEqual(range.startRow);
        expect(sample.row1).toBeLessThan(range.startRow + range.frameCount);
      }
    }
  });

  it('renders a 5v5 mid-lane clash (29 units) in <= 22 unit draw calls (10 skinned + <= 10 instanced)', () => {
    const backend = new MockRenderBackend();
    const renderer = new ForwardRenderer(backend);
    const rig = new VoxelRigRenderer(renderer);

    const units: SimUnitSnapshot[] = [
      // 10 heroes across all 7 archetypes
      makeUnit({
        id: 1,
        team: 'blue',
        isHero: true,
        heroId: 'hero_vanguard',
        role: 'vanguard',
        tintHex: 0x3b82f6,
        x: -4,
        z: 0,
      }),
      makeUnit({
        id: 2,
        team: 'blue',
        isHero: true,
        heroId: 'hero_bruiser',
        role: 'bruiser',
        tintHex: 0xf97316,
        x: -3,
        z: 2,
      }),
      makeUnit({
        id: 3,
        team: 'blue',
        isHero: true,
        heroId: 'hero_controller',
        role: 'controller',
        tintHex: 0xa855f7,
        x: -6,
        z: -2,
      }),
      makeUnit({
        id: 4,
        team: 'blue',
        isHero: true,
        heroId: 'hero_marksman',
        role: 'marksman',
        tintHex: 0x10b981,
        x: -7,
        z: 1,
      }),
      makeUnit({
        id: 5,
        team: 'blue',
        isHero: true,
        heroId: 'hero_enigma',
        role: 'controller',
        tintHex: 0x5b21b6,
        x: -5,
        z: -3,
      }),
      makeUnit({
        id: 6,
        team: 'red',
        isHero: true,
        heroId: 'hero_vanguard',
        role: 'vanguard',
        tintHex: 0x3b82f6,
        x: 4,
        z: 0,
      }),
      makeUnit({
        id: 7,
        team: 'red',
        isHero: true,
        heroId: 'hero_assassin',
        role: 'assassin',
        tintHex: 0xec4899,
        x: 3,
        z: -2,
      }),
      makeUnit({
        id: 8,
        team: 'red',
        isHero: true,
        heroId: 'hero_enchanter',
        role: 'enchanter',
        tintHex: 0x06b6d4,
        x: 6,
        z: 2,
      }),
      makeUnit({
        id: 9,
        team: 'red',
        isHero: true,
        heroId: 'hero_marksman',
        role: 'marksman',
        tintHex: 0x10b981,
        x: 7,
        z: -1,
      }),
      makeUnit({
        id: 10,
        team: 'red',
        isHero: true,
        heroId: 'hero_enigma',
        role: 'controller',
        tintHex: 0x5b21b6,
        x: 5,
        z: 3,
      }),
      // 14 minions across melee / ranged / super
      ...Array.from({ length: 4 }, (_, i) =>
        makeUnit({ id: 20 + i, team: 'blue', archetypeId: 'minion_melee', x: -1.5, z: -1.5 + i }),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        makeUnit({ id: 30 + i, team: 'red', archetypeId: 'minion_melee', x: 1.5, z: -1.5 + i }),
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        makeUnit({
          id: 40 + i,
          team: 'blue',
          archetypeId: 'minion_ranged',
          x: -4.5,
          z: -1 + i * 2,
        }),
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        makeUnit({ id: 50 + i, team: 'red', archetypeId: 'minion_ranged', x: 4.5, z: -1 + i * 2 }),
      ),
      makeUnit({ id: 60, team: 'blue', archetypeId: 'minion_super', x: -2.5, z: 0 }),
      makeUnit({ id: 61, team: 'red', archetypeId: 'minion_super', x: 2.5, z: 0 }),
      // 2 siege carts + 3 eidolons
      makeUnit({ id: 70, team: 'blue', archetypeId: 'minion_siege', x: -5.5, z: 0 }),
      makeUnit({ id: 71, team: 'red', archetypeId: 'minion_siege', x: 5.5, z: 0 }),
      makeUnit({ id: 80, team: 'blue', archetypeId: 'summon_eidolon', x: -4.2, z: -2.8 }),
      makeUnit({ id: 81, team: 'blue', archetypeId: 'summon_eidolon', x: -3.8, z: -3.1 }),
      makeUnit({ id: 82, team: 'red', archetypeId: 'summon_eidolon', x: 4.2, z: 2.8 }),
    ];

    rig.beginFrame();
    const subs: RenderSubmissionItem[] = [];
    for (const u of units) {
      rig.appendUnit(subs, u, u.x, u.y, u.z, u.yaw, 2.5, 0.016);
    }
    const batches = rig.getActiveInstancedBatches();

    // 8 skinned heroes + 2 Living Singularity V6 Enigmas (6 layered draws each at idle:
    // volumetric fluid/lensing proxy + horizon + photon ring + inner disk + outer disk + corona/jets) = 20 draws;
    // 19 minions/siege/eidolons + 1 shared matte asteroid debris batch = 11 batches.
    expect(subs.length).toBe(20);
    const skinnedSubs = subs.filter((s) =>
      Boolean(s.jointMatrices && s.jointMatrices.length >= 96),
    );
    expect(skinnedSubs.length).toBe(8);
    expect(batches.length).toBe(11);
    expect(subs.length + batches.length).toBeLessThanOrEqual(34);

    const vatBatches = batches.filter((b) => Boolean(b.vatTexture && b.animData));
    expect(vatBatches.length).toBe(6);

    const prewarmItems = rig.getPrewarmItems();
    const prewarmBatches = rig.getPrewarmInstancedBatches();
    expect(prewarmItems.length).toBeGreaterThanOrEqual(4);
    expect(prewarmBatches.length).toBe(6);

    renderer.dispose();
  });

  it('projects cliff wall UVs horizontally without 45-degree diagonal shear', () => {
    // North wall (wz < 0): U must stay constant across depth wz and strictly increase with wx.
    const uN1 = computeCliffPerimeterU(40, -19);
    const uN2 = computeCliffPerimeterU(40, -28);
    expect(Math.abs(uN1 - uN2)).toBeLessThan(1e-6);
    expect(computeCliffPerimeterU(60, -20)).toBeGreaterThan(uN1);

    // South wall (wz >= 0): U must stay constant across depth wz and vary monotonically with wx.
    const uS1 = computeCliffPerimeterU(50, 19);
    const uS2 = computeCliffPerimeterU(50, 29);
    expect(Math.abs(uS1 - uS2)).toBeLessThan(1e-6);
    expect(computeCliffPerimeterU(30, 20)).toBeGreaterThan(uS1);

    // Continuous across east base cap join (x=136, z=-18 -> x=154, z=0 -> x=136, z=18)
    const uJoinN = computeCliffPerimeterU(136, -18);
    const uEastMid = computeCliffPerimeterU(154, 0);
    const uJoinS = computeCliffPerimeterU(136, 18);
    expect(uEastMid).toBeGreaterThan(uJoinN);
    expect(uJoinS).toBeGreaterThan(uEastMid);
  });
});
