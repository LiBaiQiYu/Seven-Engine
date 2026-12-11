import { clamp, smoothstep } from '@ure/math';

const TWO_PI = Math.PI * 2;
const PENUMBRA_SLOPE = 0.045;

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
 * 3-tap angular penumbra filter + `O(1)` bilinear polar-to-Cartesian stamp. Supports dense
 * multi-tree forests, narrow juke gaps, high-ground cliffs, and early-exit behind solid groves.
 */
export class PolarViewshedWorkspace {
  public readonly rayCount: number;
  public readonly maxRadialSteps: number;

  private readonly rayCos: Float32Array;
  private readonly raySin: Float32Array;
  private readonly polarVis: Float32Array;
  private readonly polarSmooth: Float32Array;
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

    const eyeY = p.obsGround + p.eyeHeight;
    const minFloorY = p.tacticalDownhill ? p.obsGround + 0.15 : -Infinity;
    const minOccDist = Math.max(0.45, minCell * 1.15);
    const maxTargetDeltaY = p.maxWorldGroundHeight + p.targetHeight - eyeY;

    const rayCount = this.rayCount;
    const stride = this.stride;
    const polarVis = this.polarVis;
    const polarSmooth = this.polarSmooth;
    const grounds = p.groundHeights;
    const blockers = p.blockerHeights;

    // Pass 1: Outward 2.5D polar horizon sweep (tracks steepest blocker slope along each ray)
    for (let r = 0; r < rayCount; r++) {
      const cosA = this.rayCos[r] ?? 1;
      const sinA = this.raySin[r] ?? 0;
      const base = r * stride;
      polarVis[base] = 1;

      let maxHorizonSlope = -1e9;
      for (let s = 1; s <= radialSteps; s++) {
        const d = s * actualStep;
        const wx = p.obsX + cosA * d;
        const wz = p.obsZ + sinA * d;
        const gx = Math.floor((wx - p.originX) * invCellX);
        const gz = Math.floor((wz - p.originZ) * invCellZ);
        if (gx < 0 || gx >= gw || gz < 0 || gz >= gh) {
          for (let k = s; k <= radialSteps; k++) polarVis[base + k] = 0;
          break;
        }

        const cellIdx = gz * gw + gx;
        const cellGround = grounds[cellIdx] ?? 0;
        const blockerY = blockers[cellIdx] ?? cellGround;
        const invD = 1 / d;

        const targetSlope = (cellGround + p.targetHeight - eyeY) * invD;
        let visVal = 1;
        if (targetSlope < maxHorizonSlope) {
          const deficit = maxHorizonSlope - targetSlope;
          visVal = deficit >= PENUMBRA_SLOPE ? 0 : 1 - deficit / PENUMBRA_SLOPE;
        }
        polarVis[base + s] = visVal;

        if (d >= minOccDist && (!p.tacticalDownhill || blockerY > minFloorY + p.bias)) {
          const blockerSlope = (blockerY - eyeY - p.bias) * invD;
          if (blockerSlope > maxHorizonSlope) {
            maxHorizonSlope = blockerSlope;
            // Early-exit when even the tallest possible terrain point is strictly below horizon
            if (maxHorizonSlope > 0 && maxTargetDeltaY * invD < maxHorizonSlope - PENUMBRA_SLOPE) {
              for (let k = s + 1; k <= radialSteps; k++) polarVis[base + k] = 0;
              break;
            }
          }
        }
      }
    }

    // Pass 2: Cyclic 3-tap angular penumbra filter removes 1° angular staircasing behind trees
    for (let r = 0; r < rayCount; r++) {
      const rPrev = (r === 0 ? rayCount - 1 : r - 1) * stride;
      const rCur = r * stride;
      const rNext = (r === rayCount - 1 ? 0 : r + 1) * stride;
      polarSmooth[rCur] = 1;
      for (let s = 1; s <= radialSteps; s++) {
        polarSmooth[rCur + s] =
          (polarVis[rPrev + s] ?? 0) * 0.2 +
          (polarVis[rCur + s] ?? 0) * 0.6 +
          (polarVis[rNext + s] ?? 0) * 0.2;
      }
    }

    // Pass 3: O(1) bilinear polar-to-Cartesian stamp within the observer's bounding circle
    const vis = p.outVisibility;
    const radiusSq = p.radius * p.radius;
    const rayPerRad = rayCount / TWO_PI;
    const maxStepQuery = radialSteps - 1e-4;
    const maxGain = p.maxElevationGain;
    const elevBlend = p.elevationBlend;

    const minGx = Math.max(0, Math.floor((p.obsX - p.radius - p.originX) * invCellX));
    const maxGx = Math.min(gw - 1, Math.ceil((p.obsX + p.radius - p.originX) * invCellX));
    const minGz = Math.max(0, Math.floor((p.obsZ - p.radius - p.originZ) * invCellZ));
    const maxGz = Math.min(gh - 1, Math.ceil((p.obsZ + p.radius - p.originZ) * invCellZ));

    for (let gz = minGz; gz <= maxGz; gz++) {
      const wz = p.originZ + (gz + 0.5) * p.cellWorldZ;
      const dz = wz - p.obsZ;
      const dzSq = dz * dz;
      const row = gz * gw;

      for (let gx = minGx; gx <= maxGx; gx++) {
        const wx = p.originX + (gx + 0.5) * p.cellWorldX;
        const dx = wx - p.obsX;
        const distSq = dx * dx + dzSq;
        if (distSq > radiusSq) continue;

        const cellIdx = row + gx;
        const dist = Math.sqrt(distSq);
        const radial = dist <= p.innerRadius ? 1 : 1 - smoothstep(p.innerRadius, p.radius, dist);
        if (radial <= (vis[cellIdx] ?? 0)) continue;

        let elevFactor = 1;
        if (maxGain !== undefined) {
          const gain = (grounds[cellIdx] ?? 0) - p.obsGround;
          if (gain > maxGain + elevBlend) continue;
          if (gain > maxGain) {
            elevFactor = 1 - smoothstep(maxGain, maxGain + elevBlend, gain);
          }
        }

        const baseCandidate = radial * elevFactor;
        if (baseCandidate <= (vis[cellIdx] ?? 0)) continue;

        if (dist <= minOccDist) {
          vis[cellIdx] = baseCandidate;
          continue;
        }

        let ang = Math.atan2(dz, dx);
        if (ang < 0) ang += TWO_PI;
        const fRay = ang * rayPerRad;
        const r0 = Math.floor(fRay) % rayCount;
        const r1 = r0 + 1 < rayCount ? r0 + 1 : 0;
        const tr = fRay - Math.floor(fRay);

        const fStep = Math.min(maxStepQuery, dist * invActualStep);
        const s0 = Math.floor(fStep);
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
        const occ = a + (b - a) * ts;

        const candidate = baseCandidate * occ;
        if (candidate > (vis[cellIdx] ?? 0)) {
          vis[cellIdx] = candidate;
        }
      }
    }
  }
}
