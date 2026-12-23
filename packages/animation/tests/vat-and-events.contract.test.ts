import { describe, expect, it } from 'vitest';
import {
  AnimationClip,
  AnimationPlayer,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
  bakeBoneAnimationVat,
  decodeFloat16,
  encodeFloat16,
  sampleVatClipRow,
  type AnimationEventTrigger,
} from '../src';

function createTwoBoneSkeleton(): Skeleton {
  return new Skeleton('two-bone', [
    { name: 'root', parentIndex: -1, restTranslation: { x: 0, y: 0, z: 0 } },
    { name: 'arm', parentIndex: 0, restTranslation: { x: 0, y: 1, z: 0 } },
  ]);
}

describe('Bone-palette VAT baker (ADR-0130)', () => {
  it('round-trips IEEE-754 float16 values accurately across typical matrix ranges', () => {
    for (const v of [0, 1, -1, 0.5, -3.25, 12.5, 0.001, 42.125]) {
      expect(decodeFloat16(encodeFloat16(v))).toBeCloseTo(v, Math.abs(v) > 4 ? 1 : 3);
    }
    expect(decodeFloat16(encodeFloat16(0))).toBe(0);
  });

  it('bakes skeletal clips into compact rgba16f affine rows matching SkeletonInstance', () => {
    const skel = createTwoBoneSkeleton();
    const walk = new AnimationClip('walk', 'Walk', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 1],
        values: [0, 0, 0, 2, 0, 0],
      }),
      new KeyframeTrack({
        boneIndex: 1,
        property: 'translation',
        times: [0, 1],
        values: [0, 1, 0, 0, 2, 0],
      }),
    ]);
    const idle = new AnimationClip('idle', 'Idle', [], 0);
    const vat = bakeBoneAnimationVat(skel, [walk, idle], { fps: 10 });
    expect(vat.boneCount).toBe(2);
    expect(vat.width).toBe(6); // 2 bones * 3 affine rows
    expect(vat.clips.get('walk')).toMatchObject({ startRow: 0, frameCount: 11, duration: 1 });
    expect(vat.clips.get('idle')).toMatchObject({ startRow: 11, frameCount: 1, duration: 0 });
    expect(vat.height).toBe(12);
    expect(vat.data.length).toBe(6 * 12 * 4);

    // Check mid-frame (t = 0.5 -> row 5) matches direct SkeletonInstance evaluation.
    const inst = new SkeletonInstance(skel);
    walk.samplePose(0.5, inst.pose);
    inst.updateMatrices();
    const rowBase = 5 * vat.width * 4;
    // Bone 0 translation x is stored at texel (0, row).w = offset 3.
    expect(decodeFloat16(vat.data[rowBase + 3] ?? 0)).toBeCloseTo(inst.skinMatrices[12] ?? 0, 2);
    // Bone 1 translation y relative to bind pose is at texel (3 + 1, row).w = offset 12 + 7.
    expect(decodeFloat16(vat.data[rowBase + 12 + 7] ?? 0)).toBeCloseTo(
      inst.skinMatrices[16 + 13] ?? 0,
      2,
    );

    const walkRange = vat.clips.get('walk');
    expect(walkRange).toBeDefined();
    if (walkRange) {
      expect(sampleVatClipRow(walkRange, 0, 'loop')).toEqual({ row0: 0, row1: 1, blend: 0 });
      expect(sampleVatClipRow(walkRange, 1.5, 'loop').row0).toBe(5);
      expect(sampleVatClipRow(walkRange, 2.0, 'once')).toEqual({ row0: 10, row1: 10, blend: 0 });
      expect(sampleVatClipRow(walkRange, 1.25, 'ping-pong').row0).toBe(7);
    }
  });
});

describe('Animation keyframe events (ADR-0131)', () => {
  it('fires events deterministically for once, loop, multi-loop, ping-pong, and weight gating', () => {
    const skel = createTwoBoneSkeleton();
    const attack = new AnimationClip('attack', 'Attack', [], 1.0, [
      { time: 0.7, name: 'recover' },
      { time: 0.0, name: 'windup', payload: { slot: 0 } },
      { time: 0.35, name: 'hit', payload: { damage: 42 } },
    ]);
    expect(attack.events.map((e) => e.name)).toEqual(['windup', 'hit', 'recover']);

    // 1. once: fires windup at t=0 on first tick, hit, recover, then stops.
    const pushed: AnimationEventTrigger[] = [];
    const player = new AnimationPlayer('hero', new SkeletonInstance(skel));
    const unsub = player.onEvent((ev) => pushed.push(ev));
    player.play(attack, { wrapMode: 'once' });
    player.update(0.2);
    player.update(0.3);
    player.update(0.6);
    player.update(0.5);
    expect(pushed.map((e) => e.eventName)).toEqual(['windup', 'hit', 'recover']);
    expect(pushed[1]?.payload).toEqual({ damage: 42 });
    const drained = player.drainEvents();
    expect(drained.map((e) => e.eventName)).toEqual(['windup', 'hit', 'recover']);
    expect(player.drainEvents()).toHaveLength(0);
    unsub();

    // 2. loop with large dt spanning > 2 cycles triggers seam events without double firing.
    const loopPlayer = new AnimationPlayer('minion', new SkeletonInstance(skel));
    loopPlayer.play(attack, { wrapMode: 'loop' });
    loopPlayer.update(2.4);
    expect(loopPlayer.drainEvents().map((e) => e.eventName)).toEqual([
      'windup',
      'hit',
      'recover',
      'windup',
      'hit',
      'recover',
      'windup',
      'hit',
    ]);

    // 3. ping-pong reverses event order on the return half (1.0 -> 0.25 crosses recover then hit).
    const ppPlayer = new AnimationPlayer('pp', new SkeletonInstance(skel));
    ppPlayer.play(attack, { wrapMode: 'ping-pong' });
    ppPlayer.update(1.75);
    expect(ppPlayer.drainEvents().map((e) => e.eventName)).toEqual([
      'windup',
      'hit',
      'recover',
      'recover',
      'hit',
    ]);

    // 4. minEventWeight suppresses events from faded-out clips.
    const quietPlayer = new AnimationPlayer('quiet', new SkeletonInstance(skel));
    quietPlayer.play(attack, { wrapMode: 'once', weight: 0.02, minEventWeight: 0.1 });
    quietPlayer.update(1.0);
    expect(quietPlayer.drainEvents()).toHaveLength(0);
  });

  it('supports reverse once playback cleanly', () => {
    const skel = createTwoBoneSkeleton();
    const clip = new AnimationClip('rev', 'Rev', [], 1.0, [
      { time: 0.2, name: 'a' },
      { time: 0.8, name: 'b' },
    ]);
    const player = new AnimationPlayer('rev', new SkeletonInstance(skel));
    player.play(clip, { wrapMode: 'once', startTime: 1.0, speed: -1 });
    player.update(1.0);
    expect(player.drainEvents().map((e) => e.eventName)).toEqual(['b', 'a']);
  });
});
