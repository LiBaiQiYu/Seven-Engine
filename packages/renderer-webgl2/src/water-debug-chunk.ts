/**
 * Shared water fragment helpers: depth tie-break, volumetric sky reflection and the local
 * nine-view diagnostic layer (default off; linear HDR output for post tone mapping once).
 */
export const WATER_DEBUG_CHUNK = `
// Resolve nearest-depth ties in top-left framebuffer coordinates.
float waterDepthAt(vec2 uv) {
  vec2 size = vec2(textureSize(u_sceneDepthCopy, 0));
  vec2 pixel = floor(vec2(uv.x, 1.0 - uv.y) * size * 256.0 + 0.5) / 256.0;
  ivec2 coord = ivec2(clamp(pixel, vec2(0.0), size - 1.0));
  return texelFetch(u_sceneDepthCopy, ivec2(coord.x, int(size.y) - 1 - coord.y), 0).r;
}

vec3 sampleSkyReflection(vec3 dir, vec3 sunDir, float sunHaloScale) {
  vec3 rDir = normalize(vec3(dir.x, max(dir.y, 0.02), dir.z));
  float h = clamp(rDir.y, 0.0, 1.0);
  vec3 skyCol = mix(u_skyHorizon, u_skyZenith, pow(h, 0.58));
  float sunCos = max(dot(rDir, sunDir), 0.0);
  skyCol += u_sunColor * (pow(sunCos, 96.0) * 0.42 + pow(sunCos, 720.0) * 2.2) * u_sunIntensity * 0.3 * sunHaloScale;
  vec4 clouds = evaluateVolumetricSkyClouds(rDir, sunDir, u_sunColor, u_skyZenith, u_skyHorizon);
  skyCol = skyCol * (1.0 - clouds.a) + clouds.rgb;
  return skyCol;
}

vec3 applyWaterDebugView(
  int view,
  vec3 finalRgb,
  float opticalDepth,
  vec3 deepColor,
  vec3 shallowColor,
  float hasSceneColor,
  vec3 N,
  float specRough,
  float effFresnel,
  vec3 reflectCol,
  vec3 directSpec,
  float debugVertDepth
) {
  vec3 dbgCol = finalRgb;
  if (view == 1) {
    vec3 baseTint = hasSceneColor > 0.5
      ? mix(deepColor, shallowColor, exp(-max(0.03, opticalDepth) * 0.46))
      : mix(deepColor, shallowColor, 0.45);
    dbgCol = clamp(baseTint * 1.8, 0.0, 1.0);
  } else if (view == 2) {
    vec3 nEnc = clamp(vec3(0.5 + N.x * 1.8, 0.5 + N.z * 1.8, 0.5 + (N.y - 0.5) * 0.5), 0.0, 1.0);
    dbgCol = nEnc * nEnc;
  } else if (view == 3) {
    float t = clamp((specRough - 0.12) / 0.18, 0.0, 1.0);
    dbgCol = mix(vec3(0.015, 0.05, 0.22), vec3(0.85, 0.38, 0.05), t);
  } else if (view == 4) {
    dbgCol = vec3(0.0); // Water is a dielectric: metallic = 0.
  } else if (view == 5) {
    float t = sqrt(clamp(effFresnel, 0.0, 1.0));
    dbgCol = mix(vec3(0.015, 0.025, 0.10), vec3(0.85, 0.72, 0.45), t);
  } else if (view == 6) {
    dbgCol = clamp(reflectCol, 0.0, 1.0);
  } else if (view == 7) {
    dbgCol = (directSpec / (1.0 + directSpec)) * 0.85;
  } else if (view == 8) {
    float t = clamp(debugVertDepth / 2.2, 0.0, 1.0);
    dbgCol = mix(vec3(0.01, 0.04, 0.14), vec3(0.35, 0.85, 1.0), t);
  }
  return dbgCol;
}
`;
