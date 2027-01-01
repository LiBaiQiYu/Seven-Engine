import { describe, expect, it } from 'vitest';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import {
  BACKDOOR_DAMAGE_MULTIPLIER,
  StructureSystem,
} from '../../apps/seven-world/src/sim/structure-system';
import {
  RUNE_FIRST_SPAWN_SEC,
  RUNE_PICKUP_RANGE,
} from '../../apps/seven-world/src/sim/objective-system';
import { SIM_HZ, SimWorld } from '../../apps/seven-world/src/sim/sim-world';
import { computeMitigation } from '../../apps/seven-world/src/sim/stats-and-modifiers';

describe('Seven World M2 — full match loop (waves, towers, runes, shop, victory)', () => {
  it('spawns mirrored minion waves and marches them via FlowField + RVO onto walkable lane cells', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 42, { matchLoop: true });

    // Advance 25s (wave 1 spawns at t = 3.0s -> 5 blue + 5 red minions).
    for (let i = 0; i < 25 * SIM_HZ; i++) world.step();

    const snap = world.getSnapshot();
    expect(snap.waveCount).toBe(1);
    const minions = snap.units.filter((u) => !u.isPlayer && u.alive);
    expect(minions.length).toBeGreaterThanOrEqual(8);

    const blueAvgX =
      minions.filter((m) => m.team === 'blue').reduce((s, m) => s + m.x, 0) /
      Math.max(1, minions.filter((m) => m.team === 'blue').length);
    const redAvgX =
      minions.filter((m) => m.team === 'red').reduce((s, m) => s + m.x, 0) /
      Math.max(1, minions.filter((m) => m.team === 'red').length);

    expect(blueAvgX).toBeGreaterThan(-90);
    expect(redAvgX).toBeLessThan(90);
    for (const m of minions) {
      expect(Number.isFinite(m.x) && Number.isFinite(m.z)).toBe(true);
      expect(map.isWalkable(m.x, m.z)).toBe(true);
    }
  });

  it('enforces DAG invulnerability, backdoor protection, nav obstacle removal, and airdrop on tower fall', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const ss = new StructureSystem(map);

    // Locked tier2 takes 0 damage.
    const lockedRes = ss.applyDamage('red_outer_2', 500, []);
    expect(lockedRes.applied).toBe(0);

    // Outer_1 without enemy minions takes 0.35x backdoor-reduced damage.
    const bdRes = ss.applyDamage('red_outer_1', 200, []);
    expect(bdRes.backdoorActive).toBe(true);
    expect(bdRes.applied).toBeCloseTo(200 * BACKDOOR_DAMAGE_MULTIPLIER * computeMitigation(36), 2);

    // Destroy red_outer_1 through SimWorld -> awards gold, opens 10s airdrop, frees nav cell.
    const world = new SimWorld(map, 'blue', 99, { matchLoop: true });
    world.enqueueCommand({ tick: 0, actorId: 0, kind: 'teleport', payload: { x: 24, z: 0 } });
    world.step();
    const startGold = world.getSnapshot().gold;
    const redT1 = world.structures.getState('red_outer_1');
    expect(redT1).toBeDefined();
    if (!redT1) return;

    redT1.hp = 10;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'attackStructure',
      payload: { structureId: 'red_outer_1' },
    });
    for (let i = 0; i < 40; i++) world.step();

    const snap = world.getSnapshot();
    expect(world.isStructureAlive('red_outer_1')).toBe(false);
    expect(map.isWalkable(36, 0)).toBe(true);
    expect(world.isStructureVulnerable('red_outer_2')).toBe(true);
    expect(snap.airdropRemainingSec).toBeGreaterThan(5);
    expect(snap.gold).toBeGreaterThanOrEqual(startGold + 250);
  });

  it('spawns 0:00 dual Bounty runes, telegraphs 45s Power runes, and picks up immediately on right-click', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 777, { matchLoop: true });

    // 0:00 spawns dual Bounty runes in both North and South river slots.
    const startSnap = world.getSnapshot();
    expect(startSnap.runes.length).toBe(2);
    expect(startSnap.runes.every((r) => r.state === 'active' && r.runeKind === 'bounty')).toBe(
      true,
    );

    const northBounty = startSnap.runes[0];
    expect(northBounty).toBeDefined();
    if (!northBounty) return;
    const gold0 = startSnap.gold;
    // Walking / teleporting onto a rune WITHOUT right-clicking does NOT pick it up!
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: northBounty.x, z: northBounty.z },
    });
    for (let i = 0; i < 15; i++) world.step();
    expect(world.getSnapshot().runes[0]?.state).toBe('active');

    // Right-click pickupRune within pickup range consumes IMMEDIATELY (0s delay!).
    expect(RUNE_PICKUP_RANGE).toBeCloseTo(2.8, 2);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'pickupRune',
      payload: { anchorId: northBounty.anchorId },
    });
    const afterBounty = world.step();
    expect(afterBounty.runes.find((r) => r.anchorId === northBounty.anchorId)?.state).toBe('empty');
    expect(afterBounty.gold).toBeGreaterThanOrEqual(gold0 + 160);
    expect(afterBounty.airdropRemainingSec).toBeGreaterThan(5);
    expect(afterBounty.combatEvents.some((e) => e.kind === 'runeCaptured')).toBe(true);

    // Advance to 45s -> Power Rune spawns after telegraph.
    for (let i = 0; i < Math.ceil((RUNE_FIRST_SPAWN_SEC + 0.5) * SIM_HZ); i++) {
      world.step();
    }
    const powerSnap = world.getSnapshot();
    expect(powerSnap.runes.some((r) => r.state === 'active' && r.runeKind !== 'bounty')).toBe(true);
  });

  it('enforces modified death-spend shop rules, 4-slot cap, max-2 active items, and active usage', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 55, { matchLoop: true });
    world.economy.gold = 5000;

    // Inside fountain/shop courtyard: buying allowed.
    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_force_staff' },
    });
    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_purifier_locket' },
    });
    // 3rd active item must be rejected (max 2 active items).
    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_rift_gauntlet' },
    });
    world.step();
    expect(world.economy.slots.length).toBe(2);

    // Passive items fill up to 4 slots; 5th rejected.
    world.enqueueCommand({
      tick: 1,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_longsword' },
    });
    world.enqueueCommand({
      tick: 1,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_cloth_armor' },
    });
    world.enqueueCommand({
      tick: 1,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_ruby_crystal' },
    });
    world.step();
    expect(world.economy.slots.length).toBe(4);

    // Outside fountain & alive & no airdrop -> buying/selling blocked.
    world.enqueueCommand({ tick: 2, actorId: 0, kind: 'teleport', payload: { x: 0, z: 0 } });
    world.enqueueCommand({ tick: 2, actorId: 0, kind: 'sellItem', payload: { slotIndex: 3 } });
    world.step();
    expect(world.economy.slots.length).toBe(4);

    // Active item 0 (force staff) dashes hero forward.
    const xBefore = world.getPlayer().x;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'useItem',
      payload: { activeIndex: 0, targetX: 10, targetZ: 0 },
    });
    for (let i = 0; i < 15; i++) world.step();
    expect(world.getPlayer().x).toBeGreaterThan(xBefore + 4.0);

    // Dead hero IS allowed to sell/buy (modified death-spend).
    world.getPlayer().alive = false;
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'sellItem',
      payload: { slotIndex: 3 },
    });
    world.step();
    expect(world.economy.slots.length).toBe(3);
  });

  it('reaches victory when enemy Nexus falls, restarts cleanly, and replays deterministically', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 1234, { matchLoop: true });

    // Unlock red_nexus via DAG toggles (ARAM rule: BOTH twin base towers must fall).
    for (const id of ['red_outer_1', 'red_outer_2', 'red_inner_1', 'red_crystal', 'red_base_1']) {
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'toggleStructure',
        payload: { id },
      });
      world.step();
    }
    expect(world.isStructureVulnerable('red_nexus')).toBe(false);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'toggleStructure',
      payload: { id: 'red_base_2' },
    });
    world.step();
    const nexus = world.structures.getState('red_nexus');
    expect(nexus?.vulnerable).toBe(true);
    if (!nexus) return;
    nexus.hp = 10;

    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: 118, z: 0 },
    });
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'attackStructure',
      payload: { structureId: 'red_nexus' },
    });
    for (let i = 0; i < 40; i++) world.step();
    expect(world.getSnapshot().matchState).toBe('blue-victory');

    // Restart cleanly restores match state, structures, gold, clock.
    world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'restartMatch', payload: {} });
    world.step();
    const afterRestart = world.getSnapshot();
    expect(afterRestart.matchState).toBe('playing');
    expect(world.isStructureAlive('red_nexus')).toBe(true);
    expect(afterRestart.waveCount).toBe(0);

    // Deterministic replay check.
    const run = (): number => {
      const w = new SimWorld(compileMap(ARENA_V1_BLUEPRINT), 'blue', 98765, { matchLoop: true });
      for (let i = 0; i < 180; i++) w.step();
      return w.computeStateHash();
    };
    expect(run()).toBe(run());
  });
});
