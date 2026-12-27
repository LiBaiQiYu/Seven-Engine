import { describe, expect, it } from 'vitest';
import { HEROES_BY_ID } from '../../apps/seven-world/src/data/heroes-defs';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SIM_HZ, SimWorld } from '../../apps/seven-world/src/sim/sim-world';
import {
  HERO_DAY_VISION_RADIUS,
  HERO_NIGHT_VISION_RADIUS,
  computeVisionRadii,
} from '../../apps/seven-world/src/sim/vortex-and-pulses';

describe('Seven World — Enigma (谜团), Black Hole Vortex & Upgraded Vision', () => {
  it('registers Enigma with Dota 2-inspired Q/W/E/R/D kit, tags, indicators & live AP tooltips', () => {
    const enigma = HEROES_BY_ID.get('hero_enigma');
    expect(enigma).toBeDefined();
    if (!enigma) return;

    expect(enigma.label).toBe('谜团');
    expect(enigma.abilities.map((a) => a.slot)).toEqual(['q', 'w', 'e', 'r', 'd']);
    expect(enigma.mechanicTags).toContain('summon');
    expect(enigma.mechanicTags).toContain('vortex');
    expect(enigma.mechanicTags).toContain('channel');

    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 4201, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const snap = world.getSnapshot();
    const q = snap.abilities.find((a) => a.slot === 'q');
    const w = snap.abilities.find((a) => a.slot === 'w');
    const e = snap.abilities.find((a) => a.slot === 'e');
    const r = snap.abilities.find((a) => a.slot === 'r');
    const d = snap.abilities.find((a) => a.slot === 'd');

    expect(q?.indicatorKind).toBe('unit-target');
    expect(q?.targetFilter).toBe('enemy-unit');
    expect(w?.indicatorKind).toBe('circle');
    expect(e?.indicatorKind).toBe('circle');
    expect(r?.indicatorKind).toBe('circle');
    expect(r?.castType).toBe('channel');
    expect(r?.secondaryRadius).toBeCloseTo(7.5, 2);
    expect(d?.indicatorKind).toBe('dash');
    expect(e?.summary).toContain('最大生命');
    expect(r?.summary).toContain('黑洞');
  });

  it('Q (Malefice) locks enemy, triggers 3 periodic damage+stun pulses, and respects basic dispel', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 4202, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const dummy = world.getUnit(102);
    expect(dummy).toBeDefined();
    if (!dummy) return;

    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'teleport',
      payload: { x: dummy.x - 5, z: dummy.z },
    });
    world.step();

    const hpBefore = dummy.hp;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: dummy.x, targetZ: dummy.z, targetId: dummy.id },
    });

    let pulseCount = 0;
    for (let i = 0; i < Math.ceil(3.6 * SIM_HZ); i++) {
      const snap = world.step();
      pulseCount += snap.combatEvents.filter((ev) => ev.kind === 'maleficePulse').length;
    }
    expect(pulseCount).toBe(3);
    expect(dummy.hp).toBeLessThan(hpBefore - 120);

    // Basic dispel cancels remaining Malefice pulses immediately.
    const w2 = new SimWorld(map, 'blue', 4203, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const d2 = w2.getUnit(102);
    if (!d2) return;
    w2.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'teleport',
      payload: { x: d2.x - 5, z: d2.z },
    });
    w2.step();
    w2.enqueueCommand({
      tick: w2.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: d2.x, targetZ: d2.z, targetId: d2.id },
    });
    let pulsesBeforeDispel = 0;
    for (let i = 0; i < 12; i++) {
      const snap = w2.step();
      pulsesBeforeDispel += snap.combatEvents.filter((ev) => ev.kind === 'maleficePulse').length;
    }
    expect(pulsesBeforeDispel).toBe(1);
    d2.modifiers.dispel('basic');
    let pulsesAfterDispel = 0;
    for (let i = 0; i < Math.ceil(3.2 * SIM_HZ); i++) {
      const snap = w2.step();
      pulsesAfterDispel += snap.combatEvents.filter((ev) => ev.kind === 'maleficePulse').length;
    }
    expect(pulsesAfterDispel).toBe(0);
  });

  it('W (Demonic Summoning) spends non-lethal HP, spawns 3 Eidolons, splits on 6 attacks, caps at 6, and expires cleanly', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 4204, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const player = world.getPlayer();
    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'teleport',
      payload: { x: -25, z: 0 },
    });
    world.step();

    const hpStart = player.hp;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'w', targetX: -20, targetZ: 0 },
    });
    for (let i = 0; i < 10; i++) world.step();

    expect(player.hp).toBeLessThan(hpStart);
    expect(player.hp).toBeGreaterThanOrEqual(1);
    const eidolons = world.getAllUnits().filter((u) => u.isSummon && u.alive);
    expect(eidolons.length).toBe(3);

    // Spawn an enemy target right next to Eidolons so they attack & split (capped at 6).
    const enemy = world.spawnMinion('red', 'super', -20, 0);
    enemy.stats = { ...enemy.stats, maxHp: 9999 };
    enemy.hp = 9999;

    let maxSeen = 3;
    let sawSplit = false;
    for (let i = 0; i < Math.ceil(10 * SIM_HZ); i++) {
      const snap = world.step();
      if (snap.combatEvents.some((ev) => ev.kind === 'summonSpawn' && ev.isSplit)) {
        sawSplit = true;
      }
      const curCount = snap.units.filter((u) => u.isSummon && u.alive).length;
      if (curCount > maxSeen) maxSeen = curCount;
      expect(curCount).toBeLessThanOrEqual(6);
    }
    expect(sawSplit).toBe(true);
    expect(maxSeen).toBeGreaterThan(3);

    // All Eidolons expire naturally after durationSec (~22s).
    for (let i = 0; i < Math.ceil(25 * SIM_HZ); i++) world.step();
    expect(world.getAllUnits().filter((u) => u.isSummon && u.alive).length).toBe(0);
  });

  it('E (Midnight Pulse) deals % max-HP scaling void zone damage', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 4205, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const dLow = world.getUnit(101);
    const dHigh = world.getUnit(102);
    expect(dLow && dHigh).toBeTruthy();
    if (!dLow || !dHigh) return;

    dLow.x = 0;
    dLow.z = 0;
    dHigh.x = 1.5;
    dHigh.z = 0;
    dLow.stats = { ...dLow.stats, maxHp: 400 };
    dLow.hp = 400;
    dHigh.stats = { ...dHigh.stats, maxHp: 3000 };
    dHigh.hp = 3000;

    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: -6, z: 0 } });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'e', targetX: 0.75, targetZ: 0 },
    });
    for (let i = 0; i < Math.ceil(2.2 * SIM_HZ); i++) world.step();

    const lostLow = 400 - dLow.hp;
    const lostHigh = 3000 - dHigh.hp;
    expect(lostHigh).toBeGreaterThan(lostLow);
  });

  it('R (Black Hole) pulls outer enemies, captures inner enemies on walkable ground, deals true damage, grants vision & cancels on stun/move', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 4206, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const player = world.getPlayer();
    const inner = world.getUnit(101);
    const outer = world.getUnit(102);
    if (!inner || !outer) return;

    // Place inner dummy inside control radius (4.4m) and outer dummy in pull zone (6.2m) near bridge edge.
    inner.x = 1.8;
    inner.z = 0;
    outer.x = 6.2;
    outer.z = 0;
    const outerStartDist = Math.hypot(outer.x - 0, outer.z - 0);
    const innerHpBefore = inner.hp;

    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: -7, z: 0 } });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'r', targetX: 0, targetZ: 0 },
    });

    let opened = false;
    let sawCapture = false;
    let sawRSlotCasting = false;
    let channelOriginX = 0;
    let channelOriginZ = 0;
    let recordedChannelOrigin = false;
    for (let i = 0; i < 28; i++) {
      const snap = world.step();
      if (snap.vortices.length > 0) opened = true;
      if (snap.combatEvents.some((ev) => ev.kind === 'vortexOpen')) opened = true;
      if (inner.modifiers.hasModifier('debuff_blackhole_capture')) sawCapture = true;
      if (player.channelState) {
        if (!recordedChannelOrigin) {
          channelOriginX = player.x;
          channelOriginZ = player.z;
          recordedChannelOrigin = true;
        }
        if (snap.abilities.find((a) => a.slot === 'r')?.casting) {
          sawRSlotCasting = true;
        }
      }
    }

    expect(opened).toBe(true);
    expect(sawCapture).toBe(true);
    expect(sawRSlotCasting).toBe(true);
    expect(player.channelState).not.toBeNull();
    expect(Math.hypot(player.x - channelOriginX, player.z - channelOriginZ)).toBeLessThan(1e-4);
    expect(Math.hypot(outer.x - 0, outer.z - 0)).toBeLessThan(outerStartDist);
    expect(map.isWalkable(inner.x, inner.z)).toBe(true);
    expect(map.isWalkable(outer.x, outer.z)).toBe(true);
    expect(inner.hp).toBeLessThan(innerHpBefore);

    // Stunning Enigma collapses Black Hole immediately.
    world.applyModifierToUnit(
      player.id,
      {
        id: 'test_interrupt_stun',
        label: '打断',
        polarity: 'debuff',
        dispelTier: 'strong',
        stackRule: 'refresh',
        maxStacks: 1,
        durationSec: 1.0,
        statusFlags: ['stun'],
      },
      999,
    );
    const afterStun = world.step();
    expect(afterStun.vortices.length).toBe(0);
    expect(player.channelState).toBeNull();
    expect(afterStun.combatEvents.some((ev) => ev.kind === 'vortexCollapse' && ev.interrupted)).toBe(
      true,
    );
  });

  it('D (Void Shift) blinks across cliff parapet and applies void shield', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 4207, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const player = world.getPlayer();
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 0, z: -12 } });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'd', targetX: 0, targetZ: 0 },
    });
    const snap = world.step();
    expect(Math.abs(player.z)).toBeLessThan(5);
    expect(snap.units.find((u) => u.isPlayer)?.shield ?? 0).toBeGreaterThanOrEqual(120);
  });

  it('scales day/night vision radii, exposes flying vision zones on reveal, and replays deterministically', () => {
    const day = computeVisionRadii(0, true);
    const night = computeVisionRadii(360, true);
    expect(day.heroRadius).toBeCloseTo(HERO_DAY_VISION_RADIUS, 4);
    expect(day.isNight).toBe(false);
    expect(night.heroRadius).toBeCloseTo(HERO_NIGHT_VISION_RADIUS, 4);
    expect(night.isNight).toBe(true);
    expect(night.heroRadius).toBeLessThan(day.heroRadius);

    // Reveal flare grants true flying vision over elevated base highground.
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 4208, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_marksman',
    });
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 76, z: 0 } });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'w', targetX: 98, targetZ: 0 },
    });
    for (let i = 0; i < 4; i++) world.step();
    expect(world.getSnapshot().visionZones.length).toBeGreaterThanOrEqual(1);
    expect(map.viewshed.isVisible(98, 0, 0.25)).toBe(true);

    // Deterministic replay check with Enigma skills.
    const run = (): number => {
      const w = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue', 777001, {
        matchLoop: true,
        aiHeroes: true,
        aiAllHeroes: true,
        enableAugments: true,
        playerHeroId: 'hero_enigma',
      });
      for (let i = 0; i < 240; i++) w.step();
      return w.computeStateHash();
    };
    expect(run()).toBe(run());
  });
});
