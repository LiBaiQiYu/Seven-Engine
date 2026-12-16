import type { DrawPrimitiveCommand } from '@ure/renderer-core';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * GLSL ES 3.00 Dota 2 / Stylized Unit & Prop PBR Shading Chunk + Uniform Uploader (ADR-0025):
 * - Local-Y vertical luminance gradient (feet-dark -> shoulders/crown-bright grounding)
 * - Decoupled sky-biased Fresnel Rim Light for clear combat silhouette readability
 * - Dynamic hover/selection Fresnel highlight rim
 * - World-space Triplanar texture & Whiteout normal sampling for zero-stretch simple geometry
 * - Dual-lobe GGX Clearcoat specular response
 */
export const STYLIZED_PBR_CHUNK = `
uniform float u_stylizedGradStrength;
uniform vec3 u_stylizedGradBottom;
uniform vec3 u_stylizedGradTop;
uniform vec2 u_stylizedGradRange;

uniform vec3 u_stylizedRimColor;
uniform vec3 u_stylizedRimParams;
uniform vec3 u_stylizedHighlightColor;
uniform float u_stylizedHighlightIntensity;

uniform float u_stylizedTriplanarScale;
uniform vec2 u_stylizedClearcoat;

vec3 triplanarBlendWeights(vec3 geomN) {
  vec3 w = pow(abs(geomN), vec3(4.0));
  return w / max(w.x + w.y + w.z, 1e-4);
}

vec4 sampleTriplanarSrgb(sampler2D tex, vec3 worldPos, vec3 geomN, float scale) {
  vec3 w = triplanarBlendWeights(geomN);
  vec4 cx = texture(tex, worldPos.zy * scale);
  vec4 cy = texture(tex, worldPos.xz * scale);
  vec4 cz = texture(tex, worldPos.xy * scale);
  vec3 lin = pow(cx.rgb, vec3(2.2)) * w.x + pow(cy.rgb, vec3(2.2)) * w.y + pow(cz.rgb, vec3(2.2)) * w.z;
  float alpha = cx.a * w.x + cy.a * w.y + cz.a * w.z;
  return vec4(lin, alpha);
}

vec4 sampleTriplanarLinear(sampler2D tex, vec3 worldPos, vec3 geomN, float scale) {
  vec3 w = triplanarBlendWeights(geomN);
  return texture(tex, worldPos.zy * scale) * w.x
    + texture(tex, worldPos.xz * scale) * w.y
    + texture(tex, worldPos.xy * scale) * w.z;
}

vec3 perturbTriplanarNormal(
  sampler2D normalTex,
  vec3 worldPos,
  vec3 geomN,
  float scale,
  float normalScale
) {
  vec3 w = triplanarBlendWeights(geomN);
  vec3 tx = texture(normalTex, worldPos.zy * scale).xyz * 2.0 - 1.0;
  vec3 ty = texture(normalTex, worldPos.xz * scale).xyz * 2.0 - 1.0;
  vec3 tz = texture(normalTex, worldPos.xy * scale).xyz * 2.0 - 1.0;
  tx.xy *= normalScale;
  ty.xy *= normalScale;
  tz.xy *= normalScale;

  // Whiteout world-space normal blending across X, Y, Z projections
  vec3 nx = vec3(geomN.x, tx.y + geomN.y, tx.x + geomN.z);
  vec3 ny = vec3(ty.x + geomN.x, geomN.y, ty.y + geomN.z);
  vec3 nz = vec3(tz.x + geomN.x, tz.y + geomN.y, geomN.z);
  return normalize(nx * w.x + ny * w.y + nz * w.z);
}

vec3 applyStylizedVerticalGradient(vec3 albedo, float localY) {
  if (u_stylizedGradStrength <= 0.001) return albedo;
  float span = max(u_stylizedGradRange.y - u_stylizedGradRange.x, 0.01);
  float t = clamp((localY - u_stylizedGradRange.x) / span, 0.0, 1.0);
  float smoothT = t * t * (3.0 - 2.0 * t);
  vec3 gradTint = mix(u_stylizedGradBottom, u_stylizedGradTop, smoothT);
  return albedo * mix(vec3(1.0), gradTint, u_stylizedGradStrength);
}

vec3 evaluateClearcoatDirect(vec3 N, vec3 V, vec3 L, vec3 radiance, float alphaFloor) {
  float coat = u_stylizedClearcoat.x;
  if (coat <= 0.001) return vec3(0.0);
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) return vec3(0.0);
  float coatRough = clamp(u_stylizedClearcoat.y, 0.04, 1.0);
  float NdotV = max(dot(N, V), 0.001);
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);
  coatRough = filterDirectRoughness(coatRough, alphaFloor);
  float D = distributionGGX(NdotH, coatRough);
  float vis = visibilitySmithGGX(NdotV, NdotL, coatRough);
  float F = fresnelSchlick(HdotV, vec3(0.04)).r;
  float spec = D * vis * F;
  return radiance * (spec * coat * NdotL);
}

vec3 evaluateClearcoatIbl(vec3 N, vec3 V, vec3 skyColor, vec3 groundColor, float iblIntensity, float ao) {
  float coat = u_stylizedClearcoat.x;
  if (coat <= 0.001) return vec3(0.0);
  float coatRough = clamp(u_stylizedClearcoat.y, 0.04, 1.0);
  float NdotV = max(dot(N, V), 0.001);
  vec3 R = reflect(-V, N);
  float hemi = smoothstep(-0.25, 0.55, R.y);
  vec3 env = mix(groundColor * 0.7, skyColor * 1.35, hemi);
  float F = fresnelSchlickRoughness(NdotV, vec3(0.04), coatRough).r;
  return env * (F * coat * iblIntensity * (1.0 - coatRough * 0.65) * ao);
}

vec3 evaluateStylizedRimAndHighlight(vec3 N, vec3 V) {
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float invNdv = 1.0 - ndv;
  vec3 outGlow = vec3(0.0);
  if (u_stylizedRimParams.x > 0.001) {
    float rim = pow(invNdv, max(u_stylizedRimParams.y, 1.0));
    float skyWeight = mix(1.0, clamp(N.y * 0.5 + 0.58, 0.12, 1.0), u_stylizedRimParams.z);
    outGlow += u_stylizedRimColor * (rim * skyWeight * u_stylizedRimParams.x);
  }
  if (u_stylizedHighlightIntensity > 0.001) {
    float hi = pow(invNdv, 2.2) * 0.85 + 0.15;
    outGlow += u_stylizedHighlightColor * (hi * u_stylizedHighlightIntensity);
  }
  return outGlow;
}
`;

/** Upload stylized PBR unit/prop uniforms (`gradient`, `rim`, `highlight`, `triplanar`, `clearcoat`). */
export function uploadStylizedUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  command: Pick<DrawPrimitiveCommand, 'material'>,
): void {
  const loc = (n: string) => getCachedUniformLocation(gl, prog, n);
  const st = command.material.stylized;
  if (!st) {
    gl.uniform1f(loc('u_stylizedGradStrength'), 0);
    gl.uniform3f(loc('u_stylizedRimParams'), 0, 3.0, 0.5);
    gl.uniform1f(loc('u_stylizedHighlightIntensity'), 0);
    gl.uniform1f(loc('u_stylizedTriplanarScale'), 0);
    gl.uniform2f(loc('u_stylizedClearcoat'), 0, 0.12);
    return;
  }

  gl.uniform1f(loc('u_stylizedGradStrength'), st.gradientStrength);
  gl.uniform3f(
    loc('u_stylizedGradBottom'),
    st.gradientBottomColor.r,
    st.gradientBottomColor.g,
    st.gradientBottomColor.b,
  );
  gl.uniform3f(
    loc('u_stylizedGradTop'),
    st.gradientTopColor.r,
    st.gradientTopColor.g,
    st.gradientTopColor.b,
  );
  gl.uniform2f(loc('u_stylizedGradRange'), st.gradientMinY, st.gradientMaxY);

  gl.uniform3f(loc('u_stylizedRimColor'), st.rimColor.r, st.rimColor.g, st.rimColor.b);
  gl.uniform3f(loc('u_stylizedRimParams'), st.rimIntensity, st.rimPower, st.rimSkyBias);
  gl.uniform3f(
    loc('u_stylizedHighlightColor'),
    st.highlightColor.r,
    st.highlightColor.g,
    st.highlightColor.b,
  );
  gl.uniform1f(loc('u_stylizedHighlightIntensity'), st.highlightIntensity);
  gl.uniform1f(loc('u_stylizedTriplanarScale'), st.triplanarScale);
  gl.uniform2f(loc('u_stylizedClearcoat'), st.clearcoat, st.clearcoatRoughness);
}
