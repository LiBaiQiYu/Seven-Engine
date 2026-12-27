import { type Vec3Like, Vector3, clamp } from '@ure/math';
import type {
  AudioAttenuationProfile,
  AudioBusId,
  AudioDistanceCurve,
  AudioOcclusionResult,
  AudioPlaybackState,
  AudioPriority,
  AudioSourceOptions,
  AudioSpatialMode,
  AudioVoiceParams,
  IAudioBackend,
  IAudioSource,
} from './contracts';
import {
  STANDARD_ATTENUATION_PROFILES,
  type SpatialAcousticOutput,
  computeSpatialAcoustic,
} from './spatial';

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

export class AudioSource implements IAudioSource {
  public readonly id: string;
  public readonly clipId: string;
  public readonly position: Vector3;
  public readonly velocity: Vector3;
  public readonly priority: AudioPriority;
  public readonly eventId: string | undefined;
  public readonly groupId: string | undefined;
  public volume: number;
  public pitch: number;
  public loop: boolean;
  public spatial: boolean;
  public bus: AudioBusId;
  public distanceCurve: AudioDistanceCurve;
  public refDistance: number;
  public maxDistance: number;
  public rolloffFactor: number;
  public verticalWeight: number;
  public panSoftness: number;
  public dopplerFactor: number;
  public airAbsorption: number;
  public lowpassHz: number;
  public reverbSend: number;
  public fadeInSec: number;
  public fadeOutSec: number;
  public spatialMode: AudioSpatialMode | undefined;
  public occlusionEnabled: boolean;
  public direction: Vec3Like | undefined;
  public coneInnerAngleRad: number | undefined;
  public coneOuterAngleRad: number | undefined;
  public coneOuterGain: number | undefined;

  private _state: AudioPlaybackState = 'stopped';
  private _effectiveGain = 0;
  private _effectivePan = 0;
  private _effectivePitch = 1;
  private _effectiveLowpassHz = DEFAULT_LOWPASS_HZ;
  private _effectiveOcclusion = 0;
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
    const profile: Partial<AudioAttenuationProfile> | undefined =
      typeof options.attenuation === 'string'
        ? STANDARD_ATTENUATION_PROFILES[options.attenuation]
        : options.attenuation;

    this.id = options.id;
    this.clipId = options.clipId;
    this.position = new Vector3().copy(options.position ?? Vector3.ZERO);
    this.velocity = new Vector3().copy(options.velocity ?? Vector3.ZERO);
    this.priority = options.priority ?? 2;
    this.eventId = options.eventId;
    this.groupId = options.groupId;
    this.volume = clamp(options.volume ?? 1, 0, 2);
    this.pitch = clamp(options.pitch ?? 1, 0.25, 4);
    this._effectivePitch = this.pitch;
    this.loop = options.loop ?? false;
    this.spatial = options.spatial ?? true;
    this.bus = options.bus ?? 'sfx';
    this.distanceCurve = options.distanceCurve ?? profile?.curve ?? 'inverse';
    this.refDistance = Math.max(0.05, options.refDistance ?? profile?.refDistance ?? 1.5);
    this.maxDistance = Math.max(
      this.refDistance + 0.1,
      options.maxDistance ?? profile?.maxDistance ?? 35,
    );
    this.rolloffFactor = Math.max(0, options.rolloffFactor ?? profile?.rolloffFactor ?? 1);
    this.verticalWeight = clamp(options.verticalWeight ?? profile?.verticalWeight ?? 1, 0, 1);
    this.panSoftness = Math.max(0, options.panSoftness ?? profile?.panSoftness ?? 0);
    this.dopplerFactor = Math.max(0, options.dopplerFactor ?? 0);
    this.airAbsorption = clamp(options.airAbsorption ?? profile?.airAbsorption ?? 0, 0, 1);
    this.lowpassHz = clamp(options.lowpassHz ?? DEFAULT_LOWPASS_HZ, 200, DEFAULT_LOWPASS_HZ);
    this.reverbSend = clamp(options.reverbSend ?? profile?.reverbSend ?? 0, 0, 1);
    this.fadeInSec = Math.max(0, options.fadeInSec ?? 0);
    this.fadeOutSec = Math.max(0, options.fadeOutSec ?? 0.15);
    this.spatialMode = options.spatialMode;
    this.occlusionEnabled = options.occlusionEnabled ?? profile?.occlusionEnabled ?? false;
    this.direction = options.direction;
    this.coneInnerAngleRad = options.coneInnerAngleRad;
    this.coneOuterAngleRad = options.coneOuterAngleRad;
    this.coneOuterGain = options.coneOuterGain;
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

  public get effectiveOcclusion(): number {
    return this._effectiveOcclusion;
  }

  /** Compute spatial acoustic params without mutating backend voice state. */
  public computeSpatialParams(
    listener: AudioListener,
    listenerRight: Vector3,
    masterGain: number,
    busGain: number,
    scratchToSrc: Vector3,
    scratchRelVel: Vector3,
    occlusion?: AudioOcclusionResult | number,
  ): AudioVoiceParams {
    const occFactor = typeof occlusion === 'number' ? occlusion : (occlusion?.factor ?? 0);
    const occLp = typeof occlusion === 'number' ? undefined : occlusion?.lowpassHz;
    this._effectiveOcclusion = clamp(occFactor, 0, 1);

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
        curve: this.distanceCurve,
        verticalWeight: this.verticalWeight,
        panSoftness: this.panSoftness,
        occlusion: this._effectiveOcclusion,
        occlusionLowpassHz: occLp,
        combatLegibility: this.bus === 'combat' || this.priority <= 1,
        direction: this.direction,
        coneInnerAngleRad: this.coneInnerAngleRad,
        coneOuterAngleRad: this.coneOuterAngleRad,
        coneOuterGain: this.coneOuterGain,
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
      position: this.spatial ? this.position : undefined,
      reverbSend: this.reverbSend,
      spatialMode: this.spatialMode,
      fadeInSec: this.fadeInSec > 0 ? this.fadeInSec : undefined,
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
      position: this.spatial ? this.position : undefined,
      reverbSend: this.reverbSend,
      spatialMode: this.spatialMode,
      fadeInSec: this.fadeInSec > 0 ? this.fadeInSec : undefined,
    });
  }

  public playSpatial(
    listener: AudioListener,
    listenerRight: Vector3,
    masterGain: number,
    busGain: number,
    scratchToSrc: Vector3,
    scratchRelVel: Vector3,
    occlusion?: AudioOcclusionResult | number,
  ): void {
    this._state = 'playing';
    const params = this.computeSpatialParams(
      listener,
      listenerRight,
      masterGain,
      busGain,
      scratchToSrc,
      scratchRelVel,
      occlusion,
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

  public fadeOutAndStop(fadeOutSec?: number): void {
    if (this._state === 'stopped') return;
    const sec = fadeOutSec ?? this.fadeOutSec;
    this._state = 'stopped';
    this._effectiveGain = 0;
    if (sec > 0.005 && this.backend.stopVoiceWithFade) {
      this.backend.stopVoiceWithFade(this.id, sec);
    } else {
      this.backend.stopVoice(this.id);
    }
  }

  public markEnded(): void {
    this._state = 'stopped';
    this._effectiveGain = 0;
  }

  public updateSpatial(
    listener: AudioListener,
    listenerRight: Vector3,
    masterGain: number,
    busGain: number,
    scratchToSrc: Vector3,
    scratchRelVel: Vector3,
    occlusion?: AudioOcclusionResult | number,
  ): void {
    if (this._state !== 'playing') return;
    const params = this.computeSpatialParams(
      listener,
      listenerRight,
      masterGain,
      busGain,
      scratchToSrc,
      scratchRelVel,
      occlusion,
    );
    this.backend.updateVoice(this.id, params);
  }
}
