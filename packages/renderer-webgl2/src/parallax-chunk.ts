import type { DrawPrimitiveCommand } from '@ure/renderer-core';
import { type GlFrameStateCache, setCachedUniform1i, setSamplerUnit } from './gl-frame-cache';
import type { GlTextureRecord } from './gl-resources';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * GLSL ES 3.00 Steep Parallax Occlusion Mapping (POM) chunk & uniform uploader (URE-TD-001 §11.2):
 * - Derivative-safe (`textureGrad`) cotangent-frame ray-march with linear occlusion interpolation
 * - Adaptive layer count scaling from top-down to grazing angles
 * - Directional sun micro self-shadowing across carved stone/cobble relief
 * - Analytic central-difference height-gradient detail normal & crevice cavity AO
 * - Automatic wet-puddle relief filling so puddles pool naturally inside recessed crevices
 */
export const PARALLAX_OCCLUSION_CHUNK = `
uniform int u_hasParallaxMap;
uniform sampler2D u_parallaxHeightMap;
uniform float u_parallaxUvScale;
uniform float u_parallaxScale;
uniform int u_parallaxSteps;
uniform float u_parallaxSelfShadow;
uniform float u_parallaxCavity;
uniform float u_parallaxNormalStrength;
uniform int u_parallaxDisplaceBaseUv;

struct PomResult {
  vec2 uv;
  vec3 detailNormal;
  float selfShadow;
  float cavityAo;
  float height;
};

PomResult evaluateParallaxOcclusion(
  vec3 worldPos,
  vec3 geomN,
  vec2 baseUv,
  vec3 viewDir,
  vec3 sunDir,
  float wetMask
) {
  PomResult res;
  res.uv = baseUv;
  res.detailNormal = geomN;
  res.selfShadow = 1.0;
  res.cavityAo = 1.0;
  res.height = 1.0;
  if (u_hasParallaxMap == 0 || u_parallaxScale <= 0.0001) return res;

  vec3 dp1 = dFdx(worldPos);
  vec3 dp2 = dFdy(worldPos);
  vec2 duv1 = dFdx(baseUv);
  vec2 duv2 = dFdy(baseUv);
  float scaleP = max(
    max(abs(dp1.x), max(abs(dp1.y), abs(dp1.z))),
    max(abs(dp2.x), max(abs(dp2.y), abs(dp2.z)))
  );
  float scaleUv = max(max(abs(duv1.x), abs(duv1.y)), max(abs(duv2.x), abs(duv2.y)));
  if (scaleP <= 1e-18 || scaleUv <= 1e-18) return res;
  vec3 ndp1 = dp1 / scaleP;
  vec3 ndp2 = dp2 / scaleP;
  vec2 nduv1 = duv1 / scaleUv;
  vec2 nduv2 = duv2 / scaleUv;
  vec3 dp2perp = cross(ndp2, geomN);
  vec3 dp1perp = cross(geomN, ndp1);
  vec3 T = dp2perp * nduv1.x + dp1perp * nduv2.x;
  vec3 B = dp2perp * nduv1.y + dp1perp * nduv2.y;
  float maxLen = max(dot(T, T), dot(B, B));
  if (maxLen < 1e-6) return res;
  float invMax = inversesqrt(maxLen);
  T *= invMax;
  B *= invMax;

  vec3 vTs = vec3(dot(viewDir, T), dot(viewDir, B), dot(viewDir, geomN));
  float ndotv = clamp(abs(vTs.z), 0.28, 1.0);
  // Puddles smoothly fill recessed crevices while leaving raised stone crowns crisp
  float puddleFill = mix(1.0, 0.22, smoothstep(0.35, 0.85, wetMask));
  float effScale = u_parallaxScale * puddleFill;
  float effectW = clamp(effScale / 0.032, 0.0, 1.0);

  vec2 detailUv = baseUv * u_parallaxUvScale;
  vec2 ddx = dFdx(detailUv);
  vec2 ddy = dFdy(detailUv);

  float minLayers = max(6.0, float(u_parallaxSteps) * 0.45);
  float maxLayers = float(clamp(u_parallaxSteps, 4, 32));
  float numLayers = floor(mix(maxLayers, minLayers, ndotv) + 0.5);
  float layerDepth = 1.0 / max(numLayers, 1.0);

  vec2 P = (vTs.xy / max(vTs.z, 0.34)) * effScale;
  vec2 deltaUv = P * layerDepth;

  vec2 curUv = detailUv;
  float curLayerDepth = 0.0;
  float curDepthMap = 1.0 - textureGrad(u_parallaxHeightMap, curUv, ddx, ddy).r;
  vec2 prevUv = curUv;
  float prevDepthMap = curDepthMap;
  float prevLayerDepth = 0.0;
  bool stepped = false;

  for (int i = 0; i < 32; i++) {
    if (curLayerDepth >= curDepthMap || float(i) >= numLayers) break;
    stepped = true;
    prevUv = curUv;
    prevDepthMap = curDepthMap;
    prevLayerDepth = curLayerDepth;
    curUv -= deltaUv;
    curLayerDepth += layerDepth;
    curDepthMap = 1.0 - textureGrad(u_parallaxHeightMap, curUv, ddx, ddy).r;
  }

  if (stepped && curLayerDepth >= curDepthMap) {
    for (int b = 0; b < 4; b++) {
      vec2 midUv = 0.5 * (prevUv + curUv);
      float midLayer = 0.5 * (prevLayerDepth + curLayerDepth);
      float midDepth = 1.0 - textureGrad(u_parallaxHeightMap, midUv, ddx, ddy).r;
      if (midLayer >= midDepth) {
        curUv = midUv;
        curLayerDepth = midLayer;
        curDepthMap = midDepth;
      } else {
        prevUv = midUv;
        prevLayerDepth = midLayer;
        prevDepthMap = midDepth;
      }
    }
  }

  vec2 hitDetailUv = curUv;
  float hitHeight = clamp(1.0 - curDepthMap, 0.0, 1.0);
  if (stepped && curLayerDepth >= curDepthMap) {
    float afterDepth = curDepthMap - curLayerDepth;
    float beforeDepth = prevDepthMap - prevLayerDepth;
    float weight = clamp(afterDepth / min(afterDepth - beforeDepth, -1e-5), 0.0, 1.0);
    hitDetailUv = mix(curUv, prevUv, weight);
    hitHeight = clamp(1.0 - mix(curDepthMap, prevDepthMap, weight), 0.0, 1.0);
  }
  res.height = hitHeight;

  if (u_parallaxDisplaceBaseUv == 1) {
    vec2 baseDelta = (hitDetailUv - detailUv) / max(u_parallaxUvScale, 1e-4);
    vec2 shifted = baseUv + baseDelta;
    res.uv = u_parallaxUvScale > 1.01 ? clamp(shifted, vec2(0.001), vec2(0.999)) : shifted;
  }

  // Analytic central-difference normal from the heightmap at the parallax-displaced hit point
  if (u_parallaxNormalStrength > 0.001) {
    vec2 texel = 1.0 / max(vec2(textureSize(u_parallaxHeightMap, 0)), vec2(1.0));
    float hL = textureGrad(u_parallaxHeightMap, hitDetailUv - vec2(texel.x, 0.0), ddx, ddy).r;
    float hR = textureGrad(u_parallaxHeightMap, hitDetailUv + vec2(texel.x, 0.0), ddx, ddy).r;
    float hD = textureGrad(u_parallaxHeightMap, hitDetailUv - vec2(0.0, texel.y), ddx, ddy).r;
    float hU = textureGrad(u_parallaxHeightMap, hitDetailUv + vec2(0.0, texel.y), ddx, ddy).r;
    float gradGain = u_parallaxNormalStrength * puddleFill;
    float dhdu = (hR - hL) * gradGain;
    float dhdv = (hU - hD) * gradGain;
    res.detailNormal = normalize(geomN - T * dhdu - B * dhdv);
  }

  // Crevice cavity AO: recessed mortar & cracks receive realistic ambient shadowing
  res.cavityAo = mix(1.0 - u_parallaxCavity * effectW, 1.0, smoothstep(0.08, 0.72, hitHeight));

  // Directional POM relief self-shadowing along the tangent-space sun vector
  if (u_parallaxSelfShadow > 0.001) {
    vec3 lTs = vec3(dot(sunDir, T), dot(sunDir, B), dot(sunDir, geomN));
    if (lTs.z > 0.04) {
      vec2 lStep = (lTs.xy / max(lTs.z, 0.28)) * effScale;
      float occ = 0.0;
      for (int s = 1; s <= 6; s++) {
        float frac = float(s) / 6.0;
        float sampleH = textureGrad(u_parallaxHeightMap, hitDetailUv + lStep * frac, ddx, ddy).r;
        float rayH = hitHeight + frac * 0.92;
        if (sampleH > rayH) {
          occ = max(occ, (sampleH - rayH) * (1.25 - frac * 0.45) * 3.2);
        }
      }
      res.selfShadow = 1.0 - clamp(occ, 0.0, 1.0) * u_parallaxSelfShadow * effectW;
    }
  }

  return res;
}
`;

/** Upload Parallax Occlusion Mapping uniforms & heightmap on dedicated texture unit 11. */
export function uploadParallaxUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  command: Pick<DrawPrimitiveCommand, 'material'>,
  textures: ReadonlyMap<string, GlTextureRecord>,
  fallbackWhite: GlTextureRecord | null,
  cache?: GlFrameStateCache,
): void {
  const loc = (n: string) => getCachedUniformLocation(gl, prog, n);
  const pom = command.material.parallax;
  const hTex =
    pom && pom.heightTexture && pom.scale > 0.0001
      ? (textures.get(pom.heightTexture.id) ?? null)
      : null;

  const tex = hTex?.texture ?? fallbackWhite?.texture ?? null;
  if (cache) {
    cache.bindTexture2D(gl, 11, tex);
  } else {
    gl.activeTexture(gl.TEXTURE0 + 11);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }
  setSamplerUnit(gl, prog, 'u_parallaxHeightMap', 11);
  setCachedUniform1i(gl, prog, 'u_hasParallaxMap', hTex ? 1 : 0);

  if (!pom || !hTex) {
    gl.uniform1f(loc('u_parallaxScale'), 0);
    return;
  }

  gl.uniform1f(loc('u_parallaxUvScale'), pom.uvScale);
  gl.uniform1f(loc('u_parallaxScale'), pom.scale);
  gl.uniform1i(loc('u_parallaxSteps'), pom.steps);
  gl.uniform1f(loc('u_parallaxSelfShadow'), pom.selfShadowStrength);
  gl.uniform1f(loc('u_parallaxCavity'), pom.cavityStrength);
  gl.uniform1f(loc('u_parallaxNormalStrength'), pom.normalStrength);
  gl.uniform1i(loc('u_parallaxDisplaceBaseUv'), pom.displaceBaseUv ? 1 : 0);
}
