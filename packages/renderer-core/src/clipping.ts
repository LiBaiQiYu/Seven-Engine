export const MAX_CLIPPING_PLANES = 4;
/** `vec4 clipMeta` (count in `.x`) + `4 × vec4 clipPlanes` (`nx, ny, nz, constant`). */
export const CLIPPING_UNIFORM_FLOATS = 4 + MAX_CLIPPING_PLANES * 4;

/**
 * World-space clipping plane in Hessian normal form (`dot(normal, p) + constant >= 0` is kept,
 * `< 0` is discarded, ADR-0113).
 */
export interface ClippingPlane {
  readonly normal: { x: number; y: number; z: number };
  constant: number;
}

/** Create a mutable world-space clipping plane (default keeps `y >= 0`). */
export function createClippingPlane(nx = 0, ny = 1, nz = 0, constant = 0): ClippingPlane {
  return { normal: { x: nx, y: ny, z: nz }, constant };
}

/**
 * Set a clipping plane in place from a surface normal and a point on the plane
 * (zero allocations). Normalizes the normal; degenerates gracefully to `(0, 1, 0)`.
 */
export function setClippingPlaneFromNormalAndPoint(
  plane: ClippingPlane,
  normal: { readonly x: number; readonly y: number; readonly z: number },
  point: { readonly x: number; readonly y: number; readonly z: number },
): ClippingPlane {
  const len = Math.hypot(normal.x, normal.y, normal.z);
  if (len > 1e-6) {
    const inv = 1 / len;
    plane.normal.x = normal.x * inv;
    plane.normal.y = normal.y * inv;
    plane.normal.z = normal.z * inv;
  } else {
    plane.normal.x = 0;
    plane.normal.y = 1;
    plane.normal.z = 0;
  }
  plane.constant = -(
    plane.normal.x * point.x +
    plane.normal.y * point.y +
    plane.normal.z * point.z
  );
  return plane;
}

/** Deep-clone an optional list of clipping planes (capped to `MAX_CLIPPING_PLANES`). */
export function cloneClippingPlanes(
  planes: readonly ClippingPlane[] | null | undefined,
): ClippingPlane[] | null {
  if (!planes || planes.length === 0) return null;
  const count = Math.min(planes.length, MAX_CLIPPING_PLANES);
  const out: ClippingPlane[] = [];
  for (let i = 0; i < count; i++) {
    const p = planes[i];
    if (!p) continue;
    out.push({
      normal: { x: p.normal.x, y: p.normal.y, z: p.normal.z },
      constant: p.constant,
    });
  }
  return out.length > 0 ? out : null;
}

/** Pack up to 4 clipping planes into `dst` at `offset` (`20` floats: meta + 4 vec4 planes). */
export function packClippingPlanes(
  dst: Float32Array,
  offset: number,
  planes: readonly ClippingPlane[] | null | undefined,
  enabled = true,
): number {
  const count = enabled && planes ? Math.min(planes.length, MAX_CLIPPING_PLANES) : 0;
  dst[offset] = count;
  dst[offset + 1] = 0;
  dst[offset + 2] = 0;
  dst[offset + 3] = 0;
  for (let i = 0; i < MAX_CLIPPING_PLANES; i++) {
    const base = offset + 4 + i * 4;
    const p = i < count ? planes?.[i] : undefined;
    if (p) {
      dst[base] = p.normal.x;
      dst[base + 1] = p.normal.y;
      dst[base + 2] = p.normal.z;
      dst[base + 3] = p.constant;
    } else {
      dst[base] = 0;
      dst[base + 1] = 0;
      dst[base + 2] = 0;
      dst[base + 3] = 0;
    }
  }
  return count;
}
