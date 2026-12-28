import {
  type Mesh,
  createBoxGeometry,
  createConeGeometry,
  createCylinderGeometry,
  createTorusGeometry,
  mergeMeshes,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { HeroRole } from '../data/combat-defs';
import type { SimUnitSnapshot } from '../sim/sim-types';
import type { UnitImpactReaction } from './impact-fx';

/**
 * Procedural articulated voxel/pixel skeleton rig renderer for Seven World:
 * - Blocky humanoid joints (head, torso, arms, legs) with walk/run/attack/idle/stun animation
 * - Distinct role-specific voxel headgear & weapons for all 6 hero roles
 * - Dedicated voxel models for melee/ranged minions, siege cannon carts, and training dummies
 */

interface BoxPartSpec {
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

function buildCompositeBoxes(id: string, parts: readonly BoxPartSpec[]): Mesh {
  const entries = parts.map((p, idx) => {
    const box = createBoxGeometry({ width: p.w, height: p.h, depth: p.d, id: `${id}:${idx}` });
    const prim = box.primitives[0];
    if (!prim) throw new Error(`Missing box primitive for ${id}:${idx}`);
    return {
      primitive: prim,
      matrix: new Matrix4().makeTranslation(p.x, p.y, p.z),
    };
  });
  return mergeMeshes(id, id, entries);
}

export class VoxelRigRenderer {
  private readonly headMesh: MeshHandle;
  private readonly eyesMesh: MeshHandle;
  private readonly torsoMesh: MeshHandle;
  private readonly shoulderTrimMesh: MeshHandle;
  private readonly armMesh: MeshHandle;
  private readonly legMesh: MeshHandle;
  private readonly capeMesh: MeshHandle;

  // Role headgear & weapon meshes
  private readonly helmHornMesh: MeshHandle;
  private readonly wizardHatMesh: MeshHandle;
  private readonly hoodMesh: MeshHandle;
  private readonly haloMesh: MeshHandle;
  private readonly voidTailMesh: MeshHandle;
  private readonly voidCrownMesh: MeshHandle;
  private readonly shieldMesh: MeshHandle;
  private readonly hammerMesh: MeshHandle;
  private readonly axeMesh: MeshHandle;
  private readonly staffMesh: MeshHandle;
  private readonly bowMesh: MeshHandle;
  private readonly daggerMesh: MeshHandle;
  private readonly swordMesh: MeshHandle;
  private readonly wandMesh: MeshHandle;
  private readonly siegeMesh: MeshHandle;
  private readonly dummyMesh: MeshHandle;

  // Shared PBR/Unlit voxel materials
  private readonly skinMat: Material;
  private readonly darkMat: Material;
  private readonly metalMat: Material;
  private readonly woodMat: Material;
  private readonly eyeMat: Material;
  private readonly glowCyanMat: Material;
  private readonly glowGoldMat: Material;
  private readonly glowAmberMat: Material;
  private readonly glowSteelMat: Material;
  private readonly glowVioletMat: Material;
  private readonly glowPinkMat: Material;
  private readonly hitFlashMat: Material;
  private readonly armorMatCache = new Map<number, Material>();
  private readonly stealthMatCache = new Map<number, Material>();

  private readonly walkPhaseById = new Map<number, number>();
  private readonly attackAnimById = new Map<
    number,
    { lastPhase: 'idle' | 'windup' | 'backswing'; phaseElapsed: number; swingParity: number }
  >();
  private readonly matPool: Matrix4[] = [];
  private matCursor = 0;

  // Scratch math objects (zero hot-path allocations)
  private readonly qYaw = new Quaternion();
  private readonly qLocal = new Quaternion();
  private readonly qChild = new Quaternion();
  private readonly vScale = new Vector3(1, 1, 1);
  private readonly mRoot = new Matrix4();
  private readonly mTorso = new Matrix4();
  private readonly mLocal = new Matrix4();
  private readonly mArmL = new Matrix4();
  private readonly mArmR = new Matrix4();
  private readonly mCape = new Matrix4();

  public constructor(renderer: ForwardRenderer) {
    // Core humanoid voxel bones (pivoted at anatomical joints)
    this.headMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.head', [{ w: 0.44, h: 0.44, d: 0.44, x: 0, y: 0.22, z: 0 }]),
    );
    this.eyesMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.eyes', [
        { w: 0.1, h: 0.08, d: 0.04, x: -0.1, y: 0.24, z: 0.22 },
        { w: 0.1, h: 0.08, d: 0.04, x: 0.1, y: 0.24, z: 0.22 },
      ]),
    );
    this.torsoMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.torso', [
        { w: 0.48, h: 0.56, d: 0.28, x: 0, y: 0.28, z: 0 },
        { w: 0.52, h: 0.1, d: 0.31, x: 0, y: 0.06, z: 0 },
      ]),
    );
    this.shoulderTrimMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.shoulders', [
        { w: 0.24, h: 0.16, d: 0.34, x: -0.34, y: 0.5, z: 0 },
        { w: 0.24, h: 0.16, d: 0.34, x: 0.34, y: 0.5, z: 0 },
      ]),
    );
    // Pivot at shoulder top (y=0), extends downward
    this.armMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.arm', [{ w: 0.18, h: 0.52, d: 0.18, x: 0, y: -0.24, z: 0 }]),
    );
    // Pivot at hip top (y=0), extends downward
    this.legMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.leg', [
        { w: 0.2, h: 0.44, d: 0.2, x: 0, y: -0.22, z: 0 },
        { w: 0.22, h: 0.12, d: 0.28, x: 0, y: -0.48, z: 0.03 },
      ]),
    );

    // Sculpted hero back cloak pivoted at upper torso (y=0, z=0)
    this.capeMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.cape', [
        { w: 0.44, h: 0.28, d: 0.05, x: 0, y: -0.14, z: -0.02 },
        { w: 0.52, h: 0.34, d: 0.045, x: 0, y: -0.44, z: -0.05 },
        { w: 0.58, h: 0.22, d: 0.04, x: 0, y: -0.7, z: -0.08 },
      ]),
    );
    // Headgear (sculpted fantasy silhouettes using cones & torus rings)
    this.helmHornMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.horn', [
        { w: 0.52, h: 0.14, d: 0.5, x: 0, y: 0.44, z: 0 },
        { w: 0.14, h: 0.18, d: 0.34, x: 0, y: 0.56, z: -0.02 },
        { w: 0.08, h: 0.26, d: 0.08, x: -0.28, y: 0.55, z: 0.04 },
        { w: 0.08, h: 0.26, d: 0.08, x: 0.28, y: 0.55, z: 0.04 },
      ]),
    );
    const wizBrim = createCylinderGeometry({
      radiusTop: 0.4,
      radiusBottom: 0.44,
      height: 0.06,
      radialSegments: 10,
    });
    const wizCone = createConeGeometry({ radius: 0.25, height: 0.48, radialSegments: 10 });
    const wizBrimP = wizBrim.primitives[0];
    const wizConeP = wizCone.primitives[0];
    this.wizardHatMesh = renderer.uploadMesh(
      wizBrimP && wizConeP
        ? mergeMeshes('sw.vx.wizhat', 'sw.vx.wizhat', [
            { primitive: wizBrimP, matrix: new Matrix4().makeTranslation(0, 0.45, 0) },
            {
              primitive: wizConeP,
              matrix: new Matrix4().compose(
                new Vector3(0, 0.7, -0.04),
                new Quaternion().fromAxisAngle(Vector3.RIGHT, -0.18),
                new Vector3(1, 1, 1),
              ),
            },
          ])
        : wizBrim,
    );
    this.hoodMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.hood', [
        { w: 0.5, h: 0.14, d: 0.5, x: 0, y: 0.42, z: -0.02 },
        { w: 0.5, h: 0.44, d: 0.12, x: 0, y: 0.22, z: -0.2 },
      ]),
    );
    const haloTorus = createTorusGeometry({
      radius: 0.25,
      tubeRadius: 0.036,
      radialSegments: 8,
      tubularSegments: 20,
    });
    this.haloMesh = renderer.uploadMesh(
      mergeMeshes('sw.vx.halo', 'sw.vx.halo', [
        { primitive: haloTorus, matrix: new Matrix4().makeTranslation(0, 0.68, 0) },
      ]),
    );
    // Enigma & Eidolon floating cosmic void tail + tilted crown ring
    const voidTail = createConeGeometry({ radius: 0.3, height: 0.72, radialSegments: 10 });
    const voidTailP = voidTail.primitives[0];
    this.voidTailMesh = renderer.uploadMesh(
      voidTailP
        ? mergeMeshes('sw.vx.voidTail', 'sw.vx.voidTail', [
            {
              primitive: voidTailP,
              matrix: new Matrix4().compose(
                new Vector3(0, -0.32, 0),
                new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI),
                new Vector3(1, 1, 1),
              ),
            },
          ])
        : voidTail,
    );
    const crownTorus = createTorusGeometry({
      radius: 0.42,
      tubeRadius: 0.042,
      radialSegments: 8,
      tubularSegments: 24,
    });
    this.voidCrownMesh = renderer.uploadMesh(
      mergeMeshes('sw.vx.voidCrown', 'sw.vx.voidCrown', [
        {
          primitive: crownTorus,
          matrix: new Matrix4().compose(
            new Vector3(0, 0.56, 0),
            new Quaternion().fromEuler(0.32, 0, 0.18),
            new Vector3(1, 1, 1),
          ),
        },
      ]),
    );

    // Weapons & offhands (attached to hand end at y ≈ -0.44, pointing forward +Z)
    this.shieldMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.shield', [
        { w: 0.12, h: 0.62, d: 0.46, x: -0.12, y: -0.32, z: 0.16 },
        { w: 0.16, h: 0.22, d: 0.22, x: -0.14, y: -0.32, z: 0.16 },
      ]),
    );
    this.hammerMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.hammer', [
        { w: 0.08, h: 0.08, d: 0.78, x: 0.04, y: -0.44, z: 0.28 },
        { w: 0.34, h: 0.24, d: 0.22, x: 0.04, y: -0.44, z: 0.68 },
      ]),
    );
    this.axeMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.axe', [
        { w: 0.08, h: 0.08, d: 0.92, x: 0.04, y: -0.44, z: 0.34 },
        { w: 0.08, h: 0.38, d: 0.26, x: 0.04, y: -0.38, z: 0.72 },
      ]),
    );
    this.staffMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.staff', [
        { w: 0.08, h: 1.15, d: 0.08, x: 0.04, y: -0.2, z: 0.16 },
        { w: 0.2, h: 0.2, d: 0.2, x: 0.04, y: 0.42, z: 0.16 },
      ]),
    );
    this.bowMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.bow', [
        { w: 0.08, h: 0.72, d: 0.1, x: 0.04, y: -0.36, z: 0.24 },
        { w: 0.08, h: 0.12, d: 0.18, x: 0.04, y: -0.02, z: 0.14 },
        { w: 0.08, h: 0.12, d: 0.18, x: 0.04, y: -0.7, z: 0.14 },
      ]),
    );
    this.daggerMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.dagger', [
        { w: 0.06, h: 0.06, d: 0.18, x: 0.02, y: -0.44, z: 0.12 },
        { w: 0.05, h: 0.12, d: 0.42, x: 0.02, y: -0.44, z: 0.38 },
      ]),
    );
    this.swordMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.sword', [
        { w: 0.18, h: 0.06, d: 0.08, x: 0.02, y: -0.44, z: 0.16 },
        { w: 0.06, h: 0.08, d: 0.56, x: 0.02, y: -0.44, z: 0.46 },
      ]),
    );
    this.wandMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.wand', [
        { w: 0.07, h: 0.07, d: 0.46, x: 0.02, y: -0.44, z: 0.26 },
        { w: 0.14, h: 0.14, d: 0.14, x: 0.02, y: -0.44, z: 0.54 },
      ]),
    );

    // Non-humanoid stylized siege cannon cart (tapered cylindrical barrel)
    const cartBase = buildCompositeBoxes('sw.vx.siegeBase', [
      { w: 0.92, h: 0.36, d: 1.18, x: 0, y: 0.42, z: 0 },
      { w: 0.2, h: 0.44, d: 0.44, x: -0.52, y: 0.22, z: 0.34 },
      { w: 0.2, h: 0.44, d: 0.44, x: 0.52, y: 0.22, z: 0.34 },
      { w: 0.2, h: 0.44, d: 0.44, x: -0.52, y: 0.22, z: -0.34 },
      { w: 0.2, h: 0.44, d: 0.44, x: 0.52, y: 0.22, z: -0.34 },
    ]);
    const barrel = createCylinderGeometry({
      radiusTop: 0.16,
      radiusBottom: 0.24,
      height: 1.05,
      radialSegments: 10,
    });
    const cartP = cartBase.primitives[0];
    const barrelP = barrel.primitives[0];
    this.siegeMesh = renderer.uploadMesh(
      cartP && barrelP
        ? mergeMeshes('sw.vx.siege', 'sw.vx.siege', [
            { primitive: cartP, matrix: new Matrix4() },
            {
              primitive: barrelP,
              matrix: new Matrix4().compose(
                new Vector3(0, 0.78, 0.36),
                new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.44),
                new Vector3(1, 1, 1),
              ),
            },
          ])
        : cartBase,
    );
    this.dummyMesh = renderer.uploadMesh(
      buildCompositeBoxes('sw.vx.dummy', [
        { w: 0.7, h: 0.14, d: 0.7, x: 0, y: 0.07, z: 0 },
        { w: 0.22, h: 1.35, d: 0.22, x: 0, y: 0.75, z: 0 },
        { w: 1.1, h: 0.2, d: 0.2, x: 0, y: 1.18, z: 0 },
        { w: 0.44, h: 0.44, d: 0.44, x: 0, y: 1.62, z: 0 },
      ]),
    );

    // Materials
    this.skinMat = new Material({
      id: 'sw.vx.mat.skin',
      shadingModel: 'pbr',
      baseColor: colorLin(0xf1c27d),
      roughness: 0.75,
      metallic: 0.0,
      castShadow: true,
      receiveShadow: true,
    });
    this.darkMat = new Material({
      id: 'sw.vx.mat.dark',
      shadingModel: 'pbr',
      baseColor: colorLin(0x1f2937),
      roughness: 0.8,
      metallic: 0.1,
      castShadow: true,
      receiveShadow: true,
    });
    this.metalMat = new Material({
      id: 'sw.vx.mat.metal',
      shadingModel: 'pbr',
      baseColor: colorLin(0xcbd5e1),
      roughness: 0.35,
      metallic: 0.65,
      castShadow: true,
      receiveShadow: true,
    });
    this.woodMat = new Material({
      id: 'sw.vx.mat.wood',
      shadingModel: 'pbr',
      baseColor: colorLin(0x9a6b3e),
      roughness: 0.88,
      metallic: 0.0,
      castShadow: true,
      receiveShadow: true,
    });
    this.eyeMat = new Material({
      id: 'sw.vx.mat.eyes',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf8fafc),
      castShadow: false,
      receiveShadow: false,
    });
    this.glowCyanMat = new Material({
      id: 'sw.vx.mat.glowCyan',
      shadingModel: 'pbr',
      baseColor: colorLin(0x38bdf8),
      emissiveColor: { r: 0.38, g: 1.45, b: 2.1, a: 1 },
      roughness: 0.22,
      metallic: 0.1,
      castShadow: false,
      receiveShadow: false,
    });
    this.glowGoldMat = new Material({
      id: 'sw.vx.mat.glowGold',
      shadingModel: 'pbr',
      baseColor: colorLin(0xfde047),
      emissiveColor: { r: 1.85, g: 1.4, b: 0.32, a: 1 },
      roughness: 0.22,
      metallic: 0.3,
      castShadow: false,
      receiveShadow: false,
    });
    this.glowAmberMat = new Material({
      id: 'sw.vx.mat.glowAmber',
      shadingModel: 'pbr',
      baseColor: colorLin(0xfb923c),
      emissiveColor: { r: 2.35, g: 1.05, b: 0.24, a: 1 },
      roughness: 0.2,
      metallic: 0.25,
      castShadow: false,
      receiveShadow: false,
    });
    this.glowSteelMat = new Material({
      id: 'sw.vx.mat.glowSteel',
      shadingModel: 'pbr',
      baseColor: colorLin(0xf1f5f9),
      emissiveColor: { r: 1.45, g: 1.65, b: 1.95, a: 1 },
      roughness: 0.18,
      metallic: 0.55,
      castShadow: false,
      receiveShadow: false,
    });
    this.glowVioletMat = new Material({
      id: 'sw.vx.mat.glowViolet',
      shadingModel: 'pbr',
      baseColor: colorLin(0xc084fc),
      emissiveColor: { r: 1.25, g: 0.45, b: 2.0, a: 1 },
      roughness: 0.25,
      metallic: 0.1,
      castShadow: false,
      receiveShadow: false,
    });
    this.glowPinkMat = new Material({
      id: 'sw.vx.mat.glowPink',
      shadingModel: 'pbr',
      baseColor: colorLin(0xf472b6),
      emissiveColor: { r: 2.1, g: 0.55, b: 1.15, a: 1 },
      roughness: 0.2,
      metallic: 0.2,
      castShadow: false,
      receiveShadow: false,
    });
    this.hitFlashMat = new Material({
      id: 'sw.vx.mat.hitFlash',
      shadingModel: 'unlit',
      baseColor: colorLin(0xffffff),
      castShadow: false,
      receiveShadow: false,
    });

    for (let i = 0; i < 256; i++) {
      this.matPool.push(new Matrix4());
    }
  }

  public beginFrame(): void {
    this.matCursor = 0;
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
  ): void {
    const hitFlashing = reaction?.hitFlashing ?? false;
    const squashY = reaction?.squashY ?? 1;
    const stretchXZ = reaction?.stretchXZ ?? 1;
    const tiltBack = reaction?.localTiltBack ?? 0;
    const tiltSide = reaction?.localTiltSide ?? 0;

    // Non-humanoid quick paths
    if (u.isDummy) {
      this.qYaw.fromEuler(tiltBack, uyaw, tiltSide);
      this.vScale.set(1.05 * stretchXZ, 1.05 * squashY, 1.05 * stretchXZ);
      const m = this.allocMatrix().compose({ x: ux, y: uy, z: uz }, this.qYaw, this.vScale);
      out.push({
        mesh: this.dummyMesh,
        material: hitFlashing ? this.hitFlashMat : this.woodMat,
        worldMatrix: m,
        castShadow: true,
      });
      return;
    }

    if (u.archetypeId === 'minion_siege') {
      this.qYaw.fromEuler(tiltBack * 0.5, uyaw, tiltSide * 0.5);
      this.vScale.set(0.95 * stretchXZ, 0.95 * squashY, 0.95 * stretchXZ);
      const m = this.allocMatrix().compose({ x: ux, y: uy, z: uz }, this.qYaw, this.vScale);
      out.push({
        mesh: this.siegeMesh,
        material: hitFlashing
          ? this.hitFlashMat
          : this.getArmorMat(u.team === 'blue' ? 0x2563eb : 0xdc2626),
        worldMatrix: m,
        castShadow: true,
      });
      return;
    }

    // Dedicated floating cosmic void rig for Enigma (hero_enigma)
    if (u.heroId === 'hero_enigma') {
      const hover = 0.28 + Math.sin(simTimeSec * 2.8 + u.id) * 0.09;
      const bodyMat = hitFlashing
        ? this.hitFlashMat
        : u.inStasis
          ? this.glowGoldMat
          : u.inBrushStealth
            ? this.getStealthMat(0x4c1d95)
            : this.getArmorMat(0x3b0764);
      const trimGlow = hitFlashing
        ? this.hitFlashMat
        : u.inStasis
          ? this.glowGoldMat
          : this.glowVioletMat;
      const channelShake = u.channeling ? Math.sin(simTimeSec * 36) * 0.06 : 0;
      const armPitch = u.channeling
        ? -2.35 + channelShake
        : -0.45 + Math.sin(simTimeSec * 3) * 0.12;
      const scaleEni = 1.12;

      this.qYaw.fromAxisAngle(Vector3.UP, uyaw);
      this.vScale.set(scaleEni * stretchXZ, scaleEni * squashY, scaleEni * stretchXZ);
      this.mRoot.compose({ x: ux, y: uy + hover, z: uz }, this.qYaw, this.vScale);

      // Tapered floating void tail (no legs)
      this.qLocal.identity();
      this.mLocal.compose({ x: 0, y: 0.66, z: 0 }, this.qLocal, Vector3.ONE);
      out.push({
        mesh: this.voidTailMesh,
        material: bodyMat,
        worldMatrix: this.allocMatrix().multiplyMatrices(this.mRoot, this.mLocal),
        castShadow: true,
      });

      // Torso + glowing shoulders
      this.qLocal.fromEuler(u.channeling ? -0.18 : 0.08 + tiltBack, 0, tiltSide);
      this.mLocal.compose({ x: 0, y: 0.64, z: 0 }, this.qLocal, Vector3.ONE);
      this.mTorso.multiplyMatrices(this.mRoot, this.mLocal);
      const torsoW = this.allocMatrix().copy(this.mTorso);
      out.push({ mesh: this.torsoMesh, material: bodyMat, worldMatrix: torsoW, castShadow: true });
      out.push({
        mesh: this.shoulderTrimMesh,
        material: trimGlow,
        worldMatrix: torsoW,
        castShadow: true,
      });

      // Head + cosmic cyan-violet eyes + rotating crown halo
      this.qChild.fromAxisAngle(Vector3.UP, simTimeSec * (u.channeling ? 3.8 : 1.15));
      this.mLocal.compose({ x: 0, y: 0.56, z: 0 }, this.qChild, Vector3.ONE);
      const crownW = this.allocMatrix().multiplyMatrices(this.mTorso, this.mLocal);
      out.push({
        mesh: this.voidCrownMesh,
        material: u.channeling ? this.glowCyanMat : trimGlow,
        worldMatrix: crownW,
        castShadow: false,
      });

      this.qChild.identity();
      this.mLocal.compose({ x: 0, y: 0.56, z: 0 }, this.qChild, Vector3.ONE);
      const headW = this.allocMatrix().multiplyMatrices(this.mTorso, this.mLocal);
      out.push({ mesh: this.headMesh, material: bodyMat, worldMatrix: headW, castShadow: true });
      out.push({
        mesh: this.eyesMesh,
        material: this.glowCyanMat,
        worldMatrix: headW,
        castShadow: false,
      });

      // Floating arms raised wide during Black Hole channel
      this.qChild.fromEuler(armPitch, 0, -0.35 - (u.channeling ? 0.25 : 0));
      this.mLocal.compose({ x: -0.38, y: 0.52, z: 0 }, this.qChild, Vector3.ONE);
      out.push({
        mesh: this.armMesh,
        material: trimGlow,
        worldMatrix: this.allocMatrix().multiplyMatrices(this.mTorso, this.mLocal),
        castShadow: true,
      });

      this.qChild.fromEuler(armPitch, 0, 0.35 + (u.channeling ? 0.25 : 0));
      this.mLocal.compose({ x: 0.38, y: 0.52, z: 0 }, this.qChild, Vector3.ONE);
      out.push({
        mesh: this.armMesh,
        material: trimGlow,
        worldMatrix: this.allocMatrix().multiplyMatrices(this.mTorso, this.mLocal),
        castShadow: true,
      });
      return;
    }

    // Dedicated hovering miniature void elemental for Eidolons (summon_eidolon)
    if (u.archetypeId === 'summon_eidolon') {
      const hover = 0.22 + Math.sin(simTimeSec * 4.5 + u.id * 1.7) * 0.08;
      const eidMat = hitFlashing
        ? this.hitFlashMat
        : u.inStasis
          ? this.glowGoldMat
          : this.getArmorMat(u.team === 'blue' ? 0x6d28d9 : 0x7e22ce);
      const sc = 0.62;
      this.qYaw.fromAxisAngle(Vector3.UP, uyaw);
      this.vScale.set(sc * stretchXZ, sc * squashY, sc * stretchXZ);
      this.mRoot.compose({ x: ux, y: uy + hover, z: uz }, this.qYaw, this.vScale);

      this.qLocal.identity();
      this.mLocal.compose({ x: 0, y: 0.62, z: 0 }, this.qLocal, Vector3.ONE);
      out.push({
        mesh: this.voidTailMesh,
        material: eidMat,
        worldMatrix: this.allocMatrix().multiplyMatrices(this.mRoot, this.mLocal),
        castShadow: true,
      });
      this.mLocal.compose({ x: 0, y: 0.62, z: 0 }, this.qLocal, Vector3.ONE);
      this.mTorso.multiplyMatrices(this.mRoot, this.mLocal);
      const tW = this.allocMatrix().copy(this.mTorso);
      out.push({ mesh: this.torsoMesh, material: eidMat, worldMatrix: tW, castShadow: true });
      this.mLocal.compose({ x: 0, y: 0.5, z: 0 }, this.qLocal, Vector3.ONE);
      const hW = this.allocMatrix().multiplyMatrices(this.mTorso, this.mLocal);
      out.push({
        mesh: this.headMesh,
        material: this.glowVioletMat,
        worldMatrix: hW,
        castShadow: false,
      });
      out.push({
        mesh: this.eyesMesh,
        material: this.glowCyanMat,
        worldMatrix: hW,
        castShadow: false,
      });
      return;
    }

    // Humanoid voxel skeleton animation phase
    const speed = Math.hypot(u.x - u.prevX, u.z - u.prevZ) * 30;
    const moving = speed > 0.25;
    let phase = this.walkPhaseById.get(u.id) ?? 0;
    if (moving) {
      phase += dt * (4.5 + Math.min(8, speed * 1.15));
    } else {
      phase += dt * 1.6;
    }
    this.walkPhaseById.set(u.id, phase);

    const walkAmp = moving ? 0.68 : 0.0;
    const legSwing = Math.sin(phase) * walkAmp;
    const armSwing = -Math.sin(phase) * (moving ? 0.52 : 0.05);
    const bobY = moving ? Math.abs(Math.sin(phase)) * 0.07 : Math.sin(phase) * 0.025;
    let torsoLean = moving ? 0.08 : 0;
    let torsoYaw = 0;
    let lungeZ = 0;

    let anim = this.attackAnimById.get(u.id);
    if (!anim) {
      anim = { lastPhase: 'idle', phaseElapsed: 0, swingParity: 1 };
      this.attackAnimById.set(u.id, anim);
    }
    if (anim.lastPhase !== u.attackPhase) {
      anim.lastPhase = u.attackPhase;
      anim.phaseElapsed = 0;
      if (u.attackPhase === 'backswing') anim.swingParity = -anim.swingParity;
    } else {
      anim.phaseElapsed += dt;
    }
    const parity = anim.swingParity;
    const isSuper = u.archetypeId === 'minion_super';
    const isMeleeHero =
      u.isHero && (u.role === 'vanguard' || u.role === 'bruiser' || u.role === 'assassin');
    const isMeleeMinion = u.archetypeId === 'minion_melee' || isSuper;
    const isMelee = isMeleeHero || isMeleeMinion;
    const strikeFlash = isMelee && u.attackPhase === 'backswing' && anim.phaseElapsed < 0.14;

    let armRAngle = -armSwing;
    let armLAngle = armSwing;
    const windupDur = Math.max(0.06, u.attackWindupSec);
    const backswingDur = Math.max(0.06, u.attackBackswingSec);
    if (u.attackPhase === 'windup') {
      const tw = Math.min(1, anim.phaseElapsed / windupDur);
      const e = 1 - (1 - tw) * (1 - tw);
      if (u.role === 'vanguard') {
        armRAngle = -2.15 * e;
        armLAngle = -0.62 * e;
        torsoLean = -0.18 * e;
        torsoYaw = -0.32 * parity * e;
        lungeZ = -0.06 * e;
      } else if (u.role === 'bruiser') {
        armRAngle = -1.9 * e;
        armLAngle = 0.54 * e;
        torsoLean = -0.16 * e;
        torsoYaw = -0.52 * parity * e;
        lungeZ = -0.08 * e;
      } else if (u.role === 'assassin') {
        armRAngle = -1.65 * e;
        armLAngle = 1.15 * e;
        torsoLean = -0.14 * e;
        torsoYaw = -0.44 * parity * e;
        lungeZ = -0.06 * e;
      } else if (isMeleeMinion) {
        armRAngle = -1.7 * e;
        armLAngle = -0.52 * e;
        torsoLean = -0.14 * e;
        torsoYaw = -0.3 * parity * e;
        lungeZ = -0.05 * e;
      } else {
        armRAngle = -1.7;
        armLAngle = 0.42;
        torsoLean = -0.16;
      }
    } else if (u.attackPhase === 'backswing') {
      const tb = Math.min(1, anim.phaseElapsed / backswingDur);
      const e = 1 - (1 - tb) * (1 - tb);
      const settle = 1 - tb;
      if (u.role === 'vanguard') {
        armRAngle = -2.15 + 3.6 * e;
        armLAngle = -0.62 + 0.42 * e;
        torsoLean = 0.28 * settle;
        torsoYaw = 0.38 * parity * settle;
        lungeZ = 0.18 * settle;
      } else if (u.role === 'bruiser') {
        armRAngle = -1.9 + 3.32 * e;
        armLAngle = 0.54 - 1.0 * e;
        torsoLean = 0.26 * settle;
        torsoYaw = 0.58 * parity * settle;
        lungeZ = 0.2 * settle;
      } else if (u.role === 'assassin') {
        armRAngle = -1.65 + 3.0 * e;
        armLAngle = 1.15 - 2.65 * e;
        torsoLean = 0.26 * settle;
        torsoYaw = 0.48 * parity * settle;
        lungeZ = 0.18 * settle;
      } else if (isMeleeMinion) {
        armRAngle = -1.7 + 3.05 * e;
        armLAngle = -0.52 + 0.32 * e;
        torsoLean = 0.24 * settle;
        torsoYaw = 0.36 * parity * settle;
        lungeZ = 0.11 * settle;
      } else {
        armRAngle = 1.22;
        armLAngle = -0.36;
        torsoLean = 0.24;
      }
    }

    const headYaw = u.stunned ? Math.sin(simTimeSec * 22) * 0.35 : 0;

    const scaleBase = u.isHero
      ? u.role === 'vanguard' || u.role === 'bruiser'
        ? 1.12
        : 1.02
      : isSuper
        ? 0.96
        : u.archetypeId === 'minion_ranged'
          ? 0.62
          : 0.68;

    const armorHex = u.isHero ? u.tintHex : u.team === 'blue' ? 0x2b7de9 : 0xb91c1c;
    const armorMat = hitFlashing
      ? this.hitFlashMat
      : u.inStasis
        ? this.glowGoldMat
        : u.inBrushStealth
          ? this.getStealthMat(armorHex)
          : this.getArmorMat(armorHex);
    const trimMat = u.inStasis
      ? this.glowGoldMat
      : u.team === 'blue'
        ? this.getArmorMat(0xd8e4ef)
        : this.getArmorMat(0x3b353a);
    const limbMat = hitFlashing ? this.hitFlashMat : u.inStasis ? this.glowGoldMat : this.darkMat;
    const headMat = hitFlashing ? this.hitFlashMat : u.inStasis ? this.glowGoldMat : this.skinMat;
    const eyeMat =
      isSuper || u.inStasis
        ? this.glowGoldMat
        : !u.isHero && u.team === 'red'
          ? this.glowPinkMat
          : this.eyeMat;

    // Root transform (with squash/stretch & hit-flinch bounce)
    this.qYaw.fromAxisAngle(Vector3.UP, uyaw);
    this.vScale.set(scaleBase * stretchXZ, scaleBase * squashY, scaleBase * stretchXZ);
    this.mRoot.compose({ x: ux, y: uy, z: uz }, this.qYaw, this.vScale);

    // Legs (hip height y = 0.54)
    this.qLocal.fromAxisAngle(Vector3.RIGHT, legSwing);
    this.mLocal.compose({ x: -0.14, y: 0.54, z: 0 }, this.qLocal, Vector3.ONE);
    out.push({
      mesh: this.legMesh,
      material: limbMat,
      worldMatrix: this.allocMatrix().multiplyMatrices(this.mRoot, this.mLocal),
      castShadow: true,
    });

    this.qLocal.fromAxisAngle(Vector3.RIGHT, -legSwing);
    this.mLocal.compose({ x: 0.14, y: 0.54, z: 0 }, this.qLocal, Vector3.ONE);
    out.push({
      mesh: this.legMesh,
      material: limbMat,
      worldMatrix: this.allocMatrix().multiplyMatrices(this.mRoot, this.mLocal),
      castShadow: true,
    });

    // Torso (waist height y = 0.54 + bob, incl. attack lunge, twist & hit-flinch tilt)
    this.qLocal.fromEuler(torsoLean + tiltBack, torsoYaw, tiltSide);
    this.mLocal.compose({ x: 0, y: 0.54 + bobY, z: lungeZ }, this.qLocal, Vector3.ONE);
    this.mTorso.multiplyMatrices(this.mRoot, this.mLocal);
    const torsoWorld = this.allocMatrix().copy(this.mTorso);
    out.push({
      mesh: this.torsoMesh,
      material: armorMat,
      worldMatrix: torsoWorld,
      castShadow: true,
    });
    if (u.isHero || isSuper) {
      out.push({
        mesh: this.shoulderTrimMesh,
        material: u.inStasis ? this.glowGoldMat : trimMat,
        worldMatrix: torsoWorld,
        castShadow: true,
      });
      const capeSwing = 0.16 + Math.min(0.65, speed * 0.08) + Math.sin(phase * 1.15) * 0.1;
      this.qChild.fromAxisAngle(Vector3.RIGHT, capeSwing);
      this.mLocal.compose({ x: 0, y: 0.48, z: -0.15 }, this.qChild, Vector3.ONE);
      this.mCape.multiplyMatrices(this.mTorso, this.mLocal);
      out.push({
        mesh: this.capeMesh,
        material: hitFlashing ? this.hitFlashMat : armorMat,
        worldMatrix: this.allocMatrix().copy(this.mCape),
        castShadow: true,
      });
    }

    // Head + eyes
    this.qChild.fromAxisAngle(Vector3.UP, headYaw);
    this.mLocal.compose({ x: 0, y: 0.56, z: 0 }, this.qChild, Vector3.ONE);
    const headWorld = this.allocMatrix().multiplyMatrices(this.mTorso, this.mLocal);
    out.push({
      mesh: this.headMesh,
      material: headMat,
      worldMatrix: headWorld,
      castShadow: true,
    });
    out.push({
      mesh: this.eyesMesh,
      material: eyeMat,
      worldMatrix: headWorld,
      castShadow: false,
    });

    // Left Arm (shoulder pivot)
    this.qChild.fromAxisAngle(Vector3.RIGHT, armLAngle);
    this.mLocal.compose({ x: -0.34, y: 0.5, z: 0 }, this.qChild, Vector3.ONE);
    this.mArmL.multiplyMatrices(this.mTorso, this.mLocal);
    const armLWorld = this.allocMatrix().copy(this.mArmL);
    out.push({ mesh: this.armMesh, material: armorMat, worldMatrix: armLWorld, castShadow: true });

    // Right Arm (shoulder pivot)
    this.qChild.fromAxisAngle(Vector3.RIGHT, armRAngle);
    this.mLocal.compose({ x: 0.34, y: 0.5, z: 0 }, this.qChild, Vector3.ONE);
    this.mArmR.multiplyMatrices(this.mTorso, this.mLocal);
    const armRWorld = this.allocMatrix().copy(this.mArmR);
    out.push({ mesh: this.armMesh, material: armorMat, worldMatrix: armRWorld, castShadow: true });

    // Role / minion headgear & weapons
    if (u.isHero && u.role) {
      this.appendHeroGear(out, u.role, headWorld, armLWorld, armRWorld, strikeFlash);
    } else if (isSuper) {
      out.push({
        mesh: this.helmHornMesh,
        material: this.glowGoldMat,
        worldMatrix: headWorld,
        castShadow: false,
      });
      out.push({
        mesh: this.shieldMesh,
        material: u.inStasis ? this.glowGoldMat : this.metalMat,
        worldMatrix: armLWorld,
        castShadow: false,
      });
      out.push({
        mesh: this.axeMesh,
        material: strikeFlash || u.inStasis ? this.glowGoldMat : this.metalMat,
        worldMatrix: armRWorld,
        castShadow: false,
      });
    } else if (u.archetypeId === 'minion_melee') {
      out.push({
        mesh: this.swordMesh,
        material: strikeFlash ? this.glowSteelMat : this.metalMat,
        worldMatrix: armRWorld,
        castShadow: false,
      });
      out.push({
        mesh: this.shieldMesh,
        material: this.woodMat,
        worldMatrix: armLWorld,
        castShadow: false,
      });
    } else if (u.archetypeId === 'minion_ranged') {
      out.push({
        mesh: this.wizardHatMesh,
        material: armorMat,
        worldMatrix: headWorld,
        castShadow: false,
      });
      out.push({
        mesh: this.wandMesh,
        material: this.glowCyanMat,
        worldMatrix: armRWorld,
        castShadow: false,
      });
    }
  }

  private appendHeroGear(
    out: RenderSubmissionItem[],
    role: HeroRole,
    headWorld: Matrix4,
    armLWorld: Matrix4,
    armRWorld: Matrix4,
    strikeFlash: boolean,
  ): void {
    switch (role) {
      case 'vanguard':
        out.push({
          mesh: this.helmHornMesh,
          material: this.metalMat,
          worldMatrix: headWorld,
          castShadow: false,
        });
        out.push({
          mesh: this.shieldMesh,
          material: this.metalMat,
          worldMatrix: armLWorld,
          castShadow: true,
        });
        out.push({
          mesh: this.hammerMesh,
          material: strikeFlash ? this.glowGoldMat : this.metalMat,
          worldMatrix: armRWorld,
          castShadow: true,
        });
        break;
      case 'bruiser':
        out.push({
          mesh: this.helmHornMesh,
          material: this.darkMat,
          worldMatrix: headWorld,
          castShadow: false,
        });
        out.push({
          mesh: this.axeMesh,
          material: strikeFlash ? this.glowAmberMat : this.metalMat,
          worldMatrix: armRWorld,
          castShadow: true,
        });
        break;
      case 'controller':
        out.push({
          mesh: this.wizardHatMesh,
          material: this.glowVioletMat,
          worldMatrix: headWorld,
          castShadow: false,
        });
        out.push({
          mesh: this.staffMesh,
          material: this.glowVioletMat,
          worldMatrix: armRWorld,
          castShadow: false,
        });
        break;
      case 'marksman':
        out.push({
          mesh: this.hoodMesh,
          material: this.darkMat,
          worldMatrix: headWorld,
          castShadow: false,
        });
        out.push({
          mesh: this.bowMesh,
          material: this.woodMat,
          worldMatrix: armRWorld,
          castShadow: false,
        });
        break;
      case 'assassin':
        out.push({
          mesh: this.hoodMesh,
          material: this.darkMat,
          worldMatrix: headWorld,
          castShadow: false,
        });
        out.push({
          mesh: this.daggerMesh,
          material: strikeFlash ? this.glowSteelMat : this.glowPinkMat,
          worldMatrix: armLWorld,
          castShadow: false,
        });
        out.push({
          mesh: this.daggerMesh,
          material: strikeFlash ? this.glowSteelMat : this.glowPinkMat,
          worldMatrix: armRWorld,
          castShadow: false,
        });
        break;
      case 'enchanter':
        out.push({
          mesh: this.haloMesh,
          material: this.glowGoldMat,
          worldMatrix: headWorld,
          castShadow: false,
        });
        out.push({
          mesh: this.staffMesh,
          material: this.glowCyanMat,
          worldMatrix: armRWorld,
          castShadow: false,
        });
        break;
    }
  }

  private getArmorMat(hex: number): Material {
    let m = this.armorMatCache.get(hex);
    if (!m) {
      m = new Material({
        id: `sw.vx.armor.${hex.toString(16)}`,
        shadingModel: 'pbr',
        baseColor: colorLin(hex),
        roughness: 0.55,
        metallic: 0.14,
        castShadow: true,
        receiveShadow: true,
      });
      this.armorMatCache.set(hex, m);
    }
    return m;
  }

  private getStealthMat(hex: number): Material {
    let m = this.stealthMatCache.get(hex);
    if (!m) {
      m = new Material({
        id: `sw.vx.stealth.${hex.toString(16)}`,
        shadingModel: 'pbr',
        baseColor: colorLin(hex, 0.48),
        alphaMode: 'blend',
        depthWrite: false,
        roughness: 0.6,
        metallic: 0.1,
        castShadow: false,
        receiveShadow: false,
      });
      this.stealthMatCache.set(hex, m);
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
