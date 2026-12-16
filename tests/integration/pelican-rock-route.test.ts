import { describe, expect, it } from 'vitest';
import { RideMotion } from '../../apps/examples/pelican-ride/src/motion';
import { RockRoute } from '../../apps/examples/pelican-ride/src/rock-route';

describe('rock chapter', () => {
  it('pulls back once, reveals the mural in order and holds the exit', () => {
    const ride = new RideMotion('rock'),
      route = new RockRoute();
    const sample = (time: number) => {
      ride.advance(time - ride.seconds, 48);
      route.sample(ride);
      return [route.closeUp, route.stag, route.doe, route.fawn, route.sun, route.exit];
    };
    expect(sample(0)).toEqual([1, 0, 0, 0, 0, 0]);
    expect(sample(3)[0]).toBeCloseTo(0);
    expect(sample(3.5)[1]).toBeGreaterThan(0);
    expect(sample(4.7).slice(1, 3)).toEqual([1, 1]);
    expect(sample(5.5)).toEqual([0, 1, 1, 1, 0, 0]);
    expect(sample(7.5)).toEqual([0, 1, 1, 1, 1, 0]);
    expect(sample(10)[5]).toBeGreaterThan(0);
    expect(sample(12.1)).toEqual([0, 1, 1, 1, 1, 1]);
    const end = { ...route };
    sample(300);
    expect(route).toEqual(end);
  });
  it('tracks travelled distance across a stop and variable playback rates', () => {
    const a = new RideMotion('rock'),
      b = new RideMotion('rock');
    a.advance(4, 48);
    a.advance(1, 0);
    const left = new RockRoute(),
      right = new RockRoute();
    left.sample(a);
    a.advance(30, 0);
    right.sample(a);
    expect(left).toEqual(right);
    expect(right.time).toBeCloseTo(4.5);
    b.advance(4.5, 48);
    right.sample(b);
    expect(right.time).toBeCloseTo(left.time);
    expect(right.wall).toBeCloseTo(left.wall);
    expect(right.doe).toBeCloseTo(left.doe);
  });
  it('replays with the initial joint positions, cadence and clock for both vehicles', () => {
    for (const era of ['rock', 'brass'] as const) {
      const ride = new RideMotion(era),
        fresh = new RideMotion(era);
      const first = ride.near;
      ride.advance(12.7, 90);
      ride.reset();
      expect(ride.near).toBe(first);
      expect(ride).toEqual(fresh);
    }
  });
});
