import { rideSpec, type RideMotion } from './motion';
import type { Workshop } from './workshop';

const brass = '#e2a048';
const gold = '#ffda7a';
const copper = '#a25426';
const iron = '#3a2830';
const tire = '#201d27';
const enamel = '#702c21';
const leather = '#552a22';
type Part = ReturnType<Workshop['part']>;

function wheel(part: Part, radius: number, spokes: number, tube: number) {
  const rim = radius - 2 * tube;
  part.ring(tire, 0, 0, 0, radius - tube, tube);
  part.ring(copper, 0, 0, 0, rim, 2.65);
  part.rod(brass, 0, 0, -12, 0, 0, 12, 6.5);
  for (const side of [-1, 1]) {
    part.ring(gold, 0, 0, side * 2, rim, 1.35);
    part.rod(iron, 0, 0, side * 7, 0, 0, side * 10, 10);
    part.ring(gold, 0, 0, side * 10, 8.4, 1.6);
  }
  // Alternate hub flanges so that the spokes open into two cones in the tracking shot.
  for (let i = 0; i < spokes; i++) {
    const a = (i * Math.PI * 2) / spokes;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const side = i % 2 === 0 ? 1 : -1;
    part.rod(
      side > 0 ? '#b9824e' : '#674742',
      7 * dx,
      7 * dy,
      8 * side,
      rim * dx,
      rim * dy,
      0,
      0.94,
      0.7,
    );
    part.rod(brass, (rim - 6) * dx, (rim - 6) * dy, 0, rim * dx, rim * dy, 0, 1.12);
  }
}

function frame(part: Part) {
  // Swept backbone with a fine brass pinstripe set into the enamel.
  let x = 349;
  let y = 254;
  for (let i = 1; i <= 18; i++) {
    const t = i / 18;
    const nextX = 349 - 127 * t - 46 * t * t;
    const nextY = 254 + 18 * t + 136 * t * t;
    part.rod(enamel, x, y, 0, nextX, nextY, 0, 6);
    for (const side of [-1, 1]) {
      part.rod(brass, x, y, side * 5.7, nextX, nextY, side * 5.7, 1.4);
    }
    x = nextX;
    y = nextY;
  }
  part.rod(brass, 349, 257, 0, 337, 208, 0, 8, 6);
  part.rod(brass, 337, 208, 0, 375, 205, 0, 6, 5);
  part.rod(gold, 375, 205, -81, 375, 205, 81, 4.2);
  part.ball(copper, 375, 205, 0, 8, 8, 9);
  for (const side of [-1, 1]) {
    // Fork blades clear the tyres while the crank arms rotate outboard.
    const z = side * 15;
    part.rod(brass, x, y, 0, 140, 460, z, 5.6, 4.4);
    part.rod(brass, 140, 460, z, 132, 502, z, 4.5, 3.8);
    part.rod(copper, 132, 502, z, 132, 502, side * 20, 8.8);
    part.ball(gold, 132, 502, side * 20, 5, 5, 3);
    part.rod(copper, 349, 254, 0, 353, 262, z, 8);
    part.rod(brass, 353, 262, z, 377, 415, z, 6, 4.5);
    part.rod(gold, 353, 262, z, 355, 275, z, 7);
    part.rod(copper, 375, 402, z, 377, 415, z, 6.5);
    part.rod(leather, 375, 205, side * 46, 375, 205, side * 80, 7);
    for (const end of [46, 80]) {
      part.rod(brass, 375, 205, side * end, 375, 205, side * (end + 3), 8);
    }
    part.ball(gold, 375, 205, side * 83, 5, 5, 3);
  }
}

function saddle(part: Part) {
  part.rod(brass, 266, 256, 0, 333, 256, 0, 3);
  part.rod(copper, 333, 256, 0, 333, 240, 0, 5);
  part.ball(iron, 298, 239, 0, 40, 6, 24);
  part.ball(leather, 297, 235, 0, 43, 7, 26);
  for (const side of [-1, 1]) {
    const z = side * 13;
    part.rod(copper, 268, 256, 0, 268, 256, z, 3);
    part.rod(iron, 268, 256, z, 268, 240, z, 4.5);
    for (let y = 244; y < 256; y += 4) part.rod(brass, 268, y, z, 268, y + 2, z, 7);
    for (let i = -2; i <= 2; i++)
      part.ball(gold, 297 + 11 * i, 237, side * (25 - i * i), 1.7, 1.7, 1.7);
  }
}

function headlamp(part: Part) {
  part.rod(iron, 350, 248, 0, 391, 244, 0, 3.6);
  part.rod(copper, 391, 245, 0, 391, 232, 0, 4);
  part.ball(enamel, 390, 233, 0, 17, 14, 14);
  part.rod(brass, 390, 233, 0, 401, 233, 0, 14, 16);
  part.rod(gold, 401, 233, 0, 404, 233, 0, 16);
  part.ball('#fff3bc', 404, 233, 0, 6, 13, 13);
  part.ball(brass, 390, 219, 0, 4, 3, 4);
}

function pedal(part: Part) {
  // Local origin is the sole contact. The spindle is free to turn with the foot.
  part.rod(iron, 0, 0, -15, 0, 0, 15, 2);
  for (const side of [-1, 1]) {
    part.rod(leather, 10 * side, 4, -13, 10 * side, 4, 13, 4);
    part.rod(brass, -12, 4, 13 * side, 12, 4, 13 * side, 3.2);
    part.ball(gold, 0, 0, 15 * side, 3, 3, 2);
  }
}

export function createBrassBike(shop: Workshop) {
  const spec = rideSpec('brass');
  const fixed = shop.part();
  frame(fixed);
  saddle(fixed);
  headlamp(fixed);
  const front = shop.part();
  const rear = shop.part();
  wheel(front, spec.frontRadius, 36, 5.8);
  wheel(rear, spec.rearRadius, 16, 5.1);
  const crank = shop.part();
  for (const side of [-1, 1]) {
    const z = side * 25;
    const y = -spec.crankRadius * side;
    crank.rod(copper, 0, 0, side * 12, 0, 0, z, 9);
    crank.rod(brass, 0, 0, z, 0, y, z, 6, 3.8);
    crank.ball(gold, 0, 0, z, 7, 7, 7);
    crank.rod(brass, 0, y, z, 0, y, side * 33, 4.4);
  }
  const near = shop.part();
  const far = shop.part();
  pedal(near);
  pedal(far);
  return (ride: RideMotion) => {
    front.pose(spec.frontX, spec.frontY, 0, ride.frontAngle);
    rear.pose(spec.rearX, spec.rearY, 0, ride.rearAngle);
    crank.pose(spec.crankX, spec.crankY, 0, ride.phase);
    near.pose(ride.near.pedalX, ride.near.pedalY, 45, ride.near.footAngle);
    far.pose(ride.far.pedalX, ride.far.pedalY, -45, ride.far.footAngle);
  };
}
