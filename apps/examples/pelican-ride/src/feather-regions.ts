/**
 * Declarative feather anchor regions on the procedural pelican bodies.
 * Radii and centers match the underlying ball/rod geometry of the brass and coast birds.
 */
export type FeatherEra = 'brass' | 'coast';
export type ParentIndex = 0 | 1 | 2;

interface FeatherRegionBase {
  readonly parent: ParentIndex;
  readonly count: number;
  /** Preferred growth direction in drawing coordinates (x right, y down). */
  readonly flowX: number;
  readonly flowY: number;
  readonly minLength: number;
  readonly maxLength: number;
  readonly widthRatio: number;
  /** Linear instance tint multiplied over the warm white feather material. */
  readonly tint: readonly [number, number, number];
  readonly minLift?: number | undefined;
  readonly maxLift?: number | undefined;
}

/** Samples the camera-facing side of a body ellipsoid (radii in drawing units). */
interface EllipsoidRegion extends FeatherRegionBase {
  readonly shape: 'ellipsoid';
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  /** Optional band limits on the unit-sphere sample (y down in drawing space). */
  readonly eyMin?: number | undefined;
  readonly eyMax?: number | undefined;
  readonly exMax?: number | undefined;
  readonly rejectFace?: boolean | undefined;
}

/** Samples the front circumference of a tapered rod between two drawing-space points. */
interface CapsuleRegion extends FeatherRegionBase {
  readonly shape: 'capsule';
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
  readonly ra: number;
  readonly rb: number;
  readonly tMin?: number | undefined;
  readonly tMax?: number | undefined;
}

export type FeatherRegion = EllipsoidRegion | CapsuleRegion;

export const FEATHER_REGIONS: Readonly<Record<FeatherEra, readonly FeatherRegion[]>> = {
  brass: [
    {
      shape: 'ellipsoid',
      parent: 0,
      cx: -22,
      cy: -44,
      cz: 0,
      rx: 82,
      ry: 52,
      rz: 54,
      count: 260,
      flowX: -0.5,
      flowY: 0.55,
      minLength: 11,
      maxLength: 20,
      widthRatio: 0.5,
      tint: [1, 0.96, 0.9],
    },
    {
      shape: 'ellipsoid',
      parent: 0,
      cx: 28,
      cy: -56,
      cz: 0,
      rx: 42,
      ry: 50,
      rz: 44,
      count: 92,
      flowX: -0.25,
      flowY: 0.65,
      minLength: 11,
      maxLength: 18,
      widthRatio: 0.48,
      tint: [1, 0.98, 0.94],
    },
    {
      shape: 'capsule',
      parent: 1,
      ax: 0,
      ay: 0,
      az: 0,
      bx: 15,
      by: -70,
      bz: 0,
      ra: 35,
      rb: 24,
      tMin: 0.65,
      tMax: 0.95,
      count: 54,
      flowX: -0.35,
      flowY: 0.42,
      minLength: 9,
      maxLength: 15,
      widthRatio: 0.44,
      tint: [1, 0.98, 0.93],
    },
    {
      shape: 'ellipsoid',
      parent: 2,
      cx: 0,
      cy: 3,
      cz: 0,
      rx: 44,
      ry: 42,
      rz: 39,
      eyMin: 0.32,
      rejectFace: true,
      count: 42,
      flowX: -0.55,
      flowY: 0.3,
      minLength: 8,
      maxLength: 14,
      widthRatio: 0.44,
      tint: [1, 0.98, 0.92],
    },
    {
      shape: 'ellipsoid',
      parent: 2,
      cx: -8,
      cy: -18,
      cz: 0,
      rx: 47,
      ry: 37,
      rz: 44,
      eyMax: -0.15,
      exMax: 0.1,
      count: 30,
      flowX: -0.7,
      flowY: 0.35,
      minLength: 10,
      maxLength: 16,
      widthRatio: 0.38,
      tint: [0.58, 0.47, 0.4],
    },
  ],
  coast: [
    {
      shape: 'capsule',
      parent: 0,
      ax: 48,
      ay: -52.02,
      az: 0,
      bx: 78,
      by: -61.08,
      bz: 0,
      ra: 43.3,
      rb: 38.2,
      count: 190,
      flowX: -1,
      flowY: 0.22,
      minLength: 11,
      maxLength: 19,
      widthRatio: 0.5,
      tint: [0.97, 1, 1],
    },
    {
      shape: 'ellipsoid',
      parent: 0,
      cx: 92,
      cy: -65,
      cz: 0,
      rx: 36,
      ry: 36,
      rz: 42,
      count: 84,
      flowX: -1,
      flowY: 0.28,
      minLength: 10,
      maxLength: 18,
      widthRatio: 0.48,
      tint: [0.97, 1, 1],
    },
    {
      shape: 'ellipsoid',
      parent: 0,
      cx: 5,
      cy: -20,
      cz: 0,
      rx: 49,
      ry: 39,
      rz: 45,
      count: 80,
      flowX: -0.75,
      flowY: 0.45,
      minLength: 10,
      maxLength: 17,
      widthRatio: 0.48,
      tint: [0.3, 0.4, 0.51],
    },
    {
      shape: 'capsule',
      parent: 1,
      ax: 0,
      ay: 0,
      az: 0,
      bx: 50,
      by: -12,
      bz: 0,
      ra: 31,
      rb: 23,
      tMin: 0.72,
      tMax: 0.97,
      count: 36,
      flowX: -1,
      flowY: 0.18,
      minLength: 8,
      maxLength: 14,
      widthRatio: 0.44,
      tint: [0.97, 1, 1],
    },
    {
      shape: 'ellipsoid',
      parent: 2,
      cx: -4,
      cy: -23,
      cz: 0,
      rx: 49,
      ry: 24,
      rz: 41,
      count: 42,
      flowX: -0.85,
      flowY: 0.25,
      minLength: 8,
      maxLength: 14,
      widthRatio: 0.42,
      tint: [0.98, 1, 1],
    },
    {
      shape: 'ellipsoid',
      parent: 2,
      cx: 0,
      cy: 2,
      cz: 0,
      rx: 39,
      ry: 37,
      rz: 35,
      eyMin: 0.22,
      rejectFace: true,
      count: 32,
      flowX: -0.6,
      flowY: 0.3,
      minLength: 8,
      maxLength: 13,
      widthRatio: 0.44,
      tint: [0.98, 1, 1],
    },
  ],
};
