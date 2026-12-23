import { type ColorLike, type Vec3Like, Vector3 } from '@ure/math';
import type { DirectionalLightData, PointLightData, SpotLightData } from './lighting';

/** Maximum additional unshadowed directional lights beyond the primary `env.sun` (total = 4, ADR-0123). */
export const MAX_EXTRA_DIRECTIONAL_LIGHTS = 3;

/** Construct a normalized extra directional light for fill/rim/bounce lighting without range falloff. */
export function createDirectionalLight(
  direction: Vec3Like,
  color: ColorLike,
  intensity: number = 1,
): DirectionalLightData {
  const dir = new Vector3().copy(direction);
  if (dir.lengthSq() > 1e-6) dir.normalize();
  else dir.set(0, 1, 0);
  return {
    direction: dir,
    color: { r: color.r, g: color.g, b: color.b, a: color.a },
    intensity,
    castShadow: false,
  };
}

export function createPointLight(
  position: Vec3Like,
  color: ColorLike,
  intensity: number = 6,
  range: number = 12,
  id?: string,
): PointLightData {
  return {
    id,
    position: new Vector3().copy(position),
    color: { r: color.r, g: color.g, b: color.b, a: color.a },
    intensity,
    range: Math.max(0.1, range),
    enabled: true,
  };
}

export function createSpotLight(
  position: Vec3Like,
  direction: Vec3Like,
  color: ColorLike,
  intensity: number = 10,
  range: number = 16,
  innerConeAngle: number = 0.32,
  outerConeAngle: number = 0.62,
  id?: string,
): SpotLightData {
  const dir = new Vector3().copy(direction);
  if (dir.lengthSq() > 1e-6) dir.normalize();
  else dir.set(0, -1, 0);
  const inner = Math.max(0.02, Math.min(Math.PI * 0.48, innerConeAngle));
  const outer = Math.max(inner + 0.02, Math.min(Math.PI * 0.49, outerConeAngle));
  return {
    id,
    position: new Vector3().copy(position),
    direction: dir,
    color: { r: color.r, g: color.g, b: color.b, a: color.a },
    intensity,
    range: Math.max(0.1, range),
    innerConeAngle: inner,
    outerConeAngle: outer,
    enabled: true,
  };
}
