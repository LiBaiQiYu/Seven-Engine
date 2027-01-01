import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

/**
 * Dual-backend (GLSL ES 3.00 & WGSL) V6 Thick 3D Accretion Disk Shader.
 *
 * Uses closed toroidal annulus UVs (`extUv.x = u [0..1]`, `extUv.y = theta/(2*pi)`),
 * height-graded midplane emission (`extVertexColor.g = sin(phi)`), seamless periodic Keplerian
 * differential rotation, and true 3D view-dependent relativistic Doppler beaming.
 *
 * `u_ext[0]`: `(simTime, spinAngle, spinSpeed, glowIntensity)`
 * `u_ext[1]`: `(diskKind [0=inner, 1=outer], channelEnergy, fluidSwirlSpeed, opacityScale)`
 * `u_ext[2]`: `(coreWorldX, coreWorldY, coreWorldZ, 1.0)`
 * `u_ext[3]`: `(spinAxisX, spinAxisY, spinAxisZ, 1.0)`
 * `u_ext[4]`: `(camWorldX, camWorldY, camWorldZ, 1.0)`
 */

const GLSL_FRAGMENT_SURFACE = `
float sdT = u_ext[0].x;
float sdSpinA = u_ext[0].y;
float sdGlow = u_ext[0].w;
float sdKind = u_ext[1].x;
float sdChan = u_ext[1].y;
float sdSwirl = u_ext[1].z;
float sdOpScale = u_ext[1].w;
vec3 sdCoreW = u_ext[2].xyz;
vec3 sdAxis = normalize(u_ext[3].xyz + vec3(1e-5));
vec3 sdCamW = u_ext[4].xyz;

float sdU = clamp(extUv.x, 0.0, 1.0);
float sdPhi = extUv.y * 6.2831853;
float sdMidPlane = clamp(1.0 - abs(extVertexColor.g) * 0.48, 0.25, 1.0);

// Differential Keplerian shear: inner orbits spin noticeably faster (zero atan seam!)
float sdKepler = pow(max(1.0 - sdU, 0.0), 1.35);
float sdRotA = sdPhi - sdSpinA * (0.42 + sdKepler * (sdKind < 0.5 ? 1.55 : 0.72)) + log(0.24 + sdU) * 4.4;
vec2 sdUvA = vec2(cos(sdRotA), sin(sdRotA)) * (0.28 + sdU * 0.21) + vec2(0.5);
float sdRotB = sdPhi * 2.0 - sdSpinA * (0.68 + sdKepler * 1.1) - sdU * 5.2;
vec2 sdUvB = vec2(cos(sdRotB), sin(sdRotB)) * (0.26 + sdU * 0.22) + vec2(0.5);
float sdN1 = textureLod(u_baseColorMap, sdUvA, 0.0).r;
float sdN2 = textureLod(u_baseColorMap, sdUvB, 0.0).r;
float sdBands = 0.78 + 0.22 * sin(sdU * 15.0 - sdT * 1.9 + sdN1 * 4.2 + sdSwirl * 0.3);
float sdSpiral = clamp((0.35 + 0.65 * sdN1) * (0.5 + 0.5 * sdN2) * sdBands, 0.0, 1.0);

// True 3D relativistic Doppler beaming (adapts naturally to any 360° camera orbit!)
vec3 sdRel = extWorldPos - sdCoreW;
vec3 sdTang = normalize(cross(sdAxis, sdRel) + vec3(1e-5));
vec3 sdView = normalize(sdCamW - extWorldPos);
float sdDoppler = 0.62 + 0.72 * clamp(dot(sdTang, sdView), -1.0, 1.0);

float sdInnerFade = smoothstep(0.0, 0.14, sdU);
float sdOuterFade = 1.0 - smoothstep(0.55, 1.0, sdU);
float sdIsco = exp(-sdU * 9.0);

vec3 sdCol;
if (sdKind < 0.5) {
  vec3 sdIvory = vec3(2.95, 2.24, 2.15);
  vec3 sdRose = vec3(1.75, 0.62, 1.24);
  vec3 sdViolet = vec3(0.45, 0.16, 1.15);
  sdCol = mix(sdViolet, sdRose, (1.0 - smoothstep(0.28, 0.92, sdU)) * (0.5 + 0.5 * sdSpiral));
  sdCol = mix(sdCol, sdIvory, clamp(sdIsco * 1.3 + sdSpiral * 0.28 * (1.0 - sdU), 0.0, 1.0));
} else {
  vec3 sdMagenta = vec3(1.12, 0.34, 0.96);
  vec3 sdDeepViolet = vec3(0.24, 0.08, 0.78);
  vec3 sdCyan = vec3(0.18, 0.42, 1.18);
  sdCol = mix(sdDeepViolet, sdMagenta, sdSpiral * (1.0 - sdU * 0.65));
  sdCol += sdCyan * (pow(sdSpiral, 2.2) * 0.35 * (0.5 + 0.5 * sin(sdRotA * 2.0)));
}

float sdMask = clamp(sdInnerFade * sdOuterFade * (0.34 + 0.66 * sdSpiral + sdIsco * 0.45) * sdMidPlane * sdOpScale, 0.0, 1.0);
extAlbedo = vec3(0.0);
extEmissive = sdCol * sdMidPlane * sdDoppler * sdGlow * (0.95 + sdChan * 0.55);
extAlpha = sdMask;
`;

const WGSL_FRAGMENT_SURFACE = `
let sdT = u_ext[0].x;
let sdSpinA = u_ext[0].y;
let sdGlow = u_ext[0].w;
let sdKind = u_ext[1].x;
let sdChan = u_ext[1].y;
let sdSwirl = u_ext[1].z;
let sdOpScale = u_ext[1].w;
let sdCoreW = u_ext[2].xyz;
let sdAxis = normalize(u_ext[3].xyz + vec3f(1e-5));
let sdCamW = u_ext[4].xyz;

let sdU = clamp(extUv.x, 0.0, 1.0);
let sdPhi = extUv.y * 6.2831853;
let sdMidPlane = clamp(1.0 - abs(extVertexColor.g) * 0.48, 0.25, 1.0);

let sdKepler = pow(max(1.0 - sdU, 0.0), 1.35);
let sdRotA = sdPhi - sdSpinA * (0.42 + sdKepler * select(0.72, 1.55, sdKind < 0.5)) + log(0.24 + sdU) * 4.4;
let sdUvA = vec2f(cos(sdRotA), sin(sdRotA)) * (0.28 + sdU * 0.21) + vec2f(0.5);
let sdRotB = sdPhi * 2.0 - sdSpinA * (0.68 + sdKepler * 1.1) - sdU * 5.2;
let sdUvB = vec2f(cos(sdRotB), sin(sdRotB)) * (0.26 + sdU * 0.22) + vec2f(0.5);
let sdN1 = textureSampleLevel(baseMap, baseSampler, sdUvA, 0.0).r;
let sdN2 = textureSampleLevel(baseMap, baseSampler, sdUvB, 0.0).r;
let sdBands = 0.78 + 0.22 * sin(sdU * 15.0 - sdT * 1.9 + sdN1 * 4.2 + sdSwirl * 0.3);
let sdSpiral = clamp((0.35 + 0.65 * sdN1) * (0.5 + 0.5 * sdN2) * sdBands, 0.0, 1.0);

let sdRel = extWorldPos - sdCoreW;
let sdTang = normalize(cross(sdAxis, sdRel) + vec3f(1e-5));
let sdView = normalize(sdCamW - extWorldPos);
let sdDoppler = 0.62 + 0.72 * clamp(dot(sdTang, sdView), -1.0, 1.0);

let sdInnerFade = smoothstep(0.0, 0.14, sdU);
let sdOuterFade = 1.0 - smoothstep(0.55, 1.0, sdU);
let sdIsco = exp(-sdU * 9.0);

var sdCol = vec3f(0.0);
if (sdKind < 0.5) {
  let sdIvory = vec3f(2.95, 2.24, 2.15);
  let sdRose = vec3f(1.75, 0.62, 1.24);
  let sdViolet = vec3f(0.45, 0.16, 1.15);
  sdCol = mix(sdViolet, sdRose, (1.0 - smoothstep(0.28, 0.92, sdU)) * (0.5 + 0.5 * sdSpiral));
  sdCol = mix(sdCol, sdIvory, clamp(sdIsco * 1.3 + sdSpiral * 0.28 * (1.0 - sdU), 0.0, 1.0));
} else {
  let sdMagenta = vec3f(1.12, 0.34, 0.96);
  let sdDeepViolet = vec3f(0.24, 0.08, 0.78);
  let sdCyan = vec3f(0.18, 0.42, 1.18);
  sdCol = mix(sdDeepViolet, sdMagenta, sdSpiral * (1.0 - sdU * 0.65));
  sdCol = sdCol + sdCyan * (pow(sdSpiral, 2.2) * 0.35 * (0.5 + 0.5 * sin(sdRotA * 2.0)));
}

let sdMask = clamp(sdInnerFade * sdOuterFade * (0.34 + 0.66 * sdSpiral + sdIsco * 0.45) * sdMidPlane * sdOpScale, 0.0, 1.0);
extAlbedo = vec3f(0.0);
extEmissive = sdCol * sdMidPlane * sdDoppler * sdGlow * (0.95 + sdChan * 0.55);
extAlpha = sdMask;
`;

export function createSingularityDiskShaderExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'sw.ls.v2.singularity-disk',
    affectsShadow: false,
    glsl: { fragmentSurface: GLSL_FRAGMENT_SURFACE },
    wgsl: { fragmentSurface: WGSL_FRAGMENT_SURFACE },
  });
}
