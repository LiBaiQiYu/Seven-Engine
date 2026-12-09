import type { Vec3Like } from '@ure/math';
import type { ParticleCollisionFn, ParticleEmitterConfig } from './types';

/** Preset: fiery golden-orange HDR ember fountain with ground bounce (triggers Bloom cleanly). */
export function createEmberFountainConfig(
  id: string,
  position: Vec3Like,
  collisionFn?: ParticleCollisionFn | null,
): ParticleEmitterConfig {
  return {
    id,
    maxParticles: 600,
    position,
    shape: { kind: 'cone', radius: 0.22, angle: 0.42 },
    emissionRate: 95,
    minLifetime: 1.0,
    maxLifetime: 2.2,
    minSpeed: 2.4,
    maxSpeed: 4.8,
    velocityDirection: { x: 0, y: 1, z: 0 },
    velocitySpread: 0.25,
    acceleration: { x: 0, y: -5.4, z: 0 },
    drag: 0.25,
    minSize: 0.14,
    maxSize: 0.3,
    minAngularVelocity: -2.5,
    maxAngularVelocity: 2.5,
    colorOverLifetime: [
      { time: 0, color: { r: 2.6, g: 2.0, b: 0.9, a: 1 } },
      { time: 0.35, color: { r: 2.2, g: 0.85, b: 0.2, a: 0.95 } },
      { time: 0.75, color: { r: 1.1, g: 0.22, b: 0.08, a: 0.7 } },
      { time: 1, color: { r: 0.25, g: 0.05, b: 0.02, a: 0 } },
    ],
    sizeOverLifetime: [
      { time: 0, value: 0.55 },
      { time: 0.2, value: 1.1 },
      { time: 1, value: 0.12 },
    ],
    textureTilesX: 2,
    textureTilesY: 2,
    textureAnimCycles: 1,
    blendMode: 'additive',
    billboardMode: 'camera',
    collisionPlaneY: 0.04,
    collisionFn: collisionFn ?? null,
    bounceRestitution: 0.52,
    bounceFriction: 0.74,
    seed: 1337,
  };
}

/** Preset: gentle drifting cyan-white alpine snow / magic motes floating over the valley. */
export function createAlpineMotesConfig(
  id: string,
  position: Vec3Like,
  collisionFn?: ParticleCollisionFn | null,
): ParticleEmitterConfig {
  return {
    id,
    maxParticles: 400,
    position,
    shape: { kind: 'box', halfExtents: { x: 6.5, y: 1.2, z: 6.5 } },
    emissionRate: 55,
    minLifetime: 2.6,
    maxLifetime: 4.5,
    minSpeed: 0.35,
    maxSpeed: 0.85,
    velocityDirection: { x: 0.2, y: -0.85, z: 0.1 },
    velocitySpread: 0.4,
    acceleration: { x: 0.15, y: -0.25, z: 0.05 },
    drag: 0.35,
    minSize: 0.1,
    maxSize: 0.22,
    colorOverLifetime: [
      { time: 0, color: { r: 0.85, g: 0.95, b: 1.25, a: 0 } },
      { time: 0.2, color: { r: 0.95, g: 1.05, b: 1.35, a: 0.75 } },
      { time: 0.8, color: { r: 0.85, g: 0.95, b: 1.2, a: 0.65 } },
      { time: 1, color: { r: 0.8, g: 0.9, b: 1.0, a: 0 } },
    ],
    sizeOverLifetime: [
      { time: 0, value: 0.4 },
      { time: 0.5, value: 1.0 },
      { time: 1, value: 0.3 },
    ],
    textureTilesX: 2,
    textureTilesY: 2,
    textureAnimCycles: 0.5,
    blendMode: 'alpha',
    billboardMode: 'camera',
    collisionPlaneY: 0.02,
    collisionFn: collisionFn ?? null,
    bounceRestitution: 0.1,
    bounceFriction: 0.4,
    seed: 9001,
  };
}

/**
 * Generate a 2x2 RGBA8 procedural animated particle sprite-sheet atlas:
 * Frame 0: soft radial glow, Frame 1: 4-point star flare, Frame 2: crisp ember core, Frame 3: dissipating ring.
 */
export function createParticleSpriteAtlasBytes(tileSize: number = 32): {
  readonly width: number;
  readonly height: number;
  readonly tilesX: 2;
  readonly tilesY: 2;
  readonly data: Uint8Array;
} {
  const width = tileSize * 2;
  const height = tileSize * 2;
  const data = new Uint8Array(width * height * 4);

  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const frame = ty * 2 + tx;
      for (let py = 0; py < tileSize; py++) {
        for (let px = 0; px < tileSize; px++) {
          const u = ((px + 0.5) / tileSize) * 2 - 1;
          const v = ((py + 0.5) / tileSize) * 2 - 1;
          const r = Math.hypot(u, v);

          let alpha = 0;
          if (frame === 0) {
            alpha = Math.max(0, 1 - r);
            alpha = alpha * alpha;
          } else if (frame === 1) {
            const core = Math.max(0, 1 - r * 1.15);
            const cross = Math.max(
              Math.exp(-Math.abs(u) * 6.5) * Math.max(0, 1 - Math.abs(v)),
              Math.exp(-Math.abs(v) * 6.5) * Math.max(0, 1 - Math.abs(u)),
            );
            alpha = Math.min(1, core * core * 0.9 + cross * 0.75);
          } else if (frame === 2) {
            alpha = Math.max(0, 1 - r * r);
            alpha = alpha * alpha * alpha;
          } else {
            const ring = Math.exp(-Math.pow((r - 0.52) * 5.2, 2));
            const fade = Math.max(0, 1 - r);
            alpha = Math.min(1, ring * 0.85 + fade * fade * 0.35);
          }

          const gx = tx * tileSize + px;
          const gy = ty * tileSize + py;
          const off = (gy * width + gx) * 4;
          data[off] = 255;
          data[off + 1] = 255;
          data[off + 2] = 255;
          data[off + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
        }
      }
    }
  }

  return { width, height, tilesX: 2, tilesY: 2, data };
}
