import { createModuleToken } from '@ure/core';
import type { Vec3Like, Vector3 } from '@ure/math';

export type AudioPlaybackState = 'stopped' | 'playing' | 'paused';

export type AudioBusId = 'sfx' | 'ambient' | 'voice' | 'ui';

/** Pure PCM generator returning mono (`Float32Array`) or multi-channel arrays in `[-1, 1]`. */
export type AudioClipGenerator = (sampleRate: number) => Float32Array | readonly Float32Array[];

export interface AudioVoiceParams {
  readonly gain: number;
  /** Stereo pan in `[-1 (left), +1 (right)]`. */
  readonly pan: number;
  readonly pitch: number;
  readonly loop: boolean;
  /** Optional low-pass filter cutoff in Hz (`[200, 20000]`). */
  readonly lowpassHz?: number | undefined;
  readonly bus?: AudioBusId | undefined;
}

/**
 * Platform-agnostic low-level audio output backend (URE-TD-001 §16, ADR-0010, ADR-0114).
 * Isolates Web Audio API / native audio differences from core simulation.
 */
export interface IAudioBackend {
  readonly backendId: string;
  initialize(): void;
  unlock?(): boolean;
  setVoiceEndedListener?(listener: ((sourceId: string) => void) | null): void;
  registerProceduralGenerator?(clipId: string, generator: AudioClipGenerator): void;
  registerPcmClip?(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): void;
  startVoice(sourceId: string, clipId: string, params: AudioVoiceParams): void;
  updateVoice(sourceId: string, params: AudioVoiceParams): void;
  pauseVoice(sourceId: string): void;
  resumeVoice(sourceId: string): void;
  stopVoice(sourceId: string): void;
  setMasterVolume(volume: number): void;
  dispose(): void;
}

export interface AudioSourceOptions {
  readonly id: string;
  readonly clipId: string;
  readonly position?: Vec3Like | undefined;
  readonly velocity?: Vec3Like | undefined;
  readonly volume?: number | undefined;
  readonly pitch?: number | undefined;
  readonly loop?: boolean | undefined;
  readonly spatial?: boolean | undefined;
  readonly bus?: AudioBusId | undefined;
  readonly refDistance?: number | undefined;
  readonly maxDistance?: number | undefined;
  readonly rolloffFactor?: number | undefined;
  readonly dopplerFactor?: number | undefined;
  readonly airAbsorption?: number | undefined;
  readonly lowpassHz?: number | undefined;
}

export type AudioOneShotOptions = Omit<AudioSourceOptions, 'id' | 'loop'> & {
  readonly id?: string | undefined;
};

export interface IAudioSource {
  readonly id: string;
  readonly clipId: string;
  readonly position: Vector3;
  readonly velocity: Vector3;
  readonly state: AudioPlaybackState;
  readonly effectiveGain: number;
  readonly effectivePan: number;
  readonly effectivePitch: number;
  readonly effectiveLowpassHz: number;
  volume: number;
  pitch: number;
  loop: boolean;
  spatial: boolean;
  bus: AudioBusId;
  dopplerFactor: number;
  airAbsorption: number;
  lowpassHz: number;
  play(): void;
  pause(): void;
  resume(): void;
  stop(): void;
}

export interface IAudioSystem {
  masterVolume: number;
  muted: boolean;
  unlock(): boolean;
  setBusVolume(bus: AudioBusId, volume: number): void;
  getBusVolume(bus: AudioBusId): number;
  registerProceduralGenerator(clipId: string, generator: AudioClipGenerator): void;
  registerPcmClip(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): void;
  createSource(options: AudioSourceOptions): IAudioSource;
  playOneShot(options: AudioOneShotOptions): IAudioSource;
  getSource(id: string): IAudioSource | undefined;
  removeSource(id: string): boolean;
  setListenerTransform(
    position: Vec3Like,
    forward: Vec3Like,
    up?: Vec3Like,
    velocity?: Vec3Like,
  ): void;
  update(): void;
  dispose(): void;
}

export const AUDIO_TOKEN = createModuleToken<IAudioSystem>(
  'ure.audio.system',
  'Active platform-decoupled spatial audio system',
);
