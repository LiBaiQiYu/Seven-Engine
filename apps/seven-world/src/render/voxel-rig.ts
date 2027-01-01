import {
  SkeletonInstance,
  sampleVatClipRow,
  type Skeleton,
  type VatClipRange,
} from '@ure/animation';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  MESH_INSTANCE_ANIM_FLOATS,
  MESH_INSTANCE_FLOATS,
  Material,
  createStylizedMaterialParams,
  packMeshInstance,
  packMeshInstanceAnim,
  type ForwardRenderer,
  type InstancedBillboardBatch,
  type InstancedMeshBatch,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { SevenWorldQualityTier } from './quality-config';
import { SingularityController } from './living-singularity/singularity-controller';
import type {
  FluidBuildStage,
  SingularityMotionTelemetry,
} from './living-singularity/singularity-types';
import type { SimUnitSnapshot } from '../sim/sim-types';
import type { UnitImpactReaction } from './impact-fx';
import {
  HERO_MODEL_KEYS,
  buildHeroSkinnedMesh,
  getHeroPaletteSpec,
  resolveHeroModelKey,
  type HeroModelKey,
} from './unit-models/hero-models';
import {
  buildMinionVatMesh,
  buildSculptedDummyMesh,
  buildSculptedEidolonMesh,
  buildSculptedSiegeCartMesh,
  getFactionUnitPaletteSpec,
} from './unit-models/minion-vat-models';
import { uploadUnitPaletteAtlas, type UnitPaletteTextures } from './unit-models/unit-palette-atlas';
import {
  H_BONE,
  bakeAndUploadMinionVat,
  createHumanoidSkeleton,
  type UploadedMinionVat,
  type VatMinionArchetype,
} from './unit-models/unit-skeleton';

interface HeroRigSlot {
  readonly skel: SkeletonInstance;
  readonly material: Material;
  boundKey: HeroModelKey | null;
  boundHex: number;
}

interface MutableInstancedBatch {
  readonly id: string;
  readonly mesh: MeshHandle;
  material: Material;
  readonly instanceData: Float32Array;
  instanceCount: number;
  castShadow: boolean;
  readonly vatTexture?: InstancedMeshBatch['vatTexture'];
  readonly animData?: Float32Array;
  version: number;
}

interface UnitAnimState {
  lastPhase: 'idle' | 'windup' | 'backswing';
  phaseElapsed: number;
  swingParity: number;
  walkPhase: number;
}

const WHITE_TINT = { r: 1, g: 1, b: 1, a: 1 };
const HIT_TINT = { r: 1.55, g: 1.36, b: 1.18, a: 1 };
const NORMAL_RIM = { r: 0.72, g: 0.84, b: 1.0, a: 1 };
const HIT_RIM = { r: 1.0, g: 0.86, b: 0.62, a: 1 };

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

const MINION_CAPACITY = 32;
const SIEGE_CAPACITY = 12;
const EIDOLON_CAPACITY = 16;

/**
 * Stylized low-poly unit renderer replacing boxy 44-draw-call rigs:
 * - **7 Heroes**: 1 draw call per hero with 10-bone (6-bone Enigma) GPU skinning + PBR palette atlas
 * - **Minions (melee / ranged / super)**: GPU-instanced VAT skinning (≤ 6 draw calls total)
 * - **Siege Carts & Eidolons**: GPU-instanced sculpted meshes (≤ 4 draw calls total)
 * - **Hit Feedback**: stylized rim-light pulse + subtle warm tint (zero unlit whiteout flash)
 */
export class VoxelRigRenderer {
  private readonly humanoidSkeleton: Skeleton;

  private readonly heroMeshes = new Map<HeroModelKey, MeshHandle>();
  private readonly heroPalettes = new Map<string, UnitPaletteTextures>();
  private readonly stealthMatCache = new Map<string, Material>();
  private readonly heroHumanoidSlots: HeroRigSlot[] = [];
  private readonly singularity: SingularityController;
  private humanoidSlotCursor = 0;

  private readonly dummyMesh: MeshHandle;
  private readonly dummyMat: Material;
  private readonly stasisMat: Material;
  private readonly minionMeshes = new Map<VatMinionArchetype, MeshHandle>();
  private readonly minionVats = new Map<VatMinionArchetype, UploadedMinionVat>();
  private readonly minionBatches = new Map<string, MutableInstancedBatch>();
  private readonly minionMaterials = new Map<string, Material>();

  private readonly siegeMesh: MeshHandle;
  private readonly siegeBatches: { blue: MutableInstancedBatch; red: MutableInstancedBatch };
  private readonly eidolonMesh: MeshHandle;
  private readonly eidolonBatches: { blue: MutableInstancedBatch; red: MutableInstancedBatch };

  private readonly activeBatches: InstancedMeshBatch[] = [];
  private readonly animById = new Map<number, UnitAnimState>();
  private readonly matPool: Matrix4[] = [];
  private matCursor = 0;

  // Scratch math objects (zero hot-path allocations)
  private readonly qYaw = new Quaternion();
  private readonly qBone = new Quaternion();
  private readonly vScale = new Vector3(1, 1, 1);
  private readonly mScratch = new Matrix4();
  private readonly prewarmHumanoidJoints: Float32Array;
  private readonly prewarmVatBatch: InstancedMeshBatch;
  private readonly prewarmSiegeBatch: InstancedMeshBatch;
  private readonly prewarmEidolonBatch: InstancedMeshBatch;

  public constructor(private readonly renderer: ForwardRenderer) {
    this.humanoidSkeleton = createHumanoidSkeleton();

    for (const key of HERO_MODEL_KEYS) {
      this.heroMeshes.set(key, renderer.uploadMesh(buildHeroSkinnedMesh(key)));
    }

    this.stasisMat = new Material({
      id: 'sw.vx.mat.stasis',
      shadingModel: 'pbr',
      baseColor: colorLin(0xfde047),
      emissiveColor: { r: 0.72, g: 0.56, b: 0.14, a: 1 },
      roughness: 0.22,
      metallic: 0.82,
      castShadow: true,
      receiveShadow: true,
    });

    this.singularity = new SingularityController(renderer);
    for (let i = 0; i < 12; i++) {
      this.heroHumanoidSlots.push({
        skel: new SkeletonInstance(this.humanoidSkeleton),
        material: this.createUnitPbrMat(`sw.vx.heroSlot.${i}`),
        boundKey: null,
        boundHex: -1,
      });
    }

    const dummyPal = uploadUnitPaletteAtlas(renderer, 'sw.vx.pal.dummy', {
      skin: { hex: 0xc29e70, roughness: 0.88, metallic: 0, pattern: 'wood' },
      primaryArmor: { hex: 0x9a6b3e, roughness: 0.9, metallic: 0, pattern: 'wood' },
      trimMetal: { hex: 0x64748b, roughness: 0.36, metallic: 0.78, pattern: 'plate' },
      darkLeather: { hex: 0x3f2e21, roughness: 0.9, metallic: 0, pattern: 'plain' },
      weaponSteel: { hex: 0x94a3b8, roughness: 0.28, metallic: 0.8, pattern: 'plate' },
      wood: { hex: 0x8f6239, roughness: 0.9, metallic: 0, pattern: 'wood' },
      cloth: { hex: 0x7a5c3c, roughness: 0.92, metallic: 0, pattern: 'cloth' },
      emissive: { hex: 0x38bdf8, roughness: 0.4, metallic: 0, pattern: 'plain' },
      hornBone: { hex: 0xcab282, roughness: 0.92, metallic: 0, pattern: 'cloth' },
      accent: { hex: 0xb91c1c, roughness: 0.65, metallic: 0.08, pattern: 'plain' },
    });
    this.dummyMesh = renderer.uploadMesh(buildSculptedDummyMesh('sw.vx.dummy'));
    this.dummyMat = this.createUnitPbrMat('sw.vx.mat.dummy', dummyPal);

    const bluePal = uploadUnitPaletteAtlas(
      renderer,
      'sw.vx.pal.blue',
      getFactionUnitPaletteSpec('blue', false),
    );
    const blueSuperPal = uploadUnitPaletteAtlas(
      renderer,
      'sw.vx.pal.blueSuper',
      getFactionUnitPaletteSpec('blue', true),
    );
    const redPal = uploadUnitPaletteAtlas(
      renderer,
      'sw.vx.pal.red',
      getFactionUnitPaletteSpec('red', false),
    );
    const redSuperPal = uploadUnitPaletteAtlas(
      renderer,
      'sw.vx.pal.redSuper',
      getFactionUnitPaletteSpec('red', true),
    );

    const archs: readonly VatMinionArchetype[] = ['minion_melee', 'minion_ranged', 'minion_super'];
    for (const arch of archs) {
      this.minionMeshes.set(arch, renderer.uploadMesh(buildMinionVatMesh(arch)));
      const vat = bakeAndUploadMinionVat(
        renderer,
        `sw.vx.vat.${arch}`,
        this.humanoidSkeleton,
        arch,
      );
      this.minionVats.set(arch, vat);
      for (const team of ['blue', 'red'] as const) {
        const pal =
          arch === 'minion_super'
            ? team === 'blue'
              ? blueSuperPal
              : redSuperPal
            : team === 'blue'
              ? bluePal
              : redPal;
        const mat = this.createUnitPbrMat(`sw.vx.mat.${arch}.${team}`, pal);
        const key = `${arch}|${team}`;
        this.minionMaterials.set(key, mat);
        this.minionBatches.set(key, {
          id: `sw.vx.batch.${arch}.${team}`,
          mesh: this.minionMeshes.get(arch) as MeshHandle,
          material: mat,
          instanceData: new Float32Array(MINION_CAPACITY * MESH_INSTANCE_FLOATS),
          instanceCount: 0,
          castShadow: true,
          vatTexture: vat.texture,
          animData: new Float32Array(MINION_CAPACITY * MESH_INSTANCE_ANIM_FLOATS),
          version: 1,
        });
      }
    }

    this.siegeMesh = renderer.uploadMesh(buildSculptedSiegeCartMesh('sw.vx.siege'));
    const siegeBlueMat = this.createUnitPbrMat('sw.vx.mat.siege.blue', bluePal);
    const siegeRedMat = this.createUnitPbrMat('sw.vx.mat.siege.red', redPal);
    this.siegeBatches = {
      blue: {
        id: 'sw.vx.batch.siege.blue',
        mesh: this.siegeMesh,
        material: siegeBlueMat,
        instanceData: new Float32Array(SIEGE_CAPACITY * MESH_INSTANCE_FLOATS),
        instanceCount: 0,
        castShadow: true,
        version: 1,
      },
      red: {
        id: 'sw.vx.batch.siege.red',
        mesh: this.siegeMesh,
        material: siegeRedMat,
        instanceData: new Float32Array(SIEGE_CAPACITY * MESH_INSTANCE_FLOATS),
        instanceCount: 0,
        castShadow: true,
        version: 1,
      },
    };

    const eidolonPalBlue = uploadUnitPaletteAtlas(
      renderer,
      'sw.vx.pal.eidolon.blue',
      getHeroPaletteSpec('hero_enigma', 0x6d28d9),
    );
    const eidolonPalRed = uploadUnitPaletteAtlas(
      renderer,
      'sw.vx.pal.eidolon.red',
      getHeroPaletteSpec('hero_enigma', 0x7e22ce),
    );
    this.eidolonMesh = renderer.uploadMesh(buildSculptedEidolonMesh('sw.vx.eidolon'));
    this.eidolonBatches = {
      blue: {
        id: 'sw.vx.batch.eidolon.blue',
        mesh: this.eidolonMesh,
        material: this.createUnitPbrMat('sw.vx.mat.eidolon.blue', eidolonPalBlue),
        instanceData: new Float32Array(EIDOLON_CAPACITY * MESH_INSTANCE_FLOATS),
        instanceCount: 0,
        castShadow: true,
        version: 1,
      },
      red: {
        id: 'sw.vx.batch.eidolon.red',
        mesh: this.eidolonMesh,
        material: this.createUnitPbrMat('sw.vx.mat.eidolon.red', eidolonPalRed),
        instanceData: new Float32Array(EIDOLON_CAPACITY * MESH_INSTANCE_FLOATS),
        instanceCount: 0,
        castShadow: true,
        version: 1,
      },
    };

    // Pre-build identity skin matrices & 1-instance batches for loader-hidden pipeline prewarm
    this.prewarmHumanoidJoints = new SkeletonInstance(this.humanoidSkeleton).skinMatrices;

    const idMat = new Matrix4();
    const meleeVat = this.minionVats.get('minion_melee');
    const meleeMesh = this.minionMeshes.get('minion_melee');
    const meleeMat = this.minionMaterials.get('minion_melee|blue');
    if (!meleeVat || !meleeMesh || !meleeMat) {
      throw new Error('Failed to initialize minion_melee VAT resources');
    }
    const pwVatData = new Float32Array(MESH_INSTANCE_FLOATS);
    packMeshInstance(pwVatData, 0, idMat, WHITE_TINT);
    const pwVatAnim = new Float32Array(MESH_INSTANCE_ANIM_FLOATS);
    packMeshInstanceAnim(pwVatAnim, 0, 0, 0, 0, 1);
    this.prewarmVatBatch = {
      id: 'sw.vx.prewarm.vat',
      mesh: meleeMesh,
      material: meleeMat,
      instanceData: pwVatData,
      instanceCount: 1,
      castShadow: true,
      vatTexture: meleeVat.texture,
      animData: pwVatAnim,
      version: 1,
    };

    const pwSiegeData = new Float32Array(MESH_INSTANCE_FLOATS);
    packMeshInstance(pwSiegeData, 0, idMat, WHITE_TINT);
    this.prewarmSiegeBatch = {
      id: 'sw.vx.prewarm.siege',
      mesh: this.siegeMesh,
      material: siegeBlueMat,
      instanceData: pwSiegeData,
      instanceCount: 1,
      castShadow: true,
      version: 1,
    };

    const pwEidData = new Float32Array(MESH_INSTANCE_FLOATS);
    packMeshInstance(pwEidData, 0, idMat, WHITE_TINT);
    this.prewarmEidolonBatch = {
      id: 'sw.vx.prewarm.eidolon',
      mesh: this.eidolonMesh,
      material: this.eidolonBatches.blue.material,
      instanceData: pwEidData,
      instanceCount: 1,
      castShadow: true,
      version: 1,
    };

    for (let i = 0; i < 32; i++) {
      this.matPool.push(new Matrix4());
    }
  }

  public beginFrame(): void {
    this.matCursor = 0;
    this.humanoidSlotCursor = 0;
    this.singularity.beginFrame();
    for (const batch of this.minionBatches.values()) batch.instanceCount = 0;
    this.siegeBatches.blue.instanceCount = 0;
    this.siegeBatches.red.instanceCount = 0;
    this.eidolonBatches.blue.instanceCount = 0;
    this.eidolonBatches.red.instanceCount = 0;
  }

  public appendUnit(
    out: RenderSubmissionItem[],
    u: SimUnitSnapshot,
    ux: number,
    uy: number,
    uz: number,
    uyaw: number,
    simTimeSec: number,
    dt: number,
    reaction?: UnitImpactReaction,
    camX = 0,
    camY = 20,
    camZ = 20,
    qualityTier: SevenWorldQualityTier = 'high',
    isInspectMode = false,
    overrideVx?: number,
    overrideVz?: number,
    overrideYawRate?: number,
    fluidStage?: FluidBuildStage,
  ): void {
    const hitFlashing = reaction?.hitFlashing ?? false;
    const squashY = reaction?.squashY ?? 1;
    const stretchXZ = reaction?.stretchXZ ?? 1;
    const tiltBack = reaction?.localTiltBack ?? 0;
    const tiltSide = reaction?.localTiltSide ?? 0;

    if (u.isDummy) {
      this.qYaw.fromEuler(tiltBack, uyaw, tiltSide);
      this.vScale.set(1.05 * stretchXZ, 1.05 * squashY, 1.05 * stretchXZ);
      const m = this.allocMatrix().compose({ x: ux, y: uy, z: uz }, this.qYaw, this.vScale);
      this.applyHitPulse(this.dummyMat, hitFlashing);
      out.push({
        mesh: this.dummyMesh,
        material: this.dummyMat,
        worldMatrix: m,
        castShadow: true,
      });
      return;
    }

    if (u.archetypeId === 'minion_siege') {
      const batch = u.team === 'blue' ? this.siegeBatches.blue : this.siegeBatches.red;
      const idx = batch.instanceCount;
      if (idx < SIEGE_CAPACITY) {
        this.qYaw.fromEuler(tiltBack * 0.5, uyaw, tiltSide * 0.5);
        this.vScale.set(0.95 * stretchXZ, 0.95 * squashY, 0.95 * stretchXZ);
        this.mScratch.compose({ x: ux, y: uy, z: uz }, this.qYaw, this.vScale);
        packMeshInstance(
          batch.instanceData,
          idx,
          this.mScratch,
          hitFlashing ? HIT_TINT : WHITE_TINT,
        );
        batch.instanceCount = idx + 1;
      }
      return;
    }

    if (u.archetypeId === 'summon_eidolon') {
      const batch = u.team === 'blue' ? this.eidolonBatches.blue : this.eidolonBatches.red;
      const idx = batch.instanceCount;
      if (idx < EIDOLON_CAPACITY) {
        const hover = 0.2 + Math.sin(simTimeSec * 4.5 + u.id * 1.7) * 0.08;
        this.qYaw.fromEuler(tiltBack * 0.5, uyaw, tiltSide * 0.5);
        this.vScale.set(0.68 * stretchXZ, 0.68 * squashY, 0.68 * stretchXZ);
        this.mScratch.compose({ x: ux, y: uy + hover, z: uz }, this.qYaw, this.vScale);
        packMeshInstance(
          batch.instanceData,
          idx,
          this.mScratch,
          hitFlashing ? HIT_TINT : WHITE_TINT,
        );
        batch.instanceCount = idx + 1;
      }
      return;
    }

    const speed = Math.hypot(u.x - u.prevX, u.z - u.prevZ) * 30;
    const moving = speed > 0.25;
    const anim = this.tickUnitAnim(u, dt, moving ? speed : 0);

    // GPU-instanced VAT path for melee, ranged & super minions
    if (
      !u.isHero &&
      (u.archetypeId === 'minion_melee' ||
        u.archetypeId === 'minion_ranged' ||
        u.archetypeId === 'minion_super')
    ) {
      const arch: VatMinionArchetype = u.archetypeId;
      const scaleBase = arch === 'minion_super' ? 0.98 : arch === 'minion_ranged' ? 0.68 : 0.74;
      const batchKey = `${arch}|${u.team}`;
      const batch = this.minionBatches.get(batchKey);
      const vat = this.minionVats.get(arch);
      if (batch && vat && batch.animData && batch.instanceCount < MINION_CAPACITY) {
        const idx = batch.instanceCount;
        this.qYaw.fromEuler(tiltBack, uyaw, tiltSide);
        this.vScale.set(scaleBase * stretchXZ, scaleBase * squashY, scaleBase * stretchXZ);
        this.mScratch.compose({ x: ux, y: uy, z: uz }, this.qYaw, this.vScale);
        packMeshInstance(
          batch.instanceData,
          idx,
          this.mScratch,
          hitFlashing ? HIT_TINT : WHITE_TINT,
        );

        let clipName = moving ? 'walk' : 'idle';
        let clipTime = anim.walkPhase * (moving ? 0.14 : 0.28);
        let wrap: 'loop' | 'once' = 'loop';
        if (u.attackPhase === 'windup') {
          clipName = 'windup';
          clipTime = (anim.phaseElapsed / Math.max(0.06, u.attackWindupSec)) * 0.4;
          wrap = 'once';
        } else if (u.attackPhase === 'backswing') {
          clipName = 'backswing';
          clipTime = (anim.phaseElapsed / Math.max(0.06, u.attackBackswingSec)) * 0.4;
          wrap = 'once';
        }
        const range: VatClipRange | undefined =
          vat.data.clips.get(clipName) ?? vat.data.clips.get('idle');
        if (range) {
          const sample = sampleVatClipRow(range, clipTime, wrap);
          packMeshInstanceAnim(batch.animData, idx, sample.row0, sample.row1, sample.blend, 1);
        } else {
          packMeshInstanceAnim(batch.animData, idx, 0, 0, 0, 0);
        }
        batch.instanceCount = idx + 1;
        return;
      }
    }

    // Hero GPU-skinned single-draw-call path
    const heroKey = resolveHeroModelKey(u.heroId ?? undefined, u.role ?? undefined);
    const mesh = this.heroMeshes.get(heroKey);
    if (!mesh) return;
    const pal = this.getOrUploadHeroPalette(heroKey, u.tintHex);

    if (heroKey === 'hero_enigma') {
      const vx = overrideVx !== undefined ? overrideVx : (u.x - u.prevX) * 30;
      const vz = overrideVz !== undefined ? overrideVz : (u.z - u.prevZ) * 30;
      this.singularity.appendEnigma(
        out,
        {
          unitId: u.id,
          x: ux,
          y: uy,
          z: uz,
          yaw: uyaw,
          vx,
          vz,
          attackPhase: u.attackPhase,
          channeling: u.channeling,
          inStasis: u.inStasis,
          inBrushStealth: u.inBrushStealth,
          hitFlashing,
          squashY,
          stretchXZ,
          tiltBack,
          tiltSide,
          team: u.team,
          simTimeSec,
          dt,
          qualityTier,
          isInspectMode,
          overrideYawRate,
          fluidStage,
        },
        camX,
        camY,
        camZ,
      );
      return;
    }

    const slot = this.heroHumanoidSlots[this.humanoidSlotCursor % this.heroHumanoidSlots.length];
    this.humanoidSlotCursor++;
    if (!slot) return;
    this.bindSlotPalette(slot, heroKey, u.tintHex, pal);
    this.poseHumanoid(slot.skel, u, anim, speed, simTimeSec, tiltBack, tiltSide);

    const scaleBase = u.role === 'vanguard' || u.role === 'bruiser' ? 1.12 : 1.02;
    this.qYaw.fromAxisAngle(Vector3.UP, uyaw);
    this.vScale.set(scaleBase * stretchXZ, scaleBase * squashY, scaleBase * stretchXZ);
    const m = this.allocMatrix().compose({ x: ux, y: uy, z: uz }, this.qYaw, this.vScale);
    const mat = u.inStasis
      ? this.stasisMat
      : u.inBrushStealth
        ? this.getStealthMat(heroKey, u.tintHex, pal)
        : (this.applyHitPulse(slot.material, hitFlashing), slot.material);
    out.push({
      mesh,
      material: mat,
      worldMatrix: m,
      jointMatrices: slot.skel.skinMatrices,
      castShadow: !u.inBrushStealth,
    });
  }

  public getActiveInstancedBatches(): readonly InstancedMeshBatch[] {
    const out = this.activeBatches;
    out.length = 0;
    for (const batch of this.minionBatches.values()) {
      if (batch.instanceCount > 0) {
        batch.version++;
        out.push(batch);
      }
    }
    if (this.siegeBatches.blue.instanceCount > 0) {
      this.siegeBatches.blue.version++;
      out.push(this.siegeBatches.blue);
    }
    if (this.siegeBatches.red.instanceCount > 0) {
      this.siegeBatches.red.version++;
      out.push(this.siegeBatches.red);
    }
    if (this.eidolonBatches.blue.instanceCount > 0) {
      this.eidolonBatches.blue.version++;
      out.push(this.eidolonBatches.blue);
    }
    if (this.eidolonBatches.red.instanceCount > 0) {
      this.eidolonBatches.red.version++;
      out.push(this.eidolonBatches.red);
    }
    const lsBatches = this.singularity.getActiveInstancedBatches();
    for (let i = 0; i < lsBatches.length; i++) {
      const b = lsBatches[i];
      if (b) out.push(b);
    }
    return out;
  }

  public getEnigmaMotionTelemetry(): SingularityMotionTelemetry | null {
    return this.singularity.getLatestMotionTelemetry();
  }

  public getActiveBillboardBatches(): readonly InstancedBillboardBatch[] {
    return this.singularity.getActiveBillboardBatches();
  }

  public getPrewarmBillboardBatches(): readonly InstancedBillboardBatch[] {
    return this.singularity.getPrewarmBillboardBatches();
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const id = new Matrix4();
    const vanguardMesh = this.heroMeshes.get('hero_vanguard');
    const items: RenderSubmissionItem[] = [
      { mesh: this.dummyMesh, material: this.dummyMat, worldMatrix: id, castShadow: true },
      ...this.singularity.getPrewarmItems(),
    ];
    if (vanguardMesh) {
      const pal = this.getOrUploadHeroPalette('hero_vanguard', 0x3b82f6);
      const slot = this.heroHumanoidSlots[0];
      if (slot) {
        this.bindSlotPalette(slot, 'hero_vanguard', 0x3b82f6, pal);
        items.push(
          {
            mesh: vanguardMesh,
            material: slot.material,
            worldMatrix: id,
            jointMatrices: this.prewarmHumanoidJoints,
            castShadow: true,
          },
          {
            mesh: vanguardMesh,
            material: this.stasisMat,
            worldMatrix: id,
            jointMatrices: this.prewarmHumanoidJoints,
            castShadow: true,
          },
          {
            mesh: vanguardMesh,
            material: this.getStealthMat('hero_vanguard', 0x3b82f6, pal),
            worldMatrix: id,
            jointMatrices: this.prewarmHumanoidJoints,
            castShadow: false,
          },
        );
      }
    }
    return items;
  }

  public getPrewarmInstancedBatches(): readonly InstancedMeshBatch[] {
    return [
      this.prewarmVatBatch,
      this.prewarmSiegeBatch,
      this.prewarmEidolonBatch,
      ...this.singularity.getPrewarmInstancedBatches(),
    ];
  }

  private setBoneEuler(
    skel: SkeletonInstance,
    bone: number,
    rx: number,
    ry: number,
    rz: number,
  ): void {
    this.qBone.fromEuler(rx, ry, rz);
    const o = bone * 4;
    skel.pose.rotations[o] = this.qBone.x;
    skel.pose.rotations[o + 1] = this.qBone.y;
    skel.pose.rotations[o + 2] = this.qBone.z;
    skel.pose.rotations[o + 3] = this.qBone.w;
  }

  private poseHumanoid(
    skel: SkeletonInstance,
    u: SimUnitSnapshot,
    anim: UnitAnimState,
    speed: number,
    simTimeSec: number,
    tiltBack: number,
    tiltSide: number,
  ): void {
    skel.pose.resetToBindPose(this.humanoidSkeleton);
    const moving = speed > 0.25;
    const phase = anim.walkPhase;
    const legSwing = Math.sin(phase) * (moving ? 0.68 : 0);
    const armSwing = -Math.sin(phase) * (moving ? 0.52 : 0.05);
    const bobY = moving ? Math.abs(Math.sin(phase)) * 0.07 : Math.sin(phase) * 0.025;
    let torsoLean = moving ? 0.08 : 0;
    let torsoYaw = 0;
    let lungeZ = 0;
    let armRAngle = -armSwing;
    let armLAngle = armSwing;

    const parity = anim.swingParity;
    const windupDur = Math.max(0.06, u.attackWindupSec);
    const backswingDur = Math.max(0.06, u.attackBackswingSec);
    if (u.attackPhase === 'windup') {
      const tw = Math.min(1, anim.phaseElapsed / windupDur);
      const e = 1 - (1 - tw) * (1 - tw);
      if (u.role === 'vanguard') {
        armRAngle = -2.05 * e;
        armLAngle = -0.62 * e;
        torsoLean = -0.18 * e;
        torsoYaw = -0.32 * parity * e;
        lungeZ = -0.06 * e;
      } else if (u.role === 'bruiser') {
        armRAngle = -1.9 * e;
        armLAngle = 0.52 * e;
        torsoLean = -0.16 * e;
        torsoYaw = -0.5 * parity * e;
        lungeZ = -0.08 * e;
      } else if (u.role === 'assassin') {
        armRAngle = -1.65 * e;
        armLAngle = 1.05 * e;
        torsoLean = -0.14 * e;
        torsoYaw = -0.44 * parity * e;
        lungeZ = -0.06 * e;
      } else {
        armRAngle = -1.65 * e;
        armLAngle = 0.36 * e;
        torsoLean = -0.14 * e;
      }
    } else if (u.attackPhase === 'backswing') {
      const tb = Math.min(1, anim.phaseElapsed / backswingDur);
      const e = 1 - (1 - tb) * (1 - tb);
      const settle = 1 - tb;
      if (u.role === 'vanguard' || u.role === 'bruiser') {
        armRAngle = -1.95 + 1.85 * e;
        armLAngle = -0.4 + 0.45 * e;
        torsoLean = 0.26 * settle;
        torsoYaw = 0.42 * parity * settle;
        lungeZ = 0.18 * settle;
      } else if (u.role === 'assassin') {
        armRAngle = -1.6 + 1.65 * e;
        armLAngle = 0.9 - 1.45 * e;
        torsoLean = 0.24 * settle;
        torsoYaw = 0.48 * parity * settle;
        lungeZ = 0.16 * settle;
      } else {
        armRAngle = -1.2 + 1.1 * e;
        armLAngle = -0.32 * settle;
        torsoLean = 0.2 * settle;
      }
    }

    skel.pose.translations[1] = 0.56 + bobY;
    skel.pose.translations[2] = lungeZ;
    this.setBoneEuler(skel, H_BONE.legL, legSwing, 0, 0);
    this.setBoneEuler(skel, H_BONE.legR, -legSwing, 0, 0);
    this.setBoneEuler(skel, H_BONE.spine, torsoLean + tiltBack, torsoYaw, tiltSide);
    this.setBoneEuler(skel, H_BONE.head, 0, u.stunned ? Math.sin(simTimeSec * 22) * 0.35 : 0, 0);
    this.setBoneEuler(skel, H_BONE.armL, armLAngle, 0, 0);
    this.setBoneEuler(skel, H_BONE.armR, armRAngle, 0, 0);
    const capeSwing = 0.16 + Math.min(0.58, speed * 0.08) + Math.sin(phase * 1.15) * 0.1;
    this.setBoneEuler(skel, H_BONE.cape, capeSwing, 0, 0);
    skel.updateMatrices();
  }

  private tickUnitAnim(u: SimUnitSnapshot, dt: number, speed: number): UnitAnimState {
    let anim = this.animById.get(u.id);
    if (!anim) {
      anim = {
        lastPhase: 'idle',
        phaseElapsed: 0,
        swingParity: 1,
        walkPhase: (u.id * 1.37) % 6.28,
      };
      this.animById.set(u.id, anim);
    }
    anim.walkPhase += speed > 0 ? dt * (4.5 + Math.min(8, speed * 1.15)) : dt * 1.6;
    if (anim.lastPhase !== u.attackPhase) {
      anim.lastPhase = u.attackPhase;
      anim.phaseElapsed = 0;
      if (u.attackPhase === 'backswing') anim.swingParity = -anim.swingParity;
    } else {
      anim.phaseElapsed += dt;
    }
    return anim;
  }

  private createUnitPbrMat(id: string, pal?: UnitPaletteTextures): Material {
    return new Material({
      id,
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      ...(pal
        ? {
            baseColorTexture: pal.albedo,
            metallicRoughnessTexture: pal.mr,
            emissiveTexture: pal.emissive,
            emissiveColor: { r: 1, g: 1, b: 1, a: 1 },
          }
        : {}),
      roughness: 1.0,
      metallic: 1.0,
      castShadow: true,
      receiveShadow: true,
      stylized: createStylizedMaterialParams({
        rimColor: { ...NORMAL_RIM },
        rimIntensity: 0.24,
        rimPower: 3.0,
        rimSkyBias: 0.8,
      }),
    });
  }

  private applyHitPulse(mat: Material, hitFlashing: boolean): void {
    if (hitFlashing) {
      mat.baseColor.r = 1.35;
      mat.baseColor.g = 1.24;
      mat.baseColor.b = 1.12;
      if (mat.stylized) {
        mat.stylized.rimColor.r = HIT_RIM.r;
        mat.stylized.rimColor.g = HIT_RIM.g;
        mat.stylized.rimColor.b = HIT_RIM.b;
        mat.stylized.rimIntensity = 1.35;
      }
    } else {
      mat.baseColor.r = 1;
      mat.baseColor.g = 1;
      mat.baseColor.b = 1;
      if (mat.stylized) {
        mat.stylized.rimColor.r = NORMAL_RIM.r;
        mat.stylized.rimColor.g = NORMAL_RIM.g;
        mat.stylized.rimColor.b = NORMAL_RIM.b;
        mat.stylized.rimIntensity = 0.24;
      }
    }
  }

  private bindSlotPalette(
    slot: HeroRigSlot,
    key: HeroModelKey,
    tintHex: number,
    pal: UnitPaletteTextures,
  ): void {
    if (slot.boundKey === key && slot.boundHex === tintHex) return;
    slot.boundKey = key;
    slot.boundHex = tintHex;
    slot.material.baseColorTexture = pal.albedo;
    slot.material.metallicRoughnessTexture = pal.mr;
    slot.material.emissiveTexture = pal.emissive;
    slot.material.emissiveColor.r = 1;
    slot.material.emissiveColor.g = 1;
    slot.material.emissiveColor.b = 1;
  }

  private getOrUploadHeroPalette(key: HeroModelKey, tintHex: number): UnitPaletteTextures {
    const cacheKey = `${key}|${tintHex.toString(16)}`;
    let pal = this.heroPalettes.get(cacheKey);
    if (!pal) {
      pal = uploadUnitPaletteAtlas(
        this.renderer,
        `sw.vx.pal.${key}.${tintHex.toString(16)}`,
        getHeroPaletteSpec(key, tintHex),
      );
      this.heroPalettes.set(cacheKey, pal);
    }
    return pal;
  }

  private getStealthMat(key: HeroModelKey, tintHex: number, pal: UnitPaletteTextures): Material {
    const cacheKey = `${key}|${tintHex.toString(16)}`;
    let m = this.stealthMatCache.get(cacheKey);
    if (!m) {
      m = new Material({
        id: `sw.vx.stealth.${key}.${tintHex.toString(16)}`,
        shadingModel: 'pbr',
        baseColor: { r: 1, g: 1, b: 1, a: 0.48 },
        baseColorTexture: pal.albedo,
        alphaMode: 'blend',
        depthWrite: false,
        roughness: 0.6,
        metallic: 0.1,
        castShadow: false,
        receiveShadow: false,
      });
      this.stealthMatCache.set(cacheKey, m);
    }
    return m;
  }

  private allocMatrix(): Matrix4 {
    if (this.matCursor >= this.matPool.length) {
      const m = new Matrix4();
      this.matPool.push(m);
      this.matCursor++;
      return m;
    }
    const m = this.matPool[this.matCursor];
    this.matCursor++;
    return m ?? new Matrix4();
  }
}
