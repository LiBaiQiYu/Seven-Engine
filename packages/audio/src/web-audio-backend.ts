import { clamp } from '@ure/math';
import type { AudioClipGenerator, AudioVoiceParams, IAudioBackend } from './contracts';
import {
  type ProceduralSoundPreset,
  inferPresetFromClipId,
  synthesizePresetPcm,
} from './procedural-synth';

export type { ProceduralSoundPreset } from './procedural-synth';

export interface WebAudioParamLike {
  value: number;
  setTargetAtTime?(target: number, startTime: number, timeConstant: number): void;
}

export interface WebAudioNodeLike {
  connect(destination: WebAudioNodeLike): unknown;
  disconnect?(): void;
}

export interface WebAudioGainNodeLike extends WebAudioNodeLike {
  readonly gain: WebAudioParamLike;
}

export interface WebAudioStereoPannerLike extends WebAudioNodeLike {
  readonly pan: WebAudioParamLike;
}

export interface WebAudioBiquadFilterLike extends WebAudioNodeLike {
  type: string;
  readonly frequency: WebAudioParamLike;
  readonly Q: WebAudioParamLike;
}

export interface WebAudioBufferLike {
  readonly duration: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface WebAudioBufferSourceLike extends WebAudioNodeLike {
  buffer: WebAudioBufferLike | null;
  loop: boolean;
  readonly playbackRate: WebAudioParamLike;
  onended: (() => void) | null;
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
}

export interface WebAudioContextLike {
  readonly sampleRate: number;
  readonly currentTime: number;
  readonly state: string;
  readonly destination: WebAudioNodeLike;
  createGain(): WebAudioGainNodeLike;
  createStereoPanner?(): WebAudioStereoPannerLike;
  createBiquadFilter?(): WebAudioBiquadFilterLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): WebAudioBufferLike;
  createBufferSource(): WebAudioBufferSourceLike;
  decodeAudioData?(audioData: ArrayBuffer): Promise<WebAudioBufferLike>;
  resume?(): Promise<void>;
  close?(): Promise<void>;
}

export interface WebAudioBackendOptions {
  /** Injectable AudioContext factory for headless deterministic testing or custom host routing. */
  readonly createContext?: (() => WebAudioContextLike | null) | undefined;
  /** Default master output volume `[0, 2]` (default `0.72`). */
  readonly initialMasterVolume?: number | undefined;
}

interface ActiveWebVoice {
  readonly clipId: string;
  source: WebAudioBufferSourceLike | null;
  readonly filterNode: WebAudioBiquadFilterLike | null;
  readonly gainNode: WebAudioGainNodeLike;
  readonly panNode: WebAudioStereoPannerLike | null;
  params: AudioVoiceParams;
  paused: boolean;
  startedAt: number;
  pausedOffset: number;
}

interface PcmClipEntry {
  readonly channels: readonly Float32Array[];
  readonly sampleRate: number;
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

function setAudioParamSmooth(param: WebAudioParamLike, value: number, now: number): void {
  if (typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(value, now, 0.015);
  } else {
    param.value = value;
  }
}

function normalizeChannels(
  channels: Float32Array | readonly Float32Array[],
): readonly Float32Array[] {
  return channels instanceof Float32Array ? [channels] : channels;
}

/**
 * Real browser Web Audio API spatial backend implementing `IAudioBackend` (ADR-0027, ADR-0114):
 * - Low-pass air-absorption/head-shadow filtering + stereo panning + distance attenuation
 * - Mono/stereo custom procedural generators, raw PCM clips, presets, and `decodeAudioData`
 * - Autoplay-policy-safe lazy unlock & 100% deterministic headless testing via `createContext`
 */
export class WebAudioBackend implements IAudioBackend {
  public readonly backendId = 'web-audio';

  private readonly createContextFn: () => WebAudioContextLike | null;
  private ctx: WebAudioContextLike | null = null;
  private masterGain: WebAudioGainNodeLike | null = null;
  private masterVolumeValue: number;
  private readonly buffers = new Map<string, WebAudioBufferLike>();
  private readonly presetBindings = new Map<string, ProceduralSoundPreset>();
  private readonly generators = new Map<string, AudioClipGenerator>();
  private readonly pcmClips = new Map<string, PcmClipEntry>();
  private readonly activeVoices = new Map<string, ActiveWebVoice>();
  private voiceEndedListener: ((sourceId: string) => void) | null = null;
  private disposed = false;

  public constructor(options: WebAudioBackendOptions = {}) {
    this.createContextFn = options.createContext ?? defaultCreateAudioContext;
    this.masterVolumeValue = clamp(options.initialMasterVolume ?? 0.72, 0, 2);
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

  /** Must be called inside a user pointer/keyboard gesture to satisfy browser autoplay policy. */
  public unlock(): boolean {
    if (this.disposed) return false;
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {});
    }
    return true;
  }

  public registerProceduralClip(clipId: string, preset: ProceduralSoundPreset): this {
    this.presetBindings.set(clipId, preset);
    this.generators.delete(clipId);
    this.pcmClips.delete(clipId);
    this.buffers.delete(clipId);
    return this;
  }

  public registerProceduralGenerator(clipId: string, generator: AudioClipGenerator): this {
    this.generators.set(clipId, generator);
    this.pcmClips.delete(clipId);
    this.buffers.delete(clipId);
    return this;
  }

  public registerPcmClip(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): this {
    this.pcmClips.set(clipId, {
      channels: normalizeChannels(channels),
      sampleRate: Math.max(8000, sampleRate),
    });
    this.generators.delete(clipId);
    this.buffers.delete(clipId);
    return this;
  }

  public registerAudioBuffer(clipId: string, buffer: WebAudioBufferLike): this {
    this.buffers.set(clipId, buffer);
    return this;
  }

  public async decodeAudioClip(clipId: string, encoded: ArrayBuffer): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx || typeof ctx.decodeAudioData !== 'function') return false;
    const buf = await ctx.decodeAudioData(encoded.slice(0));
    this.buffers.set(clipId, buf);
    return true;
  }

  public startVoice(sourceId: string, clipId: string, params: AudioVoiceParams): void {
    if (this.disposed) return;
    this.stopVoice(sourceId);

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {});
    }

    const buffer = this.resolveBuffer(ctx, clipId);
    if (!buffer) return;

    const filterNode =
      typeof ctx.createBiquadFilter === 'function' ? ctx.createBiquadFilter() : null;
    const gainNode = ctx.createGain();
    const panNode = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

    if (filterNode) {
      filterNode.type = 'lowpass';
      filterNode.Q.value = 0.707;
      filterNode.frequency.value = clamp(params.lowpassHz ?? 20000, 200, 20000);
      filterNode.connect(gainNode);
    }
    if (panNode) {
      panNode.pan.value = clamp(params.pan, -1, 1);
      gainNode.connect(panNode);
      panNode.connect(this.masterGain);
    } else {
      gainNode.connect(this.masterGain);
    }
    gainNode.gain.value = clamp(params.gain, 0, 2);

    const voice: ActiveWebVoice = {
      clipId,
      source: null,
      filterNode,
      gainNode,
      panNode,
      params: { ...params },
      paused: false,
      startedAt: ctx.currentTime,
      pausedOffset: 0,
    };
    this.activeVoices.set(sourceId, voice);
    this.spawnBufferSource(ctx, sourceId, voice, buffer, 0);
  }

  public updateVoice(sourceId: string, params: AudioVoiceParams): void {
    const voice = this.activeVoices.get(sourceId);
    const ctx = this.ctx;
    if (!voice || !ctx) return;
    voice.params = { ...params };
    const now = ctx.currentTime;
    if (voice.filterNode) {
      setAudioParamSmooth(
        voice.filterNode.frequency,
        clamp(params.lowpassHz ?? 20000, 200, 20000),
        now,
      );
    }
    setAudioParamSmooth(voice.gainNode.gain, clamp(params.gain, 0, 2), now);
    if (voice.panNode) {
      setAudioParamSmooth(voice.panNode.pan, clamp(params.pan, -1, 1), now);
    }
    if (voice.source) {
      voice.source.loop = params.loop;
      setAudioParamSmooth(voice.source.playbackRate, clamp(params.pitch, 0.25, 4), now);
    }
  }

  public pauseVoice(sourceId: string): void {
    const voice = this.activeVoices.get(sourceId);
    const ctx = this.ctx;
    if (!voice || !ctx || voice.paused) return;
    voice.paused = true;
    voice.pausedOffset += Math.max(0, ctx.currentTime - voice.startedAt) * voice.params.pitch;
    if (voice.source) {
      voice.source.onended = null;
      try {
        voice.source.stop();
      } catch {
        // Ignore already-stopped source
      }
      voice.source.disconnect?.();
      voice.source = null;
    }
  }

  public resumeVoice(sourceId: string): void {
    const voice = this.activeVoices.get(sourceId);
    const ctx = this.ctx;
    if (!voice || !ctx || !voice.paused) return;
    const buffer = this.resolveBuffer(ctx, voice.clipId);
    if (!buffer) return;
    voice.paused = false;
    const dur = Math.max(0.01, buffer.duration);
    const offset = voice.params.loop
      ? voice.pausedOffset % dur
      : Math.min(dur - 0.01, voice.pausedOffset);
    voice.startedAt = ctx.currentTime;
    this.spawnBufferSource(ctx, sourceId, voice, buffer, Math.max(0, offset));
  }

  public stopVoice(sourceId: string): void {
    const voice = this.activeVoices.get(sourceId);
    if (!voice) return;
    this.activeVoices.delete(sourceId);
    if (voice.source) {
      voice.source.onended = null;
      try {
        voice.source.stop();
      } catch {
        // Ignore already-stopped source
      }
      voice.source.disconnect?.();
      voice.source = null;
    }
    voice.filterNode?.disconnect?.();
    voice.gainNode.disconnect?.();
    voice.panNode?.disconnect?.();
  }

  public setMasterVolume(volume: number): void {
    this.masterVolumeValue = clamp(volume, 0, 2);
    if (this.masterGain && this.ctx) {
      setAudioParamSmooth(this.masterGain.gain, this.masterVolumeValue, this.ctx.currentTime);
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const id of [...this.activeVoices.keys()]) {
      this.stopVoice(id);
    }
    this.buffers.clear();
    this.voiceEndedListener = null;
    if (this.ctx && typeof this.ctx.close === 'function') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
  }

  private ensureContext(): WebAudioContextLike | null {
    if (this.ctx) return this.ctx;
    const created = this.createContextFn();
    if (!created) return null;
    this.ctx = created;
    const gain = created.createGain();
    gain.gain.value = this.masterVolumeValue;
    gain.connect(created.destination);
    this.masterGain = gain;
    return created;
  }

  private buildBufferFromChannels(
    ctx: WebAudioContextLike,
    channels: readonly Float32Array[],
    sampleRate: number,
  ): WebAudioBufferLike | null {
    const first = channels[0];
    if (!first || first.length === 0) return null;
    const count = Math.min(2, channels.length);
    const buf = ctx.createBuffer(count, first.length, sampleRate);
    for (let ch = 0; ch < count; ch++) {
      const src = channels[ch] ?? first;
      const dst = buf.getChannelData(ch);
      if (src.length === dst.length) dst.set(src);
      else dst.set(src.subarray(0, Math.min(src.length, dst.length)));
    }
    return buf;
  }

  private resolveBuffer(ctx: WebAudioContextLike, clipId: string): WebAudioBufferLike | null {
    const cached = this.buffers.get(clipId);
    if (cached) return cached;
    const sampleRate = ctx.sampleRate || 44100;
    const pcmEntry = this.pcmClips.get(clipId);
    if (pcmEntry) {
      const buf = this.buildBufferFromChannels(ctx, pcmEntry.channels, pcmEntry.sampleRate);
      if (buf) this.buffers.set(clipId, buf);
      return buf;
    }
    const generator = this.generators.get(clipId);
    if (generator) {
      const buf = this.buildBufferFromChannels(
        ctx,
        normalizeChannels(generator(sampleRate)),
        sampleRate,
      );
      if (buf) this.buffers.set(clipId, buf);
      return buf;
    }
    const preset = this.presetBindings.get(clipId) ?? inferPresetFromClipId(clipId);
    const pcm = synthesizePresetPcm(preset, sampleRate);
    const buf = this.buildBufferFromChannels(ctx, [pcm], sampleRate);
    if (buf) this.buffers.set(clipId, buf);
    return buf;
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
    src.connect(voice.filterNode ?? voice.gainNode);
    src.onended = () => {
      if (!voice.paused && voice.source === src) {
        this.activeVoices.delete(sourceId);
        voice.filterNode?.disconnect?.();
        voice.gainNode.disconnect?.();
        voice.panNode?.disconnect?.();
        this.voiceEndedListener?.(sourceId);
      }
    };
    voice.source = src;
    voice.startedAt = ctx.currentTime;
    src.start(0, offset);
  }
}
