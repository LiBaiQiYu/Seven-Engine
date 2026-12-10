import { type Vec3Like, Vector3, clamp } from '@ure/math';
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

  public sampleAcceleration(_position: Vec3Like, _velocity: Vec3Like, out: Vector3): boolean {
    if (!this.enabled) return false;
    out.copy(this.gravity);
    return true;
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

  public sampleAcceleration(position: Vec3Like, _velocity: Vec3Like, out: Vector3): boolean {
    if (!this.enabled) return false;
    const dx = this.center.x - position.x;
    const dy = this.center.y - position.y;
    const dz = this.center.z - position.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq <= 1e-6 || distSq >= this.radius * this.radius) return false;
    const dist = Math.sqrt(distSq);
    const scale = (this.strength * (1 - dist / this.radius)) / dist;
    out.set(dx * scale, dy * scale, dz * scale);
    return true;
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

export interface SingularityFieldOptions {
  readonly id?: string | undefined;
  readonly center?: Vec3Like | undefined;
  readonly axis?: Vec3Like | undefined;
  /** Outer influence radius in world units (default `10`). */
  readonly radius?: number | undefined;
  /** Softening core radius preventing `1/r^2` numerical explosion at center (default `0.85`). */
  readonly coreRadius?: number | undefined;
  /** Inward gravitational pull acceleration scale (default `38`). */
  readonly pullStrength?: number | undefined;
  /** Tangential orbital swirl acceleration scale (default `22`). */
  readonly swirlStrength?: number | undefined;
  /** Equatorial axial pull centering bodies toward the field's orbital plane (default `14`). */
  readonly equatorialPull?: number | undefined;
  /** Velocity damping stabilizing spiral orbits without elastic overshoot (default `2.4`). */
  readonly damping?: number | undefined;
  /** Outer distance falloff exponent (default `1.5`). */
  readonly falloffExponent?: number | undefined;
  /** Hard acceleration cap preventing instability on large timesteps (default `65`). */
  readonly maxAcceleration?: number | undefined;
}

/**
 * Softened gravitational singularity & swirling accretion field (ADR-0015).
 * Produces stable inward spiraling orbits around `center` without central `1/r^2` divergence,
 * and exposes zero-GC `sampleAcceleration` for particles and kinematic entities.
 */
export class SingularityField implements ForceField {
  public readonly id: string;
  public enabled = true;
  public readonly center: Vector3;
  public readonly axis: Vector3;
  public radius: number;
  public coreRadius: number;
  public pullStrength: number;
  public swirlStrength: number;
  public equatorialPull: number;
  public damping: number;
  public falloffExponent: number;
  public maxAcceleration: number;

  private readonly scratchAcc = new Vector3();

  public constructor(options: SingularityFieldOptions = {}) {
    this.id = options.id ?? 'singularity';
    this.center = new Vector3().copy(options.center ?? Vector3.ZERO);
    this.axis = new Vector3().copy(options.axis ?? Vector3.UP).normalize();
    this.radius = Math.max(0.5, options.radius ?? 10);
    this.coreRadius = Math.max(0.1, options.coreRadius ?? 0.85);
    this.pullStrength = options.pullStrength ?? 38;
    this.swirlStrength = options.swirlStrength ?? 22;
    this.equatorialPull = options.equatorialPull ?? 14;
    this.damping = Math.max(0, options.damping ?? 2.4);
    this.falloffExponent = Math.max(0.25, options.falloffExponent ?? 1.5);
    this.maxAcceleration = Math.max(1, options.maxAcceleration ?? 65);
  }

  public sampleAcceleration(position: Vec3Like, velocity: Vec3Like, out: Vector3): boolean {
    if (!this.enabled) return false;
    const dx = this.center.x - position.x;
    const dy = this.center.y - position.y;
    const dz = this.center.z - position.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq >= this.radius * this.radius) return false;

    const dist = Math.sqrt(distSq);
    const envelope = Math.pow(clamp(1 - dist / this.radius, 0, 1), this.falloffExponent);
    if (envelope <= 1e-5) return false;

    // Softened gravitational pull: stays strong across the accretion disk & vanishes smoothly to 0 at r = 0
    const r0 = this.coreRadius;
    const coreTaper = dist / (dist + r0);
    const pullMag = this.pullStrength * envelope * coreTaper;
    const invDist = dist > 1e-5 ? 1 / dist : 0;

    let accX = dx * invDist * pullMag;
    let accY = dy * invDist * pullMag;
    let accZ = dz * invDist * pullMag;

    // Decompose outward vector relative to swirl axis for tangential orbit + equatorial centering
    const ox = -dx;
    const oy = -dy;
    const oz = -dz;
    const axial = ox * this.axis.x + oy * this.axis.y + oz * this.axis.z;
    const px = ox - this.axis.x * axial;
    const py = oy - this.axis.y * axial;
    const pz = oz - this.axis.z * axial;
    const radialDist = Math.hypot(px, py, pz);

    if (radialDist > 1e-4) {
      const invR = 1 / radialDist;
      const rx = px * invR;
      const ry = py * invR;
      const rz = pz * invR;
      // Tangent = axis x radialDir
      const tx = this.axis.y * rz - this.axis.z * ry;
      const ty = this.axis.z * rx - this.axis.x * rz;
      const tz = this.axis.x * ry - this.axis.y * rx;
      const coreRamp = clamp(radialDist / r0, 0, 1);
      const swirlMag = this.swirlStrength * envelope * coreRamp * 0.5;
      accX += tx * swirlMag;
      accY += ty * swirlMag;
      accZ += tz * swirlMag;
    }

    // Pull toward equatorial plane orthogonal to axis
    const eqScale = -axial * this.equatorialPull * envelope;
    accX += this.axis.x * eqScale;
    accY += this.axis.y * eqScale;
    accZ += this.axis.z * eqScale;

    // Velocity damping captures bodies smoothly into tight spiral orbits
    const damp = this.damping * envelope;
    accX -= velocity.x * damp;
    accY -= velocity.y * damp;
    accZ -= velocity.z * damp;

    // Hard clamp for unconditional numerical stability
    const accMag = Math.hypot(accX, accY, accZ);
    if (accMag > this.maxAcceleration) {
      const s = this.maxAcceleration / accMag;
      accX *= s;
      accY *= s;
      accZ *= s;
    }

    out.set(accX, accY, accZ);
    return true;
  }

  public apply(body: RigidBody): void {
    if (!body.isDynamic) return;
    if (!this.sampleAcceleration(body.position, body.linearVelocity, this.scratchAcc)) return;
    body.wakeUp();
    const m = body.mass;
    body.force.x += this.scratchAcc.x * m;
    body.force.y += this.scratchAcc.y * m;
    body.force.z += this.scratchAcc.z * m;
  }
}
