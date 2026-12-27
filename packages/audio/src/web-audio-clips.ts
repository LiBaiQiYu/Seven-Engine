import type { AudioClipGenerator } from './contracts';
import {
  type ProceduralSoundPreset,
  inferPresetFromClipId,
  synthesizePresetPcm,
} from './procedural-synth';
import type { WebAudioBufferLike, WebAudioContextLike } from './web-audio-types';

interface PcmClipEntry {
  readonly channels: readonly Float32Array[];
  readonly sampleRate: number;
}

function normalizeChannels(
  channels: Float32Array | readonly Float32Array[],
): readonly Float32Array[] {
  return channels instanceof Float32Array ? [channels] : channels;
}

/** Shared buffer cache & procedural/PCM/decoded clip resolver for `WebAudioBackend`. */
export class WebAudioClipStore {
  private readonly buffers = new Map<string, WebAudioBufferLike>();
  private readonly presetBindings = new Map<string, ProceduralSoundPreset>();
  private readonly generators = new Map<string, AudioClipGenerator>();
  private readonly pcmClips = new Map<string, PcmClipEntry>();

  public registerPreset(clipId: string, preset: ProceduralSoundPreset): void {
    this.presetBindings.set(clipId, preset);
    this.generators.delete(clipId);
    this.pcmClips.delete(clipId);
    this.buffers.delete(clipId);
  }

  public registerGenerator(clipId: string, generator: AudioClipGenerator): void {
    this.generators.set(clipId, generator);
    this.pcmClips.delete(clipId);
    this.buffers.delete(clipId);
  }

  public registerPcm(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): void {
    this.pcmClips.set(clipId, {
      channels: normalizeChannels(channels),
      sampleRate: Math.max(8000, sampleRate),
    });
    this.generators.delete(clipId);
    this.buffers.delete(clipId);
  }

  public registerBuffer(clipId: string, buffer: WebAudioBufferLike): void {
    this.buffers.set(clipId, buffer);
  }

  public hasClip(clipId: string): boolean {
    return (
      this.buffers.has(clipId) ||
      this.pcmClips.has(clipId) ||
      this.generators.has(clipId) ||
      this.presetBindings.has(clipId)
    );
  }

  public unload(clipId: string): boolean {
    return this.buffers.delete(clipId);
  }

  public clearBuffers(): void {
    this.buffers.clear();
  }

  public resolveBuffer(ctx: WebAudioContextLike, clipId: string): WebAudioBufferLike | null {
    const cached = this.buffers.get(clipId);
    if (cached) return cached;
    const sampleRate = ctx.sampleRate || 44100;
    const pcmEntry = this.pcmClips.get(clipId);
    if (pcmEntry) {
      const buf = this.buildBuffer(ctx, pcmEntry.channels, pcmEntry.sampleRate);
      if (buf) this.buffers.set(clipId, buf);
      return buf;
    }
    const generator = this.generators.get(clipId);
    if (generator) {
      const buf = this.buildBuffer(ctx, normalizeChannels(generator(sampleRate)), sampleRate);
      if (buf) this.buffers.set(clipId, buf);
      return buf;
    }
    const preset = this.presetBindings.get(clipId) ?? inferPresetFromClipId(clipId);
    const pcm = synthesizePresetPcm(preset, sampleRate);
    const buf = this.buildBuffer(ctx, [pcm], sampleRate);
    if (buf) this.buffers.set(clipId, buf);
    return buf;
  }

  private buildBuffer(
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
}
