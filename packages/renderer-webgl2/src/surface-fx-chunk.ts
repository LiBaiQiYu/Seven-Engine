import type { DrawPrimitiveCommand, DrawShadowCasterCommand } from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * Shared 3D world-space value-noise FBM chunk used identically by both PBR Dissolve
 * and Shadow Depth Dissolve so eroding geometry casts bit-for-bit matching eroding shadows.
 */
export const DISSOLVE_NOISE_CHUNK = `
float sfxHash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float sfxNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = sfxHash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = sfxHash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = sfxHash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = sfxHash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = sfxHash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = sfxHash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = sfxHash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = sfxHash31(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

float sfxFbm3(vec3 p) {
  return sfxNoise3(p) * 0.56 + sfxNoise3(p * 2.13 + vec3(2.7, -1.3, 4.1)) * 0.29 + sfxNoise3(p * 4.37 - vec3(1.9, 3.1, 2.2)) * 0.15;
}
`;

/**
 * GLSL ES 3.00 Phase 4 Surface Material FX chunk & uniform uploader (ADR-0022):
 * - Subsurface Scattering (SSS): wrap diffuse + backlit translucency transmittance
 * - 3D World-Space Procedural Dissolve with HDR molten/arcane rim embers
 * - Animated Sci-Fi / Arcane Hologram scanlines + Fresnel silhouette rim
 * - World-space drifting volumetric cloud shadow modulation on directional sunlight
 */
export const SURFACE_FX_CHUNK = `
uniform float u_sssStrength;
uniform vec3 u_sssColor;
uniform float u_sssPower;
uniform float u_sssDistortion;

uniform float u_dissolveProgress;
uniform float u_dissolveEdgeWidth;
uniform vec3 u_dissolveEdgeColor;
uniform float u_dissolveEdgeIntensity;
uniform float u_dissolveNoiseScale;

uniform float u_hologramStrength;
uniform vec3 u_hologramColor;
uniform float u_hologramScanDensity;
uniform float u_hologramPhase;

uniform float u_cloudShadowStrength;
uniform float u_cloudCoverage;
uniform float u_cloudTime;
uniform float u_cloudSpeed;
${DISSOLVE_NOISE_CHUNK}

float evaluateWorldCloudShadow(vec3 worldPos, vec3 sunDir) {
  if (u_cloudShadowStrength <= 0.001) return 1.0;
  vec2 proj = worldPos.xz - sunDir.xz * (worldPos.y / max(sunDir.y, 0.22));
  vec2 drift = vec2(u_cloudTime * u_cloudSpeed * 0.65, u_cloudTime * u_cloudSpeed * 0.25);
  vec2 p = proj * 0.045 + drift * 0.18;
  float n = sfxNoise3(vec3(p.x, 0.5, p.y)) * 0.62 + sfxNoise3(vec3(p.x * 2.3 + 4.1, 1.2, p.y * 2.3 - 2.7)) * 0.38;
  float cover = smoothstep(1.0 - u_cloudCoverage - 0.12, 1.0 - u_cloudCoverage + 0.28, n);
  return 1.0 - cover * u_cloudShadowStrength * 0.62;
}

vec3 evaluateSubsurfaceBounce(vec3 N, vec3 V, vec3 L, vec3 radiance, vec3 albedo) {
  if (u_sssStrength <= 0.001) return vec3(0.0);
  float wrapDiff = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
  vec3 backH = normalize(L + N * u_sssDistortion);
  float backTrans = pow(clamp(dot(V, -backH), 0.0, 1.0), max(u_sssPower, 1.0));
  float rimScatter = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.0) * (0.28 + 0.72 * wrapDiff);
  vec3 scatterTint = mix(u_sssColor, u_sssColor * albedo * 1.4, 0.35);
  return scatterTint * radiance * ((backTrans * 1.15 + wrapDiff * 0.22 + rimScatter * 0.35) * u_sssStrength);
}
`;

/** Upload Phase 4 SSS, Dissolve, Hologram & Cloud Shadow uniforms for PBR draws. */
export function uploadSurfaceFxUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  command: Pick<DrawPrimitiveCommand, 'material' | 'environment'>,
): void {
  const mat = command.material;
  const sky = command.environment.sky;
  const loc = (n: string) => getCachedUniformLocation(gl, prog, n);

  const sss = mat.subsurface;
  gl.uniform1f(loc('u_sssStrength'), sss ? sss.strength : 0);
  if (sss && sss.strength > 0.001) {
    gl.uniform3f(loc('u_sssColor'), sss.color.r, sss.color.g, sss.color.b);
    gl.uniform1f(loc('u_sssPower'), sss.power);
    gl.uniform1f(loc('u_sssDistortion'), sss.distortion);
  }

  const dis = mat.dissolve;
  gl.uniform1f(loc('u_dissolveProgress'), dis ? dis.progress : 0);
  if (dis && dis.progress > 0.001) {
    gl.uniform1f(loc('u_dissolveEdgeWidth'), dis.edgeWidth);
    gl.uniform3f(loc('u_dissolveEdgeColor'), dis.edgeColor.r, dis.edgeColor.g, dis.edgeColor.b);
    gl.uniform1f(loc('u_dissolveEdgeIntensity'), dis.edgeIntensity);
    gl.uniform1f(loc('u_dissolveNoiseScale'), dis.noiseScale);
  }

  const holo = mat.hologram;
  gl.uniform1f(loc('u_hologramStrength'), holo ? holo.strength : 0);
  if (holo && holo.strength > 0.001) {
    gl.uniform3f(loc('u_hologramColor'), holo.color.r, holo.color.g, holo.color.b);
    gl.uniform1f(loc('u_hologramScanDensity'), holo.scanlineDensity);
    gl.uniform1f(loc('u_hologramPhase'), holo.phase);
  }

  const cloudShadow = sky.cloudsEnabled ? (sky.cloudShadowStrength ?? 0) : 0;
  gl.uniform1f(loc('u_cloudShadowStrength'), cloudShadow);
  if (cloudShadow > 0.001) {
    gl.uniform1f(loc('u_cloudCoverage'), sky.cloudCoverage ?? 0.48);
    gl.uniform1f(loc('u_cloudTime'), sky.cloudTime ?? 0);
    gl.uniform1f(loc('u_cloudSpeed'), sky.cloudSpeed ?? 0.45);
  }
}

/** Upload 3D Dissolve parameters for the depth-only shadow pass so shadows erode alongside geometry. */
export function uploadShadowDissolveUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  command: DrawShadowCasterCommand,
): void {
  const dis = command.material?.dissolve;
  const progress = dis ? dis.progress : 0;
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_dissolveProgress'), progress);
  if (dis && progress > 0.001) {
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_dissolveNoiseScale'), dis.noiseScale);
  }
}

/** Upload alpha-mask cutout uniforms & baseColor texture on unit 0 for shadow passes (ADR-0099). */
export function uploadShadowMaskUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  material: DrawShadowCasterCommand['material'],
  textures: ReadonlyMap<string, GlTextureRecord>,
  fallbackWhite: GlTextureRecord | null,
): void {
  const loc = (n: string) => getCachedUniformLocation(gl, prog, n);
  const cutoff = material?.alphaMode === 'mask' ? material.alphaCutoff : 0;
  gl.uniform1f(loc('u_alphaCutoff'), cutoff);
  if (cutoff <= 0 || !material) return;
  gl.uniform2f(loc('u_uvScale'), material.uvScale[0], material.uvScale[1]);
  gl.uniform2f(loc('u_uvOffset'), material.uvOffset[0], material.uvOffset[1]);
  gl.uniform1f(loc('u_baseAlpha'), material.baseColor.a);
  const baseTex = material.baseColorTexture
    ? (textures.get(material.baseColorTexture.id) ?? null)
    : null;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, baseTex?.texture ?? fallbackWhite?.texture ?? null);
  gl.uniform1i(loc('u_baseColorMap'), 0);
  gl.uniform1i(loc('u_hasBaseColorMap'), baseTex ? 1 : 0);
}
