import { clamp } from '@ure/math';
import type { AudioClipGenerator, AudioVoiceParams, IAudioBackend } from './contracts';

/** Deterministic headless `IAudioBackend` for Node/Vitest automated verification. */
export class MockAudioBackend implements IAudioBackend {
  public readonly backendId = 'mock-audio';
  public readonly activeVoices = new Map<
    string,
    { clipId: string; params: AudioVoiceParams; paused: boolean }
  >();
  public readonly registeredClips = new Set<string>();
  public masterVolume = 1;
  public unlocked = false;
  public disposed = false;

  private voiceEndedListener: ((sourceId: string) => void) | null = null;

  public initialize(): void {
    this.disposed = false;
  }

  public unlock(): boolean {
    if (this.disposed) return false;
    this.unlocked = true;
    return true;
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

  public setMasterVolume(volume: number): void {
    this.masterVolume = clamp(volume, 0, 2);
  }

  public dispose(): void {
    this.disposed = true;
    this.activeVoices.clear();
  }
}
