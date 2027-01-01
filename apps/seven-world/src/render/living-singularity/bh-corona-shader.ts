import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

/**
 * Dual-backend (GLSL ES 3.00 & WGSL) V6 Ergosphere Corona & Bipolar Relativistic Jet Shader.
 *
 * `extVertexColor.r < 0.5`: ergosphere shell halo.
 * `extVertexColor.r >= 0.5`: delicate polar relativistic jet cones (`extVertexColor.g = axialFrac [0..1]`).
 *
 * `u_ext[0]`: `(simTime, glowIntensity, channelEnergy, castEnergy)`
 * `u_ext[1]`: `(camWorldX, camWorldY, camWorldZ, fluidSwirlSpeed)`
 */

const GLSL_FRAGMENT_SURFACE = `
float bcT = u_ext[0].x;
float bcGlow = u_ext[0].y;
float bcChan = u_ext[0].z;
float bcCast = u_ext[0].w;
vec3 bcCamW = u_ext[1].xyz;
float bcSwirl = u_ext[1].w;

vec3 bcN = normalize(extNormal);
vec3 bcV = normalize(bcCamW - extWorldPos);
float bcNdv = clamp(abs(dot(bcN, bcV)), 0.0, 1.0);

if (extVertexColor.r < 0.5) {
  float bcRim = pow(max(1.0 - bcNdv, 0.0), 3.1);
  float bcPulse = 0.85 + 0.15 * sin(bcT * 2.4 + extUv.x * 12.56637 + bcSwirl * 0.4);
  vec3 bcCol = mix(vec3(0.48, 0.16, 1.15), vec3(1.18, 0.52, 1.08), bcRim);
  float bcA = clamp(bcRim * 0.34 * bcPulse * (0.9 + bcChan * 0.5), 0.0, 0.85);
  extAlbedo = vec3(0.0);
  extEmissive = bcCol * (bcA * bcGlow * 1.15);
  extAlpha = bcA;
} else {
  float bcF = clamp(extVertexColor.g, 0.0, 1.0);
  float bcCore = pow(max(bcNdv, 0.0), 2.8);
  float bcFade = smoothstep(0.0, 0.18, bcF) * pow(1.0 - bcF, 1.9);
  float bcFlow = 0.72 + 0.28 * sin(bcF * 18.0 - bcT * (6.2 + bcSwirl) + extUv.x * 6.28318);
  float bcBoost = 0.06 + bcCast * 0.35 + bcChan * 0.95;
  vec3 bcJetCol = mix(vec3(0.32, 0.52, 1.65), vec3(1.42, 0.78, 1.85), 1.0 - bcF);
  float bcA = clamp(bcCore * bcFade * bcFlow * bcBoost, 0.0, 0.82);
  extAlbedo = vec3(0.0);
  extEmissive = bcJetCol * (bcA * bcGlow * 1.35);
  extAlpha = bcA;
}
`;

const WGSL_FRAGMENT_SURFACE = `
let bcT = u_ext[0].x;
let bcGlow = u_ext[0].y;
let bcChan = u_ext[0].z;
let bcCast = u_ext[0].w;
let bcCamW = u_ext[1].xyz;
let bcSwirl = u_ext[1].w;

let bcN = normalize(extNormal);
let bcV = normalize(bcCamW - extWorldPos);
let bcNdv = clamp(abs(dot(bcN, bcV)), 0.0, 1.0);

if (extVertexColor.r < 0.5) {
  let bcRim = pow(max(1.0 - bcNdv, 0.0), 3.1);
  let bcPulse = 0.85 + 0.15 * sin(bcT * 2.4 + extUv.x * 12.56637 + bcSwirl * 0.4);
  let bcCol = mix(vec3f(0.48, 0.16, 1.15), vec3f(1.18, 0.52, 1.08), bcRim);
  let bcA = clamp(bcRim * 0.34 * bcPulse * (0.9 + bcChan * 0.5), 0.0, 0.85);
  extAlbedo = vec3f(0.0);
  extEmissive = bcCol * (bcA * bcGlow * 1.15);
  extAlpha = bcA;
} else {
  let bcF = clamp(extVertexColor.g, 0.0, 1.0);
  let bcCore = pow(max(bcNdv, 0.0), 2.8);
  let bcFade = smoothstep(0.0, 0.18, bcF) * pow(1.0 - bcF, 1.9);
  let bcFlow = 0.72 + 0.28 * sin(bcF * 18.0 - bcT * (6.2 + bcSwirl) + extUv.x * 6.28318);
  let bcBoost = 0.06 + bcCast * 0.35 + bcChan * 0.95;
  let bcJetCol = mix(vec3f(0.32, 0.52, 1.65), vec3f(1.42, 0.78, 1.85), 1.0 - bcF);
  let bcA = clamp(bcCore * bcFade * bcFlow * bcBoost, 0.0, 0.82);
  extAlbedo = vec3f(0.0);
  extEmissive = bcJetCol * (bcA * bcGlow * 1.35);
  extAlpha = bcA;
}
`;

export function createBhCoronaShaderExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'sw.ls.v6.bh-corona',
    affectsShadow: false,
    glsl: { fragmentSurface: GLSL_FRAGMENT_SURFACE },
    wgsl: { fragmentSurface: WGSL_FRAGMENT_SURFACE },
  });
}
