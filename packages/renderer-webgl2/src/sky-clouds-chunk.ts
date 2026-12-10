/**
 * GLSL ES 3.00 Ray-Marched Procedural Volumetric Sky Clouds chunk (ADR-0022).
 *
 * Marches 6 stratified cumulus altitude layers with multi-octave FBM noise, solar forward
 * Henyey-Greenstein silver-lining scattering, vertical self-shadowing, and horizon perspective fade.
 */
export const SKY_VOLUMETRIC_CLOUDS_CHUNK = `
uniform int u_cloudsEnabled;
uniform float u_cloudCoverage;
uniform float u_cloudDensity;
uniform float u_cloudSpeed;
uniform float u_cloudTime;

float cldHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float cldNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cldHash(i), cldHash(i + vec2(1.0, 0.0)), u.x),
    mix(cldHash(i + vec2(0.0, 1.0)), cldHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float cldFbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * cldNoise(p);
    p = rot * p * 2.07 + vec2(3.7, -2.3);
    a *= 0.5;
  }
  return v;
}

vec4 evaluateVolumetricSkyClouds(vec3 dir, vec3 sunL, vec3 sunCol, vec3 skyZenith, vec3 skyHorizon) {
  if (u_cloudsEnabled == 0 || dir.y <= 0.025) return vec4(0.0);

  vec2 wind = vec2(u_cloudTime * u_cloudSpeed * 0.085, u_cloudTime * u_cloudSpeed * 0.032);
  float sunCos = clamp(dot(dir, sunL), -1.0, 1.0);
  float silverLine = pow(max(sunCos, 0.0), 6.0) * 0.85 + pow(max(sunCos, 0.0), 32.0) * 1.4;

  vec3 cloudAcc = vec3(0.0);
  float trans = 1.0;

  for (int i = 0; i < 6; i++) {
    float hFrac = (float(i) + 0.5) / 6.0;
    float layerAlt = 1.05 + hFrac * 0.65;
    vec2 uv = (dir.xz / max(dir.y, 0.055)) * layerAlt * 0.28 + wind * (1.0 + hFrac * 0.18);
    float raw = cldFbm(uv + vec2(float(i) * 0.42, -float(i) * 0.27));
    float heightProfile = sin(hFrac * 3.14159265);
    float threshold = mix(0.74, 0.28, clamp(u_cloudCoverage, 0.0, 1.0));
    float dens = smoothstep(threshold, threshold + 0.26, raw) * heightProfile * u_cloudDensity * 0.85;

    if (dens > 0.002) {
      // Single-step sun-direction self-shadowing sample for volumetric 3D puff relief
      vec2 sunOff = sunL.xz / max(sunL.y, 0.25) * 0.14;
      float sunOcc = smoothstep(threshold, threshold + 0.30, cldFbm(uv + sunOff));
      float litFrac = clamp(exp(-sunOcc * 2.35) * (0.42 + 0.58 * hFrac), 0.08, 1.0);

      vec3 darkBase = mix(skyZenith * 0.48, vec3(0.22, 0.30, 0.46), 0.55);
      vec3 brightTop = mix(vec3(1.0, 0.98, 0.95), sunCol * 1.38, 0.46);
      vec3 scatter = mix(darkBase, brightTop, litFrac) + sunCol * (silverLine * (1.0 - sunOcc * 0.72) * 0.75);

      float alpha = 1.0 - exp(-dens);
      cloudAcc += trans * scatter * alpha;
      trans *= 1.0 - alpha;
      if (trans < 0.025) break;
    }
  }

  float horizonFade = smoothstep(0.015, 0.14, dir.y);
  float totalAlpha = (1.0 - trans) * horizonFade;
  return vec4(cloudAcc * horizonFade, totalAlpha);
}
`;
