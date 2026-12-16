import { describe, expect, it } from 'vitest';
import { Expression } from '../../apps/examples/pelican-ride/src/expression';

describe('Rider acting', () => {
  it.each([false, true])(
    'looks before lifting the bill and settles after the cue (coastal=%s)',
    (coast) => {
      const pose = new Expression();
      const start = coast ? 43 : 28;
      pose.sample(coast, start, start, 48);
      expect(pose.open).toBeGreaterThan(0.85);
      pose.sample(coast, coast ? 45.9 : 29.95, 0, 48);
      expect(pose.dy).toBeLessThan(-3);
      expect(pose.tilt).toBe(0);
      const jaw = pose.jaw;
      pose.sample(coast, coast ? 49 : 31, 0, 48);
      expect(pose.tilt).toBeLessThan(-0.08);
      expect(pose.jaw).toBeGreaterThan(jaw);
      pose.sample(coast, coast ? 54 : 39, 0, 48);
      expect(pose.tilt).toBeGreaterThan(0);
      expect(pose.open).toBeLessThan(0.75);
      pose.sample(coast, coast ? 56 : 41.5, 0, 48);
      expect(pose.tilt).toBe(0);
      expect(pose.jaw).toBe(jaw);
    },
  );

  it.each([false, true])('breathes and blinks while travel is stopped (coastal=%s)', (coast) => {
    const pose = new Expression();
    let minOpen = Infinity,
      maxOpen = 0,
      minJaw = Infinity,
      maxJaw = 0;
    for (let i = 0; i <= 600; i++) {
      pose.sample(coast, coast ? 49 : 31, i / 60, 0);
      minOpen = Math.min(minOpen, pose.open);
      maxOpen = Math.max(maxOpen, pose.open);
      minJaw = Math.min(minJaw, pose.jaw);
      maxJaw = Math.max(maxJaw, pose.jaw);
    }
    expect(minOpen).toBeGreaterThan(0);
    expect(minOpen).toBeLessThan(0.08);
    expect(maxOpen).toBeGreaterThan(0.95);
    expect(maxJaw - minJaw).toBeGreaterThan(0.008);
  });
});
