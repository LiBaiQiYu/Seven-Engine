import { describe, expect, it } from 'vitest';
import { ARAM_3V3_MODE } from '../../apps/seven-world/src/data/game-mode';
import { HEROES_BY_ID } from '../../apps/seven-world/src/data/heroes-defs';
import { ITEMS_BY_ID } from '../../apps/seven-world/src/data/items-defs';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SimWorld } from '../../apps/seven-world/src/sim/sim-world';

describe('Seven World M5 — symmetry, determinism & balance invariants', () => {
  it('maintains exact mirror-x symmetry across blueprint structures, spawns, shops, gates, and brushes', () => {
    const bp = ARENA_V1_BLUEPRINT;
    const blueStructs = bp.structures.filter((s) => s.team === 'blue');
    const redStructs = bp.structures.filter((s) => s.team === 'red');
    expect(blueStructs.length).toBe(redStructs.length);
    for (const bs of blueStructs) {
      const twin = redStructs.find((r) => r.id === bs.id.replace('blue_', 'red_'));
      expect(twin, `Missing mirror structure for ${bs.id}`).toBeDefined();
      if (!twin) continue;
      expect(twin.x).toBeCloseTo(-bs.x, 6);
      expect(twin.z).toBeCloseTo(bs.z, 6);
      expect(twin.radius).toBe(bs.radius);
      expect(twin.attackRange).toBe(bs.attackRange);
    }

    const blueSpawn = bp.spawnZones.find((z) => z.team === 'blue');
    const redSpawn = bp.spawnZones.find((z) => z.team === 'red');
    expect(blueSpawn && redSpawn).toBeTruthy();
    if (blueSpawn && redSpawn) {
      expect(redSpawn.x).toBeCloseTo(-blueSpawn.x, 6);
      expect(redSpawn.z).toBeCloseTo(blueSpawn.z, 6);
      expect(redSpawn.radius).toBe(blueSpawn.radius);
    }

    const blueShop = bp.shopZones.find((z) => z.team === 'blue');
    const redShop = bp.shopZones.find((z) => z.team === 'red');
    expect(blueShop && redShop).toBeTruthy();
    if (blueShop && redShop) {
      expect(redShop.x).toBeCloseTo(-blueShop.x, 6);
      expect(redShop.z).toBeCloseTo(blueShop.z, 6);
      expect(redShop.radius).toBe(blueShop.radius);
    }

    const blueGate = bp.fastTravelGates.find((g) => g.team === 'blue');
    const redGate = bp.fastTravelGates.find((g) => g.team === 'red');
    expect(blueGate && redGate).toBeTruthy();
    if (blueGate && redGate) {
      expect(redGate.x).toBeCloseTo(-blueGate.x, 6);
      expect(redGate.z).toBeCloseTo(blueGate.z, 6);
      expect(blueGate.destinations.length).toBe(redGate.destinations.length);
    }

    const blueBrushes = bp.brushPolygons.filter((b) => b.id.startsWith('blue_'));
    const redBrushes = bp.brushPolygons.filter((b) => b.id.startsWith('red_'));
    expect(blueBrushes.length).toBe(redBrushes.length);
    for (const bb of blueBrushes) {
      const twin = redBrushes.find((r) => r.id === bb.id.replace('blue_', 'red_'));
      expect(twin, `Missing mirror brush for ${bb.id}`).toBeDefined();
      if (!twin) continue;
      const bXs = bb.polygon.map((p) => p[0]).sort((a, b) => a - b);
      const rNegXs = twin.polygon.map((p) => -p[0]).sort((a, b) => a - b);
      expect(rNegXs).toEqual(bXs);
    }
  });

  it('produces identical deterministic snapshot hashes across repeated symmetric 3v3 AI runs', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const run = () => {
      const world = new SimWorld(map, 'blue', 20261230, {
        matchLoop: true,
        mode: ARAM_3V3_MODE,
        aiHeroes: true,
        aiAllHeroes: true,
        enableAugments: true,
      });
      for (let t = 0; t < 180; t++) world.step();
      return world.computeStateHash();
    };
    expect(run()).toBe(run());
  });

  it('preserves M5 hero and AP/bruiser item tuning invariants', () => {
    const controller = HEROES_BY_ID.get('hero_controller');
    const enchanter = HEROES_BY_ID.get('hero_enchanter');
    const bruiser = HEROES_BY_ID.get('hero_bruiser');
    expect(controller && enchanter && bruiser).toBeTruthy();
    if (!controller || !enchanter || !bruiser) return;

    const conW = controller.abilities.find((a) => a.slot === 'w');
    const conR = controller.abilities.find((a) => a.slot === 'r');
    const conD = controller.abilities.find((a) => a.slot === 'd');
    const wDelay = conW?.primitives.find((p) => p.kind === 'delayed-aoe');
    const rDelay = conR?.primitives.find((p) => p.kind === 'delayed-aoe');
    expect(wDelay?.kind === 'delayed-aoe' ? wDelay.delaySec : 99).toBeLessThanOrEqual(0.45);
    expect(rDelay?.kind === 'delayed-aoe' ? rDelay.delaySec : 99).toBeLessThanOrEqual(0.45);
    expect(conD?.primitives[0]?.kind).toBe('blink');
    expect(conD?.primitives.some((p) => p.kind === 'shield')).toBe(true);
    expect(conD?.primitives.some((p) => p.kind === 'dispel')).toBe(true);

    expect(enchanter.baseStats.maxHp).toBeLessThanOrEqual(900);
    expect(bruiser.baseStats.maxHp).toBeGreaterThanOrEqual(1300);

    const encR = enchanter.abilities.find((a) => a.slot === 'r');
    expect(encR?.cooldownSec ?? 0).toBeGreaterThanOrEqual(18);
    const marksman = HEROES_BY_ID.get('hero_marksman');
    expect(marksman?.baseStats.attackDamage ?? 0).toBeGreaterThanOrEqual(86);

    const hourglass = ITEMS_BY_ID.get('item_stasis_hourglass');
    const tome = ITEMS_BY_ID.get('item_amplifying_tome');
    const gauntlet = ITEMS_BY_ID.get('item_rift_gauntlet');
    expect(hourglass?.stats.find((s) => s.stat === 'abilityPower')?.value).toBeGreaterThanOrEqual(
      42,
    );
    expect(hourglass?.stats.find((s) => s.stat === 'cooldownHaste')?.value).toBeGreaterThanOrEqual(
      12,
    );
    expect(tome?.stats.find((s) => s.stat === 'abilityPower')?.value).toBeGreaterThanOrEqual(26);
    expect(gauntlet?.stats.find((s) => s.stat === 'attackDamage')?.value).toBeGreaterThanOrEqual(
      14,
    );
  });

  it('prevents ally-targeted support skills from double-shielding the caster when targetId is self', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 20261231, {
      matchLoop: true,
      mode: ARAM_3V3_MODE,
      aiHeroes: true,
      playerHeroId: 'hero_enchanter',
    });
    const caster = world.getPlayer();
    const ally = world.getAllUnits().find((u) => u.isHero && u.team === 'blue' && !u.isPlayer);
    expect(ally).toBeDefined();
    if (!ally) return;

    ally.x = caster.x + 4;
    ally.z = caster.z;
    const beforeCaster = caster.modifiers.getShieldTotal();
    const beforeAlly = ally.modifiers.getShieldTotal();

    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'w', targetX: caster.x, targetZ: caster.z, targetId: caster.id },
    });
    world.step();

    const enchanter = HEROES_BY_ID.get('hero_enchanter');
    const encW = enchanter?.abilities.find((a) => a.slot === 'w');
    const selfShield = encW?.primitives.find((p) => p.kind === 'shield');
    const allyShield = encW?.primitives.find((p) => p.kind === 'ally-shield');
    expect(selfShield?.kind === 'shield' && allyShield?.kind === 'ally-shield').toBe(true);
    if (selfShield?.kind !== 'shield' || allyShield?.kind !== 'ally-shield') return;

    const ap = Math.max(0, caster.stats.abilityPower);
    const expectedSelf = Math.round(selfShield.amount + ap * (selfShield.apRatio ?? 0));
    const expectedAlly = Math.round(allyShield.amount + ap * (allyShield.apRatio ?? 0));
    expect(Math.round(caster.modifiers.getShieldTotal() - beforeCaster)).toBe(expectedSelf);
    expect(Math.round(ally.modifiers.getShieldTotal() - beforeAlly)).toBe(expectedAlly);
  });

  it('tracks Blue-tower and Red-tower hero aggro independently on the same tick', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 20261232, {
      matchLoop: true,
      mode: ARAM_3V3_MODE,
      aiHeroes: true,
    });
    const blueOuter = world.structures.getState('blue_outer_1');
    const redOuter = world.structures.getState('red_outer_1');
    const blueHero = world.getAllUnits().find((u) => u.isHero && u.team === 'blue');
    const redHero = world.getAllUnits().find((u) => u.isHero && u.team === 'red');
    expect(blueOuter && redOuter && blueHero && redHero).toBeTruthy();
    if (!blueOuter || !redOuter || !blueHero || !redHero) return;

    blueHero.x = redOuter.def.x - 4;
    blueHero.z = redOuter.def.z;
    redHero.x = blueOuter.def.x + 4;
    redHero.z = blueOuter.def.z;

    const unitsById = new Map(world.getAllUnits().map((u) => [u.id, u]));
    world.structures.notifyHeroAggro(blueHero, 'red');
    world.structures.notifyHeroAggro(redHero, 'blue');
    world.structures.tick(1 / 30, world.getAllUnits(), unitsById, false);

    expect(redOuter.targetUnitId).toBe(blueHero.id);
    expect(blueOuter.targetUnitId).toBe(redHero.id);
  });
});
