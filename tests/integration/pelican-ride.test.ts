import { describe, expect, it } from 'vitest';
import { RideMotion, rideSpec, type LegPose } from '../../apps/examples/pelican-ride/src/motion';

const turn = 2 * Math.PI;
const start = turn / 9;

// Independent dimensions from the two side-view drawings, in artboard units.
const drawings = [
  {
    era: 'rock',
    radius: 44,
    rear: 88,
    front: 88,
    gearing: 1.75,
    thigh: 87,
    shin: 98,
    gripX: 389,
    gripY: 325,
  },
  {
    era: 'brass',
    radius: 47,
    rear: 58,
    front: 145,
    gearing: 1,
    thigh: 113,
    shin: 122,
    gripX: 375,
    gripY: 205,
  },
] as const;

// Reconstruct the webbed foot from fixed lengths and joint directions.
// Using the reported ankle itself as the starting point would hide bone stretch.
function contactError(leg: LegPose, thigh: number, shin: number): number {
  const upper = Math.atan2(leg.kneeY - leg.hipY, leg.kneeX - leg.hipX);
  const lower = Math.atan2(leg.ankleY - leg.kneeY, leg.ankleX - leg.kneeX);
  const x = leg.hipX + thigh * Math.cos(upper) + shin * Math.cos(lower);
  const y = leg.hipY + thigh * Math.sin(upper) + shin * Math.sin(lower);
  const c = Math.cos(leg.footAngle);
  const s = Math.sin(leg.footAngle);
  return Math.hypot(x + 12 * c - 16 * s - leg.pedalX, y + 12 * s + 16 * c - leg.pedalY);
}

for (const drawing of drawings) {
  const { era, radius, rear, front, gearing, thigh, shin, gripX, gripY } = drawing;

  describe(`pelican ride · ${era}`, () => {
    it('holds pedal contact and rolls without skid for ten continuous crank revolutions', () => {
      const ride = new RideMotion(era);
      const spec = rideSpec(era);
      expect(spec.rearY + rear).toBe(560);
      expect(spec.frontY + front).toBe(560);
      expect([spec.rearX, spec.frontX]).toEqual(era === 'rock' ? [163, 451] : [132, 377]);
      expect([spec.hipX, spec.hipY]).toEqual(era === 'rock' ? [244, 323] : [305, 229]);
      expect([spec.thigh, spec.shin, spec.crankRadius]).toEqual([thigh, shin, radius]);
      expect([spec.crankX, spec.crankY]).toEqual(era === 'rock' ? [290, 463] : [377, 415]);

      let maxContactError = 0;
      let maxPedalError = 0;
      let maxStretch = 0;
      let maxHeelPitch = 0;
      let maxHipShift = 0;
      let maxTravelError = 0;
      let minForwardBend = Infinity;
      let minGripClearance = Infinity;
      let highestKnee = Infinity;
      let lowestKnee = -Infinity;
      const legs = [ride.near, ride.far];
      for (let i = 0; i <= 1500; i++) {
        if (i > 0) ride.advance(1 / 120, 48);
        const rotation = (i * turn) / 150;
        const expectedDistance = rotation * front * gearing;
        maxTravelError = Math.max(
          maxTravelError,
          Math.abs(ride.distance - expectedDistance),
          Math.abs(ride.frontAngle * front - expectedDistance),
          Math.abs(ride.rearAngle * rear - expectedDistance),
        );
        for (const leg of legs) {
          const angle = start + rotation + (leg === ride.near ? 0 : Math.PI);
          const x = leg.pedalX - spec.crankX - radius * Math.sin(angle);
          const y = leg.pedalY - spec.crankY + radius * Math.cos(angle);
          maxPedalError = Math.max(maxPedalError, Math.hypot(x, y));
          maxContactError = Math.max(maxContactError, contactError(leg, thigh, shin));
          const dx = leg.ankleX - leg.hipX;
          const dy = leg.ankleY - leg.hipY;
          maxStretch = Math.max(
            maxStretch,
            Math.abs(Math.hypot(leg.kneeX - leg.hipX, leg.kneeY - leg.hipY) - thigh),
            Math.abs(Math.hypot(leg.kneeX - leg.ankleX, leg.kneeY - leg.ankleY) - shin),
          );
          maxHeelPitch = Math.max(maxHeelPitch, Math.abs(leg.footAngle));
          maxHipShift = Math.max(
            maxHipShift,
            Math.hypot(leg.hipX - spec.hipX, leg.hipY - spec.hipY),
          );
          const bend = (leg.kneeX - leg.hipX) * dy - (leg.kneeY - leg.hipY) * dx;
          minForwardBend = Math.min(minForwardBend, bend / Math.hypot(dx, dy));
          minGripClearance = Math.min(
            minGripClearance,
            Math.hypot(leg.kneeX - gripX, leg.kneeY - gripY),
          );
          highestKnee = Math.min(highestKnee, leg.kneeY);
          lowestKnee = Math.max(lowestKnee, leg.kneeY);
        }
      }
      expect(ride.phase - start).toBeCloseTo(10 * turn, 9);
      expect(ride.near).toBe(legs[0]);
      expect(ride.far).toBe(legs[1]);
      expect(maxTravelError).toBeLessThan(1e-6);
      expect(maxStretch).toBeLessThan(1e-6);
      expect(maxHeelPitch).toBeGreaterThan(0.05);
      expect(maxHeelPitch).toBeLessThan(Math.PI / 12);
      expect(maxHipShift).toBeGreaterThan(0.5);
      expect(maxHipShift).toBeLessThan(2);
      expect(maxContactError).toBeLessThan(1e-6);
      expect(maxPedalError).toBeLessThan(1e-6);
      expect(minForwardBend).toBeGreaterThan(20);
      expect(minGripClearance).toBeGreaterThan(35);
      expect(lowestKnee - highestKnee).toBeGreaterThan(60);
    });

    it('replays eight seconds of cruise, acceleration, slowdown and recovery at 30/60/120 Hz', () => {
      const reference = new RideMotion(era);
      const replays = [
        { replay: new RideMotion(era), steps: 2 },
        { replay: new RideMotion(era), steps: 4 },
      ];
      let maxDelta = 0;
      for (const target of [48, 82, 19, 48]) {
        for (let i = 0; i < 60; i++) {
          reference.advance(1 / 30, target);
          for (const { replay, steps } of replays) {
            for (let j = 0; j < steps; j++) replay.advance(1 / (30 * steps), target);
            maxDelta = Math.max(
              maxDelta,
              Math.abs(reference.phase - replay.phase),
              Math.abs(reference.rpm - replay.rpm),
              Math.abs(reference.distance - replay.distance),
              Math.abs(reference.near.kneeY - replay.near.kneeY),
              Math.abs(reference.far.kneeX - replay.far.kneeX),
            );
          }
        }
        expect(reference.rpm).toBe(target);
      }
      expect(reference.seconds).toBeCloseTo(8, 10);
      expect(maxDelta).toBeLessThan(1e-8);
    });

    it('accepts fractional ramps, stops at zero, and ignores invalid steps', () => {
      const ride = new RideMotion(era);
      ride.advance(0.25, 500);
      expect(ride.rpm).toBe(60);
      ride.advance(2, -8);
      expect(ride.rpm).toBe(0);
      // Trapezoid from 48 to 60, triangle from 60 to 0, then 0 for 0.75 seconds.
      expect(ride.phase - start).toBeCloseTo((turn * (54 * 0.25 + 30 * 1.25)) / 60, 10);
      const phase = ride.phase;
      const leg = { ...ride.near };
      ride.advance(1, 0);
      ride.advance(0, 48);
      ride.advance(-1, 48);
      ride.advance(NaN, 48);
      ride.advance(Infinity, 48);
      ride.advance(1, NaN);
      expect(ride.seconds).toBe(3.25);
      expect(ride.phase).toBe(phase);
      expect(ride.near).toEqual(leg);
      ride.advance(0.5, 96);
      expect(ride.rpm).toBe(24);
      ride.advance(2, 200);
      expect(ride.rpm).toBe(96);
    });
  });
}
