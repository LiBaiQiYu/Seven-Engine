import { describe, expect, it } from 'vitest';
import {
  AudioSystem,
  WebAudioBackend,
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
    lastMasterGain: number;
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
    lastMasterGain: 1,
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
    createBuffer(_ch: number, len: number, sr: number): WebAudioBufferLike {
      const data = new Float32Array(len);
      return {
        duration: len / sr,
        sampleRate: sr,
        getChannelData: () => data,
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
    });
    audio.setListenerTransform({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
    src.play();
    audio.update();

    expect(backend.activeVoiceCount).toBe(1);
    expect(state.startedSources).toBe(1);
    expect(state.lastPan).toBeGreaterThan(0.9); // Source on listener's right (+X)
    expect(state.lastGain).toBeGreaterThan(0);
    expect(state.lastGain).toBeLessThan(0.9); // Attenuated at 6m distance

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

    audio.dispose();
    expect(state.closed).toBe(1);
  });
});
