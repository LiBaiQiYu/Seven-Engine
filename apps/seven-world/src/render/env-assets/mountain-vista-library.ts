import { MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from '@ure/geometry';
import { clamp } from '@ure/math';
import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

export type MountainArchetype =
  'fault-escarpment' | 'twin-peak' | 'terraced-mesa' | 'hogback-ridge' | 'horizon-range';

export interface SculptedMountainParams {
  readonly radiusBottom: number;
  readonly radiusTop: number;
  readonly height: number;
  readonly seed: number;
  readonly isDire: boolean;
  readonly detail: 'near' | 'mid' | 'far';
}

export interface MountainAtmoUniformOptions {
  readonly fogColorR: number;
  readonly fogColorG: number;
  readonly fogColorB: number;
  readonly heightFogDensity: number;
  readonly heightFogBaseY: number;
  readonly heightFogTopY: number;
  readonly distFogStart: number;
  readonly distFogEnd: number;
  readonly cameraX: number;
  readonly cameraY: number;
  readonly cameraZ: number;
  readonly maxAerialMix: number;
  readonly mossR: number;
  readonly mossG: number;
  readonly mossB: number;
  readonly slopeMossStrength: number;
  readonly lavaStrength?: number | undefined;
  readonly lavaTime?: number | undefined;
  readonly lavaDistNear?: number | undefined;
  readonly lavaDistFar?: number | undefined;
}

/**
 * Non-cylindrical sculpted geological massif archetypes:
 * - Elliptical directional elongation, sharp arête ridge spines, bifurcated twin summits,
 *   stepped fault terraces, steep escarpments, sweeping multi-summit horizon ranges.
 * - Slope-aware projected UVs eliminate cylindrical seam/zebra wrapping completely.
 */
export function buildSculptedMountainPrimitive(
  archetype: MountainArchetype,
  params: SculptedMountainParams,
): MeshPrimitive {
  const { radiusBottom, radiusTop, height, seed, isDire, detail } = params;
  const radialSegs = detail === 'near' ? 20 : detail === 'mid' ? 16 : 14;
  const heightSegs = detail === 'near' ? 10 : detail === 'mid' ? 8 : 6;
  const cols = radialSegs + 1;
  const rows = heightSegs + 1;
  const ringVertCount = cols * rows;
  const totalVerts = ringVertCount + 1;

  const pos = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const nor = new Float32Array(totalVerts * 3);
  const idx: number[] = [];

  const p1 = seed * 1.73 + 0.4;
  const p2 = seed * 3.17 + 1.1;
  const p3 = seed * 5.03 - 0.7;

  // Directional elliptical elongation (zero circular rings!)
  let aspectX = 1.45;
  let aspectZ = 0.86;
  if (archetype === 'hogback-ridge') {
    aspectX = 1.95;
    aspectZ = 0.72;
  } else if (archetype === 'horizon-range') {
    aspectX = 2.15;
    aspectZ = 0.68;
  } else if (archetype === 'fault-escarpment') {
    aspectX = 1.52;
    aspectZ = 0.84;
  } else if (archetype === 'twin-peak') {
    aspectX = 1.68;
    aspectZ = 0.92;
  } else {
    aspectX = 1.38;
    aspectZ = 1.05;
  }

  const uvCos = Math.cos(p1 * 0.7 + 0.4);
  const uvSin = Math.sin(p1 * 0.7 + 0.4);
  const uvOffU = (seed * 0.37) % 1;
  const uvOffV = (seed * 0.59) % 1;
  const uvScale = detail === 'far' ? 0.014 : detail === 'mid' ? 0.022 : 0.032;

  for (let iy = 0; iy <= heightSegs; iy++) {
    const t = iy / heightSegs;
    const baseLocalY = (t - 0.5) * height;
    const taper =
      archetype === 'terraced-mesa'
        ? radiusBottom + (radiusTop * 1.35 - radiusBottom) * Math.pow(t, 1.35)
        : radiusBottom + (radiusTop - radiusBottom) * Math.pow(t, 0.84);
    const screeApron =
      Math.pow(Math.max(0, 1 - t * 2.1), 2) * radiusBottom * (isDire ? 0.56 : 0.48);

    for (let ix = 0; ix <= radialSegs; ix++) {
      const theta = (ix / radialSegs) * Math.PI * 2;
      const seamTheta = ix === radialSegs ? 0 : theta;
      const cx = Math.cos(seamTheta);
      const sx = Math.sin(seamTheta);

      // Sharp arête ridge spines: 1 - |sin| yields crisp natural mountain spurs
      const areteA = 1 - Math.abs(Math.sin(seamTheta * (isDire ? 3.5 : 2.5) + p1 + t * 0.72));
      const areteB = 1 - Math.abs(Math.cos(seamTheta * (isDire ? 6 : 5) - p2 - t * 0.95));
      let ridgeMod = 0.72 + areteA * (isDire ? 0.42 : 0.34) + areteB * (isDire ? 0.22 : 0.16);

      let yWarp = 0;
      let shiftX = 0;
      let shiftZ = 0;

      if (archetype === 'fault-escarpment') {
        // Steep sheer front scarp vs sloped backslope
        const scarp = cx > 0 ? 0.66 + 0.34 * (1 - t * 0.35) : 1.0 + 0.36 * (1 - t);
        ridgeMod *= scarp;
        shiftX = -t * radiusBottom * 0.22;
        yWarp = Math.sin(seamTheta * 2 + p2) * height * 0.05 * t;
      } else if (archetype === 'twin-peak') {
        // Bifurcated twin summit lobes along elongated X axis
        const twin = Math.abs(cx);
        ridgeMod *= 0.82 + twin * 0.32;
        yWarp = (twin * 0.16 - 0.06 + 0.06 * Math.sin(seamTheta + p3)) * height * Math.pow(t, 1.4);
      } else if (archetype === 'terraced-mesa') {
        // Asymmetric stepped geological fault benches
        const step = Math.floor(t * 4.2 + Math.sin(seamTheta * 2 + p1) * 0.45);
        const stepFrac = t * 4.2 - step;
        const ledgePull = stepFrac < 0.28 ? 0.14 : 0;
        ridgeMod *= 0.88 + (areteA - 0.5) * 0.24 + ledgePull;
        yWarp = Math.sin(seamTheta * 3 + p2) * height * 0.025 * t;
      } else if (archetype === 'hogback-ridge') {
        // Tilted sharp spine running obliquely along massif axis
        const spine = Math.pow(Math.max(0, 1 - Math.abs(sx)), 1.4);
        ridgeMod *= 0.72 + spine * 0.44;
        shiftZ = Math.sin(t * 1.4 + p1) * radiusBottom * 0.14;
        yWarp = (spine - 0.4) * height * 0.11 * t;
      } else {
        // Sweeping multi-summit curtain horizon range
        const wave = Math.sin(cx * 3.1 + p1) * 0.5 + 0.5;
        const saddle = Math.cos(cx * 5.2 - p2) * 0.28;
        ridgeMod *= 0.82 + wave * 0.28 + Math.abs(sx) * 0.08;
        yWarp = (wave * 0.16 + saddle * 0.08) * height * Math.pow(t, 1.15);
      }

      // Oblique fault displacement breaks horizontal shelf repetition
      const obliqueShelf =
        Math.sin((t * 4.6 + cx * 0.9 + sx * 0.65) * Math.PI + p3) * 0.06 * (1 - t * 0.25);
      const r = Math.max(0.5, (taper + screeApron) * ridgeMod * (1 + obliqueShelf));

      const px = cx * r * aspectX + shiftX;
      const pz = sx * r * aspectZ + shiftZ;
      const py = baseLocalY + yWarp;

      const vIdx = iy * cols + ix;
      pos[vIdx * 3] = px;
      pos[vIdx * 3 + 1] = py;
      pos[vIdx * 3 + 2] = pz;

      // Slope-aware planar/triplanar-like projection (zero wrap seam!)
      const projX = px * uvCos + pz * uvSin;
      const projZ = -px * uvSin + pz * uvCos;
      const horizU = Math.abs(cx) > Math.abs(sx) ? projZ : projX;
      uv[vIdx * 2] = horizU * uvScale + uvOffU;
      uv[vIdx * 2 + 1] = (py + height * 0.5 + projZ * 0.18 + projX * 0.28) * uvScale + uvOffV;
    }
  }

  // Asymmetric summit apex closing cap
  const apexIdx = ringVertCount;
  const apexX =
    archetype === 'twin-peak'
      ? radiusTop * 0.42 * (Math.sin(p1) >= 0 ? 1 : -1)
      : Math.cos(p1) * radiusTop * 0.24;
  const apexZ = Math.sin(p2) * radiusTop * 0.18;
  const apexY =
    height * 0.5 +
    (archetype === 'terraced-mesa' ? height * 0.015 : clamp(height * 0.095, 2.8, 19.0));
  pos[apexIdx * 3] = apexX;
  pos[apexIdx * 3 + 1] = apexY;
  pos[apexIdx * 3 + 2] = apexZ;
  uv[apexIdx * 2] = (apexX * uvCos + apexZ * uvSin) * uvScale + uvOffU;
  uv[apexIdx * 2 + 1] = (apexY + height * 0.5) * uvScale + uvOffV;

  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const topRow = heightSegs * cols;
  for (let ix = 0; ix < radialSegs; ix++) {
    idx.push(topRow + ix, apexIdx, topRow + ix + 1);
  }

  // Accumulate area-weighted outward vertex normals
  for (let i = 0; i < idx.length; i += 3) {
    const i0 = (idx[i] ?? 0) * 3;
    const i1 = (idx[i + 1] ?? 0) * 3;
    const i2 = (idx[i + 2] ?? 0) * 3;
    const ax = (pos[i1] ?? 0) - (pos[i0] ?? 0);
    const ay = (pos[i1 + 1] ?? 0) - (pos[i0 + 1] ?? 0);
    const az = (pos[i1 + 2] ?? 0) - (pos[i0 + 2] ?? 0);
    const bx = (pos[i2] ?? 0) - (pos[i0] ?? 0);
    const by = (pos[i2 + 1] ?? 0) - (pos[i0 + 1] ?? 0);
    const bz = (pos[i2 + 2] ?? 0) - (pos[i0 + 2] ?? 0);
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    for (const k of [i0, i1, i2]) {
      nor[k] = (nor[k] ?? 0) + nx;
      nor[k + 1] = (nor[k + 1] ?? 0) + ny;
      nor[k + 2] = (nor[k + 2] ?? 0) + nz;
    }
  }
  for (let i = 0; i < totalVerts; i++) {
    const k = i * 3;
    const nx = nor[k] ?? 0;
    const ny = nor[k + 1] ?? 1;
    const nz = nor[k + 2] ?? 0;
    const len = Math.hypot(nx, ny, nz) || 1;
    nor[k] = nx / len;
    nor[k + 1] = ny / len;
    nor[k + 2] = nz / len;
  }

  return new MeshPrimitive({
    id: `sw.vista.massif.${archetype}.${seed.toFixed(2)}`,
    vertices: createInterleavedVertexBuffer(pos, nor, uv),
    indices: createIndexArray(idx, totalVerts),
  });
}

const MOUNTAIN_ATMO_GLSL_HEADER = `
float swMtn_hash(vec2 p) {
  vec2 q = fract(p * vec2(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}
float swMtn_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = swMtn_hash(i);
  float b = swMtn_hash(i + vec2(1.0, 0.0));
  float c = swMtn_hash(i + vec2(0.0, 1.0));
  float d = swMtn_hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

const MOUNTAIN_ATMO_GLSL_SURFACE = `
float swMtn_macro = swMtn_noise(extWorldPos.xz * 0.022);
float swMtn_mid = swMtn_noise(extWorldPos.xz * 0.065 + vec2(extWorldPos.y * 0.03, -extWorldPos.y * 0.02));
float swMtn_var = swMtn_macro * 0.65 + swMtn_mid * 0.35;
extAlbedo *= mix(vec3(0.84, 0.87, 0.92), vec3(1.12, 1.08, 1.02), swMtn_var);

float swMtn_up = smoothstep(0.48, 0.84, extNormal.y);
float swMtn_elev = smoothstep(-32.0, 2.0, extWorldPos.y);
float swMtn_moss = clamp(swMtn_up * swMtn_elev * (0.45 + swMtn_mid * 0.75) * u_ext[3].w, 0.0, 0.85);
extAlbedo = mix(extAlbedo, u_ext[3].rgb * (0.85 + swMtn_mid * 0.3), swMtn_moss);
extRoughness = clamp(mix(extRoughness, 0.95, swMtn_moss * 0.7), 0.76, 0.98);

float swMtn_hT = 1.0 - smoothstep(u_ext[1].x, u_ext[1].y, extWorldPos.y);
float swMtn_hFog = clamp(1.0 - exp(-swMtn_hT * swMtn_hT * u_ext[0].w), 0.0, 0.92);
float swMtn_dist = length(extWorldPos - u_ext[2].xyz);
float swMtn_dT = smoothstep(u_ext[1].z, u_ext[1].w, swMtn_dist);
float swMtn_atmo = clamp(max(swMtn_hFog, swMtn_dT * u_ext[2].w), 0.0, 0.94);

extAlbedo = mix(extAlbedo, u_ext[0].rgb, swMtn_atmo * 0.78);
extNormal = normalize(mix(extNormal, vec3(0.0, 1.0, 0.0), swMtn_atmo * 0.36));

if (u_ext[4].x > 0.01) {
  vec2 swMtn_lp = extWorldPos.xz * 0.135 + vec2(extWorldPos.y * 0.088, -extWorldPos.y * 0.072);
  float swMtn_w = swMtn_noise(swMtn_lp * 0.62 + vec2(3.1, 7.4));
  float swMtn_wVar = 0.6 + 0.8 * swMtn_noise(swMtn_lp * 0.28 + vec2(11.3, -4.7));
  float swMtn_crkA = abs(swMtn_noise(swMtn_lp + vec2(swMtn_w * 0.9, -swMtn_w * 0.7)) - 0.5);
  vec2 swMtn_lp2 = vec2(swMtn_lp.x * 0.72 - swMtn_lp.y * 0.69, swMtn_lp.x * 0.69 + swMtn_lp.y * 0.72) * 1.45 + vec2(5.3, -2.7);
  float swMtn_crkB = abs(swMtn_noise(swMtn_lp2 + vec2(-swMtn_w * 0.6, swMtn_w * 0.8)) - 0.5);
  float swMtn_crk = min(swMtn_crkA, swMtn_crkB);
  float swMtn_slp = smoothstep(0.08, 0.48, 1.0 - extNormal.y);
  float swMtn_elv = smoothstep(-62.0, -38.0, extWorldPos.y) * (1.0 - smoothstep(-10.0, 0.0, extWorldPos.y));
  float swMtn_pocket = smoothstep(0.42, 0.72, swMtn_macro);
  float swMtn_occ = smoothstep(0.32, 0.68, swMtn_mid);
  float swMtn_maskBase = swMtn_slp * swMtn_elv * swMtn_pocket * swMtn_occ;
  float swMtn_shell = (1.0 - smoothstep(0.022 * swMtn_wVar, 0.068 * swMtn_wVar, swMtn_crk)) * swMtn_maskBase;
  extAlbedo *= (1.0 - swMtn_shell * 0.6);
  float swMtn_lDist = 1.0 - smoothstep(u_ext[4].z, u_ext[4].w, swMtn_dist) * 0.74;
  float swMtn_pulse = 0.9 + 0.1 * sin(u_ext[4].y * 1.35 + extWorldPos.x * 0.045 - extWorldPos.y * 0.03);
  float swMtn_vis = u_ext[4].x * swMtn_lDist * (1.0 - swMtn_atmo * 0.84) * swMtn_pulse;
  float swMtn_bounce = (1.0 - smoothstep(0.025 * swMtn_wVar, 0.14 * swMtn_wVar, swMtn_crk)) * swMtn_maskBase;
  float swMtn_margin = (1.0 - smoothstep(0.008 * swMtn_wVar, 0.028 * swMtn_wVar, swMtn_crk)) * swMtn_maskBase;
  float swMtn_core = (1.0 - smoothstep(0.002 * swMtn_wVar, 0.011 * swMtn_wVar, swMtn_crk)) * swMtn_maskBase;
  extAlbedo += vec3(0.42, 0.11, 0.03) * swMtn_bounce * swMtn_vis * 0.65;
  extAlbedo += mix(vec3(1.15, 0.22, 0.04), vec3(1.85, 0.72, 0.14), swMtn_core) * swMtn_margin * swMtn_vis;
}
`;

const MOUNTAIN_ATMO_WGSL_HEADER = `
fn swMtn_hash(p: vec2f) -> f32 {
  var q = fract(p * vec2f(123.34, 456.21));
  q = q + dot(q, q + 45.32);
  return fract(q.x * q.y);
}
fn swMtn_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = swMtn_hash(i);
  let b = swMtn_hash(i + vec2f(1.0, 0.0));
  let c = swMtn_hash(i + vec2f(0.0, 1.0));
  let d = swMtn_hash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

const MOUNTAIN_ATMO_WGSL_SURFACE = `
let swMtn_macro = swMtn_noise(extWorldPos.xz * 0.022);
let swMtn_mid = swMtn_noise(extWorldPos.xz * 0.065 + vec2f(extWorldPos.y * 0.03, -extWorldPos.y * 0.02));
let swMtn_var = swMtn_macro * 0.65 + swMtn_mid * 0.35;
extAlbedo = extAlbedo * mix(vec3f(0.84, 0.87, 0.92), vec3f(1.12, 1.08, 1.02), swMtn_var);

let swMtn_up = smoothstep(0.48, 0.84, extNormal.y);
let swMtn_elev = smoothstep(-32.0, 2.0, extWorldPos.y);
let swMtn_moss = clamp(swMtn_up * swMtn_elev * (0.45 + swMtn_mid * 0.75) * u_ext[3].w, 0.0, 0.85);
extAlbedo = mix(extAlbedo, u_ext[3].xyz * (0.85 + swMtn_mid * 0.3), swMtn_moss);
extRoughness = clamp(mix(extRoughness, 0.95, swMtn_moss * 0.7), 0.76, 0.98);

let swMtn_hT = 1.0 - smoothstep(u_ext[1].x, u_ext[1].y, extWorldPos.y);
let swMtn_hFog = clamp(1.0 - exp(-swMtn_hT * swMtn_hT * u_ext[0].w), 0.0, 0.92);
let swMtn_dist = length(extWorldPos - u_ext[2].xyz);
let swMtn_dT = smoothstep(u_ext[1].z, u_ext[1].w, swMtn_dist);
let swMtn_atmo = clamp(max(swMtn_hFog, swMtn_dT * u_ext[2].w), 0.0, 0.94);

extAlbedo = mix(extAlbedo, u_ext[0].xyz, swMtn_atmo * 0.78);
extNormal = normalize(mix(extNormal, vec3f(0.0, 1.0, 0.0), swMtn_atmo * 0.36));

if (u_ext[4].x > 0.01) {
  let swMtn_lp = extWorldPos.xz * 0.135 + vec2f(extWorldPos.y * 0.088, -extWorldPos.y * 0.072);
  let swMtn_w = swMtn_noise(swMtn_lp * 0.62 + vec2f(3.1, 7.4));
  let swMtn_wVar = 0.6 + 0.8 * swMtn_noise(swMtn_lp * 0.28 + vec2f(11.3, -4.7));
  let swMtn_crkA = abs(swMtn_noise(swMtn_lp + vec2f(swMtn_w * 0.9, -swMtn_w * 0.7)) - 0.5);
  let swMtn_lp2 = vec2f(swMtn_lp.x * 0.72 - swMtn_lp.y * 0.69, swMtn_lp.x * 0.69 + swMtn_lp.y * 0.72) * 1.45 + vec2f(5.3, -2.7);
  let swMtn_crkB = abs(swMtn_noise(swMtn_lp2 + vec2f(-swMtn_w * 0.6, swMtn_w * 0.8)) - 0.5);
  let swMtn_crk = min(swMtn_crkA, swMtn_crkB);
  let swMtn_slp = smoothstep(0.08, 0.48, 1.0 - extNormal.y);
  let swMtn_elv = smoothstep(-62.0, -38.0, extWorldPos.y) * (1.0 - smoothstep(-10.0, 0.0, extWorldPos.y));
  let swMtn_pocket = smoothstep(0.42, 0.72, swMtn_macro);
  let swMtn_occ = smoothstep(0.32, 0.68, swMtn_mid);
  let swMtn_maskBase = swMtn_slp * swMtn_elv * swMtn_pocket * swMtn_occ;
  let swMtn_shell = (1.0 - smoothstep(0.022 * swMtn_wVar, 0.068 * swMtn_wVar, swMtn_crk)) * swMtn_maskBase;
  extAlbedo = extAlbedo * (1.0 - swMtn_shell * 0.6);
  let swMtn_lDist = 1.0 - smoothstep(u_ext[4].z, u_ext[4].w, swMtn_dist) * 0.74;
  let swMtn_pulse = 0.9 + 0.1 * sin(u_ext[4].y * 1.35 + extWorldPos.x * 0.045 - extWorldPos.y * 0.03);
  let swMtn_vis = u_ext[4].x * swMtn_lDist * (1.0 - swMtn_atmo * 0.84) * swMtn_pulse;
  let swMtn_bounce = (1.0 - smoothstep(0.025 * swMtn_wVar, 0.14 * swMtn_wVar, swMtn_crk)) * swMtn_maskBase;
  let swMtn_margin = (1.0 - smoothstep(0.008 * swMtn_wVar, 0.028 * swMtn_wVar, swMtn_crk)) * swMtn_maskBase;
  let swMtn_core = (1.0 - smoothstep(0.002 * swMtn_wVar, 0.011 * swMtn_wVar, swMtn_crk)) * swMtn_maskBase;
  extAlbedo = extAlbedo + vec3f(0.42, 0.11, 0.03) * swMtn_bounce * swMtn_vis * 0.65;
  extAlbedo = extAlbedo + mix(vec3f(1.15, 0.22, 0.04), vec3f(1.85, 0.72, 0.14), swMtn_core) * swMtn_margin * swMtn_vis;
}
`;

/**
 * Dual-backend (`GLSL ES 3.00` + `WGSL`) mountain mineral breakup, slope moss,
 * exponential height fog, and distance aerial perspective extension.
 * Only mutates `extAlbedo`, `extRoughness`, and `extNormal` (never `extEmissive`).
 */
export function createMountainAtmoExtension(
  id: string,
  tier: 'near' | 'mid' | 'far',
): MaterialShaderExtension {
  const ext = createShaderExtension({
    id,
    affectsShadow: false,
    glsl: {
      fragmentHeader: MOUNTAIN_ATMO_GLSL_HEADER,
      fragmentSurface: MOUNTAIN_ATMO_GLSL_SURFACE,
    },
    wgsl: {
      fragmentHeader: MOUNTAIN_ATMO_WGSL_HEADER,
      fragmentSurface: MOUNTAIN_ATMO_WGSL_SURFACE,
    },
  });

  const density = tier === 'near' ? 1.85 : tier === 'mid' ? 2.45 : 3.2;
  const topY = tier === 'near' ? -10 : tier === 'mid' ? 6 : 38;
  const dStart = tier === 'near' ? 160 : tier === 'mid' ? 120 : 140;
  const dEnd = tier === 'near' ? 420 : tier === 'mid' ? 460 : 540;
  const maxMix = tier === 'near' ? 0.34 : tier === 'mid' ? 0.62 : 0.86;
  const moss = tier === 'near' ? 0.68 : tier === 'mid' ? 0.42 : 0.08;

  updateMountainAtmoUniforms(ext, {
    fogColorR: 0.32,
    fogColorG: 0.44,
    fogColorB: 0.56,
    heightFogDensity: density,
    heightFogBaseY: -66,
    heightFogTopY: topY,
    distFogStart: dStart,
    distFogEnd: dEnd,
    cameraX: -110,
    cameraY: 32,
    cameraZ: 32,
    maxAerialMix: maxMix,
    mossR: 0.06,
    mossG: 0.1,
    mossB: 0.04,
    slopeMossStrength: moss,
  });
  return ext;
}

export function updateMountainAtmoUniforms(
  ext: MaterialShaderExtension,
  opts: MountainAtmoUniformOptions,
): void {
  const u = ext.uniforms;
  u[0] = opts.fogColorR;
  u[1] = opts.fogColorG;
  u[2] = opts.fogColorB;
  u[3] = opts.heightFogDensity;
  u[4] = opts.heightFogBaseY;
  u[5] = opts.heightFogTopY;
  u[6] = opts.distFogStart;
  u[7] = opts.distFogEnd;
  u[8] = opts.cameraX;
  u[9] = opts.cameraY;
  u[10] = opts.cameraZ;
  u[11] = opts.maxAerialMix;
  u[12] = opts.mossR;
  u[13] = opts.mossG;
  u[14] = opts.mossB;
  u[15] = opts.slopeMossStrength;
  u[16] = opts.lavaStrength ?? 0;
  u[17] = opts.lavaTime ?? 0;
  u[18] = opts.lavaDistNear ?? 95;
  u[19] = opts.lavaDistFar ?? 320;
}
