import { createSphereGeometry } from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { buildHeroAvatarMeshes, buildRingMesh } from './graybox-mesh-builder';

interface Shockwave {
  active: boolean;
  x: number;
  y: number;
  z: number;
  maxRadius: number;
  elapsed: number;
  duration: number;
  kind: 'wallSlam' | 'aoe' | 'shieldBreak';
}

const MAX_SHOCKWAVES = 16;

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

/**
 * Pure render adapter for M1 combat units (dummies), projectiles, delayed AOEs,
 * shield/stun halos, and transient impact shockwave rings.
 */
export class CombatVisualsLayer {
  private readonly unitBodyMesh: MeshHandle;
  private readonly unitArrowMesh: MeshHandle;
  private readonly unitRingMesh: MeshHandle;
  private readonly sphereMesh: MeshHandle;
  private readonly discRingMesh: MeshHandle;
  private readonly unitHaloMesh: MeshHandle;

  private readonly blueMat: Material;
  private readonly redMat: Material;
  private readonly arrowMat: Material;
  private readonly shieldHaloMat: Material;
  private readonly stunHaloMat: Material;
  private readonly projBlueMat: Material;
  private readonly projRedMat: Material;
  private readonly projAutoMat: Material;
  private readonly aoeOuterMat: Material;
  private readonly aoeFillMat: Material;
  private readonly waveWallMat: Material;
  private readonly waveAoeMat: Material;
  private readonly waveShieldMat: Material;

  private readonly shockwaves: Shockwave[] = [];
  private readonly matPool: Matrix4[] = [];
  private matCursor = 0;
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);

  public constructor(renderer: ForwardRenderer) {
    const hero = buildHeroAvatarMeshes();
    this.unitBodyMesh = renderer.uploadMesh(hero.body);
    this.unitArrowMesh = renderer.uploadMesh(hero.arrow);
    this.unitRingMesh = renderer.uploadMesh(hero.ring);
    this.sphereMesh = renderer.uploadMesh(
      createSphereGeometry({ radius: 0.45, widthSegments: 14, heightSegments: 10, id: 'sw.m1.proj' }),
    );
    this.discRingMesh = renderer.uploadMesh(buildRingMesh('sw.m1.aoeRing', 0.88, 1.0, 48));
    this.unitHaloMesh = renderer.uploadMesh(buildRingMesh('sw.m1.halo', 0.92, 1.15, 32));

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
    this.arrowMat = new Material({
      id: 'sw.mat.m1.arrow',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf8fafc),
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
    for (let i = 0; i < 64; i++) {
      this.matPool.push(new Matrix4());
    }
  }

  public appendSubmissions(
    out: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot,
    alpha: number,
    dt: number,
  ): void {
    this.matCursor = 0;

    // Trigger transient shockwaves from this tick's combat events.
    for (let i = 0; i < snapshot.combatEvents.length; i++) {
      const ev = snapshot.combatEvents[i];
      if (!ev) continue;
      if (ev.kind === 'wallSlam') {
        this.spawnShockwave(ev.x, ev.y + 0.14, ev.z, 3.6, 0.45, 'wallSlam');
      } else if (ev.kind === 'aoeDetonate') {
        this.spawnShockwave(ev.x, ev.y + 0.12, ev.z, ev.radius + 0.8, 0.42, 'aoe');
      } else if (ev.kind === 'shieldBreak') {
        this.spawnShockwave(ev.x, ev.y + 0.35, ev.z, 2.6, 0.35, 'shieldBreak');
      }
    }

    // Units (dummies rendered fully; player already rendered by ArenaRenderer so only draw halos).
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.alive) continue;
      const ux = u.prevX + (u.x - u.prevX) * alpha;
      const uy = u.prevY + (u.y - u.prevY) * alpha;
      const uz = u.prevZ + (u.z - u.prevZ) * alpha;
      let dyaw = u.yaw - u.prevYaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const uyaw = u.prevYaw + dyaw * alpha;

      if (!u.isPlayer) {
        this.scratchQuat.fromAxisAngle(Vector3.UP, uyaw);
        this.scratchScale.set(1.08, 1.04, 1.08);
        const bodyM = this.allocMatrix().compose({ x: ux, y: uy, z: uz }, this.scratchQuat, this.scratchScale);
        const ringM = this.allocMatrix().makeTranslation(ux, uy + 0.08, uz);
        const mat = u.team === 'blue' ? this.blueMat : this.redMat;
        out.push({ mesh: this.unitBodyMesh, material: mat, worldMatrix: bodyM, castShadow: true });
        out.push({ mesh: this.unitArrowMesh, material: this.arrowMat, worldMatrix: bodyM, castShadow: false });
        out.push({ mesh: this.unitRingMesh, material: mat, worldMatrix: ringM, castShadow: false });
      }

      if (u.shield > 0) {
        const sM = this.allocMatrix().makeTranslation(ux, uy + 0.95, uz);
        out.push({ mesh: this.unitHaloMesh, material: this.shieldHaloMat, worldMatrix: sM, castShadow: false });
      }
      if (u.stunned) {
        const stM = this.allocMatrix().makeTranslation(ux, uy + 2.25, uz);
        out.push({ mesh: this.unitHaloMesh, material: this.stunHaloMat, worldMatrix: stM, castShadow: false });
      }
    }

    // Active projectiles.
    for (let i = 0; i < snapshot.projectiles.length; i++) {
      const p = snapshot.projectiles[i];
      if (!p) continue;
      const px = p.prevX + (p.x - p.prevX) * alpha;
      const pz = p.prevZ + (p.z - p.prevZ) * alpha;
      const sc = Math.max(0.55, p.radius * 1.45);
      this.scratchQuat.identity();
      this.scratchScale.set(sc, sc * 0.85, sc);
      const pm = this.allocMatrix().compose({ x: px, y: p.y, z: pz }, this.scratchQuat, this.scratchScale);
      const mat = p.isAutoAttack ? this.projAutoMat : p.team === 'blue' ? this.projBlueMat : this.projRedMat;
      out.push({ mesh: this.sphereMesh, material: mat, worldMatrix: pm, castShadow: false });
    }

    // Active delayed AOEs (outer target ring + shrinking/growing telegraph ring).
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
      out.push({ mesh: this.discRingMesh, material: this.aoeOuterMat, worldMatrix: outerM, castShadow: false });

      const innerR = a.radius * progress;
      this.scratchScale.set(innerR, 1, innerR);
      const innerM = this.allocMatrix().compose(
        { x: a.x, y: a.y + 0.14, z: a.z },
        this.scratchQuat,
        this.scratchScale,
      );
      out.push({ mesh: this.discRingMesh, material: this.aoeFillMat, worldMatrix: innerM, castShadow: false });
    }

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
      const wm = this.allocMatrix().compose({ x: w.x, y: w.y, z: w.z }, this.scratchQuat, this.scratchScale);
      const mat =
        w.kind === 'wallSlam'
          ? this.waveWallMat
          : w.kind === 'shieldBreak'
            ? this.waveShieldMat
            : this.waveAoeMat;
      out.push({ mesh: this.discRingMesh, material: mat, worldMatrix: wm, castShadow: false });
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
