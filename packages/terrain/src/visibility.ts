import { clamp, smoothstep } from '@ure/math';
import type { Heightmap } from './heightmap';

export type ExtraHeightSampler = (worldX: number, worldZ: number) => number;

export interface HeightmapLosOptions {
  /** World-unit sampling interval along XZ segment (defaults to half a heightmap cell). */
  readonly stepSize?: number | undefined;
  /** Vertical clearance tolerance preventing grazing self-occlusion (default `0.06`). */
  readonly bias?: number | undefined;
  /** Optional external obstacle height (walls, pillars, foliage) added on top of terrain elevation. */
  readonly extraHeightAt?: ExtraHeightSampler | undefined;
}

export interface HeightmapLosResult {
  readonly visible: boolean;
  /** Normalized `[0, 1]` parameter along the segment where occlusion first occurred (`1` if visible). */
  readonly occluderT: number;
  /** Peak amount by which terrain/obstacle rose above the sightline (`0` if visible). */
  readonly maxExcessHeight: number;
}

export interface ViewshedObserver {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  /** Observer eye offset above local terrain height (default `0.85`). */
  readonly eyeHeight?: number | undefined;
  /** Target sample height offset above target terrain height (default `0.35`). */
  readonly targetHeight?: number | undefined;
  /**
   * Optional maximum elevation gain above observer ground that remains visible.
   * Targets higher than `observerGround + maxElevationGain` smoothly fall into elevation shadow
   * unless `flying` is enabled.
   */
  readonly maxElevationGain?: number | undefined;
  /** Soft vertical blend band above `maxElevationGain` (default `0.35`). */
  readonly elevationBlend?: number | undefined;
  /** Radial soft edge width near `radius` (default `1.25`). */
  readonly softEdge?: number | undefined;
  /** When `true`, bypasses terrain elevation and obstacle occlusion (aerial/unobstructed sight). */
  readonly flying?: boolean | undefined;
  /**
   * When `true` (default), terrain at or below the observer's own standing elevation does not
   * self-occlude downhill sightlines over cliff lips (tactical top-down viewshed), while taller
   * ridges and obstacles still cast full shadows. Set `false` for strict first-person 3D horizon occlusion.
   */
  readonly tacticalDownhill?: boolean | undefined;
}

export interface HeightmapViewshedOptions {
  readonly gridWidth?: number | undefined;
  readonly gridHeight?: number | undefined;
  /** Vertical clearance tolerance during grid ray-march (default `0.08`). */
  readonly bias?: number | undefined;
  /** Sub-cell marching density multiplier (default `1.25`). */
  readonly marchDensity?: number | undefined;
  /** Optional external obstacle height callback baked into the blocker grid. */
  readonly extraHeightAt?: ExtraHeightSampler | undefined;
}

/**
 * Check exact 3D line-of-sight between two world points over a `Heightmap` (plus optional
 * external obstacle height callback) with zero heap allocations on the inner march (ADR-0013).
 */
export function checkHeightmapLineOfSight(
  heightmap: Heightmap,
  fromX: number,
  fromY: number,
  fromZ: number,
  toX: number,
  toY: number,
  toZ: number,
  options: HeightmapLosOptions = {},
): HeightmapLosResult {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const dz = toZ - fromZ;
  const horizDist = Math.hypot(dx, dz);
  if (horizDist <= 1e-4) {
    return { visible: true, occluderT: 1, maxExcessHeight: 0 };
  }

  const defaultStep = Math.max(0.1, 0.5 * Math.min(heightmap.cellSizeX, heightmap.cellSizeZ));
  const stepSize = Math.max(0.05, options.stepSize ?? defaultStep);
  const bias = options.bias ?? 0.06;
  const extra = options.extraHeightAt;
  const steps = Math.max(2, Math.ceil(horizDist / stepSize));

  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const sx = fromX + dx * t;
    const sz = fromZ + dz * t;
    const rayY = fromY + dy * t;
    let surfaceY = heightmap.getHeightAt(sx, sz);
    if (extra) surfaceY += extra(sx, sz);
    const excess = surfaceY - rayY;
    if (excess > bias) {
      return { visible: false, occluderT: t, maxExcessHeight: excess };
    }
  }

  return { visible: true, occluderT: 1, maxExcessHeight: 0 };
}

/**
 * Zero-allocation, pre-baked elevation & obstacle viewshed grid solver over a `Heightmap` (ADR-0013).
 * Computes smooth `[0, 1]` visibility values respecting distance falloff, high-ground elevation
 * cliffs, 3D terrain horizon occlusion, and external obstacle shadows.
 */
export class HeightmapViewshedSolver {
  public readonly heightmap: Heightmap;
  public readonly gridWidth: number;
  public readonly gridHeight: number;
  /** Output visibility field in `[0, 1]`, row-major (`gz * gridWidth + gx`). */
  public readonly visibility: Float32Array;

  private readonly groundHeights: Float32Array;
  private readonly blockerHeights: Float32Array;
  private readonly cellWorldX: number;
  private readonly cellWorldZ: number;
  private readonly bias: number;
  private readonly marchDensity: number;

  public constructor(heightmap: Heightmap, options: HeightmapViewshedOptions = {}) {
    this.heightmap = heightmap;
    this.gridWidth = Math.max(8, Math.round(options.gridWidth ?? 64));
    this.gridHeight = Math.max(8, Math.round(options.gridHeight ?? 64));
    this.bias = options.bias ?? 0.08;
    this.marchDensity = Math.max(0.5, options.marchDensity ?? 1.25);

    const total = this.gridWidth * this.gridHeight;
    this.visibility = new Float32Array(total);
    this.groundHeights = new Float32Array(total);
    this.blockerHeights = new Float32Array(total);
    this.cellWorldX = heightmap.worldWidth / this.gridWidth;
    this.cellWorldZ = heightmap.worldDepth / this.gridHeight;

    this.rebakeHeights(options.extraHeightAt);
  }

  /** Re-sample cached ground and optional obstacle blocker heights from the underlying heightmap. */
  public rebakeHeights(extraHeightAt?: ExtraHeightSampler): void {
    const hm = this.heightmap;
    const gw = this.gridWidth;
    const gh = this.gridHeight;
    for (let gz = 0; gz < gh; gz++) {
      const wz = hm.originZ + (gz + 0.5) * this.cellWorldZ;
      const row = gz * gw;
      for (let gx = 0; gx < gw; gx++) {
        const wx = hm.originX + (gx + 0.5) * this.cellWorldX;
        const g = hm.getHeightAt(wx, wz);
        const extra = extraHeightAt ? extraHeightAt(wx, wz) : 0;
        this.groundHeights[row + gx] = g;
        this.blockerHeights[row + gx] = g + Math.max(0, extra);
      }
    }
  }

  /**
   * Recompute the `[0, 1]` visibility grid for all observers with zero heap allocations.
   * Returns `this.visibility`.
   */
  public evaluate(observers: readonly ViewshedObserver[]): Float32Array {
    const vis = this.visibility;
    vis.fill(0);

    const hm = this.heightmap;
    const gw = this.gridWidth;
    const gh = this.gridHeight;
    const invCellX = 1 / this.cellWorldX;
    const invCellZ = 1 / this.cellWorldZ;

    for (let o = 0; o < observers.length; o++) {
      const obs = observers[o];
      if (!obs || obs.radius <= 0) continue;

      const radius = obs.radius;
      const radiusSq = radius * radius;
      const softEdge = clamp(obs.softEdge ?? 1.25, 0.05, radius);
      const innerRadius = Math.max(0, radius - softEdge);
      const eyeHeight = obs.eyeHeight ?? 0.85;
      const targetHeight = obs.targetHeight ?? 0.35;
      const maxGain = obs.maxElevationGain;
      const elevBlend = Math.max(0.05, obs.elevationBlend ?? 0.35);
      const flying = Boolean(obs.flying);
      const tacticalDownhill = obs.tacticalDownhill ?? true;

      const obsGround = hm.getHeightAt(obs.x, obs.z);
      const eyeY = obsGround + eyeHeight;
      const obsGx = (obs.x - hm.originX) * invCellX - 0.5;
      const obsGz = (obs.z - hm.originZ) * invCellZ - 0.5;

      const minGx = Math.max(0, Math.floor((obs.x - radius - hm.originX) * invCellX));
      const maxGx = Math.min(gw - 1, Math.ceil((obs.x + radius - hm.originX) * invCellX));
      const minGz = Math.max(0, Math.floor((obs.z - radius - hm.originZ) * invCellZ));
      const maxGz = Math.min(gh - 1, Math.ceil((obs.z + radius - hm.originZ) * invCellZ));

      for (let gz = minGz; gz <= maxGz; gz++) {
        const wz = hm.originZ + (gz + 0.5) * this.cellWorldZ;
        const dz = wz - obs.z;
        const dzSq = dz * dz;
        const row = gz * gw;

        for (let gx = minGx; gx <= maxGx; gx++) {
          const wx = hm.originX + (gx + 0.5) * this.cellWorldX;
          const dx = wx - obs.x;
          const distSq = dx * dx + dzSq;
          if (distSq > radiusSq) continue;

          const dist = Math.sqrt(distSq);
          const radial = dist <= innerRadius ? 1 : 1 - smoothstep(innerRadius, radius, dist);
          const cellIdx = row + gx;
          if (radial <= (vis[cellIdx] ?? 0)) continue;

          if (flying) {
            vis[cellIdx] = radial;
            continue;
          }

          const cellGround = this.groundHeights[cellIdx] ?? 0;
          let elevFactor = 1;
          if (maxGain !== undefined) {
            const gain = cellGround - obsGround;
            if (gain > maxGain + elevBlend) continue;
            if (gain > maxGain) {
              elevFactor = 1 - smoothstep(maxGain, maxGain + elevBlend, gain);
            }
          }

          const candidate = radial * elevFactor;
          if (candidate <= (vis[cellIdx] ?? 0)) continue;

          const targetY = cellGround + targetHeight;
          const minFloorY = tacticalDownhill ? obsGround + 0.15 : -Infinity;
          const occluded = this.isGridSegmentOccluded(
            obsGx,
            eyeY,
            obsGz,
            gx,
            targetY,
            gz,
            minFloorY,
          );
          if (!occluded) {
            vis[cellIdx] = candidate;
          }
        }
      }
    }

    return vis;
  }

  /** Fast bilinear visibility query at arbitrary world `(x, z)` in `[0, 1]`. */
  public sampleVisibility(worldX: number, worldZ: number): number {
    const hm = this.heightmap;
    const fx = clamp((worldX - hm.originX) / this.cellWorldX - 0.5, 0, this.gridWidth - 1);
    const fz = clamp((worldZ - hm.originZ) / this.cellWorldZ - 0.5, 0, this.gridHeight - 1);
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const x1 = Math.min(this.gridWidth - 1, x0 + 1);
    const z1 = Math.min(this.gridHeight - 1, z0 + 1);
    const tx = fx - x0;
    const tz = fz - z0;

    const gw = this.gridWidth;
    const v00 = this.visibility[z0 * gw + x0] ?? 0;
    const v10 = this.visibility[z0 * gw + x1] ?? 0;
    const v01 = this.visibility[z1 * gw + x0] ?? 0;
    const v11 = this.visibility[z1 * gw + x1] ?? 0;
    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    return a + (b - a) * tz;
  }

  public isVisible(worldX: number, worldZ: number, threshold: number = 0.25): boolean {
    return this.sampleVisibility(worldX, worldZ) >= threshold;
  }

  private isGridSegmentOccluded(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    minFloorY: number,
  ): boolean {
    const dgx = bx - ax;
    const dgz = bz - az;
    const gridDist = Math.hypot(dgx, dgz);
    if (gridDist < 1.15) return false;

    const steps = Math.max(2, Math.ceil(gridDist * this.marchDensity));
    const dy = by - ay;
    const gw = this.gridWidth;
    const gh = this.gridHeight;
    const blockers = this.blockerHeights;

    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const sx = clamp(ax + dgx * t, 0, gw - 1);
      const sz = clamp(az + dgz * t, 0, gh - 1);
      const ix = Math.round(sx);
      const iz = Math.round(sz);
      // Skip the endpoint cell itself so cliff faces and obstacles remain visible
      if (ix === bx && iz === bz) continue;

      const blockerY = blockers[iz * gw + ix] ?? 0;
      const rayY = ay + dy * t;
      const effectiveRayY = rayY > minFloorY ? rayY : minFloorY;
      if (blockerY > effectiveRayY + this.bias) {
        return true;
      }
    }

    return false;
  }
}
