import type { Material, RenderEnvironment } from '@ure/renderer-core';
import { MAX_RECT_AREA_LIGHTS } from '@ure/renderer-core';
import { setCachedUniform1i } from './gl-frame-cache';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * GLSL ES 3.00 PBR Material Extensions & Analytical RectAreaLight chunk (ADR-0103):
 * - Charlie/Estevez fabric sheen lobe (`u_sheenColor`, `u_sheenRoughness`)
 * - Thin-film iridescence Fresnel shift (`u_iridescence`, `u_iridescenceIor`)
 * - Tangent-space anisotropic GGX highlight (`u_anisotropy`, `u_anisotropyRotation`)
 * - Representative-point rectangular area lights (Karis 2013 approximation, up to 4 lights)
 */
export const PBR_EXT_CHUNK = /* glsl */ `
uniform int u_hasTangent;
uniform vec3 u_sheenColor;
uniform float u_sheenRoughness;
uniform float u_iridescence;
uniform float u_iridescenceIor;
uniform float u_anisotropy;
uniform float u_anisotropyRotation;
uniform int u_rectLightCount;
uniform vec4 u_rectLightPosW[${MAX_RECT_AREA_LIGHTS}];
uniform vec4 u_rectLightDirH[${MAX_RECT_AREA_LIGHTS}];
uniform vec4 u_rectLightRight[${MAX_RECT_AREA_LIGHTS}];
uniform vec4 u_rectLightColorInt[${MAX_RECT_AREA_LIGHTS}];

float charlieD(float roughness, float NdotH) {
  float invR = 1.0 / max(roughness, 0.045);
  float cos2h = NdotH * NdotH;
  float sin2h = max(1.0 - cos2h, 0.0078125);
  return (2.0 + invR) * pow(sin2h, invR * 0.5) / (2.0 * 3.14159265);
}

vec3 evalIridescenceTint(float cosTheta, float ior) {
  float f = clamp(1.0 - cosTheta, 0.0, 1.0);
  float phase = (ior * 1.45) * (1.0 - f * 0.55) * 6.2831853;
  return 0.5 + 0.5 * cos(phase + vec3(0.0, 2.0943951, 4.1887902));
}

vec3 evaluatePbrExtensions(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  vec3 sunL,
  vec3 sunRadiance,
  vec3 T_in,
  vec3 albedo,
  float roughness,
  float metallic
) {
  vec3 outLo = vec3(0.0);
  float NdotV = max(dot(N, V), 0.001);

  if (dot(u_sheenColor, u_sheenColor) > 1e-6) {
    float NdotL = max(dot(N, sunL), 0.0);
    if (NdotL > 0.0) {
      vec3 H = normalize(V + sunL);
      float D = charlieD(u_sheenRoughness, max(dot(N, H), 0.0));
      float vis = 1.0 / max(4.0 * (NdotL + NdotV - NdotL * NdotV), 0.05);
      outLo += u_sheenColor * D * vis * sunRadiance * NdotL;
    }
  }

  if (u_iridescence > 0.001) {
    vec3 tint = evalIridescenceTint(NdotV, u_iridescenceIor);
    float rim = pow(1.0 - NdotV, 2.4);
    outLo += tint * u_iridescence * rim * (0.25 + 0.75 * metallic) * (sunRadiance * 0.18 + albedo * 0.08);
  }

  if (u_anisotropy > 0.001) {
    float NdotL = max(dot(N, sunL), 0.0);
    if (NdotL > 0.0) {
      vec3 T = length(T_in) > 0.1 ? normalize(T_in - N * dot(T_in, N)) : normalize(cross(abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), N));
      vec3 B = cross(N, T);
      float cr = cos(u_anisotropyRotation);
      float sr = sin(u_anisotropyRotation);
      vec3 Ta = T * cr + B * sr;
      vec3 Ba = B * cr - T * sr;
      vec3 H = normalize(V + sunL);
      float ax = max(0.04, roughness * (1.0 + u_anisotropy * 0.8));
      float ay = max(0.04, roughness * (1.0 - u_anisotropy * 0.8));
      float ToH = dot(Ta, H) / ax;
      float BoH = dot(Ba, H) / ay;
      float NoH = max(dot(N, H), 0.001);
      float d = ToH * ToH + BoH * BoH + NoH * NoH;
      float Daniso = 1.0 / max(3.14159265 * ax * ay * d * d, 1e-4);
      outLo += mix(vec3(0.04), albedo, metallic) * (Daniso * 0.12 * u_anisotropy) * sunRadiance * NdotL;
    }
  }

  vec3 R = reflect(-V, N);
  for (int i = 0; i < ${MAX_RECT_AREA_LIGHTS}; i++) {
    if (i >= u_rectLightCount) break;
    vec3 lPos = u_rectLightPosW[i].xyz;
    float halfW = u_rectLightPosW[i].w * 0.5;
    vec3 lDir = u_rectLightDirH[i].xyz;
    float halfH = u_rectLightDirH[i].w * 0.5;
    vec3 lRight = u_rectLightRight[i].xyz;
    vec3 lUp = normalize(cross(lDir, lRight));
    vec3 toLight = lPos - worldPos;
    float denom = dot(R, lDir);
    vec3 proj = toLight;
    if (abs(denom) > 1e-4) {
      float t = dot(toLight, lDir) / denom;
      if (t > 0.0) proj = R * t - toLight;
    }
    float uC = clamp(dot(proj, lRight), -halfW, halfW);
    float vC = clamp(dot(proj, lUp), -halfH, halfH);
    vec3 closest = lPos + lRight * uC + lUp * vC;
    vec3 Lvec = closest - worldPos;
    float distSq = max(dot(Lvec, Lvec), 0.05);
    vec3 L = Lvec * inversesqrt(distSq);
    float NdotL = max(dot(N, L), 0.0);
    float face = max(dot(-L, lDir), 0.0);
    float area = max(halfW * halfH * 4.0, 0.05);
    vec3 rad = u_rectLightColorInt[i].rgb * (u_rectLightColorInt[i].a * face * area / (distSq + area * 0.5));
    vec3 H = normalize(V + L);
    float specPow = mix(96.0, 4.0, roughness * roughness);
    float spec = pow(max(dot(N, H), 0.0), specPow) * (specPow + 2.0) / 8.0;
    vec3 F0 = mix(vec3(0.04), albedo, metallic);
    outLo += ((1.0 - metallic) * albedo * (1.0 / 3.14159265) + F0 * spec * 0.25) * rad * NdotL;
  }
  return outLo;
}
`;

export function uploadPbrExtensionUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  mat: Material,
  env: RenderEnvironment,
  hasVertexColor: boolean,
  hasTangent: boolean,
): void {
  const u = (name: string) => getCachedUniformLocation(gl, prog, name);
  setCachedUniform1i(gl, prog, 'u_hasVertexColor', hasVertexColor ? 1 : 0);
  setCachedUniform1i(gl, prog, 'u_hasTangent', hasTangent ? 1 : 0);
  gl.uniform3f(u('u_sheenColor'), mat.sheenColor.r, mat.sheenColor.g, mat.sheenColor.b);
  gl.uniform1f(u('u_sheenRoughness'), mat.sheenRoughness);
  gl.uniform1f(u('u_iridescence'), mat.iridescence);
  gl.uniform1f(u('u_iridescenceIor'), mat.iridescenceIor);
  gl.uniform1f(u('u_anisotropy'), mat.anisotropy);
  gl.uniform1f(u('u_anisotropyRotation'), mat.anisotropyRotation);

  const list = env.rectAreaLights ?? [];
  let count = 0;
  for (let i = 0; i < list.length && count < MAX_RECT_AREA_LIGHTS; i++) {
    const l = list[i];
    if (!l || l.enabled === false || l.intensity <= 0) continue;
    gl.uniform4f(u(`u_rectLightPosW[${count}]`), l.position.x, l.position.y, l.position.z, l.width);
    gl.uniform4f(
      u(`u_rectLightDirH[${count}]`),
      l.direction.x,
      l.direction.y,
      l.direction.z,
      l.height,
    );
    gl.uniform4f(u(`u_rectLightRight[${count}]`), l.right.x, l.right.y, l.right.z, 0);
    gl.uniform4f(u(`u_rectLightColorInt[${count}]`), l.color.r, l.color.g, l.color.b, l.intensity);
    count++;
  }
  setCachedUniform1i(gl, prog, 'u_rectLightCount', count);
}
