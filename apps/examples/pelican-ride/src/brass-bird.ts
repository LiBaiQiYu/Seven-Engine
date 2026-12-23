import type { BirdFeathers } from './bird-feathers';
import { createExpression, Expression } from './expression';
import { createPlumage } from './plumage';
import { createScarf, createLegSkin, createWingSkin } from './limb';
import { type LegPose, type RideMotion } from './motion';
import { type Workshop } from './workshop';

const pearl = '#fff5dc';
const ivory = '#f3e3c8';
const gold = '#ffbc49';
const hide = '#623026';
const dark = '#341d23';
const vermilion = '#d43d25';
const orange = '#ee8229';

function createLeg(shop: Workshop, side: number) {
  const skin = createLegSkin(shop, side, false),
    foot = shop.part();
  const z = side * 45;
  foot.ball(orange, -12, -16, 0, 7, 7, 7);
  foot.rod(orange, -12, -16, 0, -8, -8, 0, 7, 8);
  foot.ball(orange, 0, -6, 0, 19, 6, 12);
  for (let toe = -1; toe <= 1; toe++) {
    foot.rod('#ffa238', -4, -8, 0, 24 - 4 * Math.abs(toe), -4, toe * 13, 5, 2.6);
  }
  return (p: LegPose) => {
    skin(p);
    foot.pose(p.pedalX, p.pedalY, z, p.footAngle);
  };
}

function createHead(shop: Workshop) {
  const head = shop.part();
  head.ball(pearl, 0, 3, 0, 44, 42, 39);
  head.ball(hide, -8, -18, 0, 47, 37, 44);
  head.ball(dark, -7, -13, 0, 50, 8, 45);
  head.ball('#a35330', -9, -23, 0, 9, 33, 44.3);
  head.rod(hide, 30, -12, -29, 30, -12, 29, 5);
  for (const side of [-1, 1]) {
    // Brass bosses and stitched leather around the lens flange.
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) * Math.PI) / 4;
      head.ball('#ffe1a1', 17 + 26 * Math.cos(a), -8 + 26 * Math.sin(a), side * 48, 1.5, 1.5, 1.5);
    }
    for (let i = 0; i < 9; i++) {
      const a = 3.22 + i * 0.16;
      head.rod(
        '#f0b977',
        -8 + 46 * Math.cos(a),
        -18 + 35 * Math.sin(a),
        side * 13,
        -8 + 46 * Math.cos(a + 0.08),
        -18 + 35 * Math.sin(a + 0.08),
        side * 13,
        1,
      );
    }
    head.ball(hide, -30, 1, 29 * side, 23, 33, 15);
    head.ring(gold, -33, 6, 44 * side, 11, 3);
    head.ball(dark, -33, 6, 44 * side, 10, 10, 4);
    head.ball('#be7739', -33, 6, 48 * side, 5, 5, 2);
    head.ball(dark, 17, -8, 33 * side, 29, 29, 15);
    head.ring('#b56a27', 17, -8, 43 * side, 25, 5);
    head.ring(gold, 17, -8, 47 * side, 23, 3);
    head.ball('#197e94', 17, -8, 46 * side, 22, 22, 10);
    head.ball('#7ededa', 13, -14, 54 * side, 9, 10, 2.7);
  }
  return createExpression(shop, head, false);
}

export function createBrassBird(shop: Workshop, feathers?: BirdFeathers) {
  const expression = new Expression(),
    plumage = createPlumage(shop, 'brass');
  const near = createLeg(shop, 1),
    far = createLeg(shop, -1);
  const torso = shop.part(),
    neck = shop.part(),
    wings = shop.part();
  const leftWing = createWingSkin(shop, 1, false),
    rightWing = createWingSkin(shop, -1, false);
  const face = createHead(shop);
  const scarf = createScarf(shop, 1, false),
    lining = createScarf(shop, -1, false);
  torso.ball(ivory, -22, -44, 0, 82, 52, 54);
  torso.ball(pearl, 28, -56, 0, 42, 50, 44);
  neck.rod(pearl, 0, 0, 0, 15, -70, 0, 35, 24);
  neck.ball(pearl, 2, -22, 0, 34, 49, 31);
  neck.ball('#982127', 6, -23, 0, 39, 10, 36);
  neck.ball(vermilion, 7, -30, 0, 39, 9, 37);
  neck.ball('#b22320', 8, -37, 0, 38, 7, 36);
  for (const side of [-1, 1]) {
    torso.ball('#34455a', -33, -41, 40 * side, 63, 22, 18);
    torso.ball(pearl, -22, -57, 40 * side, 53, 29, 20);
    const z = 63 * side;
    wings.ball(pearl, 0, -5, z, 12, 10, 12);
    for (let i = -1; i <= 1; i++) wings.ball(ivory, 8, 0, z + 6 * i, 5, 8, 3.4);
  }
  return (ride: RideMotion, time: number) => {
    expression.sample(false, time, ride.seconds, ride.rpm);
    near(ride.near);
    far(ride.far);
    const { hipX: x, hipY: y } = ride.near;
    const speed = ride.rpm / 48,
      load = Math.sin(ride.phase * 2 - 0.75);
    const breath = 2 * Math.sin(ride.seconds * 2.55);
    const lean = 0.019 * load + 0.036 * (speed - 1);
    torso.pose(x, y, 0, lean);
    plumage(ride, lean);
    const ax = x + 9 + 62 * lean,
      ay = y - 62 + breath * 0.5;
    leftWing(ax, ay);
    rightWing(ax, ay);
    wings.pose(375, 205, 0);
    const nx = x + 33 + 77 * lean,
      ny = y - 77 + breath;
    neck.pose(nx, ny, 0, lean + 0.12 * expression.tilt);
    face(
      expression,
      nx + 18 + 70 * lean + 6 * expression.tilt,
      ny - 71,
      0.028 * load + 0.032 * Math.sin(ride.seconds * 1.72),
      ride.seconds,
    );
    feathers?.pose(
      { torso: torso.worldMatrix, neck: neck.worldMatrix, head: face.head.worldMatrix },
      ride.seconds,
      ride.rpm / 48,
    );
    const flutter = ride.seconds * 4.3 + ride.phase * 0.54;
    scarf(nx - 8, ny - 34, flutter, speed);
    lining(nx - 8, ny - 28, flutter - 0.4, speed);
  };
}
