import { rideSpec, type RideMotion, type RideSpec } from './motion';
import type { Workshop } from './workshop';

type Part = ReturnType<Workshop['part']>;
const ink = '#142635',
  carbon = '#25495b',
  teal = '#087a86',
  gold = '#ffd581',
  silver = '#adcccd',
  ivory = '#fff6d5';
const tau = Math.PI * 2;

function wheel(p: Part, r: number) {
  p.ring('#151c27', 0, 0, 0, r - 5, 5);
  p.ring(carbon, 0, 0, 0, r - 12, 5.4);
  p.rod(ink, 0, 0, -9, 0, 0, 9, 5);
  for (const side of [-1, 1]) {
    p.ring(silver, 0, 0, side * 4.4, r - 8, 1);
    p.ring(ink, 0, 0, side * 2.5, r - 15, 1.45);
    p.rod(gold, 0, 0, side * 7, 0, 0, side * 9, 8);
    for (let i = 0; i < 3; i++) {
      const a = (i * tau) / 3;
      p.rod(
        ivory,
        76 * Math.cos(a),
        76 * Math.sin(a),
        side * 5,
        76 * Math.cos(a + 0.13),
        76 * Math.sin(a + 0.13),
        side * 5,
        1.4,
      );
    }
  }
  for (let i = 0; i < 24; i++) {
    const a = (i * tau) / 24,
      side = i % 2 === 0 ? 1 : -1;
    p.rod(
      ink,
      7 * Math.cos(a + 0.57 * side),
      7 * Math.sin(a + 0.57 * side),
      side * 8,
      74 * Math.cos(a),
      74 * Math.sin(a),
      0,
      0.95,
      0.76,
    );
  }
  p.rod(silver, 0, -74, 0, 0, -65, 0, 1.4);
}

function chassis(p: Part) {
  p.rod(teal, 237, 364, 0, 397, 360, 0, 6, 8);
  p.rod(teal, 290, 463, 0, 397, 364, 0, 9, 8);
  p.rod(carbon, 290, 463, 0, 237, 364, 0, 7, 6);
  p.rod(ink, 237, 364, 0, 225, 338, 0, 5);
  p.rod(ink, 397, 364, 0, 389, 325, 0, 9, 7);
  p.rod(gold, 395, 351, 0, 396, 356, 0, 9.4);
  p.rod(ink, 389, 325, 0, 418, 315, 0, 6, 5);
  p.rod(carbon, 418, 315, -56, 418, 315, 56, 4);
  p.ball(ink, 227, 337, 0, 30, 8, 23);
  p.ball(carbon, 246, 338, 0, 26, 5, 12);
  p.rod(silver, 224, 346, 0, 260, 340, 0, 2);
  p.rod('#d54334', 225, 350, -8, 225, 350, 8, 5);
  for (const side of [-1, 1]) {
    const z = side * 14;
    p.rod(carbon, 163, 472, z, 237, 364, 0, 3.6, 5);
    p.rod(teal, 163, 472, z, 290, 463, side * 9, 4, 6);
    p.rod(teal, 397, 364, 0, 407, 383, z, 8, 6);
    p.rod(carbon, 407, 383, z, 451, 472, z, 6, 3.7);
    p.rod(gold, 412, 393, z, 414, 397, z, 6.4);
    p.rod(ivory, 241, 362, side * 5, 392, 358, side * 7, 1.3);
    p.rod(gold, 295, 459, side * 8, 391, 369, side * 7, 1.3);
    for (let i = 0; i < 3; i++)
      p.rod(ivory, 351 + i * 8, 398 - i * 7, side * 8, 360 + i * 8, 407 - i * 7, side * 8, 1.8);
    for (const x of [163, 451]) {
      p.rod(ink, x, 472, z, x, 472, side * 18, 6);
      p.ball(gold, x, 472, side * 18, 4, 4, 2);
    }
    // A wrapped half-circle from the bar top down to the lower grip.
    const grip = side * 56;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI,
        b = ((i + 1) / 16) * Math.PI;
      p.rod(
        i % 4 === 0 ? gold : ink,
        418 + 21 * Math.sin(a),
        330.5 - 15.5 * Math.cos(a),
        grip,
        418 + 21 * Math.sin(b),
        330.5 - 15.5 * Math.cos(b),
        grip,
        5.8,
      );
    }
    p.rod(ink, 418, 346, grip, 401, 346, grip, 5.8);
    p.rod(gold, 401, 346, grip, 399, 346, grip, 6);
    p.rod(ink, 430, 317, grip, 436, 306, grip, 6, 4);
    p.rod(silver, 436, 306, grip, 446, 334, grip, 2.5, 1.3);
  }
}

function gear(p: Part, r: number, teeth: number) {
  p.ring(ink, 0, 0, 18, r - 1.5, 2.6);
  p.ring(silver, 0, 0, 20, r - 2, 0.95);
  for (let i = 0; i < teeth; i++) {
    const a = (tau * i) / teeth;
    p.rod(gold, r * Math.cos(a), r * Math.sin(a), 17, r * Math.cos(a), r * Math.sin(a), 20, 1.15);
  }
}

// The two straight chain runs follow the external common tangents of the sprockets.
function chain(shop: Workshop, p: Part, s: RideSpec, side: number, large: number, small: number) {
  const dx = s.crankX - s.rearX,
    dy = s.crankY - s.rearY;
  const angle = Math.atan2(dy, dx) + side * Math.asin((large - small) / Math.hypot(dx, dy));
  const c = Math.cos(angle),
    sn = Math.sin(angle);
  const x = s.rearX - side * small * sn,
    y = s.rearY + side * small * c;
  const length = Math.hypot(dx, dy) * Math.cos(angle - Math.atan2(dy, dx));
  p.rod(ink, x, y, 18, x + length * c, y + length * sn, 18, 1.95);
  const links = shop.part(),
    pitch = (tau * large) / 44;
  for (let d = 0; d < length - pitch; d += pitch) {
    links.rod(silver, d, 0, -1, d, 0, 1, 1.08);
  }
  return (phase: number) => {
    const travel = (large * phase) % pitch;
    const offset = side === 1 ? pitch - travel : travel;
    links.pose(x + offset * c, y + offset * sn, 20, angle);
  };
}

export function createCoastBike(shop: Workshop) {
  const spec = rideSpec('coast');
  const fixed = shop.part(),
    front = shop.part(),
    rear = shop.part(),
    crank = shop.part();
  chassis(fixed);
  wheel(front, spec.frontRadius);
  wheel(rear, spec.rearRadius);
  const large = 27.5,
    small = large / spec.gearing;
  gear(crank, large, 44);
  gear(rear, small, 16);
  rear.rod(carbon, 0, 0, 10, 0, 0, 19, 14, 8);
  for (let i = 0; i < 4; i++) rear.ring(silver, 0, 0, 10 + i * 2, 14 - i * 1.4, 1);
  const upper = chain(shop, fixed, spec, -1, large, small);
  const lower = chain(shop, fixed, spec, 1, large, small);
  for (let i = 0; i < 5; i++) {
    const a = (tau * i) / 5;
    crank.rod(carbon, 0, 0, 18, 25 * Math.cos(a), 25 * Math.sin(a), 18, 5, 3);
    crank.ball(silver, 19 * Math.cos(a), 19 * Math.sin(a), 21, 2, 2, 1);
  }
  crank.rod(ink, 0, 0, -27, 0, 0, 27, 7);
  for (const side of [-1, 1]) {
    const y = -side * spec.crankRadius,
      z = side * 26;
    crank.rod(ink, 0, 0, z, 0, y, z, 6, 3.8);
    crank.rod(silver, 0, 0, z + 5 * side, 0, y, z + 3 * side, 1.5);
    crank.ball(gold, 0, 0, z + side * 2, 4, 4, 2);
    crank.rod(carbon, 0, y, z, 0, y, side * 45, 3);
  }
  const near = shop.part();
  near.box(ink, 0, 3, 0, 31, 6, 23);
  near.box(gold, 0, 3, 0, 26, 2, 25);
  const far = shop.clone(near);
  return (ride: RideMotion) => {
    front.pose(spec.frontX, spec.frontY, 0, ride.frontAngle);
    rear.pose(spec.rearX, spec.rearY, 0, ride.rearAngle);
    crank.pose(spec.crankX, spec.crankY, 0, ride.phase);
    near.pose(ride.near.pedalX, ride.near.pedalY, 45, ride.near.footAngle);
    far.pose(ride.far.pedalX, ride.far.pedalY, -45, ride.far.footAngle);
    upper(ride.phase);
    lower(ride.phase);
  };
}
