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
