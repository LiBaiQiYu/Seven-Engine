import type { BirdFeathers } from './bird-feathers';
import { createExpression, Expression } from './expression';
import { createPlumage } from './plumage';
import { createScarf, createLegSkin, createWingSkin } from './limb';
import { type LegPose, type RideMotion } from './motion';
import { ease } from './rock-route';
import type { Workshop } from './workshop';

const pearl = '#fff8e4';
const white = '#f7ffff';
const carbon = '#14283e';
const navy = '#215069';
const surf = '#58d7df';
const coral = '#f04b30';

function createLeg(shop: Workshop, side: number) {
  const skin = createLegSkin(shop, side, true),
    shoe = shop.part();
  const z = side * 45;
  shoe.ball(carbon, 4, -4, 0, 25, 4, 13);
  shoe.ball(navy, 1, -10, 0, 23, 9, 12);
  shoe.ball(carbon, -12, -15, 0, 10, 10, 11);
  shoe.rod(surf, -16, -8, side * 11, 18, -6, side * 10, 2, 1);
  for (let i = 0; i < 3; i++) shoe.rod(white, -5 + i * 6, -16 + i, -9, -5 + i * 6, -16 + i, 9, 1.5);
  return (p: LegPose) => {
    skin(p);
    shoe.pose(p.pedalX, p.pedalY, z, p.footAngle);
  };
}

function createWing(shop: Workshop, side: number) {
  const pose = createWingSkin(shop, side, true);
  const glove = shop.part(),
    z = 56 * side;
  glove.ball(carbon, -2, -6, 0, 14, 12, 12);
  glove.ball(surf, -4, -13, 0, 11, 5, 10);
  for (let i = -1; i <= 1; i++) glove.ball(pearl, 8, 1, 7 * i, 5, 8, 4);
  glove.pose(418, 346, z);
  return pose;
}

function createFace(shop: Workshop) {
  const head = shop.part();
  head.ball(pearl, 0, 3, 0, 39, 37, 35);
  head.ball(carbon, -4, -14, 0, 48, 24, 40);
  head.ball(white, -4, -23, 0, 49, 24, 41);
  head.rod(white, -6, -31, 0, -64, -13, 0, 15, 4);
  head.ball(surf, -8, -44, 0, 22, 4, 6);
  for (const side of [-1, 1]) {
    head.rod(carbon, -30, 0, side * 29, -6, 33, side * 23, 2.7);
    head.rod(carbon, 13, 4, side * 29, -6, 33, side * 23, 2.6);
    head.ball(carbon, -11, -29, side * 36, 22, 4, 4);
    head.ball(navy, -7, -39, side * 26, 19, 3, 4);
    head.rod(surf, -45, -12, side * 20, -10, -21, side * 40, 4, 2);
    head.ball(carbon, 14, -6, side * 31, 26, 17, 9);
    head.ball('#16768b', 15, -6, side * 34, 23, 15, 9);
    head.ball('#6ae8ec', 15, -10, side * 39, 18, 8, 5);
    head.rod(white, 0, -11, side * 42, 11, -15, side * 44, 1.3);
  }
  return createExpression(shop, head, true);
}

export function createCoastBird(shop: Workshop, feathers?: BirdFeathers) {
  const expression = new Expression(),
    plumage = createPlumage(shop, 'coast');
  const near = createLeg(shop, 1),
    far = createLeg(shop, -1);
  const torso = shop.part(),
    neck = shop.part();
  const nearWing = createWing(shop, 1),
    farWing = createWing(shop, -1);
  const face = createFace(shop),
    ribbon = createScarf(shop, 1, true),
    lining = createScarf(shop, -1, true);
  torso.ball(carbon, 5, -20, 0, 49, 39, 45);
  torso.rod(carbon, 0, -22, 0, 44, -52, 0, 38, 44);
  torso.rod(white, 38, -49, 0, 91, -65, 0, 45, 36);
  torso.ball(white, 92, -65, 0, 36, 36, 42);
  torso.rod(navy, 36, -48, 0, 46, -51, 0, 46, 46);
  torso.rod(surf, 40, -49, 0, 44, -50, 0, 47, 47);
  for (const side of [-1, 1]) {
    torso.rod(surf, 0, -26, side * 45, 39, -55, side * 45, 2);
  }
  neck.rod(pearl, 0, 0, 0, 50, -12, 0, 31, 23);
  neck.rod(pearl, 45, -8, 0, 65, -56, 0, 25, 22);
  neck.ball(pearl, 43, -10, 0, 26, 26, 25);
  neck.ball('#bd2b29', 53, -26, 0, 30, 10, 29);
  neck.ball(coral, 54, -32, 0, 30, 9, 29);
  return (ride: RideMotion, time: number) => {
    expression.sample(true, time, ride.seconds, ride.rpm);
    near(ride.near);
    far(ride.far);
    const { hipX: x, hipY: y } = ride.near;
    const speed = ride.rpm / 48;
    const load = Math.sin(2 * ride.phase - 0.85);
    const lean =
      -0.24 * (1 - ease(time, 42, 43)) +
      0.017 * load +
      0.025 * (speed - 1) +
      0.04 * ease(time, 53, 55);
    const c = Math.cos(lean),
      s = Math.sin(lean);
    torso.pose(x, y, 0, lean);
    plumage(ride, lean);
    const ax = x + 92 * c + 65 * s,
      ay = y + 92 * s - 65 * c;
    nearWing(ax, ay);
    farWing(ax, ay);
    const nod = expression.tilt * 0.42 + lean * 0.32 + 0.022 * Math.sin(ride.seconds * 2.4);
    const nx = Math.cos(nod),
      ny = Math.sin(nod);
    neck.pose(ax, ay, 0, nod);
    face(
      expression,
      ax + 65 * nx + 56 * ny,
      ay + 65 * ny - 56 * nx,
      0.026 * load + 0.04 * Math.sin(ride.seconds * 1.8),
      ride.seconds,
    );
    feathers?.pose(
      { torso: torso.worldMatrix, neck: neck.worldMatrix, head: face.head.worldMatrix },
      ride.seconds,
      speed,
    );
    const wind = ride.seconds * 5.1 + 0.67 * ride.phase;
    const tx = ax + 53 * nx + 30 * ny,
      ty = ay + 53 * ny - 30 * nx;
    ribbon(tx, ty, wind, speed);
    lining(tx, ty + 4, wind - 0.48, speed);
  };
}
