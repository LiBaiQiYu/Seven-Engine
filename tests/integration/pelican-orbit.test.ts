import { describe, expect, it } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { ForwardRenderer, MockRenderBackend } from '@ure/renderer-core';
import { RideMotion } from '../../apps/examples/pelican-ride/src/motion';
import { Workshop } from '../../apps/examples/pelican-ride/src/workshop';
import { createShip } from '../../apps/examples/pelican-ride/src/orbit-ship';
import { createOrbitBird } from '../../apps/examples/pelican-ride/src/orbit-bird';
import { Flyby } from '../../apps/examples/pelican-ride/src/flyby';

describe('Orbit finale', () => {
  it('transfers both feet to the rests without stretching the legs', () => {
    const ride = RideMotion.story('coast');
    for (let i = 0; i < 180; i++) {
      ride.advance(1 / 144, 48);
      for (const w of [0, 0.25, 0.5, 0.75, 1]) {
        ride.landFeet(w);
        for (const foot of [ride.near, ride.far]) {
          expect(Math.hypot(foot.hipX - foot.kneeX, foot.hipY - foot.kneeY)).toBeCloseTo(87, 7);
          expect(Math.hypot(foot.ankleX - foot.kneeX, foot.ankleY - foot.kneeY)).toBeCloseTo(98, 7);
        }
      }
      expect(ride.near.pedalX).toBe(317);
      expect(ride.far.pedalX).toBe(330);
      expect(ride.near.pedalY).toBe(445);
      expect(ride.far.pedalY).toBe(445);
    }
  });
  it.each([12, 20])('keeps boots inside the ship at detail %i', (detail) => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    try {
      const shop = new Workshop(detail, 'orbit');
      const ship = createShip(shop),
        bird = createOrbitBird(shop);
      const items = shop.upload(renderer);
      const ride = RideMotion.story('coast');
      ride.advance(57, 48);
      for (let i = 0; i < 540; i++) {
        ride.advance(1 / 30, i < 240 ? 48 : i < 300 ? 0 : 96);
        const time = ride.travelTime;
        ship(ride);
        bird(ride, time);

        let near = 0,
          far = 0;
        for (const { worldMatrix } of items) {
          const e = worldMatrix.elements;
          if (!e.every(Number.isFinite)) throw Error('Invalid pose ' + time);
          if (e[13] !== -445) continue;
          if (e[12] === 317 && e[14] === 45) near++;
          if (e[12] === 330 && e[14] === -45) far++;
        }
        expect([near, far]).toEqual([1, 1]);
      }
    } finally {
      renderer.dispose();
      backend.dispose();
    }
  });
  it('applies a bounded tidal stretch towards the attractor and relaxes at distance', () => {
    const flight = new Flyby();
    for (const w of [605, 1600]) {
      for (let i = 0; i <= 180; i++) {
        const t = 57 + i / 10;
        flight.path(t, t, 0, 0, w, 900);
        expect(flight.x).toBeGreaterThan(0);
        expect(flight.x).toBeLessThan(w);
        for (const d of [1, 400, 800, 4000]) {
          flight.pose(t, t, flight.x + d, flight.y, 150, w, 0, 0);
          const h = flight.hull.elements,
            p = flight.pilot.elements;
          expect(p.every(Number.isFinite)).toBe(true);
          expect(p[0]).toBeCloseTo((h[0] ?? 0) * (1 + flight.tide), 5);
          expect(p[1]).toBeCloseTo((h[1] ?? 0) / Math.sqrt(1 + flight.tide), 5);
          if (d === 1) expect(flight.tide).toBeCloseTo(0.32, 5);
          if (d === 4000) expect(flight.tide).toBeLessThan(0.001);
        }
      }
    }
  });
  it('matches both sides of the loop and carries the excess travel at variable speed', () => {
    const ride = RideMotion.story('rock');
    const start = ride.phase;
    ride.preRoll(-1 / 30, 48);
    ride.advance(1 / 30, 48);
    expect(ride.phase).toBeCloseTo(start, 10);
    ride.advance(80, 96);
    ride.wrap(0.013);
    expect(ride.rpm).toBe(96);
    expect(ride.travelTime).toBeCloseTo(0.013, 10);
    ride.advance(0.01, 96);
    expect(ride.travelTime).toBeCloseTo(0.033, 10);
  });
});
