import type { ColorLike } from '@ure/math';
import {
  type ColorStop,
  ParticleEmitter,
  type ParticlePresetSetJson,
  serializeEmitterConfig,
} from '@ure/particles';

export const SUN_CORE_EMISSIVE: ColorLike = { r: 0.24, g: 0.038, b: 0.005, a: 1 };
export const SUN_LIGHT_COLOR: ColorLike = { r: 1.0, g: 0.72, b: 0.3, a: 1 };

function makeSurfaceColors(alphaBoost: number): readonly ColorStop[] {
  return [
    { time: 0, color: { r: 0.92, g: 0.34, b: 0.035, a: 0 } },
    { time: 0.36, color: { r: 0.66, g: 0.18, b: 0.014, a: 0.44 * alphaBoost } },
    { time: 0.6, color: { r: 0.56, g: 0.14, b: 0.01, a: 0.42 * alphaBoost } },
    { time: 1, color: { r: 0.16, g: 0.02, b: 0.001, a: 0 } },
  ];
}

// Golden-amber coronal glow calibrated to Babylon sun.json (glareParticles) for linear HDR
function makeCoronaColors(alphaBoost: number): readonly ColorStop[] {
  return [
    { time: 0, color: { r: 1.0, g: 0.46, b: 0.06, a: 0 } },
    { time: 0.45, color: { r: 0.92, g: 0.36, b: 0.045, a: 0.105 * alphaBoost } },
    { time: 0.78, color: { r: 0.62, g: 0.17, b: 0.015, a: 0.055 * alphaBoost } },
    { time: 1, color: { r: 0.28, g: 0.04, b: 0.003, a: 0 } },
  ];
}

export interface SunEmitterRig {
  readonly surface: ParticleEmitter;
  readonly glare: ParticleEmitter;
  readonly baseCoronaRate: number;
  readonly all: readonly ParticleEmitter[];
}

/**
 * 2-layer particle base paired with 3D magnetic prominence arches (`SolarProminenceSystem`):
 * - `surface`: surface-aligned (`aligned`) rotating chromospheric plasma patches (1600 desktop / 900 mobile)
 * - `glare`: anisotropic half-res breathing corona streamers (600 desktop / 320 mobile)
 */
export function createSunRig(radius: number, mobile: boolean = false): SunEmitterRig {
  const surfaceCap = mobile ? 900 : 1600;
  const surfaceRate = surfaceCap / 16.0;
  const coronaCap = mobile ? 320 : 600;
  const coronaRate = coronaCap / 2.0;

  const surface = new ParticleEmitter({
    id: 'sol-surface',
    maxParticles: surfaceCap,
    shape: { kind: 'sphereShell', radius: radius * 1.0, thickness: 0, radialVelocity: true },
    emissionRate: surfaceRate,
    minLifetime: 16.0,
    maxLifetime: 16.0,
    minSpeed: 0,
    maxSpeed: 0,
    velocitySpread: 0,
    acceleration: { x: 0, y: 0, z: 0 },
    drag: 0,
    minSize: radius * (mobile ? 0.56 : 0.48),
    maxSize: radius * (mobile ? 0.94 : 0.84),
    minScaleX: 1,
    maxScaleX: 1,
    minScaleY: 1,
    maxScaleY: 1,
    minAngularVelocity: -0.22,
    maxAngularVelocity: 0.22,
    colorOverLifetime: makeSurfaceColors(mobile ? 1.35 : 1.0),
    sizeOverLifetime: [
      { time: 0, value: 1 },
      { time: 1, value: 1 },
    ],
    blendMode: 'additive',
    billboardMode: 'aligned',
    shadingMode: 'standard',
    prewarmSeconds: 16.0,
    prewarmStep: 1 / 15,
    seed: 8001,
  });

  const glare = new ParticleEmitter({
    id: 'sol-corona',
    maxParticles: coronaCap,
    shape: { kind: 'sphereShell', radius: radius * 1.0, thickness: 0, radialVelocity: true },
    emissionRate: coronaRate,
    minLifetime: 2.0,
    maxLifetime: 2.0,
    minSpeed: 0,
    maxSpeed: 0,
    velocitySpread: 0,
    acceleration: { x: 0, y: 0, z: 0 },
    drag: 0,
    minSize: radius * 1.05,
    maxSize: radius * 1.15,
    minScaleX: 0.5,
    maxScaleX: 1.2,
    minScaleY: 0.75,
    maxScaleY: 3.0,
    minAngularVelocity: -0.06,
    maxAngularVelocity: 0.06,
    colorOverLifetime: makeCoronaColors(mobile ? 1.55 : 1.0),
    sizeOverLifetime: [
      { time: 0, value: 1 },
      { time: 1, value: 1 },
    ],
    blendMode: 'additive',
    billboardMode: 'camera',
    shadingMode: 'standard',
    prewarmSeconds: 2.0,
    prewarmStep: 1 / 20,
    seed: 8003,
  });

  return { surface, glare, baseCoronaRate: coronaRate, all: [glare, surface] };
}

/**
 * Zero-GC perspective-preserving depth-layer projection:
 * Slides each corona billboard along its camera ray onto a plane behind the solar equator
 * (`dot(P_new, F) = planeOffset < 0`) while scaling `size` by the exact ray ratio `t`,
 * plus multi-harmonic angular/temporal breathing waves and flare pulse surge.
 */
export function projectBehindSolarDisk(
  src: Float32Array,
  count: number,
  camX: number,
  camY: number,
  camZ: number,
  planeOffset: number,
  out: Float32Array,
  breatheTime?: number,
  pulseBoost: number = 0,
): Float32Array {
  const distCam = Math.hypot(camX, camY, camZ) || 1;
  const fx = camX / distCam;
  const fy = camY / distCam;
  const fz = camZ / distCam;
  const targetDepth = distCam - planeOffset;
  const doBreathe = breatheTime !== undefined;
  const globalBreath =
    (doBreathe ? 0.88 + 0.18 * Math.sin(breatheTime * 1.2) : 1) * (1 + pulseBoost * 0.42);

  for (let i = 0; i < count; i++) {
    const b = i * 12;
    const px = src[b] ?? 0;
    const py = src[b + 1] ?? 0;
    const pz = src[b + 2] ?? 0;
    const size = src[b + 3] ?? 0;

    const d = px * fx + py * fy + pz * fz;
    const denom = Math.max(0.25, distCam - d);
    const t = targetDepth / denom;

    let alphaMul = globalBreath;
    let scaleYMul = 1 + pulseBoost * 0.18;
    if (doBreathe) {
      const angle = Math.atan2(py, px) + Math.atan2(pz, px) * 0.5;
      const waveA = Math.sin(breatheTime * 1.55 + angle * 3.0);
      const waveB = Math.sin(breatheTime * 0.9 - angle * 2.0 + 1.3);
      const localBreath = 0.76 + 0.34 * (0.55 * waveA + 0.45 * waveB);
      alphaMul = globalBreath * localBreath;
      scaleYMul = (0.92 + 0.14 * localBreath) * (1 + pulseBoost * 0.18);
    }

    out[b] = camX + (px - camX) * t;
    out[b + 1] = camY + (py - camY) * t;
    out[b + 2] = camZ + (pz - camZ) * t;
    out[b + 3] = size * t;

    out[b + 4] = src[b + 4] ?? 1;
    out[b + 5] = src[b + 5] ?? 1;
    out[b + 6] = src[b + 6] ?? 1;
    out[b + 7] = (src[b + 7] ?? 0) * alphaMul;

    out[b + 8] = src[b + 8] ?? 0;
    out[b + 9] = src[b + 9] ?? 0;
    out[b + 10] = src[b + 10] ?? 1;
    out[b + 11] = (src[b + 11] ?? 1) * scaleYMul;
  }

  return out.subarray(0, count * 12);
}

export function exportSunPresetJson(rig: SunEmitterRig): ParticlePresetSetJson {
  const texMap: Record<string, string> = {
    'sol-surface': 'sun-surface.png',
    'sol-corona': 'sun-corona.png',
  };
  return {
    version: 1,
    name: 'heliosphere-sol',
    emitters: rig.all.map((e) =>
      serializeEmitterConfig(
        {
          id: e.id,
          maxParticles: e.capacity,
          shape: e.shape,
          emissionRate: e.emissionRate,
          minLifetime: e.minLifetime,
          maxLifetime: e.maxLifetime,
          minSpeed: e.minSpeed,
          maxSpeed: e.maxSpeed,
          velocitySpread: e.velocitySpread,
          drag: e.drag,
          minSize: e.minSize,
          maxSize: e.maxSize,
          minScaleX: e.minScaleX,
          maxScaleX: e.maxScaleX,
          minScaleY: e.minScaleY,
          maxScaleY: e.maxScaleY,
          minAngularVelocity: e.minAngularVelocity,
          maxAngularVelocity: e.maxAngularVelocity,
          colorOverLifetime: e.colorOverLifetime,
          sizeOverLifetime: e.sizeOverLifetime,
          blendMode: e.blendMode,
          billboardMode: e.billboardMode,
          shadingMode: e.shadingMode,
          prewarmSeconds: e.maxLifetime,
        },
        texMap[e.id],
      ),
    ),
  };
}
