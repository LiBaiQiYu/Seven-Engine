import type { ColorLike } from '@ure/math';
import {
  type ColorStop,
  ParticleEmitter,
  type ParticlePresetSetJson,
  serializeEmitterConfig,
} from '@ure/particles';

export const SUN_CORE_EMISSIVE: ColorLike = { r: 0.24, g: 0.038, b: 0.005, a: 1 };
export const SUN_LIGHT_COLOR: ColorLike = { r: 1.0, g: 0.72, b: 0.3, a: 1 };

const SURFACE_COLORS: readonly ColorStop[] = [
  { time: 0, color: { r: 0.92, g: 0.34, b: 0.035, a: 0 } },
  { time: 0.36, color: { r: 0.66, g: 0.18, b: 0.014, a: 0.44 } },
  { time: 0.6, color: { r: 0.56, g: 0.14, b: 0.01, a: 0.42 } },
  { time: 1, color: { r: 0.16, g: 0.02, b: 0.001, a: 0 } },
];

// Babylon flareParticles colorGradients calibrated for linear HDR + Reinhard
const FLARE_COLORS: readonly ColorStop[] = [
  { time: 0, color: { r: 1.0, g: 0.92, b: 0.28, a: 0 } },
  { time: 0.25, color: { r: 0.85, g: 0.5, b: 0.14, a: 1.0 } },
  { time: 1, color: { r: 0.4, g: 0, b: 0, a: 0 } },
];

const CORONA_COLORS: readonly ColorStop[] = [
  { time: 0, color: { r: 0.88, g: 0.3, b: 0.025, a: 0 } },
  { time: 0.5, color: { r: 0.56, g: 0.14, b: 0.01, a: 0.11 } },
  { time: 1, color: { r: 0.18, g: 0.02, b: 0.001, a: 0 } },
];

export interface SunEmitterRig {
  readonly surface: ParticleEmitter;
  readonly flares: ParticleEmitter;
  readonly glare: ParticleEmitter;
  readonly all: readonly ParticleEmitter[];
}

/**
 * 3-layer Particle Sun rig:
 * - `surface`: 1600 surface-aligned (`aligned`) rotating chromospheric plasma patches
 * - `flares`: crescent prominence ring (`camera`, `0 -> 1` growth, 10s life, `sun-flare.png`)
 * - `glare`: 600 anisotropic volumetric corona particles (`scaleY: 0.85..3.1`)
 */
export function createSunRig(radius: number): SunEmitterRig {
  const surface = new ParticleEmitter({
    id: 'sol-surface',
    maxParticles: 1600,
    shape: { kind: 'sphereShell', radius: radius * 1.005, thickness: 0, radialVelocity: true },
    emissionRate: 100,
    minLifetime: 16.0,
    maxLifetime: 16.0,
    minSpeed: 0,
    maxSpeed: 0,
    velocitySpread: 0,
    acceleration: { x: 0, y: 0, z: 0 },
    drag: 0,
    minSize: radius * 0.48,
    maxSize: radius * 0.84,
    minScaleX: 1,
    maxScaleX: 1,
    minScaleY: 1,
    maxScaleY: 1,
    minAngularVelocity: -0.22,
    maxAngularVelocity: 0.22,
    colorOverLifetime: SURFACE_COLORS,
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

  // Crescent prominence arcs growing organically out from beneath the limb
  const flares = new ParticleEmitter({
    id: 'sol-flares',
    maxParticles: 20,
    shape: { kind: 'sphereShell', radius: radius * 1.0, thickness: 0, radialVelocity: true },
    emissionRate: 1.0,
    minLifetime: 10.0,
    maxLifetime: 10.0,
    minSpeed: 0.001,
    maxSpeed: 0.01,
    velocitySpread: 0,
    acceleration: { x: 0, y: 0, z: 0 },
    drag: 0,
    minSize: radius * 1.0,
    maxSize: radius * 1.0,
    minScaleX: 0.5,
    maxScaleX: 1.0,
    minScaleY: 0.5,
    maxScaleY: 1.0,
    minAngularVelocity: 0,
    maxAngularVelocity: 0,
    colorOverLifetime: FLARE_COLORS,
    sizeOverLifetime: [
      { time: 0, value: 0 },
      { time: 1, value: 1 },
    ],
    blendMode: 'additive',
    billboardMode: 'camera',
    shadingMode: 'standard',
    prewarmSeconds: 10.0,
    prewarmStep: 1 / 15,
    seed: 8002,
  });

  const glare = new ParticleEmitter({
    id: 'sol-corona',
    maxParticles: 600,
    shape: { kind: 'sphereShell', radius: radius * 1.0, thickness: 0, radialVelocity: true },
    emissionRate: 300,
    minLifetime: 2.0,
    maxLifetime: 2.0,
    minSpeed: 0,
    maxSpeed: 0,
    velocitySpread: 0,
    acceleration: { x: 0, y: 0, z: 0 },
    drag: 0,
    minSize: radius * 1.05,
    maxSize: radius * 1.15,
    minScaleX: 0.55,
    maxScaleX: 1.25,
    minScaleY: 0.85,
    maxScaleY: 3.1,
    minAngularVelocity: 0,
    maxAngularVelocity: 0,
    colorOverLifetime: CORONA_COLORS,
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

  return { surface, flares, glare, all: [glare, surface, flares] };
}

export function exportSunPresetJson(rig: SunEmitterRig): ParticlePresetSetJson {
  const texMap: Record<string, string> = {
    'sol-surface': 'sun-surface.png',
    'sol-flares': 'sun-flare.png',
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
