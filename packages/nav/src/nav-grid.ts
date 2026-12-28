import { clamp } from '@ure/math';
import type { NavGridOptions, NavObstacleCircle, NavPoint2DMutable } from './contracts';

interface StampedObstacleRecord {
  readonly obstacle: NavObstacleCircle;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/**
 * Compact typed-array 2.5D navigation grid (ADR-0027):
 * - Separates static terrain walkability/cost from reference-counted dynamic circular obstacles
 * - Supports `O(r^2)` incremental obstacle insertion/removal (e.g. trees, walls, skill barriers)
 * - Provides strict corner-safe supercover line-of-sight queries for path string-pulling
 */
export class NavGrid {
  public readonly width: number;
  public readonly height: number;
  public readonly worldWidth: number;
  public readonly worldDepth: number;
  public readonly originX: number;
  public readonly originZ: number;
  public readonly cellSizeX: number;
  public readonly cellSizeZ: number;

  /** Static base traversal cost (`0` = blocked, `10..250` = fixed-point `1.0..25.0x` cost). */
  public readonly baseCost: Uint8Array;
  /** Reference count of active dynamic obstacles overlapping each cell (`> 0` = blocked). */
  public readonly dynamicBlockCount: Uint16Array;

  private readonly dynamicObstacles = new Map<string, StampedObstacleRecord>();
  private _version = 1;

  public constructor(options: NavGridOptions) {
    this.width = Math.max(4, Math.round(options.width));
    this.height = Math.max(4, Math.round(options.height));
    this.worldWidth = Math.max(1e-3, options.worldWidth);
    this.worldDepth = Math.max(1e-3, options.worldDepth);
    this.originX = options.originX ?? -this.worldWidth * 0.5;
    this.originZ = options.originZ ?? -this.worldDepth * 0.5;
    this.cellSizeX = this.worldWidth / this.width;
    this.cellSizeZ = this.worldDepth / this.height;

    const total = this.width * this.height;
    this.baseCost = new Uint8Array(total);
    this.dynamicBlockCount = new Uint16Array(total);

    this.rebakeStatic(options.walkableSampler, options.costSampler);
  }

  public get version(): number {
    return this._version;
  }

  public rebakeStatic(
    walkableSampler?: (worldX: number, worldZ: number) => boolean,
    costSampler?: (worldX: number, worldZ: number) => number,
  ): void {
    const w = this.width;
    const h = this.height;
    for (let gz = 0; gz < h; gz++) {
      const wz = this.originZ + (gz + 0.5) * this.cellSizeZ;
      const row = gz * w;
      for (let gx = 0; gx < w; gx++) {
        const wx = this.originX + (gx + 0.5) * this.cellSizeX;
        const walkable = walkableSampler ? walkableSampler(wx, wz) : true;
        if (!walkable) {
          this.baseCost[row + gx] = 0;
          continue;
        }
        const rawCost = costSampler ? costSampler(wx, wz) : 1;
        if (!Number.isFinite(rawCost) || rawCost <= 0) {
          this.baseCost[row + gx] = 0;
        } else {
          this.baseCost[row + gx] = clamp(Math.round(rawCost * 10), 10, 250);
        }
      }
    }
    this._version++;
  }

  public inBounds(gx: number, gz: number): boolean {
    return gx >= 0 && gx < this.width && gz >= 0 && gz < this.height;
  }

  public worldToCellX(worldX: number): number {
    return clamp(Math.floor((worldX - this.originX) / this.cellSizeX), 0, this.width - 1);
  }

  public worldToCellZ(worldZ: number): number {
    return clamp(Math.floor((worldZ - this.originZ) / this.cellSizeZ), 0, this.height - 1);
  }

  public cellToWorld(gx: number, gz: number, out: NavPoint2DMutable): NavPoint2DMutable {
    out.x = this.originX + (gx + 0.5) * this.cellSizeX;
    out.z = this.originZ + (gz + 0.5) * this.cellSizeZ;
    return out;
  }

  public isCellWalkable(gx: number, gz: number): boolean {
    if (gx < 0 || gx >= this.width || gz < 0 || gz >= this.height) return false;
    const idx = gz * this.width + gx;
    return (this.baseCost[idx] ?? 0) > 0 && (this.dynamicBlockCount[idx] ?? 0) === 0;
  }

  public isWorldWalkable(worldX: number, worldZ: number): boolean {
    if (
      worldX < this.originX ||
      worldX > this.originX + this.worldWidth ||
      worldZ < this.originZ ||
      worldZ > this.originZ + this.worldDepth
    ) {
      return false;
    }
    return this.isCellWalkable(this.worldToCellX(worldX), this.worldToCellZ(worldZ));
  }

  /** Normalized traversal cost multiplier (`>= 1.0`, or `Infinity` if blocked). */
  public getCellCost(gx: number, gz: number): number {
    if (gx < 0 || gx >= this.width || gz < 0 || gz >= this.height) return Infinity;
    const idx = gz * this.width + gx;
    const base = this.baseCost[idx] ?? 0;
    if (base === 0 || (this.dynamicBlockCount[idx] ?? 0) > 0) return Infinity;
    return base * 0.1;
  }

  public setCellCost(gx: number, gz: number, costMultiplier: number): void {
    if (!this.inBounds(gx, gz)) return;
    const idx = gz * this.width + gx;
    this.baseCost[idx] =
      !Number.isFinite(costMultiplier) || costMultiplier <= 0
        ? 0
        : clamp(Math.round(costMultiplier * 10), 10, 250);
    this._version++;
  }

  public addDynamicObstacle(obstacle: NavObstacleCircle): void {
    if (this.dynamicObstacles.has(obstacle.id)) {
      this.removeDynamicObstacle(obstacle.id);
    }
    const r = Math.max(0, obstacle.radius);
    const minX = clamp(
      Math.floor((obstacle.x - r - this.originX) / this.cellSizeX),
      0,
      this.width - 1,
    );
    const maxX = clamp(
      Math.floor((obstacle.x + r - this.originX) / this.cellSizeX),
      0,
      this.width - 1,
    );
    const minZ = clamp(
      Math.floor((obstacle.z - r - this.originZ) / this.cellSizeZ),
      0,
      this.height - 1,
    );
    const maxZ = clamp(
      Math.floor((obstacle.z + r - this.originZ) / this.cellSizeZ),
      0,
      this.height - 1,
    );
    const rSq = r * r;

    for (let gz = minZ; gz <= maxZ; gz++) {
      const wz = this.originZ + (gz + 0.5) * this.cellSizeZ;
      const dz = wz - obstacle.z;
      const dzSq = dz * dz;
      const row = gz * this.width;
      for (let gx = minX; gx <= maxX; gx++) {
        const wx = this.originX + (gx + 0.5) * this.cellSizeX;
        const dx = wx - obstacle.x;
        if (dx * dx + dzSq <= rSq) {
          const idx = row + gx;
          this.dynamicBlockCount[idx] = Math.min(65535, (this.dynamicBlockCount[idx] ?? 0) + 1);
        }
      }
    }

    this.dynamicObstacles.set(obstacle.id, { obstacle, minX, maxX, minZ, maxZ });
    this._version++;
  }

  public removeDynamicObstacle(id: string): boolean {
    const rec = this.dynamicObstacles.get(id);
    if (!rec) return false;
    const { obstacle, minX, maxX, minZ, maxZ } = rec;
    const rSq = obstacle.radius * obstacle.radius;

    for (let gz = minZ; gz <= maxZ; gz++) {
      const wz = this.originZ + (gz + 0.5) * this.cellSizeZ;
      const dz = wz - obstacle.z;
      const dzSq = dz * dz;
      const row = gz * this.width;
      for (let gx = minX; gx <= maxX; gx++) {
        const wx = this.originX + (gx + 0.5) * this.cellSizeX;
        const dx = wx - obstacle.x;
        if (dx * dx + dzSq <= rSq) {
          const idx = row + gx;
          const prev = this.dynamicBlockCount[idx] ?? 0;
          if (prev > 0) this.dynamicBlockCount[idx] = prev - 1;
        }
      }
    }

    this.dynamicObstacles.delete(id);
    this._version++;
    return true;
  }

  public clearDynamicObstacles(): void {
    if (this.dynamicObstacles.size === 0) return;
    this.dynamicBlockCount.fill(0);
    this.dynamicObstacles.clear();
    this._version++;
  }

  /** Find closest walkable cell index (`gz * width + gx`, or `-1` if none within `maxRadius`). */
  public findNearestWalkableCell(gx: number, gz: number, maxRadius: number = 12): number {
    const cx = clamp(gx, 0, this.width - 1);
    const cz = clamp(gz, 0, this.height - 1);
    if (this.isCellWalkable(cx, cz)) return cz * this.width + cx;

    for (let r = 1; r <= maxRadius; r++) {
      let bestIdx = -1;
      let bestDistSq = Infinity;
      const minX = Math.max(0, cx - r);
      const maxX = Math.min(this.width - 1, cx + r);
      const minZ = Math.max(0, cz - r);
      const maxZ = Math.min(this.height - 1, cz + r);

      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (x !== minX && x !== maxX && z !== minZ && z !== maxZ) continue;
          if (!this.isCellWalkable(x, z)) continue;
          const dSq = (x - cx) * (x - cx) + (z - cz) * (z - cz);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestIdx = z * this.width + x;
          }
        }
      }
      if (bestIdx >= 0) return bestIdx;
    }
    return -1;
  }

  /**
   * Supercover grid line-of-sight check (prevents corner clipping during path string-pulling).
   * Returns `true` iff every touched cell along the segment is walkable with uniform base cost.
   */
  public hasCellLineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
    let x = ax;
    let z = az;
    const dx = Math.abs(bx - ax);
    const dz = Math.abs(bz - az);
    const sx = ax < bx ? 1 : -1;
    const sz = az < bz ? 1 : -1;
    let err = dx - dz;
    const startCost = this.baseCost[az * this.width + ax] ?? 0;
    if (!this.isCellWalkable(x, z)) return false;

    while (x !== bx || z !== bz) {
      const e2 = err * 2;
      const stepX = e2 > -dz;
      const stepZ = e2 < dx;
      if (stepX && stepZ) {
        // Strict corner-cutting prevention: both orthogonal neighbors must also be walkable
        if (!this.isCellWalkable(x + sx, z) || !this.isCellWalkable(x, z + sz)) return false;
      }
      if (stepX) {
        err -= dz;
        x += sx;
      }
      if (stepZ) {
        err += dx;
        z += sz;
      }
      if (!this.isCellWalkable(x, z)) return false;
      // Preserve intentional high-cost avoidance detours (e.g. mud/hazard zones)
      const c = this.baseCost[z * this.width + x] ?? 0;
      if (c > startCost + 5) return false;
    }
    return true;
  }

  /** Continuous world LOS check (optional lateral `clearance`) to prevent corner clipping. */
  public hasWorldLineOfSight(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    clearance = 0,
  ): boolean {
    if (!this.isWorldWalkable(ax, az) || !this.isWorldWalkable(bx, bz)) return false;
    const dx = bx - ax;
    const dz = bz - az;
    const dist = Math.hypot(dx, dz);
    if (dist <= 1e-5) return true;
    const stepLen = Math.max(0.1, Math.min(this.cellSizeX, this.cellSizeZ) * 0.4);
    const steps = Math.max(1, Math.ceil(dist / stepLen));
    const nx = (-dz / dist) * clearance;
    const nz = (dx / dist) * clearance;
    const startIdx = this.worldToCellZ(az) * this.width + this.worldToCellX(ax);
    const maxAllowedCost = (this.baseCost[startIdx] ?? 10) + 5;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = ax + dx * t;
      const pz = az + dz * t;
      if (!this.isWorldWalkable(px, pz)) return false;
      const idx = this.worldToCellZ(pz) * this.width + this.worldToCellX(px);
      if ((this.baseCost[idx] ?? 0) > maxAllowedCost) return false;
      if (
        clearance > 1e-4 &&
        (!this.isWorldWalkable(px + nx, pz + nz) || !this.isWorldWalkable(px - nx, pz - nz))
      )
        return false;
    }
    return true;
  }

  /** Clamp a world point onto the nearest walkable position without allocating. */
  public clampToWalkable(
    worldX: number,
    worldZ: number,
    out: NavPoint2DMutable,
    maxRadiusCells = 8,
  ): boolean {
    if (this.isWorldWalkable(worldX, worldZ)) {
      out.x = worldX;
      out.z = worldZ;
      return true;
    }
    const cell = this.findNearestWalkableCell(
      this.worldToCellX(worldX),
      this.worldToCellZ(worldZ),
      maxRadiusCells,
    );
    if (cell < 0) return false;
    this.cellToWorld(cell % this.width, Math.floor(cell / this.width), out);
    return true;
  }
}
