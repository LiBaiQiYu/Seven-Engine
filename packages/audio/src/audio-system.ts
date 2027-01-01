import type { EngineContext, EngineModule } from '@ure/core';
import { type Vec3Like, Vector3 } from '@ure/math';
import { buildAudioDebugSnapshot } from './audio-debug';
import { AudioListener, AudioSource } from './audio-source';
import { playAudioOneShot, triggerAudioEvent, type VoiceTriggerContext } from './audio-trigger';
import {
  AUDIO_TOKEN,
  type AudioBusId,
  type AudioClipGenerator,
  type AudioDebugSnapshot,
  type AudioEventDef,
  type AudioEventTriggerOptions,
  type AudioOcclusionQuery,
  type AudioOcclusionResult,
  type AudioOneShotOptions,
  type AudioReverbPreset,
  type AudioReverbZone,
  type AudioSourceOptions,
  type AudioSpatialMode,
  type AudioSystemOptions,
  type IAudioBackend,
  type IAudioSystem,
} from './contracts';
import { AudioEventRegistry } from './event-registry';
import { AudioMixer } from './mixer';
import { MockAudioBackend } from './mock-audio-backend';
import { DynamicMusicEngine } from './music-engine';
import { AudioResourceManager } from './resource-manager';
import { type ReverbZoneEvalOutput, evaluateReverbZones } from './spatial';
import { AudioVoiceManager } from './voice-manager';

export { AudioListener, AudioSource } from './audio-source';
export { MockAudioBackend } from './mock-audio-backend';

/**
 * Full-featured platform-decoupled MOBA/game AudioSystem (ADR-0010, ADR-0114, ADR-0139):
 * - 7-bus AudioMixer with smooth combat ducking
 * - AudioEvent registry with deterministic clip variation & jitter
 * - Priority-aware AudioVoiceManager (stealing, coalescing, per-group limits, distance culling)
 * - AudioResourceManager (URL fallback, refcounts, LRU eviction)
 * - Shared reverb zones, acoustic occlusion query & DynamicMusicEngine
 */
export class AudioSystem implements IAudioSystem {
  public readonly backend: IAudioBackend;
  public readonly listener = new AudioListener();
  public readonly mixer = new AudioMixer();
  public readonly events: AudioEventRegistry;
  public readonly voiceManager: AudioVoiceManager;
  public readonly resources: AudioResourceManager;
  public readonly music: DynamicMusicEngine;

  private readonly sources = new Map<string, AudioSource>();
  private readonly reverbZones: AudioReverbZone[] = [];
  private readonly scratchRight = new Vector3();
  private readonly scratchToSrc = new Vector3();
  private readonly scratchRelVel = new Vector3();
  private readonly reverbOut: ReverbZoneEvalOutput = {
    preset: 'none',
    wetLevel: 0,
    activeZoneId: null,
  };
  private occlusionQuery: AudioOcclusionQuery | null = null;
  private spatialMode: AudioSpatialMode;
  private defaultReverbPreset: AudioReverbPreset;
  private defaultReverbWet: number;
  private lastMusicDuckPush = -1;
  private lastAmbientDuckPush = -1;
  private lastReverbPreset: AudioReverbPreset | null = null;
  private lastReverbWet = -1;
  private nextOneShotId = 0;
  private unlocked = false;
  private suspended = false;
  private simClockMs = 0;
  private readonly triggerCtx: VoiceTriggerContext;

  public constructor(
    backend: IAudioBackend = new MockAudioBackend(),
    options: AudioSystemOptions = {},
  ) {
    this.backend = backend;
    this.events = new AudioEventRegistry(options.seed);
    this.voiceManager = new AudioVoiceManager(
      options.maxVoices ?? 32,
      options.maxOneShots ?? 24,
      options.cullGainThreshold ?? 0.004,
    );
    this.resources = new AudioResourceManager(backend);
    this.spatialMode = options.spatialMode ?? 'stereo';
    this.defaultReverbPreset = options.defaultReverbPreset ?? 'none';
    this.defaultReverbWet = options.defaultReverbWet ?? 0;
    this.music = new DynamicMusicEngine(
      backend,
      () => this.mixer.getEffectiveMasterGain() * this.mixer.getEffectiveBusGain('music'),
    );
    this.backend.initialize();
    this.backend.setSpatialMode?.(this.spatialMode);
    this.backend.setVoiceEndedListener?.((sourceId) => this.handleVoiceEnded(sourceId));
    this.triggerCtx = {
      backend: this.backend,
      listener: this.listener,
      mixer: this.mixer,
      events: this.events,
      voiceManager: this.voiceManager,
      resources: this.resources,
      sources: this.sources,
      getSimClockMs: () => this.simClockMs,
      nextId: () => ++this.nextOneShotId,
      getOcclusionQuery: () => this.occlusionQuery,
      removeSource: (id) => this.removeSource(id),
      scratchRight: this.scratchRight,
      scratchToSrc: this.scratchToSrc,
      scratchRelVel: this.scratchRelVel,
    };
  }

  public get masterVolume(): number {
    return this.mixer.masterVolume;
  }

  public set masterVolume(v: number) {
    this.mixer.masterVolume = v;
    this.backend.setMasterVolume(this.mixer.getEffectiveMasterGain());
  }

  public get muted(): boolean {
    return this.mixer.muted;
  }

  public set muted(m: boolean) {
    this.mixer.muted = m;
    this.backend.setMasterVolume(this.mixer.getEffectiveMasterGain());
  }

  public unlock(): boolean {
    const ok = this.backend.unlock?.() ?? true;
    if (ok) {
      this.unlocked = true;
      this.suspended = false;
    }
    return ok;
  }

  public suspend(): void {
    this.suspended = true;
    this.backend.suspend?.();
  }

  public resumeContext(): void {
    this.suspended = false;
    this.backend.resumeContext?.();
  }

  public setBusVolume(bus: AudioBusId, volume: number): void {
    this.mixer.setBusVolume(bus, volume);
    if (bus === 'master') {
      this.backend.setMasterVolume(this.mixer.getEffectiveMasterGain());
    } else {
      this.backend.setBusVolume?.(bus, this.mixer.getEffectiveBusGain(bus));
    }
  }

  public getBusVolume(bus: AudioBusId): number {
    return this.mixer.getBusVolume(bus);
  }

  public setBusMuted(bus: AudioBusId, muted: boolean): void {
    this.mixer.setBusMuted(bus, muted);
    if (bus === 'master') {
      this.backend.setMasterVolume(this.mixer.getEffectiveMasterGain());
    } else {
      this.backend.setBusMuted?.(bus, muted);
    }
  }

  public isBusMuted(bus: AudioBusId): boolean {
    return this.mixer.isBusMuted(bus);
  }

  public setSpatialMode(mode: AudioSpatialMode): void {
    this.spatialMode = mode;
    this.backend.setSpatialMode?.(mode);
  }

  public getSpatialMode(): AudioSpatialMode {
    return this.spatialMode;
  }

  public registerProceduralGenerator(clipId: string, generator: AudioClipGenerator): void {
    this.backend.registerProceduralGenerator?.(clipId, generator);
    this.resources.markProcedural(clipId);
  }

  public registerPcmClip(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): void {
    this.backend.registerPcmClip?.(clipId, channels, sampleRate);
    this.resources.markPcm(clipId, channels);
  }

  public registerUrlClip(
    clipId: string,
    urls: string | readonly string[],
    options?: { readonly pinned?: boolean | undefined },
  ): void {
    this.resources.registerUrl(clipId, urls, options?.pinned ?? false);
  }

  public preloadClips(clipIds: readonly string[]): Promise<void> {
    return this.resources.preload(clipIds);
  }

  public registerEvent(def: AudioEventDef): void {
    this.events.register(def);
  }

  public registerEvents(defs: readonly AudioEventDef[]): void {
    this.events.registerMany(defs);
  }

  public setOcclusionQuery(query: AudioOcclusionQuery | null): void {
    this.occlusionQuery = query;
  }

  public addReverbZone(zone: AudioReverbZone): void {
    this.removeReverbZone(zone.id);
    this.reverbZones.push(zone);
  }

  public removeReverbZone(zoneId: string): boolean {
    const idx = this.reverbZones.findIndex((z) => z.id === zoneId);
    if (idx < 0) return false;
    this.reverbZones.splice(idx, 1);
    return true;
  }

  public createSource(options: AudioSourceOptions): AudioSource {
    const existing = this.sources.get(options.id);
    if (existing) this.removeSource(options.id);
    const src = new AudioSource(options, this.backend);
    this.sources.set(src.id, src);
    this.resources.retain(src.clipId);
    return src;
  }

  public playOneShot(options: AudioOneShotOptions): AudioSource {
    return playAudioOneShot(this.triggerCtx, options);
  }

  public triggerEvent(eventId: string, options: AudioEventTriggerOptions = {}): AudioSource | null {
    return triggerAudioEvent(this.triggerCtx, eventId, options);
  }

  public getSource(id: string): AudioSource | undefined {
    return this.sources.get(id);
  }

  public removeSource(id: string): boolean {
    const src = this.sources.get(id);
    if (!src) return false;
    src.stop();
    this.resources.release(src.clipId);
    this.voiceManager.unregister(id);
    return this.sources.delete(id);
  }

  public setListenerTransform(
    position: Vec3Like,
    forward: Vec3Like,
    up?: Vec3Like,
    velocity?: Vec3Like,
  ): void {
    this.listener.setTransform(position, forward, up, velocity);
    this.backend.setListenerPose?.(this.listener.position, this.listener.forward, this.listener.up);
  }

  public update(dt = 1 / 60): void {
    const safeDt = Math.max(0, Math.min(0.25, dt));
    this.simClockMs += safeDt * 1000;
    this.mixer.update(safeDt);

    // Sync ducked bus gains only when changed noticeably (avoids redundant param schedules).
    const musicDuck = this.mixer.getDuckMultiplier('music');
    if (Math.abs(musicDuck - this.lastMusicDuckPush) > 0.01) {
      this.lastMusicDuckPush = musicDuck;
      this.backend.setBusVolume?.('music', this.mixer.getEffectiveBusGain('music'));
    }
    const ambDuck = this.mixer.getDuckMultiplier('ambient');
    if (Math.abs(ambDuck - this.lastAmbientDuckPush) > 0.01) {
      this.lastAmbientDuckPush = ambDuck;
      this.backend.setBusVolume?.('ambient', this.mixer.getEffectiveBusGain('ambient'));
    }

    if (this.reverbZones.length > 0 || this.defaultReverbPreset !== 'none') {
      evaluateReverbZones(
        this.listener.position,
        this.reverbZones,
        this.defaultReverbPreset,
        this.defaultReverbWet,
        this.reverbOut,
      );
      if (
        this.reverbOut.preset !== this.lastReverbPreset ||
        Math.abs(this.reverbOut.wetLevel - this.lastReverbWet) > 1e-3
      ) {
        this.lastReverbPreset = this.reverbOut.preset;
        this.lastReverbWet = this.reverbOut.wetLevel;
        this.backend.setReverbPreset?.(this.reverbOut.preset, this.reverbOut.wetLevel);
      }
    }

    this.music.update(safeDt);

    const masterGain = this.mixer.getEffectiveMasterGain();
    this.listener.getRight(this.scratchRight);
    for (const src of this.sources.values()) {
      const occ = src.occlusionEnabled ? this.queryOcclusion(src) : 0;
      src.updateSpatial(
        this.listener,
        this.scratchRight,
        masterGain,
        this.mixer.getEffectiveBusGain(src.bus),
        this.scratchToSrc,
        this.scratchRelVel,
        occ,
      );
      this.voiceManager.updateVoice(
        src.id,
        src.effectiveGain,
        src.position.x,
        src.position.y,
        src.position.z,
        src.spatial,
      );
    }
  }

  public getDebugSnapshot(): AudioDebugSnapshot {
    this.listener.getRight(this.scratchRight);
    return buildAudioDebugSnapshot({
      backend: this.backend,
      unlocked: this.unlocked,
      suspended: this.suspended,
      spatialMode: this.spatialMode,
      listener: this.listener,
      listenerRight: this.scratchRight,
      reverb: this.reverbOut,
      mixer: this.mixer,
      music: this.music,
      resources: this.resources,
      voiceManager: this.voiceManager,
      sources: this.sources,
    });
  }

  public dispose(): void {
    for (const src of this.sources.values()) {
      src.stop();
      this.resources.release(src.clipId);
    }
    this.sources.clear();
    this.voiceManager.clear();
    this.music.stop(0);
    this.resources.clear();
    this.lastReverbPreset = null;
    this.lastReverbWet = -1;
    this.backend.setVoiceEndedListener?.(null);
    this.backend.dispose();
  }

  private queryOcclusion(src: AudioSource): number | AudioOcclusionResult {
    if (!this.occlusionQuery || !src.spatial) return 0;
    return this.occlusionQuery(src.position, this.listener.position);
  }

  private handleVoiceEnded(sourceId: string): void {
    const src = this.sources.get(sourceId);
    const tracked = this.voiceManager.get(sourceId);
    if (src) src.markEnded();
    this.voiceManager.unregister(sourceId);
    if (tracked?.isOneShot && src) {
      this.resources.release(src.clipId);
      this.sources.delete(sourceId);
    }
  }
}

export class AudioModule implements EngineModule {
  public readonly name = 'audio';
  public readonly provides = [AUDIO_TOKEN] as const;

  private system: AudioSystem | null = null;

  public constructor(
    private readonly backend?: IAudioBackend,
    private readonly options?: AudioSystemOptions,
  ) {}

  public initialize(context: EngineContext): void {
    this.system = new AudioSystem(this.backend, this.options);
    context.registerService(AUDIO_TOKEN, this.system);
  }

  public update(dt = 1 / 60): void {
    this.system?.update(dt);
  }

  public dispose(): void {
    this.system?.dispose();
    this.system = null;
  }
}
