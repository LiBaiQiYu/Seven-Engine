import type { Texture3DDesc, Texture3DFormat } from '@ure/renderer-core';
import { type GlFrameStateCache, setSamplerUnit } from './gl-frame-cache';
import type { CompiledGlProgram } from './gl-utils';

export interface GlTexture3DRecord {
  readonly id: string;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly format: Texture3DFormat;
}

/**
 * WebGL2-only `sampler3D` voxel IBL directional occlusion chunk (ADR-0125).
 * Kept separate from `LIGHTS_UBO_CHUNK` so shaders using texture unit 7 for 2D terrain
 * splat maps never collide with `sampler3D` on unit 7.
 */
export const VOXEL_IBL_CHUNK = `
uniform highp sampler3D u_voxelOcclusionMap;

float marchVoxelCone(vec3 startWorld, vec3 dir, vec3 bMin, vec3 invExt, int maxSteps, float stepLen, float stepScale) {
  float vis = 1.0;
  float dist = stepLen;
  float dt = stepLen;
  for (int i = 0; i < 16; i++) {
    if (i >= maxSteps || vis <= 0.02) break;
    vec3 p = startWorld + dir * dist;
    vec3 uvw = (p - bMin) * invExt;
    if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) break;
    float occ = texture(u_voxelOcclusionMap, uvw).r;
    vis *= 1.0 - clamp(occ * 0.68, 0.0, 0.92);
    dt *= stepScale;
    dist += dt;
  }
  return clamp(vis, 0.0, 1.0);
}

vec2 evaluateVoxelIblOcclusion(vec3 worldPos, vec3 N, vec3 R) {
  if (u_voxelBoundsMin.w < 0.5) return vec2(1.0);
  vec3 bMin = u_voxelBoundsMin.xyz;
  vec3 invExt = u_voxelInvExtent.xyz;
  vec3 uvw0 = (worldPos - bMin) * invExt;
  if (any(lessThan(uvw0, vec3(-0.05))) || any(greaterThan(uvw0, vec3(1.05)))) return vec2(1.0);
  float voxelSize = 1.0 / max(max(invExt.x, max(invExt.y, invExt.z)), 1e-4);
  int maxSteps = clamp(int(u_voxelParams.x + 0.5), 1, 16);
  float stepScale = max(u_voxelParams.y, 1.0);
  float bias = max(u_voxelParams.z, 0.25) * voxelSize * 0.04;
  vec3 startPos = worldPos + N * bias;
  float stepLen = max(voxelSize * 0.045, 0.02);

  vec3 up = abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(up, N));
  vec3 B = cross(N, T);
  float v0 = marchVoxelCone(startPos, N, bMin, invExt, maxSteps, stepLen, stepScale);
  float v1 = marchVoxelCone(startPos, normalize(N * 0.72 + T * 0.69), bMin, invExt, maxSteps, stepLen, stepScale);
  float v2 = marchVoxelCone(startPos, normalize(N * 0.72 - T * 0.35 + B * 0.6), bMin, invExt, maxSteps, stepLen, stepScale);
  float diffVis = mix(1.0, (v0 * 0.44 + v1 * 0.28 + v2 * 0.28), clamp(u_voxelInvExtent.w, 0.0, 1.0));
  float specRaw = marchVoxelCone(startPos, normalize(R), bMin, invExt, maxSteps, stepLen, stepScale);
  float specVis = mix(1.0, specRaw, clamp(u_voxelParams.w, 0.0, 1.0));
  return vec2(diffVis, specVis);
}
`;

export function createGlTexture3D(
  gl: WebGL2RenderingContext,
  desc: Texture3DDesc,
): GlTexture3DRecord {
  const tex = gl.createTexture();
  if (!tex) throw new Error(`Failed to allocate WebGL2 3D texture "${desc.id}".`);
  const format: Texture3DFormat = desc.format ?? 'r8';
  const target = gl.TEXTURE_3D;
  gl.bindTexture(target, tex);
  const prevAlign = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
  if (format === 'r8') gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const internalFmt = format === 'rgba8' ? gl.RGBA8 : gl.R8;
  const srcFmt = format === 'rgba8' ? gl.RGBA : gl.RED;
  gl.texImage3D(
    target,
    0,
    internalFmt,
    desc.width,
    desc.height,
    desc.depth,
    0,
    srcFmt,
    gl.UNSIGNED_BYTE,
    desc.data,
  );
  if (format === 'r8') gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevAlign || 4);
  const filter = desc.minFilter === 'nearest' ? gl.NEAREST : gl.LINEAR;
  const mag = desc.magFilter === 'nearest' ? gl.NEAREST : gl.LINEAR;
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, mag);
  const wrap =
    desc.wrap === 'repeat'
      ? gl.REPEAT
      : desc.wrap === 'mirrored-repeat'
        ? gl.MIRRORED_REPEAT
        : gl.CLAMP_TO_EDGE;
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap);
  gl.texParameteri(target, gl.TEXTURE_WRAP_R, wrap);
  gl.bindTexture(target, null);
  return {
    id: desc.id,
    texture: tex,
    width: desc.width,
    height: desc.height,
    depth: desc.depth,
    format,
  };
}

export function updateGlTexture3D(
  gl: WebGL2RenderingContext,
  rec: GlTexture3DRecord,
  data: Uint8Array,
): void {
  const target = gl.TEXTURE_3D;
  gl.bindTexture(target, rec.texture);
  const prevAlign = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
  if (rec.format === 'r8') gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage3D(
    target,
    0,
    0,
    0,
    0,
    rec.width,
    rec.height,
    rec.depth,
    rec.format === 'rgba8' ? gl.RGBA : gl.RED,
    gl.UNSIGNED_BYTE,
    data,
  );
  if (rec.format === 'r8') gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevAlign || 4);
  gl.bindTexture(target, null);
}

export function destroyGlTexture3D(gl: WebGL2RenderingContext, rec: GlTexture3DRecord): void {
  gl.deleteTexture(rec.texture);
}

export function createFallbackGlTexture3D(gl: WebGL2RenderingContext): GlTexture3DRecord {
  return createGlTexture3D(gl, {
    id: '__ure_fallback_tex3d__',
    width: 1,
    height: 1,
    depth: 1,
    format: 'r8',
    data: new Uint8Array([0]),
  });
}

export function bindVoxelTexture3D(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  rec: GlTexture3DRecord | null,
  fallback: GlTexture3DRecord,
  texCache?: GlFrameStateCache,
): void {
  const tex = rec ? rec.texture : fallback.texture;
  if (texCache) {
    texCache.bindTexture3D(gl, 7, tex);
  } else {
    gl.activeTexture(gl.TEXTURE0 + 7);
    gl.bindTexture(gl.TEXTURE_3D, tex);
  }
  setSamplerUnit(gl, prog, 'u_voxelOcclusionMap', 7);
}
