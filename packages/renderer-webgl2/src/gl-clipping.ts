import { MAX_CLIPPING_PLANES, type Material } from '@ure/renderer-core';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * Shared GLSL ES 3.00 local world-space clipping-plane chunk (ADR-0113).
 * Keep fragments where `dot(normal, worldPos) + constant >= 0`; discard when `< 0`.
 */
export const CLIPPING_PLANES_CHUNK = /* glsl */ `
uniform int u_clipPlaneCount;
uniform vec4 u_clipPlanes[${MAX_CLIPPING_PLANES}];
bool isClippedByPlanes(vec3 worldPos) {
  for (int i = 0; i < ${MAX_CLIPPING_PLANES}; i++) {
    if (i >= u_clipPlaneCount) break;
    if (dot(u_clipPlanes[i].xyz, worldPos) + u_clipPlanes[i].w < 0.0) return true;
  }
  return false;
}
`;

/**
 * Upload a material's world-space clipping planes using a per-backend scratch `Float32Array(16)`.
 * When `forShadow` is true, honors `material.clipShadows !== false`.
 */
export function uploadClippingUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  material: Pick<Material, 'clippingPlanes' | 'clipShadows'> | null | undefined,
  scratchPlanes: Float32Array,
  forShadow = false,
): void {
  const planes = material?.clippingPlanes;
  const active = Boolean(
    planes && planes.length > 0 && (!forShadow || material?.clipShadows !== false),
  );
  const count = active && planes ? Math.min(planes.length, MAX_CLIPPING_PLANES) : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_clipPlaneCount'), count);
  if (count === 0) return;
  for (let i = 0; i < MAX_CLIPPING_PLANES; i++) {
    const base = i * 4;
    const p = i < count ? planes?.[i] : undefined;
    if (p) {
      scratchPlanes[base] = p.normal.x;
      scratchPlanes[base + 1] = p.normal.y;
      scratchPlanes[base + 2] = p.normal.z;
      scratchPlanes[base + 3] = p.constant;
    } else {
      scratchPlanes[base] = 0;
      scratchPlanes[base + 1] = 0;
      scratchPlanes[base + 2] = 0;
      scratchPlanes[base + 3] = 0;
    }
  }
  const loc = getCachedUniformLocation(gl, prog, 'u_clipPlanes[0]');
  if (loc) gl.uniform4fv(loc, scratchPlanes);
}
