import type { ColorLike } from '@ure/math';
import type { VfxEffectRecipe } from './types';

/**
 * Production High-Performance Elemental VFX Recipes (`@ure/vfx`, ADR-0024):
 * - Fire (`createInfernoFireRecipe`): Dual-Blend HDR Fire->Smoke flames + Curl-Noise stretched embers + heatwave + scorch decal
 * - Ice (`createGlacialIceRecipe`): 3D Faceted Crystalline Ice Spikes + dendritic frost decal + sinking cold mist + frost stardust
 * - Lightning (`createTempestLightningRecipe`): Stepped-seed fractal main + forked HDR ribbons + high-speed electric sparks + shockwave
 */

export function createInfernoFireRecipe(
  options: {
    readonly id?: string | undefined;
    readonly duration?: number | undefined;
    readonly radius?: number | undefined;
    readonly loop?: boolean | undefined;
  } = {},
): VfxEffectRecipe {
  const dur = options.duration ?? 4.2;
  const r = options.radius ?? 2.0;
  return {
    id: options.id ?? 'vfx.elemental.inferno-fire',
    duration: dur,
    loop: options.loop ?? false,
    tracks: [
      {
        kind: 'decal',
        pattern: 'scorch',
        size: { x: r * 2.4, y: 1.8, z: r * 2.4 },
        color: { r: 0.06, g: 0.04, b: 0.03, a: 1 },
        emissiveColor: { r: 1.0, g: 0.36, b: 0.05, a: 1 },
        emissiveIntensity: 3.1,
        opacity: 0.94,
        duration: dur,
      },
      {
        // Dual-Blend Fire->Smoke flames: tight cohesive inferno core roaring upward into sun-lit charcoal smoke!
        kind: 'particles',
        motion: 'rising-embers',
        shadingMode: 'fire',
        blendMode: 'premultiplied',
        count: 68,
        spawnRadius: r * 0.36,
        speedMin: 0.75,
        speedMax: 1.75,
        sizeStart: 1.2,
        sizeEnd: 2.35,
        gravity: 0.35,
        curlNoise: 1.65,
        colorStart: { r: 1.6, g: 0.72, b: 0.14, a: 0.98 },
        colorEnd: { r: 0.88, g: 0.16, b: 0.02, a: 0.92 },
        softFadeDistance: 0.72,
        duration: dur,
      },
      {
        // Velocity-stretched glowing fiery sparks swirling upward in Curl Noise
        kind: 'particles',
        motion: 'radial-burst',
        shadingMode: 'spark',
        blendMode: 'additive',
        stretched: true,
        count: 52,
        spawnRadius: r * 0.55,
        speedMin: 2.6,
        speedMax: 6.4,
        sizeStart: 0.2,
        sizeEnd: 0.07,
        gravity: -2.4,
        curlNoise: 5.2,
        colorStart: { r: 2.4, g: 1.25, b: 0.32, a: 1 },
        colorEnd: { r: 1.1, g: 0.25, b: 0.04, a: 0 },
        softFadeDistance: 0.35,
        duration: Math.min(dur, 2.2),
      },
      {
        kind: 'distortion',
        mode: 'heatwave',
        offset: { x: 0, y: 1.3, z: 0 },
        startRadius: r * 0.65,
        endRadius: r * 1.15,
        strength: 1.45,
        ringColor: { r: 1.0, g: 0.45, b: 0.1, a: 1 },
        ringIntensity: 0,
        chromatic: 0.35,
        duration: dur,
      },
      {
        kind: 'local-fog',
        offset: { x: 0, y: 0.9, z: 0 },
        startRadius: r * 0.8,
        endRadius: r * 1.5,
        densityMultiplier: 2.4,
        ambientScale: 0.45,
        tint: { r: 1.0, g: 0.48, b: 0.16, a: 1 },
        duration: dur,
      },
    ],
  };
}

export function createGlacialIceRecipe(
  options: {
    readonly id?: string | undefined;
    readonly duration?: number | undefined;
    readonly radius?: number | undefined;
    readonly iceColor?: ColorLike | undefined;
    readonly loop?: boolean | undefined;
  } = {},
): VfxEffectRecipe {
  const dur = options.duration ?? 4.6;
  const r = options.radius ?? 2.3;
  const ice = options.iceColor ?? { r: 0.58, g: 0.9, b: 1.0, a: 1 };
  return {
    id: options.id ?? 'vfx.elemental.glacial-ice',
    duration: dur,
    loop: options.loop ?? false,
    tracks: [
      {
        // Radial 6-fold dendritic frost ground decal with glossy low-roughness ice reflection!
        kind: 'decal',
        pattern: 'frost',
        size: { x: r * 2.55, y: 1.9, z: r * 2.55 },
        color: { r: 0.42, g: 0.78, b: 0.96, a: 1 },
        emissiveColor: { r: 0.36, g: 0.86, b: 1.0, a: 1 },
        emissiveIntensity: 1.65,
        opacity: 0.94,
        roughnessOverride: 0.065,
        wetnessBoost: 0.65,
        duration: dur,
      },
      {
        // 14 faceted 3D crystalline Ice Spikes violently erupting out of the ground!
        kind: 'shards',
        count: 14,
        spawnRadius: r * 0.78,
        scaleMin: 0.62,
        scaleMax: 1.25,
        heightMin: 0.85,
        heightMax: 2.15,
        color: ice,
        emissiveColor: { r: 0.32, g: 0.88, b: 1.0, a: 1 },
        duration: dur,
      },
      {
        // Heavy sinking cold mist hugging the ground (negative buoyancy!) with crystalline hex shimmer
        kind: 'particles',
        motion: 'sinking-mist',
        shadingMode: 'frost',
        blendMode: 'premultiplied',
        count: 34,
        spawnRadius: r * 0.92,
        speedMin: 0.45,
        speedMax: 1.35,
        sizeStart: 1.05,
        sizeEnd: 2.35,
        gravity: -0.45,
        curlNoise: 1.4,
        colorStart: { r: 0.66, g: 0.94, b: 1.0, a: 0.85 },
        colorEnd: { r: 0.34, g: 0.72, b: 0.96, a: 0.1 },
        softFadeDistance: 0.95,
        duration: dur,
      },
      {
        // Crisp velocity-stretched ice shard glints bursting outward into HDR Bloom
        kind: 'particles',
        motion: 'radial-burst',
        shadingMode: 'spark',
        blendMode: 'additive',
        stretched: true,
        count: 54,
        spawnRadius: r * 0.42,
        speedMin: 3.2,
        speedMax: 7.4,
        sizeStart: 0.22,
        sizeEnd: 0.07,
        gravity: -9.8,
        curlNoise: 1.2,
        colorStart: { r: 1.6, g: 2.2, b: 2.8, a: 1 },
        colorEnd: { r: 0.42, g: 0.86, b: 1.0, a: 0 },
        softFadeDistance: 0.35,
        duration: Math.min(dur, 1.5),
      },
      {
        kind: 'local-fog',
        offset: { x: 0, y: 0.65, z: 0 },
        startRadius: r * 0.75,
        endRadius: r * 1.45,
        densityMultiplier: 2.6,
        ambientScale: 0.65,
        tint: { r: 0.48, g: 0.88, b: 1.0, a: 1 },
        duration: dur,
      },
    ],
  };
}

export function createTempestLightningRecipe(
  options: {
    readonly id?: string | undefined;
    readonly duration?: number | undefined;
    readonly skyStrikeHeight?: number | undefined;
    readonly coreColor?: ColorLike | undefined;
    readonly glowColor?: ColorLike | undefined;
    readonly loop?: boolean | undefined;
  } = {},
): VfxEffectRecipe {
  const dur = options.duration ?? 1.45;
  const strikeH = options.skyStrikeHeight ?? 9.5;
  const core = options.coreColor ?? { r: 0.94, g: 0.98, b: 1.0, a: 1 };
  const glow = options.glowColor ?? { r: 0.34, g: 0.78, b: 1.0, a: 1 };
  return {
    id: options.id ?? 'vfx.elemental.tempest-lightning',
    duration: dur,
    loop: options.loop ?? false,
    tracks: [
      {
        // Primary sky-to-ground (or caster-to-target) fractal HDR Lightning Ribbon + 3 forked branches!
        kind: 'energy-beam',
        startOffset: { x: 0.45, y: strikeH, z: -0.35 },
        endOffset: { x: 0, y: 0.12, z: 0 },
        segments: 16,
        strands: 2,
        forks: 3,
        ribbonWidth: 0.2,
        jitterAmplitude: 0.56,
        coreColor: core,
        glowColor: glow,
        sparkSize: 0.34,
        duration: Math.min(dur, 0.95),
      },
      {
        // Blinding stepped-flicker plasma burst right at impact point
        kind: 'particles',
        motion: 'radial-burst',
        shadingMode: 'electric',
        blendMode: 'additive',
        stretched: true,
        count: 28,
        spawnRadius: 0.45,
        speedMin: 1.8,
        speedMax: 4.8,
        sizeStart: 0.65,
        sizeEnd: 0.18,
        gravity: -2.0,
        curlNoise: 6.5,
        colorStart: { r: 1.5, g: 2.2, b: 3.0, a: 1 },
        colorEnd: { r: 0.52, g: 0.34, b: 1.0, a: 0 },
        softFadeDistance: 0.3,
        duration: Math.min(dur, 0.85),
      },
      {
        // Ultra-fast velocity-stretched electric sparks spraying violently from ground impact!
        kind: 'particles',
        motion: 'radial-burst',
        shadingMode: 'spark',
        blendMode: 'additive',
        stretched: true,
        count: 64,
        spawnRadius: 0.25,
        speedMin: 5.0,
        speedMax: 12.2,
        sizeStart: 0.22,
        sizeEnd: 0.06,
        gravity: -16.0,
        curlNoise: 2.5,
        colorStart: { r: 2.2, g: 2.5, b: 3.2, a: 1 },
        colorEnd: { r: 0.34, g: 0.72, b: 1.0, a: 0 },
        softFadeDistance: 0.25,
        duration: Math.min(dur, 1.05),
      },
      {
        kind: 'distortion',
        mode: 'shockwave',
        offset: { x: 0, y: 0.45, z: 0 },
        startRadius: 0.4,
        endRadius: 4.2,
        strength: 1.35,
        ringColor: glow,
        ringIntensity: 1.8,
        chromatic: 0.55,
        duration: Math.min(dur, 0.72),
      },
      {
        kind: 'decal',
        pattern: 'crack',
        size: { x: 4.4, y: 1.8, z: 4.4 },
        color: { r: 0.05, g: 0.06, b: 0.1, a: 1 },
        emissiveColor: { r: 0.38, g: 0.84, b: 1.0, a: 1 },
        emissiveIntensity: 3.4,
        opacity: 0.94,
        duration: dur,
      },
    ],
  };
}
