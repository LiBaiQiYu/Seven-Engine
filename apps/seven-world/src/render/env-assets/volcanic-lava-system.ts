import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
  mergeMeshes,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, SeededRandom } from '@ure/math';
import {
  Material,
  createShaderExtension,
  type ForwardRenderer,
  type MaterialShaderExtension,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';
import { createMountainAtmoExtension, updateMountainAtmoUniforms } from './mountain-vista-library';

export interface VolcanicVfxAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly kind: 'ember' | 'smoke' | 'heat';
}

export interface VolcanicLavaStats {
  readonly flowCount: number;
  readonly crustPartCount: number;
  readonly vfxAnchorCount: number;
}

interface Vec3Pt {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface LavaChannelDef {
  readonly id: string;
  readonly points: readonly Vec3Pt[];
  readonly widths: readonly number[];
  readonly cragScale: number;
  readonly rockCapIndices?: readonly number[] | undefined;
}

const VOLCANIC_LAVA_GLSL_HEADER = `
float swLava_hash(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  q += dot(q, q + 41.3);
  return fract(q.x * q.y);
}
float swLava_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(swLava_hash(i), swLava_hash(i + vec2(1.0, 0.0)), u.x),
    mix(swLava_hash(i + vec2(0.0, 1.0)), swLava_hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
`;

const VOLCANIC_LAVA_GLSL_SURFACE = `
float swLava_t = u_ext[0].x;
float swLava_scroll = extUv.y * 1.15 - swLava_t * 0.22;
float swLava_nA = swLava_noise(vec2(extUv.x * 3.8, swLava_scroll * 2.4));
float swLava_nB = swLava_noise(vec2(extUv.x * 8.4 + swLava_nA * 1.1, swLava_scroll * 4.8 - 1.9));
float swLava_center = abs(extUv.x - 0.5) * 2.0;
float swLava_edgeW = clamp(swLava_center + (swLava_nA - 0.5) * 0.42, 0.0, 1.0);
float swLava_raft = smoothstep(0.5, 0.76, swLava_nA * 0.62 + swLava_nB * 0.38) * smoothstep(0.12, 0.58, swLava_center);
float swLava_heat = clamp((1.0 - smoothstep(0.1, 0.9, swLava_edgeW)) * (1.0 - swLava_raft * 0.92), 0.0, 1.0);
swLava_heat *= (0.88 + 0.12 * sin(swLava_t * 1.65 + extUv.y * 4.2));

vec3 swLava_crust = vec3(0.025, 0.022, 0.026);
vec3 swLava_crimson = vec3(0.36, 0.048, 0.015);
vec3 swLava_orange = vec3(1.05, 0.22, 0.038);
vec3 swLava_core = vec3(1.68, 0.64, 0.12);

vec3 swLava_col = mix(swLava_crust, swLava_crimson, smoothstep(0.08, 0.34, swLava_heat));
swLava_col = mix(swLava_col, swLava_orange, smoothstep(0.34, 0.68, swLava_heat));
swLava_col = mix(swLava_col, swLava_core, smoothstep(0.72, 0.98, swLava_heat));

float swLava_dist = length(extWorldPos - u_ext[2].xyz);
float swLava_dFade = 1.0 - smoothstep(u_ext[0].z, u_ext[0].w, swLava_dist) * 0.66;
float swLava_hT = 1.0 - smoothstep(-66.0, u_ext[2].w, extWorldPos.y);
float swLava_hFog = clamp(1.0 - exp(-swLava_hT * swLava_hT * u_ext[1].w), 0.0, 0.88);

extAlbedo = mix(swLava_col * u_ext[0].y * swLava_dFade, u_ext[1].rgb, swLava_hFog * 0.9);
`;

const VOLCANIC_LAVA_WGSL_HEADER = `
fn swLava_hash(p: vec2f) -> f32 {
  var q = fract(p * vec2f(127.1, 311.7));
  q = q + dot(q, q + 41.3);
  return fract(q.x * q.y);
}
fn swLava_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(swLava_hash(i), swLava_hash(i + vec2f(1.0, 0.0)), u.x),
    mix(swLava_hash(i + vec2f(0.0, 1.0)), swLava_hash(i + vec2f(1.0, 1.0)), u.x),
    u.y
  );
}
`;

const VOLCANIC_LAVA_WGSL_SURFACE = `
let swLava_t = u_ext[0].x;
let swLava_scroll = extUv.y * 1.15 - swLava_t * 0.22;
let swLava_nA = swLava_noise(vec2f(extUv.x * 3.8, swLava_scroll * 2.4));
let swLava_nB = swLava_noise(vec2f(extUv.x * 8.4 + swLava_nA * 1.1, swLava_scroll * 4.8 - 1.9));
let swLava_center = abs(extUv.x - 0.5) * 2.0;
let swLava_edgeW = clamp(swLava_center + (swLava_nA - 0.5) * 0.42, 0.0, 1.0);
let swLava_raft = smoothstep(0.5, 0.76, swLava_nA * 0.62 + swLava_nB * 0.38) * smoothstep(0.12, 0.58, swLava_center);
var swLava_heat = clamp((1.0 - smoothstep(0.1, 0.9, swLava_edgeW)) * (1.0 - swLava_raft * 0.92), 0.0, 1.0);
swLava_heat = swLava_heat * (0.88 + 0.12 * sin(swLava_t * 1.65 + extUv.y * 4.2));

let swLava_crust = vec3f(0.025, 0.022, 0.026);
let swLava_crimson = vec3f(0.36, 0.048, 0.015);
let swLava_orange = vec3f(1.05, 0.22, 0.038);
let swLava_core = vec3f(1.68, 0.64, 0.12);

var swLava_col = mix(swLava_crust, swLava_crimson, smoothstep(0.08, 0.34, swLava_heat));
swLava_col = mix(swLava_col, swLava_orange, smoothstep(0.34, 0.68, swLava_heat));
swLava_col = mix(swLava_col, swLava_core, smoothstep(0.72, 0.98, swLava_heat));

let swLava_dist = length(extWorldPos - u_ext[2].xyz);
let swLava_dFade = 1.0 - smoothstep(u_ext[0].z, u_ext[0].w, swLava_dist) * 0.66;
let swLava_hT = 1.0 - smoothstep(-66.0, u_ext[2].w, extWorldPos.y);
let swLava_hFog = clamp(1.0 - exp(-swLava_hT * swLava_hT * u_ext[1].w), 0.0, 0.88);

extAlbedo = mix(swLava_col * u_ext[0].y * swLava_dFade, u_ext[1].xyz, swLava_hFog * 0.9);
`;

export function createVolcanicLavaFlowExtension(): MaterialShaderExtension {
  const ext = createShaderExtension({
    id: 'sw.ext.volcanicLavaFlow',
    affectsShadow: false,
    glsl: {
      fragmentHeader: VOLCANIC_LAVA_GLSL_HEADER,
      fragmentSurface: VOLCANIC_LAVA_GLSL_SURFACE,
    },
    wgsl: {
      fragmentHeader: VOLCANIC_LAVA_WGSL_HEADER,
      fragmentSurface: VOLCANIC_LAVA_WGSL_SURFACE,
    },
  });
  ext.uniforms[0] = 0;
  ext.uniforms[1] = 0.92;
  ext.uniforms[2] = 70;
  ext.uniforms[3] = 280;
  ext.uniforms[4] = 0.16;
  ext.uniforms[5] = 0.15;
  ext.uniforms[6] = 0.23;
  ext.uniforms[7] = 1.85;
  ext.uniforms[8] = -20;
  ext.uniforms[9] = 32;
  ext.uniforms[10] = 32;
  ext.uniforms[11] = -8;
  return ext;
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

/**
 * Sinuous branching volcanic magma gullies recessed directly into the actual flanks of the Dire
 * mid-tier mountains (`mid_n_c2`, `mid_n_e1`, `mid_n_e2`, `mid_s_c2`, `mid_s_e1`, `mid_s_e2`,
 * plus distant NW gorge shoulder), framed by grounded basalt buttress ribs rooted deep below the mist.
 */
const LAVA_CHANNELS: readonly LavaChannelDef[] = [
  // 1. Dire north-central volcanic massif flank (`mid_n_c2`: x=24, z=-52, rTop=7.5, rBot=19)
  {
    id: 'dire_nc2_main',
    points: [
      { x: 24.8, y: -18, z: -47.2 },
      { x: 22.8, y: -24, z: -46.4 },
      { x: 24.0, y: -30.5, z: -45.5 },
      { x: 21.4, y: -37.5, z: -44.6 },
      { x: 19.6, y: -44.5, z: -43.9 },
      { x: 20.6, y: -51.5, z: -43.2 },
      { x: 18.4, y: -59, z: -42.5 },
    ],
    widths: [0.65, 1.15, 1.65, 1.1, 1.9, 1.5, 2.2],
    cragScale: 0.92,
    rockCapIndices: [1, 4],
  },
  {
    id: 'dire_nc2_fork',
    points: [
      { x: 24.0, y: -30.5, z: -45.5 },
      { x: 26.4, y: -36.5, z: -44.8 },
      { x: 28.0, y: -43, z: -44.1 },
      { x: 29.6, y: -50, z: -43.4 },
      { x: 28.6, y: -57, z: -42.8 },
    ],
    widths: [0.55, 1.0, 0.85, 1.35, 1.65],
    cragScale: 0.82,
    rockCapIndices: [2],
  },
  // 2. Dire north-east crag flank (`mid_n_e1`: x=58, z=-46, rTop=6, rBot=16)
  {
    id: 'dire_ne1_main',
    points: [
      { x: 57.6, y: -16, z: -42.0 },
      { x: 55.6, y: -22.5, z: -41.4 },
      { x: 56.8, y: -29, z: -40.8 },
      { x: 54.4, y: -36, z: -40.1 },
      { x: 52.8, y: -43.5, z: -39.5 },
      { x: 53.8, y: -51, z: -38.9 },
      { x: 51.4, y: -59, z: -38.3 },
    ],
    widths: [0.7, 1.2, 1.75, 1.15, 2.0, 1.6, 2.3],
    cragScale: 0.96,
    rockCapIndices: [2, 4],
  },
  // 3. Dire north far bastion gully (`mid_n_e2`: x=112, z=-48, rTop=7, rBot=18)
  {
    id: 'dire_ne2_main',
    points: [
      { x: 112.2, y: -18, z: -43.6 },
      { x: 109.8, y: -24.5, z: -42.8 },
      { x: 111.0, y: -31.5, z: -42.0 },
      { x: 108.0, y: -39, z: -41.2 },
      { x: 106.2, y: -47, z: -40.4 },
      { x: 104.6, y: -56, z: -39.6 },
    ],
    widths: [0.75, 1.35, 1.95, 1.35, 2.15, 2.5],
    cragScale: 1.0,
    rockCapIndices: [2],
  },
  // 4. Dire south-central volcanic cleft (`mid_s_c2`: x=24, z=+52)
  {
    id: 'dire_sc2_main',
    points: [
      { x: 24.6, y: -19, z: 47.0 },
      { x: 26.2, y: -25.5, z: 46.2 },
      { x: 24.8, y: -32.5, z: 45.4 },
      { x: 27.4, y: -39.5, z: 44.5 },
      { x: 29.0, y: -47, z: 43.7 },
      { x: 27.8, y: -56, z: 42.9 },
    ],
    widths: [0.7, 1.2, 1.75, 1.2, 1.95, 2.3],
    cragScale: 0.94,
    rockCapIndices: [2],
  },
  // 5. Dire south-east gorge (`mid_s_e1`: x=58, z=+46)
  {
    id: 'dire_se1_main',
    points: [
      { x: 58.0, y: -17, z: 42.0 },
      { x: 55.8, y: -23.5, z: 41.3 },
      { x: 56.8, y: -30.5, z: 40.6 },
      { x: 54.0, y: -38, z: 39.8 },
      { x: 52.4, y: -46, z: 39.1 },
      { x: 50.8, y: -56, z: 38.4 },
    ],
    widths: [0.75, 1.25, 1.85, 1.25, 2.05, 2.4],
    cragScale: 0.96,
    rockCapIndices: [1, 3],
  },
  // 6. Dire south-east ridge branch (`mid_s_e2`: x=112, z=+48)
  {
    id: 'dire_se2_main',
    points: [
      { x: 111.6, y: -18, z: 43.5 },
      { x: 109.2, y: -25.5, z: 42.6 },
      { x: 110.4, y: -33, z: 41.8 },
      { x: 107.4, y: -41.5, z: 40.9 },
      { x: 105.6, y: -52, z: 40.0 },
    ],
    widths: [0.8, 1.4, 2.0, 1.55, 2.4],
    cragScale: 1.0,
  },
  // 7. Distant NW canyon deep ravine accent
  {
    id: 'chasm_nw_ravine',
    points: [
      { x: -33.2, y: -26, z: -52.5 },
      { x: -31.6, y: -32.5, z: -51.6 },
      { x: -32.8, y: -39, z: -50.6 },
      { x: -30.0, y: -46, z: -49.6 },
      { x: -28.2, y: -54, z: -48.6 },
    ],
    widths: [0.65, 1.15, 1.55, 1.1, 1.85],
    cragScale: 0.9,
    rockCapIndices: [2],
  },
  {
    id: 'chasm_nw_fork',
    points: [
      { x: -32.8, y: -39, z: -50.6 },
      { x: -35.4, y: -45, z: -49.8 },
      { x: -37.2, y: -52, z: -49.0 },
    ],
    widths: [0.55, 0.95, 1.35],
    cragScale: 0.8,
  },
];

/** Angular faceted basalt crag primitive (outward-CCW winding, zero flat rectangular planks). */
function buildBasaltCragPrimitive(id: string, phase: number): MeshPrimitive {
  const rings = 4;
  const segs = 7;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let ir = 0; ir <= rings; ir++) {
    const v = ir / rings;
    const phi = v * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let is = 0; is <= segs; is++) {
      const u = is / segs;
      const th = u * Math.PI * 2;
      const dx = Math.cos(th) * sinP;
      const dz = Math.sin(th) * sinP;
      const dy = cosP;
      const ridge =
        1.0 +
        Math.sin(th * 2 + phase + dy * 2.1) * 0.22 +
        Math.cos(th * 3 - phase * 1.4) * 0.16 +
        Math.sin(dy * 3.8 + phase) * 0.1;
      const px = dx * ridge * 1.05;
      const py = dy * (0.95 + Math.cos(th * 2 - phase) * 0.12);
      const pz = dz * ridge * 0.92;
      pos.push(px, py, pz);
      const nLen = Math.hypot(dx, dy + 0.22, dz) || 1;
      norm.push(dx / nLen, (dy + 0.22) / nLen, dz / nLen);
      uv.push(u * 1.5, v * 1.5);
    }
  }
  const row = segs + 1;
  for (let ir = 0; ir < rings; ir++) {
    for (let is = 0; is < segs; is++) {
      const a = ir * row + is;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      // Outward-CCW winding
      idx.push(a, b, c, b, d, c);
    }
  }
  return new MeshPrimitive({
    id,
    vertices: createInterleavedVertexBuffer(
      Float32Array.from(pos),
      Float32Array.from(norm),
      Float32Array.from(uv),
    ),
    indices: createIndexArray(idx, pos.length / 3),
  });
}

function buildLavaFlowRibbonPrimitive(
  channels: readonly LavaChannelDef[],
  id: string,
): MeshPrimitive {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (const ch of channels) {
    const pts = ch.points;
    if (pts.length < 2) continue;
    const baseV = pos.length / 3;
    let arcLen = 0;

    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      if (!curr) continue;
      const prev = pts[Math.max(0, i - 1)] ?? curr;
      const next = pts[Math.min(pts.length - 1, i + 1)] ?? curr;
      if (i > 0) {
        arcLen += Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
      }
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const tz = next.z - prev.z;
      const hLen = Math.hypot(tx, tz) || 1;
      const rx = -tz / hLen;
      const rz = tx / hLen;
      const nxRaw = -ty * rz;
      const nyRaw = tx * rz - tz * rx;
      const nzRaw = ty * rx;
      const nLen = Math.hypot(nxRaw, nyRaw, nzRaw) || 1;
      const nx = nxRaw / nLen;
      const ny = Math.abs(nyRaw / nLen) * (nyRaw < 0 ? -1 : 1);
      const nz = nzRaw / nLen;

      const hw = (ch.widths[i] ?? 1.6) * 0.5;
      pos.push(curr.x - rx * hw, curr.y, curr.z - rz * hw);
      pos.push(curr.x + rx * hw, curr.y, curr.z + rz * hw);
      norm.push(nx, ny, nz, nx, ny, nz);
      const vCoord = arcLen * 0.085;
      uv.push(0, vCoord, 1, vCoord);
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const a = baseV + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Outward-upward CCW winding
      idx.push(a, b, c, b, d, c);
    }
  }

  return new MeshPrimitive({
    id,
    vertices: createInterleavedVertexBuffer(
      Float32Array.from(pos),
      Float32Array.from(norm),
      Float32Array.from(uv),
    ),
    indices: createIndexArray(idx, pos.length / 3),
  });
}

function buildVolcanicCrustBanksMesh(
  channels: readonly LavaChannelDef[],
  id: string,
): { mesh: Mesh; partCount: number } {
  const rng = new SeededRandom(0x1a7a2027);
  const cragA = buildBasaltCragPrimitive(`${id}.cragA`, 0.4);
  const cragB = buildBasaltCragPrimitive(`${id}.cragB`, 2.3);
  const parts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];

  for (const ch of channels) {
    const pts = ch.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      if (!p0 || !p1) continue;
      const mx = (p0.x + p1.x) * 0.5;
      const my = (p0.y + p1.y) * 0.5;
      const mz = (p0.z + p1.z) * 0.5;
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const dz = p1.z - p0.z;
      const segLen = Math.hypot(dx, dy, dz) || 1;
      const hLen = Math.hypot(dx, dz) || 1;
      const rx = -dz / hLen;
      const rz = dx / hLen;
      const hw = ((ch.widths[i] ?? 1.6) + (ch.widths[i + 1] ?? 1.6)) * 0.25;

      // Grounded vertical-tapered dark basalt buttress ribs hugging the massif slope deep into the chasm mist
      const ribDepth = ch.points[0]?.z !== undefined && ch.points[0].z < 0 ? -1.4 : 1.4;
      for (const side of [-1, 1] as const) {
        const sx = (1.55 + rng.nextFloat() * 0.95) * ch.cragScale;
        const ribBottom = -76;
        const ribTop = my + (1.4 + rng.nextFloat() * 2.1) * ch.cragScale;
        const ribH = Math.max(8, ribTop - ribBottom);
        const sz = Math.max(2.8, segLen * (0.62 + rng.nextFloat() * 0.24));
        const off = hw + sx * 0.56;
        parts.push({
          primitive: rng.nextFloat() > 0.5 ? cragA : cragB,
          matrix: new Matrix4().compose(
            {
              x: mx + rx * side * off + (rng.nextFloat() - 0.5) * 0.45,
              y: ribBottom + ribH * 0.5,
              z: mz + ribDepth + rz * side * off + (rng.nextFloat() - 0.5) * 0.4,
            },
            new Quaternion().fromEuler(
              (rng.nextFloat() - 0.5) * 0.14,
              rng.nextFloat() * Math.PI * 2,
              (rng.nextFloat() - 0.5) * 0.14,
            ),
            { x: sx, y: ribH * 0.52, z: sz },
          ),
        });
      }

      // Partially embedded basalt choke ribs seated back into the mountain face
      if (ch.rockCapIndices?.includes(i)) {
        const cs = ch.cragScale;
        parts.push({
          primitive: cragB,
          matrix: new Matrix4().compose(
            { x: mx, y: my - 0.4, z: mz + ribDepth * 0.95 },
            new Quaternion().fromEuler(
              (rng.nextFloat() - 0.5) * 0.22,
              rng.nextFloat() * Math.PI * 2,
              (rng.nextFloat() - 0.5) * 0.22,
            ),
            { x: hw * 1.45, y: 2.2 * cs, z: 2.4 * cs },
          ),
        });
      }
    }
  }

  return { mesh: mergeMeshes(id, id, parts), partCount: parts.length };
}

/**
 * V3 Distant Volcanic Lava System (visual-only, zero sim coupling):
 * - Sculpted angular dark basalt crag clusters flanking & partially capping magma channels
 *   (zero rectangular boxy planks)
 * - Sinuous branching downhill lava gullies with blackbody cooling core shader
 * - Focused ember/smoke/heat anchor points reused by `Stage2VfxLayer`
 */
export class VolcanicLavaSystem {
  private readonly crustMesh: MeshHandle;
  private readonly magmaMesh: MeshHandle;
  private readonly crustMat: Material;
  private readonly magmaMat: Material;
  private readonly crustExt: MaterialShaderExtension;
  private readonly magmaExt: MaterialShaderExtension;
  private readonly vfxAnchors: VolcanicVfxAnchor[] = [];
  private readonly stats: VolcanicLavaStats;
  private readonly identity = new Matrix4();

  public constructor(renderer: ForwardRenderer, direRockTex: UploadedPbrTextureSet) {
    const crustBuilt = buildVolcanicCrustBanksMesh(LAVA_CHANNELS, 'sw.lava.crustBanks');
    this.crustMesh = renderer.uploadMesh(crustBuilt.mesh);
    this.magmaMesh = renderer.uploadMesh(
      new Mesh('sw.lava.magmaFlows', 'sw.lava.magmaFlows', [
        buildLavaFlowRibbonPrimitive(LAVA_CHANNELS, 'sw.lava.magmaFlows:0'),
      ]),
    );
    this.crustExt = createMountainAtmoExtension('sw.ext.mountainAtmo', 'mid');
    this.magmaExt = createVolcanicLavaFlowExtension();

    this.crustMat = new Material({
      id: 'sw.lava.mat.crustBanks',
      shadingModel: 'pbr',
      baseColor: colorLin(0x262932),
      baseColorTexture: direRockTex.albedo,
      normalTexture: direRockTex.normal,
      normalScale: 1.35,
      metallicRoughnessTexture: direRockTex.mr,
      emissiveColor: { r: 0.012, g: 0.008, b: 0.01, a: 1 },
      uvScale: [1.5, 1.5],
      roughness: 0.94,
      metallic: 0.02,
      castShadow: false,
      receiveShadow: false,
      shaderExtension: this.crustExt,
    });
    this.magmaMat = new Material({
      id: 'sw.lava.mat.magmaFlows',
      shadingModel: 'unlit',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      castShadow: false,
      receiveShadow: false,
      shaderExtension: this.magmaExt,
    });

    for (let i = 0; i < LAVA_CHANNELS.length; i++) {
      const ch = LAVA_CHANNELS[i];
      if (!ch) continue;
      const midIdx = Math.floor(ch.points.length * 0.45);
      const lowIdx = Math.min(ch.points.length - 1, midIdx + 1);
      const pm = ch.points[midIdx];
      const pl = ch.points[lowIdx];
      if (pm) {
        this.vfxAnchors.push({ x: pm.x, y: pm.y + 0.8, z: pm.z, kind: 'ember' });
        this.vfxAnchors.push({ x: pm.x, y: pm.y + 1.4, z: pm.z, kind: 'smoke' });
      }
      if (pl && i < 5) {
        this.vfxAnchors.push({ x: pl.x, y: pl.y + 1.0, z: pl.z, kind: 'heat' });
      }
    }

    this.stats = {
      flowCount: LAVA_CHANNELS.length,
      crustPartCount: crustBuilt.partCount,
      vfxAnchorCount: this.vfxAnchors.length,
    };
  }

  public update(
    simTimeSec: number,
    nightFactor: number,
    duskFactor: number,
    cameraPos?: { x: number; y: number; z: number },
  ): void {
    const wNight = Math.max(0, Math.min(1, nightFactor));
    const wDusk = Math.max(0, Math.min(1, duskFactor));
    const wDay = Math.max(0, 1 - wNight);
    const mix3 = (d: number, k: number, n: number): number =>
      (d * wDay + n * wNight) * (1 - wDusk * 0.58) + k * wDusk * 0.58;

    const u = this.magmaExt.uniforms;
    const fogR = mix3(0.16, 0.22, 0.025);
    const fogG = mix3(0.15, 0.12, 0.035);
    const fogB = mix3(0.23, 0.16, 0.07);
    const cx = cameraPos?.x ?? -20;
    const cy = cameraPos?.y ?? 32;
    const cz = cameraPos?.z ?? 32;
    u[0] = simTimeSec;
    u[1] = 1.05 + wNight * 0.52 + wDusk * 0.24;
    u[2] = 75;
    u[3] = 290;
    u[4] = fogR;
    u[5] = fogG;
    u[6] = fogB;
    u[7] = 2.05;
    u[8] = cx;
    u[9] = cy;
    u[10] = cz;
    u[11] = -8;

    updateMountainAtmoUniforms(this.crustExt, {
      fogColorR: fogR,
      fogColorG: fogG,
      fogColorB: fogB,
      heightFogDensity: 2.15,
      heightFogBaseY: -66,
      heightFogTopY: -8,
      distFogStart: 130,
      distFogEnd: 460,
      cameraX: cx,
      cameraY: cy,
      cameraZ: cz,
      maxAerialMix: 0.56,
      mossR: 0,
      mossG: 0,
      mossB: 0,
      slopeMossStrength: 0,
      lavaStrength: 0,
    });

    const bounce = 1 + wNight * 0.4 + wDusk * 0.2;
    this.crustMat.emissiveColor.set(0.012 * bounce, 0.008 * bounce, 0.01 * bounce);
  }

  public getPrewarmItems(): readonly RenderSubmissionItem[] {
    return [
      { mesh: this.crustMesh, material: this.crustMat, worldMatrix: this.identity },
      { mesh: this.magmaMesh, material: this.magmaMat, worldMatrix: this.identity },
    ];
  }

  public appendSubmissions(out: RenderSubmissionItem[]): void {
    out.push({
      mesh: this.crustMesh,
      material: this.crustMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
    out.push({
      mesh: this.magmaMesh,
      material: this.magmaMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
  }

  public getVfxAnchors(): readonly VolcanicVfxAnchor[] {
    return this.vfxAnchors;
  }

  public getStats(): VolcanicLavaStats {
    return this.stats;
  }
}
