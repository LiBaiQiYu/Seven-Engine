import { type ColorLike, type Vec3Like, Vector3 } from '@ure/math';

/** Maximum simultaneous analytical rectangular area lights (representative-point GGX, ADR-0103). */
export const MAX_RECT_AREA_LIGHTS = 4;

export interface RectAreaLightData {
  readonly id?: string | undefined;
  readonly position: Vector3;
  /** Light emitting normal direction (unit length). */
  readonly direction: Vector3;
  /** Local horizontal tangent (`right`) unit axis. */
  readonly right: Vector3;
  readonly color: { r: number; g: number; b: number; a: number };
  intensity: number;
  width: number;
  height: number;
  enabled?: boolean | undefined;
}

/** Construct a rectangular area light oriented along `direction` with horizontal `width` and vertical `height`. */
export function createRectAreaLight(
  position: Vec3Like,
  direction: Vec3Like,
  color: ColorLike,
  intensity: number = 8,
  width: number = 2,
  height: number = 1,
  id?: string,
): RectAreaLightData {
  const dir = new Vector3().copy(direction);
  if (dir.lengthSq() > 1e-6) dir.normalize();
  else dir.set(0, -1, 0);
  const up = Math.abs(dir.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
  const right = new Vector3().crossVectors(up, dir).normalize();
  return {
    id,
    position: new Vector3().copy(position),
    direction: dir,
    right,
    color: { r: color.r, g: color.g, b: color.b, a: color.a },
    intensity: Math.max(0, intensity),
    width: Math.max(0.05, width),
    height: Math.max(0.05, height),
    enabled: true,
  };
}
