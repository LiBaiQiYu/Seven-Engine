import { clamp, SeededRandom } from '@ure/math';
import type { AudioAttenuationProfile, AudioEventDef, AudioEventTriggerOptions } from './contracts';
import { STANDARD_ATTENUATION_PROFILES } from './spatial';

export interface ResolvedAudioEvent {
  readonly def: AudioEventDef;
  readonly clipId: string;
  readonly volume: number;
  readonly pitch: number;
  readonly attenuation: AudioAttenuationProfile;
}

const DEFAULT_ATTENUATION: AudioAttenuationProfile = {
  id: 'default',
  curve: 'inverse',
  refDistance: 1.5,
  maxDistance: 35,
  rolloffFactor: 1,
  verticalWeight: 1,
  panSoftness: 0,
  airAbsorption: 0,
  reverbSend: 0,
  occlusionEnabled: false,
};

function resolveAttenuation(
  spec: string | Partial<AudioAttenuationProfile> | undefined,
): AudioAttenuationProfile {
  if (!spec) return DEFAULT_ATTENUATION;
  if (typeof spec === 'string') {
    return STANDARD_ATTENUATION_PROFILES[spec] ?? DEFAULT_ATTENUATION;
  }
  const base =
    (spec.id ? STANDARD_ATTENUATION_PROFILES[spec.id] : undefined) ?? DEFAULT_ATTENUATION;
  return {
    id: spec.id ?? base.id,
    curve: spec.curve ?? base.curve,
    refDistance: spec.refDistance ?? base.refDistance,
    maxDistance: spec.maxDistance ?? base.maxDistance,
    rolloffFactor: spec.rolloffFactor ?? base.rolloffFactor,
    verticalWeight: spec.verticalWeight ?? base.verticalWeight,
    panSoftness: spec.panSoftness ?? base.panSoftness,
    airAbsorption: spec.airAbsorption ?? base.airAbsorption,
    reverbSend: spec.reverbSend ?? base.reverbSend,
    occlusionEnabled: spec.occlusionEnabled ?? base.occlusionEnabled,
  };
}

/**
 * Decoupled Audio Event registry with deterministic seeded variation and non-repeating clip selection.
 * Gameplay logic emits semantic event IDs (`skill.fire.cast`, `footstep.stone.heavy`) instead of clips.
 */
export class AudioEventRegistry {
  private readonly events = new Map<string, AudioEventDef>();
  private readonly lastClipIndex = new Map<string, number>();
  private readonly rng: SeededRandom;

  public constructor(seed = 0x7e4109) {
    this.rng = new SeededRandom(seed);
  }

  public register(def: AudioEventDef): void {
    this.events.set(def.id, def);
  }

  public registerMany(defs: readonly AudioEventDef[]): void {
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      if (d) this.events.set(d.id, d);
    }
  }

  public get(eventId: string): AudioEventDef | undefined {
    return this.events.get(eventId);
  }

  public has(eventId: string): boolean {
    return this.events.has(eventId);
  }

  public get size(): number {
    return this.events.size;
  }

  public resolve(eventId: string, options?: AudioEventTriggerOptions): ResolvedAudioEvent | null {
    const def = this.events.get(eventId);
    if (!def || def.clips.length === 0) return null;

    let clipIdx: number;
    if (options?.clipIndex !== undefined) {
      clipIdx = Math.abs(Math.floor(options.clipIndex)) % def.clips.length;
    } else if (def.clips.length === 1) {
      clipIdx = 0;
    } else {
      const prev = this.lastClipIndex.get(eventId) ?? -1;
      clipIdx = Math.floor(this.rng.nextFloat() * def.clips.length);
      if (clipIdx === prev) clipIdx = (clipIdx + 1) % def.clips.length;
      this.lastClipIndex.set(eventId, clipIdx);
    }

    const clipId = def.clips[clipIdx] ?? def.clips[0] ?? '';
    if (!clipId) return null;

    const volBase = options?.volume ?? def.volume ?? 1;
    const volJit = def.volumeJitter ?? 0;
    const volRand = volJit > 0 ? (this.rng.nextFloat() * 2 - 1) * volJit : 0;
    const volume = clamp((volBase + volRand) * (options?.volumeScale ?? 1), 0, 2);

    const pitchBase = options?.pitch ?? def.pitch ?? 1;
    const pitchJit = def.pitchJitter ?? 0;
    const pitchRand = pitchJit > 0 ? (this.rng.nextFloat() * 2 - 1) * pitchJit : 0;
    const pitch = clamp((pitchBase + pitchRand) * (options?.pitchScale ?? 1), 0.25, 4);

    return {
      def,
      clipId,
      volume,
      pitch,
      attenuation: resolveAttenuation(def.attenuation),
    };
  }
}
