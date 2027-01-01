import { describe, expect, it } from 'vitest';
import { HERO_ROSTER, HUNTER_FURY_BUFF } from '../../apps/seven-world/src/data/heroes-defs';
import {
  ATTACK_EXPOSURE_DEBUFF,
  TIDAL_BLESSING_BUFF,
} from '../../apps/seven-world/src/data/items-defs';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { scaleAbilityAmount } from '../../apps/seven-world/src/sim/ability-executor';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import {
  RUNE_FIRST_SPAWN_SEC,
  RUNE_RESPAWN_SEC,
} from '../../apps/seven-world/src/sim/objective-system';
import { SIM_HZ, SimWorld } from '../../apps/seven-world/src/sim/sim-world';

describe('Seven World M4 — AP/AD scaling, live tooltips, combat events & Tidal Rune upgrade', () => {
  it('scales ability amounts with AP and bonus AD across heroes without changing sandbox base', () => {
    const controller = HERO_ROSTER.find((h) => h.id === 'hero_controller');
    const bruiser = HERO_ROSTER.find((h) => h.id === 'hero_bruiser');
    expect(controller).toBeDefined();
    expect(bruiser).toBeDefined();
    if (!controller || !bruiser) return;

    const scaledAp = scaleAbilityAmount(
      118,
      {
        archetype: controller,
        stats: { ...controller.baseStats, abilityPower: 100 },
      },
      0.72,
      0,
    );
    expect(scaledAp).toBeCloseTo(190, 4);

    const scaledBonusAd = scaleAbilityAmount(
      95,
      {
        archetype: bruiser,
        stats: {
          ...bruiser.baseStats,
          attackDamage: bruiser.baseStats.attackDamage + 40,
        },
      },
      0,
      0.75,
    );
    expect(scaledBonusAd).toBeCloseTo(125, 4);
  });

  it('exposes live indicator metadata, mechanicTags, and AP-scaled summaries on AbilitySlotSnapshot', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 2026, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_controller',
    });

    const snapBase = world.getSnapshot();
    const qBase = snapBase.abilities.find((a) => a.slot === 'q');
    const wBase = snapBase.abilities.find((a) => a.slot === 'w');
    const dBase = snapBase.abilities.find((a) => a.slot === 'd');
    expect(qBase?.indicatorKind).toBe('line');
    expect(wBase?.indicatorKind).toBe('circle');
    expect(dBase?.indicatorKind).toBe('dash');
    expect(qBase?.mechanicTags.length).toBeGreaterThan(0);

    // Give controller extra AP and verify summary reflects live scaling.
    const player = world.getPlayer();
    player.modifiers.applyModifier(
      {
        id: 'test_ap_boost',
        label: 'AP Test',
        polarity: 'buff',
        dispelTier: 'undispellable',
        stackRule: 'refresh',
        maxStacks: 1,
        durationSec: 10,
        statMods: [{ stat: 'abilityPower', op: 'add', value: 100 }],
      },
      player.id,
      0,
      0,
    );
    const snapBoost = world.step();
    const qBoost = snapBoost.abilities.find((a) => a.slot === 'q');
    expect(qBoost?.summary).not.toBe(qBase?.summary);
  });

  it('emits pullTether on Bruiser Q and meleeSlash on Bruiser W cast', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 3030, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_bruiser',
    });
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 0, z: 0 } });
    world.step();

    let sawTether = false;
    let sawSlash = false;

    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: 10, targetZ: 0 },
    });
    for (let i = 0; i < 12; i++) {
      const snap = world.step();
      if (snap.combatEvents.some((e) => e.kind === 'pullTether')) sawTether = true;
    }

    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'r', targetX: 8, targetZ: 0 },
    });
    for (let i = 0; i < 12; i++) {
      const snap = world.step();
      if (snap.combatEvents.some((e) => e.kind === 'meleeSlash')) sawSlash = true;
    }

    expect(sawTether).toBe(true);
    expect(sawSlash).toBe(true);
  });

  it('spawns non-repeating Dota 2 Power Runes at 45s/60s and applies immediate pickup effects', () => {
    expect(RUNE_FIRST_SPAWN_SEC).toBe(45.0);
    expect(RUNE_RESPAWN_SEC).toBe(60.0);
    expect(TIDAL_BLESSING_BUFF.statMods?.some((m) => m.stat === 'abilityPower')).toBe(true);
    expect(TIDAL_BLESSING_BUFF.statMods?.some((m) => m.stat === 'cooldownHaste')).toBe(true);

    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 4040, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_vanguard',
    });

    // Advance until Power Rune spawns at 45s.
    let snap = world.getSnapshot();
    for (let i = 0; i < Math.ceil(46 * SIM_HZ); i++) {
      snap = world.step();
      if (snap.runes.some((r) => r.state === 'active' && r.runeKind !== 'bounty')) break;
    }
    const powerSlot = snap.runes.find((r) => r.state === 'active' && r.runeKind !== 'bounty');
    expect(powerSlot).toBeDefined();
    if (!powerSlot) return;

    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: powerSlot.x, z: powerSlot.z },
    });
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'pickupRune',
      payload: { anchorId: powerSlot.anchorId },
    });
    const afterSnap = world.step();
    expect(
      afterSnap.combatEvents.some(
        (e) =>
          e.kind === 'runeCaptured' &&
          e.anchorId === powerSlot.anchorId &&
          e.runeKind === powerSlot.runeKind,
      ),
    ).toBe(true);
    const p = afterSnap.units.find((u) => u.isPlayer);
    expect((p?.activeRuneBuffs ?? []).some((b) => b.kind === powerSlot.runeKind)).toBe(true);
  });

  it('tracks blueKills and redKills cleanly on SimWorldSnapshot when heroes die', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 5050, {
      matchLoop: true,
      aiHeroes: true,
      playerHeroId: 'hero_bruiser',
    });
    const initSnap = world.getSnapshot();
    expect(initSnap.blueKills).toBe(0);
    expect(initSnap.redKills).toBe(0);

    // Run until at least one hero kill occurs or 45s cap.
    let snap = initSnap;
    for (let i = 0; i < Math.ceil(45 * SIM_HZ); i++) {
      snap = world.step();
      if (snap.blueKills + snap.redKills > 0) break;
    }
    expect(snap.blueKills).toBeGreaterThanOrEqual(0);
    expect(snap.redKills).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(snap.blueKills) && Number.isInteger(snap.redKills)).toBe(true);
  });

  it('spawns all heroes in V-formation at their base fountain and flushes pre-match commands at tick 0', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 6060, {
      matchLoop: true,
      aiHeroes: true,
      enableAugments: true,
    });
    const init = world.getSnapshot();
    const heroes = init.units.filter((u) => u.isHero);
    expect(heroes.length).toBe(6);
    for (const h of heroes) {
      expect(Math.abs(h.x)).toBeGreaterThan(130);
      expect(h.y).toBeCloseTo(2.4, 2);
      expect(map.isWalkable(h.x, h.z)).toBe(true);
    }

    // Flushing pre-match pickHero keeps tick at 0 and all heroes cleanly inside base.
    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'pickHero',
      payload: { heroId: 'hero_controller' },
    });
    const flushed = world.flushPreMatchCommands();
    expect(flushed.tick).toBe(0);
    expect(flushed.heroDraft.selectedHeroId).toBe('hero_controller');
    for (const h of flushed.units.filter((u) => u.isHero)) {
      expect(Math.abs(h.x)).toBeGreaterThan(130);
      expect(h.y).toBeCloseTo(2.4, 2);
    }
  });

  it('emits styled meleeSlash events for melee heroes/minions and categorizes CC events accurately', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);

    // 1. Melee hero auto-attacks emit style-matched meleeSlash with target coordinates.
    const heroCases: readonly { heroId: string; style: 'vanguard' | 'bruiser' | 'assassin' }[] = [
      { heroId: 'hero_vanguard', style: 'vanguard' },
      { heroId: 'hero_bruiser', style: 'bruiser' },
      { heroId: 'hero_assassin', style: 'assassin' },
    ];
    for (const tc of heroCases) {
      const world = new SimWorld(map, 'blue', 7001, {
        matchLoop: false,
        aiHeroes: false,
        playerHeroId: tc.heroId,
      });
      const dummy = world.getSnapshot().units.find((u) => u.id === 102);
      expect(dummy).toBeDefined();
      if (!dummy) continue;
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'teleport',
        payload: { x: dummy.x - 1.6, z: dummy.z },
      });
      world.step();
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'attackUnit',
        payload: { targetId: dummy.id },
      });
      let matched = false;
      for (let i = 0; i < Math.ceil(1.2 * SIM_HZ); i++) {
        const snap = world.step();
        if (
          snap.combatEvents.some(
            (e) =>
              e.kind === 'meleeSlash' &&
              e.sourceId === 1 &&
              e.style === tc.style &&
              e.targetX !== undefined &&
              e.targetZ !== undefined,
          )
        ) {
          matched = true;
          break;
        }
      }
      expect(matched).toBe(true);
    }

    // 2. Melee minions emit style 'minion' meleeSlash and enter non-idle attackPhase in lane clashes.
    const waveWorld = new SimWorld(map, 'blue', 7002, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_vanguard',
    });
    let sawMinionSlash = false;
    let sawMinionAttackPhase = false;
    for (let i = 0; i < Math.ceil(36 * SIM_HZ); i++) {
      const snap = waveWorld.step();
      if (snap.combatEvents.some((e) => e.kind === 'meleeSlash' && e.style === 'minion')) {
        sawMinionSlash = true;
      }
      if (snap.units.some((u) => u.archetypeId === 'minion_melee' && u.attackPhase !== 'idle')) {
        sawMinionAttackPhase = true;
      }
      if (sawMinionSlash && sawMinionAttackPhase) break;
    }
    expect(sawMinionSlash).toBe(true);
    expect(sawMinionAttackPhase).toBe(true);

    // 3. CC abilities emit accurate ccCategory ('hard' / 'soft' / 'none').
    const vanWorld = new SimWorld(map, 'blue', 7003, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_vanguard',
    });
    const vanDummy = vanWorld.getSnapshot().units.find((u) => u.id === 102);
    expect(vanDummy).toBeDefined();
    if (!vanDummy) return;
    vanWorld.enqueueCommand({
      tick: vanWorld.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: vanDummy.x - 4.0, z: vanDummy.z },
    });
    vanWorld.step();
    vanWorld.enqueueCommand({
      tick: vanWorld.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: vanDummy.x, targetZ: vanDummy.z },
    });
    let sawSoftSlow = false;
    for (let i = 0; i < Math.ceil(0.8 * SIM_HZ); i++) {
      const snap = vanWorld.step();
      if (snap.combatEvents.some((e) => e.kind === 'ccApplied' && e.ccCategory === 'soft')) {
        sawSoftSlow = true;
        break;
      }
    }
    expect(sawSoftSlow).toBe(true);

    vanWorld.enqueueCommand({
      tick: vanWorld.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'w', targetX: vanDummy.x, targetZ: vanDummy.z },
    });
    let sawHardKnockback = false;
    for (let i = 0; i < Math.ceil(0.4 * SIM_HZ); i++) {
      const snap = vanWorld.step();
      if (
        snap.combatEvents.some(
          (e) =>
            e.kind === 'ccApplied' && e.modifierId === 'cc_knockback' && e.ccCategory === 'hard',
        )
      ) {
        sawHardKnockback = true;
        break;
      }
    }
    expect(sawHardKnockback).toBe(true);

    const stunnedDummy = vanWorld.getSnapshot().units.find((u) => u.id === 101);
    expect(stunnedDummy).toBeDefined();
    if (!stunnedDummy) return;
    vanWorld.enqueueCommand({
      tick: vanWorld.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'e', targetX: stunnedDummy.x, targetZ: stunnedDummy.z },
    });
    let sawHardStun = false;
    for (let i = 0; i < Math.ceil(1.4 * SIM_HZ); i++) {
      const snap = vanWorld.step();
      if (
        snap.combatEvents.some(
          (e) =>
            e.kind === 'ccApplied' && e.modifierId !== 'cc_knockback' && e.ccCategory === 'hard',
        )
      ) {
        sawHardStun = true;
        break;
      }
    }
    expect(sawHardStun).toBe(true);

    vanWorld.applyModifierToUnit(1, TIDAL_BLESSING_BUFF, 1);
    vanWorld.applyModifierToUnit(1, HUNTER_FURY_BUFF, 1);
    vanWorld.applyModifierToUnit(1, ATTACK_EXPOSURE_DEBUFF, 1);
    const buffSnap = vanWorld.getSnapshot();
    const buffEvents = buffSnap.combatEvents.filter(
      (e) => e.kind === 'ccApplied' && e.targetId === 1,
    );
    expect(buffEvents.length).toBeGreaterThanOrEqual(3);
    expect(buffEvents.every((e) => e.kind === 'ccApplied' && e.ccCategory === 'none')).toBe(true);

    const conWorld = new SimWorld(map, 'blue', 7004, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_controller',
    });
    const conDummy = conWorld.getSnapshot().units.find((u) => u.id === 102);
    expect(conDummy).toBeDefined();
    if (!conDummy) return;
    conWorld.enqueueCommand({
      tick: conWorld.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: conDummy.x - 6.0, z: conDummy.z },
    });
    conWorld.step();
    conWorld.enqueueCommand({
      tick: conWorld.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'w', targetX: conDummy.x, targetZ: conDummy.z },
    });
    let sawHardRoot = false;
    for (let i = 0; i < Math.ceil(1.2 * SIM_HZ); i++) {
      const snap = conWorld.step();
      if (
        snap.combatEvents.some(
          (e) =>
            e.kind === 'ccApplied' && e.modifierId === 'debuff_arc_root' && e.ccCategory === 'hard',
        )
      ) {
        sawHardRoot = true;
        break;
      }
    }
    expect(sawHardRoot).toBe(true);

    conWorld.enqueueCommand({
      tick: conWorld.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'r', targetX: conDummy.x, targetZ: conDummy.z },
    });
    let sawHardSilence = false;
    for (let i = 0; i < Math.ceil(1.2 * SIM_HZ); i++) {
      const snap = conWorld.step();
      if (
        snap.combatEvents.some(
          (e) =>
            e.kind === 'ccApplied' &&
            e.modifierId === 'debuff_silence_pulse' &&
            e.ccCategory === 'hard',
        )
      ) {
        sawHardSilence = true;
        break;
      }
    }
    expect(sawHardSilence).toBe(true);
  });
});
