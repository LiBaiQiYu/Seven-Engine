import { createModuleToken } from '@ure/core';
import type { Vec3Like, Vector3 } from '@ure/math';

export type AudioPlaybackState = 'stopped' | 'playing' | 'paused';

export type AudioBusId = 'master' | 'music' | 'sfx' | 'combat' | 'ui' | 'ambient' | 'voice';

export type AudioPriority = 0 | 1 | 2 | 3 | 4;

export type AudioSpatialMode = 'stereo' | 'equalpower' | 'hrtf';

export type AudioDistanceCurve = 'inverse' | 'linear' | 'smoothstep' | 'moba-hybrid';

export type AudioReverbPreset = 'none' | 'canyon' | 'stone-bridge' | 'waterside' | 'chamber';

export type AudioResourceState = 'unloaded' | 'loading' | 'ready' | 'failed';

export type MusicStateId =
  'silent' | 'normal' | 'tension' | 'combat' | 'intense' | 'victory' | 'defeat';

/** Pure PCM generator returning mono (`Float32Array`) or multi-channel arrays in `[-1, 1]`. */
export type AudioClipGenerator = (sampleRate: number) => Float32Array | readonly Float32Array[];

export interface AudioAttenuationProfile {
  readonly id: string;
  readonly curve: AudioDistanceCurve;
  readonly refDistance: number;
  readonly maxDistance: number;
  readonly rolloffFactor: number;
  readonly verticalWeight: number;
  readonly panSoftness: number;
  readonly airAbsorption: number;
  readonly reverbSend: number;
  readonly occlusionEnabled: boolean;
}

export interface AudioOcclusionResult {
  readonly factor: number;
  readonly lowpassHz?: number | undefined;
}

export type AudioOcclusionQuery = (
  sourcePos: Vec3Like,
  listenerPos: Vec3Like,
) => number | AudioOcclusionResult;

export interface AudioReverbZone {
  readonly id: string;
  readonly preset: AudioReverbPreset;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly blendWidth?: number | undefined;
  readonly wetLevel: number;
  readonly priority?: number | undefined;
}

export interface AudioEventDef {
  readonly id: string;
  readonly clips: readonly string[];
  readonly bus: AudioBusId;
  readonly priority: AudioPriority;
  readonly volume?: number | undefined;
  readonly volumeJitter?: number | undefined;
  readonly pitch?: number | undefined;
  readonly pitchJitter?: number | undefined;
  readonly spatial?: boolean | undefined;
  readonly loop?: boolean | undefined;
  readonly attenuation?: string | Partial<AudioAttenuationProfile> | undefined;
  readonly groupId?: string | undefined;
  readonly maxInstances?: number | undefined;
  readonly cooldownMs?: number | undefined;
  readonly coalesceRadius?: number | undefined;
  readonly dopplerFactor?: number | undefined;
  readonly lowpassHz?: number | undefined;
  readonly reverbSend?: number | undefined;
  readonly fadeInSec?: number | undefined;
  readonly fadeOutSec?: number | undefined;
  readonly occlusionEnabled?: boolean | undefined;
}

export interface AudioEventTriggerOptions {
  readonly id?: string | undefined;
  readonly position?: Vec3Like | undefined;
  readonly velocity?: Vec3Like | undefined;
  readonly direction?: Vec3Like | undefined;
  readonly volume?: number | undefined;
  readonly volumeScale?: number | undefined;
  readonly pitch?: number | undefined;
  readonly pitchScale?: number | undefined;
  readonly priority?: AudioPriority | undefined;
  readonly spatial?: boolean | undefined;
  readonly loop?: boolean | undefined;
  readonly clipIndex?: number | undefined;
  readonly fadeInSec?: number | undefined;
  readonly fadeOutSec?: number | undefined;
  readonly reverbSend?: number | undefined;
}

export interface AudioResourceEntry {
  readonly clipId: string;
  readonly kind: 'procedural' | 'pcm' | 'preset' | 'url' | 'buffer';
  readonly state: AudioResourceState;
  readonly bytes: number;
  readonly refCount: number;
  readonly pinned: boolean;
  readonly lastUsedSeq: number;
  readonly urls?: readonly string[] | undefined;
  readonly error?: string | undefined;
}

export interface AudioBackendCapabilities {
  readonly supportsHrtf: boolean;
  readonly supportsStereoPanner: boolean;
  readonly supportsBiquadFilter: boolean;
  readonly supportsConvolver: boolean;
  readonly supportsCompressor: boolean;
  readonly supportsDecodeAudioData: boolean;
  readonly sampleRate: number;
}

export interface AudioVoiceParams {
  readonly gain: number;
  /** Stereo pan in `[-1 (left), +1 (right)]`. */
  readonly pan: number;
  readonly pitch: number;
  readonly loop: boolean;
  /** Optional low-pass filter cutoff in Hz (`[200, 20000]`). */
  readonly lowpassHz?: number | undefined;
  readonly bus?: AudioBusId | undefined;
  readonly position?: Vec3Like | undefined;
  readonly reverbSend?: number | undefined;
  readonly spatialMode?: AudioSpatialMode | undefined;
  readonly fadeInSec?: number | undefined;
  readonly offsetSec?: number | undefined;
}

/**
 * Platform-agnostic low-level audio output backend (URE-TD-001 §16, ADR-0010, ADR-0114, ADR-0139).
 * Isolates Web Audio API / native audio differences from core simulation.
 */
export interface IAudioBackend {
  readonly backendId: string;
  initialize(): void;
  unlock?(): boolean;
  suspend?(): void;
  resumeContext?(): void;
  setVoiceEndedListener?(listener: ((sourceId: string) => void) | null): void;
  registerProceduralGenerator?(clipId: string, generator: AudioClipGenerator): void;
  registerPcmClip?(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): void;
  decodeAudioClip?(clipId: string, encoded: ArrayBuffer): Promise<boolean>;
  hasClip?(clipId: string): boolean;
  unloadClip?(clipId: string): boolean;
  startVoice(sourceId: string, clipId: string, params: AudioVoiceParams): void;
  updateVoice(sourceId: string, params: AudioVoiceParams): void;
  pauseVoice(sourceId: string): void;
  resumeVoice(sourceId: string): void;
  stopVoice(sourceId: string): void;
  stopVoiceWithFade?(sourceId: string, fadeOutSec: number): void;
  setMasterVolume(volume: number): void;
  setBusVolume?(bus: AudioBusId, volume: number): void;
  setBusMuted?(bus: AudioBusId, muted: boolean): void;
  setReverbPreset?(preset: AudioReverbPreset, wetLevel: number): void;
  setSpatialMode?(mode: AudioSpatialMode): void;
  setListenerPose?(position: Vec3Like, forward: Vec3Like, up?: Vec3Like): void;
  getCurrentTime?(): number;
  getCapabilityInfo?(): AudioBackendCapabilities;
  dispose(): void;
}

export interface AudioSourceOptions {
  readonly id: string;
  readonly clipId: string;
  readonly position?: Vec3Like | undefined;
  readonly velocity?: Vec3Like | undefined;
  readonly direction?: Vec3Like | undefined;
  readonly volume?: number | undefined;
  readonly pitch?: number | undefined;
  readonly loop?: boolean | undefined;
  readonly spatial?: boolean | undefined;
  readonly bus?: AudioBusId | undefined;
  readonly priority?: AudioPriority | undefined;
  readonly eventId?: string | undefined;
  readonly groupId?: string | undefined;
  readonly attenuation?: string | Partial<AudioAttenuationProfile> | undefined;
  readonly distanceCurve?: AudioDistanceCurve | undefined;
  readonly refDistance?: number | undefined;
  readonly maxDistance?: number | undefined;
  readonly rolloffFactor?: number | undefined;
  readonly verticalWeight?: number | undefined;
  readonly panSoftness?: number | undefined;
  readonly dopplerFactor?: number | undefined;
  readonly airAbsorption?: number | undefined;
  readonly lowpassHz?: number | undefined;
  readonly reverbSend?: number | undefined;
  readonly fadeInSec?: number | undefined;
  readonly fadeOutSec?: number | undefined;
  readonly spatialMode?: AudioSpatialMode | undefined;
  readonly occlusionEnabled?: boolean | undefined;
  readonly coneInnerAngleRad?: number | undefined;
  readonly coneOuterAngleRad?: number | undefined;
  readonly coneOuterGain?: number | undefined;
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
  readonly effectiveOcclusion: number;
  readonly priority: AudioPriority;
  readonly eventId: string | undefined;
  readonly groupId: string | undefined;
  volume: number;
  pitch: number;
  loop: boolean;
  spatial: boolean;
  bus: AudioBusId;
  dopplerFactor: number;
  airAbsorption: number;
  lowpassHz: number;
  reverbSend: number;
  occlusionEnabled: boolean;
  play(): void;
  pause(): void;
  resume(): void;
  stop(): void;
  fadeOutAndStop?(fadeOutSec?: number): void;
}

export interface MusicLayerSpec {
  readonly id: string;
  readonly clipId: string;
  readonly gainsByState: Partial<Record<MusicStateId, number>>;
}

export interface MusicTrackConfig {
  readonly bpm: number;
  readonly beatsPerBar?: number | undefined;
  readonly totalBars?: number | undefined;
  readonly layers: readonly MusicLayerSpec[];
  readonly stingers?: Partial<Record<'victory' | 'defeat', string>> | undefined;
  readonly upgradeDelaySec?: number | undefined;
  readonly downgradeHoldSec?: number | undefined;
  readonly defaultFadeSec?: number | undefined;
  readonly stingerFadeOutSec?: number | undefined;
}

export interface MusicDebugState {
  readonly currentState: MusicStateId;
  readonly targetState: MusicStateId;
  readonly pendingState: MusicStateId | null;
  readonly bar: number;
  readonly beat: number;
  readonly playing: boolean;
  readonly layerGains: Readonly<Record<string, number>>;
  readonly activeStinger: 'victory' | 'defeat' | null;
}

export interface AudioMixerSnapshot {
  readonly masterVolume: number;
  readonly muted: boolean;
  readonly combatEnergy: number;
  readonly busVolumes: Readonly<Record<AudioBusId, number>>;
  readonly busMuted: Readonly<Record<AudioBusId, boolean>>;
  readonly effectiveBusGains: Readonly<Record<AudioBusId, number>>;
}

export interface AudioDebugVoiceInfo {
  readonly id: string;
  readonly clipId: string;
  readonly eventId: string | undefined;
  readonly bus: AudioBusId;
  readonly priority: AudioPriority;
  readonly state: AudioPlaybackState;
  readonly spatial: boolean;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly effectiveGain: number;
  readonly effectivePan: number;
  readonly effectiveLowpassHz: number;
  readonly occlusion: number;
  readonly maxDistance: number;
}

export interface AudioDebugSnapshot {
  readonly backendId: string;
  readonly unlocked: boolean;
  readonly suspended: boolean;
  readonly spatialMode: AudioSpatialMode;
  readonly activeVoiceCount: number;
  readonly maxVoices: number;
  readonly peakActiveVoices: number;
  readonly culledCount: number;
  readonly coalescedCount: number;
  readonly stolenCount: number;
  readonly listener: {
    readonly position: { readonly x: number; readonly y: number; readonly z: number };
    readonly forward: { readonly x: number; readonly y: number; readonly z: number };
    readonly right: { readonly x: number; readonly y: number; readonly z: number };
  };
  readonly reverb: {
    readonly preset: AudioReverbPreset;
    readonly wetLevel: number;
    readonly activeZoneId: string | null;
  };
  readonly mixer: AudioMixerSnapshot;
  readonly music: MusicDebugState;
  readonly resources: {
    readonly total: number;
    readonly ready: number;
    readonly loading: number;
    readonly failed: number;
    readonly estimatedBytes: number;
  };
  readonly capabilities: AudioBackendCapabilities | null;
  readonly voices: readonly AudioDebugVoiceInfo[];
}

export interface AudioSystemOptions {
  readonly maxVoices?: number | undefined;
  readonly maxOneShots?: number | undefined;
  readonly cullGainThreshold?: number | undefined;
  readonly spatialMode?: AudioSpatialMode | undefined;
  readonly defaultReverbPreset?: AudioReverbPreset | undefined;
  readonly defaultReverbWet?: number | undefined;
  readonly seed?: number | undefined;
}

export interface IAudioSystem {
  masterVolume: number;
  muted: boolean;
  unlock(): boolean;
  suspend?(): void;
  resumeContext?(): void;
  setBusVolume(bus: AudioBusId, volume: number): void;
  getBusVolume(bus: AudioBusId): number;
  setBusMuted?(bus: AudioBusId, muted: boolean): void;
  isBusMuted?(bus: AudioBusId): boolean;
  setSpatialMode?(mode: AudioSpatialMode): void;
  getSpatialMode?(): AudioSpatialMode;
  registerProceduralGenerator(clipId: string, generator: AudioClipGenerator): void;
  registerPcmClip(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): void;
  registerUrlClip?(
    clipId: string,
    urls: string | readonly string[],
    options?: { readonly pinned?: boolean | undefined },
  ): void;
  preloadClips?(clipIds: readonly string[]): Promise<void>;
  registerEvent?(def: AudioEventDef): void;
  registerEvents?(defs: readonly AudioEventDef[]): void;
  triggerEvent?(eventId: string, options?: AudioEventTriggerOptions): IAudioSource | null;
  setOcclusionQuery?(query: AudioOcclusionQuery | null): void;
  addReverbZone?(zone: AudioReverbZone): void;
  removeReverbZone?(zoneId: string): boolean;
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
  getDebugSnapshot?(): AudioDebugSnapshot;
  update(dt?: number): void;
  dispose(): void;
}

export const AUDIO_TOKEN = createModuleToken<IAudioSystem>(
  'ure.audio.system',
  'Active platform-decoupled spatial audio system',
);
