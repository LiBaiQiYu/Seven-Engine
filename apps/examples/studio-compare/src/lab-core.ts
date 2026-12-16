/**
 * P2 Graphics Lab core: unified experiment presets, synchronized camera/light pose,
 * independent Float64 ray-traced reference renderer, and pairwise image diff metrics.
 * Zero DOM / WebGL / WebGPU / Three.js dependencies so Node contract tests can import directly.
 */

export type SampleId =
  'encoding-greyscale' | 'pbr-sphere-metallic' | 'pbr-sphere-dielectric' | 'roughness-ladder';

export type ToneMappingKind = 'none' | 'reinhard';
export type EncodingKind = 'gamma22' | 'srgb';

export interface LabSphereSpec {
  readonly id: string;
  readonly center: readonly [number, number, number];
  readonly radius: number;
  readonly shadingModel: 'pbr' | 'unlit';
  readonly baseColor: readonly [number, number, number];
  readonly metallic: number;
  readonly roughness: number;
}

export interface LabPreset {
  readonly id: SampleId;
  readonly title: string;
  readonly subtitle: string;
  readonly baseDistance: number;
  readonly fovDeg: number;
  readonly toneMapping: ToneMappingKind;
  readonly sunIntensity: number;
  readonly sunColor: readonly [number, number, number];
  readonly defaultYaw: number;
  readonly defaultElevation: number;
  readonly defaultLightAzimuth: number;
  readonly defaultLightElevation: number;
  readonly defaultRoughness: number;
  readonly spheres: readonly LabSphereSpec[];
}

export interface LabParams {
  sampleId: SampleId;
  yaw: number;
  elevation: number;
  zoom: number;
  lightAzimuth: number;
  lightElevation: number;
  sunIntensity: number;
  roughness: number;
  cpuEncoding: EncodingKind;
}

export interface LabCameraPose {
  readonly eye: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly lightDir: readonly [number, number, number];
  readonly fovDeg: number;
  readonly distance: number;
}

export interface PairDiffMetrics {
  readonly mae: number;
  readonly rmse: number;
  readonly maxDiff: number;
  readonly exceed10Count: number;
  readonly exceed10Pct: number;
  readonly psnrDb: number;
  readonly activePixels: number;
  readonly totalPixels: number;
}

const PI = Math.PI;
const INV_GAMMA = 1 / 2.2;
const SUN_COLOR: readonly [number, number, number] = [1.0, 0.96, 0.9];

export const LAB_PRESETS: readonly LabPreset[] = [
  {
    id: 'encoding-greyscale',
    title: '01 · 输出编码灰阶',
    subtitle: '5 档线性灰阶 unlit 球体 [0.003, 0.02, 0.08, 0.25, 0.70]，隔离 gamma 2.2 与分段 sRGB',
    baseDistance: 9.6,
    fovDeg: 34,
    toneMapping: 'none',
    sunIntensity: 0,
    sunColor: SUN_COLOR,
    defaultYaw: 0,
    defaultElevation: 0,
    defaultLightAzimuth: 24,
    defaultLightElevation: 32,
    defaultRoughness: 0.5,
    spheres: [0.003, 0.02, 0.08, 0.25, 0.7].map((v, i) => ({
      id: `grey-${i}`,
      center: [(i - 2) * 1.1, 0, 0],
      radius: 0.45,
      shadingModel: 'unlit',
      baseColor: [v, v, v],
      metallic: 0,
      roughness: 1,
    })),
  },
  {
    id: 'pbr-sphere-metallic',
    title: '02 · G001 金属材质球',
    subtitle: '纯金属直接光球体（无环境光/阴影），隔离 Cook-Torrance D·G·F 与高光分布',
    baseDistance: 3.8,
    fovDeg: 34,
    toneMapping: 'reinhard',
    sunIntensity: 1.5,
    sunColor: SUN_COLOR,
    defaultYaw: 0,
    defaultElevation: 8,
    defaultLightAzimuth: 24,
    defaultLightElevation: 30,
    defaultRoughness: 0.2,
    spheres: [
      {
        id: 'metal-main',
        center: [0, 0, 0],
        radius: 1,
        shadingModel: 'pbr',
        baseColor: [0.52, 0.21, 0.06],
        metallic: 1,
        roughness: 0.2,
      },
    ],
  },
  {
    id: 'pbr-sphere-dielectric',
    title: '03 · 电介质漫反射球',
    subtitle: '电介质直接光球体（F0=0.04），对照 Lambert 漫反射与菲涅耳镜面反射',
    baseDistance: 3.8,
    fovDeg: 34,
    toneMapping: 'reinhard',
    sunIntensity: 1.8,
    sunColor: SUN_COLOR,
    defaultYaw: 0,
    defaultElevation: 8,
    defaultLightAzimuth: 26,
    defaultLightElevation: 28,
    defaultRoughness: 0.35,
    spheres: [
      {
        id: 'dielectric-main',
        center: [0, 0, 0],
        radius: 1,
        shadingModel: 'pbr',
        baseColor: [0.62, 0.28, 0.14],
        metallic: 0,
        roughness: 0.35,
      },
    ],
  },
  {
    id: 'roughness-ladder',
    title: '04 · 粗糙度阶梯 5 球',
    subtitle: 'r = [0.06, 0.15, 0.30, 0.55, 0.85]，同屏对照 GGX 峰值、叶宽与 Specular AA',
    baseDistance: 9.6,
    fovDeg: 34,
    toneMapping: 'reinhard',
    sunIntensity: 1.5,
    sunColor: SUN_COLOR,
    defaultYaw: 0,
    defaultElevation: 6,
    defaultLightAzimuth: 22,
    defaultLightElevation: 28,
    defaultRoughness: 0.3,
    spheres: [0.06, 0.15, 0.3, 0.55, 0.85].map((r, i) => ({
      id: `ladder-${i}`,
      center: [(i - 2) * 1.1, 0, 0],
      radius: 0.45,
      shadingModel: 'pbr',
      baseColor: [0.72, 0.56, 0.38],
      metallic: 0.85,
      roughness: r,
    })),
  },
];

export function getLabPreset(id: SampleId): LabPreset {
  const preset = LAB_PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error('Unknown Graphics Lab sample: ' + id);
  return preset;
}

export function createLabParams(id: SampleId): LabParams {
  const p = getLabPreset(id);
  return {
    sampleId: p.id,
    yaw: p.defaultYaw,
    elevation: p.defaultElevation,
    zoom: 1,
    lightAzimuth: p.defaultLightAzimuth,
    lightElevation: p.defaultLightElevation,
    sunIntensity: p.sunIntensity,
    roughness: p.defaultRoughness,
    cpuEncoding: 'gamma22',
  };
}

export function resolveSpheres(params: LabParams): readonly LabSphereSpec[] {
  const preset = getLabPreset(params.sampleId);
  if (preset.spheres.length === 1 && preset.spheres[0]?.shadingModel === 'pbr') {
    const s = preset.spheres[0];
    return [{ ...s, roughness: params.roughness }];
  }
  return preset.spheres;
}

export function computeLabPose(params: LabParams, aspect: number): LabCameraPose {
  const preset = getLabPreset(params.sampleId);
  const safeAspect = Math.max(aspect, 0.25);
  const aspectScale = safeAspect < 1 ? 1 / safeAspect : 1;
  const distance = (preset.baseDistance * aspectScale) / Math.max(params.zoom, 0.4);
  const yawRad = (params.yaw * PI) / 180;
  const elRad = (params.elevation * PI) / 180;
  const cosEl = Math.cos(elRad);
  const eye: readonly [number, number, number] = [
    distance * cosEl * Math.sin(yawRad),
    distance * Math.sin(elRad),
    distance * cosEl * Math.cos(yawRad),
  ];

  const lAz = (params.lightAzimuth * PI) / 180;
  const lEl = (params.lightElevation * PI) / 180;
  const cosLEl = Math.cos(lEl);
  const lightDir: readonly [number, number, number] = [
    cosLEl * Math.sin(lAz),
    Math.sin(lEl),
    cosLEl * Math.cos(lAz),
  ];

  return {
    eye,
    target: [0, 0, 0],
    lightDir,
    fovDeg: preset.fovDeg,
    distance,
  };
}

export function linearToGamma22(v: number): number {
  return Math.pow(Math.min(Math.max(v, 0), 1), INV_GAMMA);
}

export function linearToSrgb(v: number): number {
  const c = Math.min(Math.max(v, 0), 1);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function encodeChannel(v: number, toneMapping: ToneMappingKind, encoding: EncodingKind): number {
  const mapped = toneMapping === 'reinhard' ? (v > 0 ? v / (v + 1) : 0) : v;
  return encoding === 'srgb' ? linearToSrgb(mapped) : linearToGamma22(mapped);
}

function distributionGGX(ndoth: number, r: number): number {
  const a = r * r;
  const a2 = a * a;
  const x = ndoth < 0 ? 0 : ndoth > 1 ? 1 : ndoth;
  const denom = (1 - x) * (1 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

function visibilitySmithGGX(ndotv: number, ndotl: number, r: number): number {
  const a = r * r;
  const a2 = a * a;
  const ggxV = ndotl * Math.sqrt(ndotv * ndotv + a2 * (1 - ndotv) * (1 + ndotv));
  const ggxL = ndotv * Math.sqrt(ndotl * ndotl + a2 * (1 - ndotl) * (1 + ndotl));
  return 0.5 / Math.max(ggxV + ggxL, 1e-7);
}

function shadeSphereF64(
  sphere: LabSphereSpec,
  nx: number,
  ny: number,
  nz: number,
  vx: number,
  vy: number,
  vz: number,
  lx: number,
  ly: number,
  lz: number,
  sunIntensity: number,
  sunColor: readonly [number, number, number],
  out: Float64Array,
): void {
  if (sphere.shadingModel === 'unlit') {
    out[0] = sphere.baseColor[0];
    out[1] = sphere.baseColor[1];
    out[2] = sphere.baseColor[2];
    return;
  }
  const ndotl = nx * lx + ny * ly + nz * lz;
  if (ndotl <= 0 || sunIntensity <= 0) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return;
  }
  const ndotv = Math.max(nx * vx + ny * vy + nz * vz, 0.001);
  let hx = vx + lx;
  let hy = vy + ly;
  let hz = vz + lz;
  const hInv = 1 / Math.hypot(hx, hy, hz);
  hx *= hInv;
  hy *= hInv;
  hz *= hInv;

  const ndoth = Math.max(nx * hx + ny * hy + nz * hz, 0);
  const hdotv = Math.max(hx * vx + hy * vy + hz * vz, 0);
  const r = Math.min(Math.max(sphere.roughness, 0.04), 1);
  const d = distributionGGX(ndoth, r);
  const vis = visibilitySmithGGX(ndotv, ndotl, r);
  const t = Math.min(Math.max(1 - hdotv, 0), 1);
  const t5 = t * t * t * t * t;
  const specScale = d * vis;
  const scale = sunIntensity * ndotl;

  const fDiel = 0.04 + 0.96 * t5;
  for (let c = 0; c < 3; c++) {
    const base = sphere.baseColor[c] ?? 0;
    const f0 = 0.04 * (1 - sphere.metallic) + base * sphere.metallic;
    const f = f0 + (1 - f0) * t5;
    const diffuse = ((1 - fDiel) * (1 - sphere.metallic) * base) / PI;
    out[c] = (diffuse + specScale * f) * (sunColor[c] ?? 1) * scale;
  }
}

/**
 * Independent Float64 ray-traced linear-HDR-accumulated reference renderer.
 * Returns top-down RGBA Uint8ClampedArray matching canvas 2D ImageData layout.
 */
export function renderCpuReference(
  params: LabParams,
  width: number,
  height: number,
  sppGrid = 2,
): Uint8ClampedArray {
  const preset = getLabPreset(params.sampleId);
  const spheres = resolveSpheres(params);
  const aspect = width / Math.max(height, 1);
  const pose = computeLabPose(params, aspect);
  const [ex, ey, ez] = pose.eye;
  const [tx, ty, tz] = pose.target;
  const [lx, ly, lz] = pose.lightDir;

  // Orthonormal right-handed camera basis matching Matrix4.lookAt(eye, target, UP).
  let fx = tx - ex;
  let fy = ty - ey;
  let fz = tz - ez;
  const fInv = 1 / Math.hypot(fx, fy, fz);
  fx *= fInv;
  fy *= fInv;
  fz *= fInv;

  let rx = -fz;
  const ry = 0;
  let rz = fx;
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen > 1e-8) {
    rx /= rLen;
    rz /= rLen;
  } else {
    rx = 1;
    rz = 0;
  }
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const tanHalfFov = Math.tan(((pose.fovDeg * PI) / 180) * 0.5);
  const out = new Uint8ClampedArray(width * height * 4);
  const scratch = new Float64Array(3);
  const invSpp = 1 / sppGrid;
  const invCount = 1 / (sppGrid * sppGrid);

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let sy = 0; sy < sppGrid; sy++) {
        const ndcY = 1 - (2 * (py + (sy + 0.5) * invSpp)) / height;
        const vComp = ndcY * tanHalfFov;
        for (let sx = 0; sx < sppGrid; sx++) {
          const ndcX = (2 * (px + (sx + 0.5) * invSpp)) / width - 1;
          const uComp = ndcX * tanHalfFov * aspect;
          let dx = fx + uComp * rx + vComp * ux;
          let dy = fy + uComp * ry + vComp * uy;
          let dz = fz + uComp * rz + vComp * uz;
          const dInv = 1 / Math.hypot(dx, dy, dz);
          dx *= dInv;
          dy *= dInv;
          dz *= dInv;

          let bestT = Infinity;
          let hitSphere: LabSphereSpec | null = null;
          for (const s of spheres) {
            const ox = ex - s.center[0];
            const oy = ey - s.center[1];
            const oz = ez - s.center[2];
            const b = ox * dx + oy * dy + oz * dz;
            const c = ox * ox + oy * oy + oz * oz - s.radius * s.radius;
            const disc = b * b - c;
            if (disc < 0) continue;
            const hitT = -b - Math.sqrt(disc);
            if (hitT > 0.1 && hitT < bestT) {
              bestT = hitT;
              hitSphere = s;
            }
          }
          if (!hitSphere) continue;
          const invR = 1 / hitSphere.radius;
          const nx = (ex + bestT * dx - hitSphere.center[0]) * invR;
          const ny = (ey + bestT * dy - hitSphere.center[1]) * invR;
          const nz = (ez + bestT * dz - hitSphere.center[2]) * invR;
          shadeSphereF64(
            hitSphere,
            nx,
            ny,
            nz,
            -dx,
            -dy,
            -dz,
            lx,
            ly,
            lz,
            params.sunIntensity,
            preset.sunColor,
            scratch,
          );
          sumR += scratch[0] ?? 0;
          sumG += scratch[1] ?? 0;
          sumB += scratch[2] ?? 0;
        }
      }
      const idx = (py * width + px) * 4;
      out[idx] = Math.round(
        encodeChannel(sumR * invCount, preset.toneMapping, params.cpuEncoding) * 255,
      );
      out[idx + 1] = Math.round(
        encodeChannel(sumG * invCount, preset.toneMapping, params.cpuEncoding) * 255,
      );
      out[idx + 2] = Math.round(
        encodeChannel(sumB * invCount, preset.toneMapping, params.cpuEncoding) * 255,
      );
      out[idx + 3] = 255;
    }
  }
  return out;
}

export function computePairDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): PairDiffMetrics {
  if (a.length !== b.length) throw new Error('Image buffer length mismatch');
  const totalPixels = a.length / 4;
  let absSum = 0;
  let sqSum = 0;
  let maxDiff = 0;
  let exceed10Count = 0;
  let activePixels = 0;

  for (let i = 0; i < a.length; i += 4) {
    const ar = a[i] ?? 0;
    const ag = a[i + 1] ?? 0;
    const ab = a[i + 2] ?? 0;
    const br = b[i] ?? 0;
    const bg = b[i + 1] ?? 0;
    const bb = b[i + 2] ?? 0;
    if (ar || ag || ab || br || bg || bb) activePixels++;
    const dr = Math.abs(ar - br);
    const dg = Math.abs(ag - bg);
    const db = Math.abs(ab - bb);
    const pxMax = Math.max(dr, dg, db);
    absSum += (dr + dg + db) / 3;
    sqSum += (dr * dr + dg * dg + db * db) / 3;
    if (pxMax > maxDiff) maxDiff = pxMax;
    if (pxMax > 10) exceed10Count++;
  }

  const denom = Math.max(totalPixels, 1);
  const mae = absSum / denom;
  const mse = sqSum / denom;
  const rmse = Math.sqrt(mse);
  const psnrDb = mse > 0 ? 10 * Math.log10((255 * 255) / mse) : 99.99;
  return {
    mae,
    rmse,
    maxDiff,
    exceed10Count,
    exceed10Pct: (exceed10Count / denom) * 100,
    psnrDb,
    activePixels,
    totalPixels,
  };
}

/**
 * Render an amplified difference heatmap into an RGBA buffer.
 * Pixels exceeding 10/255 channel diff are highlighted in magenta (Seven parity threshold).
 */
export function buildDiffImage(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  gain = 10,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(a.length);
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    const dg = Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0));
    const db = Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0));
    const m = Math.max(dr, dg, db);
    if (m > 10) {
      out[i] = 255;
      out[i + 1] = Math.min(255, Math.round(dg * gain * 0.25));
      out[i + 2] = 220;
    } else {
      out[i] = Math.min(255, Math.round(dr * gain));
      out[i + 1] = Math.min(255, Math.round(dg * gain));
      out[i + 2] = Math.min(255, Math.round(db * gain));
    }
    out[i + 3] = 255;
  }
  return out;
}
