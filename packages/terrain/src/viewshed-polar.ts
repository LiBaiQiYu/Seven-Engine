import { clamp } from '@ure/math';

const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;
const PENUMBRA_SLOPE = 0.045;

/**
 * High-accuracy branchless minimax `atan2(y, x)` mapped to `[0, 2π)`.
 * Max absolute error `< 1.5e-5 rad` (`0.00086°`) across all four quadrants.
 */
export function fastAtan2Positive(y: number, x: number): number {
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  const maxV = ax >= ay ? ax : ay;
  if (maxV <= 0) return 0;
  const minV = ax < ay ? ax : ay;
  const z = minV / maxV;
  const z2 = z * z;
  // Abramowitz & Stegun 4.4.49 minimax polynomial for atan(z) on [0, 1] (max error < 1.5e-5 rad)
  let a = z * (0.999866 + z2 * (-0.3302995 + z2 * (0.180141 + z2 * (-0.085133 + z2 * 0.0208351))));
  if (ay > ax) a = HALF_PI - a;
  if (x < 0) a = Math.PI - a;
  if (y < 0) a = -a;
  return a < 0 ? a + TWO_PI : a;
}

export interface PolarSweepParams {
  readonly obsX: number;
  readonly obsZ: number;
  readonly obsGround: number;
  readonly radius: number;
  readonly innerRadius: number;
  readonly eyeHeight: number;
  readonly targetHeight: number;
  readonly maxElevationGain: number | undefined;
  readonly elevationBlend: number;
  readonly tacticalDownhill: boolean;
  readonly bias: number;
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly originX: number;
  readonly originZ: number;
  readonly cellWorldX: number;
  readonly cellWorldZ: number;
  readonly maxWorldGroundHeight: number;
  readonly groundHeights: Float32Array;
  readonly blockerHeights: Float32Array;
  readonly outVisibility: Float32Array;
}

/**
 * Zero-allocation 2.5D Polar Horizon Shadowcasting workspace for `HeightmapViewshedSolver`.
 *
 * Replaces `O(R^3)` per-cell ray marching with an `O(rays * R)` radial horizon sweep + cyclic
 * 3-tap angular penumbra filter + `O(1)` bilinear polar-to-Cartesian stamp (ADR-0148).
 */
export class PolarViewshedWorkspace {
  public readonly rayCount: number;
  public readonly maxRadialSteps: number;

  private readonly rayCos: Float32Array;
  private readonly raySin: Float32Array;
  private readonly polarVis: Float32Array;
  private readonly polarSmooth: Float32Array;
  private readonly invDist: Float32Array;
  private readonly rayMaxVisStep: Int32Array;
  private readonly stride: number;

  public constructor(rayCount: number = 360, maxRadialSteps: number = 128) {
    this.rayCount = Math.max(64, Math.round(rayCount));
    this.maxRadialSteps = Math.max(16, Math.round(maxRadialSteps));
    this.stride = this.maxRadialSteps + 1;

    this.rayCos = new Float32Array(this.rayCount);
    this.raySin = new Float32Array(this.rayCount);
    const stepAngle = TWO_PI / this.rayCount;
    for (let r = 0; r < this.rayCount; r++) {
      const a = r * stepAngle;
      this.rayCos[r] = Math.cos(a);
      this.raySin[r] = Math.sin(a);
    }

    const total = this.rayCount * this.stride;
    this.polarVis = new Float32Array(total);
    this.polarSmooth = new Float32Array(total);
    this.invDist = new Float32Array(this.stride);
    this.rayMaxVisStep = new Int32Array(this.rayCount);
  }

  public evaluateObserver(p: PolarSweepParams): void {
    const gw = p.gridWidth;
    const gh = p.gridHeight;
    const invCellX = 1 / p.cellWorldX;
    const invCellZ = 1 / p.cellWorldZ;
    const minCell = Math.min(p.cellWorldX, p.cellWorldZ);
    const desiredStep = Math.max(0.12, minCell * 0.65);
    const radialSteps = clamp(Math.ceil(p.radius / desiredStep), 4, this.maxRadialSteps);
    const actualStep = p.radius / radialSteps;
    const invActualStep = 1 / actualStep;

    const invDist = this.invDist;
    for (let s = 1; s <= radialSteps; s++) {
      invDist[s] = 1 / (s * actualStep);
    }

    const eyeY = p.obsGround + p.eyeHeight;
    const targetOffsetY = p.targetHeight - eyeY;
    const blockerBiasY = -eyeY - p.bias;
    const minFloorY = p.tacticalDownhill ? p.obsGround + 0.15 : -Infinity;
    const minFloorThreshold = minFloorY + p.bias;
    const tactical = p.tacticalDownhill;
    const minOccDist = Math.max(0.45, minCell * 1.15);
    const minOccStep = Math.ceil(minOccDist * invActualStep);
    const maxTargetDeltaY = p.maxWorldGroundHeight + targetOffsetY;
    const invPenumbra = 1 / PENUMBRA_SLOPE;

    const rayCount = this.rayCount;
    const stride = this.stride;
    const polarVis = this.polarVis;
    const polarSmooth = this.polarSmooth;
    const rayMaxVis = this.rayMaxVisStep;
    const rayCos = this.rayCos;
    const raySin = this.raySin;
    const grounds = p.groundHeights;
    const blockers = p.blockerHeights;

    const startFx = (p.obsX - p.originX) * invCellX;
    const startFz = (p.obsZ - p.originZ) * invCellZ;
    const stepGridX = actualStep * invCellX;
    const stepGridZ = actualStep * invCellZ;

    // Pass 1: Outward 2.5D polar horizon sweep (tracks steepest blocker slope along each ray)
    for (let r = 0; r < rayCount; r++) {
      const cosA = rayCos[r] ?? 1;
      const sinA = raySin[r] ?? 0;
      const stepFx = cosA * stepGridX;
      const stepFz = sinA * stepGridZ;
      const base = r * stride;
      polarVis[base] = 1;

      let fx = startFx;
      let fz = startFz;
      let maxHorizonSlope = -1e9;
      let lastVisStep = 0;

      for (let s = 1; s <= radialSteps; s++) {
        fx += stepFx;
        fz += stepFz;
        if (fx < 0 || fx >= gw || fz < 0 || fz >= gh) {
          polarVis.fill(0, base + s, base + radialSteps + 1);
          break;
        }

        const cellIdx = (fz | 0) * gw + (fx | 0);
        const cellGround = grounds[cellIdx] ?? 0;
        const blockerY = blockers[cellIdx] ?? cellGround;
        const invD = invDist[s] ?? 0;

        const targetSlope = (cellGround + targetOffsetY) * invD;
        let visVal = 1;
        if (targetSlope < maxHorizonSlope) {
          const deficit = maxHorizonSlope - targetSlope;
          visVal = deficit >= PENUMBRA_SLOPE ? 0 : 1 - deficit * invPenumbra;
        }
        polarVis[base + s] = visVal;
        if (visVal > 0) lastVisStep = s;

        if (s >= minOccStep && (!tactical || blockerY > minFloorThreshold)) {
          const blockerSlope = (blockerY + blockerBiasY) * invD;
          if (blockerSlope > maxHorizonSlope) {
            maxHorizonSlope = blockerSlope;
            // Early-exit when even the tallest possible terrain point is strictly below horizon
            if (maxHorizonSlope > 0 && maxTargetDeltaY * invD < maxHorizonSlope - PENUMBRA_SLOPE) {
              if (s < radialSteps) polarVis.fill(0, base + s + 1, base + radialSteps + 1);
              break;
            }
          }
        }
      }
      rayMaxVis[r] = lastVisStep;
    }

    // Pass 2: Cyclic 3-tap angular penumbra filter only over active visible range
    for (let r = 0; r < rayCount; r++) {
      const prevIdx = r === 0 ? rayCount - 1 : r - 1;
      const nextIdx = r === rayCount - 1 ? 0 : r + 1;
      const rPrev = prevIdx * stride;
      const rCur = r * stride;
      const rNext = nextIdx * stride;
      polarSmooth[rCur] = 1;

      const maxP = rayMaxVis[prevIdx] ?? 0;
      const maxC = rayMaxVis[r] ?? 0;
      const maxN = rayMaxVis[nextIdx] ?? 0;
      let activeEnd = maxC;
      if (maxP > activeEnd) activeEnd = maxP;
      if (maxN > activeEnd) activeEnd = maxN;

      for (let s = 1; s <= activeEnd; s++) {
        polarSmooth[rCur + s] =
          (polarVis[rPrev + s] ?? 0) * 0.2 +
          (polarVis[rCur + s] ?? 0) * 0.6 +
          (polarVis[rNext + s] ?? 0) * 0.2;
      }
      if (activeEnd < radialSteps) {
        polarSmooth.fill(0, rCur + activeEnd + 1, rCur + radialSteps + 1);
      }
    }

    // Pass 3: O(1) bilinear polar-to-Cartesian stamp with row-chord circle clipping
    const vis = p.outVisibility;
    const radius = p.radius;
    const radiusSq = radius * radius;
    const innerRadius = p.innerRadius;
    const innerRadiusSq = innerRadius * innerRadius;
    const invSoftEdge = 1 / Math.max(1e-6, radius - innerRadius);
    const rayPerRad = rayCount / TWO_PI;
    const maxStepQuery = radialSteps - 1e-4;
    const maxGain = p.maxElevationGain;
    const elevBlend = p.elevationBlend;
    const invElevBlend = 1 / elevBlend;
    const maxGainCutoff = maxGain !== undefined ? maxGain + elevBlend : Infinity;
    const hasMaxGain = maxGain !== undefined;
    const obsX = p.obsX;
    const obsZ = p.obsZ;
    const obsGround = p.obsGround;
    const originX = p.originX;
    const originZ = p.originZ;
    const cellWorldX = p.cellWorldX;
    const cellWorldZ = p.cellWorldZ;

    const minGz = Math.max(0, Math.floor((obsZ - radius - originZ) * invCellZ));
    const maxGz = Math.min(gh - 1, Math.ceil((obsZ + radius - originZ) * invCellZ));

    for (let gz = minGz; gz <= maxGz; gz++) {
      const wz = originZ + (gz + 0.5) * cellWorldZ;
      const dz = wz - obsZ;
      const dzSq = dz * dz;
      if (dzSq > radiusSq) continue;

      const halfX = Math.sqrt(radiusSq - dzSq);
      const rowMinGx = Math.max(0, Math.floor((obsX - halfX - originX) * invCellX));
      const rowMaxGx = Math.min(gw - 1, Math.ceil((obsX + halfX - originX) * invCellX));
      const row = gz * gw;
      let wx = originX + (rowMinGx + 0.5) * cellWorldX;

      for (let gx = rowMinGx; gx <= rowMaxGx; gx++, wx += cellWorldX) {
        const dx = wx - obsX;
        const distSq = dx * dx + dzSq;
        if (distSq > radiusSq) continue;

        const cellIdx = row + gx;
        const existing = vis[cellIdx] ?? 0;
        if (existing >= 1) continue;

        let elevFactor = 1;
        if (hasMaxGain) {
          const gain = (grounds[cellIdx] ?? 0) - obsGround;
          if (gain > maxGainCutoff) continue;
          if (gain > maxGain) {
            const te = (gain - maxGain) * invElevBlend;
            elevFactor = 1 - te * te * (3 - 2 * te);
          }
        }

        let radial = 1;
        let dist = 0;
        if (distSq > innerRadiusSq) {
          dist = Math.sqrt(distSq);
          const tr = (dist - innerRadius) * invSoftEdge;
          radial = 1 - tr * tr * (3 - 2 * tr);
        }

        const baseCandidate = radial * elevFactor;
        if (baseCandidate <= existing) continue;

        if (dist === 0) dist = Math.sqrt(distSq);
        if (dist <= minOccDist) {
          vis[cellIdx] = baseCandidate;
          continue;
        }

        const fRay = fastAtan2Positive(dz, dx) * rayPerRad;
        const r0 = fRay < rayCount ? fRay | 0 : 0;
        const r1 = r0 + 1 < rayCount ? r0 + 1 : 0;
        const tr = fRay - (fRay | 0);

        const fStepRaw = dist * invActualStep;
        const fStep = fStepRaw < maxStepQuery ? fStepRaw : maxStepQuery;
        const s0 = fStep | 0;
        const s1 = s0 + 1 <= radialSteps ? s0 + 1 : radialSteps;
        const ts = fStep - s0;

        const base0 = r0 * stride;
        const base1 = r1 * stride;
        const v00 = polarSmooth[base0 + s0] ?? 0;
        const v10 = polarSmooth[base1 + s0] ?? 0;
        const v01 = polarSmooth[base0 + s1] ?? 0;
        const v11 = polarSmooth[base1 + s1] ?? 0;
        const a = v00 + (v10 - v00) * tr;
        const b = v01 + (v11 - v01) * tr;
        const candidate = baseCandidate * (a + (b - a) * ts);
        if (candidate > existing) {
          vis[cellIdx] = candidate;
        }
      }
    }
  }
}
