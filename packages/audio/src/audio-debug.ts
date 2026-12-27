import type { Vector3 } from '@ure/math';
import type {
  AudioDebugSnapshot,
  AudioDebugVoiceInfo,
  AudioSpatialMode,
  IAudioBackend,
} from './contracts';
import type { AudioListener, AudioSource } from './audio-source';
import type { AudioMixer } from './mixer';
import type { DynamicMusicEngine } from './music-engine';
import type { AudioResourceManager } from './resource-manager';
import type { ReverbZoneEvalOutput } from './spatial';
import type { AudioVoiceManager } from './voice-manager';

export function buildAudioDebugSnapshot(params: {
  readonly backend: IAudioBackend;
  readonly unlocked: boolean;
  readonly suspended: boolean;
  readonly spatialMode: AudioSpatialMode;
  readonly listener: AudioListener;
  readonly listenerRight: Vector3;
  readonly reverb: ReverbZoneEvalOutput;
  readonly mixer: AudioMixer;
  readonly music: DynamicMusicEngine;
  readonly resources: AudioResourceManager;
  readonly voiceManager: AudioVoiceManager;
  readonly sources: ReadonlyMap<string, AudioSource>;
}): AudioDebugSnapshot {
  const voices: AudioDebugVoiceInfo[] = [];
  for (const s of params.sources.values()) {
    if (s.state === 'stopped') continue;
    voices.push({
      id: s.id,
      clipId: s.clipId,
      eventId: s.eventId,
      bus: s.bus,
      priority: s.priority,
      state: s.state,
      spatial: s.spatial,
      x: s.position.x,
      y: s.position.y,
      z: s.position.z,
      effectiveGain: s.effectiveGain,
      effectivePan: s.effectivePan,
      effectiveLowpassHz: s.effectiveLowpassHz,
      occlusion: s.effectiveOcclusion,
      maxDistance: s.maxDistance,
    });
  }
  const vmStats = params.voiceManager.stats;
  return {
    backendId: params.backend.backendId,
    unlocked: params.unlocked,
    suspended: params.suspended,
    spatialMode: params.spatialMode,
    activeVoiceCount: voices.length,
    maxVoices: params.voiceManager.maxVoices,
    peakActiveVoices: vmStats.peakActiveVoices,
    culledCount: vmStats.culledCount,
    coalescedCount: vmStats.coalescedCount,
    stolenCount: vmStats.stolenCount,
    listener: {
      position: {
        x: params.listener.position.x,
        y: params.listener.position.y,
        z: params.listener.position.z,
      },
      forward: {
        x: params.listener.forward.x,
        y: params.listener.forward.y,
        z: params.listener.forward.z,
      },
      right: {
        x: params.listenerRight.x,
        y: params.listenerRight.y,
        z: params.listenerRight.z,
      },
    },
    reverb: {
      preset: params.reverb.preset,
      wetLevel: params.reverb.wetLevel,
      activeZoneId: params.reverb.activeZoneId,
    },
    mixer: params.mixer.getSnapshot(),
    music: params.music.getDebugState(),
    resources: params.resources.getStats(),
    capabilities: params.backend.getCapabilityInfo?.() ?? null,
    voices,
  };
}
