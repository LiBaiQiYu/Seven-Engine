import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Matrix4, Vector3, clamp } from '@ure/math';
import {
  PLANET_INDEX,
  STAR_COUNT,
  type PlanetTelemetry,
  type ThreeBodySimulation,
} from './simulation';

// Perspective-scaled true spherical planetary cap:
// Horizon tangent sits naturally at d = sqrt(2 * R * h) ≈ 0.76 (42:1 eye-to-horizon ratio),
// simulating a vast real planet while staying compact (< 1.08) so grazing stars are never occluded.
const PLANET_CURVE_RADIUS = 16.0;
const GROUND_RADIUS = 1.08;
const EYE_HEIGHT = 0.018;

/**
 * Smooth spherical planetary surface cap (zero mountain ridges, pure curved horizon).
 */
export function createTrisolaranGroundMesh(): Mesh {
  const rings = 24;
  const segs = 64;
  const vertCount = 1 + rings * segs;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  positions[0] = 0;
  positions[1] = 0;
  positions[2] = 0;
  normals[0] = 0;
  normals[1] = 1;
  normals[2] = 0;
  uvs[0] = 0.5;
  uvs[1] = 0.5;

  const r2 = PLANET_CURVE_RADIUS * PLANET_CURVE_RADIUS;
  let vIdx = 1;
  for (let r = 1; r <= rings; r++) {
    const t = r / rings;
    const rad = GROUND_RADIUS * (0.12 * t + 0.88 * t * t);
    const y = Math.sqrt(Math.max(0, r2 - rad * rad)) - PLANET_CURVE_RADIUS;
    const ny = Math.sqrt(Math.max(0, 1 - (rad * rad) / r2));
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      const nx = x / PLANET_CURVE_RADIUS;
      const nz = z / PLANET_CURVE_RADIUS;

      positions[vIdx * 3] = x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = z;
      normals[vIdx * 3] = nx;
      normals[vIdx * 3 + 1] = ny;
      normals[vIdx * 3 + 2] = nz;
      uvs[vIdx * 2] = 0.5 + (x / (GROUND_RADIUS * 2)) * 14.0;
      uvs[vIdx * 2 + 1] = 0.5 + (z / (GROUND_RADIUS * 2)) * 14.0;
      vIdx++;
    }
  }

  const indices: number[] = [];
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    indices.push(0, 1 + next, 1 + s);
  }
  for (let r = 1; r < rings; r++) {
    const innerBase = 1 + (r - 1) * segs;
    const outerBase = 1 + r * segs;
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      const i0 = innerBase + s;
      const i1 = innerBase + next;
      const o0 = outerBase + s;
      const o1 = outerBase + next;
      indices.push(i0, o1, o0);
      indices.push(i0, i1, o1);
    }
  }

  const id = 'tb-trisolaris-ground';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'TrisolarisGround', [primitive]);
}

/**
 * Continuous 360° smooth atmospheric horizon band hugging the terrain rim.
 * Uses a pure 1D vertical gradient texture so horizon scattering is silky-smooth with zero spots.
 */
export function createHorizonDomeMesh(): Mesh {
  const segs = 64;
  const rows = 16;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Full closed upper sky hemisphere (+90 deg zenith pole down to -1.5 deg horizon): ZERO zenith hole!
  const radius = GROUND_RADIUS * 0.99;
  const maxElev = Math.PI * 0.5;
  const minElev = -0.1;
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const elev = maxElev - v * (maxElev - minElev);
    const ce = Math.cos(elev);
    const se = Math.sin(elev);
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const ang = u * Math.PI * 2;
      const x = Math.cos(ang) * ce * radius;
      const y = se * radius;
      const z = Math.sin(ang) * ce * radius;
      positions.push(x, y, z);
      normals.push(-Math.cos(ang) * ce, -se, -Math.sin(ang) * ce);
      // v=0 at zenith (+90 deg, alpha=0) -> v=1 at horizon (-1.5 deg, soft twilight peak)
      uvs.push(u, v);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rows; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b, b, d, c);
    }
  }

  const id = 'tb-horizon-dome';
  const vertices = createInterleavedVertexBuffer(positions, normals, uvs);
  const primitive = new MeshPrimitive({
    id: `${id}:0`,
    vertices,
    indices: createIndexArray(indices, vertices.vertexCount),
  });
  return new Mesh(id, 'HorizonDome', [primitive]);
}

export interface SurfaceFrameState {
  readonly eyePos: Vector3;
  readonly lookTarget: Vector3;
  readonly upDir: Vector3;
  readonly groundMatrix: Matrix4;
  readonly skyClearR: number;
  readonly skyClearG: number;
  readonly skyClearB: number;
  readonly horizonR: number;
  readonly horizonG: number;
  readonly horizonB: number;
  readonly horizonAlpha: number;
  readonly sunsAboveHorizon: number;
  readonly daylight: number;
  readonly starVisibility: number;
}

export class TrisolarisSurfaceView {
  readonly eyePos = new Vector3();
  readonly lookTarget = new Vector3();
  readonly upDir = new Vector3(0, 1, 0);
  readonly groundMatrix = new Matrix4();

  private readonly east = new Vector3(1, 0, 0);
  private readonly north = new Vector3(0, 0, -1);
  private readonly targetUp = new Vector3(0, 1, 0);
  private readonly aimDir = new Vector3(0, 0, -1);

  private skyR = 0.004;
  private skyG = 0.007;
  private skyB = 0.016;
  private sunsAbove = 0;

  orientTowardStars(sim: ThreeBodySimulation): number {
    this.computeStarVistaFrame(sim, this.upDir, this.aimDir);
    this.rebuildTangentBasis();
    const projE =
      this.aimDir.x * this.east.x + this.aimDir.y * this.east.y + this.aimDir.z * this.east.z;
    const projN =
      this.aimDir.x * this.north.x + this.aimDir.y * this.north.y + this.aimDir.z * this.north.z;
    return Math.atan2(projE, projN);
  }

  update(
    dt: number,
    sim: ThreeBodySimulation,
    tel: PlanetTelemetry,
    lookYaw: number,
    lookPitch: number,
  ): SurfaceFrameState {
    this.computeStarVistaFrame(sim, this.targetUp, this.aimDir);
    const track = 1 - Math.exp(-Math.min(dt, 0.05) * 0.18);
    this.upDir.x += (this.targetUp.x - this.upDir.x) * track;
    this.upDir.y += (this.targetUp.y - this.upDir.y) * track;
    this.upDir.z += (this.targetUp.z - this.upDir.z) * track;
    const uLen = Math.hypot(this.upDir.x, this.upDir.y, this.upDir.z) || 1;
    this.upDir.scale(1 / uLen);
    this.rebuildTangentBasis();

    const px = sim.pos[PLANET_INDEX * 3] ?? 0;
    const py = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
    const pz = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;

    const gx = px - this.upDir.x * EYE_HEIGHT;
    const gy = py - this.upDir.y * EYE_HEIGHT;
    const gz = pz - this.upDir.z * EYE_HEIGHT;
    this.writeBasisMatrix(this.groundMatrix, gx, gy, gz, 1, 1, 1);

    this.eyePos.set(px, py, pz);

    const cp = Math.cos(lookPitch);
    const sp = Math.sin(lookPitch);
    const sy = Math.sin(lookYaw);
    const cy = Math.cos(lookYaw);
    const dirX = (this.east.x * sy + this.north.x * cy) * cp + this.upDir.x * sp;
    const dirY = (this.east.y * sy + this.north.y * cy) * cp + this.upDir.y * sp;
    const dirZ = (this.east.z * sy + this.north.z * cy) * cp + this.upDir.z * sp;
    this.lookTarget.set(px + dirX * 10, py + dirY * 10, pz + dirZ * 10);

    // Authentic planetary atmosphere & day-night scattering:
    // - Close suns high above horizon -> luminous Rayleigh blue / scorching amber daytime (washes out stars)
    // - Low suns near horizon -> twilight rose-amber horizon glow + emerging stars
    // - All suns below horizon OR far away ("三颗飞星") -> pitch-black starry night with full Milky Way!
    let skyFlux = 0;
    let twilightFlux = 0;
    let sunTintR = 0;
    let sunTintG = 0;
    let sunTintB = 0;
    let aboveCount = 0;
    const stars = sim.currentPreset.stars;
    const heat = clamp((tel.temperatureK - 340) / 260, 0, 1);
    const cold = clamp((240 - tel.temperatureK) / 110, 0, 1);

    for (let i = 0; i < STAR_COUNT; i++) {
      const s = stars[i];
      if (!s) continue;
      const dx = (sim.pos[i * 3] ?? 0) - px;
      const dy = (sim.pos[i * 3 + 1] ?? 0) - py;
      const dz = (sim.pos[i * 3 + 2] ?? 0) - pz;
      const dist = Math.hypot(dx, dy, dz) || 1;
      const sinAlt = (dx * this.upDir.x + dy * this.upDir.y + dz * this.upDir.z) / dist;
      if (sinAlt > -0.1) {
        if (sinAlt > 0) aboveCount++;
        const occ = sim.starOccultation[i] ?? 0;
        const lum = (sim.luminosities[i] ?? 1) * (1 - 0.85 * occ);
        // True inverse-square irradiance so distant Flying Stars (d > 30) yield true starry night!
        const irr = (lum * sim.currentPreset.fluxScale) / (dist * dist);
        const altWeight = clamp((sinAlt + 0.06) / 0.55, 0, 1);
        const contrib = irr * altWeight;
        skyFlux += contrib;
        // Twilight peaks when a sun sits near the horizon (-0.08..+0.28)
        const lowSun = clamp(1 - Math.abs(sinAlt - 0.08) / 0.28, 0, 1);
        twilightFlux += irr * lowSun;
        sunTintR += s.coreColor.r * contrib;
        sunTintG += s.coreColor.g * contrib;
        sunTintB += s.coreColor.b * contrib;
      }
    }

    // Smooth threshold so distant Flying Stars (skyFlux < 0.08) yield true pitch-black starry night!
    const effFlux = Math.max(0, skyFlux - 0.08);
    const daylight = clamp(Math.log1p(effFlux * 2.2) / 1.85, 0, 1);
    const scorch = clamp(Math.log1p(Math.max(0, skyFlux - 1.2) * 1.4) / 2.0, 0, 1);
    const starVisibility = clamp(1 - daylight * 1.45, 0, 1);
    const invFlux = skyFlux > 1e-4 ? 1 / skyFlux : 0;
    const avgR = skyFlux > 1e-4 ? sunTintR * invFlux : 0.6;
    const avgG = skyFlux > 1e-4 ? sunTintG * invFlux : 0.75;
    const avgB = skyFlux > 1e-4 ? sunTintB * invFlux : 1.0;

    // Pitch-black starry night -> Earth-like Rayleigh cerulean day -> blazing golden/amber close approach
    const heatMix = clamp(heat * 0.75 + scorch * 0.55, 0, 1);
    const dayR = 0.001 + daylight * (0.11 * avgR + heatMix * 0.62) + scorch * (0.48 * avgR + 0.18);
    const dayG =
      0.002 +
      daylight * (0.34 * avgG * (1 - heatMix * 0.35) + heatMix * 0.24) +
      scorch * (0.36 * avgG + 0.1);
    const dayB =
      0.005 +
      daylight * (0.82 * avgB * (1 - heatMix * 0.65) + cold * 0.14) +
      scorch * (0.22 * avgB);

    this.sunsAbove = aboveCount;
    this.skyR = clamp(dayR, 0.001, 1.45);
    this.skyG = clamp(dayG, 0.002, 1.25);
    this.skyB = clamp(dayB, 0.005, 1.35);

    // Horizon mist vanishes to a whisper at night / Flying Stars, blooms warmly at twilight & daytime
    const twi = clamp(Math.log1p(Math.max(0, twilightFlux - 0.06) * 2.4) * 0.6, 0, 1);
    const horizonR = clamp(
      0.02 + daylight * (0.42 * avgR + 0.18) + twi * 0.68 + heatMix * 0.58 + scorch * 0.45,
      0.02,
      1.85,
    );
    const horizonG = clamp(
      0.04 + daylight * (0.58 * avgG + 0.16) + twi * 0.32 + heatMix * 0.22 + scorch * 0.32,
      0.03,
      1.55,
    );
    const horizonB = clamp(
      0.08 + daylight * (0.85 * avgB * (1 - heatMix * 0.55) + 0.14) + cold * 0.22 + scorch * 0.14,
      0.04,
      1.65,
    );
    const horizonAlpha = clamp(0.015 + daylight * 0.62 + twi * 0.32 + scorch * 0.22, 0.015, 0.92);

    return {
      eyePos: this.eyePos,
      lookTarget: this.lookTarget,
      upDir: this.upDir,
      groundMatrix: this.groundMatrix,
      skyClearR: this.skyR,
      skyClearG: this.skyG,
      skyClearB: this.skyB,
      horizonR,
      horizonG,
      horizonB,
      horizonAlpha,
      sunsAboveHorizon: this.sunsAbove,
      daylight,
      starVisibility,
    };
  }

  private rebuildTangentBasis(): void {
    const refX = Math.abs(this.upDir.y) < 0.92 ? 0 : 1;
    const refY = Math.abs(this.upDir.y) < 0.92 ? 1 : 0;
    const refZ = 0;
    this.east.set(
      refY * this.upDir.z - refZ * this.upDir.y,
      refZ * this.upDir.x - refX * this.upDir.z,
      refX * this.upDir.y - refY * this.upDir.x,
    );
    const eLen = Math.hypot(this.east.x, this.east.y, this.east.z) || 1;
    this.east.scale(1 / eLen);
    this.north.set(
      this.east.y * this.upDir.z - this.east.z * this.upDir.y,
      this.east.z * this.upDir.x - this.east.x * this.upDir.z,
      this.east.x * this.upDir.y - this.east.y * this.upDir.x,
    );
  }

  private computeStarVistaFrame(sim: ThreeBodySimulation, outUp: Vector3, outAim: Vector3): void {
    const px = sim.pos[PLANET_INDEX * 3] ?? 0;
    const py = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
    const pz = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;

    const dirs: { x: number; y: number; z: number; flux: number }[] = [];
    for (let i = 0; i < STAR_COUNT; i++) {
      const dx = (sim.pos[i * 3] ?? 0) - px;
      const dy = (sim.pos[i * 3 + 1] ?? 0) - py;
      const dz = (sim.pos[i * 3 + 2] ?? 0) - pz;
      const d = Math.hypot(dx, dy, dz) || 1;
      dirs.push({ x: dx / d, y: dy / d, z: dz / d, flux: (sim.luminosities[i] ?? 1) / (d * d) });
    }

    let bestScore = -1;
    let aimX = dirs[0]?.x ?? 0;
    let aimY = dirs[0]?.y ?? 0;
    let aimZ = dirs[0]?.z ?? -1;

    for (let i = 0; i < dirs.length; i++) {
      const a = dirs[i];
      if (!a) continue;
      if (a.flux > bestScore) {
        bestScore = a.flux;
        aimX = a.x;
        aimY = a.y;
        aimZ = a.z;
      }
      for (let j = i + 1; j < dirs.length; j++) {
        const b = dirs[j];
        if (!b) continue;
        const cosAng = a.x * b.x + a.y * b.y + a.z * b.z;
        if (cosAng > -0.25) {
          const pairScore = (a.flux + b.flux) * (0.75 + 0.55 * Math.max(0, cosAng));
          if (pairScore > bestScore) {
            bestScore = pairScore;
            const mx = a.x + b.x;
            const my = a.y + b.y;
            const mz = a.z + b.z;
            const mLen = Math.hypot(mx, my, mz) || 1;
            aimX = mx / mLen;
            aimY = my / mLen;
            aimZ = mz / mLen;
          }
        }
      }
    }

    outAim.set(aimX, aimY, aimZ);

    let perpX = -aimZ;
    let perpY = 0.9;
    let perpZ = aimX;
    const dot = perpX * aimX + perpY * aimY + perpZ * aimZ;
    perpX -= aimX * dot;
    perpY -= aimY * dot;
    perpZ -= aimZ * dot;
    const pLen = Math.hypot(perpX, perpY, perpZ) || 1;
    perpX /= pLen;
    perpY /= pLen;
    perpZ /= pLen;

    const ux = aimX * 0.4 + perpX * 0.9165;
    const uy = aimY * 0.4 + perpY * 0.9165;
    const uz = aimZ * 0.4 + perpZ * 0.9165;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    outUp.set(ux / uLen, uy / uLen, uz / uLen);
  }

  private writeBasisMatrix(
    out: Matrix4,
    tx: number,
    ty: number,
    tz: number,
    sx: number,
    sy: number,
    sz: number,
  ): void {
    const e = out.elements;
    e[0] = this.east.x * sx;
    e[1] = this.east.y * sx;
    e[2] = this.east.z * sx;
    e[3] = 0;
    e[4] = this.upDir.x * sy;
    e[5] = this.upDir.y * sy;
    e[6] = this.upDir.z * sy;
    e[7] = 0;
    e[8] = this.north.x * sz;
    e[9] = this.north.y * sz;
    e[10] = this.north.z * sz;
    e[11] = 0;
    e[12] = tx;
    e[13] = ty;
    e[14] = tz;
    e[15] = 1;
  }
}
