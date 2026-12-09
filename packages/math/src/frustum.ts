import type { AABB } from './aabb';
import { Plane } from './plane';
import type { Sphere } from './sphere';
import type { ClipSpaceDepth, Mat4Like, Vec3Like } from './types';

/**
 * Six-plane viewing frustum with inward-pointing normalized normals.
 * Points inside the frustum satisfy `plane.distanceToPoint(p) >= 0` for all 6 planes.
 */
export class Frustum {
  public readonly planes: readonly [Plane, Plane, Plane, Plane, Plane, Plane];

  public constructor() {
    this.planes = [
      new Plane(), // 0: left
      new Plane(), // 1: right
      new Plane(), // 2: bottom
      new Plane(), // 3: top
      new Plane(), // 4: near
      new Plane(), // 5: far
    ];
  }

  public get left(): Plane {
    return this.planes[0];
  }

  public get right(): Plane {
    return this.planes[1];
  }

  public get bottom(): Plane {
    return this.planes[2];
  }

  public get top(): Plane {
    return this.planes[3];
  }

  public get near(): Plane {
    return this.planes[4];
  }

  public get far(): Plane {
    return this.planes[5];
  }

  /**
   * Extract normalized frustum planes from column-major `ViewProjection` matrix (Gribb-Hartmann).
   * Supports both WebGL2 `[-1, 1]` and WebGPU `[0, 1]` NDC clip depth.
   */
  public setFromViewProjection(vp: Mat4Like, clipDepth: ClipSpaceDepth = 'minus-one-to-one'): this {
    const m = vp.elements;
    const m00 = m[0] ?? 0;
    const m10 = m[1] ?? 0;
    const m20 = m[2] ?? 0;
    const m30 = m[3] ?? 0;
    const m01 = m[4] ?? 0;
    const m11 = m[5] ?? 0;
    const m21 = m[6] ?? 0;
    const m31 = m[7] ?? 0;
    const m02 = m[8] ?? 0;
    const m12 = m[9] ?? 0;
    const m22 = m[10] ?? 0;
    const m32 = m[11] ?? 0;
    const m03 = m[12] ?? 0;
    const m13 = m[13] ?? 0;
    const m23 = m[14] ?? 0;
    const m33 = m[15] ?? 0;

    // Left: row3 + row0
    this.planes[0].setComponents(m30 + m00, m31 + m01, m32 + m02, m33 + m03).normalize();
    // Right: row3 - row0
    this.planes[1].setComponents(m30 - m00, m31 - m01, m32 - m02, m33 - m03).normalize();
    // Bottom: row3 + row1
    this.planes[2].setComponents(m30 + m10, m31 + m11, m32 + m12, m33 + m13).normalize();
    // Top: row3 - row1
    this.planes[3].setComponents(m30 - m10, m31 - m11, m32 - m12, m33 - m13).normalize();
    // Near
    if (clipDepth === 'zero-to-one') {
      this.planes[4].setComponents(m20, m21, m22, m23).normalize();
    } else {
      this.planes[4].setComponents(m30 + m20, m31 + m21, m32 + m22, m33 + m23).normalize();
    }
    // Far: row3 - row2
    this.planes[5].setComponents(m30 - m20, m31 - m21, m32 - m22, m33 - m23).normalize();

    return this;
  }

  public containsPoint(p: Vec3Like): boolean {
    for (let i = 0; i < 6; i++) {
      const plane = this.planes[i];
      if (plane && plane.distanceToPoint(p) < 0) {
        return false;
      }
    }
    return true;
  }

  public intersectsSphere(sphere: Sphere): boolean {
    if (sphere.isEmpty()) return false;
    const negRadius = -sphere.radius;
    for (let i = 0; i < 6; i++) {
      const plane = this.planes[i];
      if (plane && plane.distanceToPoint(sphere.center) < negRadius) {
        return false;
      }
    }
    return true;
  }

  /** Fast p-vertex AABB vs Frustum test (zero heap allocations). */
  public intersectsAABB(box: AABB): boolean {
    if (box.isEmpty()) return false;
    for (let i = 0; i < 6; i++) {
      const plane = this.planes[i];
      if (!plane) continue;
      const nx = plane.normal.x;
      const ny = plane.normal.y;
      const nz = plane.normal.z;

      const px = nx >= 0 ? box.max.x : box.min.x;
      const py = ny >= 0 ? box.max.y : box.min.y;
      const pz = nz >= 0 ? box.max.z : box.min.z;

      if (nx * px + ny * py + nz * pz + plane.constant < 0) {
        return false;
      }
    }
    return true;
  }

  public copy(frustum: Frustum): this {
    for (let i = 0; i < 6; i++) {
      const dst = this.planes[i];
      const src = frustum.planes[i];
      if (dst && src) dst.copy(src);
    }
    return this;
  }

  public clone(): Frustum {
    return new Frustum().copy(this);
  }
}
