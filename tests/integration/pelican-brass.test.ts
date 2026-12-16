import { createCoastBike } from '../../apps/examples/pelican-ride/src/coast-bike';
import { createCoastBird } from '../../apps/examples/pelican-ride/src/coast-bird';
import { createCoastWorks } from '../../apps/examples/pelican-ride/src/coast-works';
import { describe, it, expect } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { ForwardRenderer, MockRenderBackend } from '@ure/renderer-core';
import { BrassRoute } from '../../apps/examples/pelican-ride/src/brass-route';
import { RideMotion } from '../../apps/examples/pelican-ride/src/motion';
import { Workshop } from '../../apps/examples/pelican-ride/src/workshop';
import { createBrassBike } from '../../apps/examples/pelican-ride/src/brass-bike';
import { createBrassBird } from '../../apps/examples/pelican-ride/src/brass-bird';
import { createBrassWorks } from '../../apps/examples/pelican-ride/src/brass-works';

describe('Steam and coast chapters', () => {
  it('follows the eight storyboard crank marks without a reset at the vehicle change', () => {
    const rock = RideMotion.story('rock'),
      brass = RideMotion.story('brass');
    let prior = 0;
    for (const [seconds, angle] of [
      [24, 316],
      [25, 244],
      [26, 172],
      [27, 100],
      [28, 28],
      [28.75, 244],
      [31, 172],
      [32, 100],
    ] as const) {
      rock.advance(seconds - prior, 48);
      brass.advance(seconds - prior, 48);
      expect(brass.phase).toBe(rock.phase);
      expect(((brass.phase * 180) / Math.PI) % 360).toBeCloseTo(angle, 8);
      prior = seconds;
    }
  });
  it('clears the clock, pushes in on the axle and holds the tracking angle', () => {
    const shot = new BrassRoute();
    for (const width of [605, 1360, 2800]) {
      shot.sample(26, -200, width);
      expect(shot.edge).toBeGreaterThan(width - 200 + 380);
      shot.sample(28, -200, width);
      expect(shot.edge).toBeLessThan(-200 - 380);
      expect(shot.yaw).toBe(0);
      shot.sample(28.78, -200, width);
      expect(shot.push).toBe(1);
      shot.sample(31, -200, width);
      expect((shot.yaw * 180) / Math.PI).toBeCloseTo(17, 0);
      for (const t of [32, 38, 41]) {
        shot.sample(t, -200, width);
        expect(shot.push).toBe(0);
        expect((shot.yaw * 180) / Math.PI).toBeCloseTo(25);
        expect(shot.steam).toBe(t === 41 ? 1 : 0);
      }
    }
  });
  it('keeps phase through the spray, then raises the camera and clears the shadow', () => {
    const steam = RideMotion.story('brass'),
      coast = RideMotion.story('coast');
    const route = new BrassRoute();
    for (const t of [41, 42, 43, 48, 52, 56]) {
      steam.advance(t - steam.seconds, 48);
      coast.advance(t - coast.seconds, 48);
      expect(steam.phase).toBe(coast.phase);
      expect(coast.frontAngle).toBeCloseTo((t * 1.6 * Math.PI * 44) / 16, 8);
      expect(coast.frontAngle).toBe(coast.rearAngle);
      route.sample(t, -120, 1360);
      if (t === 43) {
        expect(route.yaw).toBeCloseTo(0);
        expect((route.pitch * 180) / Math.PI).toBeCloseTo(11);
      }
      if (t === 48) expect(route.shade).toBeGreaterThan(0.7);
      if (t >= 52) {
        expect(route.shade).toBe(0);
        expect((route.yaw * 180) / Math.PI).toBeCloseTo(-25);
        expect((route.pitch * 180) / Math.PI).toBeCloseTo(19);
      }
    }
  });
  it.each([
    [12, false],
    [20, false],
    [12, true],
    [20, true],
  ] as const)(
    'uses independent joints, shared bridge spans and stable transforms at detail %i, coastal %s',
    (detail, coastal) => {
      const backend = new MockRenderBackend();
      backend.initialize(new CapabilityRegistry());
      const renderer = new ForwardRenderer(backend);
      try {
        const shop = new Workshop(detail, coastal ? 'coast' : 'brass');
        const bike = coastal ? createCoastBike(shop) : createBrassBike(shop),
          bird = coastal ? createCoastBird(shop) : createBrassBird(shop),
          works = coastal ? createCoastWorks(shop) : createBrassWorks(shop);
        const parts = shop.upload(renderer);
        const meshes = new Set(parts.map((p) => p.mesh.id));
        expect(parts.length - meshes.size).toBe(coastal ? 9 : 8);
        const motion = RideMotion.story(coastal ? 'coast' : 'brass');
        motion.advance(coastal ? 42 : 26, 48);
        const matrices = parts.map((p) => p.worldMatrix);
        for (let i = 0; i < 450; i++) {
          motion.advance(1 / 30, i < 180 ? 48 : i < 300 ? 0 : 96);
          bike(motion);
          bird(motion, motion.travelTime);
          works(motion, 1600, motion.travelTime);
          for (const part of parts) {
            if (!part.worldMatrix.elements.every(Number.isFinite))
              throw Error(part.mesh.id + ' at frame ' + i);
          }
          for (const side of [-1, 1]) {
            const leg = side === 1 ? motion.near : motion.far;
            const contacts = parts.filter((part) => {
              const e = part.worldMatrix.elements;
              return (
                e[14] === 45 * side &&
                Math.abs((e[12] ?? 0) - leg.pedalX) < 0.0001 &&
                Math.abs((e[13] ?? 0) + leg.pedalY) < 0.0001
              );
            });
            // Shoe and pedal have separate meshes with the same contact frame.
            expect(contacts).toHaveLength(2);
          }
        }
        parts.forEach((part, i) => expect(part.worldMatrix).toBe(matrices[i]));
      } finally {
        renderer.dispose();
        backend.dispose();
      }
    },
  );
});
