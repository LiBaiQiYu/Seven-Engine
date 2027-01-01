import {
  Mesh,
  MeshPrimitive,
  createInterleavedVertexBuffer,
  createSphereGeometry,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  type ForwardRenderer,
  type InstancedBillboardBatch,
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
  Material,
  type MeshHandle,
  createStylizedMaterialParams,
  packMeshInstance,
} from '@ure/renderer-core';
import {
  type GravitationalField,
  ORBIT_DEBRIS_PER_UNIT,
  ORBIT_DROPLETS_PER_UNIT,
  ORBIT_MOTES_PER_UNIT,
} from './gravitational-field';
import { buildDropletMesh } from './wave-shell-builder';

const MAX_ENIGMA_UNITS = 2;
const MAX_ROCK_INSTANCES = MAX_ENIGMA_UNITS * ORBIT_DEBRIS_PER_UNIT;
const MAX_DROPLET_INSTANCES = MAX_ENIGMA_UNITS * ORBIT_DROPLETS_PER_UNIT;
const MAX_MOTE_INSTANCES = MAX_ENIGMA_UNITS * ORBIT_MOTES_PER_UNIT;

interface MutableMeshBatch {
  readonly id: string;
  readonly mesh: MeshHandle;
  readonly material: Material;
  readonly instanceData: Float32Array;
  instanceCount: number;
  castShadow: boolean;
  version: number;
}

interface MutableBillboardBatch {
  readonly id: string;
  readonly instanceData: Float32Array;
  instanceCount: number;
  readonly blendMode: 'additive';
  readonly shadingMode: 'spark';
  readonly stretchFactor: number;
}

function hashRock(x: number, y: number, z: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

function buildCosmicAsteroidMesh(): Mesh {
  const base = createSphereGeometry({
    radius: 1.0,
    widthSegments: 7,
    heightSegments: 5,
    id: 'sw.ls.v2.asteroid',
  });
  const prim = base.primitives[0];
  if (!prim) return base;
  const src = prim.vertices.data;
  const stride = Math.max(3, Math.floor(prim.vertices.strideBytes / 4));
  const vertCount = prim.vertices.vertexCount;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let v = 0; v < vertCount; v++) {
    const s = v * stride;
    const x = src[s] ?? 0;
    const y = src[s + 1] ?? 0;
    const z = src[s + 2] ?? 0;
    const ridge = 0.72 + hashRock(Math.round(x * 7), Math.round(y * 7), Math.round(z * 7)) * 0.52;
    const squashY = 0.8 + Math.sin(x * 2.3 + z * 1.9) * 0.16;
    const p = v * 3;
    positions[p] = x * ridge;
    positions[p + 1] = y * ridge * squashY;
    positions[p + 2] = z * ridge;
    if (stride >= 8) {
      uvs[v * 2] = src[s + 6] ?? 0;
      uvs[v * 2 + 1] = src[s + 7] ?? 0;
    }
  }

  if (prim.indices) {
    const idx = prim.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = (idx[t] ?? 0) * 3;
      const b = (idx[t + 1] ?? 0) * 3;
      const c = (idx[t + 2] ?? 0) * 3;
      const abx = (positions[b] ?? 0) - (positions[a] ?? 0);
      const aby = (positions[b + 1] ?? 0) - (positions[a + 1] ?? 0);
      const abz = (positions[b + 2] ?? 0) - (positions[a + 2] ?? 0);
      const acx = (positions[c] ?? 0) - (positions[a] ?? 0);
      const acy = (positions[c + 1] ?? 0) - (positions[a + 1] ?? 0);
      const acz = (positions[c + 2] ?? 0) - (positions[a + 2] ?? 0);
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      normals[a] = (normals[a] ?? 0) + nx;
      normals[a + 1] = (normals[a + 1] ?? 0) + ny;
      normals[a + 2] = (normals[a + 2] ?? 0) + nz;
      normals[b] = (normals[b] ?? 0) + nx;
      normals[b + 1] = (normals[b + 1] ?? 0) + ny;
      normals[b + 2] = (normals[b + 2] ?? 0) + nz;
      normals[c] = (normals[c] ?? 0) + nx;
      normals[c + 1] = (normals[c + 1] ?? 0) + ny;
      normals[c + 2] = (normals[c + 2] ?? 0) + nz;
    }
    for (let i = 0; i < normals.length; i += 3) {
      const len = Math.hypot(normals[i] ?? 0, normals[i + 1] ?? 0, normals[i + 2] ?? 0);
      if (len > 1e-6) {
        normals[i] = (normals[i] ?? 0) / len;
        normals[i + 1] = (normals[i + 1] ?? 0) / len;
        normals[i + 2] = (normals[i + 2] ?? 0) / len;
      }
    }
  }

  return new Mesh(base.id, base.name, [
    new MeshPrimitive({
      id: prim.id,
      vertices: createInterleavedVertexBuffer(positions, normals, uvs),
      indices: prim.indices,
      topology: prim.topology,
    }),
  ]);
}

/**
 * Layer 5: Pooled instanced renderer for:
 * - 12 jagged dry **matte basaltic asteroids** (extreme roughness contrast vs wet obsidian!)
 * - 20 glossy velocity-stretched **Rayleigh-Plateau teardrop fluid droplets**
 * - 18 sparse crisp cosmic starlight motes
 */
export class OrbitingDebrisLayer {
  private readonly rockMesh: MeshHandle;
  private readonly rockMat: Material;
  private readonly rockBatch: MutableMeshBatch;
  private readonly prewarmRockBatch: InstancedMeshBatch;

  private readonly dropletMesh: MeshHandle;
  private readonly dropletMat: Material;
  private readonly dropletBatch: MutableMeshBatch;
  private readonly prewarmDropletBatch: InstancedMeshBatch;

  private readonly moteData = new Float32Array(MAX_MOTE_INSTANCES * BILLBOARD_INSTANCE_FLOATS);
  private readonly moteBatch: MutableBillboardBatch;
  private readonly prewarmMoteData = new Float32Array(BILLBOARD_INSTANCE_FLOATS);
  private readonly prewarmMoteBatch: InstancedBillboardBatch;
  private readonly outInstanced: InstancedMeshBatch[] = [];
  private readonly outBillboards: InstancedBillboardBatch[] = [];
  private readonly scratchMat = new Matrix4();
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);
  private readonly scratchAxis = new Vector3(0, 1, 0);
  private readonly tint = { r: 1, g: 1, b: 1, a: 1 };
  private moteCount = 0;

  public constructor(renderer: ForwardRenderer) {
    // Hard-surface matte basaltic contrast (Roughness 0.86, Metallic 0.04)
    this.rockMesh = renderer.uploadMesh(buildCosmicAsteroidMesh());
    this.rockMat = new Material({
      id: 'sw.ls.v2.mat.asteroid',
      shadingModel: 'pbr',
      baseColor: { r: 0.06, g: 0.055, b: 0.075, a: 1 },
      roughness: 0.92,
      metallic: 0.04,
      castShadow: true,
      receiveShadow: true,
      stylized: createStylizedMaterialParams({
        rimColor: { r: 0.36, g: 0.28, b: 0.78, a: 1 },
        rimIntensity: 0.24,
        rimPower: 3.8,
        rimSkyBias: 0.22,
      }),
    });
    this.rockBatch = {
      id: 'sw.ls.v2.batch.asteroids',
      mesh: this.rockMesh,
      material: this.rockMat,
      instanceData: new Float32Array(MAX_ROCK_INSTANCES * MESH_INSTANCE_FLOATS),
      instanceCount: 0,
      castShadow: true,
      version: 1,
    };
    const pwRock = new Float32Array(MESH_INSTANCE_FLOATS);
    packMeshInstance(pwRock, 0, new Matrix4(), this.tint);
    this.prewarmRockBatch = {
      id: 'sw.ls.v2.prewarm.asteroids',
      mesh: this.rockMesh,
      material: this.rockMat,
      instanceData: pwRock,
      instanceCount: 1,
      castShadow: true,
      version: 1,
    };

    // Ultra-glossy wet Rayleigh-Plateau fluid droplets (Roughness 0.055!)
    this.dropletMesh = renderer.uploadMesh(buildDropletMesh('sw.ls.v2.droplet'));
    this.dropletMat = new Material({
      id: 'sw.ls.v2.mat.droplet',
      shadingModel: 'pbr',
      baseColor: { r: 0.01, g: 0.005, b: 0.03, a: 1 },
      emissiveColor: { r: 0.08, g: 0.03, b: 0.22, a: 1 },
      roughness: 0.05,
      metallic: 0.28,
      castShadow: false,
      receiveShadow: false,
      stylized: createStylizedMaterialParams({
        rimColor: { r: 0.26, g: 0.56, b: 1.0, a: 1 },
        rimIntensity: 0.95,
        rimPower: 2.8,
        rimSkyBias: 0.45,
      }),
    });
    this.dropletBatch = {
      id: 'sw.ls.v2.batch.droplets',
      mesh: this.dropletMesh,
      material: this.dropletMat,
      instanceData: new Float32Array(MAX_DROPLET_INSTANCES * MESH_INSTANCE_FLOATS),
      instanceCount: 0,
      castShadow: false,
      version: 1,
    };
    const pwDrop = new Float32Array(MESH_INSTANCE_FLOATS);
    packMeshInstance(pwDrop, 0, new Matrix4(), this.tint);
    this.prewarmDropletBatch = {
      id: 'sw.ls.v2.prewarm.droplets',
      mesh: this.dropletMesh,
      material: this.dropletMat,
      instanceData: pwDrop,
      instanceCount: 1,
      castShadow: false,
      version: 1,
    };

    this.moteBatch = {
      id: 'sw.ls.v2.batch.motes',
      instanceData: this.moteData,
      instanceCount: 0,
      blendMode: 'additive',
      shadingMode: 'spark',
      stretchFactor: 0.1,
    };
    this.prewarmMoteBatch = {
      id: 'sw.ls.v2.prewarm.motes',
      instanceData: this.prewarmMoteData,
      instanceCount: 1,
      blendMode: 'additive',
      shadingMode: 'spark',
      stretchFactor: 0.1,
    };
  }

  public beginFrame(): void {
    this.rockBatch.instanceCount = 0;
    this.dropletBatch.instanceCount = 0;
    this.moteCount = 0;
    this.moteBatch.instanceCount = 0;
  }

  public appendFromField(
    field: GravitationalField,
    originX: number,
    originY: number,
    originZ: number,
    yaw: number,
    heroScale: number,
    debrisLimit: number,
    dropletLimit: number,
    moteLimit: number,
    glowScale: number,
    stealthAlpha: number,
  ): void {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    const rockLim = Math.min(debrisLimit, field.debris.length);
    for (let i = 0; i < rockLim; i++) {
      const idx = this.rockBatch.instanceCount;
      if (idx >= MAX_ROCK_INSTANCES) break;
      const d = field.debris[i];
      if (!d) continue;
      const wx = originX + (d.localX * cosY + d.localZ * sinY) * heroScale;
      const wy = originY + d.localY * heroScale;
      const wz = originZ + (-d.localX * sinY + d.localZ * cosY) * heroScale;
      const s = d.scale * heroScale;
      this.scratchQuat.fromEuler(d.tumbleX, d.tumbleY, d.tumbleZ);
      this.scratchScale.set(s, s * 0.88, s * 1.12);
      this.scratchMat.compose({ x: wx, y: wy, z: wz }, this.scratchQuat, this.scratchScale);
      const shade = 0.72 + (i % 4) * 0.08;
      this.tint.r = shade;
      this.tint.g = shade * 0.96;
      this.tint.b = shade * 1.06;
      this.tint.a = stealthAlpha;
      packMeshInstance(this.rockBatch.instanceData, idx, this.scratchMat, this.tint);
      this.rockBatch.instanceCount = idx + 1;
    }

    const dropLim = Math.min(dropletLimit, field.droplets.length);
    for (let i = 0; i < dropLim; i++) {
      const idx = this.dropletBatch.instanceCount;
      if (idx >= MAX_DROPLET_INSTANCES) break;
      const dr = field.droplets[i];
      if (!dr) continue;
      const wx = originX + (dr.localX * cosY + dr.localZ * sinY) * heroScale;
      const wy = originY + dr.localY * heroScale;
      const wz = originZ + (-dr.localX * sinY + dr.localZ * cosY) * heroScale;
      // Rotate teardrop tip (+Y) to align along velocity tangent in world space
      const vwx = dr.dirX * cosY + dr.dirZ * sinY;
      const vwy = dr.dirY;
      const vwz = -dr.dirX * sinY + dr.dirZ * cosY;
      const vLen = Math.hypot(vwx, vwy, vwz);
      if (vLen > 1e-4) {
        const nx = vwx / vLen;
        const ny = vwy / vLen;
        const nz = vwz / vLen;
        const dot = Math.max(-1, Math.min(1, ny));
        if (dot < -0.999) {
          this.scratchQuat.set(1, 0, 0, 0);
        } else {
          this.scratchAxis.set(nz, 0, -nx);
          const axLen = Math.hypot(this.scratchAxis.x, this.scratchAxis.z);
          if (axLen > 1e-4) {
            this.scratchAxis.x /= axLen;
            this.scratchAxis.z /= axLen;
            this.scratchQuat.fromAxisAngle(this.scratchAxis, Math.acos(dot));
          } else {
            this.scratchQuat.identity();
          }
        }
      } else {
        this.scratchQuat.identity();
      }
      const s = dr.scale * heroScale;
      this.scratchScale.set(s, s * dr.stretchY, s);
      this.scratchMat.compose({ x: wx, y: wy, z: wz }, this.scratchQuat, this.scratchScale);
      this.tint.r = 1;
      this.tint.g = 1;
      this.tint.b = 1;
      this.tint.a = stealthAlpha;
      packMeshInstance(this.dropletBatch.instanceData, idx, this.scratchMat, this.tint);
      this.dropletBatch.instanceCount = idx + 1;
    }

    const mLim = Math.min(moteLimit, field.motes.length);
    for (let i = 0; i < mLim; i++) {
      if (this.moteCount >= MAX_MOTE_INSTANCES) break;
      const m = field.motes[i];
      if (!m) continue;
      const wx = originX + (m.localX * cosY + m.localZ * sinY) * heroScale;
      const wy = originY + m.localY * heroScale;
      const wz = originZ + (-m.localX * sinY + m.localZ * cosY) * heroScale;
      const o = this.moteCount * BILLBOARD_INSTANCE_FLOATS;
      const alpha = (0.34 + 0.34 * m.tintMix) * stealthAlpha * Math.min(1.4, glowScale);
      this.moteData[o] = wx;
      this.moteData[o + 1] = wy;
      this.moteData[o + 2] = wz;
      this.moteData[o + 3] = m.size * heroScale * (0.9 + 0.25 * glowScale);
      this.moteData[o + 4] = 0.36 + m.tintMix * 0.54;
      this.moteData[o + 5] = 0.28 + m.tintMix * 0.42;
      this.moteData[o + 6] = 0.95 + m.tintMix * 0.35;
      this.moteData[o + 7] = alpha;
      this.moteData[o + 8] = m.theta;
      this.moteData[o + 9] = 0;
      this.moteData[o + 10] = 1;
      this.moteData[o + 11] = 1;
      this.moteCount++;
    }
    this.moteBatch.instanceCount = this.moteCount;
  }

  public getActiveInstancedBatches(): readonly InstancedMeshBatch[] {
    this.outInstanced.length = 0;
    if (this.rockBatch.instanceCount > 0) {
      this.rockBatch.version++;
      this.outInstanced.push(this.rockBatch);
    }
    if (this.dropletBatch.instanceCount > 0) {
      this.dropletBatch.version++;
      this.outInstanced.push(this.dropletBatch);
    }
    return this.outInstanced;
  }

  public getActiveBillboardBatches(): readonly InstancedBillboardBatch[] {
    this.outBillboards.length = 0;
    if (this.moteBatch.instanceCount > 0) {
      this.outBillboards.push(this.moteBatch);
    }
    return this.outBillboards;
  }

  public getPrewarmInstancedBatches(): readonly InstancedMeshBatch[] {
    return [this.prewarmRockBatch, this.prewarmDropletBatch];
  }

  public getPrewarmBillboardBatches(): readonly InstancedBillboardBatch[] {
    return [this.prewarmMoteBatch];
  }
}
