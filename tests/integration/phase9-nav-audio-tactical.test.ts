import { describe, expect, it } from 'vitest';
import { AUDIO_TOKEN, AudioModule, WebAudioBackend, type WebAudioContextLike } from '@ure/audio';
import { Engine, LogLevel, ManualClock, ManualFrameDriver } from '@ure/core';
import { NAV_TOKEN, NavigationModule } from '@ure/nav';
import { Heightmap, HeightmapViewshedSolver, type ViewshedOccluder } from '@ure/terrain';

describe('Phase 9 Integration: @ure/nav + Forest Polar Viewshed + WebAudioBackend (ADR-0027)', () => {
  it('routes a unit around a dense forest barrier onto high ground while updating spatial audio & viewshed', async () => {
    // Terraced terrain: low ground (x < 0) -> high ground (x >= 1), ramp open at z in [3, 6]
    const n = 33;
    const heights = new Float32Array(n * n);
    for (let gz = 0; gz < n; gz++) {
      const wz = -16 + (gz / (n - 1)) * 32;
      for (let gx = 0; gx < n; gx++) {
        const wx = -16 + (gx / (n - 1)) * 32;
        const onRamp = wz >= 3 && wz <= 6;
        if (wx <= 0) heights[gz * n + gx] = 0;
        else if (wx >= 2) heights[gz * n + gx] = 2.6;
        else heights[gz * n + gx] = onRamp ? (wx / 2) * 2.6 : wx >= 0.5 ? 2.6 : 0;
      }
    }
    const hm = new Heightmap({
      widthSamples: n,
      depthSamples: n,
      worldWidth: 32,
      worldDepth: 32,
      heights,
    });

    const trees: ViewshedOccluder[] = [
      { id: 't1', x: 5.5, z: -1.5, radius: 0.7, height: 3.3 },
      { id: 't2', x: 5.5, z: 1.5, radius: 0.7, height: 3.3 },
    ];
    const isWalkable = (wx: number, wz: number): boolean => {
      if (Math.abs(wx) > 14.5 || Math.abs(wz) > 14.5) return false;
      // Block vertical cliff wall everywhere except the z=[3,6] stone ramp
      if (wx > -0.3 && wx < 2.2 && (wz < 2.8 || wz > 6.2)) return false;
      for (const t of trees) {
        if (Math.hypot(wx - t.x, wz - t.z) < t.radius + 0.3) return false;
      }
      return true;
    };

    const viewshed = new HeightmapViewshedSolver(hm, {
      gridWidth: 96,
      gridHeight: 96,
      polarRays: 360,
      occluders: trees,
    });

    let playedVoices = 0;
    const fakeAudioCtx: WebAudioContextLike = {
      sampleRate: 22050,
      currentTime: 0,
      state: 'running',
      destination: { connect: () => {} },
      createGain: () => ({ gain: { value: 1 }, connect: () => {}, disconnect: () => {} }),
      createStereoPanner: () => ({ pan: { value: 0 }, connect: () => {}, disconnect: () => {} }),
      createBuffer: (_c, l, sr) => ({
        duration: l / sr,
        sampleRate: sr,
        getChannelData: () => new Float32Array(l),
      }),
      createBufferSource: () => ({
        buffer: null,
        loop: false,
        playbackRate: { value: 1 },
        onended: null,
        connect: () => {},
        disconnect: () => {},
        start: () => {
          playedVoices++;
        },
        stop: () => {},
      }),
    };

    const backend = new WebAudioBackend({ createContext: () => fakeAudioCtx });
    const engine = new Engine({
      clock: new ManualClock(0),
      frameDriver: new ManualFrameDriver(),
      config: { logLevel: LogLevel.Warn },
    });
    engine
      .registerModule(
        new NavigationModule({
          grid: {
            width: 64,
            height: 64,
            worldWidth: 32,
            worldDepth: 32,
            walkableSampler: isWalkable,
          },
        }),
      )
      .registerModule(new AudioModule(backend));
    await engine.initialize();

    const nav = engine.resolve(NAV_TOKEN);
    const audio = engine.resolve(AUDIO_TOKEN);

    // 1. Plan A* path from low-ground river (-5, 0) up the z=[3,6] ramp to high-ground (3.5, 0)
    const path = nav.findPath(-5, 0, 3.5, 0, { smooth: true });
    expect(path.found).toBe(true);
    expect(path.waypoints.some((w) => w.z >= 2.5)).toBe(true);

    // 2. Viewshed at start (-5, 0) cannot see high ground; at destination (3.5, 0) sees gap between trees but NOT behind trunks
    viewshed.evaluate([{ x: -5, z: 0, radius: 10, maxElevationGain: 1.0 }]);
    expect(viewshed.isVisible(8.5, 0)).toBe(false);

    viewshed.evaluate([{ x: 3.5, z: 0, radius: 10, maxElevationGain: 1.0 }]);
    expect(viewshed.isVisible(8.5, 0)).toBe(true); // Clear juke gap along z=0
    expect(viewshed.isVisible(8.5, -3.5)).toBe(false); // Occluded behind tree t1

    // 3. Spatial sound plays cleanly via WebAudioBackend
    const moveSfx = audio.createSource({
      id: 'move',
      clipId: 'sfx:move',
      position: { x: 3.5, y: 2.6, z: 0 },
    });
    audio.setListenerTransform({ x: 3.5, y: 12, z: 8 }, { x: 0, y: -0.7, z: -0.7 });
    moveSfx.play();
    audio.update();
    expect(playedVoices).toBe(1);

    engine.dispose();
  });
});
