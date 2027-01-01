import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { AABB, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  type ForwardRenderer,
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureHandle,
  packMeshInstance,
} from '@ure/renderer-core';
import { FluidVolumeField, VOL_ATLAS_H, VOL_ATLAS_W } from './fluid-volume-field';
import { MAX_PBF_PARTICLES, type PbfFluidBody } from './pbf-fluid-body';
import { createVolumetricFluidShaderExtension } from './volumetric-fluid-shader';

interface VolumetricSlot {
  readonly volume: FluidVolumeField;
  readonly atlasTex: TextureHandle;
  readonly mat: Material;
  readonly proxyMatrix: Matrix4;
  readonly worldBounds: AABB;
}

interface MutableInstancedBatch {
  readonly id: string;
  readonly mesh: MeshHandle;
  readonly material: Material;
  readonly instanceData: Float32Array;
  instanceCount: number;
  castShadow: boolean;
  version: number;
}

/**
 * V6 World-Space Volumetric Fluid Body renderer.
 * - Renders a `1 x 1 x 1` back-face unit proxy box scaled to the live world-space
 *   `FluidVolumeField` AABB with `Quaternion.IDENTITY` (ZERO hero `yaw` coupling!).
 * - Falls back automatically to instanced world-space glossy obsidian metaball beads
 *   when `refractionEnabled === false` (`ultra-low`).
 */
export class FluidBody {
  private readonly proxyMesh: MeshHandle;
  private readonly slots: VolumetricSlot[] = [];
  private readonly fallbackMesh: MeshHandle;
  private readonly fallbackMat: Material;
  private readonly fallbackBatch: MutableInstancedBatch;
  private readonly prewarmFallbackBatch: InstancedMeshBatch;
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);
  private readonly scratchMat = new Matrix4();
  private readonly whiteTint = { r: 1, g: 1, b: 1, a: 1 };
  private readonly identity = new Matrix4();
  private fallbackActive = false;

  public constructor(renderer: ForwardRenderer, _unusedTex: TextureHandle, maxSlots = 2) {
    this.proxyMesh = renderer.uploadMesh(
      createBoxGeometry({
        width: 1,
        height: 1,
        depth: 1,
        id: 'sw.ls.v6.volProxyBox',
      }),
    );

    const volExt = createVolumetricFluidShaderExtension();
    for (let i = 0; i < maxSlots; i++) {
      const volume = new FluidVolumeField();
      const atlasData = volume.packAtlas();
      const atlasTex = renderer.uploadTexture({
        id: `sw.ls.v6.tex.volume.${i}`,
        width: VOL_ATLAS_W,
        height: VOL_ATLAS_H,
        format: 'rgba8',
        colorSpace: 'linear',
        wrapS: 'clamp-to-edge',
        wrapT: 'clamp-to-edge',
        minFilter: 'linear',
        magFilter: 'linear',
        generateMipmaps: false,
        data: atlasData,
      });

      const firstSlot = this.slots[0];
      const mat =
        i === 0 || !firstSlot
          ? new Material({
              id: `sw.ls.v6.mat.volFluid.${i}`,
              shadingModel: 'pbr',
              baseColor: { r: 1, g: 1, b: 1, a: 1 },
              baseColorTexture: atlasTex,
              transmission: 0.85,
              ior: 2.25,
              refractionThickness: 0.55,
              chromaticDispersion: 0.36,
              roughness: 0.06,
              metallic: 0.22,
              fresnelRimColor: { r: 0.2, g: 0.52, b: 1.0, a: 1 },
              fresnelRimIntensity: 0.03,
              fresnelPower: 3.4,
              refractionTint: { r: 1, g: 1, b: 1, a: 1 },
              refractionDepthPrePass: false,
              cullMode: 'front',
              depthTest: false,
              depthWrite: false,
              castShadow: false,
              receiveShadow: false,
              shaderExtension: volExt,
            })
          : firstSlot.mat.clone(`sw.ls.v6.mat.volFluid.${i}`);
      if (i > 0) mat.baseColorTexture = atlasTex;

      this.slots.push({
        volume,
        atlasTex,
        mat,
        proxyMatrix: new Matrix4(),
        worldBounds: new AABB(),
      });
    }

    this.fallbackMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 1.0,
        widthSegments: 8,
        heightSegments: 6,
        id: 'sw.ls.v6.fallbackBead',
      }),
    );
    this.fallbackMat = new Material({
      id: 'sw.ls.v6.mat.fallbackBead',
      shadingModel: 'pbr',
      baseColor: { r: 0.02, g: 0.01, b: 0.055, a: 1 },
      emissiveColor: { r: 0.14, g: 0.05, b: 0.34, a: 1 },
      roughness: 0.08,
      metallic: 0.24,
      castShadow: false,
      receiveShadow: false,
    });
    this.fallbackBatch = {
      id: 'sw.ls.v6.batch.fallback',
      mesh: this.fallbackMesh,
      material: this.fallbackMat,
      instanceData: new Float32Array(MAX_PBF_PARTICLES * maxSlots * MESH_INSTANCE_FLOATS),
      instanceCount: 0,
      castShadow: false,
      version: 1,
    };
    const pw = new Float32Array(MESH_INSTANCE_FLOATS);
    packMeshInstance(pw, 0, this.identity, this.whiteTint);
    this.prewarmFallbackBatch = {
      id: 'sw.ls.v6.prewarm.fallback',
      mesh: this.fallbackMesh,
      material: this.fallbackMat,
      instanceData: pw,
      instanceCount: 1,
      castShadow: false,
      version: 1,
    };
  }

  public beginFrame(): void {
    this.fallbackBatch.instanceCount = 0;
    this.fallbackActive = false;
  }

  public getVolumeField(slotIndex: number): FluidVolumeField | undefined {
    return this.slots[slotIndex]?.volume;
  }

  public getVolumetricMaterial(slotIndex: number): Material | undefined {
    return this.slots[slotIndex]?.mat;
  }

  public uploadVolumeAtlas(renderer: ForwardRenderer, slotIndex: number): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    renderer.updateTexture(slot.atlasTex.id, slot.volume.packAtlas());
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const s = this.slots[0];
    return s
      ? [
          {
            mesh: this.proxyMesh,
            material: s.mat,
            worldMatrix: this.identity,
            castShadow: false,
          },
        ]
      : [];
  }

  public getPrewarmInstancedBatches(): readonly InstancedMeshBatch[] {
    return [this.prewarmFallbackBatch];
  }

  public getActiveInstancedBatches(): readonly InstancedMeshBatch[] {
    if (this.fallbackActive && this.fallbackBatch.instanceCount > 0) {
      this.fallbackBatch.version++;
      return [this.fallbackBatch];
    }
    return [];
  }

  /** Submit the axis-aligned world-space volumetric proxy box (or ultra-low metaball beads). */
  public appendBody(
    out: RenderSubmissionItem[],
    slotIndex: number,
    heroScale: number,
    refractionEnabled: boolean,
    pbf: PbfFluidBody,
    activeParticles: number,
    alpha: number,
  ): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;

    if (!refractionEnabled) {
      this.fallbackActive = true;
      const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
      for (let i = 0; i < activeParticles; i++) {
        const idx = this.fallbackBatch.instanceCount;
        if (idx >= MAX_PBF_PARTICLES * 2) break;
        const wx = (pbf.prevX[i] ?? 0) + ((pbf.posX[i] ?? 0) - (pbf.prevX[i] ?? 0)) * t;
        const wy = (pbf.prevY[i] ?? 0) + ((pbf.posY[i] ?? 0) - (pbf.prevY[i] ?? 0)) * t;
        const wz = (pbf.prevZ[i] ?? 0) + ((pbf.posZ[i] ?? 0) - (pbf.prevZ[i] ?? 0)) * t;
        const r = (pbf.radius[i] ?? 0.27) * 0.68 * heroScale;
        this.scratchQuat.identity();
        this.scratchScale.set(r, r, r);
        this.scratchMat.compose({ x: wx, y: wy, z: wz }, this.scratchQuat, this.scratchScale);
        packMeshInstance(this.fallbackBatch.instanceData, idx, this.scratchMat, this.whiteTint);
        this.fallbackBatch.instanceCount = idx + 1;
      }
      return;
    }

    const v = slot.volume;
    const cx = (v.minX + v.maxX) * 0.5;
    const cy = (v.minY + v.maxY) * 0.5;
    const cz = (v.minZ + v.maxZ) * 0.5;
    const sx = Math.max(0.5, v.maxX - v.minX);
    const sy = Math.max(0.5, v.maxY - v.minY);
    const sz = Math.max(0.5, v.maxZ - v.minZ);
    this.scratchQuat.identity();
    this.scratchScale.set(sx, sy, sz);
    slot.proxyMatrix.compose({ x: cx, y: cy, z: cz }, this.scratchQuat, this.scratchScale);
    slot.worldBounds.min.set(v.minX, v.minY, v.minZ);
    slot.worldBounds.max.set(v.maxX, v.maxY, v.maxZ);

    out.push({
      mesh: this.proxyMesh,
      material: slot.mat,
      worldMatrix: slot.proxyMatrix,
      worldBounds: slot.worldBounds,
      castShadow: false,
      renderOrder: 5,
    });
  }
}
