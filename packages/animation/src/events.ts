/**
 * Generic animation keyframe event contracts and deterministic step-interval evaluation (ADR-0131).
 * Pure, DOM-free, and zero-allocation on steady-state playback when given a reusable `out` array.
 */

export type AnimationEventPayload =
  string | number | boolean | null | Readonly<Record<string, string | number | boolean | null>>;

export interface AnimationEvent {
  /** Event trigger timestamp in clip seconds (`>= 0`). */
  readonly time: number;
  /** Semantic event identifier (e.g. `'attack-hit'`, `'footstep'`, `'cast-release'`). */
  readonly name: string;
  /** Optional typed metadata payload. */
  readonly payload?: AnimationEventPayload | undefined;
}

export interface AnimationEventTrigger {
  readonly clipId: string;
  readonly layer: number;
  readonly eventName: string;
  readonly eventTime: number;
  readonly clipTime: number;
  readonly weight: number;
  readonly payload?: AnimationEventPayload | undefined;
}

export type AnimationEventListener = (trigger: AnimationEventTrigger) => void;

/** Return a frozen, time-sorted copy of `events` (preserving relative order for ties). */
export function sortAnimationEvents(
  events: readonly AnimationEvent[] | undefined,
): readonly AnimationEvent[] {
  if (!events || events.length === 0) return Object.freeze([]);
  const normalized = events.map((ev, index) => ({
    index,
    event: {
      time: Math.max(0, Number.isFinite(ev.time) ? ev.time : 0),
      name: ev.name,
      ...(ev.payload !== undefined ? { payload: ev.payload } : {}),
    } as AnimationEvent,
  }));
  normalized.sort((a, b) => a.event.time - b.event.time || a.index - b.index);
  return Object.freeze(normalized.map((item) => item.event));
}

function pushTrigger(
  out: AnimationEventTrigger[],
  clipId: string,
  layer: number,
  event: AnimationEvent,
  clipTime: number,
  weight: number,
): void {
  out.push({
    clipId,
    layer,
    eventName: event.name,
    eventTime: event.time,
    clipTime,
    weight,
    ...(event.payload !== undefined ? { payload: event.payload } : {}),
  });
}

function collectForwardRange(
  events: readonly AnimationEvent[],
  start: number,
  end: number,
  includeStart: boolean,
  clipId: string,
  layer: number,
  weight: number,
  out: AnimationEventTrigger[],
): void {
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev) continue;
    const afterStart = includeStart ? ev.time >= start : ev.time > start;
    if (afterStart && ev.time <= end) {
      pushTrigger(out, clipId, layer, ev, ev.time, weight);
    }
  }
}

function collectReverseRange(
  events: readonly AnimationEvent[],
  start: number,
  end: number,
  includeStart: boolean,
  clipId: string,
  layer: number,
  weight: number,
  out: AnimationEventTrigger[],
): void {
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (!ev) continue;
    const beforeStart = includeStart ? ev.time <= start : ev.time < start;
    if (beforeStart && ev.time >= end) {
      pushTrigger(out, clipId, layer, ev, ev.time, weight);
    }
  }
}

/**
 * Collect all keyframe events crossed while advancing a clip from `unwrappedPrev` to
 * `unwrappedNext` under the specified wrap mode. Supports forward, reverse, multi-loop jumps,
 * and ping-pong bounce reversals deterministically without duplicate seam triggers.
 */
export function collectClipEventsInStep(
  events: readonly AnimationEvent[],
  clipId: string,
  layer: number,
  duration: number,
  wrapMode: 'loop' | 'once' | 'ping-pong',
  unwrappedPrev: number,
  unwrappedNext: number,
  weight: number,
  includeInitialStart: boolean,
  out: AnimationEventTrigger[],
): void {
  if (events.length === 0 || unwrappedPrev === unwrappedNext) return;
  const dur = Math.max(0, duration);
  if (dur <= 1e-6) {
    if (includeInitialStart) {
      collectForwardRange(events, 0, 0, true, clipId, layer, weight, out);
    }
    return;
  }

  const forward = unwrappedNext > unwrappedPrev;
  if (wrapMode === 'once') {
    const a = Math.max(0, Math.min(dur, unwrappedPrev));
    const b = Math.max(0, Math.min(dur, unwrappedNext));
    if (forward) {
      if (b >= a) {
        collectForwardRange(events, a, b, includeInitialStart, clipId, layer, weight, out);
      }
    } else if (b <= a) {
      collectReverseRange(events, a, b, includeInitialStart, clipId, layer, weight, out);
    }
    return;
  }

  if (wrapMode === 'loop') {
    if (forward) {
      let cursor = unwrappedPrev;
      let first = includeInitialStart;
      while (cursor < unwrappedNext) {
        const cycle = Math.floor(cursor / dur);
        const cycleEnd = (cycle + 1) * dur;
        const segEnd = Math.min(unwrappedNext, cycleEnd);
        const localStart = cursor - cycle * dur;
        const localEnd = segEnd - cycle * dur;
        // Include exact t === 0 at the start of every newly entered loop cycle.
        const includeStart = first || localStart === 0;
        collectForwardRange(events, localStart, localEnd, includeStart, clipId, layer, weight, out);
        first = false;
        cursor = segEnd;
        if (Math.abs(localEnd - dur) <= 1e-12 && unwrappedNext > cycleEnd) {
          cursor = cycleEnd;
        }
      }
    } else {
      let cursor = unwrappedPrev;
      let first = includeInitialStart;
      while (cursor > unwrappedNext) {
        const cycle = Math.ceil(cursor / dur) - 1;
        const cycleStart = cycle * dur;
        const segEnd = Math.max(unwrappedNext, cycleStart);
        const localStart = cursor - cycle * dur;
        const localEnd = segEnd - cycle * dur;
        const includeStart = first || localStart === dur;
        collectReverseRange(events, localStart, localEnd, includeStart, clipId, layer, weight, out);
        first = false;
        cursor = segEnd;
      }
    }
    return;
  }

  // 'ping-pong': each span of length `dur` alternates forward (even) and backward (odd).
  let cursor = unwrappedPrev;
  let first = includeInitialStart;
  const stepSign = forward ? 1 : -1;
  while (stepSign > 0 ? cursor < unwrappedNext : cursor > unwrappedNext) {
    const span = forward ? Math.floor(cursor / dur) : Math.ceil(cursor / dur) - 1;
    const spanBound = forward ? (span + 1) * dur : span * dur;
    const segEnd = forward
      ? Math.min(unwrappedNext, spanBound)
      : Math.max(unwrappedNext, spanBound);
    const even = ((span % 2) + 2) % 2 === 0;
    const localStart = even ? cursor - span * dur : (span + 1) * dur - cursor;
    const localEnd = even ? segEnd - span * dur : (span + 1) * dur - segEnd;
    if (localEnd >= localStart) {
      collectForwardRange(events, localStart, localEnd, first, clipId, layer, weight, out);
    } else {
      collectReverseRange(events, localStart, localEnd, first, clipId, layer, weight, out);
    }
    first = false;
    cursor = segEnd;
  }
}
