import { createPlaneGeometry } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import {
  Material,
  cloneShaderExtension,
  createShaderExtension,
  type ForwardRenderer,
  type MaterialShaderExtension,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';

const CANYON_CLOUD_GLSL_HEADER = `
float swCld_hash(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  q += dot(q, q + 34.17);
  return fract(q.x * q.y);
}
float swCld_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = swCld_hash(i);
  float b = swCld_hash(i + vec2(1.0, 0.0));
  float c = swCld_hash(i + vec2(0.0, 1.0));
  float d = swCld_hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float swCld_fbm3(vec2 p) {
  float sum = 0.0;
  float amp = 0.54;
  vec2 q = p;
  for (int i = 0; i < 3; i++) {
    sum += swCld_noise(q) * amp;
    q = mat2(0.80, -0.60, 0.60, 0.80) * q * 2.07 + vec2(13.7, 9.2);
    amp *= 0.48;
  }
  return sum;
}
`;

const CANYON_CLOUD_GLSL_SURFACE = `
vec2 swCld_p = extWorldPos.xz * u_ext[2].x + vec2(u_ext[2].y, u_ext[2].z) * u_ext[0].w;
vec2 swCld_warp = vec2(
  swCld_fbm3(swCld_p * 0.62 + vec2(1.7, 9.2)),
  swCld_fbm3(swCld_p * 0.62 + vec2(8.3, 2.8))
);
vec2 swCld_q = swCld_p + (swCld_warp - 0.5) * 1.45;
float swCld_d = swCld_fbm3(swCld_q);
float swCld_sunD = swCld_fbm3(swCld_q + vec2(u_ext[4].x, u_ext[4].y) * 0.34);
float swCld_billow = smoothstep(0.14, 0.86, clamp((swCld_d - swCld_sunD) * 2.75 + swCld_d * 0.85, 0.0, 1.0));
vec3 swCld_col = mix(u_ext[1].rgb, u_ext[0].rgb, swCld_billow);

float swCld_cov = smoothstep(u_ext[2].w - u_ext[4].z, u_ext[2].w + u_ext[4].z, swCld_d);
float swCld_edge = 1.0 - smoothstep(u_ext[3].w * 0.58, u_ext[3].w, length(extWorldPos.xz * vec2(0.84, 1.0)));

float swCld_clearPerturb = (swCld_warp.x - 0.5) * 20.0;
float swCld_dx = max(0.0, abs(extWorldPos.x) - u_ext[3].x + swCld_clearPerturb * 0.45);
float swCld_dz = max(0.0, abs(extWorldPos.z) - u_ext[3].y + swCld_clearPerturb);
float swCld_clear = clamp(1.0 - smoothstep(0.0, 28.0, length(vec2(swCld_dx, swCld_dz))), 0.0, 1.0);
float swCld_laneMask = 1.0 - swCld_clear * u_ext[3].z;
float swCld_camDist = length(extWorldPos - u_ext[5].xyz);
float swCld_camFade = mix(1.0, smoothstep(28.0, 92.0, swCld_camDist), u_ext[5].w);

extAlbedo = swCld_col;
extAlpha = u_ext[4].w > 0.5 ? 1.0 : clamp(swCld_cov * u_ext[1].w * swCld_edge * swCld_laneMask * swCld_camFade, 0.0, 0.86);
`;

const CANYON_CLOUD_WGSL_HEADER = `
fn swCld_hash(p: vec2f) -> f32 {
  var q = fract(p * vec2f(127.1, 311.7));
  q = q + dot(q, q + 34.17);
  return fract(q.x * q.y);
}
fn swCld_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = swCld_hash(i);
  let b = swCld_hash(i + vec2f(1.0, 0.0));
  let c = swCld_hash(i + vec2f(0.0, 1.0));
  let d = swCld_hash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn swCld_fbm3(p: vec2f) -> f32 {
  var sum = 0.0;
  var amp = 0.54;
  var q = p;
  for (var i = 0; i < 3; i = i + 1) {
    sum = sum + swCld_noise(q) * amp;
    let nx = 0.80 * q.x + 0.60 * q.y;
    let ny = -0.60 * q.x + 0.80 * q.y;
    q = vec2f(nx, ny) * 2.07 + vec2f(13.7, 9.2);
    amp = amp * 0.48;
  }
  return sum;
}
`;

const CANYON_CLOUD_WGSL_SURFACE = `
let swCld_p = extWorldPos.xz * u_ext[2].x + vec2f(u_ext[2].y, u_ext[2].z) * u_ext[0].w;
let swCld_warp = vec2f(
  swCld_fbm3(swCld_p * 0.62 + vec2f(1.7, 9.2)),
  swCld_fbm3(swCld_p * 0.62 + vec2f(8.3, 2.8))
);
let swCld_q = swCld_p + (swCld_warp - vec2f(0.5)) * 1.45;
let swCld_d = swCld_fbm3(swCld_q);
let swCld_sunD = swCld_fbm3(swCld_q + vec2f(u_ext[4].x, u_ext[4].y) * 0.34);
let swCld_billow = smoothstep(0.14, 0.86, clamp((swCld_d - swCld_sunD) * 2.75 + swCld_d * 0.85, 0.0, 1.0));
let swCld_col = mix(u_ext[1].xyz, u_ext[0].xyz, swCld_billow);

let swCld_cov = smoothstep(u_ext[2].w - u_ext[4].z, u_ext[2].w + u_ext[4].z, swCld_d);
let swCld_edge = 1.0 - smoothstep(u_ext[3].w * 0.58, u_ext[3].w, length(extWorldPos.xz * vec2f(0.84, 1.0)));

let swCld_clearPerturb = (swCld_warp.x - 0.5) * 20.0;
let swCld_dx = max(0.0, abs(extWorldPos.x) - u_ext[3].x + swCld_clearPerturb * 0.45);
let swCld_dz = max(0.0, abs(extWorldPos.z) - u_ext[3].y + swCld_clearPerturb);
let swCld_clear = clamp(1.0 - smoothstep(0.0, 28.0, length(vec2f(swCld_dx, swCld_dz))), 0.0, 1.0);
let swCld_laneMask = 1.0 - swCld_clear * u_ext[3].z;
let swCld_camDist = length(extWorldPos - u_ext[5].xyz);
let swCld_camFade = mix(1.0, smoothstep(28.0, 92.0, swCld_camDist), u_ext[5].w);

extAlbedo = swCld_col;
if (u_ext[4].w > 0.5) {
  extAlpha = 1.0;
} else {
  extAlpha = clamp(swCld_cov * u_ext[1].w * swCld_edge * swCld_laneMask * swCld_camFade, 0.0, 0.86);
}
`;

/**
 * Dual-backend (`GLSL ES 3.00` + `WGSL`) fast 3-octave single-warp canyon cloud sea extension.
 * Only mutates `extAlbedo` and `extAlpha` inside `unlit` hook so both backends match cleanly.
 */
export function createCanyonCloudExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'sw.ext.canyonCloud',
    affectsShadow: false,
    glsl: {
      fragmentHeader: CANYON_CLOUD_GLSL_HEADER,
      fragmentSurface: CANYON_CLOUD_GLSL_SURFACE,
    },
    wgsl: {
      fragmentHeader: CANYON_CLOUD_WGSL_HEADER,
      fragmentSurface: CANYON_CLOUD_WGSL_SURFACE,
    },
  });
}

interface CloudLayerSpec {
  readonly id: string;
  readonly y: number;
  readonly sizeX: number;
  readonly sizeZ: number;
  readonly noiseScale: number;
  readonly driftX: number;
  readonly driftZ: number;
  readonly baseOpacity: number;
  readonly coverageThreshold: number;
  readonly wispSharpness: number;
  readonly arenaClearStrength: number;
  readonly edgeFadeRadius: number;
  readonly isFloorOpaque: boolean;
}

interface CloudLayerRuntime {
  readonly spec: CloudLayerSpec;
  readonly mesh: MeshHandle;
  readonly material: Material;
  readonly ext: MaterialShaderExtension;
  readonly model: Matrix4;
}

const CLOUD_LAYERS: readonly CloudLayerSpec[] = [
  {
    id: 'floor',
    y: -68,
    sizeX: 1550,
    sizeZ: 1300,
    noiseScale: 0.022,
    driftX: 0.012,
    driftZ: 0.005,
    baseOpacity: 1.0,
    coverageThreshold: 0.36,
    wispSharpness: 0.24,
    arenaClearStrength: 0.0,
    edgeFadeRadius: 920,
    isFloorOpaque: true,
  },
  {
    id: 'deepSea',
    y: -45,
    sizeX: 1240,
    sizeZ: 980,
    noiseScale: 0.029,
    driftX: 0.017,
    driftZ: -0.007,
    baseOpacity: 0.72,
    coverageThreshold: 0.4,
    wispSharpness: 0.28,
    arenaClearStrength: 0.14,
    edgeFadeRadius: 680,
    isFloorOpaque: false,
  },
  {
    id: 'midVeil',
    y: -26,
    sizeX: 880,
    sizeZ: 680,
    noiseScale: 0.04,
    driftX: 0.024,
    driftZ: 0.009,
    baseOpacity: 0.42,
    coverageThreshold: 0.47,
    wispSharpness: 0.3,
    arenaClearStrength: 0.72,
    edgeFadeRadius: 460,
    isFloorOpaque: false,
  },
  {
    id: 'upperWisp',
    y: -12,
    sizeX: 640,
    sizeZ: 490,
    noiseScale: 0.056,
    driftX: 0.032,
    driftZ: 0.011,
    baseOpacity: 0.2,
    coverageThreshold: 0.54,
    wispSharpness: 0.34,
    arenaClearStrength: 0.98,
    edgeFadeRadius: 310,
    isFloorOpaque: false,
  },
];

/**
 * 4-layer staggered volumetric-feeling canyon cloud sea (`4` draw calls total).
 * All layers share the single compiled shader cache id `'sw.ext.canyonCloud'` via `cloneShaderExtension`.
 */
export class CanyonCloudSystem {
  private readonly layers: CloudLayerRuntime[] = [];

  public constructor(renderer: ForwardRenderer) {
    const baseExt = createCanyonCloudExtension();
    for (let i = 0; i < CLOUD_LAYERS.length; i++) {
      const spec = CLOUD_LAYERS[i];
      if (!spec) continue;
      const ext = i === 0 ? baseExt : cloneShaderExtension(baseExt);
      const u = ext.uniforms;
      u[8] = spec.noiseScale;
      u[9] = spec.driftX;
      u[10] = spec.driftZ;
      u[11] = spec.coverageThreshold;
      u[12] = 150; // arenaClearHalfX
      u[13] = 17.5; // arenaClearHalfZ
      u[14] = spec.arenaClearStrength;
      u[15] = spec.edgeFadeRadius;
      u[16] = -0.68; // sunDirX
      u[17] = -0.52; // sunDirZ
      u[18] = spec.wispSharpness;
      u[19] = spec.isFloorOpaque ? 1.0 : 0.0;
      u[20] = -110;
      u[21] = 32;
      u[22] = 32;
      u[23] = spec.isFloorOpaque ? 0.0 : 1.0;

      const mesh = renderer.uploadMesh(
        createPlaneGeometry({
          width: spec.sizeX,
          depth: spec.sizeZ,
          widthSegments: 4,
          depthSegments: 4,
          id: `sw.iter2.cloud.${spec.id}`,
        }),
      );
      const material = new Material({
        id: `sw.iter2.mat.cloud.${spec.id}`,
        shadingModel: 'unlit',
        baseColor: { r: 1, g: 1, b: 1, a: spec.isFloorOpaque ? 1 : spec.baseOpacity },
        alphaMode: spec.isFloorOpaque ? 'opaque' : 'blend',
        blendMode: 'alpha',
        depthWrite: spec.isFloorOpaque,
        castShadow: false,
        receiveShadow: false,
        shaderExtension: ext,
      });
      this.layers.push({
        spec,
        mesh,
        material,
        ext,
        model: new Matrix4().makeTranslation(0, spec.y, 0),
      });
    }
    this.update(0, 0, 0);
  }

  public update(
    simTimeSec: number,
    nightFactor: number,
    duskFactor: number,
    cameraPos?: { x: number; y: number; z: number },
  ): void {
    const wDusk = Math.max(0, Math.min(1, duskFactor));
    const wNight = Math.max(0, Math.min(1, nightFactor));
    const wDay = Math.max(0, 1 - wNight);

    const mix3 = (d: number, k: number, n: number): number =>
      (d * wDay + n * wNight) * (1 - wDusk * 0.6) + k * wDusk * 0.6;

    // Floor: cool deep-chasm slate-lavender trough
    const fTopR = mix3(0.22, 0.2, 0.022);
    const fTopG = mix3(0.28, 0.13, 0.045);
    const fTopB = mix3(0.41, 0.17, 0.088);
    const fBotR = mix3(0.06, 0.036, 0.006);
    const fBotG = mix3(0.088, 0.03, 0.012);
    const fBotB = mix3(0.16, 0.054, 0.026);

    // Mid & upper mist banks: soft blue-grey & muted lavender-grey crests over slate undersides
    const bTopR = mix3(0.57, 0.56, 0.05);
    const bTopG = mix3(0.61, 0.34, 0.1);
    const bTopB = mix3(0.74, 0.28, 0.19);
    const bBotR = mix3(0.16, 0.085, 0.012);
    const bBotG = mix3(0.19, 0.072, 0.022);
    const bBotB = mix3(0.3, 0.115, 0.05);

    const cx = cameraPos?.x ?? -110;
    const cy = cameraPos?.y ?? 32;
    const cz = cameraPos?.z ?? 32;

    for (let i = 0; i < this.layers.length; i++) {
      const layer = this.layers[i];
      if (!layer) continue;
      const u = layer.ext.uniforms;
      if (layer.spec.isFloorOpaque) {
        u[0] = fTopR;
        u[1] = fTopG;
        u[2] = fTopB;
        u[4] = fBotR;
        u[5] = fBotG;
        u[6] = fBotB;
      } else {
        const lift = i === 3 ? 1.06 : i === 2 ? 1.0 : 0.92;
        u[0] = bTopR * lift;
        u[1] = bTopG * lift;
        u[2] = bTopB * lift;
        u[4] = bBotR;
        u[5] = bBotG;
        u[6] = bBotB;
      }
      u[3] = simTimeSec;
      u[7] = layer.spec.baseOpacity;
      u[20] = cx;
      u[21] = cy;
      u[22] = cz;
    }
  }

  public appendSubmissions(out: RenderSubmissionItem[]): void {
    for (let i = 0; i < this.layers.length; i++) {
      const layer = this.layers[i];
      if (!layer) continue;
      out.push({
        mesh: layer.mesh,
        material: layer.material,
        worldMatrix: layer.model,
        castShadow: false,
      });
    }
  }
}
