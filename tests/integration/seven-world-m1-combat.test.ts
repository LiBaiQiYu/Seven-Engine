import { SeededRandom } from '@ure/math';
import { describe, expect, it } from 'vitest';
import {
  SLOW_BOLT_DEBUFF,
  STUN_STARFALL_DEBUFF,
  TEST_VANGUARD_ARCHETYPE,
  type ModifierDef,
} from '../../apps/seven-world/src/data/combat-defs';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { type CombatEvent, resolveDamage } from '../../apps/seven-world/src/sim/combat-resolver';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SimWorld } from '../../apps/seven-world/src/sim/sim-world';
import {
  HARD_CC_CAP_SEC,
  ModifierContainer,
  computeCooldownScale,
  computeEffectiveStats,
  computeMitigation,
} from '../../apps/seven-world/src/sim/stats-and-modifiers';

describe('Seven World M1 — 30Hz deterministic combat kernel', () => {
  it('computes StatBlock pipeline (Base -> Add -> Mul -> Clamp), mitigation, and haste scaling', () => {
    const base = TEST_VANGUARD_ARCHETYPE.baseStats;
    const mods = [
      {
        def: {
          id: 'add_ad',
          label: '加攻',
          polarity: 'buff' as const,
          dispelTier: 'basic' as const,
          stackRule: 'refresh' as const,
          maxStacks: 1,
          durationSec: 5,
          statMods: [{ stat: 'attackDamage' as const, op: 'add' as const, value: 32 }],
        },
        sourceUnitId: 1,
        stacks: 1,
        remainingSec: 5,
        durationSec: 5,
      },
      {
        def: {
          id: 'mul_ad',
          label: '乘攻',
          polarity: 'buff' as const,
          dispelTier: 'basic' as const,
          stackRule: 'refresh' as const,
          maxStacks: 1,
          durationSec: 5,
          statMods: [
            { stat: 'attackDamage' as const, op: 'mul' as const, value: 0.25 },
            { stat: 'moveSpeed' as const, op: 'mul' as const, value: -0.9 },
          ],
        },
        sourceUnitId: 1,
        stacks: 1,
        remainingSec: 5,
        durationSec: 5,
      },
    ];

    const eff = computeEffectiveStats(base, mods, 1.0);
    // (68 + 32) * 1.25 = 125
    expect(eff.attackDamage).toBeCloseTo(125, 4);
    // Clamped to >= 2.0 minimum move speed
    expect(eff.moveSpeed).toBe(2.0);
    expect(computeMitigation(100)).toBeCloseTo(0.5, 4);
    expect(computeMitigation(-100)).toBeCloseTo(1.5, 4);
    expect(computeCooldownScale(100)).toBeCloseTo(0.5, 4);
  });

  it('executes 7-step damage pipeline with shields, shield-break, uphill miss, and anti-recursion', () => {
    const rng = new SeededRandom(42);
    const source = {
      id: 1,
      alive: true,
      x: 0,
      y: 0,
      z: -12,
      hp: 1000,
      stats: { ...TEST_VANGUARD_ARCHETYPE.baseStats, armor: 0, attackRange: 6.5 },
      modifiers: new ModifierContainer(),
    };
    const target = {
      id: 2,
      alive: true,
      x: 0,
      y: 0,
      z: 0,
      hp: 500,
      stats: { ...TEST_VANGUARD_ARCHETYPE.baseStats, armor: 100, magicResist: 100 },
      modifiers: new ModifierContainer(),
    };

    // Physical mitigation with 100 armor = 0.5x; shield 100 with 2x shield-break multiplier absorbs 50 base dmg.
    target.modifiers.applyShield('sh1', 100, 5);
    const events: CombatEvent[] = [];
    let hookCalls = 0;
    const res = resolveDamage(
      {
        sourceUnitId: 1,
        targetUnitId: 2,
        abilityOrItemId: 'breaker_hit',
        damageType: 'physical',
        rawAmount: 200, // mitigated -> 100; 50 base breaks 100 shield @ 2x, 50 hits HP
        sourceFlags: {
          isAutoAttack: false,
          isDot: false,
          isDerivedAugment: false,
          bonusVsShieldMultiplier: 2.0,
        },
      },
      source,
      target,
      rng,
      events,
      {
        tick: 1,
        onPostDamageHook() {
          hookCalls++;
        },
      },
    );
    expect(res.mitigated).toBeCloseTo(100, 4);
    expect(res.absorbed).toBeCloseTo(50, 4);
    expect(res.hpDealt).toBeCloseTo(50, 4);
    expect(target.hp).toBeCloseTo(450, 4);
    expect(events.some((e) => e.kind === 'shieldBreak' && e.shieldId === 'sh1')).toBe(true);
    expect(hookCalls).toBe(1);

    // Derived augment damage must NOT trigger post-damage hooks again (anti-recursion invariant).
    resolveDamage(
      {
        sourceUnitId: 1,
        targetUnitId: 2,
        abilityOrItemId: 'derived_proc',
        damageType: 'true',
        rawAmount: 50,
        sourceFlags: { isAutoAttack: false, isDot: false, isDerivedAugment: true },
      },
      source,
      target,
      rng,
      events,
      {
        tick: 2,
        onPostDamageHook() {
          hookCalls++;
        },
      },
    );
    expect(target.hp).toBeCloseTo(400, 4);
    expect(hookCalls).toBe(1);

    // Uphill ranged auto-attacks miss deterministically (~25%).
    target.y = 2.4;
    source.y = 0;
    let misses = 0;
    for (let i = 0; i < 200; i++) {
      const r = resolveDamage(
        {
          sourceUnitId: 1,
          targetUnitId: 2,
          abilityOrItemId: 'auto',
          damageType: 'physical',
          rawAmount: 1,
          sourceFlags: { isAutoAttack: true, isDot: false, isDerivedAugment: false },
        },
        source,
        target,
        rng,
        [],
        { tick: i },
      );
      if (r.missed) misses++;
    }
    expect(misses).toBeGreaterThan(25);
    expect(misses).toBeLessThan(75);
  });

  it('enforces hard-CC <= 1.8s cap, diminishing returns, tenacity, and 2-tier dispel', () => {
    const mc = new ModifierContainer();
    const longStun: ModifierDef = {
      id: 'long_stun',
      label: '长晕',
      polarity: 'debuff',
      dispelTier: 'strong',
      stackRule: 'refresh',
      maxStacks: 1,
      durationSec: 3.0,
      statusFlags: ['stun'],
    };
    const undispellableDebuff: ModifierDef = {
      id: 'curse',
      label: '不可驱散',
      polarity: 'debuff',
      dispelTier: 'undispellable',
      stackRule: 'refresh',
      maxStacks: 1,
      durationSec: 4.0,
      statusFlags: ['grievous'],
    };

    const s1 = mc.applyModifier(longStun, 2, 0, 0);
    expect(s1.durationSec).toBe(HARD_CC_CAP_SEC);
    expect(s1.drMultiplier).toBe(1.0);

    // Expire s1 (still within 10s DR window) so chain-CC DR is verified cleanly.
    mc.tick(2.0, 2.0);
    const s2 = mc.applyModifier({ ...longStun, durationSec: 1.0 }, 2, 0, 2);
    expect(s2.drMultiplier).toBeCloseTo(0.7, 4);
    expect(s2.durationSec).toBeCloseTo(0.7, 4);

    mc.tick(2.0, 4.0);
    const s3 = mc.applyModifier({ ...longStun, durationSec: 1.0 }, 2, 0.2, 4);
    expect(s3.drMultiplier).toBeCloseTo(0.4, 4);
    expect(s3.durationSec).toBeCloseTo(1.0 * 0.8 * 0.4, 4);

    // Add basic debuff + undispellable debuff
    mc.applyModifier(SLOW_BOLT_DEBUFF, 2, 0, 5);
    mc.applyModifier(undispellableDebuff, 2, 0, 5);

    const basicRemoved = mc.dispel('basic');
    expect(basicRemoved).toEqual([SLOW_BOLT_DEBUFF.id]);
    expect(mc.hasFlag('stun')).toBe(true); // strong debuff survives basic dispel

    const strongRemoved = mc.dispel('strong');
    expect(strongRemoved).toEqual([longStun.id]);
    expect(mc.hasFlag('stun')).toBe(false);
    expect(mc.hasFlag('grievous')).toBe(true); // undispellable survives strong dispel
  });

  it('blocks ground projectiles on bridge parapets while letting air projectiles pass', () => {
    const world = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue');

    // Ground projectile traveling north into bridge parapet (z = 5.5 unwalkable)
    world.spawnProjectile({
      sourceId: 1,
      team: 'blue',
      abilityId: 'test_ground',
      isAutoAttack: false,
      x: 0,
      z: 2.0,
      dirX: 0,
      dirZ: 1,
      speed: 25,
      maxRange: 20,
      radius: 0.4,
      heightLayer: 'ground',
      damage: 50,
      damageType: 'physical',
    });

    // Air projectile on the exact same line
    world.spawnProjectile({
      sourceId: 1,
      team: 'blue',
      abilityId: 'test_air',
      isAutoAttack: false,
      x: 0,
      z: 2.0,
      dirX: 0,
      dirZ: 1,
      speed: 25,
      maxRange: 20,
      radius: 0.4,
      heightLayer: 'air',
      damage: 50,
      damageType: 'physical',
    });

    let groundHitWall = false;
    let airHitWall = false;
    for (let i = 0; i < 20; i++) {
      const snap = world.step();
      for (const ev of snap.combatEvents) {
        if (ev.kind === 'projectileHit' && ev.hitWall) {
          if (ev.abilityId === 'test_ground') groundHitWall = true;
          if (ev.abilityId === 'test_air') airHitWall = true;
        }
      }
    }
    expect(groundHitWall).toBe(true);
    expect(airHitWall).toBe(false);
  });

  it('triggers Wall Slam bonus damage and stun when W knocks a dummy into the bridge parapet', () => {
    const world = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue');
    const dummy = world.getUnit(102); // at (-6, 0.5) on central bridge
    expect(dummy).toBeDefined();
    if (!dummy) return;

    const startHp = dummy.hp;
    // Place hero directly south of dummy facing north toward bridge parapet (z = -5.5).
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: -6, z: 3.0 } });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'w', targetX: -6, targetZ: -6.0 },
    });

    let wallSlamFired = false;
    for (let i = 0; i < 30; i++) {
      const snap = world.step();
      if (snap.combatEvents.some((e) => e.kind === 'wallSlam' && e.targetId === 102)) {
        wallSlamFired = true;
      }
    }

    expect(wallSlamFired).toBe(true);
    // Initial 75 + Wall Slam 120 = 195 raw physical * (100/130) = 150 dmg
    expect(dummy.hp).toBeCloseTo(startHp - (75 + 120) * computeMitigation(dummy.stats.armor), 1);
    expect(dummy.modifiers.hasFlag('stun')).toBe(true);
  });

  it('supports E delayed AOE, R cliff-crossing dash+shield+basic dispel, D strong cleanse, and orb-walking', () => {
    const world = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue');
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: -6, z: 2.5 } });
    world.step();

    // Test E delayed AOE detonating on dummy 102 (-6, 0.5)
    const dummy = world.getUnit(102);
    expect(dummy).toBeDefined();
    if (!dummy) return;
    const dummyHpBeforeE = dummy.hp;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'e', targetX: -6, targetZ: 0.5 },
    });
    let aoeDetonated = false;
    for (let i = 0; i < 35; i++) {
      const snap = world.step();
      if (snap.combatEvents.some((e) => e.kind === 'aoeDetonate')) {
        aoeDetonated = true;
      }
    }
    expect(aoeDetonated).toBe(true);
    expect(dummy.hp).toBeLessThan(dummyHpBeforeE);

    // Apply slow + stun on hero; R clears slow (basic) & adds shield & dashes across bridge parapet to north river!
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: 0, z: 2.0 },
    });
    world.step();
    world.applyModifierToUnit(1, SLOW_BOLT_DEBUFF, 102);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'r', targetX: 0, targetZ: -9.0 },
    });
    for (let i = 0; i < 20; i++) world.step();
    const hero = world.getPlayer();
    expect(hero.z).toBeLessThan(-6.5); // crossed parapet onto north shallow river
    expect(hero.modifiers.hasFlag('slow')).toBe(false);
    expect(hero.modifiers.getShieldTotal()).toBeGreaterThan(0);

    // Stun hero, then cast D (strong cleanse) to break stun and heal.
    hero.hp = 800;
    world.applyModifierToUnit(1, STUN_STARFALL_DEBUFF, 102);
    expect(hero.modifiers.hasFlag('stun')).toBe(true);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'd' },
    });
    world.step();
    expect(hero.modifiers.hasFlag('stun')).toBe(false);
    expect(hero.hp).toBeCloseTo(940, 1);

    // Orb-walking: moving during attack backswing cancels backswing immediately.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: -10, z: 0 },
    });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'attackUnit',
      payload: { targetId: 102 },
    });
    let sawBackswing = false;
    for (let i = 0; i < 20; i++) {
      world.step();
      if (hero.attackPhase === 'backswing') {
        sawBackswing = true;
        world.enqueueCommand({
          tick: world.tick,
          actorId: 0,
          kind: 'move',
          payload: { x: -16, z: 0 },
        });
        world.step();
        expect(hero.attackPhase).toBe('idle');
        break;
      }
    }
    expect(sawBackswing).toBe(true);
  });

  it('produces identical deterministic state hashes on replay of identical combat command sequences', () => {
    const run = (): number => {
      const w = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue', 123456);
      w.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: -24, z: 0 } });
      w.enqueueCommand({ tick: 1, actorId: 0, kind: 'attackUnit', payload: { targetId: 101 } });
      w.enqueueCommand({
        tick: 8,
        actorId: 0,
        kind: 'castAbility',
        payload: { slot: 'q', targetX: -18, targetZ: -2.8 },
      });
      w.enqueueCommand({
        tick: 25,
        actorId: 0,
        kind: 'castAbility',
        payload: { slot: 'w', targetX: -18, targetZ: -6 },
      });
      w.enqueueCommand({
        tick: 40,
        actorId: 0,
        kind: 'castAbility',
        payload: { slot: 'e', targetX: -6, targetZ: 0.5 },
      });
      for (let i = 0; i < 90; i++) w.step();
      return w.computeStateHash();
    };

    expect(run()).toBe(run());
  });
});
