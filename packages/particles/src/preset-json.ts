import type { Vec3Like } from '@ure/math';
import { ParticleEmitter } from './emitter';
import type {
  EmitterShape,
  ParticleBillboardMode,
  ParticleBlendMode,
  ParticleEmitterConfig,
  ParticleShadingMode,
} from './types';

export type ParticlePresetEmitterJson = Omit<
  ParticleEmitterConfig,
  'collisionFn' | 'externalForceFn'
> & {
  /** Optional texture asset identifier (e.g. `'sun-surface'`, `'sun-flare'`, `'sun-corona'`). */
  readonly textureKey?: string | undefined;
};

export interface ParticlePresetSetJson {
  readonly version: 1;
  readonly name: string;
  readonly emitters: readonly ParticlePresetEmitterJson[];
}

export interface InstantiatePresetOptions {
  readonly position?: Vec3Like | undefined;
  readonly seedOffset?: number | undefined;
}

export interface InstantiatedParticlePreset {
  readonly name: string;
  readonly emitters: ParticleEmitter[];
  readonly textureKeys: readonly (string | undefined)[];
}

const BLEND_MODES: readonly ParticleBlendMode[] = ['additive', 'alpha', 'premultiplied'];
const BILLBOARD_MODES: readonly ParticleBillboardMode[] = ['camera', 'stretched', 'aligned'];
const SHADING_MODES: readonly ParticleShadingMode[] = [
  'standard',
  'fire',
  'smoke',
  'spark',
  'frost',
  'electric',
];
const SHAPE_KINDS = ['point', 'sphere', 'sphereShell', 'cone', 'box'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validateShape(shape: unknown, label: string): EmitterShape {
  if (!isRecord(shape) || typeof shape['kind'] !== 'string') {
    throw new TypeError(`${label}.shape must be an object with a valid "kind".`);
  }
  const kind = shape['kind'];
  if (!(SHAPE_KINDS as readonly string[]).includes(kind)) {
    throw new TypeError(`${label}.shape.kind "${kind}" is not supported.`);
  }
  if (kind === 'sphere' || kind === 'sphereShell') {
    if (typeof shape['radius'] !== 'number' || !Number.isFinite(shape['radius'])) {
      throw new TypeError(`${label}.shape.radius must be a finite number.`);
    }
  } else if (kind === 'cone') {
    if (typeof shape['radius'] !== 'number' || typeof shape['angle'] !== 'number') {
      throw new TypeError(`${label}.shape (cone) requires finite numeric radius and angle.`);
    }
  } else if (kind === 'box') {
    const he = shape['halfExtents'];
    if (
      !isRecord(he) ||
      typeof he['x'] !== 'number' ||
      typeof he['y'] !== 'number' ||
      typeof he['z'] !== 'number'
    ) {
      throw new TypeError(`${label}.shape (box) requires halfExtents { x, y, z }.`);
    }
  }
  return shape as unknown as EmitterShape;
}

function validateEmitterJson(raw: unknown, index: number): ParticlePresetEmitterJson {
  const label = `emitters[${index}]`;
  if (!isRecord(raw) || typeof raw['id'] !== 'string' || raw['id'].trim().length === 0) {
    throw new TypeError(`${label} must be an object with a non-empty string "id".`);
  }
  if (raw['shape'] !== undefined) validateShape(raw['shape'], label);
  if (
    raw['blendMode'] !== undefined &&
    !(BLEND_MODES as readonly string[]).includes(String(raw['blendMode']))
  ) {
    throw new TypeError(`${label}.blendMode "${String(raw['blendMode'])}" is invalid.`);
  }
  if (
    raw['billboardMode'] !== undefined &&
    !(BILLBOARD_MODES as readonly string[]).includes(String(raw['billboardMode']))
  ) {
    throw new TypeError(`${label}.billboardMode "${String(raw['billboardMode'])}" is invalid.`);
  }
  if (
    raw['shadingMode'] !== undefined &&
    !(SHADING_MODES as readonly string[]).includes(String(raw['shadingMode']))
  ) {
    throw new TypeError(`${label}.shadingMode "${String(raw['shadingMode'])}" is invalid.`);
  }
  return raw as unknown as ParticlePresetEmitterJson;
}

/** Convert a runtime `ParticleEmitterConfig` into a JSON-serializable preset emitter entry. */
export function serializeEmitterConfig(
  config: ParticleEmitterConfig,
  textureKey?: string,
): ParticlePresetEmitterJson {
  const { collisionFn: _c, externalForceFn: _f, ...rest } = config;
  return textureKey !== undefined ? { ...rest, textureKey } : { ...rest };
}

/** Parse and validate a declarative multi-layer particle preset JSON string or object. */
export function parseParticlePresetJson(input: string | unknown): ParticlePresetSetJson {
  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch (err) {
      throw new TypeError(
        `Invalid particle preset JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (!isRecord(parsed)) {
    throw new TypeError('Particle preset must be a JSON object.');
  }
  if (parsed['version'] !== 1) {
    throw new TypeError(
      `Unsupported particle preset version: ${String(parsed['version'])} (expected 1).`,
    );
  }
  if (typeof parsed['name'] !== 'string' || parsed['name'].trim().length === 0) {
    throw new TypeError('Particle preset requires a non-empty string "name".');
  }
  if (!Array.isArray(parsed['emitters']) || parsed['emitters'].length === 0) {
    throw new TypeError('Particle preset requires a non-empty "emitters" array.');
  }
  const emitters = parsed['emitters'].map((entry, i) => validateEmitterJson(entry, i));
  return { version: 1, name: parsed['name'], emitters };
}

/** Instantiate all layered `ParticleEmitter`s from a validated preset JSON string or object. */
export function instantiateParticlePreset(
  input: string | ParticlePresetSetJson,
  options: InstantiatePresetOptions = {},
): InstantiatedParticlePreset {
  const preset = parseParticlePresetJson(input);
  const offset = options.position;
  const seedOffset = options.seedOffset ?? 0;
  const emitters: ParticleEmitter[] = [];
  const textureKeys: (string | undefined)[] = [];

  for (let i = 0; i < preset.emitters.length; i++) {
    const entry = preset.emitters[i];
    if (!entry) continue;
    const basePos = entry.position ?? { x: 0, y: 0, z: 0 };
    const position: Vec3Like = offset
      ? { x: basePos.x + offset.x, y: basePos.y + offset.y, z: basePos.z + offset.z }
      : basePos;
    const seed = (entry.seed ?? 2026 + i * 97) + seedOffset;
    emitters.push(new ParticleEmitter({ ...entry, position, seed }));
    textureKeys.push(entry.textureKey);
  }
  return { name: preset.name, emitters, textureKeys };
}

/**
 * Built-in 3-layer Particle Sun preset JSON (surface convection shell + anisotropic solar flares +
 * soft additive corona), prewarmed for immediate frame-1 steady state.
 */
export function createSunPresetJson(radius: number = 1.0): ParticlePresetSetJson {
  const r = Math.max(0.1, radius);
  return {
    version: 1,
    name: 'sun',
    emitters: [
      {
        id: 'sun-surface',
        textureKey: 'sun-surface',
        maxParticles: 420,
        shape: { kind: 'sphereShell', radius: r, thickness: r * 0.04, radialVelocity: true },
        emissionRate: 140,
        minLifetime: 2.0,
        maxLifetime: 3.0,
        minSpeed: 0.01,
        maxSpeed: 0.04,
        velocitySpread: 0.15,
        acceleration: { x: 0, y: 0, z: 0 },
        drag: 0.2,
        minSize: r * 0.42,
        maxSize: r * 0.68,
        minScaleX: 0.9,
        maxScaleX: 1.15,
        minScaleY: 0.9,
        maxScaleY: 1.15,
        minAngularVelocity: -0.45,
        maxAngularVelocity: 0.45,
        colorOverLifetime: [
          { time: 0, color: { r: 1.0, g: 0.95, b: 0.65, a: 0 } },
          { time: 0.2, color: { r: 1.0, g: 0.78, b: 0.25, a: 0.9 } },
          { time: 0.7, color: { r: 0.95, g: 0.34, b: 0.06, a: 0.85 } },
          { time: 1, color: { r: 0.45, g: 0.08, b: 0.02, a: 0 } },
        ],
        sizeOverLifetime: [
          { time: 0, value: 0.7 },
          { time: 0.5, value: 1.05 },
          { time: 1, value: 0.85 },
        ],
        blendMode: 'additive',
        billboardMode: 'camera',
        shadingMode: 'fire',
        prewarmSeconds: 3.0,
        seed: 7001,
      },
      {
        id: 'sun-flares',
        textureKey: 'sun-flare',
        maxParticles: 160,
        shape: { kind: 'sphereShell', radius: r * 1.02, thickness: r * 0.03, radialVelocity: true },
        emissionRate: 48,
        minLifetime: 1.6,
        maxLifetime: 2.8,
        minSpeed: r * 0.08,
        maxSpeed: r * 0.22,
        velocitySpread: 0.25,
        acceleration: { x: 0, y: 0, z: 0 },
        drag: 0.45,
        minSize: r * 0.35,
        maxSize: r * 0.62,
        minScaleX: 0.45,
        maxScaleX: 0.75,
        minScaleY: 1.4,
        maxScaleY: 2.35,
        scaleYOverLifetime: [
          { time: 0, value: 0.6 },
          { time: 0.45, value: 1.25 },
          { time: 1, value: 0.5 },
        ],
        minAngularVelocity: -0.35,
        maxAngularVelocity: 0.35,
        colorOverLifetime: [
          { time: 0, color: { r: 1.0, g: 0.88, b: 0.48, a: 0 } },
          { time: 0.25, color: { r: 1.0, g: 0.55, b: 0.14, a: 0.78 } },
          { time: 1, color: { r: 0.7, g: 0.14, b: 0.03, a: 0 } },
        ],
        blendMode: 'additive',
        billboardMode: 'camera',
        shadingMode: 'fire',
        prewarmSeconds: 3.0,
        seed: 7002,
      },
      {
        id: 'sun-corona',
        textureKey: 'sun-corona',
        maxParticles: 64,
        shape: { kind: 'sphereShell', radius: r * 0.96, thickness: r * 0.06, radialVelocity: true },
        emissionRate: 18,
        minLifetime: 2.4,
        maxLifetime: 3.6,
        minSpeed: 0.01,
        maxSpeed: 0.03,
        velocitySpread: 0.1,
        acceleration: { x: 0, y: 0, z: 0 },
        drag: 0.15,
        minSize: r * 1.1,
        maxSize: r * 1.65,
        minScaleX: 1.0,
        maxScaleX: 1.25,
        minScaleY: 0.85,
        maxScaleY: 1.1,
        minAngularVelocity: -0.15,
        maxAngularVelocity: 0.15,
        colorOverLifetime: [
          { time: 0, color: { r: 1.0, g: 0.65, b: 0.18, a: 0 } },
          { time: 0.4, color: { r: 1.0, g: 0.46, b: 0.1, a: 0.26 } },
          { time: 1, color: { r: 0.65, g: 0.16, b: 0.02, a: 0 } },
        ],
        blendMode: 'additive',
        billboardMode: 'camera',
        shadingMode: 'standard',
        prewarmSeconds: 3.5,
        seed: 7003,
      },
    ],
  };
}
