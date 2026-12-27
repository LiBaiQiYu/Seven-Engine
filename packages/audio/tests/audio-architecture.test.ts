import { describe, expect, it } from 'vitest';
import {
  AudioSystem,
  MockAudioBackend,
  STANDARD_ATTENUATION_PROFILES,
  WebAudioBackend,
  computeMobaListenerPose,
  computeSpatialAcoustic,
  evaluateReverbZones,
  type WebAudioBiquadFilterLike,
  type WebAudioBufferLike,
  type WebAudioBufferSourceLike,
  type WebAudioCompressorNodeLike,
  type WebAudioContextLike,
  type WebAudioConvolverNodeLike,
  type WebAudioGainNodeLike,
  type WebAudioPannerNodeLike,
  type WebAudioStereoPannerLike,
} from '@ure/audio';
import { Vector3 } from '@ure/math';

describe('@ure/audio MOBA Architecture (ADR-0139)', () => {
  it('supports 7-bus mixer with smooth combat ducking and mute states', () => {
    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend);

    audio.setBusVolume('music', 0.5);
    audio.setBusVolume('combat', 1.0);
    audio.setBusVolume('ambient', 0.6);
    expect(audio.getBusVolume('music')).toBeCloseTo(0.5, 5);
    expect(audio.getBusVolume('combat')).toBeCloseTo(1.0, 5);

    const baseMusic = audio.mixer.getEffectiveBusGain('music');
    const baseAmb = audio.mixer.getEffectiveBusGain('ambient');
    audio.mixer.notifyCombatEnergy(1.0);
    for (let i = 0; i < 20; i++) audio.update(1 / 60);
    expect(audio.mixer.getEffectiveBusGain('music')).toBeLessThan(baseMusic * 0.85);
    expect(audio.mixer.getEffectiveBusGain('ambient')).toBeLessThan(baseAmb * 0.9);

    audio.setBusMuted('combat', true);
    expect(audio.isBusMuted('combat')).toBe(true);
    expect(audio.mixer.getEffectiveBusGain('combat')).toBe(0);

    // Decay restores music/ambient smoothly.
    for (let i = 0; i < 240; i++) audio.update(1 / 30);
    expect(audio.mixer.getEffectiveBusGain('music')).toBeGreaterThan(baseMusic * 0.95);
    audio.dispose();
  });

  it('computes screen-aligned MOBA listener poses for rotated cameras (-45° and 0°)', () => {
    const out = {
      position: new Vector3(),
      forward: new Vector3(),
      up: new Vector3(),
      right: new Vector3(),
    };
    computeMobaListenerPose(
      {
        cameraTarget: { x: 0, y: 0, z: 0 },
        cameraYawRad: -Math.PI / 4,
        groundY: 0,
        zoomDistance: 32,
      },
      out,
    );
    // At yaw = -45°, right is (+0.707, 0, +0.707) and forward is (+0.707, 0, -0.707).
    expect(out.right.x).toBeCloseTo(Math.SQRT1_2, 4);
    expect(out.right.z).toBeCloseTo(Math.SQRT1_2, 4);
    expect(out.forward.x).toBeCloseTo(Math.SQRT1_2, 4);
    expect(out.forward.z).toBeCloseTo(-Math.SQRT1_2, 4);
    expect(out.position.y).toBeGreaterThan(3);

    // Screen-right world offset (+10, 0, +10) yields strong positive pan; screen-left (-10, 0, -10) yields negative pan.
    const rRes = { gain: 0, pan: 0, pitch: 1, lowpassHz: 20000 };
    const lRes = { gain: 0, pan: 0, pitch: 1, lowpassHz: 20000 };
    computeSpatialAcoustic(
      {
        sourcePosition: new Vector3(12, 0, 12),
        sourceVelocity: new Vector3(),
        listenerPosition: out.position,
        listenerForward: out.forward,
        listenerRight: out.right,
        listenerVelocity: new Vector3(),
        speedOfSound: 95,
        spatial: true,
        volume: 1,
        pitch: 1,
        refDistance: 12,
        maxDistance: 68,
        rolloffFactor: 0.9,
        dopplerFactor: 0,
        airAbsorption: 0.4,
        baseLowpassHz: 20000,
        masterGain: 1,
        busGain: 1,
        scratchToSrc: new Vector3(),
        scratchRelVel: new Vector3(),
        curve: 'moba-hybrid',
        verticalWeight: 0.28,
        panSoftness: 8,
      },
      rRes,
    );
    computeSpatialAcoustic(
      {
        sourcePosition: new Vector3(-12, 0, -12),
        sourceVelocity: new Vector3(),
        listenerPosition: out.position,
        listenerForward: out.forward,
        listenerRight: out.right,
        listenerVelocity: new Vector3(),
        speedOfSound: 95,
        spatial: true,
        volume: 1,
        pitch: 1,
        refDistance: 12,
        maxDistance: 68,
        rolloffFactor: 0.9,
        dopplerFactor: 0,
        airAbsorption: 0.4,
        baseLowpassHz: 20000,
        masterGain: 1,
        busGain: 1,
        scratchToSrc: new Vector3(),
        scratchRelVel: new Vector3(),
        curve: 'moba-hybrid',
        verticalWeight: 0.28,
        panSoftness: 8,
      },
      lRes,
    );
    expect(rRes.pan).toBeGreaterThan(0.75);
    expect(lRes.pan).toBeLessThan(-0.75);

    // Occlusion combat-legibility floor keeps combat cues >= 0.70x gain & >= 1600 Hz LP.
    const occCombat = { gain: 0, pan: 0, pitch: 1, lowpassHz: 20000 };
    const occAmbient = { gain: 0, pan: 0, pitch: 1, lowpassHz: 20000 };
    computeSpatialAcoustic(
      {
        sourcePosition: new Vector3(5, 0, 0),
        sourceVelocity: new Vector3(),
        listenerPosition: new Vector3(0, 0, 0),
        listenerForward: new Vector3(0, 0, -1),
        listenerRight: new Vector3(1, 0, 0),
        listenerVelocity: new Vector3(),
        speedOfSound: 95,
        spatial: true,
        volume: 1,
        pitch: 1,
        refDistance: 12,
        maxDistance: 68,
        rolloffFactor: 0.9,
        dopplerFactor: 0,
        airAbsorption: 0,
        baseLowpassHz: 20000,
        masterGain: 1,
        busGain: 1,
        scratchToSrc: new Vector3(),
        scratchRelVel: new Vector3(),
        occlusion: 1.0,
        combatLegibility: true,
      },
      occCombat,
    );
    computeSpatialAcoustic(
      {
        sourcePosition: new Vector3(5, 0, 0),
        sourceVelocity: new Vector3(),
        listenerPosition: new Vector3(0, 0, 0),
        listenerForward: new Vector3(0, 0, -1),
        listenerRight: new Vector3(1, 0, 0),
        listenerVelocity: new Vector3(),
        speedOfSound: 95,
        spatial: true,
        volume: 1,
        pitch: 1,
        refDistance: 12,
        maxDistance: 68,
        rolloffFactor: 0.9,
        dopplerFactor: 0,
        airAbsorption: 0,
        baseLowpassHz: 20000,
        masterGain: 1,
        busGain: 1,
        scratchToSrc: new Vector3(),
        scratchRelVel: new Vector3(),
        occlusion: 1.0,
        combatLegibility: false,
      },
      occAmbient,
    );
    expect(occCombat.gain).toBeCloseTo(0.7, 3);
    expect(occCombat.lowpassHz).toBeGreaterThanOrEqual(1600);
    expect(occAmbient.gain).toBeLessThan(occCombat.gain);
    expect(occAmbient.lowpassHz).toBeLessThan(occCombat.lowpassHz);
    expect(STANDARD_ATTENUATION_PROFILES['ambient-waterfall']?.maxDistance).toBeGreaterThan(
      STANDARD_ATTENUATION_PROFILES['ambient-torch']?.maxDistance ?? 0,
    );
  });

  it('evaluates AudioEvents, priority voice stealing (protecting P0), coalescing, and culling', () => {
    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend, {
      maxVoices: 6,
      maxOneShots: 6,
      cullGainThreshold: 0.01,
    });
    audio.setListenerTransform({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
    audio.registerEvents([
      {
        id: 'ev.p0',
        clips: ['a', 'b'],
        bus: 'combat',
        priority: 0,
        volume: 0.9,
        attenuation: 'ability-standard',
      },
      {
        id: 'ev.p3',
        clips: ['c'],
        bus: 'sfx',
        priority: 3,
        volume: 0.4,
        attenuation: 'footstep',
        cooldownMs: 100,
        coalesceRadius: 3,
      },
    ]);

    // First P0 triggers and is protected.
    const heroSkill = audio.triggerEvent('ev.p0', { position: { x: 2, y: 0, z: 0 } });
    expect(heroSkill).not.toBeNull();
    // Duplicate P3 inside coalesce window + radius is dropped.
    expect(audio.triggerEvent('ev.p3', { position: { x: 2, y: 0, z: 0 } })).not.toBeNull();
    expect(audio.triggerEvent('ev.p3', { position: { x: 2.5, y: 0, z: 0 } })).toBeNull();
    // Far P3 beyond maxDistance is culled.
    expect(audio.triggerEvent('ev.p3', { position: { x: 100, y: 0, z: 0 } })).toBeNull();

    // Fill remaining slots with P3 voices far apart; P0 stays alive!
    for (let i = 0; i < 10; i++) {
      audio.triggerEvent('ev.p3', { position: { x: -20 + i * 5, y: 0, z: 0 } });
      audio.update(0.12);
    }
    expect(backend.activeVoices.size).toBeLessThanOrEqual(6);
    expect(heroSkill && backend.activeVoices.has(heroSkill.id)).toBe(true);

    const dbg = audio.getDebugSnapshot();
    expect(dbg.coalescedCount).toBeGreaterThanOrEqual(1);
    expect(dbg.culledCount).toBeGreaterThanOrEqual(1);
    expect(dbg.stolenCount).toBeGreaterThanOrEqual(1);
    audio.dispose();
  });

  it('quantizes dynamic music state changes with hysteresis, stingers, and zero overlapping BGM', () => {
    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend);
    audio.music.configure({
      bpm: 120,
      beatsPerBar: 4,
      totalBars: 16,
      upgradeDelaySec: 0.2,
      downgradeHoldSec: 1.5,
      defaultFadeSec: 0.5,
      layers: [
        { id: 'normal', clipId: 'm:norm', gainsByState: { normal: 1, combat: 0.7 } },
        { id: 'combat', clipId: 'm:cmb', gainsByState: { normal: 0, combat: 1 } },
      ],
      stingers: { victory: 'm:win', defeat: 'm:lose' },
    });
    audio.music.start('normal');
    expect(backend.activeVoices.has('__music_layer_normal')).toBe(true);
    expect(backend.activeVoices.has('__music_layer_combat')).toBe(true);

    // Upgrade to combat after short hold
    audio.music.requestState('combat');
    for (let i = 0; i < 20; i++) audio.update(0.05);
    expect(audio.music.getDebugState().currentState).toBe('combat');

    // Victory stinger fades out looping layers cleanly with zero overlap
    audio.music.requestState('victory', true);
    expect(audio.music.getDebugState().activeStinger).toBe('victory');
    expect(backend.activeVoices.has('__music_layer_normal')).toBe(false);
    expect(backend.activeVoices.has('__music_stinger_victory')).toBe(true);
    expect(backend.fadedStops.length).toBeGreaterThanOrEqual(2);
    audio.dispose();
  });

  it('supports reverb zone selection and resource URL preload with ordered format fallback', async () => {
    const zones = [
      {
        id: 'bridge',
        preset: 'stone-bridge' as const,
        x: 0,
        y: 0,
        z: 0,
        radius: 10,
        blendWidth: 4,
        wetLevel: 0.28,
        priority: 2,
      },
    ];
    const rOut = { preset: 'none' as const, wetLevel: 0, activeZoneId: null as string | null };
    evaluateReverbZones({ x: 0, y: 0, z: 0 }, zones, 'canyon', 0.16, rOut);
    expect(rOut.preset).toBe('stone-bridge');
    expect(rOut.activeZoneId).toBe('bridge');
    evaluateReverbZones({ x: 60, y: 0, z: 0 }, zones, 'canyon', 0.16, rOut);
    expect(rOut.preset).toBe('canyon');

    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend);
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith('.ogg'))
        return { ok: false, arrayBuffer: async () => new ArrayBuffer(0) } as Response;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(64) } as Response;
    }) as typeof fetch;
    try {
      audio.registerUrlClip('sfx:remote', ['/a.ogg', '/a.wav']);
      await audio.preloadClips(['sfx:remote']);
      expect(audio.resources.getEntry('sfx:remote')?.state).toBe('ready');
    } finally {
      globalThis.fetch = origFetch;
    }
    audio.dispose();
  });

  it('wires WebAudioBackend compressor, ConvolverNode reverb, HRTF PannerNode pool, and suspend/resume', () => {
    let convCreated = 0;
    let compCreated = 0;
    let pannerCreated = 0;
    let suspended = 0;
    let resumed = 0;
    let ctxState = 'running';
    const ctx: WebAudioContextLike = {
      sampleRate: 22050,
      currentTime: 1,
      get state() {
        return ctxState;
      },
      destination: { connect: () => {} },
      createGain: (): WebAudioGainNodeLike => ({
        gain: { value: 1 },
        connect: () => {},
        disconnect: () => {},
      }),
      createStereoPanner: (): WebAudioStereoPannerLike => ({
        pan: { value: 0 },
        connect: () => {},
        disconnect: () => {},
      }),
      createBiquadFilter: (): WebAudioBiquadFilterLike => ({
        type: 'lowpass',
        frequency: { value: 20000 },
        Q: { value: 0.707 },
        connect: () => {},
        disconnect: () => {},
      }),
      createPanner: (): WebAudioPannerNodeLike => {
        pannerCreated++;
        return {
          panningModel: 'HRTF',
          distanceModel: 'linear',
          refDistance: 1,
          maxDistance: 1000,
          rolloffFactor: 0,
          positionX: { value: 0 },
          positionY: { value: 0 },
          positionZ: { value: 0 },
          connect: () => {},
          disconnect: () => {},
        };
      },
      createConvolver: (): WebAudioConvolverNodeLike => {
        convCreated++;
        return { buffer: null, normalize: true, connect: () => {}, disconnect: () => {} };
      },
      createDynamicsCompressor: (): WebAudioCompressorNodeLike => {
        compCreated++;
        return {
          threshold: { value: 0 },
          knee: { value: 0 },
          ratio: { value: 0 },
          attack: { value: 0 },
          release: { value: 0 },
          connect: () => {},
          disconnect: () => {},
        };
      },
      createBuffer: (ch, len, sr): WebAudioBufferLike => {
        const bufs = Array.from({ length: ch }, () => new Float32Array(len));
        return {
          duration: len / sr,
          sampleRate: sr,
          getChannelData: (i) => bufs[i] ?? bufs[0] ?? new Float32Array(len),
        };
      },
      createBufferSource: (): WebAudioBufferSourceLike => ({
        buffer: null,
        loop: false,
        playbackRate: { value: 1 },
        onended: null,
        connect: () => {},
        disconnect: () => {},
        start: () => {},
        stop: () => {},
      }),
      suspend: async () => {
        suspended++;
        ctxState = 'suspended';
      },
      resume: async () => {
        resumed++;
        ctxState = 'running';
      },
    };

    const backend = new WebAudioBackend({ createContext: () => ctx, initialSpatialMode: 'hrtf' });
    const audio = new AudioSystem(backend, {
      spatialMode: 'hrtf',
      defaultReverbPreset: 'canyon',
      defaultReverbWet: 0.2,
    });
    audio.unlock();
    audio.update(1 / 60);
    const s1 = audio.playOneShot({ clipId: 'fire', position: { x: 4, y: 0, z: 0 } });
    audio.removeSource(s1.id);
    // Second voice reuses pooled chain (no extra PannerNode created!).
    audio.playOneShot({ clipId: 'ice', position: { x: -4, y: 0, z: 0 } });
    audio.suspend();
    audio.resumeContext();

    expect(compCreated).toBe(1);
    expect(convCreated).toBe(1);
    expect(pannerCreated).toBe(1);
    expect(suspended).toBe(1);
    expect(resumed).toBe(1);
    expect(audio.getDebugSnapshot().capabilities?.supportsHrtf).toBe(true);
    audio.dispose();
  });
});
