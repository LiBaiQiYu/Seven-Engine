/**
 * GLSL ES 3.00 Terrain Atlas Quadrant Sampling, Height Blending & Biome-Masked Steep POM chunk
 * (ADR-0025, ADR-0135):
 * - Single `2×2` or dual-biome `4×2` atlas quadrant sampling via continuous `textureGrad`
 * - Height-contrast 4-layer splat blending + cross-biome height transition
 * - Steep POM with 4-step binary search refinement & texel-footprint LOD fade
 */
export const TERRAIN_POM_CHUNK = `
vec4 sampleAtlasQuad(sampler2D atlas, int layer, vec2 tileUv, vec2 ddx, vec2 ddy) {
  bool dual = u_dualBiomeAtlas == 1;
  vec2 qSize = dual ? vec2(0.25, 0.5) : vec2(0.5, 0.5);
  int col = dual ? (((layer >> 2) * 2) + (layer & 1)) : (layer & 1);
  vec2 qOrigin = vec2(float(col), float((layer >> 1) & 1)) * qSize;
  vec2 ddxS = clamp(ddx, vec2(-0.05), vec2(0.05));
  vec2 ddyS = clamp(ddy, vec2(-0.05), vec2(0.05));
  float maxD = max(length(ddxS), length(ddyS));
  float pad = clamp(maxD * 0.75, 0.004, 0.04);
  vec2 localUv = (fract(tileUv) * (1.0 - 2.0 * pad) + pad) * qSize;
  return textureGrad(atlas, qOrigin + localUv, ddxS * qSize, ddyS * qSize);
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

struct BiomeEvalResult {
  vec3 albedo;
  float roughness;
  vec2 tn;
  float peakH;
};

BiomeEvalResult evaluateBiomePlanar(
  int baseLayer,
  vec4 rawW,
  vec2 baseUv,
  vec2 pomShift,
  vec2 baseDdx,
  vec2 baseDdy,
  vec2 aspect
) {
  vec3 c0 = vec3(0.0); vec4 nh0 = vec4(0.5, 0.5, 0.85, 0.0);
  vec3 c1 = vec3(0.0); vec4 nh1 = vec4(0.5, 0.5, 0.85, 0.0);
  vec3 c2 = vec3(0.0); vec4 nh2 = vec4(0.5, 0.5, 0.85, 0.0);
  vec3 c3 = vec3(0.0); vec4 nh3 = vec4(0.5, 0.5, 0.85, 0.0);
  if (rawW.r > 0.002) {
    vec2 sc = vec2(u_layerTileScales.r) * aspect;
    vec2 u0 = (baseUv + pomShift * u_layerPomWeights.r) * sc;
    c0 = srgbToLinear(sampleAtlasQuad(u_layerAlbedoAtlas, baseLayer, u0, baseDdx * sc, baseDdy * sc).rgb);
    nh0 = sampleAtlasQuad(u_layerNormalHeightAtlas, baseLayer, u0, baseDdx * sc, baseDdy * sc);
  }
  if (rawW.g > 0.002) {
    vec2 sc = vec2(u_layerTileScales.g) * aspect;
    vec2 u1 = (baseUv + pomShift * u_layerPomWeights.g) * sc;
    c1 = srgbToLinear(sampleAtlasQuad(u_layerAlbedoAtlas, baseLayer + 1, u1, baseDdx * sc, baseDdy * sc).rgb);
    nh1 = sampleAtlasQuad(u_layerNormalHeightAtlas, baseLayer + 1, u1, baseDdx * sc, baseDdy * sc);
  }
  if (rawW.b > 0.002) {
    vec2 sc = vec2(u_layerTileScales.b) * aspect;
    vec2 u2 = (baseUv + pomShift * u_layerPomWeights.b) * sc;
    c2 = srgbToLinear(sampleAtlasQuad(u_layerAlbedoAtlas, baseLayer + 2, u2, baseDdx * sc, baseDdy * sc).rgb);
    nh2 = sampleAtlasQuad(u_layerNormalHeightAtlas, baseLayer + 2, u2, baseDdx * sc, baseDdy * sc);
  }
  if (rawW.a > 0.002) {
    vec2 sc = vec2(u_layerTileScales.a) * aspect;
    vec2 u3 = (baseUv + pomShift * u_layerPomWeights.a) * sc;
    c3 = srgbToLinear(sampleAtlasQuad(u_layerAlbedoAtlas, baseLayer + 3, u3, baseDdx * sc, baseDdy * sc).rgb);
    nh3 = sampleAtlasQuad(u_layerNormalHeightAtlas, baseLayer + 3, u3, baseDdx * sc, baseDdy * sc);
  }
  vec4 bw = computeHeightBlendWeights(rawW, vec4(nh0.a, nh1.a, nh2.a, nh3.a), u_heightBlendContrast);
  BiomeEvalResult res;
  res.albedo = c0 * bw.r + c1 * bw.g + c2 * bw.b + c3 * bw.a;
  res.roughness = nh0.b * bw.r + nh1.b * bw.g + nh2.b * bw.b + nh3.b * bw.a;
  vec2 tn0 = (nh0.rg * 2.0 - 1.0) * u_layerNormalScales.r;
  vec2 tn1 = (nh1.rg * 2.0 - 1.0) * u_layerNormalScales.g;
  vec2 tn2 = (nh2.rg * 2.0 - 1.0) * u_layerNormalScales.b;
  vec2 tn3 = (nh3.rg * 2.0 - 1.0) * u_layerNormalScales.a;
  res.tn = tn0 * bw.r + tn1 * bw.g + tn2 * bw.b + tn3 * bw.a;
  res.peakH = nh0.a * bw.r + nh1.a * bw.g + nh2.a * bw.b + nh3.a * bw.a;
  return res;
}

void evaluateBiomeCliff(
  int layerIdx,
  vec3 worldPos,
  vec3 geomN,
  out vec3 cliffAlbedo,
  out float cliffRough,
  out vec3 cliffN,
  out float cliffH
) {
  vec2 triW = pow(abs(geomN.xz), vec2(4.0));
  triW /= max(triW.x + triW.y, 1e-4);
  vec2 uvX = worldPos.zy * u_triplanarScale;
  vec2 uvZ = worldPos.xy * u_triplanarScale;
  vec2 ddxX = dFdx(uvX); vec2 ddyX = dFdy(uvX);
  vec2 ddxZ = dFdx(uvZ); vec2 ddyZ = dFdy(uvZ);
  vec3 colX = srgbToLinear(sampleAtlasQuad(u_layerAlbedoAtlas, layerIdx, uvX, ddxX, ddyX).rgb);
  vec3 colZ = srgbToLinear(sampleAtlasQuad(u_layerAlbedoAtlas, layerIdx, uvZ, ddxZ, ddyZ).rgb);
  vec4 nhX = sampleAtlasQuad(u_layerNormalHeightAtlas, layerIdx, uvX, ddxX, ddyX);
  vec4 nhZ = sampleAtlasQuad(u_layerNormalHeightAtlas, layerIdx, uvZ, ddxZ, ddyZ);
  cliffAlbedo = colX * triW.x + colZ * triW.y;
  cliffRough = nhX.b * triW.x + nhZ.b * triW.y;
  vec2 cnX = (nhX.rg * 2.0 - 1.0) * u_layerNormalScales.a;
  vec2 cnZ = (nhZ.rg * 2.0 - 1.0) * u_layerNormalScales.a;
  vec3 wnX = vec3(geomN.x, cnX.y + geomN.y, cnX.x + geomN.z);
  vec3 wnZ = vec3(cnZ.x + geomN.x, cnZ.y + geomN.y, geomN.z);
  cliffN = normalize(wnX * triW.x + wnZ * triW.y);
  cliffH = nhX.a * triW.x + nhZ.a * triW.y;
}

float evaluateBiomePomHeight(int baseLayer, vec4 rawW, vec2 uv0, vec2 uv1, vec2 uv2, vec2 uv3, vec2 ddx, vec2 ddy) {
  float h = 0.0;
  float wSum = 0.0;
  if (rawW.r * u_layerPomWeights.r > 0.01) {
    float w = rawW.r * u_layerPomWeights.r;
    h += sampleAtlasQuad(u_layerNormalHeightAtlas, baseLayer, uv0, ddx * u_layerTileScales.r, ddy * u_layerTileScales.r).a * w;
    wSum += w;
  }
  if (rawW.g * u_layerPomWeights.g > 0.01) {
    float w = rawW.g * u_layerPomWeights.g;
    h += sampleAtlasQuad(u_layerNormalHeightAtlas, baseLayer + 1, uv1, ddx * u_layerTileScales.g, ddy * u_layerTileScales.g).a * w;
    wSum += w;
  }
  if (rawW.b * u_layerPomWeights.b > 0.01) {
    float w = rawW.b * u_layerPomWeights.b;
    h += sampleAtlasQuad(u_layerNormalHeightAtlas, baseLayer + 2, uv2, ddx * u_layerTileScales.b, ddy * u_layerTileScales.b).a * w;
    wSum += w;
  }
  if (rawW.a * u_layerPomWeights.a > 0.01) {
    float w = rawW.a * u_layerPomWeights.a;
    h += sampleAtlasQuad(u_layerNormalHeightAtlas, baseLayer + 3, uv3, ddx * u_layerTileScales.a, ddy * u_layerTileScales.a).a * w;
    wSum += w;
  }
  return wSum > 1e-4 ? h / wSum : 1.0;
}

float evaluateTerrainPomHeight(vec4 rawW, vec2 uv0, vec2 uv1, vec2 uv2, vec2 uv3, vec2 ddx, vec2 ddy, float biomeMix) {
  if (biomeMix <= 0.004) return evaluateBiomePomHeight(0, rawW, uv0, uv1, uv2, uv3, ddx, ddy);
  if (biomeMix >= 0.996) return evaluateBiomePomHeight(4, rawW, uv0, uv1, uv2, uv3, ddx, ddy);
  return mix(
    evaluateBiomePomHeight(0, rawW, uv0, uv1, uv2, uv3, ddx, ddy),
    evaluateBiomePomHeight(4, rawW, uv0, uv1, uv2, uv3, ddx, ddy),
    biomeMix
  );
}

struct TerrainPomResult {
  vec2 shift;
  float selfShadow;
  float cavityAo;
  float hitHeight;
  float effectWeight;
};

TerrainPomResult evaluateTerrainPom(
  vec4 rawW, vec2 baseUv, vec2 baseDdx, vec2 baseDdy,
  vec3 T, vec3 B, vec3 geomN, vec3 V, vec3 sunL,
  float pomMask, float effPomScale, float biomeMix
) {
  TerrainPomResult res;
  res.shift = vec2(0.0);
  res.selfShadow = 1.0;
  res.cavityAo = 1.0;
  res.hitHeight = 1.0;
  res.effectWeight = 0.0;

  vec2 aspect = max(u_layerTileAspect, vec2(0.05));
  vec2 refScaleVec = max(vec2(u_layerTileScales.b) * aspect, vec2(1.0));
  float footprint = max(length(baseDdx * refScaleVec), length(baseDdy * refScaleVec));
  float activeScale = effPomScale * (1.0 - smoothstep(0.018, 0.048, footprint));
  if (activeScale <= 0.0004) return res;

  float effectW = clamp(activeScale / 0.032, 0.0, 1.0);
  res.effectWeight = effectW;
  vec3 vTs = vec3(dot(V, T), dot(V, B), dot(V, geomN));
  float ndotv = clamp(abs(vTs.z), 0.28, 1.0);
  float numLayers = floor(mix(float(clamp(u_terrainPomSteps, 6, 24)), max(6.0, float(u_terrainPomSteps) * 0.5), ndotv) + 0.5);
  float layerDepth = 1.0 / max(numLayers, 1.0);
  vec2 deltaUv = (vTs.xy / max(vTs.z, 0.36)) * (activeScale / refScaleVec) * layerDepth;
  vec2 sc0 = vec2(u_layerTileScales.r) * aspect;
  vec2 sc1 = vec2(u_layerTileScales.g) * aspect;
  vec2 sc2 = vec2(u_layerTileScales.b) * aspect;
  vec2 sc3 = vec2(u_layerTileScales.a) * aspect;

  vec2 curUv = baseUv;
  float curLayerD = 0.0;
  float curH = evaluateTerrainPomHeight(rawW, curUv * sc0, curUv * sc1, curUv * sc2, curUv * sc3, baseDdx * aspect, baseDdy * aspect, biomeMix);
  float curMapD = 1.0 - curH;
  vec2 prevUv = curUv;
  float prevMapD = curMapD;
  float prevLayerD = 0.0;
  bool stepped = false;

  for (int i = 0; i < 24; i++) {
    if (curLayerD >= curMapD || float(i) >= numLayers) break;
    stepped = true;
    prevUv = curUv; prevMapD = curMapD; prevLayerD = curLayerD;
    curUv -= deltaUv; curLayerD += layerDepth;
    curH = evaluateTerrainPomHeight(rawW, curUv * sc0, curUv * sc1, curUv * sc2, curUv * sc3, baseDdx * aspect, baseDdy * aspect, biomeMix);
    curMapD = 1.0 - curH;
  }
  if (stepped && curLayerD >= curMapD) {
    for (int b = 0; b < 4; b++) {
      vec2 midUv = 0.5 * (prevUv + curUv);
      float midLayerD = 0.5 * (prevLayerD + curLayerD);
      float midH = evaluateTerrainPomHeight(rawW, midUv * sc0, midUv * sc1, midUv * sc2, midUv * sc3, baseDdx * aspect, baseDdy * aspect, biomeMix);
      float midMapD = 1.0 - midH;
      if (midLayerD >= midMapD) { curUv = midUv; curLayerD = midLayerD; curMapD = midMapD; }
      else { prevUv = midUv; prevLayerD = midLayerD; prevMapD = midMapD; }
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
      vec2 lStep = (lTs.xy / max(lTs.z, 0.30)) * (activeScale / refScaleVec);
      float occ = 0.0;
      for (int s = 1; s <= 5; s++) {
        float frac = float(s) / 5.0;
        vec2 sUv = hitUv + lStep * frac;
        float sH = evaluateTerrainPomHeight(rawW, sUv * sc0, sUv * sc1, sUv * sc2, sUv * sc3, baseDdx * aspect, baseDdy * aspect, biomeMix);
        if (sH > hitHeight + frac * 0.92) occ = max(occ, (sH - (hitHeight + frac * 0.92)) * (1.2 - frac * 0.4) * 2.8);
      }
      res.selfShadow = 1.0 - clamp(occ, 0.0, 1.0) * u_terrainPomSelfShadow * pomMask * effectW;
    }
  }
  return res;
}
`;
