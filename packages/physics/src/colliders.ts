import { type AABB, Matrix3, type QuatLike, type Vec3Like, Vector3 } from '@ure/math';

export type BodyType = 'static' | 'dynamic' | 'kinematic';

export interface SphereShape {
  readonly kind: 'sphere';
  readonly radius: number;
}

export interface BoxShape {
  readonly kind: 'box';
  readonly halfExtents: Readonly<Vec3Like>;
}

export interface CapsuleShape {
  readonly kind: 'capsule';
  readonly radius: number;
  /** Half-length of the straight inner cylinder segment along local Y (total height = 2*halfHeight + 2*radius). */
  readonly halfHeight: number;
}

export interface PlaneShape {
  readonly kind: 'plane';
  /** Unit outward normal of the infinite half-space (`dot(normal, p) + constant >= 0` is open space). */
  readonly normal: Readonly<Vec3Like>;
  readonly constant: number;
}

export interface HeightfieldShapeOptions {
  readonly widthSamples: number;
  readonly depthSamples: number;
  readonly worldWidth: number;
  readonly worldDepth: number;
  readonly heights: Float32Array;
  readonly originX?: number | undefined;
  readonly originZ?: number | undefined;
}

/**
 * Pure-data terrain heightfield collider (zero `@ure/terrain` dependency, ADR-0012).
 * Matches `@ure/terrain` diagonal split `(0,0)-(0,1)-(1,1)` / `(0,0)-(1,1)-(1,0)` bit-for-bit.
 */
export interface HeightfieldShape {
  readonly kind: 'heightfield';
  readonly widthSamples: number;
  readonly depthSamples: number;
  readonly worldWidth: number;
  readonly worldDepth: number;
  readonly originX: number;
  readonly originZ: number;
  readonly cellSizeX: number;
  readonly cellSizeZ: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly heights: Float32Array;
}

export type ColliderShape = SphereShape | BoxShape | CapsuleShape | PlaneShape | HeightfieldShape;

export interface PhysicsMaterial {
  /** Coefficient of restitution (bounciness) in `[0, 1]`. Default `0.25`. */
  readonly restitution: number;
  /** Coulomb friction coefficient >= 0. Default `0.5`. */
  readonly friction: number;
}

export const DEFAULT_PHYSICS_MATERIAL: Readonly<PhysicsMaterial> = Object.freeze({
  restitution: 0.25,
  friction: 0.5,
});

export function createSphereShape(radius: number): SphereShape {
  return { kind: 'sphere', radius: Math.max(1e-4, radius) };
}

export function createBoxShape(halfX: number, halfY: number, halfZ: number): BoxShape {
  return {
    kind: 'box',
    halfExtents: {
      x: Math.max(1e-4, halfX),
      y: Math.max(1e-4, halfY),
      z: Math.max(1e-4, halfZ),
    },
  };
}

export function createCapsuleShape(radius: number, halfHeight: number): CapsuleShape {
  return {
    kind: 'capsule',
    radius: Math.max(1e-4, radius),
    halfHeight: Math.max(0, halfHeight),
  };
}

export function createPlaneShape(normal: Vec3Like = Vector3.UP, constant: number = 0): PlaneShape {
  const n = new Vector3().copy(normal).normalize();
  return { kind: 'plane', normal: { x: n.x, y: n.y, z: n.z }, constant };
}

export function createHeightfieldShape(options: HeightfieldShapeOptions): HeightfieldShape {
  const widthSamples = Math.max(2, Math.floor(options.widthSamples));
  const depthSamples = Math.max(2, Math.floor(options.depthSamples));
  const worldWidth = Math.max(1e-3, options.worldWidth);
  const worldDepth = Math.max(1e-3, options.worldDepth);
  const originX = options.originX ?? -worldWidth * 0.5;
  const originZ = options.originZ ?? -worldDepth * 0.5;
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  const h = options.heights;
  const total = Math.min(h.length, widthSamples * depthSamples);
  for (let i = 0; i < total; i++) {
    const v = h[i] ?? 0;
    if (v < minHeight) minHeight = v;
    if (v > maxHeight) maxHeight = v;
  }
  if (!Number.isFinite(minHeight)) {
    minHeight = 0;
    maxHeight = 0;
  }
  return {
    kind: 'heightfield',
    widthSamples,
    depthSamples,
    worldWidth,
    worldDepth,
    originX,
    originZ,
    cellSizeX: worldWidth / (widthSamples - 1),
    cellSizeZ: worldDepth / (depthSamples - 1),
    minHeight,
    maxHeight,
    heights: h,
  };
}

/**
 * Compute diagonal local inverse inertia tensor `(1/Ix, 1/Iy, 1/Iz)` for a solid rigid body.
 */
export function computeLocalInvInertia(shape: ColliderShape, mass: number, out: Vector3): Vector3 {
  if (
    mass <= 0 ||
    !Number.isFinite(mass) ||
    shape.kind === 'plane' ||
    shape.kind === 'heightfield'
  ) {
    return out.set(0, 0, 0);
  }

  switch (shape.kind) {
    case 'sphere': {
      const i = 0.4 * mass * shape.radius * shape.radius;
      const inv = i > 1e-8 ? 1 / i : 0;
      return out.set(inv, inv, inv);
    }
    case 'box': {
      const sx = shape.halfExtents.x * 2;
      const sy = shape.halfExtents.y * 2;
      const sz = shape.halfExtents.z * 2;
      const factor = mass / 12;
      const ix = factor * (sy * sy + sz * sz);
      const iy = factor * (sx * sx + sz * sz);
      const iz = factor * (sx * sx + sy * sy);
      return out.set(ix > 1e-8 ? 1 / ix : 0, iy > 1e-8 ? 1 / iy : 0, iz > 1e-8 ? 1 / iz : 0);
    }
    case 'capsule': {
      const r = shape.radius;
      const h = shape.halfHeight * 2;
      const cylVol = Math.PI * r * r * h;
      const sphVol = (4 / 3) * Math.PI * r * r * r;
      const totalVol = Math.max(1e-6, cylVol + sphVol);
      const mCyl = mass * (cylVol / totalVol);
      const mSph = mass * (sphVol / totalVol);
      const iy = 0.5 * mCyl * r * r + 0.4 * mSph * r * r;
      const ix =
        mCyl * ((h * h) / 12 + (r * r) / 4) +
        mSph * (0.4 * r * r + shape.halfHeight * shape.halfHeight + 0.75 * r * shape.halfHeight);
      const invX = ix > 1e-8 ? 1 / ix : 0;
      const invY = iy > 1e-8 ? 1 / iy : 0;
      return out.set(invX, invY, invX);
    }
  }
}

const scratchRotMat = new Matrix3();

/** Compute tight world-space `AABB` for any collider at `(position, rotation)`. */
export function computeColliderAABB(
  shape: ColliderShape,
  position: Vec3Like,
  rotation: QuatLike,
  out: AABB,
): AABB {
  switch (shape.kind) {
    case 'sphere': {
      const r = shape.radius;
      return out.set(
        { x: position.x - r, y: position.y - r, z: position.z - r },
        { x: position.x + r, y: position.y + r, z: position.z + r },
      );
    }
    case 'box': {
      scratchRotMat.fromQuaternion(rotation);
      const e = scratchRotMat.elements;
      const hx = shape.halfExtents.x;
      const hy = shape.halfExtents.y;
      const hz = shape.halfExtents.z;
      const ex = Math.abs(e[0] ?? 0) * hx + Math.abs(e[3] ?? 0) * hy + Math.abs(e[6] ?? 0) * hz;
      const ey = Math.abs(e[1] ?? 0) * hx + Math.abs(e[4] ?? 0) * hy + Math.abs(e[7] ?? 0) * hz;
      const ez = Math.abs(e[2] ?? 0) * hx + Math.abs(e[5] ?? 0) * hy + Math.abs(e[8] ?? 0) * hz;
      return out.set(
        { x: position.x - ex, y: position.y - ey, z: position.z - ez },
        { x: position.x + ex, y: position.y + ey, z: position.z + ez },
      );
    }
    case 'capsule': {
      scratchRotMat.fromQuaternion(rotation);
      const e = scratchRotMat.elements;
      // Local Y axis is column 1 of rotation matrix
      const ax = Math.abs(e[3] ?? 0) * shape.halfHeight + shape.radius;
      const ay = Math.abs(e[4] ?? 0) * shape.halfHeight + shape.radius;
      const az = Math.abs(e[5] ?? 0) * shape.halfHeight + shape.radius;
      return out.set(
        { x: position.x - ax, y: position.y - ay, z: position.z - az },
        { x: position.x + ax, y: position.y + ay, z: position.z + az },
      );
    }
    case 'plane': {
      const BIG = 1e6;
      return out.set({ x: -BIG, y: -BIG, z: -BIG }, { x: BIG, y: BIG, z: BIG });
    }
    case 'heightfield': {
      return out.set(
        {
          x: position.x + shape.originX,
          y: position.y + shape.minHeight - 1,
          z: position.z + shape.originZ,
        },
        {
          x: position.x + shape.originX + shape.worldWidth,
          y: position.y + shape.maxHeight + 1,
          z: position.z + shape.originZ + shape.worldDepth,
        },
      );
    }
  }
}
