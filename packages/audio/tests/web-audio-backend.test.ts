import { describe, expect, it } from 'vitest';
import {
  AudioSystem,
  WebAudioBackend,
  type WebAudioBiquadFilterLike,
  type WebAudioBufferLike,
  type WebAudioBufferSourceLike,
  type WebAudioContextLike,
  type WebAudioGainNodeLike,
  type WebAudioStereoPannerLike,
} from '@ure/audio';

function createFakeAudioContext(): {
  ctx: WebAudioContextLike;
  state: {
    resumed: number;
    closed: number;
    startedSources: number;
    stoppedSources: number;
    decodedBuffers: number;
    lastGain: number;
    lastPan: number;
    lastFilterHz: number;
    lastMasterGain: number;
    lastBufferChannels: number;
    liveSources: WebAudioBufferSourceLike[];
  };
} {
  const state = {
    resumed: 0,
    closed: 0,
    startedSources: 0,
    stoppedSources: 0,
    decodedBuffers: 0,
    lastGain: 0,
    lastPan: 0,
    lastFilterHz: 20000,
    lastMasterGain: 1,
    lastBufferChannels: 0,
    liveSources: [] as WebAudioBufferSourceLike[],
  };
  let ctxState = 'suspended';
  let gainCount = 0;

  const ctx: WebAudioContextLike = {
    sampleRate: 22050,
    currentTime: 0.25,
    get state() {
      return ctxState;
    },
    destination: { connect: () => {} },
    createGain(): WebAudioGainNodeLike {
      const isMaster = gainCount++ === 0;
      const gainParam = {
        value: 1,
        setTargetAtTime(v: number) {
          gainParam.value = v;
          if (isMaster) state.lastMasterGain = v;
          else state.lastGain = v;
        },
      };
      return {
        gain: gainParam,
        connect: () => {},
        disconnect: () => {},
      };
    },
    createStereoPanner(): WebAudioStereoPannerLike {
      const panParam = {
        value: 0,
        setTargetAtTime(v: number) {
          panParam.value = v;
          state.lastPan = v;
        },
      };
      return {
        pan: panParam,
        connect: () => {},
        disconnect: () => {},
      };
    },
    createBiquadFilter(): WebAudioBiquadFilterLike {
      const freqParam = {
        value: 20000,
        setTargetAtTime(v: number) {
          freqParam.value = v;
          state.lastFilterHz = v;
        },
      };
      return {
        type: 'lowpass',
        frequency: freqParam,
        Q: { value: 0.707 },
        connect: () => {},
        disconnect: () => {},
      };
    },
    createBuffer(ch: number, len: number, sr: number): WebAudioBufferLike {
      state.lastBufferChannels = ch;
      const channels = Array.from({ length: ch }, () => new Float32Array(len));
      return {
        duration: len / sr,
        sampleRate: sr,
        getChannelData: (index: number) => channels[index] ?? channels[0] ?? new Float32Array(len),
      };
    },
    createBufferSource(): WebAudioBufferSourceLike {
      const src: WebAudioBufferSourceLike = {
        buffer: null,
        loop: false,
        playbackRate: { value: 1 },
        onended: null,
        connect: () => {},
        disconnect: () => {},
        start: () => {
          state.startedSources++;
        },
        stop: () => {
          state.stoppedSources++;
        },
      };
      state.liveSources.push(src);
      return src;
    },
    async decodeAudioData(): Promise<WebAudioBufferLike> {
      state.decodedBuffers++;
      const data = new Float32Array(256);
      return { duration: 256 / 22050, sampleRate: 22050, getChannelData: () => data };
    },
    async resume(): Promise<void> {
      state.resumed++;
      ctxState = 'running';
    },
    async close(): Promise<void> {
      state.closed++;
      ctxState = 'closed';
    },
  };

  return { ctx, state };
}

describe('@ure/audio WebAudioBackend', () => {
  it('unlocks safely, synthesizes spatial procedural clips, tracks pause/resume, and cleans up on dispose', async () => {
    const { ctx, state } = createFakeAudioContext();
    const backend = new WebAudioBackend({
      createContext: () => ctx,
      initialMasterVolume: 0.75,
    })
      .registerProceduralClip('sfx:fire', 'fire')
      .registerProceduralClip('sfx:move', 'move-click');

    const audio = new AudioSystem(backend);
    expect(backend.isUnlocked).toBe(false);
    expect(backend.unlock()).toBe(true);
    expect(state.resumed).toBe(1);
    expect(backend.isUnlocked).toBe(true);

    const src = audio.createSource({
      id: 'fire-cast',
      clipId: 'sfx:fire',
      position: { x: 6, y: 0, z: 0 },
      volume: 0.9,
      refDistance: 2,
      maxDistance: 20,
      airAbsorption: 0.8,
    });
    audio.setListenerTransform({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
    src.play();
    audio.update();

    expect(backend.activeVoiceCount).toBe(1);
    expect(state.startedSources).toBe(1);
    expect(state.lastPan).toBeGreaterThan(0.9); // Source on listener's right (+X)
    expect(state.lastGain).toBeGreaterThan(0);
    expect(state.lastGain).toBeLessThan(0.9); // Attenuated at 6m distance
    expect(state.lastFilterHz).toBeLessThan(15000); // Low-pass air absorption active

    // Pause -> Resume spawns cleanly at offset; Mute sets master gain to 0
    src.pause();
    expect(state.stoppedSources).toBe(1);
    src.resume();
    expect(state.startedSources).toBe(2);

    audio.muted = true;
    expect(state.lastMasterGain).toBe(0);
    audio.muted = false;
    expect(state.lastMasterGain).toBeCloseTo(1, 3);

    // Custom decoded buffer registration
    expect(await backend.decodeAudioClip('custom-ogg', new ArrayBuffer(16))).toBe(true);
    expect(state.decodedBuffers).toBe(1);

    // Natural onended cleans up voice
    const latest = state.liveSources[state.liveSources.length - 1];
    latest?.onended?.();
    expect(backend.activeVoiceCount).toBe(0);
    expect(src.state).toBe('stopped');

    audio.dispose();
    expect(state.closed).toBe(1);
  });

  it('supports stereo procedural generators and raw PCM clip buffers', () => {
    const { ctx, state } = createFakeAudioContext();
    const backend = new WebAudioBackend({ createContext: () => ctx });
    const audio = new AudioSystem(backend);

    audio.registerProceduralGenerator('stereo:wind', (sr) => {
      const len = Math.round(sr * 0.1);
      const l = new Float32Array(len).fill(0.2);
      const r = new Float32Array(len).fill(-0.2);
      return [l, r];
    });
    audio.registerPcmClip('mono:click', new Float32Array(64).fill(0.5), 22050);

    const wind = audio.createSource({
      id: 'wind',
      clipId: 'stereo:wind',
      spatial: false,
      loop: true,
    });
    wind.play();
    expect(state.lastBufferChannels).toBe(2);

    const shot = audio.playOneShot({ clipId: 'mono:click', spatial: false });
    expect(state.lastBufferChannels).toBe(1);
    const latest = state.liveSources[state.liveSources.length - 1];
    latest?.onended?.();
    expect(shot.state).toBe('stopped');
    expect(audio.getSource(shot.id)).toBeUndefined();

    audio.dispose();
  });
});
