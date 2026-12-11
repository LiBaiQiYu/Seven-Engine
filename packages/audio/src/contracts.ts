import { createModuleToken } from '@ure/core';
import type { Vec3Like, Vector3 } from '@ure/math';

export type AudioPlaybackState = 'stopped' | 'playing' | 'paused';

export interface AudioVoiceParams {
  readonly gain: number;
  /** Stereo pan in `[-1 (left), +1 (right)]`. */
  readonly pan: number;
  readonly pitch: number;
  readonly loop: boolean;
}

/**
 * Platform-agnostic low-level audio output backend (URE-TD-001 §16, ADR-0010).
 * Isolates Web Audio API / native audio differences from core simulation.
 */
export interface IAudioBackend {
  readonly backendId: string;
  initialize(): void;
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
  readonly volume?: number | undefined;
  readonly pitch?: number | undefined;
  readonly loop?: boolean | undefined;
  readonly spatial?: boolean | undefined;
  readonly refDistance?: number | undefined;
  readonly maxDistance?: number | undefined;
  readonly rolloffFactor?: number | undefined;
}

export interface IAudioSource {
  readonly id: string;
  readonly clipId: string;
  readonly position: Vector3;
  readonly state: AudioPlaybackState;
  readonly effectiveGain: number;
  readonly effectivePan: number;
  volume: number;
  pitch: number;
  loop: boolean;
  spatial: boolean;
  play(): void;
  pause(): void;
  resume(): void;
  stop(): void;
}

export interface IAudioSystem {
  masterVolume: number;
  muted: boolean;
  createSource(options: AudioSourceOptions): IAudioSource;
  getSource(id: string): IAudioSource | undefined;
  removeSource(id: string): boolean;
  setListenerTransform(position: Vec3Like, forward: Vec3Like, up?: Vec3Like): void;
  update(): void;
  dispose(): void;
}

export const AUDIO_TOKEN = createModuleToken<IAudioSystem>(
  'ure.audio.system',
  'Active platform-decoupled spatial audio system',
);
