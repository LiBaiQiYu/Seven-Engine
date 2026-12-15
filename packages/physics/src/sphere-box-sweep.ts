import { Vector3, type Vec3Like, clamp } from '@ure/math';
import { canCollide } from './broad-phase';
import type { RigidBody } from './rigid-body';

function toLocal(out: Vector3, box: RigidBody, x: number, y: number, z: number): void {
  const m = box.orientationMatrix.elements;
  out.set(
    x * (m[0] ?? 0) + y * (m[1] ?? 0) + z * (m[2] ?? 0),
    x * (m[3] ?? 0) + y * (m[4] ?? 0) + z * (m[5] ?? 0),
    x * (m[6] ?? 0) + y * (m[7] ?? 0) + z * (m[8] ?? 0),
  );
}

/** Per-world scratch for the optional, first-impact-only sweep (ADR-0072). */
export class SphereBoxSweep {
  private readonly origin = new Vector3();
  private readonly delta = new Vector3();
  private readonly cuts = new Float64Array(8);
  private count = 0;

  public apply(bodies: readonly RigidBody[]): void {
    for (let i = 0; i < bodies.length; i++) {
      const ball = bodies[i];
      if (!ball?.isDynamic || ball.sleeping || ball.isTrigger || ball.shape.kind !== 'sphere')
        continue;
      const a = ball.previousPosition,
        b = ball.position,
        r = ball.shape.radius;
      const dx = b.x - a.x,
        dy = b.y - a.y,
        dz = b.z - a.z;
      const lengthSq = dx * dx + dy * dy + dz * dz;
      if (lengthSq <= r * r) continue;
      const minX = Math.min(a.x, b.x) - r,
        maxX = Math.max(a.x, b.x) + r;
      const minY = Math.min(a.y, b.y) - r,
        maxY = Math.max(a.y, b.y) + r;
      const minZ = Math.min(a.z, b.z) - r,
        maxZ = Math.max(a.z, b.z) + r;
      const bias = (r * 1e-6) / Math.sqrt(lengthSq);
      let first = 1;
      for (let j = 0; j < bodies.length; j++) {
        const box = bodies[j];
        if (
          !box ||
          box.type !== 'static' ||
          box.isTrigger ||
          box.shape.kind !== 'box' ||
          !canCollide(ball, box)
        )
          continue;
        const { min, max } = box.worldAABB;
        if (
          min.x > maxX ||
          max.x < minX ||
          min.y > maxY ||
          max.y < minY ||
          min.z > maxZ ||
          max.z < minZ
        )
          continue;
        toLocal(this.origin, box, a.x - box.position.x, a.y - box.position.y, a.z - box.position.z);
        toLocal(this.delta, box, dx, dy, dz);
        first = Math.min(first, this.entry(box.shape.halfExtents, r, bias));
      }
      if (first < 1) {
        b.set(a.x + dx * first, a.y + dy * first, a.z + dz * first);
        ball.updateDerivedState();
      }
    }
  }

  private insert(t: number): void {
    if (!(t > 0 && t < 1)) return;
    let i = this.count++;
    while (i > 0 && (this.cuts[i - 1] ?? 0) > t) {
      this.cuts[i] = this.cuts[i - 1] ?? 0;
      i--;
    }
    this.cuts[i] = t;
  }

  private entry(h: Vec3Like, r: number, bias: number): number {
    const p = this.origin,
      d = this.delta;
    const x = p.x - clamp(p.x, -h.x, h.x),
      y = p.y - clamp(p.y, -h.y, h.y),
      z = p.z - clamp(p.z, -h.z, h.z);
    const rr = r * r;
    if (x * x + y * y + z * z <= rr) {
      // Preserve a separating trajectory. A center inside the box has no unique entry face.
      return x * d.x + y * d.y + z * d.z < 0 ? bias : 1;
    }

    this.count = 1;
    this.cuts[0] = 0;
    if (d.x !== 0) {
      this.insert((-h.x - p.x) / d.x);
      this.insert((h.x - p.x) / d.x);
    }
    if (d.y !== 0) {
      this.insert((-h.y - p.y) / d.y);
      this.insert((h.y - p.y) / d.y);
    }
    if (d.z !== 0) {
      this.insert((-h.z - p.z) / d.z);
      this.insert((h.z - p.z) / d.z);
    }
    this.cuts[this.count] = 1;
    for (let i = 0; i < this.count; i++) {
      const lo = this.cuts[i] ?? 0,
        hi = this.cuts[i + 1] ?? 1;
      if (hi <= lo) continue;
      // On each interval the same coordinates lie outside the box.
      const mid = (lo + hi) * 0.5;
      const vx = Math.abs(p.x + d.x * mid) > h.x ? d.x : 0;
      const vy = Math.abs(p.y + d.y * mid) > h.y ? d.y : 0;
      const vz = Math.abs(p.z + d.z * mid) > h.z ? d.z : 0;
      const speedSq = vx * vx + vy * vy + vz * vz;
      if (!speedSq) continue;
      const sx = p.x + d.x * lo,
        sy = p.y + d.y * lo,
        sz = p.z + d.z * lo;
      const rx = sx - clamp(sx, -h.x, h.x),
        ry = sy - clamp(sy, -h.y, h.y),
        rz = sz - clamp(sz, -h.z, h.z);
      const center = -(rx * vx + ry * vy + rz * vz) / speedSq;
      if (center <= 0) continue;
      const closest = Math.min(center, hi - lo);
      const ex = rx + vx * closest,
        ey = ry + vy * closest,
        ez = rz + vz * closest;
      const depth = rr - (ex * ex + ey * ey + ez * ez);
      if (depth <= rr * 1e-12) continue;
      // Solve backwards from the closest point, including a minimum clipped by a face.
      const tail = center - closest;
      const root = center - Math.sqrt(tail * tail + depth / speedSq);
      return lo + Math.min(closest, Math.max(0, root) + bias);
    }
    return 1;
  }
}
