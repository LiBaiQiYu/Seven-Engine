import type { RideMotion } from './motion';
import type { Workshop } from './workshop';
import { ease } from './rock-route';

type Part = ReturnType<Workshop['part']>;
const shell = '#101c32';
const steel = '#285475';
const glass = '#1b91b8';
const ice = '#a4faff';
const pearl = '#cce6ee';
const hot = '#ff754f';
const tau = Math.PI * 2;

function rotor(part: Part) {
  part.ring(shell, 0, 0, 0, 67, 12);
  part.rod(shell, 0, 0, -8, 0, 0, 8, 62);
  part.rod(steel, 0, 0, -15, 0, 0, 15, 29);
  for (const side of [-1, 1]) {
    part.ring(glass, 0, 0, 8 * side, 66, 6);
    part.ring(ice, 0, 0, 13 * side, 67, 2.7);
    part.ring(ice, 0, 0, 9 * side, 53, 1.4);
    part.ring(ice, 0, 0, 15 * side, 28, 2.6);
    part.ring(shell, 0, 0, 15 * side, 20, 4);
    part.ball(glass, 0, 0, 15 * side, 17, 17, 7);
    for (let i = 0; i < 12; i++) {
      const a = (tau * i) / 12;
      const x = 46 * Math.cos(a),
        y = 46 * Math.sin(a);
      const u = 34 * Math.cos(a + 0.15),
        v = 34 * Math.sin(a + 0.15);
      part.rod(steel, x, y, 9 * side, u, v, 9 * side, 5, 3);
      part.rod(i % 4 === 0 ? pearl : glass, x, y, 14 * side, u, v, 12 * side, 2, 1);
    }
  }
}

function cowling(p: Part) {
  p.ball(shell, 294, 393, 0, 105, 49, 34);
  p.rod(steel, 181, 360, 0, 244, 396, 0, 19, 39);
  p.rod(shell, 354, 407, 0, 418, 329, 0, 38, 25);
  p.rod(shell, 74, 351, 0, 244, 355, 0, 7, 25);
  p.ball('#081220', 244, 337, 0, 57, 9, 39);
  p.rod(shell, 388, 349, 0, 420, 315, 0, 12, 8);
  p.rod(steel, 420, 315, -73, 420, 315, 73, 5);
  p.rod(glass, 450, 335, 0, 461, 275, 0, 25, 4);
  p.rod(shell, 415, 329, 0, 488, 348, 0, 31, 7);
  p.ball(ice, 485, 347, 0, 8, 4, 13);
  for (const side of [-1, 1]) {
    const z = side * 28;
    p.rod(shell, 138, 451, z, 289, 412, z, 10, 15);
    p.rod(steel, 138, 451, z, 181, 440, z, 8, 9);
    p.rod(ice, 138, 451, z + side * 10, 260, 419, z + side * 12, 1.7);
    p.rod(shell, 418, 346, z, 468, 451, z, 12, 8);
    p.rod(ice, 423, 357, z + side * 12, 468, 451, z + side * 8, 1.6);
    for (const x of [138, 468]) {
      p.rod(steel, x, 451, 0, x, 451, z, 7);
      p.ball(steel, x, 451, z, 12, 12, 11);
      p.ring(ice, x, 451, side * 37, 7, 1.4);
    }
    // Separate trim and inset panels so the seams survive the orbit.
    p.rod(pearl, 72, 347, side * 11, 213, 352, side * 18, 3, 14);
    p.rod(hot, 52, 337, side * 10, 97, 351, side * 12, 1, 8);
    p.rod('#ffdd97', 56, 337, side * 14, 99, 349, side * 20, 1, 2);
    p.rod(ice, 107, 358, side * 18, 223, 364, side * 26, 1.8);
    p.rod(steel, 326, 362, side * 18, 429, 324, side * 15, 24, 18);
    p.rod(pearl, 323, 347, side * 26, 427, 310, side * 16, 6, 12);
    p.rod(ice, 339, 365, side * 40, 439, 328, side * 31, 2);
    p.rod(steel, 335, 432, z, 397, 358, z, 12, 17);
    p.rod(ice, 348, 432, z + side * 12, 404, 359, z + side * 16, 2);
    p.rod(steel, 221, 422, side * 21, 356, 436, side * 21, 11);
    p.rod(ice, 219, 429, z, 355, 443, z, 1.8);
    p.ball(shell, 265, 399, z, 35, 35, 10);
    p.ring(glass, 265, 399, side * 35, 31, 2.7);
    p.ring(ice, 265, 399, side * 38, 21, 1.8);
    p.ball(steel, 265, 399, side * 38, 17, 17, 4);
    p.rod(shell, 420, 315, side * 50, 420, 315, side * 74, 7);
    p.rod(ice, 420, 315, side * 73, 420, 315, side * 76, 7);
  }
}

export function createOrbitBike(shop: Workshop) {
  const rear = shop.part();
  rotor(rear);
  const front = shop.clone(rear);
  const fairing = shop.part();
  cowling(fairing);
  const near = shop.part();
  near.box(shell, 0, 4, 0, 50, 8, 27);
  near.box(ice, 0, 5, 0, 39, 2, 29);
  const far = shop.clone(near);
  const thruster = shop.part();
  for (const side of [-1, 1]) {
    thruster.rod(glass, 0, 0, side * 11, -103, 1, side * 11, 5, 0.3);
    thruster.rod(ice, 0, 0, side * 14, -72, 1, side * 14, 3, 0.2);
  }
  return (ride: RideMotion, time: number) => {
    const spin = ride.distance / 79;
    rear.pose(138, 451, 0, spin);
    front.pose(468, 451, 0, spin);
    fairing.pose(0, 0, 0);
    near.pose(317, 445, 45);
    far.pose(330, 445, -45);
    const power = ease(time, 57, 59) * Math.min(1.4, ride.rpm / 48);
    thruster.pose(82, 351, 0, 0, 0.01 + power * (1 + 0.12 * Math.sin(ride.seconds * 15)), 1, 1);
  };
}
