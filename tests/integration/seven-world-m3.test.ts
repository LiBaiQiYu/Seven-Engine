import { SeededRandom } from '@ure/math';
import { describe, expect, it } from 'vitest';
import { AUGMENTS_CATALOG } from '../../apps/seven-world/src/data/augments-defs';
import type { AbilitySlot, HeroRole } from '../../apps/seven-world/src/data/combat-defs';
import { ARAM_5V5_MODE } from '../../apps/seven-world/src/data/game-mode';
import { HERO_ROSTER } from '../../apps/seven-world/src/data/heroes-defs';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { AugmentSystem, generateDraftOffer } from '../../apps/seven-world/src/sim/augment-system';
import { runHeadlessBatch } from '../../apps/seven-world/src/sim/batch-runner';
import { resolveDamage } from '../../apps/seven-world/src/sim/combat-resolver';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SIM_HZ, SimWorld } from '../../apps/seven-world/src/sim/sim-world';
import { ModifierContainer } from '../../apps/seven-world/src/sim/stats-and-modifiers';

describe('Seven World M3 — 6 heroes, 24 augments, 3v3/5v5 tactical AI & batch runner', () => {
  it('defines 6 differentiated prototype heroes across all 6 roles and executes every Q/W/E/R/D kit', () => {
    expect(HERO_ROSTER.length).toBe(6);
    const roles = new Set<HeroRole>(HERO_ROSTER.map((h) => h.role));
    expect(roles.size).toBe(6);

    const map = compileMap(ARENA_V1_BLUEPRINT);
    const slots: readonly AbilitySlot[] = ['q', 'w', 'e', 'r', 'd'];

    for (const heroDef of HERO_ROSTER) {
      expect(heroDef.abilities.length).toBe(5);
      const world = new SimWorld(map, 'blue', 1001, {
        matchLoop: true,
        aiHeroes: false,
        enableAugments: true,
        playerHeroId: heroDef.id,
      });
      world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 0, z: 0 } });
      world.step();

      for (const slot of slots) {
        world.enqueueCommand({
          tick: world.tick,
          actorId: 0,
          kind: 'castAbility',
          payload: { slot, targetX: 8, targetZ: 0 },
        });
        for (let i = 0; i < 8; i++) world.step();
      }
      const p = world.getPlayer();
      expect(Number.isFinite(p.x) && Number.isFinite(p.z)).toBe(true);
      expect(map.isWalkable(p.x, p.z)).toBe(true);
    }
  });

  it('implements 24 tag-driven augments across Tiers I/II/III with Draft-3 weighting, reroll, ICD & anti-recursion', () => {
    expect(AUGMENTS_CATALOG.length).toBe(24);
    expect(AUGMENTS_CATALOG.filter((a) => a.tier === 1).length).toBe(8);
    expect(AUGMENTS_CATALOG.filter((a) => a.tier === 2).length).toBe(8);
    expect(AUGMENTS_CATALOG.filter((a) => a.tier === 3).length).toBe(8);

    const rng = new SeededRandom(4242);
    const bruiser = HERO_ROSTER.find((h) => h.id === 'hero_bruiser');
    expect(bruiser).toBeDefined();
    if (!bruiser) return;

    const offer = generateDraftOffer(bruiser.mechanicTags, new Set(), 2, 1, rng);
    expect(offer.options.length).toBe(3);
    expect(offer.matchedIds.length).toBeGreaterThanOrEqual(2);

    const augSys = new AugmentSystem();
    const first = augSys.checkLevelMilestones(1, 3, bruiser.mechanicTags, rng);
    expect(first).not.toBeNull();
    if (!first) return;
    const rerolled = augSys.rerollAugment(1, bruiser.mechanicTags, rng);
    expect(rerolled).not.toBeNull();
    expect(rerolled?.rerollsRemaining).toBe(0);
    // Second reroll must fail (1 reroll per match).
    expect(augSys.rerollAugment(1, bruiser.mechanicTags, rng)).toBeNull();

    const pickedId = rerolled?.options[0]?.id ?? '';
    expect(augSys.pickAugment(1, pickedId)).toBe(true);
    expect(augSys.getSelectedIds(1)).toContain(pickedId);

    // ICD prevents double-proc within cooldown window.
    const st = augSys.ensureUnit(1);
    st.selectedIds.length = 0;
    st.selectedIds.push('aug_t1_keen_edge');
    let procs = 0;
    const cb = {
      onDerivedDamage: () => {
        procs++;
      },
      onSelfShield: () => undefined,
      onSelfHeal: () => undefined,
      onCooldownRefund: () => undefined,
    };
    augSys.dispatchHook('onDamageDealt', 1, 10.0, 0.8, cb);
    augSys.dispatchHook('onDamageDealt', 1, 10.5, 0.8, cb);
    augSys.dispatchHook('onDamageDealt', 1, 13.0, 0.8, cb);
    expect(procs).toBe(2);

    // Anti-recursion guard: isDerivedAugment === true must NOT invoke onPostDamageHook.
    let hookCalled = false;
    const dummyTarget = {
      id: 2,
      alive: true,
      x: 0,
      y: 0,
      z: 0,
      hp: 500,
      stats: bruiser.baseStats,
      modifiers: new ModifierContainer(),
    };
    resolveDamage(
      {
        sourceUnitId: 1,
        targetUnitId: 2,
        abilityOrItemId: 'aug_t1_keen_edge',
        damageType: 'true',
        rawAmount: 50,
        sourceFlags: { isAutoAttack: false, isDot: false, isDerivedAugment: true },
      },
      null,
      dummyTarget,
      rng,
      [],
      {
        tick: 1,
        onPostDamageHook: () => {
          hookCalled = true;
        },
      },
    );
    expect(hookCalled).toBe(false);
  });

  it('spawns 3v3 and 5v5 tactical AI teams, runs deterministically, and picks augments/items', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const w3 = new SimWorld(map, 'blue', 2026, {
      matchLoop: true,
      aiHeroes: true,
      aiAllHeroes: true,
      enableAugments: true,
    });
    expect(w3.getSnapshot().units.filter((u) => u.isHero).length).toBe(6);

    for (let i = 0; i < 15 * SIM_HZ; i++) w3.step();
    const s3 = w3.getSnapshot();
    const heroes3 = s3.units.filter((u) => u.isHero);
    expect(heroes3.length).toBe(6);
    for (const h of heroes3) {
      expect(Number.isFinite(h.x) && Number.isFinite(h.z)).toBe(true);
      expect(map.isWalkable(h.x, h.z)).toBe(true);
      expect(h.augmentIds.length).toBeGreaterThanOrEqual(1);
    }

    // 5v5 mode spawns 10 heroes.
    const w5 = new SimWorld(map, 'blue', 2026, {
      matchLoop: true,
      mode: ARAM_5V5_MODE,
      aiHeroes: true,
      enableAugments: true,
    });
    expect(w5.getSnapshot().units.filter((u) => u.isHero).length).toBe(10);

    // Deterministic replay check.
    const run = (): number => {
      const w = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue', 55555, {
        matchLoop: true,
        aiHeroes: true,
        aiAllHeroes: true,
        enableAugments: true,
      });
      for (let i = 0; i < 180; i++) w.step();
      return w.computeStateHash();
    };
    expect(run()).toBe(run());
  });

  it('runs headless batch AI matches and produces valid tuning metrics', () => {
    const report = runHeadlessBatch({
      matches: 3,
      teamSize: 3,
      maxMatchSec: 60,
      baseSeed: 9001,
    });
    expect(report.matchesCompleted).toBe(3);
    expect(report.avgDurationSec).toBeGreaterThan(0);
    expect(Object.keys(report.heroStats).length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(report.augmentStats).length).toBeGreaterThanOrEqual(1);
  });

  it('locks onto the enemy closest to the clicked point during Dota 2 Smart Attack-Move', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 31415, { matchLoop: false });
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 0, z: 0 } });
    world.step();

    // Dummy 102 is at (-6, 0.5) [closer to hero], Dummy 103 is at (-28, 3.5) [farther from hero].
    // Smart Attack-Move near (-27, 3.2) must lock directly onto Dummy 103.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'attackMove',
      payload: { x: -27, z: 3.2 },
    });
    const snap = world.step();
    expect(snap.playerAttackTargetId).toBe(103);
  });

  it('hides enemy heroes inside brush until an ally enters the brush or reveals them', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const brush = map.blueprint.brushPolygons[0];
    expect(brush).toBeDefined();
    if (!brush) return;
    const bx = brush.polygon.reduce((s, p) => s + p[0], 0) / brush.polygon.length;
    const bz = brush.polygon.reduce((s, p) => s + p[1], 0) / brush.polygon.length;

    const world = new SimWorld(map, 'blue', 7777, {
      matchLoop: true,
      aiHeroes: true,
      enableAugments: false,
    });
    const enemy = world.getAllUnits().find((u) => u.isHero && u.team === 'red');
    expect(enemy).toBeDefined();
    if (!enemy) return;

    // Place player outside the brush (12m away) and enemy deep inside the brush.
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: bx - 12, z: bz } });
    world.step();
    enemy.x = bx;
    enemy.z = bz;
    enemy.y = map.getHeightAt(bx, bz);
    enemy.waypoints = [];
    // Clear any other blue heroes far away at fountain so only player proximity counts.
    for (const u of world.getAllUnits()) {
      if (u.isHero && u.team === 'blue' && !u.isPlayer) {
        u.x = -137;
        u.z = 0;
        u.waypoints = [];
      }
    }

    const hiddenSnap = world.getSnapshot().units.find((u) => u.id === enemy.id);
    expect(hiddenSnap?.visibleToActiveTeam).toBe(false);

    // Reveal modifier exposes enemy inside the brush immediately.
    world.applyModifierToUnit(
      enemy.id,
      {
        id: 'test_reveal',
        label: '显形',
        polarity: 'debuff',
        dispelTier: 'basic',
        stackRule: 'refresh',
        maxStacks: 1,
        durationSec: 2.0,
        statusFlags: ['revealed'],
      },
      1,
    );
    const revealedSnap = world.getSnapshot().units.find((u) => u.id === enemy.id);
    expect(revealedSnap?.visibleToActiveTeam).toBe(true);
  });

  it('supports 14 tactical items including Stasis Hourglass, Blink Dagger lockout, Mortal Fang grievous & Starlight Scanner', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 8888, {
      matchLoop: true,
      aiHeroes: true,
      enableAugments: false,
    });
    const hero = world.getPlayer();
    const enemy = world.getAllUnits().find((u) => u.isHero && u.team === 'red');
    expect(enemy).toBeDefined();
    if (!enemy) return;

    world.economy.gold = 9000;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_stasis_hourglass' },
    });
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_blink_dagger' },
    });
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_mortal_fang' },
    });
    world.step();
    expect(world.economy.slots.length).toBe(3);
    expect(world.economy.hasGrievousOnHit()).toBe(true);

    // Activate Stasis Hourglass (active slot 0) -> blocks damage & sets inStasis.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'useItem',
      payload: { activeIndex: 0 },
    });
    world.step();
    expect(hero.modifiers.hasFlag('stasis')).toBe(true);
    expect(world.getSnapshot().units.find((u) => u.id === hero.id)?.inStasis).toBe(true);

    // Enemy hero damaging player puts Blink Dagger on 3.0s damage lockout.
    hero.modifiers.clearAll();
    const blinkSlot = world.economy.slots.find((s) => s.item.id === 'item_blink_dagger');
    expect(blinkSlot?.cooldownRemaining).toBe(0);
    world.economy.notifyHeroDamageTaken();
    expect(blinkSlot?.cooldownRemaining).toBeGreaterThanOrEqual(2.9);

    // Starlight Scanner reveals enemy hidden inside brush at long range.
    const brush = map.blueprint.brushPolygons[0];
    if (!brush) return;
    const bx = brush.polygon.reduce((s, p) => s + p[0], 0) / brush.polygon.length;
    const bz = brush.polygon.reduce((s, p) => s + p[1], 0) / brush.polygon.length;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'sellItem',
      payload: { slotIndex: 0 },
    });
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_starlight_scanner' },
    });
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: bx - 16, z: bz },
    });
    world.step();
    enemy.x = bx;
    enemy.z = bz;
    enemy.y = map.getHeightAt(bx, bz);
    enemy.waypoints = [];
    for (const u of world.getAllUnits()) {
      if (u.isHero && u.team === 'blue' && !u.isPlayer) {
        u.x = -137;
        u.z = 0;
        u.waypoints = [];
      }
    }
    expect(world.getSnapshot().units.find((u) => u.id === enemy.id)?.visibleToActiveTeam).toBe(
      false,
    );
    // activeIndex 1 is starlight scanner (slot 0 is blink dagger after selling stasis).
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'useItem',
      payload: { activeIndex: 1, targetX: bx, targetZ: bz },
    });
    world.step();
    expect(world.getSnapshot().units.find((u) => u.id === enemy.id)?.visibleToActiveTeam).toBe(
      true,
    );
  });

  it('enforces brush firing exposure (1.5s), tower consecutive hero heat-up, and super minion spawning', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 9999, {
      matchLoop: true,
      aiHeroes: true,
      enableAugments: false,
    });
    const hero = world.getPlayer();
    const brush = map.blueprint.brushPolygons[0];
    expect(brush).toBeDefined();
    if (!brush) return;
    const bx = brush.polygon.reduce((s, p) => s + p[0], 0) / brush.polygon.length;
    const bz = brush.polygon.reduce((s, p) => s + p[1], 0) / brush.polygon.length;

    // Hero standing in brush starts stealthed; casting Q exposes for 1.5s.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: bx, z: bz },
    });
    world.step();
    expect(world.getSnapshot().units.find((u) => u.id === hero.id)?.inBrushStealth).toBe(true);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: bx + 8, targetZ: bz },
    });
    for (let i = 0; i < 6; i++) world.step();
    expect(hero.modifiers.hasFlag('revealed')).toBe(true);
    expect(world.getSnapshot().units.find((u) => u.id === hero.id)?.inBrushStealth).toBe(false);

    // Tower consecutive hero-hit heat-up ramps damage (+25%/stack up to 3 stacks).
    const tower = world.structures.getState('red_outer_1');
    expect(tower).toBeDefined();
    if (!tower) return;
    hero.x = tower.def.x - 4;
    hero.z = 0;
    tower.targetUnitId = hero.id;
    const damages: number[] = [];
    const byId = new Map([[hero.id, hero]]);
    for (let shotIdx = 0; shotIdx < 4; shotIdx++) {
      tower.attackTimer = 0;
      const shots = world.structures.tick(0.05, [hero], byId);
      if (shots[0]) damages.push(shots[0].damage);
    }
    expect(damages.length).toBe(4);
    expect(damages[1] ?? 0).toBeGreaterThan(damages[0] ?? 0);
    expect(damages[2] ?? 0).toBeGreaterThan(damages[1] ?? 0);
    expect(damages[3] ?? 0).toBeGreaterThan(damages[2] ?? 0);

    // Destroying red_crystal spawns blue super minions in the next wave.
    const redCrystal = world.structures.getState('red_crystal');
    if (redCrystal) redCrystal.alive = false;
    for (let i = 0; i < Math.ceil(4.5 * SIM_HZ); i++) world.step();
    const superMinions = world
      .getAllUnits()
      .filter((u) => u.team === 'blue' && u.archetype.id === 'minion_super');
    expect(superMinions.length).toBeGreaterThanOrEqual(1);
  });
});
