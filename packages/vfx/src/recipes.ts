import type { ColorLike } from '@ure/math';
import type { VfxEffectRecipe } from './types';

/**
 * Production-ready Composable VFX Recipes (`@ure/vfx`, ADR-0022).
 * Demonstrates composing decals, soft particles, screen-space distortion,
 * local volumetric fog, crackling beams, and dimensional portals declaratively.
 */

export function createArcanePortalRecipe(options?: {
  readonly id?: string | undefined;
  readonly radius?: number | undefined;
  readonly primaryColor?: ColorLike | undefined;
  readonly rimColor?: ColorLike | undefined;
}): VfxEffectRecipe {
  const radius = options?.radius ?? 2.15;
  const primary = options?.primaryColor ?? { r: 0.24, g: 0.14, b: 0.72, a: 1 };
  const rim = options?.rimColor ?? { r: 0.35, g: 0.88, b: 1.0, a: 1 };

  return {
    id: options?.id ?? 'ure.vfx.arcane-portal',
    duration: 4.0,
    loop: true,
    tracks: [
      {
        kind: 'portal-disc',
        offset: { x: 0, y: radius + 0.15, z: 0 },
        radius,
        primaryColor: primary,
        rimColor: rim,
        swirlSpeed: 1.5,
        edgeIntensity: 2.8,
      },
      {
        kind: 'particles',
        motion: 'vortex-orbit',
        count: 42,
        offset: { x: 0, y: radius + 0.15, z: 0 },
        spawnRadius: radius * 0.96,
        speedMin: 1.45,
        sizeStart: 0.16,
        sizeEnd: 0.05,
        colorStart: rim,
        colorEnd: { r: 0.85, g: 0.45, b: 1.0, a: 1 },
        additive: true,
      },
      {
        kind: 'decal',
        pattern: 'rune-circle',
        offset: { x: 0, y: 0.08, z: 0 },
        size: { x: radius * 2.5, y: 1.4, z: radius * 2.5 },
        color: { r: 0.08, g: 0.1, b: 0.2, a: 1 },
        emissiveColor: rim,
        emissiveIntensity: 2.2,
        opacity: 0.94,
        roughnessOverride: 0.12,
        wetnessBoost: 0.4,
        layerOrder: 12,
      },
    ],
  };
}

export function createShockwaveNovaRecipe(options?: {
  readonly id?: string | undefined;
  readonly color?: ColorLike | undefined;
  readonly maxRadius?: number | undefined;
}): VfxEffectRecipe {
  const col = options?.color ?? { r: 1.0, g: 0.56, b: 0.18, a: 1 };
  const maxR = options?.maxRadius ?? 5.4;

  return {
    id: options?.id ?? 'ure.vfx.shockwave-nova',
    duration: 2.2,
    loop: false,
    tracks: [
      {
        kind: 'distortion',
        mode: 'shockwave',
        duration: 1.15,
        offset: { x: 0, y: 0.8, z: 0 },
        startRadius: 0.4,
        endRadius: maxR,
        strength: 1.35,
        ringColor: col,
        ringIntensity: 2.8,
        chromatic: 0.55,
      },
      {
        kind: 'particles',
        motion: 'radial-burst',
        shadingMode: 'spark',
        stretched: true,
        curlNoise: 2.2,
        duration: 1.65,
        count: 54,
        offset: { x: 0, y: 0.2, z: 0 },
        spawnRadius: 0.3,
        speedMin: 2.4,
        speedMax: 6.2,
        gravity: -4.2,
        sizeStart: 0.24,
        sizeEnd: 0.04,
        colorStart: { r: 1.0, g: 0.88, b: 0.45, a: 1 },
        colorEnd: col,
        additive: true,
      },
      {
        kind: 'decal',
        pattern: 'scorch',
        duration: 2.2,
        offset: { x: 0, y: 0.08, z: 0 },
        size: { x: maxR * 0.9, y: 1.4, z: maxR * 0.9 },
        color: { r: 0.06, g: 0.05, b: 0.05, a: 1 },
        emissiveColor: col,
        emissiveIntensity: 2.4,
        opacity: 0.94,
        layerOrder: 15,
      },
      {
        kind: 'local-fog',
        duration: 1.8,
        offset: { x: 0, y: 1.1, z: 0 },
        startRadius: 0.8,
        endRadius: maxR * 0.85,
        densityMultiplier: 4.5,
        ambientScale: 0.55,
        tint: col,
      },
    ],
  };
}

export function createEnergyBeamRecipe(options?: {
  readonly id?: string | undefined;
  readonly coreColor?: ColorLike | undefined;
  readonly glowColor?: ColorLike | undefined;
  readonly loop?: boolean | undefined;
  readonly duration?: number | undefined;
  readonly strands?: number | undefined;
  readonly sparkSize?: number | undefined;
}): VfxEffectRecipe {
  return {
    id: options?.id ?? 'ure.vfx.energy-beam',
    duration: options?.duration ?? 1.8,
    loop: options?.loop ?? true,
    tracks: [
      {
        kind: 'energy-beam',
        segments: 16,
        strands: options?.strands ?? 2,
        forks: 2,
        ribbonWidth: 0.14,
        jitterAmplitude: 0.34,
        coreColor: options?.coreColor ?? { r: 0.88, g: 0.96, b: 1.0, a: 1 },
        glowColor: options?.glowColor ?? { r: 0.24, g: 0.78, b: 1.0, a: 1 },
        sparkSize: options?.sparkSize ?? 0.3,
      },
    ],
  };
}

export function createDissolveBurstRecipe(options?: {
  readonly id?: string | undefined;
  readonly emberColor?: ColorLike | undefined;
}): VfxEffectRecipe {
  const ember = options?.emberColor ?? { r: 1.0, g: 0.42, b: 0.08, a: 1 };
  return {
    id: options?.id ?? 'ure.vfx.dissolve-burst',
    duration: 2.4,
    loop: false,
    tracks: [
      {
        kind: 'particles',
        motion: 'rising-embers',
        count: 46,
        offset: { x: 0, y: 0.2, z: 0 },
        spawnRadius: 0.95,
        speedMin: 1.1,
        speedMax: 2.8,
        gravity: 0.35,
        sizeStart: 0.16,
        sizeEnd: 0.03,
        colorStart: { r: 1.0, g: 0.82, b: 0.35, a: 1 },
        colorEnd: ember,
        additive: true,
      },
      {
        kind: 'decal',
        pattern: 'impact-ring',
        duration: 2.4,
        offset: { x: 0, y: 0.08, z: 0 },
        size: { x: 2.8, y: 1.2, z: 2.8 },
        color: { r: 0.08, g: 0.06, b: 0.05, a: 1 },
        emissiveColor: ember,
        emissiveIntensity: 2.0,
        opacity: 0.9,
      },
    ],
  };
}

export function createHologramAuraRecipe(options?: {
  readonly id?: string | undefined;
  readonly color?: ColorLike | undefined;
}): VfxEffectRecipe {
  const col = options?.color ?? { r: 0.18, g: 0.9, b: 1.0, a: 1 };
  return {
    id: options?.id ?? 'ure.vfx.hologram-aura',
    duration: 3.0,
    loop: true,
    tracks: [
      {
        kind: 'particles',
        motion: 'rising-embers',
        count: 24,
        offset: { x: 0, y: 0.1, z: 0 },
        spawnRadius: 0.9,
        speedMin: 0.65,
        speedMax: 1.35,
        sizeStart: 0.09,
        sizeEnd: 0.03,
        colorStart: col,
        colorEnd: { r: 0.55, g: 0.95, b: 1.0, a: 1 },
        additive: true,
      },
      {
        kind: 'decal',
        pattern: 'rune-circle',
        offset: { x: 0, y: 0.06, z: 0 },
        size: { x: 2.6, y: 1.0, z: 2.6 },
        color: { r: 0.05, g: 0.12, b: 0.18, a: 1 },
        emissiveColor: col,
        emissiveIntensity: 1.7,
        opacity: 0.86,
        layerOrder: 11,
      },
    ],
  };
}
