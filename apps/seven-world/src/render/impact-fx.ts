import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';

export interface UnitImpactReaction {
  readonly hitFlashing: boolean;
  readonly localTiltBack: number;
  readonly localTiltSide: number;
  readonly squashY: number;
  readonly stretchXZ: number;
}

interface UnitFlinchState {
  flashRemaining: number;
  flinchRemaining: number;
  flinchDuration: number;
  hitDirX: number;
  hitDirZ: number;
  intensity: number;
}

export type SlashStyle = 'vanguard' | 'bruiser' | 'assassin' | 'minion' | 'super' | 'ability';

interface SlashArcFx {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
  elapsed: number;
  duration: number;
  team: 'blue' | 'red';
  style: SlashStyle;
  swingSign: number;
  tiltRoll: number;
  pitchTilt: number;
}

const MAX_SLASHES = 24;
const HIT_FLASH_SEC = 0.11;
const HIT_FLINCH_SEC = 0.16;

/**
 * Procedural tapered crescent blade arc mesh (135° sweep on XZ plane, pointing toward +Z).
 * Built purely from `@ure/geometry` primitives with zero external assets.
 */
export function buildCrescentSlashMesh(
  segments = 18,
  arcSpan = Math.PI * 0.84,
  maxThick = 0.4,
  outerR = 1.0,
): Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const startAngle = -arcSpan * 0.5;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = startAngle + arcSpan * t;
    const taper = Math.sin(t * Math.PI);
    const innerR = outerR - maxThick * (0.1 + 0.9 * taper);
    const sa = Math.sin(angle);
    const ca = Math.cos(angle);
    const yLift = taper * 0.085;
    const outerLift = taper * 0.025;

    pos.push(sa * innerR, yLift, ca * innerR);
    pos.push(sa * outerR, outerLift, ca * outerR);
    nor.push(0, 1, 0, 0, 1, 0);
    uv.push(t, 0, t, 1);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }

  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  return new Mesh('sw.fx.crescentSlash', 'sw.fx.crescentSlash', [
    new MeshPrimitive({
      id: 'sw.fx.crescentSlash:0',
      vertices,
      indices: createIndexArray(idx, (segments + 1) * 2),
    }),
  ]);
}

/**
 * Zero-GC pooled 3D combat impact FX manager:
 * - Unit hit-flash + directional flinch tilt + squash/stretch spring
 * - Sweeping role-colored crescent slash wakes for hero/super/ability melee strikes
 * (Burst sparks, blazing blade cores & minion arcs are rendered by Stage2VfxLayer GPU batches.)
 */
export class ImpactFxPool {
  private readonly slashMesh: MeshHandle;
  private readonly slashVanguardMat: Material;
  private readonly slashBruiserMat: Material;
  private readonly slashAssassinMat: Material;
  private readonly slashSuperMat: Material;
  private readonly slashMinionBlueMat: Material;
  private readonly slashMinionRedMat: Material;

  private readonly slashes: SlashArcFx[] = [];
  private readonly slashMats: Matrix4[] = [];
  private readonly flinches = new Map<number, UnitFlinchState>();
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);
  private slashCounter = 0;

  public constructor(renderer: ForwardRenderer) {
    this.slashMesh = renderer.uploadMesh(buildCrescentSlashMesh(18, Math.PI * 0.86, 0.42, 1.0));

    this.slashVanguardMat = new Material({
      id: 'sw.fx.mat.slashVanguard',
      shadingModel: 'unlit',
      baseColor: { r: 0.16, g: 0.68, b: 1.18, a: 0.48 },
      alphaMode: 'blend',
      blendMode: 'additive',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.slashBruiserMat = new Material({
      id: 'sw.fx.mat.slashBruiser',
      shadingModel: 'unlit',
      baseColor: { r: 1.18, g: 0.36, b: 0.08, a: 0.5 },
      alphaMode: 'blend',
      blendMode: 'additive',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.slashAssassinMat = new Material({
      id: 'sw.fx.mat.slashAssassin',
      shadingModel: 'unlit',
      baseColor: { r: 1.16, g: 0.15, b: 0.58, a: 0.52 },
      alphaMode: 'blend',
      blendMode: 'additive',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.slashSuperMat = new Material({
      id: 'sw.fx.mat.slashSuper',
      shadingModel: 'unlit',
      baseColor: { r: 1.12, g: 0.78, b: 0.14, a: 0.48 },
      alphaMode: 'blend',
      blendMode: 'additive',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.slashMinionBlueMat = new Material({
      id: 'sw.fx.mat.slashMinionBlue',
      shadingModel: 'unlit',
      baseColor: { r: 0.28, g: 0.58, b: 0.96, a: 0.42 },
      alphaMode: 'blend',
      blendMode: 'additive',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.slashMinionRedMat = new Material({
      id: 'sw.fx.mat.slashMinionRed',
      shadingModel: 'unlit',
      baseColor: { r: 0.96, g: 0.3, b: 0.32, a: 0.42 },
      alphaMode: 'blend',
      blendMode: 'additive',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });

    for (let i = 0; i < MAX_SLASHES; i++) {
      this.slashes.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        radius: 2.2,
        elapsed: 0,
        duration: 0.19,
        team: 'blue',
        style: 'vanguard',
        swingSign: 1,
        tiltRoll: 0,
        pitchTilt: 0,
      });
      this.slashMats.push(new Matrix4());
    }
  }

  public tick(dt: number): void {
    for (const [uid, st] of this.flinches) {
      st.flashRemaining = Math.max(0, st.flashRemaining - dt);
      st.flinchRemaining = Math.max(0, st.flinchRemaining - dt);
      if (st.flashRemaining <= 0 && st.flinchRemaining <= 0) {
        this.flinches.delete(uid);
      }
    }
  }

  public triggerHit(targetId: number, hitDirX: number, hitDirZ: number, amount: number): void {
    const len = Math.hypot(hitDirX, hitDirZ);
    const nx = len > 1e-3 ? hitDirX / len : 0;
    const nz = len > 1e-3 ? hitDirZ / len : 1;
    const isHeavy = amount >= 135;
    const st = this.flinches.get(targetId);
    if (st) {
      st.flashRemaining = HIT_FLASH_SEC;
      st.flinchRemaining = HIT_FLINCH_SEC;
      st.flinchDuration = HIT_FLINCH_SEC;
      st.hitDirX = nx;
      st.hitDirZ = nz;
      st.intensity = isHeavy ? 1.35 : 1.0;
    } else {
      this.flinches.set(targetId, {
        flashRemaining: HIT_FLASH_SEC,
        flinchRemaining: HIT_FLINCH_SEC,
        flinchDuration: HIT_FLINCH_SEC,
        hitDirX: nx,
        hitDirZ: nz,
        intensity: isHeavy ? 1.35 : 1.0,
      });
    }
  }

  public spawnSlash(
    x: number,
    y: number,
    z: number,
    yaw: number,
    radius: number,
    team: 'blue' | 'red',
    style: SlashStyle = 'minion',
  ): void {
    // Minion swings are rendered exclusively by Stage2VfxLayer's curved HDR RibbonBatch (0 extra draws).
    if (style === 'minion') return;
    this.slashCounter++;
    const sign = this.slashCounter % 2 === 0 ? 1 : -1;
    if (style === 'assassin') {
      this.allocSlash(
        x,
        y + 0.08,
        z,
        yaw,
        Math.max(1.95, radius),
        team,
        style,
        1,
        0.48,
        0.08,
        0.16,
      );
      this.allocSlash(
        x,
        y - 0.04,
        z,
        yaw,
        Math.max(1.95, radius),
        team,
        style,
        -1,
        -0.48,
        -0.06,
        0.16,
      );
      return;
    }
    if (style === 'vanguard') {
      this.allocSlash(
        x,
        y,
        z,
        yaw,
        Math.max(2.15, radius),
        team,
        style,
        sign,
        0.34 * sign,
        0.14,
        0.21,
      );
      return;
    }
    if (style === 'bruiser' || style === 'ability') {
      this.allocSlash(
        x,
        y,
        z,
        yaw,
        Math.max(2.25, radius),
        team,
        style,
        sign,
        0.22 * sign,
        0.04,
        0.22,
      );
      return;
    }
    this.allocSlash(
      x,
      y,
      z,
      yaw,
      Math.max(1.9, radius),
      team,
      'super',
      sign,
      0.26 * sign,
      0.06,
      0.18,
    );
  }

  private allocSlash(
    x: number,
    y: number,
    z: number,
    yaw: number,
    radius: number,
    team: 'blue' | 'red',
    style: SlashStyle,
    swingSign: number,
    tiltRoll: number,
    pitchTilt: number,
    duration: number,
  ): void {
    for (let i = 0; i < this.slashes.length; i++) {
      const sl = this.slashes[i];
      if (!sl || sl.active) continue;
      sl.active = true;
      sl.x = x;
      sl.y = y;
      sl.z = z;
      sl.yaw = yaw;
      sl.radius = radius;
      sl.elapsed = 0;
      sl.duration = duration;
      sl.team = team;
      sl.style = style;
      sl.swingSign = swingSign;
      sl.tiltRoll = tiltRoll;
      sl.pitchTilt = pitchTilt;
      return;
    }
  }

  public getUnitReaction(unitId: number, unitYaw: number): UnitImpactReaction | undefined {
    const st = this.flinches.get(unitId);
    if (!st) return undefined;
    const t = st.flinchDuration > 0 ? st.flinchRemaining / st.flinchDuration : 0;
    const ease = t * t;
    const fwdX = Math.sin(unitYaw);
    const fwdZ = Math.cos(unitYaw);
    const rightX = Math.cos(unitYaw);
    const rightZ = -Math.sin(unitYaw);
    const along = st.hitDirX * fwdX + st.hitDirZ * fwdZ;
    const side = st.hitDirX * rightX + st.hitDirZ * rightZ;
    return {
      hitFlashing: st.flashRemaining > 0,
      localTiltBack: -along * 0.24 * st.intensity * ease,
      localTiltSide: side * 0.18 * st.intensity * ease,
      squashY: 1 - 0.1 * st.intensity * ease,
      stretchXZ: 1 + 0.14 * st.intensity * ease,
    };
  }

  public getPrewarmItems(identity: Matrix4): RenderSubmissionItem[] {
    return [
      {
        mesh: this.slashMesh,
        material: this.slashVanguardMat,
        worldMatrix: identity,
        castShadow: false,
      },
    ];
  }

  public appendSubmissions(out: RenderSubmissionItem[], dt: number): void {
    // Advance and render single-layer sweeping crescent slash wakes for heroes/super/abilities.
    for (let i = 0; i < this.slashes.length; i++) {
      const sl = this.slashes[i];
      const mat4 = this.slashMats[i];
      if (!sl || !sl.active || !mat4) continue;
      sl.elapsed += dt;
      if (sl.elapsed >= sl.duration) {
        sl.active = false;
        continue;
      }
      const t = sl.elapsed / sl.duration;
      const easeOut = 1 - (1 - t) * (1 - t);
      const env = Math.sin(t * Math.PI);
      const sweepYaw = sl.yaw + sl.swingSign * (-0.58 + easeOut * 1.24);
      const rad = sl.radius * (0.68 + easeOut * 0.5) * (0.45 + 0.55 * env);
      const thickness = Math.max(0.01, env * (1 - t * 0.35));
      this.scratchQuat.fromEuler(sl.pitchTilt, sweepYaw, sl.tiltRoll);
      this.scratchScale.set(rad, thickness, rad);
      mat4.compose({ x: sl.x, y: sl.y, z: sl.z }, this.scratchQuat, this.scratchScale);
      const slashMat =
        sl.style === 'vanguard'
          ? this.slashVanguardMat
          : sl.style === 'bruiser'
            ? this.slashBruiserMat
            : sl.style === 'assassin'
              ? this.slashAssassinMat
              : sl.style === 'super'
                ? this.slashSuperMat
                : sl.style === 'ability'
                  ? sl.team === 'blue'
                    ? this.slashVanguardMat
                    : this.slashBruiserMat
                  : sl.team === 'blue'
                    ? this.slashMinionBlueMat
                    : this.slashMinionRedMat;
      out.push({
        mesh: this.slashMesh,
        material: slashMat,
        worldMatrix: mat4,
        castShadow: false,
      });
    }
  }
}
