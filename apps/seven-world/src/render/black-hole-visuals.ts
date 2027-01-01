import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3, clamp } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
  type MeshHandle,
  type PointLightData,
  type RenderSubmissionItem,
  createDissolveParams,
  createPointLight,
} from '@ure/renderer-core';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimVortexSnapshot, SimWorldSnapshot } from '../sim/sim-types';
import type { IndicatorTextureAtlas } from './indicator-textures';
import { TerrainRingMesh } from './terrain-overlay';

const MAX_VORTEX_SLOTS = 2;
const DEBRIS_PER_SLOT = 8;
const MAX_ACCRETION_SPARKS = 200;

interface DebrisShard {
  angle: number;
  radius: number;
  heightOffset: number;
  spinAxis: Vector3;
  spinAngle: number;
  spinSpeed: number;
  isOrb: boolean;
  posX: number;
  posY: number;
  posZ: number;
  velY: number;
  velR: number;
  active: boolean;
  ttl: number;
  readonly matrix: Matrix4;
}

interface VortexSlot {
  vortexId: number;
  x: number;
  y: number;
  z: number;
  outerPullRadius: number;
  controlRadius: number;
  elapsed: number;
  env: number;
  collapsing: boolean;
  collapseRemaining: number;
  readonly lensMat: Material;
  readonly debrisMat: Material;
  readonly light: PointLightData;
  readonly lensMatrix: Matrix4;
  readonly innerRing: TerrainRingMesh;
  readonly outerRing: TerrainRingMesh;
  readonly debris: DebrisShard[];
}

interface AccretionSpark {
  active: boolean;
  slotIdx: number;
  angle: number;
  radius: number;
  y: number;
  vy: number;
  angularSpeed: number;
  inwardSpeed: number;
  life: number;
  maxLife: number;
  size: number;
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

/**
 * Snapshot-driven General-Relativistic Black Hole visuals adapted from `elevation-arena`:
 * - Pooled Schwarzschild lensing proxy spheres (`shadingModel: 'distortion'`, dual WebGL2/WebGPU)
 * - Cosmic violet-indigo accretion disk + Doppler photon ring + background light bending
 * - Tactical ground capture (`controlRadius`) and outer gravitational pull rings
 * - Zero-GC analytic orbiting debris shards with post-collapse molten violet dissolve
 * - Zero-GC orbital accretion spark billboards + pre-allocated dynamic point lights
 */
export class BlackHoleVisualsLayer {
  private readonly lensMesh: MeshHandle;
  private readonly debrisCubeMesh: MeshHandle;
  private readonly debrisOrbMesh: MeshHandle;
  private readonly innerRingMat: Material;
  private readonly outerRingMat: Material;

  private readonly slots: VortexSlot[] = [];
  private readonly sparks: AccretionSpark[] = [];
  private readonly billboardData = new Float32Array(
    MAX_ACCRETION_SPARKS * BILLBOARD_INSTANCE_FLOATS,
  );
  private readonly prewarmBillboardData = new Float32Array(BILLBOARD_INSTANCE_FLOATS);
  private readonly outBillboards: InstancedBillboardBatch[] = [];
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);
  private readonly identity = new Matrix4();
  private sparkCursor = 0;
  private spawnAccum = 0;
  private rngState = 0x51a7c91f;

  public constructor(
    renderer: ForwardRenderer,
    private readonly map: CompiledMap,
    indicators?: IndicatorTextureAtlas,
  ) {
    this.lensMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 5.2,
        widthSegments: 44,
        heightSegments: 28,
        id: 'sw.bh.lens',
      }),
    );
    this.debrisCubeMesh = renderer.uploadMesh(
      createBoxGeometry({ width: 0.44, height: 0.44, depth: 0.44, id: 'sw.bh.cube' }),
    );
    this.debrisOrbMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.24,
        widthSegments: 10,
        heightSegments: 8,
        id: 'sw.bh.orb',
      }),
    );
    this.innerRingMat = new Material({
      id: 'sw.bh.mat.innerRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xc4b5fd, indicators ? 0.42 : 0.28),
      ...(indicators ? { baseColorTexture: indicators.rangeBand, uvScale: [14, 1] as const } : {}),
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.outerRingMat = new Material({
      id: 'sw.bh.mat.outerRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0x818cf8, indicators ? 0.24 : 0.12),
      ...(indicators ? { baseColorTexture: indicators.rangeBand, uvScale: [14, 1] as const } : {}),
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });

    for (let s = 0; s < MAX_VORTEX_SLOTS; s++) {
      const lensMat = new Material({
        id: `sw.bh.mat.lens.${s}`,
        shadingModel: 'distortion',
        cullMode: 'back',
        distortionMode: 'vortex',
        distortionStrength: 2.25,
        distortionSwirl: 3.6,
        distortionHorizonRadius: 0.21,
        distortionRingColor: { r: 0.38, g: 0.24, b: 1.0, a: 1 },
        distortionRingIntensity: 1.15,
        distortionChromatic: 0.06,
        distortionPhase: 0,
      });
      const debrisMat = new Material({
        id: `sw.bh.mat.debris.${s}`,
        shadingModel: 'pbr',
        baseColor: { r: 0.16, g: 0.12, b: 0.24, a: 1 },
        emissiveColor: { r: 0.42, g: 0.18, b: 0.88, a: 1 },
        metallic: 0.55,
        roughness: 0.35,
        doubleSided: true,
        dissolve: createDissolveParams({
          progress: 0,
          edgeWidth: 0.12,
          edgeColor: { r: 0.72, g: 0.34, b: 1.0, a: 1 },
          edgeIntensity: 4.5,
          noiseScale: 3.2,
        }),
      });
      const light = createPointLight(
        { x: 0, y: 2.4, z: 0 },
        { r: 0.58, g: 0.32, b: 1.0, a: 1 },
        0,
        16,
        `sw-bh-light-${s}`,
      );
      light.enabled = false;
      renderer.environment.pointLights.push(light);

      const innerRing = new TerrainRingMesh(renderer, map, `sw.bh.innerRing.${s}`, 80);
      const outerRing = new TerrainRingMesh(renderer, map, `sw.bh.outerRing.${s}`, 96);

      const debris: DebrisShard[] = [];
      for (let d = 0; d < DEBRIS_PER_SLOT; d++) {
        debris.push({
          angle: (d / DEBRIS_PER_SLOT) * Math.PI * 2,
          radius: 2.4 + (d % 3) * 0.9,
          heightOffset: 0.9 + (d % 3) * 0.45,
          spinAxis: new Vector3(d % 2 === 0 ? 1 : 0.4, 0.7, d % 3 === 0 ? 0.9 : -0.35).normalize(),
          spinAngle: d * 0.8,
          spinSpeed: 2.6 + (d % 3) * 1.1,
          isOrb: d % 2 === 0,
          posX: 0,
          posY: 0,
          posZ: 0,
          velY: 0,
          velR: 0,
          active: false,
          ttl: 0,
          matrix: new Matrix4(),
        });
      }

      this.slots.push({
        vortexId: -1,
        x: 0,
        y: 0,
        z: 0,
        outerPullRadius: 7.5,
        controlRadius: 4.4,
        elapsed: 0,
        env: 0,
        collapsing: false,
        collapseRemaining: 0,
        lensMat,
        debrisMat,
        light,
        lensMatrix: new Matrix4(),
        innerRing,
        outerRing,
        debris,
      });
    }

    for (let i = 0; i < MAX_ACCRETION_SPARKS; i++) {
      this.sparks.push({
        active: false,
        slotIdx: 0,
        angle: 0,
        radius: 3,
        y: 0,
        vy: 0,
        angularSpeed: 4,
        inwardSpeed: 1.5,
        life: 0,
        maxLife: 1.2,
        size: 0.16,
      });
    }
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const first = this.slots[0];
    if (!first) return [];
    return [
      { mesh: this.lensMesh, material: first.lensMat, worldMatrix: this.identity },
      { mesh: this.debrisCubeMesh, material: first.debrisMat, worldMatrix: this.identity },
      { mesh: first.innerRing.mesh, material: this.innerRingMat, worldMatrix: this.identity },
      { mesh: first.outerRing.mesh, material: this.outerRingMat, worldMatrix: this.identity },
    ];
  }

  public getPrewarmBillboardBatches(): readonly InstancedBillboardBatch[] {
    return [
      {
        id: 'sw.bh.sparks',
        instanceData: this.prewarmBillboardData,
        instanceCount: 1,
        blendMode: 'additive',
        shadingMode: 'spark',
        stretchFactor: 0.22,
      },
    ];
  }

  public updateAndAppend(
    out: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot | null,
    dt: number,
    simTimeSec: number,
  ): readonly InstancedBillboardBatch[] {
    this.outBillboards.length = 0;
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const activeVortices: readonly SimVortexSnapshot[] = snapshot?.vortices ?? [];

    // 1. Match active vortices to slots, or mark removed vortices as collapsing.
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (!slot || slot.vortexId < 0) continue;
      const found = activeVortices.find((v) => v.id === slot.vortexId);
      if (!found && !slot.collapsing) {
        slot.collapsing = true;
        slot.collapseRemaining = 0.42;
        for (let d = 0; d < slot.debris.length; d++) {
          const sh = slot.debris[d];
          if (!sh || !sh.active) continue;
          sh.ttl = 1.4;
          sh.velY = 1.8 + (d % 3) * 0.7;
          sh.velR = 2.6 + (d % 2) * 1.1;
        }
      }
    }

    for (let i = 0; i < activeVortices.length; i++) {
      const v = activeVortices[i];
      if (!v) continue;
      let slot = this.slots.find((sl) => sl.vortexId === v.id);
      if (!slot) {
        slot = this.slots.find((sl) => sl.vortexId < 0);
        if (slot) {
          this.activateSlot(slot, v);
        }
      }
      if (slot) {
        slot.x = v.x;
        slot.y = v.y;
        slot.z = v.z;
        slot.outerPullRadius = v.outerPullRadius;
        slot.controlRadius = v.controlRadius;
        slot.collapsing = false;
      }
    }

    // 2. Step slots, emit submissions, update dynamic point lights & debris shards.
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (!slot) continue;
      if (slot.vortexId < 0) {
        slot.light.enabled = false;
        slot.light.intensity = 0;
        continue;
      }

      slot.elapsed += safeDt;
      if (!slot.collapsing) {
        slot.env = clamp(slot.elapsed / 0.28, 0, 1);
      } else {
        slot.collapseRemaining = Math.max(0, slot.collapseRemaining - safeDt);
        slot.env = clamp(slot.collapseRemaining / 0.42, 0, 1);
      }

      const centerY = slot.y + 2.15;
      if (slot.env > 0.01) {
        const pulse = 1 + Math.sin(simTimeSec * 4.8 + s) * 0.028;
        const scale = Math.max(0.08, slot.env * pulse * (slot.controlRadius / 4.4));
        this.scratchQuat.identity();
        this.scratchScale.set(scale, scale, scale);
        slot.lensMatrix.compose(
          { x: slot.x, y: centerY, z: slot.z },
          this.scratchQuat,
          this.scratchScale,
        );
        slot.lensMat.distortionPhase = simTimeSec * 1.15;
        slot.lensMat.distortionStrength = 2.25 * slot.env;
        slot.lensMat.distortionRingIntensity =
          (1.15 + Math.sin(simTimeSec * 6.5) * 0.08) * slot.env;
        out.push({
          mesh: this.lensMesh,
          material: slot.lensMat,
          worldMatrix: slot.lensMatrix,
          castShadow: false,
        });

        // Terrain-conforming slender capture & outer pull rings (stay visible across ramps).
        const innerR = slot.controlRadius * (0.94 + Math.sin(simTimeSec * 6) * 0.03) * slot.env;
        const innerBand = Math.max(0.14, innerR * 0.035);
        slot.innerRing.update(
          slot.x,
          slot.z,
          Math.max(0.05, innerR - innerBand * 0.86),
          innerR + innerBand * 0.14,
          0.2,
          -simTimeSec * 0.18,
        );
        out.push({
          mesh: slot.innerRing.mesh,
          material: this.innerRingMat,
          worldMatrix: this.identity,
          castShadow: false,
        });

        const outerR = Math.max(0.2, slot.outerPullRadius * slot.env);
        const outerBand = Math.max(0.12, outerR * 0.018);
        slot.outerRing.update(
          slot.x,
          slot.z,
          Math.max(0.05, outerR - outerBand * 0.86),
          outerR + outerBand * 0.14,
          0.16,
          simTimeSec * 0.1,
        );
        out.push({
          mesh: slot.outerRing.mesh,
          material: this.outerRingMat,
          worldMatrix: this.identity,
          castShadow: false,
        });

        slot.light.position.set(slot.x, centerY + 0.4, slot.z);
        slot.light.enabled = true;
        slot.light.intensity = 10.2 * slot.env;
      } else {
        slot.light.enabled = false;
        slot.light.intensity = 0;
      }

      // Orbiting / tumbling / dissolving debris shards.
      let maxTtl = 0;
      let anyDebrisActive = false;
      for (let d = 0; d < slot.debris.length; d++) {
        const sh = slot.debris[d];
        if (!sh || !sh.active) continue;
        anyDebrisActive = true;
        sh.spinAngle += sh.spinSpeed * safeDt;

        if (!slot.collapsing) {
          sh.angle += (2.4 + 3.8 / Math.max(0.8, sh.radius)) * safeDt;
          sh.radius = Math.max(1.25, sh.radius - safeDt * 0.32);
          if (sh.radius <= 1.3) sh.radius = 2.6 + (d % 3) * 0.9;
          sh.posX = slot.x + Math.cos(sh.angle) * sh.radius;
          sh.posZ = slot.z + Math.sin(sh.angle) * sh.radius;
          sh.posY = centerY + Math.sin(sh.angle * 1.4 + d) * 0.65 + (sh.heightOffset - 1.35) * 0.35;
        } else {
          sh.ttl -= safeDt;
          if (sh.ttl <= 0) {
            sh.active = false;
            continue;
          }
          if (sh.ttl > maxTtl) maxTtl = sh.ttl;
          sh.velY -= 14.0 * safeDt;
          sh.posX += Math.cos(sh.angle) * sh.velR * safeDt;
          sh.posZ += Math.sin(sh.angle) * sh.velR * safeDt;
          sh.posY += sh.velY * safeDt;
          const groundY = this.map.getHeightAt(sh.posX, sh.posZ) + 0.24;
          if (sh.posY < groundY) {
            sh.posY = groundY;
            sh.velY = Math.abs(sh.velY) * 0.35;
            sh.velR *= 0.6;
          }
        }

        this.scratchQuat.fromAxisAngle(sh.spinAxis, sh.spinAngle);
        this.scratchScale.set(1, 1, 1);
        sh.matrix.compose(
          { x: sh.posX, y: sh.posY, z: sh.posZ },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: sh.isOrb ? this.debrisOrbMesh : this.debrisCubeMesh,
          material: slot.debrisMat,
          worldMatrix: sh.matrix,
          castShadow: false,
        });
      }

      if (slot.debrisMat.dissolve) {
        if (!slot.collapsing || maxTtl >= 0.85) {
          slot.debrisMat.dissolve.progress = 0;
        } else {
          slot.debrisMat.dissolve.progress = clamp(1 - maxTtl / 0.85, 0, 1);
        }
      }

      if (slot.collapsing && slot.collapseRemaining <= 0 && !anyDebrisActive) {
        slot.vortexId = -1;
        slot.collapsing = false;
        slot.light.enabled = false;
        slot.light.intensity = 0;
      }

      // Spawn spiraling accretion sparks while active.
      if (!slot.collapsing) {
        this.spawnAccum += safeDt * 125;
        while (this.spawnAccum >= 1) {
          this.spawnAccum -= 1;
          this.emitSpark(s, slot.outerPullRadius * 0.86);
        }
      }
    }

    // 3. Step & pack orbital accretion spark billboards.
    let count = 0;
    for (let i = 0; i < MAX_ACCRETION_SPARKS; i++) {
      const sp = this.sparks[i];
      if (!sp || !sp.active) continue;
      const slot = this.slots[sp.slotIdx];
      if (!slot || slot.vortexId < 0) {
        sp.active = false;
        continue;
      }
      sp.life += safeDt;
      if (sp.life >= sp.maxLife || sp.radius <= 0.45) {
        sp.active = false;
        continue;
      }
      sp.angle += sp.angularSpeed * (1.2 + 2.8 / Math.max(0.6, sp.radius)) * safeDt;
      sp.radius = Math.max(0.3, sp.radius - sp.inwardSpeed * safeDt);
      sp.y += (sp.vy - sp.y * 2.4) * safeDt;
      const px = slot.x + Math.cos(sp.angle) * sp.radius;
      const pz = slot.z + Math.sin(sp.angle) * sp.radius;
      const py = slot.y + 2.15 + sp.y;
      const t = sp.life / sp.maxLife;
      const r = t < 0.35 ? 2.1 : t < 0.72 ? 1.05 : 0.45;
      const g = t < 0.35 ? 1.8 : t < 0.72 ? 0.52 : 0.14;
      const b = t < 0.35 ? 2.8 : t < 0.72 ? 2.75 : 1.4;
      const a = Math.sin(t * Math.PI) * 0.92 * Math.max(0.15, slot.env);

      const o = count * BILLBOARD_INSTANCE_FLOATS;
      this.billboardData[o] = px;
      this.billboardData[o + 1] = py;
      this.billboardData[o + 2] = pz;
      this.billboardData[o + 3] = sp.size * (1 - t * 0.45);
      this.billboardData[o + 4] = r;
      this.billboardData[o + 5] = g;
      this.billboardData[o + 6] = b;
      this.billboardData[o + 7] = a;
      this.billboardData[o + 8] = sp.angle;
      this.billboardData[o + 9] = 0;
      count++;
    }

    if (count > 0) {
      this.outBillboards.push({
        id: 'sw.bh.sparks',
        instanceData: this.billboardData,
        instanceCount: count,
        blendMode: 'additive',
        shadingMode: 'spark',
        stretchFactor: 0.22,
        time: simTimeSec,
        softFadeDistance: 0.45,
      });
    }
    return this.outBillboards;
  }

  private activateSlot(slot: VortexSlot, v: SimVortexSnapshot): void {
    slot.vortexId = v.id;
    slot.x = v.x;
    slot.y = v.y;
    slot.z = v.z;
    slot.outerPullRadius = v.outerPullRadius;
    slot.controlRadius = v.controlRadius;
    slot.elapsed = 0;
    slot.env = 0.05;
    slot.collapsing = false;
    slot.collapseRemaining = 0;
    if (slot.debrisMat.dissolve) slot.debrisMat.dissolve.progress = 0;
    for (let d = 0; d < slot.debris.length; d++) {
      const sh = slot.debris[d];
      if (!sh) continue;
      sh.active = true;
      sh.angle = (d / DEBRIS_PER_SLOT) * Math.PI * 2;
      sh.radius = 2.4 + (d % 3) * 0.9;
      sh.ttl = 0;
      sh.velY = 0;
      sh.velR = 0;
    }
    const slotIdx = this.slots.indexOf(slot);
    if (slotIdx >= 0) {
      for (let i = 0; i < 48; i++) {
        this.emitSpark(slotIdx, v.outerPullRadius * 0.85);
      }
    }
  }

  private emitSpark(slotIdx: number, maxR: number): void {
    const sp = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % MAX_ACCRETION_SPARKS;
    if (!sp) return;
    sp.active = true;
    sp.slotIdx = slotIdx;
    sp.angle = this.rand() * Math.PI * 2;
    sp.radius = 1.6 + this.rand() * Math.max(1.8, maxR - 1.6);
    sp.y = (this.rand() - 0.5) * 2.2;
    sp.vy = (this.rand() - 0.5) * 0.5;
    sp.angularSpeed = 1.8 + this.rand() * 2.2;
    sp.inwardSpeed = 1.4 + this.rand() * 2.0;
    sp.life = 0;
    sp.maxLife = 0.75 + this.rand() * 0.95;
    sp.size = 0.12 + this.rand() * 0.18;
  }

  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0xffffffff;
  }
}
