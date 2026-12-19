import { Matrix4, Quaternion, SeededRandom, Vector3, clamp } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  type InstancedBillboardBatch,
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
  type Material,
  type MeshHandle,
  RIBBON_VERTEX_FLOATS,
  type RibbonBatch,
  type TextureHandle,
  packMeshInstance,
  packMeshInstanceEmissive,
} from '@ure/renderer-core';
import {
  PLANET_INDEX,
  STAR_COUNT,
  type PlanetTelemetry,
  type ThreeBodySimulation,
} from './simulation';

const ARM_SEGS = 14;
const MAX_ARM_VERTS = 2 * ARM_SEGS * 6;

function writeArmVert(
  buf: Float32Array,
  vertIdx: number,
  px: number,
  py: number,
  pz: number,
  halfW: number,
  tx: number,
  ty: number,
  tz: number,
  u: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const o = vertIdx * RIBBON_VERTEX_FLOATS;
  buf[o] = px;
  buf[o + 1] = py;
  buf[o + 2] = pz;
  buf[o + 3] = halfW;
  buf[o + 4] = tx;
  buf[o + 5] = ty;
  buf[o + 6] = tz;
  buf[o + 7] = u;
  buf[o + 8] = r;
  buf[o + 9] = g;
  buf[o + 10] = b;
  buf[o + 11] = a;
}

/**
 * Event-driven zero-GC SoA particle system for Roche-limit tidal disruption ("大撕裂") and
 * extreme-heat crustal outgassing. Idle cost = 0 draw calls / 0 active particles.
 * Stripped crustal shards and molten vapor plumes follow real 3-star gravity into curved tidal tails.
 */
export class TidalDisruptionSystem {
  private readonly maxShards: number;
  private readonly maxPlumes: number;
  private readonly rng = new SeededRandom(90125);

  private readonly sPos: Float32Array;
  private readonly sVel: Float32Array;
  private readonly sAge: Float32Array;
  private readonly sLife: Float32Array;
  private readonly sSize: Float32Array;
  private readonly sHeat: Float32Array;
  private readonly sRot: Float32Array;
  private readonly sSpin: Float32Array;
  private readonly sAxis: Float32Array;
  private readonly sAspect: Float32Array;
  private readonly shardInstances: Float32Array;
  private readonly debrisData: Float32Array;
  private readonly debrisEmissive: Float32Array;
  private readonly debrisPos = new Vector3();
  private readonly debrisAxis = new Vector3();
  private readonly debrisQuat = new Quaternion();
  private readonly debrisScale = new Vector3();
  private readonly debrisMatrix = new Matrix4();
  private readonly debrisTint = { r: 0.48, g: 0.38, b: 0.33, a: 1 };
  private debrisVersion = 0;
  private readonly armVerts = new Float32Array(MAX_ARM_VERTS * RIBBON_VERTEX_FLOATS);
  private readonly armX = new Float32Array(ARM_SEGS + 1);
  private readonly armY = new Float32Array(ARM_SEGS + 1);
  private readonly armZ = new Float32Array(ARM_SEGS + 1);
  private readonly armTX = new Float32Array(ARM_SEGS + 1);
  private readonly armTY = new Float32Array(ARM_SEGS + 1);
  private readonly armTZ = new Float32Array(ARM_SEGS + 1);
  private shardCursor = 0;

  private readonly pPos: Float32Array;
  private readonly pVel: Float32Array;
  private readonly pAge: Float32Array;
  private readonly pLife: Float32Array;
  private readonly pSize: Float32Array;
  private readonly pRot: Float32Array;
  private readonly plumeInstances: Float32Array;
  private plumeCursor = 0;

  private shardSpawnAccum = 0;
  private plumeSpawnAccum = 0;

  constructor(mobile: boolean) {
    this.maxShards = mobile ? 180 : 340;
    this.maxPlumes = mobile ? 56 : 112;

    this.sPos = new Float32Array(this.maxShards * 3);
    this.sVel = new Float32Array(this.maxShards * 3);
    this.sAge = new Float32Array(this.maxShards);
    this.sLife = new Float32Array(this.maxShards);
    this.sSize = new Float32Array(this.maxShards);
    this.sHeat = new Float32Array(this.maxShards);
    this.sRot = new Float32Array(this.maxShards);
    this.sSpin = new Float32Array(this.maxShards);
    this.sAxis = new Float32Array(this.maxShards * 3);
    this.sAspect = new Float32Array(this.maxShards * 3);
    this.shardInstances = new Float32Array(this.maxShards * BILLBOARD_INSTANCE_FLOATS);
    this.debrisData = new Float32Array(this.maxShards * MESH_INSTANCE_FLOATS);
    this.debrisEmissive = new Float32Array(this.maxShards * 4);

    this.pPos = new Float32Array(this.maxPlumes * 3);
    this.pVel = new Float32Array(this.maxPlumes * 3);
    this.pAge = new Float32Array(this.maxPlumes);
    this.pLife = new Float32Array(this.maxPlumes);
    this.pSize = new Float32Array(this.maxPlumes);
    this.pRot = new Float32Array(this.maxPlumes);
    this.plumeInstances = new Float32Array(this.maxPlumes * BILLBOARD_INSTANCE_FLOATS);
  }

  reset(): void {
    this.sLife.fill(0);
    this.pLife.fill(0);
    this.shardSpawnAccum = 0;
    this.plumeSpawnAccum = 0;
  }

  update(dt: number, sim: ThreeBodySimulation, tel: PlanetTelemetry): void {
    if (dt <= 0) return;

    const tidalIntensity = clamp((tel.tidalStress - 0.42) / 0.58, 0, 1);
    const emitStrength = tidalIntensity;

    if (emitStrength > 0.02) {
      const shardRate = 18 + emitStrength * 110;
      const plumeRate = 5 + emitStrength * 32;
      this.shardSpawnAccum += dt * shardRate;
      this.plumeSpawnAccum += dt * plumeRate;

      const px = sim.pos[PLANET_INDEX * 3] ?? 0;
      const py = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
      const pz = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;
      const pvx = sim.vel[PLANET_INDEX * 3] ?? 0;
      const pvy = sim.vel[PLANET_INDEX * 3 + 1] ?? 0;
      const pvz = sim.vel[PLANET_INDEX * 3 + 2] ?? 0;

      const ns = tel.nearestStarIndex;
      let tx = (sim.pos[ns * 3] ?? 0) - px;
      let ty = (sim.pos[ns * 3 + 1] ?? 0) - py;
      let tz = (sim.pos[ns * 3 + 2] ?? 0) - pz;
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen;
      ty /= tLen;
      tz /= tLen;

      while (this.shardSpawnAccum >= 1) {
        this.shardSpawnAccum -= 1;
        this.spawnShard(px, py, pz, pvx, pvy, pvz, tx, ty, tz, emitStrength);
      }
      while (this.plumeSpawnAccum >= 1) {
        this.plumeSpawnAccum -= 1;
        this.spawnPlume(px, py, pz, pvx, pvy, pvz, tx, ty, tz, emitStrength);
      }
    }

    this.stepPool(dt, sim, this.maxShards, this.sPos, this.sVel, this.sAge, this.sLife);
    this.stepPool(dt, sim, this.maxPlumes, this.pPos, this.pVel, this.pAge, this.pLife);
  }

  appendBatches(
    out: InstancedBillboardBatch[],
    shardTex: TextureHandle,
    plumeTex: TextureHandle,
    elapsed: number,
  ): void {
    let plumeCount = 0;
    for (let i = 0; i < this.maxPlumes; i++) {
      const life = this.pLife[i] ?? 0;
      if (life <= 0) continue;
      const u = clamp((this.pAge[i] ?? 0) / life, 0, 1);
      const fade = Math.sin(Math.PI * u);
      const o = plumeCount * BILLBOARD_INSTANCE_FLOATS;
      const p3 = i * 3;
      this.plumeInstances[o] = this.pPos[p3] ?? 0;
      this.plumeInstances[o + 1] = this.pPos[p3 + 1] ?? 0;
      this.plumeInstances[o + 2] = this.pPos[p3 + 2] ?? 0;
      this.plumeInstances[o + 3] = (this.pSize[i] ?? 0.34) * (0.45 + u * 0.72);
      this.plumeInstances[o + 4] = 1.1 - u * 0.42;
      this.plumeInstances[o + 5] = 0.52 - u * 0.34;
      this.plumeInstances[o + 6] = 0.24 - u * 0.14;
      this.plumeInstances[o + 7] = fade * 0.15;
      this.plumeInstances[o + 8] = (this.pRot[i] ?? 0) + elapsed * 0.22;
      this.plumeInstances[o + 9] = 0;
      this.plumeInstances[o + 10] = 1;
      this.plumeInstances[o + 11] = 1;
      plumeCount++;
    }

    if (plumeCount > 0) {
      out.push({
        id: 'tb-tidal-plumes',
        instanceData: this.plumeInstances,
        instanceCount: plumeCount,
        texture: plumeTex,
        blendMode: 'additive',
        shadingMode: 'standard',
        halfRes: true,
      });
    }

    let shardCount = 0;
    for (let i = 0; i < this.maxShards; i++) {
      const life = this.sLife[i] ?? 0;
      if (life <= 0) continue;
      const u = clamp((this.sAge[i] ?? 0) / life, 0, 1);
      const fade = (1 - u) * Math.min(1, u * 8);
      const h = this.sHeat[i] ?? 0.7;
      const o = shardCount * BILLBOARD_INSTANCE_FLOATS;
      const p3 = i * 3;
      this.shardInstances[o] = this.sPos[p3] ?? 0;
      this.shardInstances[o + 1] = this.sPos[p3 + 1] ?? 0;
      this.shardInstances[o + 2] = this.sPos[p3 + 2] ?? 0;
      this.shardInstances[o + 3] = (this.sSize[i] ?? 0.12) * (0.72 - 0.32 * u);
      this.shardInstances[o + 4] = 1.45 + h * 0.45;
      this.shardInstances[o + 5] = clamp(0.85 * h * (1 - u * 0.65) + 0.18, 0.12, 1.3);
      this.shardInstances[o + 6] = clamp(0.55 * h * (1 - u * 0.88), 0.04, 0.9);
      this.shardInstances[o + 7] = fade * 0.96;
      this.shardInstances[o + 8] = (this.sRot[i] ?? 0) + (this.sSpin[i] ?? 0) * (this.sAge[i] ?? 0);
      this.shardInstances[o + 9] = 0;
      this.shardInstances[o + 10] = 1;
      this.shardInstances[o + 11] = 1;
      shardCount++;
    }

    if (shardCount > 0) {
      out.push({
        id: 'tb-tidal-shards',
        instanceData: this.shardInstances,
        instanceCount: shardCount,
        texture: shardTex,
        blendMode: 'additive',
        shadingMode: 'standard',
      });
    }
  }

  /**
   * Build a GPU-instanced batch of normal-lit 3D tumbling molten rock fragments with per-instance
   * cooling thermal emission (`ADR-0104 / URE-0039`, works on both WebGL2 and WebGPU).
   */
  buildDebrisBatch(mesh: MeshHandle, material: Material): InstancedMeshBatch | null {
    let count = 0;
    for (let i = 0; i < this.maxShards; i++) {
      const life = this.sLife[i] ?? 0;
      if (life <= 0) continue;
      const u = clamp((this.sAge[i] ?? 0) / life, 0, 1);
      const scaleFade = (1 - u * 0.5) * Math.min(1, u * 10 + 0.15);
      const sz = (this.sSize[i] ?? 0.1) * 0.44 * scaleFade;
      const p3 = i * 3;
      this.debrisPos.set(this.sPos[p3] ?? 0, this.sPos[p3 + 1] ?? 0, this.sPos[p3 + 2] ?? 0);
      this.debrisAxis.set(this.sAxis[p3] ?? 0, this.sAxis[p3 + 1] ?? 1, this.sAxis[p3 + 2] ?? 0);
      const angle = (this.sRot[i] ?? 0) + (this.sSpin[i] ?? 0) * (this.sAge[i] ?? 0);
      this.debrisQuat.fromAxisAngle(this.debrisAxis, angle);
      this.debrisScale.set(
        sz * (this.sAspect[p3] ?? 1),
        sz * (this.sAspect[p3 + 1] ?? 0.7),
        sz * (this.sAspect[p3 + 2] ?? 1.2),
      );
      this.debrisMatrix.compose(this.debrisPos, this.debrisQuat, this.debrisScale);
      packMeshInstance(this.debrisData, count, this.debrisMatrix, this.debrisTint);

      const h = this.sHeat[i] ?? 0.8;
      const cool = Math.pow(1 - u, 1.55);
      const emR = 1.45;
      const emG = clamp(0.42 * cool * h + 0.04, 0.02, 0.55);
      const emB = clamp(0.11 * cool * cool * h, 0.005, 0.14);
      const intensity = (0.04 + 0.68 * cool) * h * Math.min(1, u * 6 + 0.3);
      packMeshInstanceEmissive(this.debrisEmissive, count, emR, emG, emB, intensity);
      count++;
    }
    if (count === 0) return null;
    this.debrisVersion = (this.debrisVersion + 1) & 0x7fffffff;
    return {
      id: 'tb-tidal-debris-3d',
      mesh,
      material,
      instanceData: this.debrisData,
      emissiveData: this.debrisEmissive,
      instanceCount: count,
      castShadow: false,
      version: this.debrisVersion,
    };
  }

  /**
   * Cohesive L1/L2 dual-arm S-curve glowing magma filament ribbon linking Trisolaris's tidal
   * bulges into the inward accretion stream and outward stripped debris arm.
   */
  buildTidalArmRibbon(
    sim: ThreeBodySimulation,
    tel: PlanetTelemetry,
    elapsed: number,
  ): RibbonBatch | null {
    const strength = clamp((tel.tidalStress - 0.35) / 0.65, 0, 1);
    if (strength <= 0.04) return null;

    const px = sim.pos[PLANET_INDEX * 3] ?? 0;
    const py = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
    const pz = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;
    const pvx = sim.vel[PLANET_INDEX * 3] ?? 0;
    const pvy = sim.vel[PLANET_INDEX * 3 + 1] ?? 0;
    const pvz = sim.vel[PLANET_INDEX * 3 + 2] ?? 0;
    const pvLen = Math.hypot(pvx, pvy, pvz) || 1;
    const vx = pvx / pvLen;
    const vy = pvy / pvLen;
    const vz = pvz / pvLen;

    const ns = clamp(tel.nearestStarIndex, 0, STAR_COUNT - 1);
    let tx = (sim.pos[ns * 3] ?? 0) - px;
    let ty = (sim.pos[ns * 3 + 1] ?? 0) - py;
    let tz = (sim.pos[ns * 3 + 2] ?? 0) - pz;
    const dist = Math.hypot(tx, ty, tz) || 1;
    tx /= dist;
    ty /= dist;
    tz /= dist;

    let vertCursor = 0;
    const armX = this.armX;
    const armY = this.armY;
    const armZ = this.armZ;
    const armTX = this.armTX;
    const armTY = this.armTY;
    const armTZ = this.armTZ;

    for (let arm = 0; arm < 2; arm++) {
      const sign = arm === 0 ? 1 : -1;
      const armLen = Math.min(dist * 0.62, 1.35 + strength * 2.4);
      const step = armLen / ARM_SEGS;
      armX[0] = px + tx * sign * 0.32;
      armY[0] = py + ty * sign * 0.32;
      armZ[0] = pz + tz * sign * 0.32;

      for (let k = 0; k < ARM_SEGS; k++) {
        const tMid = (k + 0.5) / ARM_SEGS;
        const shear = Math.pow(tMid, 1.25) * 0.68;
        let dx = tx * sign * (1 - shear * 0.45) + vx * sign * shear;
        let dy = ty * sign * (1 - shear * 0.45) + vy * sign * shear;
        let dz = tz * sign * (1 - shear * 0.45) + vz * sign * shear;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl;
        dy /= dl;
        dz /= dl;
        armX[k + 1] = (armX[k] ?? 0) + dx * step;
        armY[k + 1] = (armY[k] ?? 0) + dy * step;
        armZ[k + 1] = (armZ[k] ?? 0) + dz * step;
      }

      for (let k = 0; k <= ARM_SEGS; k++) {
        const i0 = Math.max(0, k - 1);
        const i1 = Math.min(ARM_SEGS, k + 1);
        const dx = (armX[i1] ?? 0) - (armX[i0] ?? 0);
        const dy = (armY[i1] ?? 0) - (armY[i0] ?? 0);
        const dz = (armZ[i1] ?? 0) - (armZ[i0] ?? 0);
        const dl = Math.hypot(dx, dy, dz) || 1;
        armTX[k] = dx / dl;
        armTY[k] = dy / dl;
        armTZ[k] = dz / dl;
      }

      for (let k = 0; k < ARM_SEGS; k++) {
        const t0 = k / ARM_SEGS;
        const t1 = (k + 1) / ARM_SEGS;
        const p0x = armX[k] ?? 0;
        const p0y = armY[k] ?? 0;
        const p0z = armZ[k] ?? 0;
        const p1x = armX[k + 1] ?? 0;
        const p1y = armY[k + 1] ?? 0;
        const p1z = armZ[k + 1] ?? 0;
        const t0x = armTX[k] ?? tx;
        const t0y = armTY[k] ?? ty;
        const t0z = armTZ[k] ?? tz;
        const t1x = armTX[k + 1] ?? tx;
        const t1y = armTY[k + 1] ?? ty;
        const t1z = armTZ[k + 1] ?? tz;

        const w0 = (0.09 + 0.14 * t0) * (0.7 + strength * 0.4);
        const w1 = (0.09 + 0.14 * t1) * (0.7 + strength * 0.4);
        const a0 = Math.pow(1 - t0, 1.35) * clamp(t0 * 6, 0.2, 1) * strength * 0.56;
        const a1 = Math.pow(1 - t1, 1.35) * clamp(t1 * 6, 0.2, 1) * strength * 0.56;

        const r0 = 1.35 - t0 * 0.35;
        const g0 = 0.72 - t0 * 0.42;
        const b0 = 0.3 - t0 * 0.22;
        const r1 = 1.35 - t1 * 0.35;
        const g1 = 0.72 - t1 * 0.42;
        const b1 = 0.3 - t1 * 0.22;

        writeArmVert(
          this.armVerts,
          vertCursor++,
          p0x,
          p0y,
          p0z,
          -w0,
          t0x,
          t0y,
          t0z,
          1 - t0,
          r0,
          g0,
          b0,
          a0,
        );
        writeArmVert(
          this.armVerts,
          vertCursor++,
          p0x,
          p0y,
          p0z,
          w0,
          t0x,
          t0y,
          t0z,
          1 - t0,
          r0,
          g0,
          b0,
          a0,
        );
        writeArmVert(
          this.armVerts,
          vertCursor++,
          p1x,
          p1y,
          p1z,
          w1,
          t1x,
          t1y,
          t1z,
          1 - t1,
          r1,
          g1,
          b1,
          a1,
        );
        writeArmVert(
          this.armVerts,
          vertCursor++,
          p0x,
          p0y,
          p0z,
          -w0,
          t0x,
          t0y,
          t0z,
          1 - t0,
          r0,
          g0,
          b0,
          a0,
        );
        writeArmVert(
          this.armVerts,
          vertCursor++,
          p1x,
          p1y,
          p1z,
          w1,
          t1x,
          t1y,
          t1z,
          1 - t1,
          r1,
          g1,
          b1,
          a1,
        );
        writeArmVert(
          this.armVerts,
          vertCursor++,
          p1x,
          p1y,
          p1z,
          -w1,
          t1x,
          t1y,
          t1z,
          1 - t1,
          r1,
          g1,
          b1,
          a1,
        );
      }
    }

    if (vertCursor === 0) return null;
    return {
      id: 'tb-tidal-arms',
      vertices: this.armVerts,
      vertexCount: vertCursor,
      blendMode: 'additive',
      coreSharpness: 2.0,
      coreIntensity: 0.78,
      time: elapsed,
    };
  }

  private spawnShard(
    px: number,
    py: number,
    pz: number,
    pvx: number,
    pvy: number,
    pvz: number,
    tx: number,
    ty: number,
    tz: number,
    strength: number,
  ): void {
    const idx = this.shardCursor;
    this.shardCursor = (this.shardCursor + 1) % this.maxShards;
    const o = idx * 3;
    const lobe = this.rng.nextRange(0, 1) > 0.45 ? 1 : -1;
    const pvLen = Math.hypot(pvx, pvy, pvz) || 1;
    const vx = pvx / pvLen;
    const vy = pvy / pvLen;
    const vz = pvz / pvLen;
    const spread = 0.16;
    const rx = tx * lobe + vx * lobe * 0.35 + this.rng.nextRange(-spread, spread);
    const ry = ty * lobe + vy * lobe * 0.35 + this.rng.nextRange(-spread, spread);
    const rz = tz * lobe + vz * lobe * 0.35 + this.rng.nextRange(-spread, spread);
    const rLen = Math.hypot(rx, ry, rz) || 1;
    const nx = rx / rLen;
    const ny = ry / rLen;
    const nz = rz / rLen;

    const launchOffset = 0.35 + this.rng.nextRange(0, 0.12);
    const kick = (0.55 + strength * 1.15) * this.rng.nextRange(0.75, 1.25);
    this.sPos[o] = px + nx * launchOffset;
    this.sPos[o + 1] = py + ny * launchOffset;
    this.sPos[o + 2] = pz + nz * launchOffset;
    this.sVel[o] = pvx + nx * kick;
    this.sVel[o + 1] = pvy + ny * kick;
    this.sVel[o + 2] = pvz + nz * kick;
    this.sAge[idx] = 0;
    this.sLife[idx] = this.rng.nextRange(2.4, 5.2);
    this.sSize[idx] = this.rng.nextRange(0.06, 0.145) * (0.8 + strength * 0.45);
    this.sHeat[idx] = this.rng.nextRange(0.62, 1.0);
    this.sRot[idx] = this.rng.nextRange(0, Math.PI * 2);
    this.sSpin[idx] = this.rng.nextRange(-2.8, 2.8);
    const ax = this.rng.nextRange(-1, 1);
    const ay = this.rng.nextRange(-1, 1);
    const az = this.rng.nextRange(-1, 1);
    const aLen = Math.hypot(ax, ay, az) || 1;
    this.sAxis[o] = ax / aLen;
    this.sAxis[o + 1] = ay / aLen;
    this.sAxis[o + 2] = az / aLen;
    this.sAspect[o] = this.rng.nextRange(0.75, 1.38);
    this.sAspect[o + 1] = this.rng.nextRange(0.48, 1.05);
    this.sAspect[o + 2] = this.rng.nextRange(0.65, 1.42);
  }

  private spawnPlume(
    px: number,
    py: number,
    pz: number,
    pvx: number,
    pvy: number,
    pvz: number,
    tx: number,
    ty: number,
    tz: number,
    strength: number,
  ): void {
    const idx = this.plumeCursor;
    this.plumeCursor = (this.plumeCursor + 1) % this.maxPlumes;
    const o = idx * 3;
    const lobe = this.rng.nextRange(0, 1) > 0.4 ? 1 : -1;
    const nx = tx * lobe + this.rng.nextRange(-0.4, 0.4);
    const ny = ty * lobe + this.rng.nextRange(-0.4, 0.4);
    const nz = tz * lobe + this.rng.nextRange(-0.4, 0.4);
    const kick = (0.55 + strength * 1.1) * this.rng.nextRange(0.7, 1.25);

    this.pPos[o] = px + nx * 0.36;
    this.pPos[o + 1] = py + ny * 0.36;
    this.pPos[o + 2] = pz + nz * 0.36;
    this.pVel[o] = pvx + nx * kick;
    this.pVel[o + 1] = pvy + ny * kick;
    this.pVel[o + 2] = pvz + nz * kick;
    this.pAge[idx] = 0;
    this.pLife[idx] = this.rng.nextRange(1.8, 3.8);
    this.pSize[idx] = this.rng.nextRange(0.58, 1.18) * (0.85 + strength * 0.55);
    this.pRot[idx] = this.rng.nextRange(0, Math.PI * 2);
  }

  private stepPool(
    dt: number,
    sim: ThreeBodySimulation,
    count: number,
    pos: Float32Array,
    vel: Float32Array,
    age: Float32Array,
    life: Float32Array,
  ): void {
    const G = sim.currentPreset.gravityG;
    const subDt = Math.min(dt, 0.04);

    for (let i = 0; i < count; i++) {
      const l = life[i] ?? 0;
      if (l <= 0) continue;
      const nextAge = (age[i] ?? 0) + subDt;
      if (nextAge >= l) {
        life[i] = 0;
        continue;
      }
      age[i] = nextAge;

      const o = i * 3;
      const x = pos[o] ?? 0;
      const y = pos[o + 1] ?? 0;
      const z = pos[o + 2] ?? 0;
      let ax = 0;
      let ay = 0;
      let az = 0;
      let swallowed = false;

      for (let s = 0; s < STAR_COUNT; s++) {
        const so = s * 3;
        const dx = (sim.pos[so] ?? 0) - x;
        const dy = (sim.pos[so + 1] ?? 0) - y;
        const dz = (sim.pos[so + 2] ?? 0) - z;
        const rad = sim.radii[s] ?? 0.72;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < rad * rad * 0.85) {
          swallowed = true;
          break;
        }
        const soft = d2 + 0.25;
        const f = (G * (sim.masses[s] ?? 1)) / (soft * Math.sqrt(soft));
        ax += dx * f;
        ay += dy * f;
        az += dz * f;
      }

      if (swallowed) {
        life[i] = 0;
        continue;
      }

      const vx = (vel[o] ?? 0) + ax * subDt;
      const vy = (vel[o + 1] ?? 0) + ay * subDt;
      const vz = (vel[o + 2] ?? 0) + az * subDt;
      vel[o] = vx;
      vel[o + 1] = vy;
      vel[o + 2] = vz;
      pos[o] = x + vx * subDt;
      pos[o + 1] = y + vy * subDt;
      pos[o + 2] = z + vz * subDt;
    }
  }
}
