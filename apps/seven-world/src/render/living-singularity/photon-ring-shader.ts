import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

/**
 * Dual-backend (GLSL ES 3.00 & WGSL) V6 Razor-Thin 3D Grazing Photon Ring Shell.
 *
 * `u_ext[0]`: `(coreWorldX, coreWorldY, coreWorldZ, simTime)`
 * `u_ext[1]`: `(spinAxisX, spinAxisY, spinAxisZ, glowIntensity)`
 * `u_ext[2]`: `(camWorldX, camWorldY, camWorldZ, channelEnergy)`
 */

const GLSL_FRAGMENT_SURFACE = `
vec3 prCoreW = u_ext[0].xyz;
float prT = u_ext[0].w;
vec3 prAxis = normalize(u_ext[1].xyz + vec3(1e-5));
float prGlow = u_ext[1].w;
vec3 prCamW = u_ext[2].xyz;
float prChan = u_ext[2].w;

vec3 prN = normalize(extNormal);
vec3 prV = normalize(prCamW - extWorldPos);
float prNdv = clamp(abs(dot(prN, prV)), 0.0, 1.0);
float prBand = exp(-pow((prNdv - 0.3) / 0.09, 2.0));
vec3 prRad = normalize(extWorldPos - prCoreW + vec3(1e-5));
vec3 prTang = normalize(cross(prAxis, prRad) + vec3(1e-5));
float prDoppler = 0.45 + 0.92 * clamp(dot(prTang, prV), -1.0, 1.0);
float prShimmer = 0.86 + 0.14 * sin(atan(prRad.z, prRad.x) * 6.0 - prT * 5.2 + prRad.y * 4.0);
vec3 prColor = mix(vec3(1.05, 0.42, 1.25), vec3(2.55, 1.92, 2.12), clamp(prDoppler * 0.72, 0.0, 1.0));
float prAlpha = clamp(prBand * (0.68 + 0.32 * prDoppler) * prShimmer, 0.0, 1.0);
extAlbedo = vec3(0.0);
extEmissive = prColor * (prBand * prDoppler * prShimmer * prGlow * (0.95 + prChan * 0.7));
extAlpha = prAlpha;
`;

const WGSL_FRAGMENT_SURFACE = `
let prCoreW = u_ext[0].xyz;
let prT = u_ext[0].w;
let prAxis = normalize(u_ext[1].xyz + vec3f(1e-5));
let prGlow = u_ext[1].w;
let prCamW = u_ext[2].xyz;
let prChan = u_ext[2].w;

let prN = normalize(extNormal);
let prV = normalize(prCamW - extWorldPos);
let prNdv = clamp(abs(dot(prN, prV)), 0.0, 1.0);
let prDelta = (prNdv - 0.3) / 0.09;
let prBand = exp(-prDelta * prDelta);
let prRad = normalize(extWorldPos - prCoreW + vec3f(1e-5));
let prTang = normalize(cross(prAxis, prRad) + vec3f(1e-5));
let prDoppler = 0.45 + 0.92 * clamp(dot(prTang, prV), -1.0, 1.0);
let prShimmer = 0.86 + 0.14 * sin(atan2(prRad.z, prRad.x) * 6.0 - prT * 5.2 + prRad.y * 4.0);
let prColor = mix(vec3f(1.05, 0.42, 1.25), vec3f(2.55, 1.92, 2.12), clamp(prDoppler * 0.72, 0.0, 1.0));
let prAlpha = clamp(prBand * (0.68 + 0.32 * prDoppler) * prShimmer, 0.0, 1.0);
extAlbedo = vec3f(0.0);
extEmissive = prColor * (prBand * prDoppler * prShimmer * prGlow * (0.95 + prChan * 0.7));
extAlpha = prAlpha;
`;

export function createPhotonRingShaderExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'sw.ls.v6.photon-ring',
    affectsShadow: false,
    glsl: { fragmentSurface: GLSL_FRAGMENT_SURFACE },
    wgsl: { fragmentSurface: WGSL_FRAGMENT_SURFACE },
  });
}
