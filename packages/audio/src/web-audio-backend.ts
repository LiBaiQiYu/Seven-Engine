import { clamp } from '@ure/math';
import type {
  AudioBackendCapabilities,
  AudioBusId,
  AudioClipGenerator,
  AudioReverbPreset,
  AudioSpatialMode,
  AudioVoiceParams,
  IAudioBackend,
} from './contracts';
import type { ProceduralSoundPreset } from './procedural-synth';
import { WebAudioClipStore } from './web-audio-clips';
import {
  type PooledVoiceChain,
  type WebAudioBufferLike,
  type WebAudioBufferSourceLike,
  type WebAudioContextLike,
  WebAudioDspGraph,
  setAudioParamSmooth,
} from './web-audio-dsp';
import { applyWebAudioListenerPose } from './web-audio-spatial';

export type { ProceduralSoundPreset } from './procedural-synth';
export type {
  WebAudioAudioListenerLike,
  WebAudioBiquadFilterLike,
  WebAudioBufferLike,
  WebAudioBufferSourceLike,
  WebAudioCompressorNodeLike,
  WebAudioContextLike,
  WebAudioConvolverNodeLike,
  WebAudioGainNodeLike,
  WebAudioNodeLike,
  WebAudioPannerNodeLike,
  WebAudioParamLike,
  WebAudioStereoPannerLike,
} from './web-audio-types';

export interface WebAudioBackendOptions {
  readonly createContext?: (() => WebAudioContextLike | null) | undefined;
  readonly initialMasterVolume?: number | undefined;
  readonly initialSpatialMode?: AudioSpatialMode | undefined;
}

interface ActiveWebVoice {
  readonly clipId: string;
  source: WebAudioBufferSourceLike | null;
  readonly chain: PooledVoiceChain;
  params: AudioVoiceParams;
  paused: boolean;
  fadingOut: boolean;
  startedAt: number;
  pausedOffset: number;
}

function defaultCreateAudioContext(): WebAudioContextLike | null {
  const g = globalThis as unknown as {
    AudioContext?: new () => WebAudioContextLike;
    webkitAudioContext?: new () => WebAudioContextLike;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

/** Real browser Web Audio API spatial backend implementing `IAudioBackend` (ADR-0027, ADR-0114, ADR-0139). */
export class WebAudioBackend implements IAudioBackend {
  public readonly backendId = 'web-audio';

  private readonly createContextFn: () => WebAudioContextLike | null;
  private readonly clips = new WebAudioClipStore();
  private readonly activeVoices = new Map<string, ActiveWebVoice>();
  private readonly busVolumes = new Map<AudioBusId, number>();
  private readonly busMuted = new Map<AudioBusId, boolean>();
  private ctx: WebAudioContextLike | null = null;
  private dsp: WebAudioDspGraph | null = null;
  private masterVolumeValue: number;
  private spatialMode: AudioSpatialMode;
  private listenerPos = { x: 0, y: 0, z: 0 };
  private listenerForward = { x: 0, y: 0, z: -1 };
  private listenerUp = { x: 0, y: 1, z: 0 };
  private reverbPreset: AudioReverbPreset = 'none';
  private reverbWet = 0;
  private voiceEndedListener: ((sourceId: string) => void) | null = null;
  private disposed = false;

  public constructor(options: WebAudioBackendOptions = {}) {
    this.createContextFn = options.createContext ?? defaultCreateAudioContext;
    this.masterVolumeValue = clamp(options.initialMasterVolume ?? 0.72, 0, 2);
    this.spatialMode = options.initialSpatialMode ?? 'stereo';
  }

  public get activeVoiceCount(): number {
    return this.activeVoices.size;
  }

  public get isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  public initialize(): void {
    this.disposed = false;
  }

  public setVoiceEndedListener(listener: ((sourceId: string) => void) | null): void {
    this.voiceEndedListener = listener;
  }

  public unlock(): boolean {
    if (this.disposed) return false;
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {});
    }
    return true;
  }

  public suspend(): void {
    if (this.ctx?.state === 'running') void this.ctx.suspend?.().catch(() => {});
  }

  public resumeContext(): void {
    if (this.ctx?.state === 'suspended') void this.ctx.resume?.().catch(() => {});
  }

  public registerProceduralClip(clipId: string, preset: ProceduralSoundPreset): this {
    this.clips.registerPreset(clipId, preset);
    return this;
  }

  public registerProceduralGenerator(clipId: string, generator: AudioClipGenerator): this {
    this.clips.registerGenerator(clipId, generator);
    return this;
  }

  public registerPcmClip(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): this {
    this.clips.registerPcm(clipId, channels, sampleRate);
    return this;
  }

  public registerAudioBuffer(clipId: string, buffer: WebAudioBufferLike): this {
    this.clips.registerBuffer(clipId, buffer);
    return this;
  }

  public hasClip(clipId: string): boolean {
    return this.clips.hasClip(clipId);
  }

  public unloadClip(clipId: string): boolean {
    return this.clips.unload(clipId);
  }

  public async decodeAudioClip(clipId: string, encoded: ArrayBuffer): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx || typeof ctx.decodeAudioData !== 'function') return false;
    this.clips.registerBuffer(clipId, await ctx.decodeAudioData(encoded.slice(0)));
    return true;
  }

  public setBusVolume(bus: AudioBusId, volume: number): void {
    const v = clamp(volume, 0, 2);
    this.busVolumes.set(bus, v);
    if (bus === 'master') this.setMasterVolume(v);
    else this.dsp?.setBusVolume(bus, this.busMuted.get(bus) ? 0 : v);
  }

  public setBusMuted(bus: AudioBusId, muted: boolean): void {
    this.busMuted.set(bus, muted);
    if (bus === 'master') this.setMasterVolume(muted ? 0 : this.masterVolumeValue);
    else this.dsp?.setBusVolume(bus, muted ? 0 : (this.busVolumes.get(bus) ?? 1));
  }

  public setReverbPreset(preset: AudioReverbPreset, wetLevel: number): void {
    this.reverbPreset = preset;
    this.reverbWet = clamp(wetLevel, 0, 1);
    this.dsp?.setReverbPreset(this.reverbPreset, this.reverbWet);
  }

  public setSpatialMode(mode: AudioSpatialMode): void {
    this.spatialMode = mode;
    if (!this.dsp) return;
    for (const voice of this.activeVoices.values()) {
      const useMode = voice.params.position ? (voice.params.spatialMode ?? mode) : 'stereo';
      this.dsp.reconfigureChainMode(voice.chain, useMode);
      if (voice.chain.usingHrtfNode) {
        this.dsp.updatePannerUnitDir(
          voice.chain,
          voice.params.pan,
          voice.params.position,
          this.listenerPos,
          true,
        );
      } else if (voice.chain.panNode) {
        voice.chain.panNode.pan.value = clamp(voice.params.pan, -1, 1);
      }
    }
  }

  public setListenerPose(
    position: { x: number; y: number; z: number },
    forward?: { x: number; y: number; z: number },
    up?: { x: number; y: number; z: number },
  ): void {
    this.listenerPos = { x: position.x, y: position.y, z: position.z };
    if (forward) {
      this.listenerForward = { x: forward.x, y: forward.y, z: forward.z };
    }
    if (up) {
      this.listenerUp = { x: up.x, y: up.y, z: up.z };
    }
    applyWebAudioListenerPose(
      this.ctx,
      this.listenerPos,
      this.listenerForward,
      this.listenerUp,
      false,
    );
  }

  public getCurrentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  public getCapabilityInfo(): AudioBackendCapabilities {
    const ctx = this.ctx;
    return {
      supportsHrtf: Boolean(ctx ? typeof ctx.createPanner === 'function' : true),
      supportsStereoPanner: Boolean(ctx ? typeof ctx.createStereoPanner === 'function' : true),
      supportsBiquadFilter: Boolean(ctx ? typeof ctx.createBiquadFilter === 'function' : true),
      supportsConvolver: Boolean(this.dsp?.hasConvolver),
      supportsCompressor: Boolean(this.dsp?.hasCompressor),
      supportsDecodeAudioData: Boolean(ctx ? typeof ctx.decodeAudioData === 'function' : true),
      sampleRate: ctx?.sampleRate ?? 44100,
    };
  }

  public startVoice(sourceId: string, clipId: string, params: AudioVoiceParams): void {
    if (this.disposed) return;
    this.stopVoice(sourceId);
    const ctx = this.ensureContext();
    if (!ctx || !this.dsp) return;
    if (ctx.state === 'suspended') void ctx.resume?.().catch(() => {});
    const buffer = this.clips.resolveBuffer(ctx, clipId);
    if (!buffer) return;

    // Non-spatial sources (UI, music, global beds) must bypass HRTF panners and stay centered.
    const chain = this.dsp.acquireChain(
      params.bus ?? 'sfx',
      params.position ? (params.spatialMode ?? this.spatialMode) : 'stereo',
    );
    const now = ctx.currentTime;
    if (chain.filterNode)
      chain.filterNode.frequency.value = clamp(params.lowpassHz ?? 20000, 200, 20000);
    if (chain.panNode && !chain.usingHrtfNode) chain.panNode.pan.value = clamp(params.pan, -1, 1);
    if (chain.usingHrtfNode)
      this.dsp.updatePannerUnitDir(chain, params.pan, params.position, this.listenerPos, true);
    if (chain.reverbSendNode) chain.reverbSendNode.gain.value = clamp(params.reverbSend ?? 0, 0, 1);

    const targetGain = clamp(params.gain, 0, 2);
    if (params.fadeInSec && params.fadeInSec > 0.005 && chain.gainNode.gain.setValueAtTime) {
      chain.gainNode.gain.setValueAtTime(0, now);
      setAudioParamSmooth(chain.gainNode.gain, targetGain, now, params.fadeInSec / 3);
    } else {
      chain.gainNode.gain.value = targetGain;
    }

    const voice: ActiveWebVoice = {
      clipId,
      source: null,
      chain,
      params: { ...params },
      paused: false,
      fadingOut: false,
      startedAt: now,
      pausedOffset: params.offsetSec ?? 0,
    };
    this.activeVoices.set(sourceId, voice);
    this.spawnBufferSource(ctx, sourceId, voice, buffer, Math.max(0, params.offsetSec ?? 0));
  }

  public updateVoice(sourceId: string, params: AudioVoiceParams): void {
    const voice = this.activeVoices.get(sourceId);
    if (!voice || !this.ctx || voice.fadingOut) return;
    voice.params = { ...params };
    const now = this.ctx.currentTime;
    const { chain } = voice;
    if (chain.filterNode)
      setAudioParamSmooth(
        chain.filterNode.frequency,
        clamp(params.lowpassHz ?? 20000, 200, 20000),
        now,
      );
    setAudioParamSmooth(chain.gainNode.gain, clamp(params.gain, 0, 2), now);
    if (chain.usingHrtfNode)
      this.dsp?.updatePannerUnitDir(chain, params.pan, params.position, this.listenerPos);
    else if (chain.panNode) setAudioParamSmooth(chain.panNode.pan, clamp(params.pan, -1, 1), now);
    if (chain.reverbSendNode && params.reverbSend !== undefined)
      setAudioParamSmooth(chain.reverbSendNode.gain, clamp(params.reverbSend, 0, 1), now, 0.04);
    if (voice.source) {
      voice.source.loop = params.loop;
      setAudioParamSmooth(voice.source.playbackRate, clamp(params.pitch, 0.25, 4), now);
    }
  }

  public pauseVoice(sourceId: string): void {
    const voice = this.activeVoices.get(sourceId);
    if (!voice || !this.ctx || voice.paused) return;
    voice.paused = true;
    voice.pausedOffset += Math.max(0, this.ctx.currentTime - voice.startedAt) * voice.params.pitch;
    this.stopSourceNode(voice);
  }

  public resumeVoice(sourceId: string): void {
    const voice = this.activeVoices.get(sourceId);
    if (!voice || !this.ctx || !voice.paused) return;
    const buffer = this.clips.resolveBuffer(this.ctx, voice.clipId);
    if (!buffer) return;
    voice.paused = false;
    const dur = Math.max(0.01, buffer.duration);
    const offset = voice.params.loop
      ? voice.pausedOffset % dur
      : Math.min(dur - 0.01, voice.pausedOffset);
    this.spawnBufferSource(this.ctx, sourceId, voice, buffer, Math.max(0, offset));
  }

  public stopVoiceWithFade(sourceId: string, fadeOutSec: number): void {
    const voice = this.activeVoices.get(sourceId);
    if (!voice || !this.ctx || fadeOutSec <= 0.005 || !voice.source) {
      this.stopVoice(sourceId);
      return;
    }
    voice.fadingOut = true;
    const now = this.ctx.currentTime;
    voice.chain.gainNode.gain.cancelScheduledValues?.(now);
    setAudioParamSmooth(voice.chain.gainNode.gain, 0, now, Math.max(0.01, fadeOutSec / 3));
    try {
      voice.source.stop(now + fadeOutSec + 0.02);
    } catch {
      this.stopVoice(sourceId);
    }
  }

  public stopVoice(sourceId: string): void {
    const voice = this.activeVoices.get(sourceId);
    if (!voice) return;
    this.activeVoices.delete(sourceId);
    this.stopSourceNode(voice);
    this.dsp?.releaseChain(voice.chain);
  }

  public setMasterVolume(volume: number): void {
    this.masterVolumeValue = clamp(volume, 0, 2);
    if (this.dsp && this.ctx)
      setAudioParamSmooth(this.dsp.masterGain.gain, this.masterVolumeValue, this.ctx.currentTime);
  }

  public dispose(): void {
    this.disposed = true;
    for (const id of [...this.activeVoices.keys()]) this.stopVoice(id);
    this.clips.clearBuffers();
    this.voiceEndedListener = null;
    this.dsp?.dispose();
    this.dsp = null;
    if (this.ctx) void this.ctx.close?.().catch(() => {});
    this.ctx = null;
  }

  private ensureContext(): WebAudioContextLike | null {
    if (this.ctx) return this.ctx;
    const created = this.createContextFn();
    if (!created) return null;
    this.ctx = created;
    this.dsp = new WebAudioDspGraph(created, this.masterVolumeValue);
    if (this.reverbPreset !== 'none') this.dsp.setReverbPreset(this.reverbPreset, this.reverbWet);
    applyWebAudioListenerPose(
      created,
      this.listenerPos,
      this.listenerForward,
      this.listenerUp,
      true,
    );
    return created;
  }

  private stopSourceNode(voice: ActiveWebVoice): void {
    if (!voice.source) return;
    voice.source.onended = null;
    try {
      voice.source.stop();
    } catch {
      /* already stopped */
    }
    voice.source.disconnect?.();
    voice.source = null;
  }

  private spawnBufferSource(
    ctx: WebAudioContextLike,
    sourceId: string,
    voice: ActiveWebVoice,
    buffer: WebAudioBufferLike,
    offset: number,
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = voice.params.loop;
    src.playbackRate.value = clamp(voice.params.pitch, 0.25, 4);
    src.connect(voice.chain.filterNode ?? voice.chain.gainNode);
    src.onended = () => {
      if (!voice.paused && voice.source === src) {
        this.activeVoices.delete(sourceId);
        voice.source = null;
        this.dsp?.releaseChain(voice.chain);
        this.voiceEndedListener?.(sourceId);
      }
    };
    voice.source = src;
    voice.startedAt = ctx.currentTime;
    src.start(0, offset);
  }
}
