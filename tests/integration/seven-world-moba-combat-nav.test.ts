import { describe, expect, it } from 'vitest';
import type { AbilityDef } from '../../apps/seven-world/src/data/combat-defs';
import { STUN_STARFALL_DEBUFF } from '../../apps/seven-world/src/data/combat-defs';
import { ARAM_5V5_MODE } from '../../apps/seven-world/src/data/game-mode';
import { HEROES_BY_ID, HERO_ROSTER } from '../../apps/seven-world/src/data/heroes-defs';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import {
  deriveAbilityTargetingSpec,
  evaluateAbilityPreview,
  isUnitHitByCone,
  resolveAbilityAim,
} from '../../apps/seven-world/src/sim/ability-spatial';
import {
  getEffectiveAttackTimings,
  getUnitAttackRangeToStructure,
  getUnitAttackRangeToUnit,
} from '../../apps/seven-world/src/sim/attack-targeting';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SIM_HZ, SimWorld } from '../../apps/seven-world/src/sim/sim-world';

describe('Seven World MOBA Core — Indicators, Attack FSM, Building Projectiles & Navigation', () => {
  it('unifies ability indicators with exact simulation rules across self, wall-blocked line, dash, compound, cone, and ally-target skills', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);

    // 1. Self-centered zones stay strictly anchored on caster even when cursor is far away.
    const bruiser = HEROES_BY_ID.get('hero_bruiser');
    const assassin = HEROES_BY_ID.get('hero_assassin');
    const controller = HEROES_BY_ID.get('hero_controller');
    const vanguard = HEROES_BY_ID.get('hero_vanguard');
    const enchanter = HEROES_BY_ID.get('hero_enchanter');
    expect(bruiser && assassin && controller && vanguard && enchanter).toBeTruthy();
    if (!bruiser || !assassin || !controller || !vanguard || !enchanter) return;

    const bruW = bruiser.abilities.find((a) => a.slot === 'w') as AbilityDef;
    const bruWSpec = deriveAbilityTargetingSpec(bruW);
    expect(bruWSpec.selfCentered).toBe(true);
    const bruWAim = resolveAbilityAim(map, -20, 0, 0, bruWSpec, 45, 25);
    expect(bruWAim.aoeCenterX).toBeCloseTo(-20, 4);
    expect(bruWAim.aoeCenterZ).toBeCloseTo(0, 4);

    // 2. Ground projectile preview stops at the bridge parapet identically to actual projectile hitWall.
    const vanQ = vanguard.abilities.find((a) => a.slot === 'q') as AbilityDef;
    const vanQSpec = deriveAbilityTargetingSpec(vanQ);
    expect(vanQSpec.blocksOnWall).toBe(true);
    const vanQAim = resolveAbilityAim(map, 0, 2.0, 0, vanQSpec, 0, 18.0);
    expect(vanQAim.hitWall).toBe(true);
    expect(vanQAim.endZ).toBeGreaterThan(4.4);
    expect(vanQAim.endZ).toBeLessThan(6.5);

    const world = new SimWorld(map, 'blue', 101, {
      matchLoop: false,
      playerHeroId: 'hero_vanguard',
    });
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 0, z: 2.0 } });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: 0, targetZ: 18.0 },
    });
    let hitWallZ: number | null = null;
    for (let i = 0; i < 20; i++) {
      const snap = world.step();
      const ev = snap.combatEvents.find((e) => e.kind === 'projectileHit' && e.hitWall);
      if (ev && ev.kind === 'projectileHit') {
        hitWallZ = ev.z;
        break;
      }
    }
    expect(hitWallZ).not.toBeNull();
    expect(Math.abs((hitWallZ ?? 0) - vanQAim.endZ)).toBeLessThanOrEqual(1.1);

    // 3. Non-cliff dash (bruiser E) stops at parapet; cliff-crossing dash (vanguard R) crosses parapet accurately.
    const bruE = bruiser.abilities.find((a) => a.slot === 'e') as AbilityDef;
    const vanR = vanguard.abilities.find((a) => a.slot === 'r') as AbilityDef;
    const bruEAim = resolveAbilityAim(map, 0, 2.0, 0, deriveAbilityTargetingSpec(bruE), 0, -10.0);
    const vanRAim = resolveAbilityAim(map, 0, 2.0, 0, deriveAbilityTargetingSpec(vanR), 0, -10.0);
    expect(bruEAim.hitWall).toBe(true);
    expect(bruEAim.endZ).toBeGreaterThan(-5.5);
    expect(bruEAim.endZ).toBeLessThan(0);
    expect(vanRAim.hitWall).toBe(false);
    expect(vanRAim.endZ).toBeLessThan(-6.5);

    const wDash = new SimWorld(map, 'blue', 102, {
      matchLoop: false,
      playerHeroId: 'hero_vanguard',
    });
    wDash.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 0, z: 2.0 } });
    wDash.step();
    wDash.enqueueCommand({
      tick: wDash.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'r', targetX: 0, targetZ: -10.0 },
    });
    for (let i = 0; i < 20; i++) wDash.step();
    expect(Math.abs(wDash.getPlayer().z - vanRAim.endZ)).toBeLessThanOrEqual(0.05);

    // 4. Compound abilities expose primary damage/control radius + secondary reveal/AOE radius.
    const conRSpec = deriveAbilityTargetingSpec(
      controller.abilities.find((a) => a.slot === 'r') as AbilityDef,
    );
    expect(conRSpec.kind).toBe('circle');
    expect(conRSpec.radius).toBeCloseTo(5.2, 2);
    expect(conRSpec.secondaryRadius).toBeCloseTo(10, 2);

    const assWSpec = deriveAbilityTargetingSpec(
      assassin.abilities.find((a) => a.slot === 'w') as AbilityDef,
    );
    expect(assWSpec.kind).toBe('dash');
    expect(assWSpec.secondaryRadius).toBeCloseTo(3.2, 2);

    // 5. Cone hit-test matches exact range and angle.
    expect(isUnitHitByCone(0, 0, 0, 1, 8, Math.PI / 6, 0, 6, 0.5)).toBe(true);
    expect(isUnitHitByCone(0, 0, 0, 1, 8, Math.PI / 6, 6, 2, 0.5)).toBe(false);
    expect(isUnitHitByCone(0, 0, 0, 1, 8, Math.PI / 6, 0, 10, 0.5)).toBe(false);

    // 6. Ally unit-target spells validate target validity & apply to explicit targetId.
    const encW = enchanter.abilities.find((a) => a.slot === 'w') as AbilityDef;
    const encWSpec = deriveAbilityTargetingSpec(encW);
    expect(encWSpec.kind).toBe('unit-target');
    expect(encWSpec.targetFilter).toBe('ally-hero');
    const badPrev = evaluateAbilityPreview(
      map,
      { x: 0, z: 0, yaw: 0, team: 'blue' },
      encWSpec,
      0,
      false,
      4,
      0,
      null,
    );
    expect(badPrev.validity).toBe('invalid-target');

    const wEnc = new SimWorld(map, 'blue', 103, {
      matchLoop: true,
      aiHeroes: true,
      playerHeroId: 'hero_enchanter',
    });
    const ally = wEnc.getAllUnits().find((u) => u.isHero && u.team === 'blue' && !u.isPlayer);
    expect(ally).toBeDefined();
    if (ally) {
      ally.x = wEnc.getPlayer().x + 4;
      ally.z = 0;
      const beforeShield = ally.modifiers.getShieldTotal();
      wEnc.enqueueCommand({
        tick: wEnc.tick,
        actorId: 0,
        kind: 'castAbility',
        payload: { slot: 'w', targetX: ally.x, targetZ: ally.z, targetId: ally.id },
      });
      wEnc.step();
      expect(ally.modifiers.getShieldTotal()).toBeGreaterThan(beforeShield);
    }

    // 7. Stunning during cast-point windup interrupts castState without consuming cooldown.
    const wInt = new SimWorld(map, 'blue', 104, {
      matchLoop: false,
      playerHeroId: 'hero_controller',
    });
    wInt.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: -10, z: 0 } });
    wInt.step();
    wInt.enqueueCommand({
      tick: wInt.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: 0, targetZ: 0 },
    });
    wInt.step();
    expect(wInt.getPlayer().castState).not.toBeNull();
    wInt.applyModifierToUnit(1, STUN_STARFALL_DEBUFF, 102);
    wInt.step();
    expect(wInt.getPlayer().castState).toBeNull();
    expect(wInt.getPlayer().abilityCooldowns.get('q') ?? 0).toBe(0);
  });

  it('scales attack windup/backswing with attack speed, supports attack-cancel & orb-walk, and enforces minion windup before firing', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 201, {
      matchLoop: false,
      playerHeroId: 'hero_marksman',
    });
    const hero = world.getPlayer();
    const baseTimings = getEffectiveAttackTimings(hero);

    hero.modifiers.applyModifier(
      {
        id: 'test_as_boost',
        label: '攻速',
        polarity: 'buff',
        dispelTier: 'basic',
        stackRule: 'refresh',
        maxStacks: 1,
        durationSec: 5,
        statMods: [{ stat: 'attackSpeed', op: 'mul', value: 0.8 }],
      },
      1,
      0,
      0,
    );
    world.step();
    const fastTimings = getEffectiveAttackTimings(hero);
    expect(fastTimings.intervalSec).toBeLessThan(baseTimings.intervalSec);
    expect(fastTimings.windupSec).toBeLessThan(baseTimings.windupSec);

    // Move during windup cancels windup AND refunds cooldown (no shot fired).
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: -12, z: 0 },
    });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'attackUnit',
      payload: { targetId: 102 },
    });
    world.step();
    expect(hero.attackPhase).toBe('windup');
    world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'move', payload: { x: -18, z: 0 } });
    world.step();
    expect(hero.attackPhase).toBe('idle');
    expect(hero.attackCooldown).toBe(0);
    expect(world.projectileSystem.active.length).toBe(0);

    // Minion windup strictly precedes damage/projectile launch.
    const wMin = new SimWorld(map, 'blue', 202, { matchLoop: true, aiHeroes: false });
    const bMin = wMin.spawnMinion('blue', 'ranged', -20, 0);
    const rMin = wMin.spawnMinion('red', 'melee', -16, 0);
    const rHpStart = rMin.hp;
    let sawWindupBeforeDamage = false;
    let sawDamageAfter = false;
    for (let i = 0; i < 40; i++) {
      wMin.step();
      if (
        bMin.attackPhase === 'windup' &&
        rMin.hp === rHpStart &&
        wMin.projectileSystem.active.length === 0
      ) {
        sawWindupBeforeDamage = true;
      }
      if (rMin.hp < rHpStart) {
        sawDamageAfter = true;
        break;
      }
    }
    expect(sawWindupBeforeDamage).toBe(true);
    expect(sawDamageAfter).toBe(true);
  });

  it('spawns ballistic projectiles for ranged heroes, ranged minions, and siege cannons attacking structures, and dissipates safely if tower falls mid-flight', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 301, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_marksman',
    });
    const st = world.structures.getState('red_outer_1');
    expect(st).toBeDefined();
    if (!st) return;

    const hp0 = st.hp;
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 26, z: 0 } });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'attackStructure',
      payload: { structureId: 'red_outer_1' },
    });

    // Launch projectile: on launch tick, HP MUST still equal hp0 (NOT instant hitscan!).
    let sawLaunchWithNoDamage = false;
    let sawStructureHit = false;
    for (let i = 0; i < 30; i++) {
      const snap = world.step();
      const proj = snap.projectiles.find((p) => p.targetStructureId === 'red_outer_1');
      if (proj && st.hp === hp0) {
        sawLaunchWithNoDamage = true;
      }
      if (
        snap.combatEvents.some(
          (e) => e.kind === 'structureHit' && e.structureId === 'red_outer_1' && e.isRanged,
        )
      ) {
        sawStructureHit = true;
        break;
      }
    }
    expect(sawLaunchWithNoDamage).toBe(true);
    expect(sawStructureHit).toBe(true);
    expect(st.hp).toBeLessThan(hp0);

    // Siege cannon launches 'siege-shell' projectile against structure.
    const siegeWorld = new SimWorld(map, 'blue', 302, { matchLoop: true, aiHeroes: false });
    siegeWorld.spawnMinion('blue', 'siege', 28, 1.0);
    let sawSiegeShell = false;
    let sawMidFlightDestroySafe = false;
    for (let i = 0; i < 30; i++) {
      const snap = siegeWorld.step();
      const shell = snap.projectiles.find(
        (p) => p.kind === 'siege-shell' && p.targetStructureId === 'red_outer_1',
      );
      if (shell) {
        sawSiegeShell = true;
        // Destroy tower while shell is still in flight -> must dissipate cleanly without error.
        const redT1 = siegeWorld.structures.getState('red_outer_1');
        if (redT1) {
          redT1.alive = false;
          redT1.hp = 0;
          siegeWorld.step();
          sawMidFlightDestroySafe = true;
        }
        break;
      }
    }
    expect(sawSiegeShell).toBe(true);
    expect(sawMidFlightDestroySafe).toBe(true);
  });

  it('fans multiple melee attackers around distinct walkable tower slots, dynamically repaths chasing moving targets, crosses narrow bridge cleanly, and replays deterministically', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);

    // 1. Multiple melee units attacking the same tower spread around distinct perimeter slots.
    const siegeWorld = new SimWorld(map, 'blue', 401, { matchLoop: true, aiHeroes: false });
    const attackers = [
      siegeWorld.spawnMinion('blue', 'melee', 26, -2.0),
      siegeWorld.spawnMinion('blue', 'melee', 26, -1.0),
      siegeWorld.spawnMinion('blue', 'melee', 26, 0.0),
      siegeWorld.spawnMinion('blue', 'melee', 26, 1.0),
      siegeWorld.spawnMinion('blue', 'melee', 26, 2.0),
      siegeWorld.spawnMinion('blue', 'super', 24, 0.0),
    ];
    for (let i = 0; i < 90; i++) siegeWorld.step();

    let unwalkable = 0;
    let severeOverlaps = 0;
    const bearings = new Set<number>();
    const st = siegeWorld.structures.getState('red_outer_1');
    expect(st).toBeDefined();
    for (let i = 0; i < attackers.length; i++) {
      const a = attackers[i];
      if (!a || !a.alive) continue;
      if (!map.isWalkable(a.x, a.z)) unwalkable++;
      if (st) {
        const d = Math.hypot(a.x - st.def.x, a.z - st.def.z);
        expect(d).toBeLessThanOrEqual(getUnitAttackRangeToStructure(a, st.def) + 2.0);
        bearings.add(Math.round((Math.atan2(a.z - st.def.z, a.x - st.def.x) * 4) / Math.PI));
      }
      for (let j = i + 1; j < attackers.length; j++) {
        const b = attackers[j];
        if (!b || !b.alive) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) < (a.radius + b.radius) * 0.65) severeOverlaps++;
      }
    }
    expect(unwalkable).toBe(0);
    expect(bearings.size).toBeGreaterThanOrEqual(2);
    expect(severeOverlaps).toBeLessThanOrEqual(1);

    // 2. Dynamic repath while chasing a moving enemy hero intercepts target without running to stale coords.
    const chaseWorld = new SimWorld(map, 'blue', 402, {
      matchLoop: true,
      aiHeroes: true,
      playerHeroId: 'hero_bruiser',
    });
    const enemy = chaseWorld.getAllUnits().find((u) => u.isHero && u.team === 'red');
    expect(enemy).toBeDefined();
    if (enemy) {
      chaseWorld.enqueueCommand({
        tick: 0,
        actorId: 0,
        kind: 'teleport',
        payload: { x: -24, z: 0 },
      });
      chaseWorld.step();
      enemy.x = -12;
      enemy.z = 0;
      chaseWorld.enqueueCommand({
        tick: chaseWorld.tick,
        actorId: 0,
        kind: 'attackUnit',
        payload: { targetId: enemy.id },
      });
      // Move enemy steadily north while bruiser chases.
      for (let i = 0; i < 40; i++) {
        if (enemy.alive) {
          enemy.x = -12;
          enemy.z = Math.min(8, i * 0.2);
          enemy.waypoints = [];
        }
        chaseWorld.step();
      }
      const distAfter = Math.hypot(
        chaseWorld.getPlayer().x - enemy.x,
        chaseWorld.getPlayer().z - enemy.z,
      );
      expect(distAfter).toBeLessThan(getUnitAttackRangeToUnit(chaseWorld.getPlayer(), enemy) + 5.0);
    }

    // 3. Narrow central bridge crossing with 16+ opposing units: zero void fall-offs, zero NaN.
    const bridgeWorld = new SimWorld(map, 'blue', 403, {
      matchLoop: true,
      mode: ARAM_5V5_MODE,
      aiHeroes: false,
    });
    for (let i = 0; i < 8; i++) {
      const z = ((i % 4) - 1.5) * 1.4;
      bridgeWorld.spawnMinion('blue', 'melee', -14 - Math.floor(i / 4) * 1.5, z);
      bridgeWorld.spawnMinion('red', 'melee', 14 + Math.floor(i / 4) * 1.5, z);
    }
    for (let i = 0; i < 5 * SIM_HZ; i++) bridgeWorld.step();
    for (const u of bridgeWorld.getAllUnits()) {
      if (!u.alive) continue;
      expect(Number.isFinite(u.x) && Number.isFinite(u.z)).toBe(true);
      expect(map.isWalkable(u.x, u.z)).toBe(true);
    }

    // 4. Deterministic replay hash across identical runs.
    const runReplay = (): number => {
      const w = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue', 777123, {
        matchLoop: true,
        aiHeroes: true,
        aiAllHeroes: true,
        enableAugments: true,
      });
      for (let i = 0; i < 150; i++) w.step();
      return w.computeStateHash();
    };
    expect(runReplay()).toBe(runReplay());
  });

  it('reduces night vision for most heroes while keeping nocturnal heroes sharp and updating standing vision automatically', () => {
    const sharplyReduced = HERO_ROSTER.filter((h) => {
      const dayR = h.dayVisionRadius ?? 20;
      const nightR = h.nightVisionRadius ?? 11.5;
      return nightR <= dayR * 0.65;
    });
    expect(sharplyReduced.length).toBeGreaterThanOrEqual(5);
    const assassinDef = HEROES_BY_ID.get('hero_assassin');
    expect((assassinDef?.nightVisionRadius ?? 0) >= 18).toBe(true);

    const map = compileMap(ARENA_V1_BLUEPRINT);
    const marksmanWorld = new SimWorld(map, 'blue', 501, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_marksman',
    });
    marksmanWorld.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'teleport',
      payload: { x: 0, z: 0 },
    });
    marksmanWorld.step();
    const daySnap = marksmanWorld.getSnapshot();
    expect(daySnap.heroVisionRadius).toBeCloseTo(21.0, 2);
    expect(daySnap.isNightVision).toBe(false);
    expect(map.viewshed.isVisible(15, 0, 0.25)).toBe(true);

    marksmanWorld.enqueueCommand({
      tick: marksmanWorld.tick,
      actorId: 0,
      kind: 'setDayNightMode',
      payload: { mode: 'night' },
    });
    const nightSnap = marksmanWorld.step();
    expect(nightSnap.heroVisionRadius).toBeCloseTo(11.5, 2);
    expect(nightSnap.isNightVision).toBe(true);
    expect(map.viewshed.isVisible(15, 0, 0.25)).toBe(false);

    // Assassin keeps nocturnal sight over 15m even at night.
    const assassinMap = compileMap(ARENA_V1_BLUEPRINT);
    const assassinWorld = new SimWorld(assassinMap, 'blue', 502, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_assassin',
    });
    assassinWorld.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'teleport',
      payload: { x: 0, z: 0 },
    });
    assassinWorld.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'setDayNightMode',
      payload: { mode: 'night' },
    });
    const aSnap = assassinWorld.step();
    expect(aSnap.heroVisionRadius).toBeCloseTo(19.0, 2);
    expect(aSnap.isNightVision).toBe(true);
    expect(assassinMap.viewshed.isVisible(15, 0, 0.25)).toBe(true);

    // Standing completely still across automatic dusk transition updates visionVersion & shrinks sight.
    const autoMap = compileMap(ARENA_V1_BLUEPRINT);
    const autoWorld = new SimWorld(autoMap, 'blue', 503, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_vanguard',
    });
    autoWorld.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 0, z: 0 } });
    autoWorld.step();
    const startSnap = autoWorld.getSnapshot();
    const startVisVer = startSnap.visionVersion;
    const startRadius = startSnap.heroVisionRadius;
    // Advance past dusk start (270s) into dusk/night while stationary (275s -> wait 2s step? jump ~290s isn't exposed, advance fast ~290*30=8700 ticks).
    for (let i = 0; i < 290 * SIM_HZ; i++) autoWorld.step();
    const duskSnap = autoWorld.getSnapshot();
    expect(duskSnap.visionVersion).toBeGreaterThan(startVisVer);
    expect(duskSnap.heroVisionRadius).toBeLessThan(startRadius - 1.5);
  });

  it('enforces LoL Hextech ARAM structure order (both twin towers before nexus) and zero crystal attack capability', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 601, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_vanguard',
    });

    const chain = ['red_outer_1', 'red_outer_2', 'red_inner_1', 'red_crystal'] as const;
    for (let i = 0; i < chain.length; i++) {
      const id = chain[i] as string;
      expect(world.isStructureVulnerable(id)).toBe(true);
      expect(world.isStructureVulnerable('red_nexus')).toBe(false);
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'toggleStructure',
        payload: { id },
      });
      world.step();
    }

    // Both twin base towers unlock after crystal falls, nexus remains locked.
    expect(world.isStructureVulnerable('red_base_1')).toBe(true);
    expect(world.isStructureVulnerable('red_base_2')).toBe(true);
    expect(world.isStructureVulnerable('red_nexus')).toBe(false);
    expect(world.structures.applyDamage('red_nexus', 500, []).applied).toBe(0);

    // Destroy ONLY red_base_1 -> nexus must STILL be locked and immune to damage.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'red_base_1' },
    });
    world.step();
    expect(world.isStructureVulnerable('red_nexus')).toBe(false);
    expect(world.structures.applyDamage('red_nexus', 500, []).applied).toBe(0);

    // Destroy red_base_2 as well -> nexus unlocks!
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'red_base_2' },
    });
    world.step();
    expect(world.isStructureVulnerable('red_nexus')).toBe(true);

    // Verify neither crystal nor nexus ever attacks an enemy hero standing 3m away for 5s (150 ticks).
    const peacefulMap = compileMap(ARENA_V1_BLUEPRINT);
    const peacefulWorld = new SimWorld(peacefulMap, 'blue', 602, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_vanguard',
    });
    const hero = peacefulWorld.getPlayer();
    const redCrystal = peacefulWorld.structures.getState('red_crystal');
    const redNexus = peacefulWorld.structures.getState('red_nexus');
    expect(redCrystal && redNexus).toBeTruthy();
    if (!redCrystal || !redNexus) return;
    expect(redCrystal.def.attackRange).toBe(0);
    expect(redCrystal.attackDamage).toBe(0);
    expect(redNexus.def.attackRange).toBe(0);
    expect(redNexus.attackDamage).toBe(0);

    const byId = new Map([[hero.id, hero]]);
    hero.x = redCrystal.def.x - 3;
    hero.z = 0;
    for (let i = 0; i < 150; i++) {
      const shots = peacefulWorld.structures.tick(1 / SIM_HZ, [hero], byId);
      expect(
        shots.filter((s) => s.structureId === 'red_crystal' || s.structureId === 'red_nexus')
          .length,
      ).toBe(0);
      expect(redCrystal.targetUnitId).toBeNull();
      expect(redNexus.targetUnitId).toBeNull();
    }
    hero.x = redNexus.def.x - 3;
    for (let i = 0; i < 150; i++) {
      const shots = peacefulWorld.structures.tick(1 / SIM_HZ, [hero], byId);
      expect(
        shots.filter((s) => s.structureId === 'red_crystal' || s.structureId === 'red_nexus')
          .length,
      ).toBe(0);
      expect(redCrystal.targetUnitId).toBeNull();
      expect(redNexus.targetUnitId).toBeNull();
    }
  });
});
