import type { PbfFluidBody } from './pbf-fluid-body';
import {
  NODES_PER_TENDRIL,
  VOL_TENDRIL_COUNT,
  type VolumetricTendrilSystem,
} from './volumetric-tendrils';

/**
 * Zero-GC dynamic world-space 3D density & velocity voxel field packed into a `216 x 288`
 * linear `RGBA8` Z-slice atlas (`6 x 6 = 36` slices of `36 x 48`, `248 KB` total).
 *
 * Fits tightly around world-space PBF particles, hierarchical wave-sheet chains, ground-contact
 * surges, and the black hole core each frame (clamped span `2.1..6.4 m` per axis) with ZERO
 * hero `yaw` coupling.
 */

export const VOL_NX = 36;
export const VOL_NY = 48;
export const VOL_NZ = 36;
export const VOL_COLS = 6;
export const VOL_ROWS = 6;
export const VOL_ATLAS_W = VOL_NX * VOL_COLS; // 216
export const VOL_ATLAS_H = VOL_NY * VOL_ROWS; // 288

const VOXEL_COUNT = VOL_NX * VOL_NY * VOL_NZ;
const RHO_BYTE_SCALE = 255 / 3.0;
const VEL_BYTE_SCALE = 255 / 7.0;
const ENERGY_BYTE_SCALE = 255 / 4.5;
const MIN_AXIS_SPAN = 2.1;
const MAX_AXIS_SPAN = 6.4;
const BOUND_PAD = 0.36;

export class FluidVolumeField {
  public readonly density = new Float32Array(VOXEL_COUNT);
  private readonly velX = new Float32Array(VOXEL_COUNT);
  private readonly velY = new Float32Array(VOXEL_COUNT);
  private readonly energy = new Float32Array(VOXEL_COUNT);
  public readonly atlas = new Uint8Array(VOL_ATLAS_W * VOL_ATLAS_H * 4);
  private readonly emptyAtlas = new Uint8Array(VOL_ATLAS_W * VOL_ATLAS_H * 4);

  public minX = -1.35;
  public minY = 0.05;
  public minZ = -1.35;
  public maxX = 1.35;
  public maxY = 3.15;
  public maxZ = 1.35;
  private cellX = (this.maxX - this.minX) / VOL_NX;
  private cellY = (this.maxY - this.minY) / VOL_NY;
  private cellZ = (this.maxZ - this.minZ) / VOL_NZ;
  private invCellX = 1 / this.cellX;
  private invCellY = 1 / this.cellY;
  private invCellZ = 1 / this.cellZ;

  public constructor() {
    const empty = this.emptyAtlas;
    for (let i = 0; i < empty.length; i += 4) {
      empty[i + 1] = 128;
      empty[i + 2] = 128;
    }
  }

  public setBounds(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): void {
    this.minX = minX;
    this.minY = minY;
    this.minZ = minZ;
    this.maxX = maxX > minX + 0.1 ? maxX : minX + 0.1;
    this.maxY = maxY > minY + 0.1 ? maxY : minY + 0.1;
    this.maxZ = maxZ > minZ + 0.1 ? maxZ : minZ + 0.1;
    this.cellX = (this.maxX - this.minX) / VOL_NX;
    this.cellY = (this.maxY - this.minY) / VOL_NY;
    this.cellZ = (this.maxZ - this.minZ) / VOL_NZ;
    this.invCellX = 1 / this.cellX;
    this.invCellY = 1 / this.cellY;
    this.invCellZ = 1 / this.cellZ;
  }

  /** Dynamically wrap world-space PBF particles, tendril chains, ground waves, and black hole core. */
  public fitWorldBounds(
    pbf: PbfFluidBody,
    tendrils: VolumetricTendrilSystem | null,
    coreX: number,
    coreY: number,
    coreZ: number,
    activeParticles: number,
    activeTendrils: number,
    alpha: number,
    groundY?: number,
    restWeight = 0,
  ): void {
    const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    let loX = coreX - 1.15;
    let hiX = coreX + 1.15;
    let loY = coreY - 1.15;
    let hiY = coreY + 1.15;
    let loZ = coreZ - 1.15;
    let hiZ = coreZ + 1.15;
    if (restWeight > 0.12 && groundY !== undefined) {
      const floorAnchor = groundY - 0.05;
      if (floorAnchor < loY) loY = floorAnchor;
    }
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;

    const n = Math.min(pbf.posX.length, activeParticles);
    for (let i = 0; i < n; i++) {
      const px = (pbf.prevX[i] ?? coreX) + ((pbf.posX[i] ?? coreX) - (pbf.prevX[i] ?? coreX)) * t;
      const py = (pbf.prevY[i] ?? coreY) + ((pbf.posY[i] ?? coreY) - (pbf.prevY[i] ?? coreY)) * t;
      const pz = (pbf.prevZ[i] ?? coreZ) + ((pbf.posZ[i] ?? coreZ) - (pbf.prevZ[i] ?? coreZ)) * t;
      if (px < loX) loX = px;
      if (px > hiX) hiX = px;
      if (py < loY) loY = py;
      if (py > hiY) hiY = py;
      if (pz < loZ) loZ = pz;
      if (pz > hiZ) hiZ = pz;
      sumX += px;
      sumY += py;
      sumZ += pz;
    }

    if (tendrils && activeTendrils > 0) {
      const tc = Math.min(VOL_TENDRIL_COUNT, activeTendrils);
      for (let s = 0; s < tc; s++) {
        const ch = tendrils.chains[s];
        if (!ch || !ch.initialized) continue;
        for (let k = 0; k < NODES_PER_TENDRIL; k++) {
          const tx =
            (ch.prevRenderX[k] ?? coreX) +
            ((ch.posX[k] ?? coreX) - (ch.prevRenderX[k] ?? coreX)) * t;
          const ty =
            (ch.prevRenderY[k] ?? coreY) +
            ((ch.posY[k] ?? coreY) - (ch.prevRenderY[k] ?? coreY)) * t;
          const tz =
            (ch.prevRenderZ[k] ?? coreZ) +
            ((ch.posZ[k] ?? coreZ) - (ch.prevRenderZ[k] ?? coreZ)) * t;
          if (tx < loX) loX = tx;
          if (tx > hiX) hiX = tx;
          if (ty < loY) loY = ty;
          if (ty > hiY) hiY = ty;
          if (tz < loZ) loZ = tz;
          if (tz > hiZ) hiZ = tz;
        }
      }
    }

    const invN = n > 0 ? 1 / n : 0;
    const midX = n > 0 ? (coreX + sumX * invN) * 0.5 : coreX;
    const midY = n > 0 ? (coreY + sumY * invN) * 0.5 : coreY;
    const midZ = n > 0 ? (coreZ + sumZ * invN) * 0.5 : coreZ;

    const rawSpanX = hiX - loX + BOUND_PAD * 2;
    const rawSpanY = hiY - loY + BOUND_PAD * 2;
    const rawSpanZ = hiZ - loZ + BOUND_PAD * 2;
    const spanX =
      rawSpanX < MIN_AXIS_SPAN
        ? MIN_AXIS_SPAN
        : rawSpanX > MAX_AXIS_SPAN
          ? MAX_AXIS_SPAN
          : rawSpanX;
    const spanY =
      rawSpanY < MIN_AXIS_SPAN
        ? MIN_AXIS_SPAN
        : rawSpanY > MAX_AXIS_SPAN
          ? MAX_AXIS_SPAN
          : rawSpanY;
    const spanZ =
      rawSpanZ < MIN_AXIS_SPAN
        ? MIN_AXIS_SPAN
        : rawSpanZ > MAX_AXIS_SPAN
          ? MAX_AXIS_SPAN
          : rawSpanZ;

    const cx = rawSpanX > MAX_AXIS_SPAN ? midX : (loX + hiX) * 0.5;
    const cy = rawSpanY > MAX_AXIS_SPAN ? midY : (loY + hiY) * 0.5;
    const cz = rawSpanZ > MAX_AXIS_SPAN ? midZ : (loZ + hiZ) * 0.5;
    this.setBounds(
      cx - spanX * 0.5,
      cy - spanY * 0.5,
      cz - spanZ * 0.5,
      cx + spanX * 0.5,
      cy + spanY * 0.5,
      cz + spanZ * 0.5,
    );
  }

  public getMaxSpan(): number {
    return Math.max(this.maxX - this.minX, this.maxY - this.minY, this.maxZ - this.minZ);
  }

  public clear(): void {
    this.density.fill(0);
    this.velX.fill(0);
    this.velY.fill(0);
    this.energy.fill(0);
  }

  /** Splat an individual Blinn-Wyvill fluid kernel `(1 - r^2/R^2)^3` into the tight world AABB. */
  public splatSphere(
    wx: number,
    wy: number,
    wz: number,
    radius: number,
    weight: number,
    vx: number,
    vy: number,
    vz: number,
    speedEnergy: number,
  ): void {
    const r = Math.max(0.08, radius);
    const r2 = r * r;
    const invR2 = 1 / r2;
    const minIx = Math.max(0, Math.floor((wx - r - this.minX) * this.invCellX));
    const maxIx = Math.min(VOL_NX - 1, Math.ceil((wx + r - this.minX) * this.invCellX));
    const minIy = Math.max(0, Math.floor((wy - r - this.minY) * this.invCellY));
    const maxIy = Math.min(VOL_NY - 1, Math.ceil((wy + r - this.minY) * this.invCellY));
    const minIz = Math.max(0, Math.floor((wz - r - this.minZ) * this.invCellZ));
    const maxIz = Math.min(VOL_NZ - 1, Math.ceil((wz + r - this.minZ) * this.invCellZ));
    if (minIx > maxIx || minIy > maxIy || minIz > maxIz) return;

    const kinE = speedEnergy > 0 ? speedEnergy : Math.hypot(vx, vy, vz);
    for (let iz = minIz; iz <= maxIz; iz++) {
      const gz = this.minZ + (iz + 0.5) * this.cellZ - wz;
      const gz2 = gz * gz;
      const zOff = iz * VOL_NY * VOL_NX;
      for (let iy = minIy; iy <= maxIy; iy++) {
        const gy = this.minY + (iy + 0.5) * this.cellY - wy;
        const gyz2 = gz2 + gy * gy;
        if (gyz2 >= r2) continue;
        const yOff = zOff + iy * VOL_NX;
        for (let ix = minIx; ix <= maxIx; ix++) {
          const gx = this.minX + (ix + 0.5) * this.cellX - wx;
          const d2 = gyz2 + gx * gx;
          if (d2 >= r2) continue;
          const q = 1 - d2 * invR2;
          const w = q * q * q * weight;
          const idx = yOff + ix;
          this.density[idx] = (this.density[idx] ?? 0) + w;
          this.velX[idx] = (this.velX[idx] ?? 0) + vx * w;
          this.velY[idx] = (this.velY[idx] ?? 0) + vy * w;
          this.energy[idx] = (this.energy[idx] ?? 0) + kinE * w;
        }
      }
    }
  }

  /**
   * Splat an oriented anisotropic Blinn-Wyvill ellipsoid kernel `(1 - d^2)^3` aligned to
   * orthonormal basis `(T, N, B)` with independent radii `(rT, rN, rB)`. Zero allocations.
   */
  public splatAnisotropicEllipsoid(
    wx: number,
    wy: number,
    wz: number,
    tx: number,
    ty: number,
    tz: number,
    nx: number,
    ny: number,
    nz: number,
    bx: number,
    by: number,
    bz: number,
    rT: number,
    rN: number,
    rB: number,
    weight: number,
    vx: number,
    vy: number,
    vz: number,
    crestEnergy: number,
  ): void {
    const rt = rT > 0.085 ? rT : 0.085;
    const rn = rN > 0.085 ? rN : 0.085;
    const rb = rB > 0.085 ? rB : 0.085;
    const ex = Math.hypot(tx * rt, nx * rn, bx * rb);
    const ey = Math.hypot(ty * rt, ny * rn, by * rb);
    const ez = Math.hypot(tz * rt, nz * rn, bz * rb);

    const minIx = Math.max(0, Math.floor((wx - ex - this.minX) * this.invCellX));
    const maxIx = Math.min(VOL_NX - 1, Math.ceil((wx + ex - this.minX) * this.invCellX));
    const minIy = Math.max(0, Math.floor((wy - ey - this.minY) * this.invCellY));
    const maxIy = Math.min(VOL_NY - 1, Math.ceil((wy + ey - this.minY) * this.invCellY));
    const minIz = Math.max(0, Math.floor((wz - ez - this.minZ) * this.invCellZ));
    const maxIz = Math.min(VOL_NZ - 1, Math.ceil((wz + ez - this.minZ) * this.invCellZ));
    if (minIx > maxIx || minIy > maxIy || minIz > maxIz) return;

    const iT = 1 / rt;
    const iN = 1 / rn;
    const iB = 1 / rb;
    const sTx = tx * iT;
    const sTy = ty * iT;
    const sTz = tz * iT;
    const sNx = nx * iN;
    const sNy = ny * iN;
    const sNz = nz * iN;
    const sBx = bx * iB;
    const sBy = by * iB;
    const sBz = bz * iB;

    const dTx = this.cellX * sTx;
    const dNx = this.cellX * sNx;
    const dBx = this.cellX * sBx;
    const gx0 = this.minX + (minIx + 0.5) * this.cellX - wx;
    const kinE = crestEnergy > 0 ? crestEnergy : Math.hypot(vx, vy, vz);

    const density = this.density;
    const velX = this.velX;
    const velY = this.velY;
    const energy = this.energy;

    for (let iz = minIz; iz <= maxIz; iz++) {
      const gz = this.minZ + (iz + 0.5) * this.cellZ - wz;
      const zT = gz * sTz;
      const zN = gz * sNz;
      const zB = gz * sBz;
      const zOff = iz * VOL_NY * VOL_NX;
      for (let iy = minIy; iy <= maxIy; iy++) {
        const gy = this.minY + (iy + 0.5) * this.cellY - wy;
        let uT = zT + gy * sTy + gx0 * sTx;
        let uN = zN + gy * sNy + gx0 * sNx;
        let uB = zB + gy * sBy + gx0 * sBx;
        const yOff = zOff + iy * VOL_NX;
        for (let ix = minIx; ix <= maxIx; ix++) {
          const d2 = uT * uT + uN * uN + uB * uB;
          if (d2 < 1) {
            const q = 1 - d2;
            const w = q * q * q * weight;
            const idx = yOff + ix;
            density[idx] = (density[idx] ?? 0) + w;
            velX[idx] = (velX[idx] ?? 0) + vx * w;
            velY[idx] = (velY[idx] ?? 0) + vy * w;
            energy[idx] = (energy[idx] ?? 0) + kinE * w;
          }
          uT += dTx;
          uN += dNx;
          uB += dBx;
        }
      }
    }
  }

  public splatPbfParticles(
    pbf: PbfFluidBody,
    alpha: number,
    activeCount: number,
    restWeight = 0,
    groundY?: number,
  ): void {
    const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    const wR = restWeight < 0 ? 0 : restWeight > 1 ? 1 : restWeight;
    const n = Math.min(pbf.posX.length, activeCount);
    for (let i = 0; i < n; i++) {
      const px = (pbf.prevX[i] ?? 0) + ((pbf.posX[i] ?? 0) - (pbf.prevX[i] ?? 0)) * t;
      const py = (pbf.prevY[i] ?? 0) + ((pbf.posY[i] ?? 0) - (pbf.prevY[i] ?? 0)) * t;
      const pz = (pbf.prevZ[i] ?? 0) + ((pbf.posZ[i] ?? 0) - (pbf.prevZ[i] ?? 0)) * t;
      const vx = pbf.velX[i] ?? 0;
      const vy = pbf.velY[i] ?? 0;
      const vz = pbf.velZ[i] ?? 0;
      const spd = Math.hypot(vx, vy, vz);
      const r = pbf.radius[i] ?? 0.27;
      const rl = pbf.role[i] ?? 1;
      const baseR = r * (rl === 2 ? 1.18 - 0.26 * wR : 1.22 - 0.1 * wR);
      const weight = rl === 2 ? 0.96 + 0.3 * wR : rl === 0 ? 1.24 + 0.12 * wR : 1.18 + 0.16 * wR;

      if (groundY !== undefined && wR > 0.12 && py < groundY + 0.42) {
        // Thick enough floor-contact sheet to bridge cleanly into the waterfall trunk without aliasing
        const floorProx = Math.max(0, Math.min(1, (groundY + 0.42 - py) / 0.42));
        const hLen = Math.hypot(vx, vz);
        const tx = hLen > 0.15 ? vx / hLen : 1;
        const tz = hLen > 0.15 ? vz / hLen : 0;
        const bx = tz;
        const bz = -tx;
        const rN = Math.max(0.12, baseR * (0.68 - 0.1 * floorProx));
        const rT = baseR * 1.32;
        const rB = baseR * 1.22;
        const crestBoost = Math.min(
          2.6,
          Math.max(spd * 0.5, rl === 2 ? 1.3 + floorProx * 0.7 : 0.6 + floorProx * 0.5),
        );
        this.splatAnisotropicEllipsoid(
          px,
          py,
          pz,
          tx,
          0,
          tz,
          0,
          1,
          0,
          bx,
          0,
          bz,
          rT,
          rN,
          rB,
          weight,
          vx,
          vy,
          vz,
          crestBoost,
        );
      } else {
        // Soft flow-aligned streaks blended toward vertical at rest to prevent horizontal worm coils
        let tx = 0;
        let ty = 1;
        let tz = 0;
        if (spd > 0.2) {
          const invS = 1 / spd;
          const vBlend = wR > 0.25 ? 0.52 * wR : 0;
          const rx = vx * invS * (1 - vBlend);
          const ry = vy * invS * (1 - vBlend) + vBlend;
          const rz = vz * invS * (1 - vBlend);
          const rLen = Math.hypot(rx, ry, rz) || 1;
          tx = rx / rLen;
          ty = ry / rLen;
          tz = rz / rLen;
        }
        const refX = Math.abs(ty) > 0.86 ? 1 : 0;
        const refY = Math.abs(ty) > 0.86 ? 0 : 1;
        const bxRaw = ty * 0 - tz * refY;
        const byRaw = tz * refX - tx * 0;
        const bzRaw = tx * refY - ty * refX;
        const bLen = Math.hypot(bxRaw, byRaw, bzRaw) || 1;
        const bx = bxRaw / bLen;
        const by = byRaw / bLen;
        const bz = bzRaw / bLen;
        const nx = by * tz - bz * ty;
        const ny = bz * tx - bx * tz;
        const nz = bx * ty - by * tx;
        const rT = baseR * (1.08 + Math.min(0.26, spd * 0.08));
        const rN = baseR * 0.88;
        const rB = baseR * 0.92;
        this.splatAnisotropicEllipsoid(
          px,
          py,
          pz,
          tx,
          ty,
          tz,
          nx,
          ny,
          nz,
          bx,
          by,
          bz,
          rT,
          rN,
          rB,
          weight,
          vx,
          vy,
          vz,
          spd * 0.72,
        );
      }
    }
  }

  public carveCavity(cx: number, cy: number, cz: number, innerRadius: number): void {
    const r = innerRadius + 0.14;
    const r2 = r * r;
    const minIx = Math.max(0, Math.floor((cx - r - this.minX) * this.invCellX));
    const maxIx = Math.min(VOL_NX - 1, Math.ceil((cx + r - this.minX) * this.invCellX));
    const minIy = Math.max(0, Math.floor((cy - r - this.minY) * this.invCellY));
    const maxIy = Math.min(VOL_NY - 1, Math.ceil((cy + r - this.minY) * this.invCellY));
    const minIz = Math.max(0, Math.floor((cz - r - this.minZ) * this.invCellZ));
    const maxIz = Math.min(VOL_NZ - 1, Math.ceil((cz + r - this.minZ) * this.invCellZ));

    for (let iz = minIz; iz <= maxIz; iz++) {
      const gz = this.minZ + (iz + 0.5) * this.cellZ - cz;
      const zOff = iz * VOL_NY * VOL_NX;
      for (let iy = minIy; iy <= maxIy; iy++) {
        const gy = this.minY + (iy + 0.5) * this.cellY - cy;
        const gyz2 = gz * gz + gy * gy;
        if (gyz2 >= r2) continue;
        const yOff = zOff + iy * VOL_NX;
        for (let ix = minIx; ix <= maxIx; ix++) {
          const gx = this.minX + (ix + 0.5) * this.cellX - cx;
          const d = Math.sqrt(gyz2 + gx * gx);
          if (d >= r) continue;
          const fade = Math.max(0, Math.min(1, (d - innerRadius) / 0.14));
          const idx = yOff + ix;
          this.density[idx] = (this.density[idx] ?? 0) * fade * fade;
        }
      }
    }
  }

  public packAtlas(): Uint8Array {
    const out = this.atlas;
    out.set(this.emptyAtlas);
    const density = this.density;
    const velX = this.velX;
    const velY = this.velY;
    const energy = this.energy;
    for (let iz = 0; iz < VOL_NZ; iz++) {
      const tileX = (iz % VOL_COLS) * VOL_NX;
      const tileY = Math.floor(iz / VOL_COLS) * VOL_NY;
      const zOff = iz * VOL_NY * VOL_NX;
      for (let iy = 0; iy < VOL_NY; iy++) {
        const rowAtlas = (tileY + iy) * VOL_ATLAS_W;
        const yOff = zOff + iy * VOL_NX;
        for (let ix = 0; ix < VOL_NX; ix++) {
          const idx = yOff + ix;
          const rho = density[idx] ?? 0;
          if (rho <= 1e-4) continue;
          const invRho = 1 / rho;
          const vx = (velX[idx] ?? 0) * invRho;
          const vy = (velY[idx] ?? 0) * invRho;
          const e = (energy[idx] ?? 0) * invRho;
          const dst = (rowAtlas + tileX + ix) * 4;
          const rb = (rho * RHO_BYTE_SCALE) | 0;
          const gb = (127.5 + vx * VEL_BYTE_SCALE) | 0;
          const bb = (127.5 + vy * VEL_BYTE_SCALE) | 0;
          const ab = (e * ENERGY_BYTE_SCALE) | 0;
          out[dst] = rb < 0 ? 0 : rb > 255 ? 255 : rb;
          out[dst + 1] = gb < 0 ? 0 : gb > 255 ? 255 : gb;
          out[dst + 2] = bb < 0 ? 0 : bb > 255 ? 255 : bb;
          out[dst + 3] = ab < 0 ? 0 : ab > 255 ? 255 : ab;
        }
      }
    }
    return out;
  }

  public sampleMaxDensity(): number {
    let m = 0;
    for (let i = 0; i < this.density.length; i++) {
      const v = this.density[i] ?? 0;
      if (v > m) m = v;
    }
    return m;
  }
}
