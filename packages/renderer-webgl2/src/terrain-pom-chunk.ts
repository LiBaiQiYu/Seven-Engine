/**
 * GLSL ES 3.00 Terrain Atlas Quadrant Sampling, Height Blending & Biome-Masked Steep POM chunk (ADR-0025):
 * - Continuous `textureGrad` 2×2 atlas quadrant sampling with adaptive border padding
 * - Height-contrast 4-layer splat blending so moss/dirt nestle cleanly inside stone crevices
 * - Steep POM with 4-step binary search refinement (eliminates step-contour rings at any angle)
 * - Screen-space texel-footprint LOD fade + smooth `effectWeight` ramp (zero zoom-distance pops)
 */
export const TERRAIN_POM_CHUNK = `
vec4 sampleAtlasQuad(sampler2D atlas, int layer, vec2 tileUv, vec2 ddx, vec2 ddy) {
  vec2 qOrigin = vec2(float(layer & 1), float((layer >> 1) & 1)) * 0.5;
  vec2 ddxS = clamp(ddx * 0.5, vec2(-0.025), vec2(0.025));
  vec2 ddyS = clamp(ddy * 0.5, vec2(-0.025), vec2(0.025));
  float maxD = max(length(ddxS), length(ddyS));
  float pad = clamp(maxD * 0.75, 0.002, 0.02);
  vec2 localUv = fract(tileUv) * (0.5 - 2.0 * pad) + pad;
  return textureGrad(atlas, qOrigin + localUv, ddxS, ddyS);
}

vec4 computeHeightBlendWeights(vec4 rawW, vec4 heights, float contrast) {
  float c = max(contrast, 0.02);
  vec4 activeMask = step(vec4(0.002), rawW);
  vec4 score = mix(vec4(-2.0), rawW + heights, activeMask);
  float maxS = max(max(score.r, score.g), max(score.b, score.a));
  vec4 bw = max(score - vec4(maxS - c), vec4(0.0)) * activeMask;
  float sum = bw.r + bw.g + bw.b + bw.a;
  return sum > 1e-5 ? bw / sum : rawW;
}

float evaluateTerrainPomHeight(vec4 rawW, vec2 uv0, vec2 uv1, vec2 uv2, vec2 uv3, vec2 ddx, vec2 ddy) {
  float h = 0.0;
  float wSum = 0.0;
  if (rawW.r * u_layerPomWeights.r > 0.01) {
    float w = rawW.r * u_layerPomWeights.r;
    h += sampleAtlasQuad(u_layerNormalHeightAtlas, 0, uv0, ddx * u_layerTileScales.r, ddy * u_layerTileScales.r).a * w;
    wSum += w;
  }
  if (rawW.g * u_layerPomWeights.g > 0.01) {
    float w = rawW.g * u_layerPomWeights.g;
    h += sampleAtlasQuad(u_layerNormalHeightAtlas, 1, uv1, ddx * u_layerTileScales.g, ddy * u_layerTileScales.g).a * w;
    wSum += w;
  }
  if (rawW.b * u_layerPomWeights.b > 0.01) {
    float w = rawW.b * u_layerPomWeights.b;
    h += sampleAtlasQuad(u_layerNormalHeightAtlas, 2, uv2, ddx * u_layerTileScales.b, ddy * u_layerTileScales.b).a * w;
    wSum += w;
  }
  if (rawW.a * u_layerPomWeights.a > 0.01) {
    float w = rawW.a * u_layerPomWeights.a;
    h += sampleAtlasQuad(u_layerNormalHeightAtlas, 3, uv3, ddx * u_layerTileScales.a, ddy * u_layerTileScales.a).a * w;
    wSum += w;
  }
  return wSum > 1e-4 ? h / wSum : 1.0;
}

struct TerrainPomResult {
  vec2 shift;
  float selfShadow;
  float cavityAo;
  float hitHeight;
  float effectWeight;
};

TerrainPomResult evaluateTerrainPom(
  vec4 rawW,
  vec2 baseUv,
  vec2 baseDdx,
  vec2 baseDdy,
  vec3 T,
  vec3 B,
  vec3 geomN,
  vec3 V,
  vec3 sunL,
  float pomMask,
  float effPomScale
) {
  TerrainPomResult res;
  res.shift = vec2(0.0);
  res.selfShadow = 1.0;
  res.cavityAo = 1.0;
  res.hitHeight = 1.0;
  res.effectWeight = 0.0;

  float refScale = max(u_layerTileScales.b, 1.0);
  float footprint = max(length(baseDdx), length(baseDdy)) * refScale;
  float lodFade = 1.0 - smoothstep(0.018, 0.048, footprint);
  float activeScale = effPomScale * lodFade;
  if (activeScale <= 0.0004) return res;

  float effectW = clamp(activeScale / 0.032, 0.0, 1.0);
  res.effectWeight = effectW;

  vec3 vTs = vec3(dot(V, T), dot(V, B), dot(V, geomN));
  float ndotv = clamp(abs(vTs.z), 0.28, 1.0);
  float minLayers = max(6.0, float(u_terrainPomSteps) * 0.5);
  float maxLayers = float(clamp(u_terrainPomSteps, 6, 24));
  float numLayers = floor(mix(maxLayers, minLayers, ndotv) + 0.5);
  float layerDepth = 1.0 / max(numLayers, 1.0);

  vec2 P = (vTs.xy / max(vTs.z, 0.36)) * (activeScale / refScale);
  vec2 deltaUv = P * layerDepth;

  vec2 curUv = baseUv;
  float curLayerD = 0.0;
  float curH = evaluateTerrainPomHeight(
    rawW, curUv * u_layerTileScales.r, curUv * u_layerTileScales.g,
    curUv * u_layerTileScales.b, curUv * u_layerTileScales.a, baseDdx, baseDdy
  );
  float curMapD = 1.0 - curH;
  vec2 prevUv = curUv;
  float prevMapD = curMapD;
  float prevLayerD = 0.0;
  bool stepped = false;

  for (int i = 0; i < 24; i++) {
    if (curLayerD >= curMapD || float(i) >= numLayers) break;
    stepped = true;
    prevUv = curUv;
    prevMapD = curMapD;
    prevLayerD = curLayerD;
    curUv -= deltaUv;
    curLayerD += layerDepth;
    curH = evaluateTerrainPomHeight(
      rawW, curUv * u_layerTileScales.r, curUv * u_layerTileScales.g,
      curUv * u_layerTileScales.b, curUv * u_layerTileScales.a, baseDdx, baseDdy
    );
    curMapD = 1.0 - curH;
  }

  // 4-step binary search refinement eliminates discrete layer-count step contours at any angle
  if (stepped && curLayerD >= curMapD) {
    for (int b = 0; b < 4; b++) {
      vec2 midUv = 0.5 * (prevUv + curUv);
      float midLayerD = 0.5 * (prevLayerD + curLayerD);
      float midH = evaluateTerrainPomHeight(
        rawW, midUv * u_layerTileScales.r, midUv * u_layerTileScales.g,
        midUv * u_layerTileScales.b, midUv * u_layerTileScales.a, baseDdx, baseDdy
      );
      float midMapD = 1.0 - midH;
      if (midLayerD >= midMapD) {
        curUv = midUv;
        curLayerD = midLayerD;
        curMapD = midMapD;
      } else {
        prevUv = midUv;
        prevLayerD = midLayerD;
        prevMapD = midMapD;
      }
    }
  }

  vec2 hitUv = curUv;
  float hitHeight = curH;
  if (stepped && curLayerD >= curMapD) {
    float afterD = curMapD - curLayerD;
    float beforeD = prevMapD - prevLayerD;
    float wHit = clamp(afterD / min(afterD - beforeD, -1e-5), 0.0, 1.0);
    hitUv = mix(curUv, prevUv, wHit);
    hitHeight = clamp(1.0 - mix(curMapD, prevMapD, wHit), 0.0, 1.0);
  }

  res.shift = hitUv - baseUv;
  res.hitHeight = hitHeight;
  res.cavityAo = mix(1.0 - u_terrainPomCavity * pomMask * effectW, 1.0, smoothstep(0.08, 0.72, hitHeight));

  if (u_terrainPomSelfShadow > 0.001) {
    vec3 lTs = vec3(dot(sunL, T), dot(sunL, B), dot(sunL, geomN));
    if (lTs.z > 0.05) {
      vec2 lStep = (lTs.xy / max(lTs.z, 0.30)) * (activeScale / refScale);
      float occ = 0.0;
      for (int s = 1; s <= 5; s++) {
        float frac = float(s) / 5.0;
        vec2 sUv = hitUv + lStep * frac;
        float sH = evaluateTerrainPomHeight(
          rawW, sUv * u_layerTileScales.r, sUv * u_layerTileScales.g,
          sUv * u_layerTileScales.b, sUv * u_layerTileScales.a, baseDdx, baseDdy
        );
        float rayH = hitHeight + frac * 0.92;
        if (sH > rayH) {
          occ = max(occ, (sH - rayH) * (1.2 - frac * 0.4) * 2.8);
        }
      }
      res.selfShadow = 1.0 - clamp(occ, 0.0, 1.0) * u_terrainPomSelfShadow * pomMask * effectW;
    }
  }

  return res;
}
`;
