import { type Matrix4, clamp } from '@ure/math';
import type { IAnimatableInstance, IAnimationPoseSource } from './contracts';
import {
  type AnimationEventListener,
  type AnimationEventTrigger,
  collectClipEventsInStep,
} from './events';
import type { AnimationClip } from './keyframe';
import { type AnimationBlendMode, AnimationPose, blendPosesInPlace } from './pose';
import type { SkeletonInstance } from './skeleton-instance';

export type AnimationWrapMode = 'loop' | 'once' | 'ping-pong';

export interface PlayClipOptions {
  readonly weight?: number | undefined;
  readonly speed?: number | undefined;
  readonly wrapMode?: AnimationWrapMode | undefined;
  readonly fadeInDuration?: number | undefined;
  readonly blendMode?: AnimationBlendMode | undefined;
  readonly startTime?: number | undefined;
  readonly layer?: number | undefined;
  readonly minEventWeight?: number | undefined;
  readonly onFinished?: ((clipId: string) => void) | undefined;
}

export interface ActiveClipState {
  readonly clip: AnimationClip;
  readonly layer: number;
  readonly blendMode: AnimationBlendMode;
  readonly cursors: Int32Array;
  readonly minEventWeight: number;
  time: number;
  unwrappedTime: number;
  eventArmed: boolean;
  speed: number;
  wrapMode: AnimationWrapMode;
  weight: number;
  targetWeight: number;
  fadeRate: number;
  stopOnZero: boolean;
  finished: boolean;
  onFinished?: ((clipId: string) => void) | undefined;
}

function wrapClipTime(
  time: number,
  duration: number,
  wrapMode: AnimationWrapMode,
): { readonly time: number; readonly finished: boolean } {
  if (duration <= 1e-6) {
    return { time: 0, finished: wrapMode === 'once' };
  }
  if (wrapMode === 'once') {
    if (time >= duration) return { time: duration, finished: true };
    if (time < 0) return { time: 0, finished: true };
    return { time, finished: false };
  }
  if (wrapMode === 'ping-pong') {
    const cycle = duration * 2;
    let m = time % cycle;
    if (m < 0) m += cycle;
    return { time: m <= duration ? m : cycle - m, finished: false };
  }
  // 'loop'
  let m = time % duration;
  if (m < 0) m += duration;
  return { time: m, finished: false };
}

/**
 * Multi-layer skeletal `AnimationPlayer` supporting smooth CrossFade blending,
 * partial-body override masks, additive layers, loop modes, and zero-allocation evaluation.
 */
export class AnimationPlayer implements IAnimationPoseSource, IAnimatableInstance {
  public readonly id: string;
  public readonly skeletonInstance: SkeletonInstance;
  public enabled = true;
  public paused = false;
  public speed = 1;

  private readonly clips = new Map<string, AnimationClip>();
  private readonly activeStates: ActiveClipState[] = [];
  private readonly eventListeners = new Set<AnimationEventListener>();
  private readonly pendingEvents: AnimationEventTrigger[] = [];
  private readonly stepEvents: AnimationEventTrigger[] = [];
  private readonly scratchSample: AnimationPose;
  private readonly scratchLayer: AnimationPose;

  public constructor(id: string, skeletonInstance: SkeletonInstance) {
    this.id = id;
    this.skeletonInstance = skeletonInstance;
    const boneCount = skeletonInstance.boneCount;
    this.scratchSample = new AnimationPose(boneCount);
    this.scratchLayer = new AnimationPose(boneCount);
  }

  public addClip(clip: AnimationClip): this {
    this.clips.set(clip.id, clip);
    return this;
  }

  public getClip(clipId: string): AnimationClip | undefined {
    return this.clips.get(clipId);
  }

  public getClipIds(): string[] {
    return [...this.clips.keys()];
  }

  public getActiveClipIds(): string[] {
    return this.activeStates.map((s) => s.clip.id);
  }

  public getActiveState(clipId: string): Readonly<ActiveClipState> | undefined {
    return this.activeStates.find((s) => s.clip.id === clipId);
  }

  /** Subscribe to animation keyframe events emitted during `evaluate()` / `update()` (ADR-0131). */
  public onEvent(listener: AnimationEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  public offEvent(listener: AnimationEventListener): void {
    this.eventListeners.delete(listener);
  }

  /** Drain queued keyframe events into `out` (zero-GC pull API for ECS/gameplay systems). */
  public drainEvents(out: AnimationEventTrigger[] = []): AnimationEventTrigger[] {
    for (let i = 0; i < this.pendingEvents.length; i++) {
      const ev = this.pendingEvents[i];
      if (ev) out.push(ev);
    }
    this.pendingEvents.length = 0;
    return out;
  }

  public play(
    clipOrId: AnimationClip | string,
    options: PlayClipOptions = {},
  ): ActiveClipState | null {
    const clip = typeof clipOrId === 'string' ? this.clips.get(clipOrId) : clipOrId;
    if (!clip) return null;
    if (typeof clipOrId !== 'string' && !this.clips.has(clip.id)) {
      this.clips.set(clip.id, clip);
    }

    const layer = options.layer ?? 0;
    const targetWeight = clamp(options.weight ?? 1, 0, 1);
    const fadeIn = Math.max(0, options.fadeInDuration ?? 0);
    const blendMode = options.blendMode ?? 'override';

    const existing = this.activeStates.find((s) => s.clip.id === clip.id && s.layer === layer);
    if (existing) {
      if (options.startTime !== undefined) {
        existing.time = options.startTime;
        existing.unwrappedTime = options.startTime;
        existing.eventArmed = true;
      }
      if (options.minEventWeight !== undefined) {
        (existing as { minEventWeight: number }).minEventWeight = clamp(
          options.minEventWeight,
          0,
          1,
        );
      }
      existing.speed = options.speed ?? existing.speed;
      existing.wrapMode = options.wrapMode ?? existing.wrapMode;
      existing.targetWeight = targetWeight;
      existing.fadeRate = fadeIn > 1e-5 ? (targetWeight - existing.weight) / fadeIn : 0;
      if (fadeIn <= 1e-5) existing.weight = targetWeight;
      existing.stopOnZero = false;
      existing.finished = false;
      existing.onFinished = options.onFinished ?? existing.onFinished;
      return existing;
    }

    const startTime = options.startTime ?? 0;
    const state: ActiveClipState = {
      clip,
      layer,
      blendMode,
      cursors: new Int32Array(clip.tracks.length),
      minEventWeight: clamp(options.minEventWeight ?? 0.05, 0, 1),
      time: startTime,
      unwrappedTime: startTime,
      eventArmed: true,
      speed: options.speed ?? 1,
      wrapMode: options.wrapMode ?? 'loop',
      weight: fadeIn > 1e-5 ? 0 : targetWeight,
      targetWeight,
      fadeRate: fadeIn > 1e-5 ? targetWeight / fadeIn : 0,
      stopOnZero: false,
      finished: false,
      onFinished: options.onFinished,
    };
    this.activeStates.push(state);
    this.activeStates.sort((a, b) => a.layer - b.layer);
    return state;
  }

  /** Smoothly cross-fade from all other active clips on the same layer into `clipOrId`. */
  public crossFadeTo(
    clipOrId: AnimationClip | string,
    duration: number = 0.25,
    options: Omit<PlayClipOptions, 'fadeInDuration'> = {},
  ): ActiveClipState | null {
    const clip = typeof clipOrId === 'string' ? this.clips.get(clipOrId) : clipOrId;
    if (!clip) return null;

    const layer = options.layer ?? 0;
    const fadeSec = Math.max(0, duration);

    for (const state of this.activeStates) {
      if (state.layer === layer && state.clip.id !== clip.id) {
        if (fadeSec <= 1e-5) {
          state.weight = 0;
          state.targetWeight = 0;
          state.stopOnZero = true;
        } else {
          state.targetWeight = 0;
          state.fadeRate = -Math.max(state.weight, 0.001) / fadeSec;
          state.stopOnZero = true;
        }
      }
    }

    return this.play(clip, {
      ...options,
      layer,
      fadeInDuration: fadeSec,
      startTime: options.startTime ?? 0,
    });
  }

  public stop(clipId?: string, fadeOutDuration: number = 0): void {
    const fadeSec = Math.max(0, fadeOutDuration);
    if (!clipId) {
      if (fadeSec <= 1e-5) {
        this.activeStates.length = 0;
        return;
      }
      for (const s of this.activeStates) {
        s.targetWeight = 0;
        s.fadeRate = -Math.max(s.weight, 0.001) / fadeSec;
        s.stopOnZero = true;
      }
      return;
    }

    for (let i = this.activeStates.length - 1; i >= 0; i--) {
      const s = this.activeStates[i];
      if (!s || s.clip.id !== clipId) continue;
      if (fadeSec <= 1e-5) {
        this.activeStates.splice(i, 1);
      } else {
        s.targetWeight = 0;
        s.fadeRate = -Math.max(s.weight, 0.001) / fadeSec;
        s.stopOnZero = true;
      }
    }
  }

  public setWeight(clipId: string, weight: number): void {
    const s = this.activeStates.find((item) => item.clip.id === clipId);
    if (!s) return;
    s.weight = clamp(weight, 0, 1);
    s.targetWeight = s.weight;
    s.fadeRate = 0;
  }

  /** Advance active clips by `deltaTime` and write the blended pose into `outPose`. */
  public evaluate(deltaTime: number, outPose: AnimationPose): void {
    const dt = this.paused || !this.enabled ? 0 : Math.max(0, deltaTime) * this.speed;

    // 1. Advance clip playback times & fade weights
    for (let i = this.activeStates.length - 1; i >= 0; i--) {
      const s = this.activeStates[i];
      if (!s) continue;

      if (dt > 0) {
        if (s.fadeRate !== 0) {
          const nextW = s.weight + s.fadeRate * dt;
          if (
            (s.fadeRate > 0 && nextW >= s.targetWeight) ||
            (s.fadeRate < 0 && nextW <= s.targetWeight)
          ) {
            s.weight = s.targetWeight;
            s.fadeRate = 0;
          } else {
            s.weight = clamp(nextW, 0, 1);
          }
        }

        if (!s.finished) {
          const prevUnwrapped = s.unwrappedTime;
          const nextUnwrapped = prevUnwrapped + dt * s.speed;
          const includeStart = s.eventArmed;
          s.eventArmed = false;
          s.unwrappedTime = nextUnwrapped;
          if (s.clip.events.length > 0 && s.weight >= s.minEventWeight && s.speed !== 0) {
            this.stepEvents.length = 0;
            collectClipEventsInStep(
              s.clip.events,
              s.clip.id,
              s.layer,
              s.clip.duration,
              s.wrapMode,
              prevUnwrapped,
              nextUnwrapped,
              s.weight,
              includeStart,
              this.stepEvents,
            );
            for (let ei = 0; ei < this.stepEvents.length; ei++) {
              const trigger = this.stepEvents[ei];
              if (!trigger) continue;
              if (this.pendingEvents.length < 256) this.pendingEvents.push(trigger);
              for (const listener of this.eventListeners) listener(trigger);
            }
          }
          const wrapped = wrapClipTime(nextUnwrapped, s.clip.duration, s.wrapMode);
          s.time = wrapped.time;
          if (wrapped.finished) {
            s.finished = true;
            s.onFinished?.(s.clip.id);
          }
        }
      }

      if (s.stopOnZero && s.weight <= 1e-5) {
        this.activeStates.splice(i, 1);
      }
    }

    // 2. Evaluate layered poses with zero bind-pose leakage during cross-fades
    outPose.resetToBindPose(this.skeletonInstance.skeleton);
    if (this.activeStates.length === 0) return;

    let idx = 0;
    while (idx < this.activeStates.length) {
      const first = this.activeStates[idx];
      if (!first) {
        idx++;
        continue;
      }
      const layerId = first.layer;

      // Blend all override clips belonging to `layerId` into `scratchLayer`
      let layerWeightSum = 0;
      this.scratchLayer.clearMasks();

      let cursor = idx;
      while (cursor < this.activeStates.length && this.activeStates[cursor]?.layer === layerId) {
        const s = this.activeStates[cursor];
        cursor++;
        if (!s || s.blendMode !== 'override' || s.weight <= 1e-5) continue;

        s.clip.samplePose(s.time, this.scratchSample, s.cursors);
        layerWeightSum += s.weight;
        const normalizedStep = s.weight / layerWeightSum;
        if (layerWeightSum === s.weight) {
          this.scratchLayer.copyFrom(this.scratchSample);
        } else {
          blendPosesInPlace(this.scratchLayer, this.scratchSample, normalizedStep, 'override');
        }
      }

      if (layerWeightSum > 1e-5) {
        blendPosesInPlace(outPose, this.scratchLayer, clamp(layerWeightSum, 0, 1), 'override');
      }

      // Apply additive clips belonging to `layerId` on top
      for (let j = idx; j < cursor; j++) {
        const s = this.activeStates[j];
        if (!s || s.blendMode !== 'additive' || s.weight <= 1e-5) continue;
        s.clip.samplePose(s.time, this.scratchSample, s.cursors);
        blendPosesInPlace(outPose, this.scratchSample, s.weight, 'additive');
      }

      idx = cursor;
    }
  }

  /** Evaluate pose directly into `skeletonInstance.pose` and update all world & skinning matrices. */
  public update(deltaTime: number, rootMatrix?: Matrix4): SkeletonInstance {
    this.evaluate(deltaTime, this.skeletonInstance.pose);
    return this.skeletonInstance.updateMatrices(rootMatrix);
  }
}
