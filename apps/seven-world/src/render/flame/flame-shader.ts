import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

/**
 * Dual-backend procedural GPU flame shader extension (ADR-0112).
 *
 * One instanced draw renders both the outer teardrop shell (`uv.y ∈ [0, 1]`) and the inner
 * white-hot core shell (`uv.y ∈ [1, 2]`). Vertex hooks add height-weighted sway, twist, radial
 * breathing and vertical flutter; fragment hooks carve multi-tongue silhouettes with 3D value
 * noise domain warping, view-angle rim softening, distance LOD octave blending and a physically
 * motivated blackbody-style HDR gradient (root blue remnant → golden → white-hot core).
 */

const GLSL_VERTEX_HEADER = '';

const GLSL_VERTEX_TRANSFORM = `
float flHv = clamp(extLocalPos.y, 0.0, 1.0);
float flTv = u_ext[0].x;
float flSeedv = fract(sin(dot(extModel[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
float flBend = flHv * flHv;
float flSwayX = sin(flTv * 1.45 + flSeedv * 6.283 + flHv * 2.4) * 0.62
              + sin(flTv * 3.10 + flSeedv * 11.7 - flHv * 3.8) * 0.25;
float flSwayZ = cos(flTv * 1.25 + flSeedv * 4.9 + flHv * 1.9) * 0.55
              + sin(flTv * 2.75 + flSeedv * 15.3 - flHv * 4.4) * 0.22;
float flX = extLocalPos.x + flSwayX * u_ext[1].x * flBend;
float flZ = extLocalPos.z + flSwayZ * u_ext[1].x * flBend;
float flTwist = sin(flTv * 0.9 + flSeedv * 9.1 + flHv * 2.6) * u_ext[1].y * flHv;
float flCt = cos(flTwist);
float flSt = sin(flTwist);
float flRx = flX * flCt - flZ * flSt;
float flRz = flX * flSt + flZ * flCt;
float flRadial = 1.0 + sin(flTv * 2.7 + flSeedv * 13.0 + flHv * 4.5) * u_ext[1].z * flHv;
float flY = extLocalPos.y * (1.0 + sin(flTv * 2.1 + flSeedv * 5.9 + flHv * 3.0) * u_ext[1].w * flHv);
extLocalPos = vec3(flRx * flRadial, flY, flRz * flRadial);
extWorldPos = (extModel * vec4(extLocalPos, 1.0)).xyz;
`;

const GLSL_FRAGMENT_HEADER = `
float flameHash31(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float flameNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = flameHash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = flameHash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = flameHash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = flameHash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = flameHash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = flameHash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = flameHash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = flameHash31(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}
`;

const GLSL_FRAGMENT_SURFACE = `
float flSeed = v_instanceColor.r;
float flTemp = v_instanceColor.g;
float flTurbScale = max(v_instanceColor.b, 0.25);
float flBright = max(v_instanceColor.a, 0.05);
float flT = u_ext[0].x;
float flIntensity = u_ext[0].y;
float flTurb = u_ext[0].z * flTurbScale;
float flRise = u_ext[0].w;
float flCamDist = length(u_ext[2].xyz - extWorldPos);
float flLod = clamp((flCamDist - u_ext[2].w) / max(u_ext[3].x - u_ext[2].w, 0.001), 0.0, 1.0);
float flNight = u_ext[3].y;
float flShell = step(1.0, extUv.y);
float flH = clamp(extUv.y - flShell, 0.0, 1.0);
float flAng = extUv.x * 6.2831853;
vec3 flP = vec3(cos(flAng), sin(flAng), flH * 2.45 - flT * flRise * 1.2 + flSeed * 7.0);
float flW1 = flameNoise3(flP * vec3(1.35, 1.35, 1.05) + vec3(flSeed * 13.0, flT * 0.42, 0.0));
float flW2 = flameNoise3(flP * vec3(2.55, 2.55, 1.75) + vec3(5.1, -flT * 0.66, flSeed * 9.0));
float flWarp = flTurb * (0.9 - 0.35 * flLod);
vec3 flQ = vec3(
  flP.x + (flW1 - 0.5) * 0.95 * flWarp,
  flP.y + (flW2 - 0.5) * 0.95 * flWarp,
  flP.z + (flW1 - 0.5) * 0.55 * flWarp
);
float flO1 = flameNoise3(flQ * vec3(1.6, 1.6, 0.92) + vec3(flSeed * 5.0, flSeed * 2.0, 0.0));
float flO2 = flameNoise3(flQ * vec3(3.3, 3.3, 1.9) + vec3(flT * 0.9, flSeed * 11.0, 3.0));
float flO3 = flameNoise3(flQ * vec3(6.7, 6.7, 3.7) + vec3(-flT * 1.7, flSeed * 17.0, 7.0));
float flWt2 = 1.0 - smoothstep(0.1, 0.75, flLod);
float flWt3 = 1.0 - smoothstep(0.35, 0.95, flLod);
float flNoise = (flO1 * 0.56 + flO2 * 0.29 * flWt2 + flO3 * 0.15 * flWt3)
  / (0.56 + 0.29 * flWt2 + 0.15 * flWt3);
float flNdv = abs(dot(normalize(extNormal), normalize(extViewDir)));
float flEdge = smoothstep(0.0, 0.58, flNdv);
float flCoreZone = smoothstep(0.16, 0.92, flNdv);
float flCentral = mix(flEdge, flCoreZone, flShell);
float flLobe = flameNoise3(
  vec3(cos(flAng), sin(flAng), 0.37) * 2.15 + vec3(flSeed * 9.0, flT * 0.16, flSeed * 4.0)
);
float flThreshold = mix(0.34, 0.94, pow(flH, 0.82));
flThreshold += (0.5 - flLobe) * 0.52 * smoothstep(0.08, 0.9, flH);
flThreshold += flShell * 0.1 + (flTurbScale - 1.0) * 0.04;
float flRaw = flNoise + (1.0 - flH) * 0.2;
float flBody = smoothstep(flThreshold - 0.045, flThreshold + 0.085, flRaw);
flBody *= 1.0 - smoothstep(0.9, 1.0, flH);
float flMask = clamp(flBody * flCentral, 0.0, 1.0);
float flHeat = clamp(
  flBody * (0.14 + 0.86 * flNdv) * (1.0 - smoothstep(0.12, 0.96, flH) * 0.58)
  * (0.86 + 0.14 * flTemp),
  0.0, 1.0
);
flHeat = mix(flHeat, clamp(flHeat * 1.15 + 0.08, 0.0, 1.0), flShell);
vec3 flCol = mix(vec3(0.18, 0.01, 0.002), vec3(0.75, 0.09, 0.008), smoothstep(0.0, 0.22, flHeat));
flCol = mix(flCol, vec3(1.45, 0.38, 0.03), smoothstep(0.2, 0.46, flHeat));
flCol = mix(flCol, vec3(2.05, 1.05, 0.18), smoothstep(0.44, 0.7, flHeat));
flCol = mix(flCol, vec3(2.65, 1.95, 0.8), smoothstep(0.7, 0.95, flHeat));
float flRootBlue = (1.0 - flShell) * smoothstep(0.18, 0.0, flH)
  * (1.0 - smoothstep(0.25, 0.75, flBody)) * 0.45;
flCol = mix(flCol, vec3(0.08, 0.22, 0.85), flRootBlue);
flCol = mix(flCol, vec3(2.75, 2.1, 0.95), flShell * smoothstep(0.68, 0.94, flHeat) * 0.45);
float flPulse = 0.94 + 0.06 * sin(flT * 2.3 + flSeed * 6.2831);
float flGlow = flIntensity * flBright * (0.88 + 0.2 * flNight) * (0.9 + 0.1 * flTemp) * flPulse;
flGlow *= mix(1.0, 1.08, flShell);
extAlbedo = vec3(0.0);
extEmissive = flCol * (flMask * flGlow);
extAlpha = flMask;
`;

const WGSL_VERTEX_HEADER = '';

const WGSL_VERTEX_TRANSFORM = `
let flHv = clamp(extLocalPos.y, 0.0, 1.0);
let flTv = u_ext[0].x;
let flSeedv = fract(sin(dot(extModel[3].xz, vec2f(12.9898, 78.233))) * 43758.5453);
let flBend = flHv * flHv;
let flSwayX = sin(flTv * 1.45 + flSeedv * 6.283 + flHv * 2.4) * 0.62
            + sin(flTv * 3.10 + flSeedv * 11.7 - flHv * 3.8) * 0.25;
let flSwayZ = cos(flTv * 1.25 + flSeedv * 4.9 + flHv * 1.9) * 0.55
            + sin(flTv * 2.75 + flSeedv * 15.3 - flHv * 4.4) * 0.22;
let flX = extLocalPos.x + flSwayX * u_ext[1].x * flBend;
let flZ = extLocalPos.z + flSwayZ * u_ext[1].x * flBend;
let flTwist = sin(flTv * 0.9 + flSeedv * 9.1 + flHv * 2.6) * u_ext[1].y * flHv;
let flCt = cos(flTwist);
let flSt = sin(flTwist);
let flRx = flX * flCt - flZ * flSt;
let flRz = flX * flSt + flZ * flCt;
let flRadial = 1.0 + sin(flTv * 2.7 + flSeedv * 13.0 + flHv * 4.5) * u_ext[1].z * flHv;
let flY = extLocalPos.y * (1.0 + sin(flTv * 2.1 + flSeedv * 5.9 + flHv * 3.0) * u_ext[1].w * flHv);
extLocalPos = vec3f(flRx * flRadial, flY, flRz * flRadial);
extWorldPos = (extModel * vec4f(extLocalPos, 1.0)).xyz;
`;

const WGSL_FRAGMENT_HEADER = `
fn flameHash31(p0: vec3f) -> f32 {
  var p = fract(p0 * 0.1031);
  p = p + vec3f(dot(p, p.yzx + vec3f(33.33)));
  return fract((p.x + p.y) * p.z);
}
fn flameNoise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f0 = fract(p);
  let f = f0 * f0 * (3.0 - 2.0 * f0);
  let n000 = flameHash31(i + vec3f(0.0, 0.0, 0.0));
  let n100 = flameHash31(i + vec3f(1.0, 0.0, 0.0));
  let n010 = flameHash31(i + vec3f(0.0, 1.0, 0.0));
  let n110 = flameHash31(i + vec3f(1.0, 1.0, 0.0));
  let n001 = flameHash31(i + vec3f(0.0, 0.0, 1.0));
  let n101 = flameHash31(i + vec3f(1.0, 0.0, 1.0));
  let n011 = flameHash31(i + vec3f(0.0, 1.0, 1.0));
  let n111 = flameHash31(i + vec3f(1.0, 1.0, 1.0));
  let a0 = mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y);
  let a1 = mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y);
  return mix(a0, a1, f.z);
}
`;

const WGSL_FRAGMENT_SURFACE = `
let flSeed = input.tint.r;
let flTemp = input.tint.g;
let flTurbScale = max(input.tint.b, 0.25);
let flBright = max(input.tint.a, 0.05);
let flT = u_ext[0].x;
let flIntensity = u_ext[0].y;
let flTurb = u_ext[0].z * flTurbScale;
let flRise = u_ext[0].w;
let flCamDist = length(u_ext[2].xyz - extWorldPos);
let flLod = clamp((flCamDist - u_ext[2].w) / max(u_ext[3].x - u_ext[2].w, 0.001), 0.0, 1.0);
let flNight = u_ext[3].y;
let flShell = step(1.0, extUv.y);
let flH = clamp(extUv.y - flShell, 0.0, 1.0);
let flAng = extUv.x * 6.2831853;
let flP = vec3f(cos(flAng), sin(flAng), flH * 2.45 - flT * flRise * 1.2 + flSeed * 7.0);
let flW1 = flameNoise3(flP * vec3f(1.35, 1.35, 1.05) + vec3f(flSeed * 13.0, flT * 0.42, 0.0));
let flW2 = flameNoise3(flP * vec3f(2.55, 2.55, 1.75) + vec3f(5.1, -flT * 0.66, flSeed * 9.0));
let flWarp = flTurb * (0.9 - 0.35 * flLod);
let flQ = vec3f(
  flP.x + (flW1 - 0.5) * 0.95 * flWarp,
  flP.y + (flW2 - 0.5) * 0.95 * flWarp,
  flP.z + (flW1 - 0.5) * 0.55 * flWarp
);
let flO1 = flameNoise3(flQ * vec3f(1.6, 1.6, 0.92) + vec3f(flSeed * 5.0, flSeed * 2.0, 0.0));
let flO2 = flameNoise3(flQ * vec3f(3.3, 3.3, 1.9) + vec3f(flT * 0.9, flSeed * 11.0, 3.0));
let flO3 = flameNoise3(flQ * vec3f(6.7, 6.7, 3.7) + vec3f(-flT * 1.7, flSeed * 17.0, 7.0));
let flWt2 = 1.0 - smoothstep(0.1, 0.75, flLod);
let flWt3 = 1.0 - smoothstep(0.35, 0.95, flLod);
let flNoise = (flO1 * 0.56 + flO2 * 0.29 * flWt2 + flO3 * 0.15 * flWt3)
  / (0.56 + 0.29 * flWt2 + 0.15 * flWt3);
let flNdv = abs(dot(normalize(extNormal), normalize(extViewDir)));
let flEdge = smoothstep(0.0, 0.58, flNdv);
let flCoreZone = smoothstep(0.16, 0.92, flNdv);
let flCentral = mix(flEdge, flCoreZone, flShell);
let flLobe = flameNoise3(
  vec3f(cos(flAng), sin(flAng), 0.37) * 2.15 + vec3f(flSeed * 9.0, flT * 0.16, flSeed * 4.0)
);
var flThreshold = mix(0.34, 0.94, pow(flH, 0.82));
flThreshold += (0.5 - flLobe) * 0.52 * smoothstep(0.08, 0.9, flH);
flThreshold += flShell * 0.1 + (flTurbScale - 1.0) * 0.04;
let flRaw = flNoise + (1.0 - flH) * 0.2;
var flBody = smoothstep(flThreshold - 0.045, flThreshold + 0.085, flRaw);
flBody *= 1.0 - smoothstep(0.9, 1.0, flH);
let flMask = clamp(flBody * flCentral, 0.0, 1.0);
var flHeat = clamp(
  flBody * (0.14 + 0.86 * flNdv) * (1.0 - smoothstep(0.12, 0.96, flH) * 0.58)
  * (0.86 + 0.14 * flTemp),
  0.0, 1.0
);
flHeat = mix(flHeat, clamp(flHeat * 1.15 + 0.08, 0.0, 1.0), flShell);
var flCol = mix(vec3f(0.18, 0.01, 0.002), vec3f(0.75, 0.09, 0.008), smoothstep(0.0, 0.22, flHeat));
flCol = mix(flCol, vec3f(1.45, 0.38, 0.03), smoothstep(0.2, 0.46, flHeat));
flCol = mix(flCol, vec3f(2.05, 1.05, 0.18), smoothstep(0.44, 0.7, flHeat));
flCol = mix(flCol, vec3f(2.65, 1.95, 0.8), smoothstep(0.7, 0.95, flHeat));
let flRootBlue = (1.0 - flShell) * smoothstep(0.18, 0.0, flH)
  * (1.0 - smoothstep(0.25, 0.75, flBody)) * 0.45;
flCol = mix(flCol, vec3f(0.08, 0.22, 0.85), flRootBlue);
flCol = mix(flCol, vec3f(2.75, 2.1, 0.95), flShell * smoothstep(0.68, 0.94, flHeat) * 0.45);
let flPulse = 0.94 + 0.06 * sin(flT * 2.3 + flSeed * 6.2831);
var flGlow = flIntensity * flBright * (0.88 + 0.2 * flNight) * (0.9 + 0.1 * flTemp) * flPulse;
flGlow *= mix(1.0, 1.08, flShell);
extAlbedo = vec3f(0.0);
extEmissive = flCol * (flMask * flGlow);
extAlpha = flMask;
`;

export function createFlameShaderExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'seven-world.flame-body',
    affectsShadow: false,
    glsl: {
      vertexHeader: GLSL_VERTEX_HEADER,
      vertexTransform: GLSL_VERTEX_TRANSFORM,
      fragmentHeader: GLSL_FRAGMENT_HEADER,
      fragmentSurface: GLSL_FRAGMENT_SURFACE,
    },
    wgsl: {
      vertexHeader: WGSL_VERTEX_HEADER,
      vertexTransform: WGSL_VERTEX_TRANSFORM,
      fragmentHeader: WGSL_FRAGMENT_HEADER,
      fragmentSurface: WGSL_FRAGMENT_SURFACE,
    },
  });
}

/**
 * Write the 8×vec4 extension uniform block shared by all flame instances.
 * Layout: `[0]` time/intensity/turbulence/riseSpeed, `[1]` sway/twist/radial/vertical,
 * `[2]` cameraPos.xyz/lodNear, `[3]` lodFar/nightBoost/spare/spare.
 */
export function writeFlameShaderUniforms(
  uniforms: Float32Array,
  timeSec: number,
  intensity: number,
  turbulence: number,
  riseSpeed: number,
  cameraX: number,
  cameraY: number,
  cameraZ: number,
  lodNear: number,
  lodFar: number,
  nightBoost: number,
): void {
  uniforms[0] = timeSec;
  uniforms[1] = intensity;
  uniforms[2] = turbulence;
  uniforms[3] = riseSpeed;
  uniforms[4] = 0.2;
  uniforms[5] = 0.2;
  uniforms[6] = 0.07;
  uniforms[7] = 0.09;
  uniforms[8] = cameraX;
  uniforms[9] = cameraY;
  uniforms[10] = cameraZ;
  uniforms[11] = lodNear;
  uniforms[12] = lodFar;
  uniforms[13] = nightBoost;
  uniforms[14] = 0;
  uniforms[15] = 0;
}
