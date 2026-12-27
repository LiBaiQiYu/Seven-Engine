import type { NavPathOptions, NavPathResult, NavPoint2D } from './contracts';
import type { NavGrid } from './nav-grid';

const SQRT2 = Math.SQRT2;
const DIRS_8: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQRT2],
  [1, -1, SQRT2],
  [-1, 1, SQRT2],
  [-1, -1, SQRT2],
];

/**
 * Zero-allocation generation-stamped binary-heap A* pathfinder with strict corner-cutting
 * prevention, partial-path fallback, and supercover LOS string-pulling smoothing (ADR-0027).
 */
export class NavPathfinder {
  private readonly grid: NavGrid;
  private readonly totalCells: number;
  private readonly gScore: Float32Array;
  private readonly fScore: Float32Array;
  private readonly parent: Int32Array;
  private readonly seenGen: Uint32Array;
  private readonly closedGen: Uint32Array;
  private readonly heapNodes: Int32Array;
  private readonly heapPos: Int32Array;
  private readonly rawCellStack: Int32Array;
  private readonly smoothCellStack: Int32Array;
  private generation = 0;

  public constructor(grid: NavGrid) {
    this.grid = grid;
    this.totalCells = grid.width * grid.height;
    this.gScore = new Float32Array(this.totalCells);
    this.fScore = new Float32Array(this.totalCells);
    this.parent = new Int32Array(this.totalCells);
    this.seenGen = new Uint32Array(this.totalCells);
    this.closedGen = new Uint32Array(this.totalCells);
    this.heapNodes = new Int32Array(this.totalCells);
    this.heapPos = new Int32Array(this.totalCells);
    this.rawCellStack = new Int32Array(this.totalCells);
    this.smoothCellStack = new Int32Array(this.totalCells);
  }

  public findPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    options: NavPathOptions = {},
  ): NavPathResult {
    const smooth = options.smooth ?? true;
    const maxIterations = Math.max(32, options.maxIterations ?? 8192);
    const snap = options.snapBlockedEndpoints ?? true;
    const allowDiagonal = options.allowDiagonal ?? true;
    const maxSnapCells = options.maxSnapCells ?? 12;

    const g = this.grid;
    const w = g.width;
    let sx = g.worldToCellX(startX);
    let sz = g.worldToCellZ(startZ);
    let gx = g.worldToCellX(goalX);
    let gz = g.worldToCellZ(goalZ);

    let startIdx = sz * w + sx;
    if (!g.isCellWalkable(sx, sz)) {
      if (!snap) return { found: false, partial: false, waypoints: [], cost: 0, expandedNodes: 0 };
      startIdx = g.findNearestWalkableCell(sx, sz, maxSnapCells);
      if (startIdx < 0) {
        return { found: false, partial: false, waypoints: [], cost: 0, expandedNodes: 0 };
      }
      sx = startIdx % w;
      sz = Math.floor(startIdx / w);
    }

    let goalIdx = gz * w + gx;
    let snappedGoal = false;
    if (!g.isCellWalkable(gx, gz)) {
      if (!snap) return { found: false, partial: false, waypoints: [], cost: 0, expandedNodes: 0 };
      goalIdx = g.findNearestWalkableCell(gx, gz, maxSnapCells);
      if (goalIdx < 0) {
        return { found: false, partial: false, waypoints: [], cost: 0, expandedNodes: 0 };
      }
      gx = goalIdx % w;
      gz = Math.floor(goalIdx / w);
      snappedGoal = true;
    }

    if (startIdx === goalIdx) {
      const targetPt = snappedGoal
        ? { x: g.originX + (gx + 0.5) * g.cellSizeX, z: g.originZ + (gz + 0.5) * g.cellSizeZ }
        : { x: goalX, z: goalZ };
      return { found: true, partial: false, waypoints: [targetPt], cost: 0, expandedNodes: 0 };
    }

    // Fast path: direct clear line-of-sight (cell + continuous world check) skips A* expansion.
    if (smooth) {
      const endPt = snappedGoal
        ? { x: g.originX + (gx + 0.5) * g.cellSizeX, z: g.originZ + (gz + 0.5) * g.cellSizeZ }
        : { x: goalX, z: goalZ };
      if (
        g.hasCellLineOfSight(sx, sz, gx, gz) &&
        g.hasWorldLineOfSight(startX, startZ, endPt.x, endPt.z)
      ) {
        return {
          found: true,
          partial: false,
          waypoints: [endPt],
          cost: Math.hypot(gx - sx, gz - sz),
          expandedNodes: 0,
        };
      }
    }

    // Increment generation stamp (O(1) reset without touching all cells)
    this.generation++;
    if (this.generation >= 0xfffffffe) {
      this.seenGen.fill(0);
      this.closedGen.fill(0);
      this.generation = 1;
    }
    const gen = this.generation;

    const dirLimit = allowDiagonal ? 8 : 4;
    let heapSize = 0;
    const pushOrDecrease = (nodeIdx: number): void => {
      let pos = this.heapPos[nodeIdx] ?? -1;
      if (pos < 0 || pos >= heapSize || this.heapNodes[pos] !== nodeIdx) {
        pos = heapSize++;
        this.heapNodes[pos] = nodeIdx;
        this.heapPos[nodeIdx] = pos;
      }
      const f = this.fScore[nodeIdx] ?? Infinity;
      while (pos > 0) {
        const parentPos = (pos - 1) >> 1;
        const pNode = this.heapNodes[parentPos] ?? 0;
        if ((this.fScore[pNode] ?? Infinity) <= f) break;
        this.heapNodes[pos] = pNode;
        this.heapPos[pNode] = pos;
        pos = parentPos;
      }
      this.heapNodes[pos] = nodeIdx;
      this.heapPos[nodeIdx] = pos;
    };

    const popMin = (): number => {
      const top = this.heapNodes[0] ?? -1;
      this.heapPos[top] = -1;
      heapSize--;
      if (heapSize > 0) {
        const last = this.heapNodes[heapSize] ?? 0;
        const lastF = this.fScore[last] ?? Infinity;
        let pos = 0;
        const half = heapSize >> 1;
        while (pos < half) {
          let childPos = (pos << 1) + 1;
          let childNode = this.heapNodes[childPos] ?? 0;
          let childF = this.fScore[childNode] ?? Infinity;
          const rightPos = childPos + 1;
          if (rightPos < heapSize) {
            const rightNode = this.heapNodes[rightPos] ?? 0;
            const rightF = this.fScore[rightNode] ?? Infinity;
            if (rightF < childF) {
              childPos = rightPos;
              childNode = rightNode;
              childF = rightF;
            }
          }
          if (lastF <= childF) break;
          this.heapNodes[pos] = childNode;
          this.heapPos[childNode] = pos;
          pos = childPos;
        }
        this.heapNodes[pos] = last;
        this.heapPos[last] = pos;
      }
      return top;
    };

    const heuristic = (x: number, z: number): number => {
      const dx = Math.abs(x - gx);
      const dz = Math.abs(z - gz);
      return allowDiagonal ? dx + dz + (SQRT2 - 2) * (dx < dz ? dx : dz) : dx + dz;
    };

    this.seenGen[startIdx] = gen;
    this.gScore[startIdx] = 0;
    const startH = heuristic(sx, sz);
    this.fScore[startIdx] = startH;
    this.parent[startIdx] = -1;
    this.heapPos[startIdx] = -1;
    pushOrDecrease(startIdx);

    let bestNode = startIdx;
    let bestH = startH;
    let expanded = 0;
    let found = false;

    while (heapSize > 0 && expanded < maxIterations) {
      const cur = popMin();
      if (cur === goalIdx) {
        found = true;
        bestNode = cur;
        break;
      }
      this.closedGen[cur] = gen;
      expanded++;

      const cx = cur % w;
      const cz = Math.floor(cur / w);
      const curG = this.gScore[cur] ?? 0;

      for (let d = 0; d < dirLimit; d++) {
        const dir = DIRS_8[d];
        if (!dir) continue;
        const nx = cx + dir[0];
        const nz = cz + dir[1];
        if (!g.isCellWalkable(nx, nz)) continue;
        // Strict corner-cutting guard on diagonal transitions
        if (dir[0] !== 0 && dir[1] !== 0) {
          if (!g.isCellWalkable(cx + dir[0], cz) || !g.isCellWalkable(cx, cz + dir[1])) continue;
        }
        const nIdx = nz * w + nx;
        if (this.closedGen[nIdx] === gen) continue;

        const stepCost = dir[2] * g.getCellCost(nx, nz);
        const tentativeG = curG + stepCost;
        const seen = this.seenGen[nIdx] === gen;
        if (!seen || tentativeG < (this.gScore[nIdx] ?? Infinity)) {
          this.seenGen[nIdx] = gen;
          this.parent[nIdx] = cur;
          this.gScore[nIdx] = tentativeG;
          const hVal = heuristic(nx, nz);
          this.fScore[nIdx] = tentativeG + hVal * 1.001; // Slight tie-break prefers straight lines
          if (!seen) this.heapPos[nIdx] = -1;
          pushOrDecrease(nIdx);
          if (hVal < bestH) {
            bestH = hVal;
            bestNode = nIdx;
          }
        }
      }
    }

    if (!found && bestNode === startIdx) {
      return { found: false, partial: false, waypoints: [], cost: 0, expandedNodes: expanded };
    }

    // Reconstruct cell sequence from start -> bestNode
    let rawLen = 0;
    let trace = bestNode;
    while (trace >= 0 && rawLen < this.totalCells) {
      this.rawCellStack[rawLen++] = trace;
      if (trace === startIdx) break;
      trace = this.parent[trace] ?? -1;
    }
    // Reverse in-place so index 0 is start, rawLen - 1 is destination
    for (let i = 0, j = rawLen - 1; i < j; i++, j--) {
      const tmp = this.rawCellStack[i] ?? 0;
      this.rawCellStack[i] = this.rawCellStack[j] ?? 0;
      this.rawCellStack[j] = tmp;
    }

    // Greedy LOS string-pulling smoothing
    let outLen = 0;
    if (smooth && rawLen > 2) {
      let anchor = 0;
      this.smoothCellStack[outLen++] = this.rawCellStack[0] ?? 0;
      while (anchor < rawLen - 1) {
        const aCell = this.rawCellStack[anchor] ?? 0;
        const ax = aCell % w;
        const az = Math.floor(aCell / w);
        let furthest = anchor + 1;
        for (let probe = rawLen - 1; probe > anchor + 1; probe--) {
          const pCell = this.rawCellStack[probe] ?? 0;
          if (g.hasCellLineOfSight(ax, az, pCell % w, Math.floor(pCell / w))) {
            furthest = probe;
            break;
          }
        }
        this.smoothCellStack[outLen++] = this.rawCellStack[furthest] ?? 0;
        anchor = furthest;
      }
    } else {
      for (let i = 0; i < rawLen; i++) {
        this.smoothCellStack[outLen++] = this.rawCellStack[i] ?? 0;
      }
    }

    // Convert cells (excluding start cell at index 0) into world waypoints
    const waypoints: NavPoint2D[] = [];
    for (let i = 1; i < outLen; i++) {
      const cell = this.smoothCellStack[i] ?? 0;
      const isLast = i === outLen - 1;
      const cx = cell % w;
      const cz = Math.floor(cell / w);
      const cellX = g.originX + (cx + 0.5) * g.cellSizeX;
      const cellZ = g.originZ + (cz + 0.5) * g.cellSizeZ;
      if (isLast && found && !snappedGoal) {
        const prev = waypoints[waypoints.length - 1];
        const prevX = prev ? prev.x : g.originX + (sx + 0.5) * g.cellSizeX;
        const prevZ = prev ? prev.z : g.originZ + (sz + 0.5) * g.cellSizeZ;
        if (g.hasWorldLineOfSight(prevX, prevZ, goalX, goalZ)) {
          waypoints.push({ x: goalX, z: goalZ });
        } else {
          waypoints.push({ x: cellX, z: cellZ });
        }
      } else {
        waypoints.push({ x: cellX, z: cellZ });
      }
    }

    return {
      found,
      partial: !found && waypoints.length > 0,
      waypoints,
      cost: this.gScore[bestNode] ?? 0,
      expandedNodes: expanded,
    };
  }
}
