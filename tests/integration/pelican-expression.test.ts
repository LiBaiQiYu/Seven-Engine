import { describe, expect, it } from 'vitest';
import { Expression, createExpression } from '../../apps/examples/pelican-ride/src/expression';
import { Workshop } from '../../apps/examples/pelican-ride/src/workshop';

function angleOf(matrix: { elements: Float32Array }): number {
  return Math.atan2(-(matrix.elements[1] ?? 0), matrix.elements[0] ?? 0);
}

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

  it('settles the head and throat pouch with damped springs and snaps on seek', () => {
    const shop = new Workshop(12);
    const head = shop.part();
    const face = createExpression(shop, head, false);
    const pose = new Expression();
    face(pose, 0, 0, 0.25, 0);
    expect(angleOf(face.head.worldMatrix)).toBeCloseTo(0.25, 5);
    const pouchStart = angleOf(face.pouch.worldMatrix);
    expect(pouchStart).toBeCloseTo(0.25 + 0.105, 5);

    // A sudden target change leaves the heavy head and pouch lagging behind.
    face(pose, 0, 0, -0.25, 1 / 60);
    const headLag = angleOf(face.head.worldMatrix);
    expect(headLag).toBeGreaterThan(0.15);
    expect(headLag).toBeLessThan(0.25);
    const pouchLag = angleOf(face.pouch.worldMatrix);
    expect(pouchLag).toBeGreaterThan(headLag + 0.08);
    expect(pouchLag).toBeLessThan(pouchStart);

    let seconds = 1 / 60;
    for (let i = 0; i < 90; i++) {
      seconds += 1 / 60;
      face(pose, 0, 0, -0.25, seconds);
    }
    expect(angleOf(face.head.worldMatrix)).toBeCloseTo(-0.25, 2);
    expect(angleOf(face.pouch.worldMatrix)).toBeCloseTo(-0.25 + 0.105, 2);

    // Seeking backwards resets stored velocity instead of oscillating.
    face(pose, 0, 0, 0.18, 0.01);
    expect(angleOf(face.head.worldMatrix)).toBeCloseTo(0.18, 5);
    expect(angleOf(face.pouch.worldMatrix)).toBeCloseTo(0.18 + 0.105, 5);
  });
});
