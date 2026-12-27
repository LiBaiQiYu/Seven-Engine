import type { AudioBusId, AudioPriority } from './contracts';

export interface TrackedVoice {
  readonly sourceId: string;
  readonly eventId: string | undefined;
  readonly groupId: string | undefined;
  readonly bus: AudioBusId;
  readonly priority: AudioPriority;
  readonly startedSeq: number;
  readonly isOneShot: boolean;
  effectiveGain: number;
  x: number;
  y: number;
  z: number;
  spatial: boolean;
}

export interface AdmissionRequest {
  readonly eventId?: string | undefined;
  readonly groupId?: string | undefined;
  readonly priority: AudioPriority;
  readonly estimatedGain: number;
  readonly spatial: boolean;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly maxInstances?: number | undefined;
  readonly cooldownMs?: number | undefined;
  readonly coalesceRadius?: number | undefined;
  readonly nowMs: number;
  readonly isOneShot: boolean;
}

export interface AdmissionDecision {
  readonly allow: boolean;
  readonly reason?: 'culled' | 'coalesced' | 'limit' | undefined;
  readonly evictIds: readonly string[];
}

interface RecentTrigger {
  timeMs: number;
  x: number;
  z: number;
  spatial: boolean;
}

/**
 * Priority-aware voice pool / concurrency manager (ADR-0139).
 * Guarantees Priority-0 gameplay cues are never dropped or stolen by lower-priority chatter,
 * while coalescing duplicate spam and culling distant inaudible voices.
 */
export class AudioVoiceManager {
  public readonly maxVoices: number;
  public readonly maxOneShots: number;
  public readonly cullGainThreshold: number;

  private readonly voices = new Map<string, TrackedVoice>();
  private readonly recentByKey = new Map<string, RecentTrigger[]>();
  private nextSeq = 1;
  private peakActive = 0;
  private culledCount = 0;
  private coalescedCount = 0;
  private stolenCount = 0;

  public constructor(maxVoices = 32, maxOneShots = 24, cullGainThreshold = 0.004) {
    this.maxVoices = Math.max(4, maxVoices);
    this.maxOneShots = Math.max(1, maxOneShots);
    this.cullGainThreshold = Math.max(0, cullGainThreshold);
  }

  public get activeCount(): number {
    return this.voices.size;
  }

  public get stats(): {
    readonly peakActiveVoices: number;
    readonly culledCount: number;
    readonly coalescedCount: number;
    readonly stolenCount: number;
  } {
    return {
      peakActiveVoices: this.peakActive,
      culledCount: this.culledCount,
      coalescedCount: this.coalescedCount,
      stolenCount: this.stolenCount,
    };
  }

  public get(sourceId: string): TrackedVoice | undefined {
    return this.voices.get(sourceId);
  }

  public evaluateAdmission(req: AdmissionRequest): AdmissionDecision {
    // 1. Distance culling for non-critical sounds.
    if (req.priority >= 2 && req.spatial && req.estimatedGain < this.cullGainThreshold) {
      this.culledCount++;
      return { allow: false, reason: 'culled', evictIds: [] };
    }

    // 2. Duplicate coalescing window (event/group cooldown + optional XZ radius).
    const key = req.eventId ?? req.groupId;
    if (key && req.cooldownMs && req.cooldownMs > 0) {
      const list = this.recentByKey.get(key);
      if (list) {
        for (let i = list.length - 1; i >= 0; i--) {
          const item = list[i];
          if (!item) continue;
          if (req.nowMs - item.timeMs > req.cooldownMs) {
            list.splice(i, 1);
            continue;
          }
          if (!req.coalesceRadius || !req.spatial || !item.spatial) {
            this.coalescedCount++;
            return { allow: false, reason: 'coalesced', evictIds: [] };
          }
          const dx = req.x - item.x;
          const dz = req.z - item.z;
          if (dx * dx + dz * dz <= req.coalesceRadius * req.coalesceRadius) {
            this.coalescedCount++;
            return { allow: false, reason: 'coalesced', evictIds: [] };
          }
        }
      }
    }

    const evictIds: string[] = [];

    // 3. Per-event / per-group instance limit.
    if (key && req.maxInstances && req.maxInstances > 0) {
      const matches: TrackedVoice[] = [];
      for (const v of this.voices.values()) {
        if (
          (req.groupId && v.groupId === req.groupId) ||
          (req.eventId && v.eventId === req.eventId)
        ) {
          matches.push(v);
        }
      }
      if (matches.length >= req.maxInstances) {
        const victim = this.pickVictim(matches, req.priority, req.estimatedGain);
        if (!victim) {
          this.culledCount++;
          return { allow: false, reason: 'limit', evictIds: [] };
        }
        evictIds.push(victim.sourceId);
      }
    }

    // 4. Global one-shot cap (evict lowest-priority / quietest / oldest).
    if (req.isOneShot) {
      const oneShots: TrackedVoice[] = [];
      for (const v of this.voices.values()) {
        if (v.isOneShot && !evictIds.includes(v.sourceId)) oneShots.push(v);
      }
      if (oneShots.length >= this.maxOneShots) {
        const victim = this.pickVictim(oneShots, req.priority, req.estimatedGain, true);
        if (!victim) {
          this.culledCount++;
          return { allow: false, reason: 'limit', evictIds: [] };
        }
        evictIds.push(victim.sourceId);
      }
    }

    // 5. Global total voice cap.
    const projectedCount = this.voices.size - evictIds.length;
    if (projectedCount >= this.maxVoices) {
      const candidates: TrackedVoice[] = [];
      for (const v of this.voices.values()) {
        if (!evictIds.includes(v.sourceId)) candidates.push(v);
      }
      const victim = this.pickVictim(candidates, req.priority, req.estimatedGain);
      if (!victim) {
        this.culledCount++;
        return { allow: false, reason: 'limit', evictIds: [] };
      }
      evictIds.push(victim.sourceId);
    }

    if (key && req.cooldownMs && req.cooldownMs > 0) {
      let list = this.recentByKey.get(key);
      if (!list) {
        list = [];
        this.recentByKey.set(key, list);
      }
      list.push({ timeMs: req.nowMs, x: req.x, z: req.z, spatial: req.spatial });
      if (list.length > 16) list.shift();
    }

    if (evictIds.length > 0) {
      this.stolenCount += evictIds.length;
    }

    return { allow: true, evictIds };
  }

  public registerVoice(voice: Omit<TrackedVoice, 'startedSeq'>): void {
    this.voices.set(voice.sourceId, { ...voice, startedSeq: this.nextSeq++ });
    if (this.voices.size > this.peakActive) {
      this.peakActive = this.voices.size;
    }
  }

  public updateVoice(
    sourceId: string,
    effectiveGain: number,
    x: number,
    y: number,
    z: number,
    spatial: boolean,
  ): void {
    const v = this.voices.get(sourceId);
    if (!v) return;
    v.effectiveGain = effectiveGain;
    v.x = x;
    v.y = y;
    v.z = z;
    v.spatial = spatial;
  }

  public unregister(sourceId: string): void {
    this.voices.delete(sourceId);
  }

  public clear(): void {
    this.voices.clear();
    this.recentByKey.clear();
  }

  private pickVictim(
    candidates: readonly TrackedVoice[],
    incomingPriority: AudioPriority,
    incomingGain: number,
    allowSamePriorityOldest = false,
  ): TrackedVoice | null {
    let best: TrackedVoice | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c) continue;
      // Never steal Priority-0 voices for lower-priority sounds.
      if (c.priority === 0 && incomingPriority > 0) continue;
      // Only steal same-or-lower priority unless explicitly allowing FIFO within same priority.
      if (c.priority < incomingPriority) continue;
      if (
        !allowSamePriorityOldest &&
        c.priority === incomingPriority &&
        c.effectiveGain > incomingGain * 1.15 &&
        incomingPriority > 0
      ) {
        continue;
      }
      if (!best) {
        best = c;
        continue;
      }
      // Prefer highest priority number (lowest importance), then lowest gain, then oldest.
      if (c.priority > best.priority) {
        best = c;
      } else if (c.priority === best.priority) {
        if (allowSamePriorityOldest && c.priority === incomingPriority) {
          if (c.startedSeq < best.startedSeq) best = c;
        } else if (
          c.effectiveGain < best.effectiveGain - 0.01 ||
          (Math.abs(c.effectiveGain - best.effectiveGain) <= 0.01 && c.startedSeq < best.startedSeq)
        ) {
          best = c;
        }
      }
    }
    return best;
  }
}
