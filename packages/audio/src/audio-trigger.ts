import { Vector3 } from '@ure/math';
import { type AudioListener, AudioSource } from './audio-source';
import type {
  AudioEventTriggerOptions,
  AudioOcclusionQuery,
  AudioOneShotOptions,
  AudioVoiceParams,
  IAudioBackend,
} from './contracts';
import type { AudioEventRegistry } from './event-registry';
import type { AudioMixer } from './mixer';
import type { AudioResourceManager } from './resource-manager';
import type { AudioVoiceManager } from './voice-manager';

export interface VoiceTriggerContext {
  readonly backend: IAudioBackend;
  readonly listener: AudioListener;
  readonly mixer: AudioMixer;
  readonly events: AudioEventRegistry;
  readonly voiceManager: AudioVoiceManager;
  readonly resources: AudioResourceManager;
  readonly sources: Map<string, AudioSource>;
  readonly getSimClockMs: () => number;
  readonly nextId: () => number;
  readonly getOcclusionQuery: () => AudioOcclusionQuery | null;
  readonly removeSource: (id: string) => boolean;
  readonly scratchRight: Vector3;
  readonly scratchToSrc: Vector3;
  readonly scratchRelVel: Vector3;
}

/** Handles immediate spatialized one-shot playback with voice-cap admission & energy notification. */
export function playAudioOneShot(
  ctx: VoiceTriggerContext,
  options: AudioOneShotOptions,
): AudioSource {
  const id = options.id ?? `__oneshot_${ctx.nextId()}`;
  const priority = options.priority ?? 2;
  const isSpatial = options.spatial ?? true;
  const pos = options.position ?? Vector3.ZERO;
  const decision = ctx.voiceManager.evaluateAdmission({
    eventId: options.eventId,
    groupId: options.groupId,
    priority,
    estimatedGain: options.volume ?? 1,
    spatial: isSpatial,
    x: pos.x,
    y: pos.y,
    z: pos.z,
    nowMs: ctx.getSimClockMs(),
    isOneShot: true,
  });
  for (const evictId of decision.evictIds) ctx.removeSource(evictId);

  const existing = ctx.sources.get(id);
  if (existing) ctx.removeSource(id);
  const src = new AudioSource({ ...options, id, loop: false, priority }, ctx.backend);
  ctx.sources.set(src.id, src);
  ctx.resources.retain(src.clipId);
  ctx.voiceManager.registerVoice({
    sourceId: id,
    eventId: options.eventId,
    groupId: options.groupId,
    bus: src.bus,
    priority: src.priority,
    isOneShot: true,
    effectiveGain: src.volume,
    x: src.position.x,
    y: src.position.y,
    z: src.position.z,
    spatial: src.spatial,
  });
  ctx.listener.getRight(ctx.scratchRight);
  const occQuery = ctx.getOcclusionQuery();
  const occ =
    src.occlusionEnabled && occQuery && src.spatial
      ? occQuery(src.position, ctx.listener.position)
      : 0;
  src.playSpatial(
    ctx.listener,
    ctx.scratchRight,
    ctx.mixer.getEffectiveMasterGain(),
    ctx.mixer.getEffectiveBusGain(src.bus),
    ctx.scratchToSrc,
    ctx.scratchRelVel,
    occ,
  );
  ctx.voiceManager.updateVoice(
    id,
    src.effectiveGain,
    src.position.x,
    src.position.y,
    src.position.z,
    src.spatial,
  );
  if (priority <= 1 && (src.bus === 'combat' || src.bus === 'sfx')) {
    ctx.mixer.notifyCombatEnergy(priority === 0 ? 0.35 : 0.16);
  }
  return src;
}

/** Handles priority admission, coalescing, distance culling & first-frame spatialization for events. */
export function triggerAudioEvent(
  ctx: VoiceTriggerContext,
  eventId: string,
  options: AudioEventTriggerOptions = {},
): AudioSource | null {
  const resolved = ctx.events.resolve(eventId, options);
  if (!resolved) return null;
  const { def, clipId, volume, pitch, attenuation } = resolved;
  const priority = options.priority ?? def.priority;
  const spatial = options.spatial ?? def.spatial ?? true;
  const loop = options.loop ?? def.loop ?? false;
  const pos = options.position ?? Vector3.ZERO;

  const probe = new AudioSource(
    {
      id: '__probe',
      clipId,
      position: pos,
      velocity: options.velocity,
      direction: options.direction,
      volume,
      pitch,
      loop,
      spatial,
      bus: def.bus,
      priority,
      attenuation,
      dopplerFactor: def.dopplerFactor,
      lowpassHz: def.lowpassHz,
      reverbSend: options.reverbSend ?? def.reverbSend,
      occlusionEnabled: options.position
        ? (def.occlusionEnabled ?? attenuation.occlusionEnabled)
        : false,
    },
    ctx.backend,
  );
  ctx.listener.getRight(ctx.scratchRight);
  const est: AudioVoiceParams = probe.computeSpatialParams(
    ctx.listener,
    ctx.scratchRight,
    ctx.mixer.getEffectiveMasterGain(),
    ctx.mixer.getEffectiveBusGain(def.bus),
    ctx.scratchToSrc,
    ctx.scratchRelVel,
    0,
  );

  const decision = ctx.voiceManager.evaluateAdmission({
    eventId: def.id,
    groupId: def.groupId,
    priority,
    estimatedGain: est.gain,
    spatial,
    x: pos.x,
    y: pos.y,
    z: pos.z,
    maxInstances: def.maxInstances,
    cooldownMs: def.cooldownMs,
    coalesceRadius: def.coalesceRadius,
    nowMs: ctx.getSimClockMs(),
    isOneShot: !loop,
  });
  if (!decision.allow) return null;
  for (const evictId of decision.evictIds) ctx.removeSource(evictId);

  const id = options.id ?? `__ev_${def.id}_${ctx.nextId()}`;
  const existing = ctx.sources.get(id);
  if (existing) ctx.removeSource(id);

  const src = new AudioSource(
    {
      id,
      clipId,
      position: pos,
      velocity: options.velocity,
      direction: options.direction,
      volume,
      pitch,
      loop,
      spatial,
      bus: def.bus,
      priority,
      eventId: def.id,
      groupId: def.groupId,
      attenuation,
      dopplerFactor: def.dopplerFactor,
      lowpassHz: def.lowpassHz,
      reverbSend: options.reverbSend ?? def.reverbSend ?? attenuation.reverbSend,
      fadeInSec: options.fadeInSec ?? def.fadeInSec,
      fadeOutSec: options.fadeOutSec ?? def.fadeOutSec,
      occlusionEnabled: def.occlusionEnabled ?? attenuation.occlusionEnabled,
    },
    ctx.backend,
  );
  ctx.sources.set(id, src);
  ctx.resources.retain(clipId);
  ctx.voiceManager.registerVoice({
    sourceId: id,
    eventId: def.id,
    groupId: def.groupId,
    bus: def.bus,
    priority,
    isOneShot: !loop,
    effectiveGain: est.gain,
    x: src.position.x,
    y: src.position.y,
    z: src.position.z,
    spatial,
  });
  const occQuery = ctx.getOcclusionQuery();
  const occ =
    src.occlusionEnabled && occQuery && src.spatial
      ? occQuery(src.position, ctx.listener.position)
      : 0;
  src.playSpatial(
    ctx.listener,
    ctx.scratchRight,
    ctx.mixer.getEffectiveMasterGain(),
    ctx.mixer.getEffectiveBusGain(src.bus),
    ctx.scratchToSrc,
    ctx.scratchRelVel,
    occ,
  );
  ctx.voiceManager.updateVoice(
    id,
    src.effectiveGain,
    src.position.x,
    src.position.y,
    src.position.z,
    spatial,
  );
  if (priority <= 1 && (src.bus === 'combat' || src.bus === 'sfx')) {
    ctx.mixer.notifyCombatEnergy(priority === 0 ? 0.35 : 0.16);
  }
  return src;
}
