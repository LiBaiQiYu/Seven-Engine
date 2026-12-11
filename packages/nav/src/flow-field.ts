import { clamp } from '@ure/math';
import type { NavPoint2DMutable } from './contracts';
import type { NavGrid } from './nav-grid';

const FLOW_UNREACHABLE = 0xffffffff;
const CARDINAL_4: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Single-goal 2D Navigation Flow Field (ADR-0027):
 * Computes a complete Dijkstra integration field & smooth unit direction vectors across a `NavGrid`
 * so hundreds of lane units / creeps can query optimal steering directions in `O(1)`.
 */
export class FlowField {
  public readonly width: number;
  public readonly height: number;
  public readonly integration: Uint32Array;
  public readonly dirX: Float32Array;
  public readonly dirZ: Float32Array;

  private readonly grid: NavGrid;
  private readonly queue: Int32Array;
  private goalCellIdx = -1;

  public constructor(grid: NavGrid) {
    this.grid = grid;
    this.width = grid.width;
    this.height = grid.height;
    const total = this.width * this.height;
    this.integration = new Uint32Array(total);
    this.dirX = new Float32Array(total);
    this.dirZ = new Float32Array(total);
    this.queue = new Int32Array(total * 2);
  }

  public get goalCell(): number {
    return this.goalCellIdx;
  }

  /** Recompute integration costs and smooth 8-neighbor flow directions toward `(goalX, goalZ)`. */
  public compute(goalX: number, goalZ: number): boolean {
    const g = this.grid;
    const w = this.width;
    const h = this.height;
    let gx = g.worldToCellX(goalX);
    let gz = g.worldToCellZ(goalZ);
    const goalIdx = g.findNearestWalkableCell(gx, gz, 12);
    if (goalIdx < 0) {
      this.goalCellIdx = -1;
      this.integration.fill(FLOW_UNREACHABLE);
      this.dirX.fill(0);
      this.dirZ.fill(0);
      return false;
    }
    gx = goalIdx % w;
    gz = Math.floor(goalIdx / w);
    this.goalCellIdx = goalIdx;

    const integ = this.integration;
    integ.fill(FLOW_UNREACHABLE);
    integ[goalIdx] = 0;

    // Circular ring-buffer SPFA/Dijkstra integration pass (zero heap alloc)
    const q = this.queue;
    const qCap = q.length;
    let head = 0;
    let tail = 0;
    q[tail++] = goalIdx;

    while (head !== tail) {
      const cur = q[head] ?? 0;
      head = head + 1 < qCap ? head + 1 : 0;
      const curCost = integ[cur] ?? FLOW_UNREACHABLE;
      const cx = cur % w;
      const cz = Math.floor(cur / w);

      for (let d = 0; d < 4; d++) {
        const dir = CARDINAL_4[d];
        if (!dir) continue;
        const nx = cx + dir[0];
        const nz = cz + dir[1];
        if (!g.isCellWalkable(nx, nz)) continue;
        const nIdx = nz * w + nx;
        const stepCost = g.baseCost[nIdx] ?? 10;
        const cand = curCost + stepCost;
        if (cand < (integ[nIdx] ?? FLOW_UNREACHABLE)) {
          integ[nIdx] = cand;
          q[tail] = nIdx;
          tail = tail + 1 < qCap ? tail + 1 : 0;
        }
      }
    }

    // Compute smooth gradient-descent direction vectors per walkable cell
    for (let z = 0; z < h; z++) {
      const row = z * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        const curCost = integ[idx] ?? FLOW_UNREACHABLE;
        if (curCost === FLOW_UNREACHABLE || idx === goalIdx) {
          this.dirX[idx] = 0;
          this.dirZ[idx] = 0;
          continue;
        }
        let bestDx = 0;
        let bestDz = 0;
        let bestCost = curCost;
        for (let oz = -1; oz <= 1; oz++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oz === 0) continue;
            const nx = x + ox;
            const nz = z + oz;
            if (!g.isCellWalkable(nx, nz)) continue;
            if (ox !== 0 && oz !== 0) {
              if (!g.isCellWalkable(x + ox, z) || !g.isCellWalkable(x, z + oz)) continue;
            }
            const nc = integ[nz * w + nx] ?? FLOW_UNREACHABLE;
            if (nc < bestCost) {
              bestCost = nc;
              bestDx = ox;
              bestDz = oz;
            }
          }
        }
        const len = Math.hypot(bestDx, bestDz);
        this.dirX[idx] = len > 0 ? bestDx / len : 0;
        this.dirZ[idx] = len > 0 ? bestDz / len : 0;
      }
    }

    return true;
  }

  /** Sample normalized 2D steering direction at arbitrary world `(worldX, worldZ)` in `O(1)`. */
  public sampleDirection(
    worldX: number,
    worldZ: number,
    out: NavPoint2DMutable,
  ): NavPoint2DMutable {
    const g = this.grid;
    const fx = clamp((worldX - g.originX) / g.cellSizeX - 0.5, 0, this.width - 1);
    const fz = clamp((worldZ - g.originZ) / g.cellSizeZ - 0.5, 0, this.height - 1);
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const x1 = Math.min(this.width - 1, x0 + 1);
    const z1 = Math.min(this.height - 1, z0 + 1);
    const tx = fx - x0;
    const tz = fz - z0;

    const w = this.width;
    const i00 = z0 * w + x0;
    const i10 = z0 * w + x1;
    const i01 = z1 * w + x0;
    const i11 = z1 * w + x1;

    const dxA = (this.dirX[i00] ?? 0) + ((this.dirX[i10] ?? 0) - (this.dirX[i00] ?? 0)) * tx;
    const dxB = (this.dirX[i01] ?? 0) + ((this.dirX[i11] ?? 0) - (this.dirX[i01] ?? 0)) * tx;
    const dzA = (this.dirZ[i00] ?? 0) + ((this.dirZ[i10] ?? 0) - (this.dirZ[i00] ?? 0)) * tx;
    const dzB = (this.dirZ[i01] ?? 0) + ((this.dirZ[i11] ?? 0) - (this.dirZ[i01] ?? 0)) * tx;

    const rx = dxA + (dxB - dxA) * tz;
    const rz = dzA + (dzB - dzA) * tz;
    const len = Math.hypot(rx, rz);
    if (len > 1e-4) {
      out.x = rx / len;
      out.z = rz / len;
    } else {
      const fallbackIdx = g.worldToCellZ(worldZ) * w + g.worldToCellX(worldX);
      out.x = this.dirX[fallbackIdx] ?? 0;
      out.z = this.dirZ[fallbackIdx] ?? 0;
    }
    return out;
  }
}
