import type { EngineContext, EngineModule } from '@ure/core';
import { type Vec3Like, Vector3, clamp } from '@ure/math';
import {
  AUDIO_TOKEN,
  type AudioPlaybackState,
  type AudioSourceOptions,
  type AudioVoiceParams,
  type IAudioBackend,
  type IAudioSystem,
} from './contracts';

export class AudioListener {
  public readonly position = new Vector3();
  public readonly forward = new Vector3(0, 0, -1);
  public readonly up = new Vector3(0, 1, 0);

  public setTransform(position: Vec3Like, forward: Vec3Like, up: Vec3Like = Vector3.UP): this {
    this.position.copy(position);
    this.forward.copy(forward).normalize();
    this.up.copy(up).normalize();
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
  public volume: number;
  public pitch: number;
  public loop: boolean;
  public spatial: boolean;
  public refDistance: number;
  public maxDistance: number;
  public rolloffFactor: number;

  private _state: AudioPlaybackState = 'stopped';
  private _effectiveGain = 0;
  private _effectivePan = 0;

  public constructor(
    options: AudioSourceOptions,
    private readonly backend: IAudioBackend,
  ) {
    this.id = options.id;
    this.clipId = options.clipId;
    this.position = new Vector3().copy(options.position ?? Vector3.ZERO);
    this.volume = clamp(options.volume ?? 1, 0, 2);
    this.pitch = clamp(options.pitch ?? 1, 0.25, 4);
    this.loop = options.loop ?? false;
    this.spatial = options.spatial ?? true;
    this.refDistance = Math.max(0.05, options.refDistance ?? 1.5);
    this.maxDistance = Math.max(this.refDistance + 0.1, options.maxDistance ?? 35);
    this.rolloffFactor = Math.max(0, options.rolloffFactor ?? 1);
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

  public play(): void {
    this._state = 'playing';
    this.backend.startVoice(this.id, this.clipId, {
      gain: this.volume,
      pan: this._effectivePan,
      pitch: this.pitch,
      loop: this.loop,
    });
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

  /** Recompute 3D inverse-distance rolloff and stereo pan relative to `listener`. */
  public updateSpatial(
    listener: AudioListener,
    listenerRight: Vector3,
    masterGain: number,
    scratchToSrc: Vector3,
  ): void {
    if (this._state !== 'playing') return;
    let attenuation = 1;
    let pan = 0;

    if (this.spatial) {
      scratchToSrc.subVectors(this.position, listener.position);
      const dist = scratchToSrc.length();
      if (dist >= this.maxDistance) {
        attenuation = 0;
      } else if (dist > this.refDistance) {
        const clamped = Math.min(dist, this.maxDistance);
        const invDist =
          this.refDistance / (this.refDistance + this.rolloffFactor * (clamped - this.refDistance));
        const edgeFade =
          1 - Math.pow((clamped - this.refDistance) / (this.maxDistance - this.refDistance), 2);
        attenuation = clamp(invDist * edgeFade, 0, 1);
      }
      if (dist > 1e-4) {
        scratchToSrc.scale(1 / dist);
        pan = clamp(scratchToSrc.dot(listenerRight), -1, 1);
      }
    }

    this._effectiveGain = clamp(this.volume * attenuation * masterGain, 0, 2);
    this._effectivePan = pan;
    this.backend.updateVoice(this.id, {
      gain: this._effectiveGain,
      pan: this._effectivePan,
      pitch: this.pitch,
      loop: this.loop,
    });
  }
}

/** Deterministic headless `IAudioBackend` for Node/Vitest automated verification. */
export class MockAudioBackend implements IAudioBackend {
  public readonly backendId = 'mock-audio';
  public readonly activeVoices = new Map<
    string,
    { clipId: string; params: AudioVoiceParams; paused: boolean }
  >();
  public masterVolume = 1;
  public disposed = false;

  public initialize(): void {
    this.disposed = false;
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

export class AudioSystem implements IAudioSystem {
  public readonly backend: IAudioBackend;
  public readonly listener = new AudioListener();

  private readonly sources = new Map<string, AudioSource>();
  private readonly scratchRight = new Vector3();
  private readonly scratchToSrc = new Vector3();
  private _masterVolume = 1;
  private _muted = false;

  public constructor(backend: IAudioBackend = new MockAudioBackend()) {
    this.backend = backend;
    this.backend.initialize();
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

  public createSource(options: AudioSourceOptions): AudioSource {
    const existing = this.sources.get(options.id);
    if (existing) existing.stop();
    const src = new AudioSource(options, this.backend);
    this.sources.set(src.id, src);
    return src;
  }

  public getSource(id: string): AudioSource | undefined {
    return this.sources.get(id);
  }

  public removeSource(id: string): boolean {
    const src = this.sources.get(id);
    if (!src) return false;
    src.stop();
    return this.sources.delete(id);
  }

  public setListenerTransform(position: Vec3Like, forward: Vec3Like, up?: Vec3Like): void {
    this.listener.setTransform(position, forward, up);
  }

  public update(): void {
    const gain = this._muted ? 0 : this._masterVolume;
    this.listener.getRight(this.scratchRight);
    for (const src of this.sources.values()) {
      src.updateSpatial(this.listener, this.scratchRight, gain, this.scratchToSrc);
    }
  }

  public dispose(): void {
    for (const src of this.sources.values()) src.stop();
    this.sources.clear();
    this.backend.dispose();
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
