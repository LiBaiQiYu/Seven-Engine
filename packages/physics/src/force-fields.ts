import { type Vec3Like, Vector3 } from '@ure/math';
import type { ForceField } from './contracts';
import type { RigidBody } from './rigid-body';

/**
 * Reusable built-in `ForceField` implementations (URE-TD-001 §12.5).
 */

/** Uniform directional gravity field (respects `body.gravityScale`). */
export class GravityField implements ForceField {
  public readonly id: string;
  public enabled = true;
  public readonly gravity: Vector3;

  public constructor(gravity: Vec3Like = { x: 0, y: -9.81, z: 0 }, id: string = 'gravity') {
    this.id = id;
    this.gravity = new Vector3().copy(gravity);
  }

  public apply(body: RigidBody): void {
    if (!body.isDynamic || body.sleeping || body.gravityScale === 0) return;
    const scale = body.mass * body.gravityScale;
    body.force.x += this.gravity.x * scale;
    body.force.y += this.gravity.y * scale;
    body.force.z += this.gravity.z * scale;
  }
}

/**
 * Radial attraction (`strength > 0`) or repulsion (`strength < 0`) field with linear radius falloff.
 */
export class RadialField implements ForceField {
  public readonly id: string;
  public enabled = true;
  public readonly center: Vector3;
  public strength: number;
  public radius: number;

  public constructor(
    center: Vec3Like = Vector3.ZERO,
    strength: number = 15,
    radius: number = 12,
    id: string = 'radial',
  ) {
    this.id = id;
    this.center = new Vector3().copy(center);
    this.strength = strength;
    this.radius = Math.max(1e-3, radius);
  }

  public apply(body: RigidBody): void {
    if (!body.isDynamic) return;
    const dx = this.center.x - body.position.x;
    const dy = this.center.y - body.position.y;
    const dz = this.center.z - body.position.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq <= 1e-6 || distSq >= this.radius * this.radius) return;

    const dist = Math.sqrt(distSq);
    const falloff = 1 - dist / this.radius;
    const forceMag = (this.strength * falloff * body.mass) / dist;
    body.wakeUp();
    body.force.x += dx * forceMag;
    body.force.y += dy * forceMag;
    body.force.z += dz * forceMag;
  }
}

/** Swirling vortex field rotating bodies around an axis with inward pull and vertical lift. */
export class VortexField implements ForceField {
  public readonly id: string;
  public enabled = true;
  public readonly center: Vector3;
  public readonly axis: Vector3;
  public swirlStrength: number;
  public pullStrength: number;
  public liftStrength: number;
  public radius: number;

  public constructor(
    options: {
      readonly id?: string | undefined;
      readonly center?: Vec3Like | undefined;
      readonly axis?: Vec3Like | undefined;
      readonly swirlStrength?: number | undefined;
      readonly pullStrength?: number | undefined;
      readonly liftStrength?: number | undefined;
      readonly radius?: number | undefined;
    } = {},
  ) {
    this.id = options.id ?? 'vortex';
    this.center = new Vector3().copy(options.center ?? Vector3.ZERO);
    this.axis = new Vector3().copy(options.axis ?? Vector3.UP).normalize();
    this.swirlStrength = options.swirlStrength ?? 14;
    this.pullStrength = options.pullStrength ?? 5;
    this.liftStrength = options.liftStrength ?? 6;
    this.radius = Math.max(0.5, options.radius ?? 10);
  }

  public apply(body: RigidBody): void {
    if (!body.isDynamic) return;
    const rx = body.position.x - this.center.x;
    const ry = body.position.y - this.center.y;
    const rz = body.position.z - this.center.z;

    // Project radial vector orthogonal to vortex axis
    const axial = rx * this.axis.x + ry * this.axis.y + rz * this.axis.z;
    const px = rx - this.axis.x * axial;
    const py = ry - this.axis.y * axial;
    const pz = rz - this.axis.z * axial;
    const radialDist = Math.hypot(px, py, pz);
    if (radialDist <= 1e-4 || radialDist >= this.radius) return;

    const falloff = 1 - radialDist / this.radius;
    const invR = 1 / radialDist;
    const rDirX = px * invR;
    const rDirY = py * invR;
    const rDirZ = pz * invR;

    // Tangential swirl direction = axis x radialDir
    const tx = this.axis.y * rDirZ - this.axis.z * rDirY;
    const ty = this.axis.z * rDirX - this.axis.x * rDirZ;
    const tz = this.axis.x * rDirY - this.axis.y * rDirX;

    const m = body.mass * falloff;
    body.wakeUp();
    body.force.x +=
      (tx * this.swirlStrength - rDirX * this.pullStrength + this.axis.x * this.liftStrength) * m;
    body.force.y +=
      (ty * this.swirlStrength - rDirY * this.pullStrength + this.axis.y * this.liftStrength) * m;
    body.force.z +=
      (tz * this.swirlStrength - rDirZ * this.pullStrength + this.axis.z * this.liftStrength) * m;
  }
}

/** Directional wind force field with velocity-relative aerodynamic drag. */
export class WindField implements ForceField {
  public readonly id: string;
  public enabled = true;
  public readonly velocity: Vector3;
  public dragCoefficient: number;

  public constructor(
    velocity: Vec3Like = { x: 8, y: 0, z: 0 },
    dragCoefficient: number = 0.6,
    id: string = 'wind',
  ) {
    this.id = id;
    this.velocity = new Vector3().copy(velocity);
    this.dragCoefficient = dragCoefficient;
  }

  public apply(body: RigidBody): void {
    if (!body.isDynamic) return;
    body.wakeUp();
    const k = this.dragCoefficient;
    body.force.x += (this.velocity.x - body.linearVelocity.x) * k;
    body.force.y += (this.velocity.y - body.linearVelocity.y) * k;
    body.force.z += (this.velocity.z - body.linearVelocity.z) * k;
  }
}
