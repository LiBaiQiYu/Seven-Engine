import {
  createConeGeometry,
  createCylinderGeometry,
  createSphereGeometry,
  mergeMeshes,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { buildHeroAvatarMeshes, buildRingMesh } from './graybox-mesh-builder';
import { ImpactFxPool } from './impact-fx';
import type { IndicatorTextureAtlas } from './indicator-textures';
import { TerrainDiscMesh, TerrainRingMesh } from './terrain-overlay';
import { VoxelRigRenderer } from './voxel-rig';

interface Shockwave {
  active: boolean;
  x: number;
  y: number;
  z: number;
  maxRadius: number;
  elapsed: number;
  duration: number;
  kind: 'wallSlam' | 'aoe' | 'shieldBreak' | 'structure' | 'meleeSlash';
}

interface TetherFx {
  active: boolean;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  elapsed: number;
  duration: number;
}

const MAX_SHOCKWAVES = 20;
const MAX_TETHERS = 6;
const TERRAIN_RING_POOL_SIZE = 48;
const TERRAIN_DISC_POOL_SIZE = 8;
const RING_RIM_V = 0.86;

function colorLin(hex: number, a = 1, lift = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.r *= lift;
  c.g *= lift;
  c.b *= lift;
  c.a = a;
  return c;
}

/**
 * Pure render adapter for M1/M2 combat units (dummies & minions), projectiles,
 * delayed AOEs, shield/stun halos, Tidal Runes, tower aggro beams, and shockwaves.
 */
export class CombatVisualsLayer {
  private readonly voxelRig: VoxelRigRenderer;
  private readonly impactFx: ImpactFxPool;
  private readonly unitRingMesh: MeshHandle;
  private readonly sphereMesh: MeshHandle;
  private readonly unitHaloMesh: MeshHandle;
  private readonly terrainRings: TerrainRingMesh[] = [];
  private readonly terrainDiscs: TerrainDiscMesh[] = [];
  private ringCursor = 0;
  private discCursor = 0;
  private readonly identity = new Matrix4();

  private readonly unitBaseBlueMat: Material;
  private readonly unitBaseRedMat: Material;
  private readonly shieldHaloMat: Material;
  private readonly stunHaloMat: Material;
  private readonly projBlueMat: Material;
  private readonly projRedMat: Material;
  private readonly projAutoMat: Material;
  private readonly projMagicMat: Material;
  private readonly projTrueMat: Material;
  private readonly aoeOuterMat: Material;
  private readonly aoeFillMat: Material;
  private readonly runeTelegraphMat: Material;
  private readonly runeActiveMat: Material;
  private readonly runeOrbMat: Material;
  private readonly runeShellMat: Material;
  private readonly runeGlowPoolMat: Material;
  private readonly runeGemMesh: MeshHandle;
  private readonly runeGlowPoolMesh: MeshHandle;
  private readonly waveWallMat: Material;
  private readonly waveAoeMat: Material;
  private readonly waveShieldMat: Material;
  private readonly waveStructMat: Material;
  private readonly zoneDamageMat: Material;
  private readonly zoneHealMat: Material;
  private readonly zoneVoidMat: Material;
  private readonly zoneVoidCoreMat: Material;
  private readonly hoverRingMat: Material;
  private readonly allyHoverRingMat: Material;
  private readonly lockedRingMat: Material;
  private readonly projSiegeMat: Material;
  private readonly slashMat: Material;
  private readonly tethers: TetherFx[] = [];
  private readonly projCoreMat: Material;
  private lastEventTick = -1;

  private readonly shockwaves: Shockwave[] = [];
  private readonly matPool: Matrix4[] = [];
  private matCursor = 0;
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    indicators: IndicatorTextureAtlas,
  ) {
    this.voxelRig = new VoxelRigRenderer(renderer);
    this.impactFx = new ImpactFxPool(renderer);
    const hero = buildHeroAvatarMeshes();
    this.unitRingMesh = renderer.uploadMesh(hero.ring);
    this.sphereMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.45,
        widthSegments: 14,
        heightSegments: 10,
        id: 'sw.m1.proj',
      }),
    );
    this.unitHaloMesh = renderer.uploadMesh(buildRingMesh('sw.m1.halo', 0.74, 1.16, 36));
    for (let i = 0; i < TERRAIN_RING_POOL_SIZE; i++) {
      this.terrainRings.push(new TerrainRingMesh(renderer, map, `sw.m1.terrainRing.${i}`, 80));
    }
    for (let i = 0; i < TERRAIN_DISC_POOL_SIZE; i++) {
      this.terrainDiscs.push(new TerrainDiscMesh(renderer, map, `sw.m1.terrainDisc.${i}`, 48, 8));
    }
    const topCone = createConeGeometry({ radius: 0.24, height: 0.29, radialSegments: 4 });
    const botCone = createConeGeometry({ radius: 0.24, height: 0.29, radialSegments: 4 });
    const topP = topCone.primitives[0];
    const botP = botCone.primitives[0];
    this.runeGemMesh =
      topP && botP
        ? renderer.uploadMesh(
            mergeMeshes('sw.m2.runeGem', 'sw.m2.runeGem', [
              { primitive: topP, matrix: new Matrix4().makeTranslation(0, 0.145, 0) },
              {
                primitive: botP,
                matrix: new Matrix4().compose(
                  new Vector3(0, -0.145, 0),
                  new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI),
                  new Vector3(1, 1, 1),
                ),
              },
            ]),
          )
        : this.sphereMesh;
    this.runeGlowPoolMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 1.24,
        radiusBottom: 1.24,
        height: 0.04,
        radialSegments: 28,
        id: 'sw.m2.runeGlowPool',
      }),
    );

    this.unitBaseBlueMat = new Material({
      id: 'sw.mat.m1.unitBaseBlue',
      shadingModel: 'unlit',
      baseColor: colorLin(0x38bdf8, 0.74, 1.08),
      baseColorTexture: indicators.rangeBand,
      uvScale: [8, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.unitBaseRedMat = new Material({
      id: 'sw.mat.m1.unitBaseRed',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf87171, 0.74, 1.08),
      baseColorTexture: indicators.rangeBand,
      uvScale: [8, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.shieldHaloMat = new Material({
      id: 'sw.mat.m1.shield',
      shadingModel: 'unlit',
      baseColor: colorLin(0x38bdf8, 0.78),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.stunHaloMat = new Material({
      id: 'sw.mat.m1.stun',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfacc15, 0.92),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.projBlueMat = new Material({
      id: 'sw.mat.m1.projBlue',
      shadingModel: 'unlit',
      baseColor: colorLin(0x38bdf8),
      castShadow: false,
      receiveShadow: false,
    });
    this.projRedMat = new Material({
      id: 'sw.mat.m1.projRed',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfb7185),
      castShadow: false,
      receiveShadow: false,
    });
    this.projAutoMat = new Material({
      id: 'sw.mat.m1.projAuto',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfde047),
      castShadow: false,
      receiveShadow: false,
    });
    this.projMagicMat = new Material({
      id: 'sw.mat.m3.projMagic',
      shadingModel: 'unlit',
      baseColor: colorLin(0xc084fc),
      castShadow: false,
      receiveShadow: false,
    });
    this.projTrueMat = new Material({
      id: 'sw.mat.m3.projTrue',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf8fafc),
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeOuterMat = new Material({
      id: 'sw.mat.m1.aoeOuter',
      shadingModel: 'unlit',
      baseColor: colorLin(0xd8b4fe, 0.28, 1.0),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeFillMat = new Material({
      id: 'sw.mat.m1.aoeFill',
      shadingModel: 'unlit',
      baseColor: colorLin(0xa855f7, 0.1, 1.0),
      baseColorTexture: indicators.aoeDisc,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeTelegraphMat = new Material({
      id: 'sw.mat.m2.runeTele',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfbbf24, 0.32),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeActiveMat = new Material({
      id: 'sw.mat.m2.runeAct',
      shadingModel: 'unlit',
      baseColor: colorLin(0x22d3ee, 0.38, 1.04),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeOrbMat = new Material({
      id: 'sw.mat.m2.runeOrb',
      shadingModel: 'unlit',
      baseColor: colorLin(0xe6ff88),
      castShadow: false,
      receiveShadow: false,
    });
    this.runeShellMat = new Material({
      id: 'sw.mat.m2.runeShell',
      shadingModel: 'unlit',
      baseColor: colorLin(0x4ade80, 0.36),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeGlowPoolMat = new Material({
      id: 'sw.mat.m2.runeGlowPool',
      shadingModel: 'unlit',
      baseColor: colorLin(0x1dc4b8, 0.17),
      alphaMode: 'blend',
      blendMode: 'additive',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.waveWallMat = new Material({
      id: 'sw.mat.m1.waveWall',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf97316, 0.88),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.waveAoeMat = new Material({
      id: 'sw.mat.m1.waveAoe',
      shadingModel: 'unlit',
      baseColor: colorLin(0xe879f9, 0.82),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.waveShieldMat = new Material({
      id: 'sw.mat.m1.waveShield',
      shadingModel: 'unlit',
      baseColor: colorLin(0x7dd3fc, 0.85),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.waveStructMat = new Material({
      id: 'sw.mat.m2.waveStruct',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfbbf24, 0.92),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.zoneDamageMat = new Material({
      id: 'sw.mat.m3.zoneDmg',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf472b6, 0.18, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.zoneHealMat = new Material({
      id: 'sw.mat.m3.zoneHeal',
      shadingModel: 'unlit',
      baseColor: colorLin(0x5eead4, 0.18, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.zoneVoidMat = new Material({
      id: 'sw.mat.eni.zoneVoid',
      shadingModel: 'unlit',
      baseColor: colorLin(0x9b7cf8, 0.22, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.zoneVoidCoreMat = new Material({
      id: 'sw.mat.eni.zoneVoidCore',
      shadingModel: 'unlit',
      baseColor: colorLin(0x4c1d95, 0.16),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.hoverRingMat = new Material({
      id: 'sw.mat.m3.hoverRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xff4757, 0.96, 1.15),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.allyHoverRingMat = new Material({
      id: 'sw.mat.m3.allyHoverRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0x2dd4bf, 0.92, 1.12),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.projSiegeMat = new Material({
      id: 'sw.mat.m3.projSiege',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf97316),
      castShadow: false,
      receiveShadow: false,
    });
    this.lockedRingMat = new Material({
      id: 'sw.mat.m3.lockedRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf97316, 0.95, 1.15),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.slashMat = new Material({
      id: 'sw.mat.m4.slash',
      shadingModel: 'unlit',
      baseColor: colorLin(0xe2e8f0, 0.85),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.projCoreMat = new Material({
      id: 'sw.mat.m4.projCore',
      shadingModel: 'unlit',
      baseColor: colorLin(0xffffff),
      castShadow: false,
      receiveShadow: false,
    });
    for (let i = 0; i < MAX_TETHERS; i++) {
      this.tethers.push({
        active: false,
        fromX: 0,
        fromZ: 0,
        toX: 0,
        toZ: 0,
        elapsed: 0,
        duration: 0.24,
      });
    }

    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaves.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        maxRadius: 3,
        elapsed: 0,
        duration: 0.45,
        kind: 'aoe',
      });
    }
    for (let i = 0; i < 128; i++) {
      this.matPool.push(new Matrix4());
    }
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const ring = this.terrainRings[0];
    const disc = this.terrainDiscs[0];
    const items: RenderSubmissionItem[] = [
      { mesh: this.unitRingMesh, material: this.unitBaseBlueMat, worldMatrix: this.identity },
      { mesh: this.sphereMesh, material: this.projBlueMat, worldMatrix: this.identity },
    ];
    if (ring) {
      items.push(
        { mesh: ring.mesh, material: this.aoeOuterMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.zoneDamageMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.zoneVoidMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.runeActiveMat, worldMatrix: this.identity },
      );
    }
    if (disc) {
      items.push({ mesh: disc.mesh, material: this.aoeFillMat, worldMatrix: this.identity });
    }
    return items;
  }

  public appendSubmissions(
    out: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot,
    alpha: number,
    dt: number,
    hoveredUnitId: number | null = null,
    lockedUnitId: number | null = null,
    hoveredAllyId: number | null = null,
  ): void {
    this.matCursor = 0;
    this.ringCursor = 0;
    this.discCursor = 0;
    this.voxelRig.beginFrame();

    // Tick impact reaction springs (hit-flash, directional flinch & squash/stretch).
    this.impactFx.tick(dt);

    // Build quick lookup for unit positions before dispatching combat events.
    const rawUnitPos = new Map<number, { x: number; z: number }>();
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (u) rawUnitPos.set(u.id, { x: u.x, z: u.z });
    }

    if (snapshot.tick !== this.lastEventTick) {
      this.lastEventTick = snapshot.tick;
      for (let i = 0; i < snapshot.combatEvents.length; i++) {
        const ev = snapshot.combatEvents[i];
        if (!ev) continue;
        if (ev.kind === 'damage' && ev.amount > 0) {
          const srcPos = rawUnitPos.get(ev.sourceId);
          const dx = srcPos ? ev.x - srcPos.x : 0;
          const dz = srcPos ? ev.z - srcPos.z : 1;
          this.impactFx.triggerHit(ev.targetId, dx, dz, ev.amount);
        } else if (ev.kind === 'wallSlam') {
          this.spawnShockwave(ev.x, ev.y + 0.14, ev.z, 3.8, 0.45, 'wallSlam');
        } else if (ev.kind === 'aoeDetonate') {
          this.spawnShockwave(ev.x, ev.y + 0.12, ev.z, ev.radius + 0.8, 0.42, 'aoe');
        } else if (ev.kind === 'shieldBreak') {
          this.spawnShockwave(ev.x, ev.y + 0.35, ev.z, 2.8, 0.35, 'shieldBreak');
        } else if (ev.kind === 'structureDestroyed') {
          this.spawnShockwave(ev.x, ev.y + 0.3, ev.z, 8.8, 0.75, 'structure');
        } else if (ev.kind === 'structureHit' && ev.damage >= 45) {
          this.spawnShockwave(ev.x, ev.y + 0.12, ev.z, 2.2, 0.24, 'wallSlam');
        } else if (ev.kind === 'runeCaptured') {
          this.spawnShockwave(ev.x, ev.y + 0.2, ev.z, 6.2, 0.65, 'shieldBreak');
        } else if (ev.kind === 'dispel' && ev.removedCount > 0) {
          this.spawnShockwave(ev.x, ev.y + 0.28, ev.z, 2.8, 0.4, 'shieldBreak');
        } else if (ev.kind === 'meleeSlash') {
          this.impactFx.spawnSlash(ev.x, ev.y, ev.z, ev.yaw, ev.radius, ev.team, ev.style);
        } else if (ev.kind === 'pullTether') {
          this.spawnTether(ev.fromX, ev.fromZ, ev.toX, ev.toZ);
        } else if (ev.kind === 'maleficePulse') {
          this.spawnShockwave(ev.x, ev.y + 0.22, ev.z, 2.5, 0.36, 'aoe');
        } else if (ev.kind === 'vortexCollapse') {
          this.spawnShockwave(ev.x, ev.y + 0.25, ev.z, 6.2, 0.55, 'aoe');
        }
      }
    }

    // Gentle orbital UV drift for SDF battlefield rings (zero allocation).
    const tSim = snapshot.simTimeSec;
    this.hoverRingMat.uvOffset[0] = (-tSim * 0.45) % 1;
    this.allyHoverRingMat.uvOffset[0] = (tSim * 0.35) % 1;
    this.lockedRingMat.uvOffset[0] = (tSim * 0.25) % 1;
    this.aoeOuterMat.uvOffset[0] = (-tSim * 0.55) % 1;
    this.runeTelegraphMat.uvOffset[0] = (tSim * 0.14) % 1;
    this.runeActiveMat.uvOffset[0] = (-tSim * 0.18) % 1;
    this.zoneDamageMat.uvOffset[0] = (tSim * 0.16) % 1;
    this.zoneHealMat.uvOffset[0] = (-tSim * 0.12) % 1;
    this.zoneVoidMat.uvOffset[0] = (-tSim * 0.28) % 1;

    // Units (dummies, minions, player halos).
    const unitById = new Map<number, { x: number; y: number; z: number }>();
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.alive || !u.visibleToActiveTeam) continue;
      const ux = u.prevX + (u.x - u.prevX) * alpha;
      const uy = u.prevY + (u.y - u.prevY) * alpha;
      const uz = u.prevZ + (u.z - u.prevZ) * alpha;
      unitById.set(u.id, { x: ux, y: uy, z: uz });
      let dyaw = u.yaw - u.prevYaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const uyaw = u.prevYaw + dyaw * alpha;

      const sx = u.isHero
        ? 1.08
        : u.archetypeId === 'minion_siege'
          ? 0.85
          : u.archetypeId === 'minion_ranged'
            ? 0.56
            : 0.64;
      const teamMat = u.team === 'blue' ? this.unitBaseBlueMat : this.unitBaseRedMat;

      this.scratchQuat.fromAxisAngle(Vector3.UP, uyaw);
      this.scratchScale.set(sx * 1.05, 1, sx * 1.05);
      const ringM = this.allocMatrix().compose(
        { x: ux, y: uy + 0.08, z: uz },
        this.scratchQuat,
        this.scratchScale,
      );
      out.push({
        mesh: this.unitRingMesh,
        material: teamMat,
        worldMatrix: ringM,
        castShadow: false,
      });

      this.voxelRig.appendUnit(
        out,
        u,
        ux,
        uy,
        uz,
        uyaw,
        snapshot.simTimeSec,
        dt,
        this.impactFx.getUnitReaction(u.id, uyaw),
      );

      if (lockedUnitId !== null && u.id === lockedUnitId) {
        this.scratchScale.set(sx * 1.18, 1, sx * 1.18);
        const lockM = this.allocMatrix().compose(
          { x: ux, y: uy + 0.09, z: uz },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.unitHaloMesh,
          material: this.lockedRingMat,
          worldMatrix: lockM,
          castShadow: false,
        });
      }
      if (hoveredUnitId !== null && u.id === hoveredUnitId) {
        this.scratchScale.set(sx * 1.32, 1, sx * 1.32);
        const hoverM = this.allocMatrix().compose(
          { x: ux, y: uy + 0.1, z: uz },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.unitHaloMesh,
          material: this.hoverRingMat,
          worldMatrix: hoverM,
          castShadow: false,
        });
      } else if (hoveredAllyId !== null && u.id === hoveredAllyId) {
        this.scratchScale.set(sx * 1.32, 1, sx * 1.32);
        const allyM = this.allocMatrix().compose(
          { x: ux, y: uy + 0.1, z: uz },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.unitHaloMesh,
          material: this.allyHoverRingMat,
          worldMatrix: allyM,
          castShadow: false,
        });
      }

      if (u.shield > 0) {
        const sM = this.allocMatrix().makeTranslation(ux, uy + 0.95, uz);
        out.push({
          mesh: this.unitHaloMesh,
          material: this.shieldHaloMat,
          worldMatrix: sM,
          castShadow: false,
        });
      }
      if (u.stunned) {
        const stM = this.allocMatrix().makeTranslation(ux, uy + 2.25, uz);
        out.push({
          mesh: this.unitHaloMesh,
          material: this.stunHaloMat,
          worldMatrix: stM,
          castShadow: false,
        });
      }
    }

    // Tower aggro beams & pull tethers are now rendered via Stage2VfxLayer HDR RibbonBatch.
    // Keep unit rendering, rune gem, shockwaves, and crescent slashes intact.

    // Tidal Rune visual telegraph / active orb (terrain-conforming ring).
    const tr = snapshot.tidalRune;
    if (tr.state !== 'cooldown') {
      const ry = -1.4;
      this.submitTerrainRing(
        out,
        tr.x,
        tr.z,
        tr.radius,
        0.26,
        0.16,
        tr.state === 'active' ? this.runeActiveMat : this.runeTelegraphMat,
        tSim * 0.05,
      );
      if (tr.state === 'active') {
        const bob = Math.sin(snapshot.simTimeSec * 2.8) * 0.1;
        const poolPulse = 0.94 + Math.sin(snapshot.simTimeSec * 3.4) * 0.1;
        this.scratchQuat.identity();
        this.scratchScale.set(poolPulse, 1, poolPulse);
        const poolM = this.allocMatrix().compose(
          { x: tr.x, y: ry + 0.07, z: tr.z },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.runeGlowPoolMesh,
          material: this.runeGlowPoolMat,
          worldMatrix: poolM,
          castShadow: false,
        });
        this.scratchQuat.fromAxisAngle(Vector3.UP, snapshot.simTimeSec * 1.4);
        this.scratchScale.set(1.05, 1.05, 1.05);
        const gemM = this.allocMatrix().compose(
          { x: tr.x, y: -0.28 + bob, z: tr.z },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.runeGemMesh,
          material: this.runeOrbMat,
          worldMatrix: gemM,
          castShadow: false,
        });
        this.scratchScale.set(1.48, 1.48, 1.48);
        const shellM = this.allocMatrix().compose(
          { x: tr.x, y: -0.28 + bob, z: tr.z },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.runeGemMesh,
          material: this.runeShellMat,
          worldMatrix: shellM,
          castShadow: false,
        });
        if (tr.captureProgress > 0.02) {
          this.submitTerrainRing(
            out,
            tr.x,
            tr.z,
            Math.max(0.2, tr.radius * tr.captureProgress),
            0.22,
            0.15,
            this.runeTelegraphMat,
            -tSim * 0.1,
          );
        }
      }
    }

    // Active projectiles (velocity-aligned stretched streaks + bright core).
    for (let i = 0; i < snapshot.projectiles.length; i++) {
      const p = snapshot.projectiles[i];
      if (!p) continue;
      const px = p.prevX + (p.x - p.prevX) * alpha;
      const pz = p.prevZ + (p.z - p.prevZ) * alpha;
      const vx = p.x - p.prevX;
      const vz = p.z - p.prevZ;
      const hasVel = Math.hypot(vx, vz) > 1e-3;
      const isSiegeShell = p.kind === 'siege-shell';
      const isStructBolt = p.kind === 'structure-bolt';
      const sc = isSiegeShell
        ? Math.max(0.58, p.radius * 1.45)
        : p.isAutoAttack
          ? Math.max(0.36, p.radius * 1.15)
          : Math.max(0.56, p.radius * 1.7);
      if (hasVel) {
        this.scratchQuat.fromAxisAngle(Vector3.UP, Math.atan2(vx, vz));
        this.scratchScale.set(
          sc * (isSiegeShell ? 1.0 : 0.68),
          sc * (isSiegeShell ? 1.0 : 0.68),
          sc * (isSiegeShell ? 1.25 : isStructBolt ? 2.15 : p.isAutoAttack ? 1.75 : 2.2),
        );
      } else {
        this.scratchQuat.identity();
        this.scratchScale.set(sc, sc * 0.85, sc);
      }
      const pm = this.allocMatrix().compose(
        { x: px, y: p.y, z: pz },
        this.scratchQuat,
        this.scratchScale,
      );
      const mat = isSiegeShell
        ? this.projSiegeMat
        : p.isAutoAttack
          ? isStructBolt
            ? p.team === 'blue'
              ? this.projBlueMat
              : this.projRedMat
            : this.projAutoMat
          : p.damageType === 'true'
            ? this.projTrueMat
            : p.damageType === 'magical'
              ? this.projMagicMat
              : p.team === 'blue'
                ? this.projBlueMat
                : this.projRedMat;
      out.push({ mesh: this.sphereMesh, material: mat, worldMatrix: pm, castShadow: false });
      if (!p.isAutoAttack) {
        this.scratchScale.set(sc * 0.42, sc * 0.42, sc * 0.85);
        const coreM = this.allocMatrix().compose(
          { x: px, y: p.y, z: pz },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.sphereMesh,
          material: this.projCoreMat,
          worldMatrix: coreM,
          castShadow: false,
        });
      }
    }

    // Active delayed AOEs (terrain-conforming faint outer ring + subtle progress veil).
    for (let i = 0; i < snapshot.delayedAoes.length; i++) {
      const a = snapshot.delayedAoes[i];
      if (!a) continue;
      const progress = Math.max(0.05, Math.min(1, 1 - a.remainingSec / Math.max(0.01, a.delaySec)));
      const ringBand = Math.max(0.18, Math.min(0.32, a.radius * 0.045));
      this.submitTerrainRing(
        out,
        a.x,
        a.z,
        Math.max(0.8, a.radius),
        ringBand,
        0.18,
        this.aoeOuterMat,
        tSim * 0.1,
      );
      this.submitTerrainDisc(
        out,
        a.x,
        a.z,
        Math.max(0.15, a.radius * Math.max(0.08, progress)),
        0.14,
        this.aoeFillMat,
        0,
      );
    }

    // Active persistent ground zones (M3 + Enigma Midnight Pulse void zones).
    for (let i = 0; i < snapshot.zones.length; i++) {
      const z = snapshot.zones[i];
      if (!z) continue;
      const mat =
        z.visualStyle === 'void'
          ? this.zoneVoidMat
          : z.isHealZone
            ? this.zoneHealMat
            : this.zoneDamageMat;
      this.submitTerrainRing(out, z.x, z.z, z.radius, 0.2, 0.15, mat, z.id * 0.67 + tSim * 0.06);
      if (z.visualStyle === 'void') {
        const innerR = z.radius * (0.45 + Math.sin(snapshot.simTimeSec * 4.5 + z.id) * 0.12);
        this.submitTerrainRing(
          out,
          z.x,
          z.z,
          innerR,
          Math.max(0.18, innerR * 0.055),
          0.13,
          this.zoneVoidCoreMat,
          -tSim * 0.14,
        );
      }
    }

    // Consume legacy tether slots cleanly (HDR energy chains rendered by Stage2VfxLayer).
    for (let i = 0; i < this.tethers.length; i++) {
      const th = this.tethers[i];
      if (th && th.active) {
        th.elapsed += dt;
        if (th.elapsed >= th.duration) th.active = false;
      }
    }

    // 3D voxel impact sparks & sweeping crescent slash blades.
    this.impactFx.appendSubmissions(out, dt);

    // Transient impact shockwaves.
    for (let i = 0; i < this.shockwaves.length; i++) {
      const w = this.shockwaves[i];
      if (!w || !w.active) continue;
      w.elapsed += dt;
      if (w.elapsed >= w.duration) {
        w.active = false;
        continue;
      }
      const t = w.elapsed / w.duration;
      const r = 0.5 + (w.maxRadius - 0.5) * (1 - (1 - t) * (1 - t));
      const mat =
        w.kind === 'wallSlam'
          ? this.waveWallMat
          : w.kind === 'shieldBreak'
            ? this.waveShieldMat
            : w.kind === 'structure'
              ? this.waveStructMat
              : w.kind === 'meleeSlash'
                ? this.slashMat
                : this.waveAoeMat;
      this.submitTerrainRing(
        out,
        w.x,
        w.z,
        r,
        Math.max(0.16, Math.min(0.45, r * 0.09)),
        0.16,
        mat,
        w.elapsed * 1.4,
      );
    }
  }

  private submitTerrainRing(
    out: RenderSubmissionItem[],
    cx: number,
    cz: number,
    radius: number,
    bandWidth: number,
    baseLift: number,
    material: Material,
    angleOffset = 0,
  ): void {
    const ring = this.terrainRings[this.ringCursor];
    if (!ring) return;
    this.ringCursor++;
    const innerR = Math.max(0.05, radius - bandWidth * RING_RIM_V);
    const outerR = radius + bandWidth * (1 - RING_RIM_V);
    ring.update(cx, cz, innerR, outerR, baseLift, angleOffset);
    out.push({
      mesh: ring.mesh,
      material,
      worldMatrix: this.identity,
      castShadow: false,
    });
  }

  private submitTerrainDisc(
    out: RenderSubmissionItem[],
    cx: number,
    cz: number,
    radius: number,
    baseLift: number,
    material: Material,
    angleOffset = 0,
  ): void {
    const disc = this.terrainDiscs[this.discCursor];
    if (!disc) return;
    this.discCursor++;
    disc.update(cx, cz, radius, baseLift, angleOffset);
    out.push({
      mesh: disc.mesh,
      material,
      worldMatrix: this.identity,
      castShadow: false,
    });
  }

  private spawnTether(fromX: number, fromZ: number, toX: number, toZ: number): void {
    for (let i = 0; i < this.tethers.length; i++) {
      const th = this.tethers[i];
      if (th && !th.active) {
        th.active = true;
        th.fromX = fromX;
        th.fromZ = fromZ;
        th.toX = toX;
        th.toZ = toZ;
        th.elapsed = 0;
        th.duration = 0.24;
        return;
      }
    }
  }

  private spawnShockwave(
    x: number,
    y: number,
    z: number,
    maxRadius: number,
    duration: number,
    kind: Shockwave['kind'],
  ): void {
    for (let i = 0; i < this.shockwaves.length; i++) {
      const w = this.shockwaves[i];
      if (!w) continue;
      if (!w.active) {
        w.active = true;
        w.x = x;
        w.y = y;
        w.z = z;
        w.maxRadius = maxRadius;
        w.elapsed = 0;
        w.duration = duration;
        w.kind = kind;
        return;
      }
    }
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
