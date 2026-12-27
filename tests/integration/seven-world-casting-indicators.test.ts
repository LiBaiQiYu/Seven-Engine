import { describe, expect, it } from 'vitest';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { sampleTerrainOverlayY } from '../../apps/seven-world/src/render/terrain-overlay';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SimWorld } from '../../apps/seven-world/src/sim/sim-world';

describe('Seven World — guided cast indicator timing & slope-safe overlays', () => {
  it('exposes windup/channel phase, label and remaining time on units and ability slots', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 8801, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    world.enqueueCommand({
      tick: 0,
      actorId: 0,
      kind: 'teleport',
      payload: { x: -7, z: 0 },
    });
    world.step();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'r', targetX: 0, targetZ: 0 },
    });

    let snap = world.step();
    let me = snap.units.find((u) => u.isPlayer);
    expect(me).toBeDefined();
    if (!me) return;
    expect(me.castPhase).toBe('windup');
    expect(me.castAbilityId).toBe('eni_r_blackhole');
    expect(me.castLabel).toBe('黑洞');
    expect(me.castSlot).toBe('r');
    expect(me.castDurationSec).toBeCloseTo(0.18, 2);
    expect(me.castRemainingSec).toBeGreaterThan(0);
    expect(me.castRemainingSec).toBeLessThanOrEqual(0.18);
    const rWindup = snap.abilities.find((a) => a.slot === 'r');
    expect(rWindup?.casting).toBe(true);
    expect(rWindup?.castingPhase).toBe('windup');
    expect(rWindup?.castDurationSec).toBeCloseTo(0.18, 2);

    let sawChannel = false;
    for (let i = 0; i < 20; i++) {
      snap = world.step();
      me = snap.units.find((u) => u.isPlayer);
      if (me?.castPhase === 'channel') {
        sawChannel = true;
        break;
      }
    }
    expect(sawChannel).toBe(true);
    if (!me) return;
    expect(me.channeling).toBe(true);
    if (me.castProgress === 0) {
      snap = world.step();
      me = snap.units.find((u) => u.isPlayer);
      if (!me) return;
    }
    expect(me.channelProgress).toBeGreaterThan(0);
    expect(me.castLabel).toBe('黑洞');
    expect(me.castSlot).toBe('r');
    expect(me.castDurationSec).toBeCloseTo(3.2, 2);
    expect(me.castRemainingSec).toBeGreaterThan(2.5);
    expect(me.castProgress).toBeGreaterThan(0);
    expect(me.castProgress).toBeLessThan(0.3);
    const rChannel = snap.abilities.find((a) => a.slot === 'r');
    expect(rChannel?.castingPhase).toBe('channel');
    expect(rChannel?.castRemainingSec).toBeCloseTo(me.castRemainingSec, 4);
    expect(rChannel?.castDurationSec).toBeCloseTo(3.2, 2);
    expect(rChannel?.castProgress).toBeCloseTo(me.castProgress, 4);

    // Stop command interrupts the channel; cast bar payload clears immediately.
    world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'stop', payload: {} });
    snap = world.step();
    me = snap.units.find((u) => u.isPlayer);
    expect(me?.channeling).toBe(false);
    expect(me?.castPhase).toBe('none');
    expect(me?.castRemainingSec).toBe(0);
    expect(snap.abilities.find((a) => a.slot === 'r')?.castingPhase).toBe('none');

    // Regular cast-point abilities use the same compact windup indicator data.
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'e', targetX: 0, targetZ: 0 },
    });
    snap = world.step();
    me = snap.units.find((u) => u.isPlayer);
    expect(me?.castPhase).toBe('windup');
    expect(me?.castLabel).toBe('午夜凋零');
    expect(me?.castSlot).toBe('e');
    expect(me?.castDurationSec).toBeGreaterThan(0);
    const eWindup = snap.abilities.find((a) => a.slot === 'e');
    expect(eWindup?.castingPhase).toBe('windup');
    expect(eWindup?.castProgress).toBeGreaterThanOrEqual(0);
  });

  it('adds bounded slope-aware clearance so ground overlays stay above ramps', () => {
    const flat = { getHeightAt: () => 0 };
    expect(sampleTerrainOverlayY(flat, 3, -2, 0.2)).toBeCloseTo(0.2, 5);

    const slope = { getHeightAt: (x: number, z: number) => x * 0.24 + z * 0.08 };
    const ground = slope.getHeightAt(4, 1);
    const y = sampleTerrainOverlayY(slope, 4, 1, 0.2);
    expect(y).toBeGreaterThan(ground + 0.2 + 0.04);
    expect(y).toBeLessThan(ground + 0.6);

    // Clearance saturates on near-vertical terrain so overlays never float excessive distances.
    const cliff = { getHeightAt: (x: number, _z: number) => x * 4 };
    const cliffY = sampleTerrainOverlayY(cliff, 2, 0, 0.2);
    expect(cliffY).toBeCloseTo(cliff.getHeightAt(2, 0) + 0.4, 5);
  });
});
