import { describe, expect, it } from 'vitest';
import { AudioSystem, MockAudioBackend } from '@ure/audio';
import { resolveMusicSampleRate } from '../../apps/seven-world/src/audio/music-director';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SimWorld } from '../../apps/seven-world/src/sim/sim-world';
import { isUnitVisibleToTeam } from '../../apps/seven-world/src/sim/snapshot-builder';

describe('Seven World — ADR-0148 runtime performance & determinism', () => {
  it('selects hardware-aware adaptive BGM sample rate', () => {
    expect(resolveMusicSampleRate({ deviceMemory: 4, hardwareConcurrency: 8 })).toBe(22050);
    expect(resolveMusicSampleRate({ deviceMemory: 8, hardwareConcurrency: 4 })).toBe(22050);
    expect(resolveMusicSampleRate({ deviceMemory: 2, hardwareConcurrency: 2 })).toBe(22050);
    expect(resolveMusicSampleRate({ deviceMemory: 16, hardwareConcurrency: 8 })).toBe(24000);
    expect(resolveMusicSampleRate({})).toBe(24000);
  });

  it('deduplicates AudioSystem setReverbPreset calls on steady-state frames', () => {
    const backend = new MockAudioBackend();
    let reverbCalls = 0;
    const orig = backend.setReverbPreset?.bind(backend);
    backend.setReverbPreset = (preset, wet) => {
      reverbCalls++;
      orig?.(preset, wet);
    };
    const audio = new AudioSystem(backend, {
      defaultReverbPreset: 'canyon',
      defaultReverbWet: 0.2,
    });
    audio.addReverbZone({
      id: 'z-mid',
      x: 0,
      y: 0,
      z: 0,
      radius: 10,
      preset: 'chamber',
      wetLevel: 0.35,
    });
    audio.setListenerTransform({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: -1 });
    for (let i = 0; i < 30; i++) audio.update(1 / 60);
    expect(reverbCalls).toBe(1);

    audio.setListenerTransform({ x: 50, y: 2, z: 50 }, { x: 0, y: 0, z: -1 });
    for (let i = 0; i < 10; i++) audio.update(1 / 60);
    expect(reverbCalls).toBe(2);
    audio.dispose();
  });

  it('keeps O(N) snapshot brush visibility and cached ability summaries deterministic across replays', () => {
    const runMatch = (seed: number) => {
      const map = compileMap(ARENA_V1_BLUEPRINT);
      const world = new SimWorld(map, 'blue', seed, {
        matchLoop: true,
        aiHeroes: true,
        playerHeroId: 'hero_enigma',
      });
      for (let i = 0; i < 60; i++) world.step();
      const snap = world.getSnapshot();
      const allUnits = world.getAllUnits();
      for (const us of snap.units) {
        const u = allUnits.find((x) => x.id === us.id);
        if (!u) continue;
        expect(us.visibleToActiveTeam).toBe(isUnitVisibleToTeam(u, snap.activeTeam, allUnits, map));
        expect(us.inBrushStealth).toBe(
          map.getBrushAt(u.x, u.z) !== null && !u.modifiers.hasFlag('revealed'),
        );
      }
      return {
        hash: world.computeStateHash(),
        summaries: snap.abilities.map((a) => a.summary),
      };
    };

    const r1 = runMatch(9001);
    const r2 = runMatch(9001);
    expect(r2.hash).toBe(r1.hash);
    expect(r2.summaries).toEqual(r1.summaries);
    expect(r1.summaries.length).toBeGreaterThanOrEqual(5);
  });
});
