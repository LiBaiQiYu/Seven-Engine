import { Skeleton, SkeletonInstance, TwoBoneIK2D } from '@ure/animation';
import type { Workshop } from './workshop';
import type { LegPose } from './motion';

type Band = readonly [number, number, string];

// Joint 1 follows half of the bend. Its ring retains volume at full knee flexion.
export function createLimb(
  shop: Workshop,
  pivot: number,
  spread: number,
  z: number,
  bands: readonly Band[],
) {
  const part = shop.part();
  const rig = new SkeletonInstance(
    new Skeleton('limb', [
      { name: 'upper', parentIndex: -1 },
      { name: 'fold', parentIndex: 0, restTranslation: { x: pivot, y: 0, z: 0 } },
      { name: 'lower', parentIndex: 1 },
    ]),
  );
  const q = rig.pose.rotations;
  part.sleeve(rig.skinMatrices, pivot, spread, bands);
  return (x: number, y: number, jx: number, jy: number, ex: number, ey: number) => {
    const a = Math.atan2(y - jy, jx - x);
    const b = Math.atan2(jy - ey, ex - jx);
    const half = Math.atan2(Math.sin(b - a), Math.cos(b - a)) * 0.25;
    q[2] = Math.sin(a * 0.5);
    q[3] = Math.cos(a * 0.5);
    q[6] = q[10] = Math.sin(half);
    q[7] = q[11] = Math.cos(half);
    rig.updateMatrices();
    part.pose(x, y, z);
  };
}

const ivory = '#fff5dc',
  orange = '#ee8229',
  blue = '#215069',
  surf = '#58d7df',
  pearl = '#fff8e4',
  dark = '#14283e';
export function createLegSkin(shop: Workshop, side: number, coastal: boolean) {
  const bands: Band[] = coastal
    ? [
        [-12, 0.1, dark],
        [-7, 15, dark],
        [5, 20, dark],
        [26, 20, dark],
        [52, 17, dark],
        [62, 16, dark],
        [67, 16, blue],
        [71, 16, surf],
        [76, 14, blue],
        [83, 11, orange],
        [87, 10, orange],
        [93, 9, orange],
        [107, 10, orange],
        [129, 8, orange],
        [143, 8, orange],
        [146, 10, pearl],
        [150, 10, blue],
        [154, 10, surf],
        [157, 10, blue],
        [178, 8, pearl],
        [186, 7, pearl],
      ]
    : [
        [-12, 0.1, ivory],
        [-6, 14, ivory],
        [4, 17, ivory],
        [29, 17, ivory],
        [49, 15, ivory],
        [62, 13, ivory],
        [73, 11, orange],
        [99, 9, orange],
        [109, 9, orange],
        [113, 9.5, orange],
        [117, 9, orange],
        [130, 8, orange],
        [170, 7, orange],
        [212, 6, orange],
        [214, 6.5, '#cf5d25'],
        [220, 6, orange],
        [222, 6.5, '#cf5d25'],
        [228, 6, orange],
        [230, 6.5, '#cf5d25'],
        [236, 6, orange],
      ];
  const pose = createLimb(shop, coastal ? 87 : 113, 18, side * 45, bands);
  return (leg: LegPose) => pose(leg.hipX, leg.hipY, leg.kneeX, leg.kneeY, leg.ankleX, leg.ankleY);
}

export function createWingSkin(shop: Workshop, side: number, coastal: boolean) {
  const upper = coastal ? 78 : 40,
    lower = coastal ? 78 : 37;
  const targetX = coastal ? 418 : 375,
    targetY = coastal ? 346 : 205;
  const solver = new TwoBoneIK2D(upper, lower);
  const bands: Band[] = coastal
    ? [
        [-17, 0.1, pearl],
        [-13, 14, pearl],
        [0, 21, pearl],
        [18, 20, pearl],
        [40, 16, pearl],
        [44, 16, blue],
        [49, 16, surf],
        [55, 14, blue],
        [69, 12, ivory],
        [78, 12, ivory],
        [87, 11, ivory],
        [103, 12, ivory],
        [136, 9, ivory],
        [143, 10, dark],
        [151, 10, dark],
        [156, 8, dark],
      ]
    : [
        [-12, 0.1, ivory],
        [0, 20, ivory],
        [23, 17, ivory],
        [35, 14, pearl],
        [40, 14, pearl],
        [48, 13, pearl],
        [64, 11, ivory],
        [77, 9, ivory],
      ];
  const pose = createLimb(shop, upper, coastal ? 21 : 15, side * (coastal ? 56 : 63), bands);
  return (x: number, y: number) => {
    solver.solve(x, y, targetX, targetY, -1);
    pose(x, y, solver.jointX, solver.jointY, solver.endX, solver.endY);
  };
}

export function createScarf(shop: Workshop, side: number, coastal: boolean) {
  const step = coastal ? 24 : 26;
  const rig = new SkeletonInstance(
    new Skeleton(
      'silk',
      Array.from({ length: 7 }, (_, i) => ({
        name: 'silk-' + i,
        parentIndex: i - 1,
        restTranslation: { x: i === 0 ? 0 : step, y: 0, z: 0 },
      })),
    ),
  );
  const fabric = shop.part();
  const dye = side > 0 ? '#e43a28' : '#a6202d';
  const r = coastal ? 7 : 9;
  fabric.sleeve(rig.skinMatrices, step, step, [
    [0, r, dye],
    [step, r * 1.12, dye],
    [step * 3, r, dye],
    [step * 4.8, r * 0.89, dye],
    [step * 5, r * 0.83, '#ff9961'],
    [step * 5.15, r * 0.78, dye],
    [step * 5.23, r * 0.73, '#ffbb77'],
    [step * 6, 0.25, dye],
  ]);
  const q = rig.pose.rotations;
  return (x: number, y: number, wind: number, speed: number) => {
    let last = 0;
    for (let i = 0; i < 7; i++) {
      const angle =
        0.14 + 0.12 * (speed - 1) + 0.38 * Math.sin(wind - 0.87 * i + side) + side * 0.08;
      const half = (last - angle) * 0.5;
      q[4 * i + 2] = Math.sin(half);
      q[4 * i + 3] = Math.cos(half);
      last = angle;
    }
    rig.updateMatrices();
    fabric.pose(x, y, side * (coastal ? 20 : 13), Math.PI, 1, 1, 0.32);
  };
}
