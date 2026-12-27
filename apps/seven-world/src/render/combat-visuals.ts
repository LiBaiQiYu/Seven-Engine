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
import type { SimWorldSnapshot } from '../sim/sim-types';
import { buildHeroAvatarMeshes, buildRingMesh } from './graybox-mesh-builder';
import { ImpactFxPool } from './impact-fx';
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

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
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
  private readonly discRingMesh: MeshHandle;
  private readonly unitHaloMesh: MeshHandle;

  private readonly blueMat: Material;
  private readonly redMat: Material;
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
  private readonly hoverRingMat: Material;
  private readonly lockedRingMat: Material;
  private readonly slashMat: Material;
  private readonly tethers: TetherFx[] = [];
  private readonly projCoreMat: Material;
  private lastEventTick = -1;

  private readonly shockwaves: Shockwave[] = [];
  private readonly matPool: Matrix4[] = [];
  private matCursor = 0;
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);

  public constructor(renderer: ForwardRenderer) {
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
    this.discRingMesh = renderer.uploadMesh(buildRingMesh('sw.m1.aoeRing', 0.88, 1.0, 48));
    this.unitHaloMesh = renderer.uploadMesh(buildRingMesh('sw.m1.halo', 0.92, 1.15, 32));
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

    this.blueMat = new Material({
      id: 'sw.mat.m1.blue',
      shadingModel: 'pbr',
      baseColor: colorLin(0x3b82f6),
      roughness: 0.45,
      metallic: 0.12,
      castShadow: true,
      receiveShadow: true,
    });
    this.redMat = new Material({
      id: 'sw.mat.m1.red',
      shadingModel: 'pbr',
      baseColor: colorLin(0xef4444),
      roughness: 0.45,
      metallic: 0.12,
      castShadow: true,
      receiveShadow: true,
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
      baseColor: colorLin(0xc084fc, 0.85),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeFillMat = new Material({
      id: 'sw.mat.m1.aoeFill',
      shadingModel: 'unlit',
      baseColor: colorLin(0xa855f7, 0.42),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeTelegraphMat = new Material({
      id: 'sw.mat.m2.runeTele',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfbbf24, 0.45),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeActiveMat = new Material({
      id: 'sw.mat.m2.runeAct',
      shadingModel: 'unlit',
      baseColor: colorLin(0x22d3ee, 0.52),
      alphaMode: 'blend',
      depthWrite: false,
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
      baseColor: colorLin(0xec4899, 0.55),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.zoneHealMat = new Material({
      id: 'sw.mat.m3.zoneHeal',
      shadingModel: 'unlit',
      baseColor: colorLin(0x2dd4bf, 0.55),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.hoverRingMat = new Material({
      id: 'sw.mat.m3.hoverRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xff3b30, 0.96),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.lockedRingMat = new Material({
      id: 'sw.mat.m3.lockedRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf97316, 0.95),
      alphaMode: 'blend',
      depthWrite: false,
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

  public appendSubmissions(
    out: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot,
    alpha: number,
    dt: number,
    hoveredUnitId: number | null = null,
    lockedUnitId: number | null = null,
  ): void {
    this.matCursor = 0;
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
        } else if (ev.kind === 'runeCaptured') {
          this.spawnShockwave(ev.x, ev.y + 0.2, ev.z, 6.2, 0.65, 'shieldBreak');
        } else if (ev.kind === 'dispel' && ev.removedCount > 0) {
          this.spawnShockwave(ev.x, ev.y + 0.28, ev.z, 2.8, 0.4, 'shieldBreak');
        } else if (ev.kind === 'meleeSlash') {
          this.impactFx.spawnSlash(ev.x, ev.y, ev.z, ev.yaw, ev.radius, ev.team, ev.style);
        } else if (ev.kind === 'pullTether') {
          this.spawnTether(ev.fromX, ev.fromZ, ev.toX, ev.toZ);
        }
      }
    }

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
      const teamMat = u.team === 'blue' ? this.blueMat : this.redMat;

      this.scratchQuat.fromAxisAngle(Vector3.UP, uyaw);
      this.scratchScale.set(sx, 1, sx);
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

    // Tidal Rune visual telegraph / active orb.
    const tr = snapshot.tidalRune;
    if (tr.state !== 'cooldown') {
      const ry = -1.4;
      this.scratchQuat.identity();
      this.scratchScale.set(tr.radius, 1, tr.radius);
      const rm = this.allocMatrix().compose(
        { x: tr.x, y: ry + 0.14, z: tr.z },
        this.scratchQuat,
        this.scratchScale,
      );
      out.push({
        mesh: this.discRingMesh,
        material: tr.state === 'active' ? this.runeActiveMat : this.runeTelegraphMat,
        worldMatrix: rm,
        castShadow: false,
      });
      if (tr.state === 'active') {
        const bob = Math.sin(snapshot.simTimeSec * 2.8) * 0.1;
        const poolPulse = 0.94 + Math.sin(snapshot.simTimeSec * 3.4) * 0.1;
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
          this.scratchQuat.identity();
          this.scratchScale.set(tr.radius * tr.captureProgress, 1, tr.radius * tr.captureProgress);
          const progM = this.allocMatrix().compose(
            { x: tr.x, y: ry + 0.18, z: tr.z },
            this.scratchQuat,
            this.scratchScale,
          );
          out.push({
            mesh: this.discRingMesh,
            material: this.runeTelegraphMat,
            worldMatrix: progM,
            castShadow: false,
          });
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
      const sc = p.isAutoAttack ? Math.max(0.36, p.radius * 1.15) : Math.max(0.56, p.radius * 1.7);
      if (hasVel) {
        this.scratchQuat.fromAxisAngle(Vector3.UP, Math.atan2(vx, vz));
        this.scratchScale.set(sc * 0.68, sc * 0.68, sc * (p.isAutoAttack ? 1.75 : 2.2));
      } else {
        this.scratchQuat.identity();
        this.scratchScale.set(sc, sc * 0.85, sc);
      }
      const pm = this.allocMatrix().compose(
        { x: px, y: p.y, z: pz },
        this.scratchQuat,
        this.scratchScale,
      );
      const mat = p.isAutoAttack
        ? this.projAutoMat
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

    // Active delayed AOEs.
    for (let i = 0; i < snapshot.delayedAoes.length; i++) {
      const a = snapshot.delayedAoes[i];
      if (!a) continue;
      const progress = Math.max(0.05, Math.min(1, 1 - a.remainingSec / Math.max(0.01, a.delaySec)));
      this.scratchQuat.identity();
      this.scratchScale.set(a.radius, 1, a.radius);
      const outerM = this.allocMatrix().compose(
        { x: a.x, y: a.y + 0.12, z: a.z },
        this.scratchQuat,
        this.scratchScale,
      );
      out.push({
        mesh: this.discRingMesh,
        material: this.aoeOuterMat,
        worldMatrix: outerM,
        castShadow: false,
      });
      this.scratchScale.set(a.radius * progress, 1, a.radius * progress);
      const innerM = this.allocMatrix().compose(
        { x: a.x, y: a.y + 0.14, z: a.z },
        this.scratchQuat,
        this.scratchScale,
      );
      out.push({
        mesh: this.discRingMesh,
        material: this.aoeFillMat,
        worldMatrix: innerM,
        castShadow: false,
      });
    }

    // Active persistent ground zones (M3).
    for (let i = 0; i < snapshot.zones.length; i++) {
      const z = snapshot.zones[i];
      if (!z) continue;
      this.scratchQuat.identity();
      this.scratchScale.set(z.radius, 1, z.radius);
      const zm = this.allocMatrix().compose(
        { x: z.x, y: z.y + 0.11, z: z.z },
        this.scratchQuat,
        this.scratchScale,
      );
      out.push({
        mesh: this.discRingMesh,
        material: z.isHealZone ? this.zoneHealMat : this.zoneDamageMat,
        worldMatrix: zm,
        castShadow: false,
      });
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
      this.scratchQuat.identity();
      this.scratchScale.set(r, 1, r);
      const wm = this.allocMatrix().compose(
        { x: w.x, y: w.y, z: w.z },
        this.scratchQuat,
        this.scratchScale,
      );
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
      out.push({ mesh: this.discRingMesh, material: mat, worldMatrix: wm, castShadow: false });
    }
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
