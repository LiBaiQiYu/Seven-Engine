import { describe, expect, it } from 'vitest';
import { RideMotion } from '../../apps/examples/pelican-ride/src/motion';

const cruise = (48 / 60) * Math.PI * 2;

function sample(t: number) {
  const ride = new RideMotion('rock', true);
  ride.advance(t, 48);
  return ride;
}

describe('Rock to ink ride', () => {
  it('preserves pose and wheel position while changing the rolling ratio', () => {
    const step = 1e-4;
    for (const [t, ratio] of [
      [12, 1.75],
      [13, 1.875],
      [14, 2],
      [26, 2],
    ] as const) {
      const ride = sample(t);
      const fixed = new RideMotion('rock');
      fixed.advance(t, 48);
      expect(ride.phase).toBe(fixed.phase);
      expect(ride.near).toEqual(fixed.near);
      expect(ride.far).toEqual(fixed.far);
      expect(ride.frontAngle).toBe(ride.rearAngle);
      expect(ride.rearAngle * 88).toBeCloseTo(ride.distance, 9);
      for (const dt of [-step, step]) {
        const other = sample(t + dt);
        const gearing = (other.rearAngle - ride.rearAngle) / (other.phase - ride.phase);
        expect(gearing).toBeCloseTo(ratio, 4);
      }
    }
    expect(sample(12).distance).toBeCloseTo(cruise * 12 * 154, 8);
    expect(sample(14).distance).toBeCloseTo(cruise * (12 * 154 + 2 * 165), 8);
    expect(sample(26).distance - sample(14).distance).toBeCloseTo(cruise * 12 * 176, 8);
  });

  it('holds a partial handover while stopped and replays from the initial pose', () => {
    const ride = sample(12.5);
    ride.advance(1, 0);
    expect(ride.travelTime).toBeCloseTo(13);
    const distance = ride.distance;
    ride.advance(30, 0);
    expect(ride.distance).toBe(distance);
    expect(ride.travelTime).toBeCloseTo(13);
    ride.advance(1.5, 48);
    expect(ride.distance).toBeCloseTo(sample(14).distance, 8);
    ride.reset();
    expect(ride.travelTime).toBe(0);
    expect(ride.distance).toBe(0);
    expect(ride.near).toEqual(sample(0).near);
  });

  it.each([30, 60, 120])('integrates the same ride at %i Hz under acceleration', (hz) => {
    const ride = sample(11);
    for (let i = 0; i < hz * 2; i++) ride.advance(1 / hz, 96);
    expect(ride.travelTime).toBeCloseTo(14.5, 9);
    expect(ride.distance).toBeCloseTo(sample(14.5).distance, 8);
  });
});
