import { describe, expect, it } from 'vitest';
import { MockAudioBackend } from '@ure/audio';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { SevenWorldAudioDirector } from '../../apps/seven-world/src/audio/audio-director';
import { detectGroundSurface } from '../../apps/seven-world/src/audio/acoustic-world';
import { buildThemeScore, THEME_DURATION_SEC } from '../../apps/seven-world/src/audio/music-score';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SIM_DT, SimWorld } from '../../apps/seven-world/src/sim/sim-world';

describe('Seven World MOBA Audio Integration & Stress Suite', () => {
  it('aligns spatial stereo panning accurately under both lol-45 (-45°) and flat-0 (0°) cameras', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x1234, { matchLoop: true, aiHeroes: true });
    const backend = new MockAudioBackend();
    const director = new SevenWorldAudioDirector(map, { backend, headlessMusicStub: true });
    director.unlock();

    const snap = world.getSnapshot();
    // 1. Default lol-45 camera centered at origin -> screen-right is (+X, +Z)
    director.update(
      snap,
      SIM_DT,
      { targetX: 0, targetY: 0, targetZ: 0, yaw: -Math.PI / 4, distance: 32 },
      0,
    );
    const r45 = director.audio.triggerEvent('skill.fire.cast', {
      position: { x: 14, y: 0, z: 14 },
      priority: 0,
    });
    const l45 = director.audio.triggerEvent('skill.frost.cast', {
      position: { x: -14, y: 0, z: -14 },
      priority: 0,
    });
    expect(r45?.effectivePan ?? 0).toBeGreaterThan(0.75);
    expect(l45?.effectivePan ?? 0).toBeLessThan(-0.75);

    // 2. Orthogonal flat-0 camera centered at origin -> screen-right is (+X, 0)
    director.update(snap, SIM_DT, { targetX: 0, targetY: 0, targetZ: 0, yaw: 0, distance: 32 }, 0);
    const r0 = director.audio.triggerEvent('skill.lightning.cast', {
      position: { x: 14, y: 0, z: 0 },
      priority: 0,
    });
    const l0 = director.audio.triggerEvent('skill.arcane.cast', {
      position: { x: -14, y: 0, z: 0 },
      priority: 0,
    });
    expect(r0?.effectivePan ?? 0).toBeGreaterThan(0.75);
    expect(l0?.effectivePan ?? 0).toBeLessThan(-0.75);

    // 3. Listener is anchored strictly to the camera target, even when a player hero is nearby.
    const hero = snap.units.find((u) => u.isPlayer);
    expect(hero).toBeDefined();
    if (hero) {
      const camX = hero.x + 2;
      const camZ = hero.z + 3;
      director.update(
        snap,
        SIM_DT,
        { targetX: camX, targetY: hero.y, targetZ: camZ, yaw: 0, distance: 32 },
        0,
      );
      const lp = director.getDebugSnapshot().listener.position;
      expect(lp.x).toBeCloseTo(camX, 5);
      expect(lp.z).toBeCloseTo(camZ, 5);
    }

    // 4. Moving the camera pan position flips a fixed world sound across the screen center.
    director.update(snap, SIM_DT, { targetX: 0, targetY: 0, targetZ: 0, yaw: 0, distance: 32 }, 0);
    const rightOfCam = director.audio.triggerEvent('skill.shadow.cast', {
      position: { x: 14, y: 0, z: 0 },
      priority: 0,
    });
    expect(rightOfCam?.effectivePan ?? 0).toBeGreaterThan(0.4);

    director.update(snap, SIM_DT, { targetX: 28, targetY: 0, targetZ: 0, yaw: 0, distance: 32 }, 0);
    const leftOfCam = director.audio.triggerEvent('skill.light.cast', {
      position: { x: 14, y: 0, z: 0 },
      priority: 0,
    });
    expect(leftOfCam?.effectivePan ?? 0).toBeLessThan(-0.3);

    director.dispose();
  });

  it('switches reverb zones accurately and distinguishes all 5 ground footstep surfaces', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x5678, { matchLoop: true });
    const backend = new MockAudioBackend();
    const director = new SevenWorldAudioDirector(map, { backend, headlessMusicStub: true });
    director.unlock();
    const snap = world.getSnapshot();

    expect(detectGroundSurface(map, 0, 0)).toBe('stone'); // bridge
    expect(detectGroundSurface(map, -50, 0)).toBe('dirt'); // main lane
    expect(detectGroundSurface(map, -30, -9)).toBe('grass'); // brush
    expect(detectGroundSurface(map, 0, -12)).toBe('water'); // river shallows
    expect(detectGroundSurface(map, -140.5, 10.5)).toBe('wood'); // shop deck

    director.update(snap, SIM_DT, { targetX: 0, targetY: 0, targetZ: 0, yaw: 0, distance: 32 }, 0);
    expect(director.getDebugSnapshot().reverb.preset).toBe('stone-bridge');

    director.update(
      snap,
      SIM_DT,
      { targetX: 0, targetY: -1.4, targetZ: -12, yaw: 0, distance: 32 },
      0,
    );
    expect(director.getDebugSnapshot().reverb.preset).toBe('waterside');

    director.update(
      snap,
      SIM_DT,
      { targetX: -120, targetY: 2.4, targetZ: 0, yaw: 0, distance: 32 },
      0,
    );
    expect(director.getDebugSnapshot().reverb.preset).toBe('chamber');

    director.update(
      snap,
      SIM_DT,
      { targetX: -45, targetY: 0, targetZ: 0, yaw: 0, distance: 32 },
      0,
    );
    expect(director.getDebugSnapshot().reverb.preset).toBe('canyon');

    director.dispose();
  });

  it('starts 4-layer ambient soundscape with bounded brazier pooling across 28+ braziers', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x7711, { matchLoop: true });
    const backend = new MockAudioBackend();
    const director = new SevenWorldAudioDirector(map, { backend, headlessMusicStub: true });
    const fakeBraziers = Array.from({ length: 28 }, (_, i) => ({
      x: -120 + i * 9,
      y: 1.5,
      z: i % 2 === 0 ? -9 : 9,
    }));
    director.setAmbientAnchors({
      braziers: fakeBraziers,
      waterfalls: [
        { x: -0.5, y: -6, z: -17.5 },
        { x: -0.5, y: -6, z: 17.5 },
      ],
      lava: [{ x: 24, y: -24, z: -46 }],
      shrines: [{ x: -95, y: 2, z: -10 }],
    });
    director.unlock();
    director.update(
      world.getSnapshot(),
      SIM_DT,
      { targetX: 0, targetY: 0, targetZ: 0, yaw: -Math.PI / 4, distance: 32 },
      0.2,
    );

    const ids = [...backend.activeVoices.keys()];
    expect(ids).toContain('env.global.wind');
    expect(ids).toContain('env.waterfall.0');
    expect(ids).toContain('env.river.0');
    expect(ids.filter((id) => id.startsWith('env.brazier.pool.')).length).toBe(4);
    expect(ids.filter((id) => id.startsWith('__music_layer_')).length).toBe(4);

    director.dispose();
  });

  it('handles 300 ticks of heavy 3v3 teamfight audio under strict voice cap and CPU budget', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x9988, {
      matchLoop: true,
      aiHeroes: true,
      enableAugments: true,
    });
    const backend = new MockAudioBackend();
    const director = new SevenWorldAudioDirector(map, {
      backend,
      headlessMusicStub: true,
      maxVoices: 36,
      maxOneShots: 32,
    });
    director.unlock();

    const t0 = performance.now();
    for (let tick = 0; tick < 300; tick++) {
      const snap = world.step();
      director.update(
        snap,
        SIM_DT,
        { targetX: 0, targetY: 0, targetZ: 0, yaw: -Math.PI / 4, distance: 32 },
        0.3,
      );
      // Inject burst combat spam every 5th tick to stress voice manager
      if (tick % 5 === 0) {
        for (let k = 0; k < 20; k++) {
          director.audio.triggerEvent('attack.hit.physical', {
            position: { x: -10 + k, y: 0, z: (k % 3) - 1 },
          });
        }
        director.audio.triggerEvent('skill.physical.wallslam', {
          position: { x: 2, y: 0, z: 0 },
          priority: 0,
        });
      }
      expect(backend.activeVoices.size).toBeLessThanOrEqual(36);
    }
    const elapsedMs = performance.now() - t0;
    const dbg = director.getDebugSnapshot();
    expect(dbg.peakActiveVoices).toBeLessThanOrEqual(36);
    expect(dbg.coalescedCount + dbg.culledCount + dbg.stolenCount).toBeGreaterThan(0);
    // Entire 300-tick sim + heavy audio stress should stay fast (<< 2ms/tick audio overhead)
    expect(elapsedMs / 300).toBeLessThan(12);

    // Original music score sanity check
    const notes = buildThemeScore();
    expect(THEME_DURATION_SEC).toBeCloseTo(128.0, 4);
    expect(notes.length).toBeGreaterThan(400);
    const instruments = new Set(notes.map((n) => n.instrument));
    expect(instruments.size).toBeGreaterThanOrEqual(10);

    director.dispose();
  });
});
