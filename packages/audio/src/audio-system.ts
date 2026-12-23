import type { EngineContext, EngineModule } from '@ure/core';
import { type Vec3Like, Vector3, clamp } from '@ure/math';
import {
  AUDIO_TOKEN,
  type AudioBusId,
  type AudioClipGenerator,
  type AudioOneShotOptions,
  type AudioPlaybackState,
  type AudioSourceOptions,
  type AudioVoiceParams,
  type IAudioBackend,
  type IAudioSystem,
} from './contracts';
import { type SpatialAcousticOutput, computeSpatialAcoustic } from './spatial';
import { MockAudioBackend } from './mock-audio-backend';

export { MockAudioBackend } from './mock-audio-backend';

const MAX_ONE_SHOTS = 24;
const DEFAULT_LOWPASS_HZ = 20000;

export class AudioListener {
  public readonly position = new Vector3();
  public readonly forward = new Vector3(0, 0, -1);
  public readonly up = new Vector3(0, 1, 0);
  public readonly velocity = new Vector3();
  public speedOfSound = 343;

  public setTransform(
    position: Vec3Like,
    forward: Vec3Like,
    up: Vec3Like = Vector3.UP,
    velocity?: Vec3Like,
  ): this {
    this.position.copy(position);
    this.forward.copy(forward).normalize();
    this.up.copy(up).normalize();
    if (velocity) this.velocity.copy(velocity);
    return this;
  }

  public getRight(out: Vector3 = new Vector3()): Vector3 {
    return out.crossVectors(this.forward, this.up).normalize();
  }
}

export class AudioSource {
  public readonly id: string;
  public readonly clipId: string;
  public readonly position: Vector3;
  public readonly velocity: Vector3;
  public volume: number;
  public pitch: number;
  public loop: boolean;
  public spatial: boolean;
  public bus: AudioBusId;
  public refDistance: number;
  public maxDistance: number;
  public rolloffFactor: number;
  public dopplerFactor: number;
  public airAbsorption: number;
  public lowpassHz: number;

  private _state: AudioPlaybackState = 'stopped';
  private _effectiveGain = 0;
  private _effectivePan = 0;
  private _effectivePitch = 1;
  private _effectiveLowpassHz = DEFAULT_LOWPASS_HZ;
  private readonly acousticOut: SpatialAcousticOutput = {
    gain: 0,
    pan: 0,
    pitch: 1,
    lowpassHz: DEFAULT_LOWPASS_HZ,
  };

  public constructor(
    options: AudioSourceOptions,
    private readonly backend: IAudioBackend,
  ) {
    this.id = options.id;
    this.clipId = options.clipId;
    this.position = new Vector3().copy(options.position ?? Vector3.ZERO);
    this.velocity = new Vector3().copy(options.velocity ?? Vector3.ZERO);
    this.volume = clamp(options.volume ?? 1, 0, 2);
    this.pitch = clamp(options.pitch ?? 1, 0.25, 4);
    this._effectivePitch = this.pitch;
    this.loop = options.loop ?? false;
    this.spatial = options.spatial ?? true;
    this.bus = options.bus ?? 'sfx';
    this.refDistance = Math.max(0.05, options.refDistance ?? 1.5);
    this.maxDistance = Math.max(this.refDistance + 0.1, options.maxDistance ?? 35);
    this.rolloffFactor = Math.max(0, options.rolloffFactor ?? 1);
    this.dopplerFactor = Math.max(0, options.dopplerFactor ?? 0);
    this.airAbsorption = clamp(options.airAbsorption ?? 0, 0, 1);
    this.lowpassHz = clamp(options.lowpassHz ?? DEFAULT_LOWPASS_HZ, 200, DEFAULT_LOWPASS_HZ);
    this._effectiveLowpassHz = this.lowpassHz;
  }

  public get state(): AudioPlaybackState {
    return this._state;
  }

  public get effectiveGain(): number {
    return this._effectiveGain;
  }

  public get effectivePan(): number {
    return this._effectivePan;
  }

  public get effectivePitch(): number {
    return this._effectivePitch;
  }

  public get effectiveLowpassHz(): number {
    return this._effectiveLowpassHz;
  }

  /** Compute spatial acoustic params without mutating backend voice state. */
  public computeSpatialParams(
    listener: AudioListener,
    listenerRight: Vector3,
    masterGain: number,
    busGain: number,
    scratchToSrc: Vector3,
    scratchRelVel: Vector3,
  ): AudioVoiceParams {
    const out = computeSpatialAcoustic(
      {
        sourcePosition: this.position,
        sourceVelocity: this.velocity,
        listenerPosition: listener.position,
        listenerForward: listener.forward,
        listenerRight,
        listenerVelocity: listener.velocity,
        speedOfSound: listener.speedOfSound,
        spatial: this.spatial,
        volume: this.volume,
        pitch: this.pitch,
        refDistance: this.refDistance,
        maxDistance: this.maxDistance,
        rolloffFactor: this.rolloffFactor,
        dopplerFactor: this.dopplerFactor,
        airAbsorption: this.airAbsorption,
        baseLowpassHz: this.lowpassHz,
        masterGain,
        busGain,
        scratchToSrc,
        scratchRelVel,
      },
      this.acousticOut,
    );
    this._effectiveGain = out.gain;
    this._effectivePan = out.pan;
    this._effectivePitch = out.pitch;
    this._effectiveLowpassHz = out.lowpassHz;
    return {
      gain: out.gain,
      pan: out.pan,
      pitch: out.pitch,
      loop: this.loop,
      lowpassHz: out.lowpassHz,
      bus: this.bus,
    };
  }

  public play(): void {
    this._state = 'playing';
    this._effectiveGain = this.volume;
    this._effectivePitch = this.pitch;
    this._effectiveLowpassHz = this.lowpassHz;
    this.backend.startVoice(this.id, this.clipId, {
      gain: this.volume,
      pan: this._effectivePan,
      pitch: this.pitch,
      loop: this.loop,
      lowpassHz: this.lowpassHz,
      bus: this.bus,
    });
  }

  /** Start playing using immediately computed spatial parameters (prevents 1-frame pop). */
  public playSpatial(
    listener: AudioListener,
    listenerRight: Vector3,
    masterGain: number,
    busGain: number,
    scratchToSrc: Vector3,
    scratchRelVel: Vector3,
  ): void {
    this._state = 'playing';
    const params = this.computeSpatialParams(
      listener,
      listenerRight,
      masterGain,
      busGain,
      scratchToSrc,
      scratchRelVel,
    );
    this.backend.startVoice(this.id, this.clipId, params);
  }

  public pause(): void {
    if (this._state !== 'playing') return;
    this._state = 'paused';
    this.backend.pauseVoice(this.id);
  }

  public resume(): void {
    if (this._state !== 'paused') return;
    this._state = 'playing';
    this.backend.resumeVoice(this.id);
  }

  public stop(): void {
    if (this._state === 'stopped') return;
    this._state = 'stopped';
    this._effectiveGain = 0;
    this.backend.stopVoice(this.id);
  }

  /** Sync stopped state when backend reports natural voice completion. */
  public markEnded(): void {
    this._state = 'stopped';
    this._effectiveGain = 0;
  }

  /** Recompute 3D rolloff, panning, air absorption, head shadow, and Doppler shift. */
  public updateSpatial(
    listener: AudioListener,
    listenerRight: Vector3,
    masterGain: number,
    busGain: number,
    scratchToSrc: Vector3,
    scratchRelVel: Vector3,
  ): void {
    if (this._state !== 'playing') return;
    const params = this.computeSpatialParams(
      listener,
      listenerRight,
      masterGain,
      busGain,
      scratchToSrc,
      scratchRelVel,
    );
    this.backend.updateVoice(this.id, params);
  }
}

export class AudioSystem implements IAudioSystem {
  public readonly backend: IAudioBackend;
  public readonly listener = new AudioListener();

  private readonly sources = new Map<string, AudioSource>();
  private readonly oneShotIds: string[] = [];
  private readonly oneShotSet = new Set<string>();
  private readonly busVolumes: Record<AudioBusId, number> = {
    sfx: 1,
    ambient: 1,
    voice: 1,
    ui: 1,
  };
  private readonly scratchRight = new Vector3();
  private readonly scratchToSrc = new Vector3();
  private readonly scratchRelVel = new Vector3();
  private nextOneShotId = 0;
  private _masterVolume = 1;
  private _muted = false;

  public constructor(backend: IAudioBackend = new MockAudioBackend()) {
    this.backend = backend;
    this.backend.initialize();
    this.backend.setVoiceEndedListener?.((sourceId) => this.handleVoiceEnded(sourceId));
  }

  public get masterVolume(): number {
    return this._masterVolume;
  }

  public set masterVolume(v: number) {
    this._masterVolume = clamp(v, 0, 2);
    this.backend.setMasterVolume(this._muted ? 0 : this._masterVolume);
  }

  public get muted(): boolean {
    return this._muted;
  }

  public set muted(m: boolean) {
    this._muted = m;
    this.backend.setMasterVolume(this._muted ? 0 : this._masterVolume);
  }

  public unlock(): boolean {
    return this.backend.unlock?.() ?? true;
  }

  public setBusVolume(bus: AudioBusId, volume: number): void {
    this.busVolumes[bus] = clamp(volume, 0, 2);
  }

  public getBusVolume(bus: AudioBusId): number {
    return this.busVolumes[bus];
  }

  public registerProceduralGenerator(clipId: string, generator: AudioClipGenerator): void {
    this.backend.registerProceduralGenerator?.(clipId, generator);
  }

  public registerPcmClip(
    clipId: string,
    channels: Float32Array | readonly Float32Array[],
    sampleRate: number,
  ): void {
    this.backend.registerPcmClip?.(clipId, channels, sampleRate);
  }

  public createSource(options: AudioSourceOptions): AudioSource {
    const existing = this.sources.get(options.id);
    if (existing) existing.stop();
    this.removeOneShotTracking(options.id);
    const src = new AudioSource(options, this.backend);
    this.sources.set(src.id, src);
    return src;
  }

  public playOneShot(options: AudioOneShotOptions): AudioSource {
    const id = options.id ?? `__oneshot_${++this.nextOneShotId}`;
    while (this.oneShotIds.length >= MAX_ONE_SHOTS) {
      const oldest = this.oneShotIds.shift();
      if (oldest) {
        this.oneShotSet.delete(oldest);
        this.removeSource(oldest);
      }
    }
    const src = this.createSource({ ...options, id, loop: false });
    this.oneShotIds.push(id);
    this.oneShotSet.add(id);
    const masterGain = this._muted ? 0 : this._masterVolume;
    this.listener.getRight(this.scratchRight);
    src.playSpatial(
      this.listener,
      this.scratchRight,
      masterGain,
      this.busVolumes[src.bus],
      this.scratchToSrc,
      this.scratchRelVel,
    );
    return src;
  }

  public getSource(id: string): AudioSource | undefined {
    return this.sources.get(id);
  }

  public removeSource(id: string): boolean {
    const src = this.sources.get(id);
    if (!src) return false;
    src.stop();
    this.removeOneShotTracking(id);
    return this.sources.delete(id);
  }

  public setListenerTransform(
    position: Vec3Like,
    forward: Vec3Like,
    up?: Vec3Like,
    velocity?: Vec3Like,
  ): void {
    this.listener.setTransform(position, forward, up, velocity);
  }

  public update(): void {
    const gain = this._muted ? 0 : this._masterVolume;
    this.listener.getRight(this.scratchRight);
    for (const src of this.sources.values()) {
      src.updateSpatial(
        this.listener,
        this.scratchRight,
        gain,
        this.busVolumes[src.bus],
        this.scratchToSrc,
        this.scratchRelVel,
      );
    }
  }

  public dispose(): void {
    for (const src of this.sources.values()) src.stop();
    this.sources.clear();
    this.oneShotIds.length = 0;
    this.oneShotSet.clear();
    this.backend.setVoiceEndedListener?.(null);
    this.backend.dispose();
  }

  private handleVoiceEnded(sourceId: string): void {
    const src = this.sources.get(sourceId);
    if (src) src.markEnded();
    if (this.oneShotSet.delete(sourceId)) {
      this.sources.delete(sourceId);
      const idx = this.oneShotIds.indexOf(sourceId);
      if (idx >= 0) this.oneShotIds.splice(idx, 1);
    }
  }

  private removeOneShotTracking(id: string): void {
    if (!this.oneShotSet.delete(id)) return;
    const idx = this.oneShotIds.indexOf(id);
    if (idx >= 0) this.oneShotIds.splice(idx, 1);
  }
}

export class AudioModule implements EngineModule {
  public readonly name = 'audio';
  public readonly provides = [AUDIO_TOKEN] as const;

  private system: AudioSystem | null = null;

  public constructor(private readonly backend?: IAudioBackend) {}

  public initialize(context: EngineContext): void {
    this.system = new AudioSystem(this.backend);
    context.registerService(AUDIO_TOKEN, this.system);
  }

  public update(): void {
    this.system?.update();
  }

  public dispose(): void {
    this.system?.dispose();
    this.system = null;
  }
}
