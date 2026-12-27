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

/** Deterministic headless `IAudioBackend` for Node/Vitest automated verification. */
export class MockAudioBackend implements IAudioBackend {
  public readonly backendId = 'mock-audio';
  public readonly activeVoices = new Map<
    string,
    { clipId: string; params: AudioVoiceParams; paused: boolean }
  >();
  public readonly registeredClips = new Set<string>();
  public readonly busVolumes = new Map<AudioBusId, number>();
  public readonly busMuted = new Map<AudioBusId, boolean>();
  public readonly fadedStops: { sourceId: string; fadeOutSec: number }[] = [];
  public masterVolume = 1;
  public reverbPreset: AudioReverbPreset = 'none';
  public reverbWet = 0;
  public spatialMode: AudioSpatialMode = 'stereo';
  public unlocked = false;
  public suspended = false;
  public disposed = false;
  public currentTime = 0;

  private voiceEndedListener: ((sourceId: string) => void) | null = null;

  public initialize(): void {
    this.disposed = false;
  }

  public unlock(): boolean {
    if (this.disposed) return false;
    this.unlocked = true;
    this.suspended = false;
    return true;
  }

  public suspend(): void {
    this.suspended = true;
  }

  public resumeContext(): void {
    if (!this.disposed) this.suspended = false;
  }

  public setVoiceEndedListener(listener: ((sourceId: string) => void) | null): void {
    this.voiceEndedListener = listener;
  }

  public registerProceduralGenerator(clipId: string, _generator: AudioClipGenerator): void {
    this.registeredClips.add(clipId);
  }

  public registerPcmClip(
    clipId: string,
    _channels: Float32Array | readonly Float32Array[],
    _sampleRate: number,
  ): void {
    this.registeredClips.add(clipId);
  }

  public async decodeAudioClip(clipId: string, _encoded: ArrayBuffer): Promise<boolean> {
    this.registeredClips.add(clipId);
    return true;
  }

  public hasClip(clipId: string): boolean {
    return this.registeredClips.has(clipId);
  }

  public unloadClip(clipId: string): boolean {
    return this.registeredClips.delete(clipId);
  }

  public simulateVoiceEnded(sourceId: string): void {
    if (!this.activeVoices.delete(sourceId)) return;
    this.voiceEndedListener?.(sourceId);
  }

  public startVoice(sourceId: string, clipId: string, params: AudioVoiceParams): void {
    this.activeVoices.set(sourceId, { clipId, params: { ...params }, paused: false });
  }

  public updateVoice(sourceId: string, params: AudioVoiceParams): void {
    const v = this.activeVoices.get(sourceId);
    if (v) v.params = { ...params };
  }

  public pauseVoice(sourceId: string): void {
    const v = this.activeVoices.get(sourceId);
    if (v) v.paused = true;
  }

  public resumeVoice(sourceId: string): void {
    const v = this.activeVoices.get(sourceId);
    if (v) v.paused = false;
  }

  public stopVoice(sourceId: string): void {
    this.activeVoices.delete(sourceId);
  }

  public stopVoiceWithFade(sourceId: string, fadeOutSec: number): void {
    this.fadedStops.push({ sourceId, fadeOutSec });
    this.stopVoice(sourceId);
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = clamp(volume, 0, 2);
  }

  public setBusVolume(bus: AudioBusId, volume: number): void {
    this.busVolumes.set(bus, clamp(volume, 0, 2));
  }

  public setBusMuted(bus: AudioBusId, muted: boolean): void {
    this.busMuted.set(bus, muted);
  }

  public setReverbPreset(preset: AudioReverbPreset, wetLevel: number): void {
    this.reverbPreset = preset;
    this.reverbWet = clamp(wetLevel, 0, 1);
  }

  public setSpatialMode(mode: AudioSpatialMode): void {
    this.spatialMode = mode;
  }

  public getCurrentTime(): number {
    return this.currentTime;
  }

  public getCapabilityInfo(): AudioBackendCapabilities {
    return {
      supportsHrtf: true,
      supportsStereoPanner: true,
      supportsBiquadFilter: true,
      supportsConvolver: true,
      supportsCompressor: true,
      supportsDecodeAudioData: true,
      sampleRate: 44100,
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.activeVoices.clear();
  }
}
