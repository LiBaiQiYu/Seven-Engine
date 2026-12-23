import { describe, expect, it } from 'vitest';
import { AUDIO_TOKEN, AudioModule, AudioSystem, MockAudioBackend } from '@ure/audio';
import { Engine, LogLevel, ManualClock } from '@ure/core';

describe('@ure/audio AudioSystem, AudioSource & 3D spatialization', () => {
  it('supports play, pause, resume, stop, master volume, and mute through MockAudioBackend', () => {
    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend);

    const src = audio.createSource({
      id: 'ui-click',
      clipId: 'chime',
      spatial: false,
      volume: 0.8,
      loop: false,
    });

    expect(src.state).toBe('stopped');
    src.play();
    expect(src.state).toBe('playing');
    expect(backend.activeVoices.has('ui-click')).toBe(true);

    audio.update();
    expect(src.effectiveGain).toBeCloseTo(0.8, 5);
    expect(src.effectivePan).toBeCloseTo(0, 5);

    src.pause();
    expect(src.state).toBe('paused');
    expect(backend.activeVoices.get('ui-click')?.paused).toBe(true);

    src.resume();
    expect(src.state).toBe('playing');
    expect(backend.activeVoices.get('ui-click')?.paused).toBe(false);

    audio.masterVolume = 0.5;
    audio.update();
    expect(src.effectiveGain).toBeCloseTo(0.4, 5);

    audio.muted = true;
    audio.update();
    expect(src.effectiveGain).toBe(0);
    expect(backend.masterVolume).toBe(0);

    src.stop();
    expect(src.state).toBe('stopped');
    expect(backend.activeVoices.has('ui-click')).toBe(false);

    audio.dispose();
    expect(backend.disposed).toBe(true);
  });

  it('computes 3D inverse-distance rolloff and right-handed stereo panning accurately', () => {
    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend);

    // Listener at origin facing -Z (so +X is right, -X is left)
    audio.setListenerTransform({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });

    const rightSrc = audio.createSource({
      id: 'right',
      clipId: 'hum',
      position: { x: 2, y: 0, z: 0 },
      refDistance: 1,
      maxDistance: 20,
      rolloffFactor: 1,
    });
    const leftFarSrc = audio.createSource({
      id: 'left-far',
      clipId: 'hum',
      position: { x: -10, y: 0, z: 0 },
      refDistance: 1,
      maxDistance: 20,
      rolloffFactor: 1,
    });
    const silentSrc = audio.createSource({
      id: 'beyond',
      clipId: 'hum',
      position: { x: 0, y: 0, z: -25 },
      refDistance: 1,
      maxDistance: 20,
    });

    rightSrc.play();
    leftFarSrc.play();
    silentSrc.play();
    audio.update();

    expect(rightSrc.effectivePan).toBeCloseTo(1, 5);
    expect(leftFarSrc.effectivePan).toBeCloseTo(-1, 5);
    expect(rightSrc.effectiveGain).toBeGreaterThan(leftFarSrc.effectiveGain);
    expect(leftFarSrc.effectiveGain).toBeGreaterThan(0);
    expect(silentSrc.effectiveGain).toBe(0);

    audio.dispose();
  });

  it('supports bus mixing, rear-hemisphere head shadow, air absorption, and Doppler pitch shift', () => {
    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend);
    audio.listener.speedOfSound = 40;
    audio.setListenerTransform({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });

    const ambient = audio.createSource({
      id: 'amb',
      clipId: 'forest',
      spatial: false,
      bus: 'ambient',
      volume: 1,
      loop: true,
    });
    const front = audio.createSource({
      id: 'front',
      clipId: 'chirp',
      bus: 'voice',
      position: { x: 0, y: 0, z: -2 },
      refDistance: 1.5,
      maxDistance: 16,
      airAbsorption: 0.8,
      dopplerFactor: 1,
    });
    const behind = audio.createSource({
      id: 'behind',
      clipId: 'chirp',
      bus: 'voice',
      position: { x: 0, y: 0, z: 2 },
      refDistance: 1.5,
      maxDistance: 16,
      airAbsorption: 0.8,
      dopplerFactor: 1,
    });

    audio.setBusVolume('ambient', 0.3);
    audio.setBusVolume('voice', 0.8);
    expect(audio.getBusVolume('ambient')).toBeCloseTo(0.3, 5);
    expect(audio.getBusVolume('voice')).toBeCloseTo(0.8, 5);

    ambient.play();
    front.play();
    behind.play();
    audio.update();

    expect(ambient.effectiveGain).toBeCloseTo(0.3, 5);
    // Behind listener gets lower gain and lower low-pass cutoff due to head shadow.
    expect(behind.effectiveGain).toBeLessThan(front.effectiveGain);
    expect(behind.effectiveLowpassHz).toBeLessThan(front.effectiveLowpassHz);
    expect(behind.effectiveLowpassHz).toBeLessThan(5000);

    // Doppler: approaching (-Z toward origin = +Z velocity) raises pitch; receding lowers it.
    front.velocity.set(0, 0, 8);
    behind.velocity.set(0, 0, 8);
    audio.update();
    expect(front.effectivePitch).toBeGreaterThan(1.1);
    expect(behind.effectivePitch).toBeLessThan(0.9);

    audio.dispose();
  });

  it('spatializes playOneShot immediately, cleans up on natural end, and caps concurrency', () => {
    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend);
    expect(audio.unlock()).toBe(true);
    expect(backend.unlocked).toBe(true);

    audio.registerProceduralGenerator(
      'custom:ping',
      (sr) => new Float32Array(Math.round(sr * 0.05)),
    );
    expect(backend.registeredClips.has('custom:ping')).toBe(true);

    audio.setListenerTransform({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
    const shot = audio.playOneShot({
      id: 'shot-right',
      clipId: 'custom:ping',
      position: { x: 5, y: 0, z: 0 },
      refDistance: 1,
      maxDistance: 20,
      airAbsorption: 0.7,
      bus: 'voice',
    });

    // Immediate first-frame spatialization (no unattenuated pop before audio.update()).
    const started = backend.activeVoices.get('shot-right');
    expect(started).toBeDefined();
    expect(started?.params.pan).toBeCloseTo(1, 5);
    expect(started?.params.gain).toBeLessThan(0.5);
    expect(started?.params.lowpassHz).toBeLessThan(20000);

    backend.simulateVoiceEnded('shot-right');
    expect(shot.state).toBe('stopped');
    expect(audio.getSource('shot-right')).toBeUndefined();

    // Concurrency cap evicts oldest one-shots.
    for (let i = 0; i < 30; i++) {
      audio.playOneShot({ clipId: 'custom:ping', spatial: false });
    }
    expect(backend.activeVoices.size).toBeLessThanOrEqual(24);

    audio.dispose();
  });

  it('integrates AudioModule with Engine via AUDIO_TOKEN', async () => {
    const backend = new MockAudioBackend();
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });
    engine.registerModule(new AudioModule(backend));
    await engine.initialize();
    engine.start();

    const audio = engine.resolve(AUDIO_TOKEN);
    const s = audio.createSource({ id: 'bgm', clipId: 'theme', spatial: false, loop: true });
    s.play();
    engine.tick(1 / 60);
    expect(backend.activeVoices.get('bgm')?.params.gain).toBeCloseTo(1, 5);

    engine.dispose();
    expect(backend.disposed).toBe(true);
    expect(backend.activeVoices.size).toBe(0);
  });
});
