import { clamp } from '@ure/math';
import type { Heightmap } from './heightmap';
import { PolarViewshedWorkspace } from './viewshed-polar';

export type ExtraHeightSampler = (worldX: number, worldZ: number) => number;

/**
 * Analytic cylindrical/circular vision blocker (tree trunk, stone pillar, tall rock, brush wall)
 * stamped directly into the viewshed blocker field in `O(r^2)` with sub-cell anti-skip dilation.
 */
export interface ViewshedOccluder {
  readonly id?: string | undefined;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
}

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
  /** Vertical clearance tolerance during horizon sweep (default `0.08`). */
  readonly bias?: number | undefined;
  /** Sub-cell radial sampling multiplier (default `1.25`). */
  readonly marchDensity?: number | undefined;
  /** Angular ray count for 2.5D Polar Horizon Shadowcasting (default `360`). */
  readonly polarRays?: number | undefined;
  /** Optional external obstacle height callback baked into the blocker grid. */
  readonly extraHeightAt?: ExtraHeightSampler | undefined;
  /** Optional analytic cylindrical occluders (forest trees, pillars, boulders) stamped into blocker grid. */
  readonly occluders?: readonly ViewshedOccluder[] | undefined;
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
 * Zero-allocation, pre-baked elevation & complex-forest viewshed solver over a `Heightmap` (ADR-0013).
 * Uses 2.5D Polar Horizon Shadowcasting (`O(rays * R)`) with analytic occluder stamping (forest trees,
 * pillars, boulders) and cyclic angular penumbra smoothing for high-FPS MOBA Fog of War.
 */
export class HeightmapViewshedSolver {
  public readonly heightmap: Heightmap;
  public readonly gridWidth: number;
  public readonly gridHeight: number;
  /** Output visibility field in `[0, 1]`, row-major (`gz * gridWidth + gx`). */
  public readonly visibility: Float32Array;

  private readonly groundHeights: Float32Array;
  private readonly blockerHeights: Float32Array;
  private readonly polar: PolarViewshedWorkspace;
  private readonly polarParams: {
    obsX: number;
    obsZ: number;
    obsGround: number;
    radius: number;
    innerRadius: number;
    eyeHeight: number;
    targetHeight: number;
    maxElevationGain: number | undefined;
    elevationBlend: number;
    tacticalDownhill: boolean;
    bias: number;
    gridWidth: number;
    gridHeight: number;
    originX: number;
    originZ: number;
    cellWorldX: number;
    cellWorldZ: number;
    maxWorldGroundHeight: number;
    groundHeights: Float32Array;
    blockerHeights: Float32Array;
    outVisibility: Float32Array;
  };
  private readonly cellWorldX: number;
  private readonly cellWorldZ: number;
  private readonly bias: number;
  private maxWorldGroundHeight = 0;

  public constructor(heightmap: Heightmap, options: HeightmapViewshedOptions = {}) {
    this.heightmap = heightmap;
    this.gridWidth = Math.max(8, Math.round(options.gridWidth ?? 64));
    this.gridHeight = Math.max(8, Math.round(options.gridHeight ?? 64));
    this.bias = options.bias ?? 0.08;

    const total = this.gridWidth * this.gridHeight;
    this.visibility = new Float32Array(total);
    this.groundHeights = new Float32Array(total);
    this.blockerHeights = new Float32Array(total);
    this.cellWorldX = heightmap.worldWidth / this.gridWidth;
    this.cellWorldZ = heightmap.worldDepth / this.gridHeight;
    const maxSteps = Math.max(64, Math.ceil(Math.max(this.gridWidth, this.gridHeight) * 1.4));
    this.polar = new PolarViewshedWorkspace(options.polarRays ?? 360, maxSteps);
    this.polarParams = {
      obsX: 0,
      obsZ: 0,
      obsGround: 0,
      radius: 0,
      innerRadius: 0,
      eyeHeight: 0.85,
      targetHeight: 0.35,
      maxElevationGain: undefined,
      elevationBlend: 0.35,
      tacticalDownhill: true,
      bias: this.bias,
      gridWidth: this.gridWidth,
      gridHeight: this.gridHeight,
      originX: heightmap.originX,
      originZ: heightmap.originZ,
      cellWorldX: this.cellWorldX,
      cellWorldZ: this.cellWorldZ,
      maxWorldGroundHeight: 0,
      groundHeights: this.groundHeights,
      blockerHeights: this.blockerHeights,
      outVisibility: this.visibility,
    };

    this.rebakeHeights(options.extraHeightAt, options.occluders);
  }

  /**
   * Re-sample cached ground and optional obstacle/forest blocker heights from the underlying heightmap.
   * Supports both generic callbacks (`extraHeightAt`) and high-density analytic `occluders` lists.
   */
  public rebakeHeights(
    extraHeightAt?: ExtraHeightSampler,
    occluders?: readonly ViewshedOccluder[],
  ): void {
    const hm = this.heightmap;
    const gw = this.gridWidth;
    const gh = this.gridHeight;
    let maxGround = -Infinity;
    for (let gz = 0; gz < gh; gz++) {
      const wz = hm.originZ + (gz + 0.5) * this.cellWorldZ;
      const row = gz * gw;
      for (let gx = 0; gx < gw; gx++) {
        const wx = hm.originX + (gx + 0.5) * this.cellWorldX;
        const g = hm.getHeightAt(wx, wz);
        if (g > maxGround) maxGround = g;
        const extra = extraHeightAt ? extraHeightAt(wx, wz) : 0;
        this.groundHeights[row + gx] = g;
        this.blockerHeights[row + gx] = g + Math.max(0, extra);
      }
    }
    this.maxWorldGroundHeight = Number.isFinite(maxGround) ? maxGround : 0;

    if (occluders && occluders.length > 0) {
      this.stampOccluders(occluders);
    }
  }

  /**
   * Incrementally stamp cylindrical vision occluders (e.g. GPU-instanced forest groves or spawned walls)
   * onto the blocker height field in `O(occluders * r^2)` with sub-cell dilation preventing thin-trunk leaks.
   */
  public stampOccluders(occluders: readonly ViewshedOccluder[]): void {
    const hm = this.heightmap;
    const gw = this.gridWidth;
    const gh = this.gridHeight;
    const invCellX = 1 / this.cellWorldX;
    const invCellZ = 1 / this.cellWorldZ;
    const subCellPad = Math.min(this.cellWorldX, this.cellWorldZ) * 0.25;

    for (let i = 0; i < occluders.length; i++) {
      const occ = occluders[i];
      if (!occ || occ.radius <= 0 || occ.height <= 0) continue;
      const effR = occ.radius + subCellPad;
      const effRSq = effR * effR;
      const minGx = Math.max(0, Math.floor((occ.x - effR - hm.originX) * invCellX));
      const maxGx = Math.min(gw - 1, Math.ceil((occ.x + effR - hm.originX) * invCellX));
      const minGz = Math.max(0, Math.floor((occ.z - effR - hm.originZ) * invCellZ));
      const maxGz = Math.min(gh - 1, Math.ceil((occ.z + effR - hm.originZ) * invCellZ));

      for (let gz = minGz; gz <= maxGz; gz++) {
        const wz = hm.originZ + (gz + 0.5) * this.cellWorldZ;
        const dz = wz - occ.z;
        const dzSq = dz * dz;
        const row = gz * gw;
        for (let gx = minGx; gx <= maxGx; gx++) {
          const wx = hm.originX + (gx + 0.5) * this.cellWorldX;
          const dx = wx - occ.x;
          if (dx * dx + dzSq <= effRSq) {
            const idx = row + gx;
            const topY = (this.groundHeights[idx] ?? 0) + occ.height;
            if (topY > (this.blockerHeights[idx] ?? 0)) {
              this.blockerHeights[idx] = topY;
            }
          }
        }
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
      const softEdge = clamp(obs.softEdge ?? 1.25, 0.05, radius);
      const innerRadius = Math.max(0, radius - softEdge);

      if (obs.flying) {
        const radiusSq = radius * radius;
        const innerRadiusSq = innerRadius * innerRadius;
        const invSoftEdge = 1 / Math.max(1e-6, radius - innerRadius);
        const minGz = Math.max(0, Math.floor((obs.z - radius - hm.originZ) * invCellZ));
        const maxGz = Math.min(gh - 1, Math.ceil((obs.z + radius - hm.originZ) * invCellZ));

        for (let gz = minGz; gz <= maxGz; gz++) {
          const wz = hm.originZ + (gz + 0.5) * this.cellWorldZ;
          const dz = wz - obs.z;
          const dzSq = dz * dz;
          if (dzSq > radiusSq) continue;
          const halfX = Math.sqrt(radiusSq - dzSq);
          const minGx = Math.max(0, Math.floor((obs.x - halfX - hm.originX) * invCellX));
          const maxGx = Math.min(gw - 1, Math.ceil((obs.x + halfX - hm.originX) * invCellX));
          const row = gz * gw;
          let wx = hm.originX + (minGx + 0.5) * this.cellWorldX;
          for (let gx = minGx; gx <= maxGx; gx++, wx += this.cellWorldX) {
            const dx = wx - obs.x;
            const distSq = dx * dx + dzSq;
            if (distSq > radiusSq) continue;
            const cellIdx = row + gx;
            if (distSq <= innerRadiusSq) {
              vis[cellIdx] = 1;
              continue;
            }
            const t = (Math.sqrt(distSq) - innerRadius) * invSoftEdge;
            const radial = 1 - t * t * (3 - 2 * t);
            if (radial > (vis[cellIdx] ?? 0)) {
              vis[cellIdx] = radial;
            }
          }
        }
        continue;
      }

      const pp = this.polarParams;
      pp.obsX = obs.x;
      pp.obsZ = obs.z;
      pp.obsGround = hm.getHeightAt(obs.x, obs.z);
      pp.radius = radius;
      pp.innerRadius = innerRadius;
      pp.eyeHeight = obs.eyeHeight ?? 0.85;
      pp.targetHeight = obs.targetHeight ?? 0.35;
      pp.maxElevationGain = obs.maxElevationGain;
      pp.elevationBlend = Math.max(0.05, obs.elevationBlend ?? 0.35);
      pp.tacticalDownhill = obs.tacticalDownhill ?? true;
      pp.maxWorldGroundHeight = this.maxWorldGroundHeight;
      this.polar.evaluateObserver(pp);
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
}
