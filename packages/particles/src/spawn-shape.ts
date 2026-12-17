import { type SeededRandom, clamp } from '@ure/math';
import type { EmitterShape } from './types';

export interface SpawnSampleOut {
  ox: number;
  oy: number;
  oz: number;
  dirX: number;
  dirY: number;
  dirZ: number;
}

/**
 * Zero-GC emitter shape sampler writing local spawn offset `(ox, oy, oz)` and
 * initial direction `(dirX, dirY, dirZ)` directly into `out`.
 */
export function sampleEmitterShape(
  shape: EmitterShape,
  rng: SeededRandom,
  defaultDirX: number,
  defaultDirY: number,
  defaultDirZ: number,
  out: SpawnSampleOut,
): void {
  out.ox = 0;
  out.oy = 0;
  out.oz = 0;
  out.dirX = defaultDirX;
  out.dirY = defaultDirY;
  out.dirZ = defaultDirZ;

  if (shape.kind === 'sphere' || shape.kind === 'sphereShell') {
    const u = rng.nextFloat() * Math.PI * 2;
    const v = rng.nextRange(-1, 1);
    const s = Math.sqrt(Math.max(0, 1 - v * v));
    const nx = Math.cos(u) * s;
    const ny = v;
    const nz = Math.sin(u) * s;

    const rMax = Math.max(0, shape.radius);
    let rMin: number;
    let radial: boolean;
    if (shape.kind === 'sphereShell') {
      const thickness = Math.max(0, shape.thickness ?? 0);
      rMin = Math.max(0, rMax - thickness);
      radial = shape.radialVelocity ?? true;
    } else {
      const ratio = clamp(shape.radiusRange ?? 0, 0, 1);
      rMin = rMax * ratio;
      radial = shape.radialVelocity ?? false;
    }

    let r: number;
    if (rMin >= rMax - 1e-6) {
      r = rMax;
    } else {
      const rMin3 = rMin * rMin * rMin;
      const rMax3 = rMax * rMax * rMax;
      r = Math.cbrt(rMin3 + rng.nextFloat() * (rMax3 - rMin3));
    }

    out.ox = nx * r;
    out.oy = ny * r;
    out.oz = nz * r;
    if (radial) {
      out.dirX = nx;
      out.dirY = ny;
      out.dirZ = nz;
    }
    return;
  }

  if (shape.kind === 'cone') {
    const theta = rng.nextFloat() * Math.PI * 2;
    const r = shape.radius * Math.sqrt(rng.nextFloat());
    out.ox = Math.cos(theta) * r;
    out.oz = Math.sin(theta) * r;
    const tilt = Math.tan(shape.angle) * rng.nextFloat();
    out.dirX += Math.cos(theta) * tilt;
    out.dirZ += Math.sin(theta) * tilt;
    return;
  }

  if (shape.kind === 'box') {
    out.ox = rng.nextRange(-shape.halfExtents.x, shape.halfExtents.x);
    out.oy = rng.nextRange(-shape.halfExtents.y, shape.halfExtents.y);
    out.oz = rng.nextRange(-shape.halfExtents.z, shape.halfExtents.z);
  }
}
