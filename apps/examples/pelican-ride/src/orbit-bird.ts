import { TwoBoneIK2D } from '@ure/animation';
import { type RideMotion, rideSpec } from './motion';
import { ease } from './rock-route';
import type { Workshop } from './workshop';

const shell = '#a6d1e2';
const rim = '#89faff';
const alloy = '#496981';
const carbon = '#101d34';
const midnight = '#070f21';
const copper = '#ff9867';
const cobalt = '#235d85';
const ice = '#e2ffff';

// Solve once against the two asymmetric rests. The seat and soles share the
// vehicle transform, so the virtual crank can continue without driving the legs.
function support(shop: Workshop, side: number) {
  const { hipX, hipY, thigh, shin } = rideSpec('coast');
  const footX = side > 0 ? 317 : 330,
    footY = 445,
    z = 45 * side;
  const legSolver = new TwoBoneIK2D(thigh, shin);
  legSolver.solve(hipX, hipY, footX - 12, footY - 16, 1);
  const kx = legSolver.jointX,
    ky = legSolver.jointY;
  const leg = shop.part(),
    boot = shop.part();
  leg.ball(carbon, hipX, hipY, 0, 22, 21, 17);
  leg.rod(carbon, hipX, hipY, 0, kx, ky, 0, 20, 14);
  leg.rod(alloy, hipX + 6, hipY - 6, 7 * side, kx - 12, ky - 6, 7 * side, 13, 9);
  leg.rod(rim, hipX, hipY, 20 * side, kx, ky, 14 * side, 2);
  leg.rod(carbon, kx, ky, 0, footX - 12, footY - 16, 0, 14, 9);
  leg.rod(alloy, kx, ky + 8, 6 * side, footX - 12, footY - 20, 5 * side, 11, 7);
  leg.rod(rim, kx, ky + 10, 17 * side, footX - 12, footY - 20, 12 * side, 1.7);
  leg.ball(midnight, kx, ky, 9 * side, 16, 16, 12);
  leg.ring(rim, kx, ky, 18 * side, 10, 1.8);
  leg.ball(cobalt, kx, ky, 19 * side, 8, 8, 3);
  boot.ball(midnight, 3, -4, 0, 26, 4, 13);
  boot.ball(carbon, 3, -10, 0, 25, 9, 12);
  boot.ball(alloy, -12, -16, 0, 11, 11, 12);
  boot.rod(rim, -15, -7, 12 * side, 19, -6, 10 * side, 1.6);
  boot.rod(shell, -8, -20, side * 10, 11, -9, side * 12, 2.3, 1);
  return () => {
    leg.pose(0, 0, z);
    boot.pose(footX, footY, z);
  };
}

function wing(shop: Workshop, side: number) {
  const z = 63 * side;
  const shoulder = shop.part(),
    arm = shop.part(),
    grip = shop.part();
  const bone = 58;
  const solver = new TwoBoneIK2D(bone, bone);
  shoulder.rod(carbon, 0, 0, 0, bone, 0, 0, 19, 11);
  shoulder.rod(alloy, 4, -4, side * 5, 42, -4, side * 6, 15, 9);
  shoulder.ball(carbon, 0, 0, 0, 21, 21, 15);
  shoulder.ring(rim, 0, 0, side * 12, 13, 2.3);
  shoulder.ball(cobalt, 0, 0, side * 13, 10, 10, 4);
  shoulder.rod(rim, 14, 0, side * 17, 48, 0, side * 11, 1.6);
  arm.ball(midnight, 0, 0, 0, 13, 13, 12);
  arm.rod(carbon, 0, 0, 0, bone, 0, 0, 13, 10);
  arm.rod(shell, 2, -3, side * 6, bone - 14, -4, side * 6, 10, 8);
  arm.rod(rim, 1, -3, side * 16, bone - 14, -4, side * 14, 1.7);
  grip.ball(carbon, -3, -6, 0, 15, 12, 12);
  grip.ball(alloy, 0, -13, 0, 12, 6, 12);
  for (let i = -1; i <= 1; i++) grip.ball(shell, 8, 1, i * 7, 5, 8, 4);
  return (x: number, y: number) => {
    solver.solve(x, y, 420, 315, -1);
    const ex = solver.jointX,
      ey = solver.jointY;
    shoulder.pose(x, y, z, Math.atan2(ey - y, ex - x));
    arm.pose(ex, ey, z, Math.atan2(315 - ey, 420 - ex));
    grip.pose(420, 315, z);
  };
}

function mask(shop: Workshop) {
  const head = shop.part(),
    visor = shop.part(),
    reflection = shop.part(),
    bill = shop.part(),
    pouch = shop.part();
  head.ball(shell, 0, 0, 0, 40, 38, 36);
  head.ball(carbon, -6, -18, 0, 49, 30, 42);
  head.rod(carbon, -15, -26, 0, -68, -13, 0, 22, 1);
  head.ball(rim, -5, -45, 0, 22, 4, 4);
  for (const side of [-1, 1]) {
    head.rod(rim, -58, -15, side * 17, -16, -33, side * 39, 2, 3);
    head.rod(rim, -16, -33, side * 39, 21, -33, side * 30, 3, 1.4);
    head.ball(midnight, -30, -5, side * 34, 15, 15, 8);
    head.ring(alloy, -30, -5, side * 41, 11, 2.5);
    head.ring(rim, -30, -5, side * 43, 7, 1.5);
    head.ball(copper, -30, -5, side * 43, 3, 3, 1.6);
    head.ball(midnight, 9, -7, side * 31, 37, 19, 13);
    head.ball(cobalt, 12, -7, side * 35, 33, 15, 12);
    head.rod(shell, -36, 14, side * 24, 3, 34, side * 23, 12, 9);
    head.rod(carbon, -34, 14, side * 31, 6, 36, side * 26, 8, 8);
    head.rod(rim, -34, 16, side * 39, 6, 36, side * 34, 1.6);
    head.ball(midnight, 11, -6, side * 40, 29, 13, 8);
    head.rod(shell, -12, -16, side * 44, 12, -20, side * 43, 1.5, 0.7);
    visor.ball('#22badf', -6, 0, side * 47, 18, 3, 2);
    visor.ball(rim, 0, 0, side * 48, 12, 11, 3.6);
    visor.ball(midnight, 2, 0, side * 51, 6.6, 8, 2);
    visor.ball(ice, 4, -4, side * 53, 2.7, 2.7, 1.2);
    reflection.rod(copper, -14, 0, side * 54, 13, 0, side * 54, 1, 2.6);
    bill.rod(rim, 0, -7, side * 21, 92, -6, side * 10, 1.9, 1);
    bill.rod(copper, 8, 14, side * 19, 116, 11, side * 4, 2.6, 1.1);
    pouch.rod(rim, 6, 15, side * 17, 49, 42, side * 22, 1.8, 1.2);
  }
  bill.loft(
    shell,
    123,
    (t) => 13 * t ** 5,
    (t) => 2 + 21 * (1 - t * t),
  );
  bill.rod(rim, 122, 13, 0, 124, 23, 0, 3, 0.6);
  const radius = (t: number) => 9 * (1 - t) + 21 * Math.sin(Math.PI * t);
  pouch.loft('#48bace', 122, (t) => 3 + radius(t), radius);
  return (x: number, y: number, nod: number, seconds: number, time: number) => {
    head.pose(x, y, 0, nod);
    const c = Math.cos(nod),
      s = Math.sin(nod);
    // Check the controls on lift-off, then acquire the bend before the body rolls.
    const check = ease(time, 57.3, 57.6) * (1 - ease(time, 58.6, 58.84));
    const lock = ease(time, 62, 62.3) * (1 - ease(time, 70, 71));
    const warm = ease(time, 66.4, 70.4);
    const dx = 17 - 6 * check + 4 * lock;
    const dy = -6 + 5 * check - 3 * lock;
    const blink = Math.abs(((seconds + 1.38) % 4.1) - 2.05);
    const opening = (0.12 + 0.88 * ease(blink, 0.01, 0.115)) * (1 - 0.34 * lock);
    visor.pose(x + dx * c - dy * s, y + dx * s + dy * c, 0, nod, 1, opening);
    const glint = 10 + 9 * warm;
    reflection.pose(
      x + glint * c - 2 * s,
      y + glint * s + 2 * c,
      0,
      nod - 0.2,
      0.001 + warm,
      0.001 + warm,
    );
    const bx = x + 19 * c - 11 * s,
      by = y + 19 * s + 11 * c;
    bill.pose(bx, by, 0, nod + 0.105, 1, 0.55, 1);
    pouch.pose(bx, by + 2, 0, nod + 0.105 + 0.013 * Math.sin(seconds * 3), 0.98, 0.8, 1);
  };
}

// Both sides share one draw per plate. Rotate about the shoulder, not the hip,
// so the air brakes open without sliding away from their mounting points.
function feather(shop: Workshop, layer: number) {
  const plate = shop.part();
  const length = 161 - layer * 19;
  for (const side of [-1, 1]) {
    const z = side * (35 + 7 * layer);
    const edge = z + 9 * side;
    plate.rod(midnight, 0, 0, z, -length, 0, z, 15, 1);
    plate.rod(layer === 1 ? alloy : shell, -8, -2, z, -length, -2, z, 12, 0.7);
    plate.rod(rim, -14, -11, z + 6 * side, -length, -2, z, 2.2, 0.8);
    plate.rod(cobalt, -12, 0, edge, -length + 12, 0, z + 2 * side, 5, 1);
    plate.rod(rim, -29, 0, edge + 5 * side, -length + 10, 0, z + 3 * side, 1.6, 0.6);
    plate.ball(carbon, 0, 0, z, 16, 16, 12);
    plate.ring(copper, 0, 0, edge + 3 * side, 8, 1.8);
  }
  return (x: number, y: number, lean: number, time: number, seconds: number) => {
    const t = time - 0.11 * layer;
    const open =
      ease(t, 57, 58.4) * (1 - ease(t, 59, 60.6)) + ease(t, 62.5, 65) * (1 - ease(t, 69, 72));
    const sweep = -0.23 + (1 - layer) * (0.112 + open * 0.17);
    plate.pose(x, y, 0, lean + sweep + 0.014 * Math.sin(seconds * 4.2 - layer * 0.74));
  };
}

export function createOrbitBird(shop: Workshop, restraint: Workshop = shop) {
  // The lower suit is strapped into the rigid cockpit below the waist.
  const near = support(restraint, 1),
    far = support(restraint, -1);
  const torso = shop.part(),
    neck = shop.part(),
    top = feather(shop, 0),
    middle = feather(shop, 1),
    bottom = feather(shop, 2);
  const nearWing = wing(shop, 1),
    farWing = wing(shop, -1),
    face = mask(shop);
  torso.ball(carbon, 4, -20, 0, 48, 37, 46);
  torso.rod(carbon, 0, -21, 0, 90, -65, 0, 39, 42);
  torso.ball(alloy, 76, -61, 0, 52, 39, 45);
  torso.rod(shell, 49, -48, 0, 94, -65, 0, 36, 38);
  for (const side of [-1, 1]) {
    torso.rod(rim, 3, -20, side * 45, 60, -56, side * 45, 2.1);
  }
  neck.rod(alloy, 0, 0, 0, 44, -10, 0, 32, 24);
  neck.rod(shell, 44, -10, 0, 64, -56, 0, 25, 23);
  neck.ball(shell, 44, -10, 0, 24, 24, 26);
  neck.ball(carbon, 51, -28, 0, 30, 11, 29);
  neck.ball(rim, 53, -32, 0, 30, 4, 30);
  return (ride: RideMotion, time: number) => {
    near();
    far();
    const turn = ease(time, 63, 67) * (1 - ease(time, 70, 73));
    const seconds = ride.seconds;
    const lean = 0.04 - 0.04 * ease(time, 57, 58) + 0.172 * turn + 0.009 * Math.sin(seconds * 2.8);
    const c = Math.cos(lean),
      s = Math.sin(lean);
    torso.pose(244, 323, 0, lean);
    const hingeX = 244 + 60 * c + 72 * s,
      hingeY = 323 + 60 * s - 72 * c;
    top(hingeX, hingeY, lean, time, seconds);
    middle(hingeX, hingeY, lean, time, seconds);
    bottom(hingeX, hingeY, lean, time, seconds);
    const x = 244 + 92 * c + 65 * s,
      y = 323 + 92 * s - 65 * c;
    nearWing(x, y);
    farWing(x, y);
    const recovery = ease(time, 70, 73) - ease(time, 70.48, 73.48);
    const angle = 0.018 * Math.sin(seconds * 2.4) - 0.058 * turn + 0.17 * recovery;
    neck.pose(x, y, 0, angle);
    face(
      x + 64 * Math.cos(angle) + 56 * Math.sin(angle),
      y + 64 * Math.sin(angle) - 56 * Math.cos(angle),
      angle -
        0.09 * ease(time, 68, 71) +
        0.055 * ease(time, 57.55, 58) * (1 - ease(time, 58.86, 59.5)),
      seconds,
      time,
    );
  };
}
