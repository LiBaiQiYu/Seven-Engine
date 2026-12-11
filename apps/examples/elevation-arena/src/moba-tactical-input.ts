import { createConeGeometry } from '@ure/geometry';
import { type ColorLike, Quaternion, type Vec3Like, Vector3, clamp } from '@ure/math';
import { ParticleEmitter, type ParticleSystem } from '@ure/particles';
import {
  type DecalDesc,
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import type { ArenaMapData } from './arena-map';

export type TargetedSkillId =
  'orb' | 'ward' | 'blackhole' | 'heatwave' | 'ice' | 'lightning' | 'nova';

export interface TargetedSkillSpec {
  readonly id: TargetedSkillId;
  readonly keyLabel: string;
  readonly name: string;
  readonly buttonId: string;
  readonly kind: 'line' | 'aoe' | 'ward';
  readonly range: number;
  readonly radius: number;
  readonly innerRadius?: number | undefined;
  readonly width?: number | undefined;
  readonly visionPreviewRadius?: number | undefined;
  readonly color: ColorLike;
}

export const TARGETED_SKILLS: Readonly<Record<TargetedSkillId, TargetedSkillSpec>> = {
  orb: {
    id: 'orb',
    keyLabel: 'Q',
    name: '冲击球',
    buttonId: 'btn-orb',
    kind: 'line',
    range: 10.5,
    radius: 0.75,
    width: 1.2,
    color: { r: 0.24, g: 0.82, b: 1.0, a: 1 },
  },
  ward: {
    id: 'ward',
    keyLabel: 'E',
    name: '侦查守卫',
    buttonId: 'btn-ward',
    kind: 'ward',
    range: 7.5,
    radius: 1.25,
    visionPreviewRadius: 9.8,
    color: { r: 1.0, g: 0.78, b: 0.24, a: 1 },
  },
  blackhole: {
    id: 'blackhole',
    keyLabel: 'R',
    name: '引力黑洞',
    buttonId: 'btn-blackhole',
    kind: 'aoe',
    range: 9.5,
    radius: 4.5,
    innerRadius: 2.35,
    color: { r: 0.68, g: 0.36, b: 1.0, a: 1 },
  },
  heatwave: {
    id: 'heatwave',
    keyLabel: 'H',
    name: '烈焰爆发',
    buttonId: 'btn-heatwave',
    kind: 'aoe',
    range: 9.0,
    radius: 2.55,
    color: { r: 1.0, g: 0.48, b: 0.14, a: 1 },
  },
  ice: {
    id: 'ice',
    keyLabel: 'C',
    name: '极寒冰爆',
    buttonId: 'btn-ice',
    kind: 'aoe',
    range: 9.5,
    radius: 2.6,
    color: { r: 0.42, g: 0.88, b: 1.0, a: 1 },
  },
  lightning: {
    id: 'lightning',
    keyLabel: 'V',
    name: '天雷链电',
    buttonId: 'btn-lightning',
    kind: 'line',
    range: 11.5,
    radius: 1.35,
    width: 1.38,
    color: { r: 0.56, g: 0.88, b: 1.0, a: 1 },
  },
  nova: {
    id: 'nova',
    keyLabel: 'N',
    name: '秘法新星',
    buttonId: 'btn-nova',
    kind: 'aoe',
    range: 9.5,
    radius: 4.1,
    color: { r: 0.22, g: 0.92, b: 0.76, a: 1 },
  },
};

interface ClickFeedbackDecal {
  readonly id: string;
  readonly pattern: 'move-click' | 'impact-ring';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly baseSize: number;
  readonly endSize: number;
  readonly color: ColorLike;
  readonly emissiveIntensity: number;
  readonly lifetime: number;
  age: number;
}

const MOVE_EMERALD: ColorLike = { r: 0.16, g: 0.98, b: 0.52, a: 1 };
const HERO_RING_COLOR: ColorLike = { r: 0.26, g: 0.88, b: 0.98, a: 0.06 };
const ENEMY_SELECT_COLOR: ColorLike = { r: 1.0, g: 0.24, b: 0.34, a: 0.1 };
const ENEMY_HOVER_COLOR: ColorLike = { r: 1.0, g: 0.42, b: 0.46, a: 0.05 };
const RANGE_RING_COLOR: ColorLike = { r: 0.52, g: 0.88, b: 1.0, a: 0.02 };

/**
 * Dota 2 / League of Legends style MOBA tactical targeting & ground feedback controller:
 * - Normal-cast skill arming (`Q / E / R / H / C / V / N` or action-bar click -> Left-Click casts at cursor)
 * - Right-click exclusive movement feedback: full-res SDF converging emerald double-chevrons +
 *   3D dropping emerald chevron beacon + micro-sparks
 * - Left-click unit selection rings (crimson enemy ring + subtle cyan-gold hero ring)
 * - Depth-projected ground aiming indicators draped seamlessly over slopes & high-ground stairs
 */
export class MobaTacticalController {
  public armedSkill: TargetedSkillId | null = null;
  public selectedEnemyName: string | null = null;

  private readonly map: ArenaMapData;
  private readonly moveBeaconNode: SceneNode;
  private readonly moveSparkEmitter: ParticleEmitter;

  private readonly feedbackDecals: ClickFeedbackDecal[] = [];
  private readonly mergedDecals: DecalDesc[] = [];
  private readonly lineRotQuat = new Quaternion();
  private readonly beaconFlipQuat = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI);
  private readonly beaconSpinQuat = new Quaternion();

  private cursorX = 0;
  private cursorY = 0;
  private cursorZ = 0;
  private cursorValid = false;

  private beaconAge = 99;
  private beaconDuration = 0.42;
  private beaconX = 0;
  private beaconY = 0;
  private beaconZ = 0;
  private beaconScale = 1;

  private feedbackCounter = 0;
  private elapsed = 0;

  public constructor(
    scene: Scene,
    renderer: ForwardRenderer,
    particles: ParticleSystem,
    map: ArenaMapData,
    materials: Map<string, Material>,
  ) {
    this.map = map;

    // Sleek 3D inverted emerald chevron marker dropping swiftly onto the right-click ground point
    const coneMesh = createConeGeometry({
      radius: 0.19,
      height: 0.46,
      radialSegments: 4,
      id: 'arena:move-click-beacon',
    });
    renderer.uploadMesh(coneMesh);
    const beaconMat = new Material({
      id: 'mat:arena-move-beacon',
      shadingModel: 'unlit',
      baseColor: { r: 0.24, g: 1.0, b: 0.58, a: 0.92 },
      emissiveColor: { r: 0.16, g: 0.98, b: 0.54, a: 1 },
      alphaMode: 'blend',
      castShadow: false,
      receiveShadow: false,
    });
    materials.set(beaconMat.id, beaconMat);
    this.moveBeaconNode = scene.createNode({
      id: 'arena-move-click-beacon',
      name: 'MoveClickBeacon',
      visible: false,
      renderable: {
        meshId: coneMesh.id,
        materialId: beaconMat.id,
        localBounds: coneMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });

    this.moveSparkEmitter = new ParticleEmitter({
      id: 'arena:move-click-sparks',
      maxParticles: 64,
      emissionRate: 0,
      minLifetime: 0.22,
      maxLifetime: 0.44,
      minSpeed: 1.0,
      maxSpeed: 2.5,
      velocityDirection: { x: 0, y: 1, z: 0 },
      velocitySpread: 0.72,
      acceleration: { x: 0, y: -5.5, z: 0 },
      drag: 1.6,
      minSize: 0.08,
      maxSize: 0.16,
      shape: { kind: 'sphere', radius: 0.18 },
      blendMode: 'additive',
      shadingMode: 'spark',
      colorOverLifetime: [
        { time: 0, color: { r: 0.55, g: 1.0, b: 0.76, a: 1 } },
        { time: 0.55, color: { r: 0.14, g: 0.95, b: 0.48, a: 0.78 } },
        { time: 1, color: { r: 0.04, g: 0.52, b: 0.28, a: 0 } },
      ],
    });
    particles.addEmitter(this.moveSparkEmitter);
  }

  public setCursorWorld(x: number, y: number, z: number): void {
    this.cursorX = x;
    this.cursorY = y;
    this.cursorZ = z;
    this.cursorValid = true;
  }

  public clearCursorWorld(): void {
    this.cursorValid = false;
  }

  public getCursorWorld(): {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly valid: boolean;
  } {
    return {
      x: this.cursorX,
      y: this.cursorY,
      z: this.cursorZ,
      valid: this.cursorValid,
    };
  }

  /** Compute a skill's clamped cast destination & facing yaw from hero to desired cursor point. */
  public resolveCastTarget(
    skillId: TargetedSkillId,
    heroPos: Vec3Like,
    targetX: number,
    targetZ: number,
  ): { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number } {
    const spec = TARGETED_SKILLS[skillId];
    const dx = targetX - heroPos.x;
    const dz = targetZ - heroPos.z;
    const dist = Math.hypot(dx, dz);
    const yaw = dist > 1e-4 ? Math.atan2(dx, dz) : 0;
    const maxR = spec.range;
    const scale = dist > maxR && dist > 1e-4 ? maxR / dist : 1;
    const lim = this.map.worldSize * 0.5 - 1.6;
    const cx = clamp(heroPos.x + dx * scale, -lim, lim);
    const cz = clamp(heroPos.z + dz * scale, -lim, lim);
    const cy = this.map.heightmap.getHeightAt(cx, cz);
    return { x: cx, y: cy, z: cz, yaw };
  }

  /** Trigger Dota 2 / LoL right-click ground move animation (converging chevrons + 3D dropping arrow). */
  public triggerMoveClick(x: number, y: number, z: number, compact = false): void {
    const size = compact ? 1.15 : 1.78;
    const lifetime = compact ? 0.34 : 0.56;
    this.feedbackDecals.push({
      id: `moba:move-${++this.feedbackCounter}`,
      pattern: 'move-click',
      x,
      y,
      z,
      baseSize: size,
      endSize: size,
      color: MOVE_EMERALD,
      emissiveIntensity: compact ? 1.25 : 1.65,
      lifetime,
      age: 0,
    });
    if (this.feedbackDecals.length > 8) this.feedbackDecals.shift();

    if (!compact) {
      this.beaconAge = 0;
      this.beaconDuration = 0.42;
      this.beaconX = x;
      this.beaconY = y;
      this.beaconZ = z;
      this.beaconScale = 1;
      this.moveBeaconNode.setVisible(true);

      this.moveSparkEmitter.position.set(x, y + 0.08, z);
      this.moveSparkEmitter.burst(7);
    }
  }

  /** Trigger crisp skill-colored confirmation pulse on left-click cast. */
  public triggerCastClick(x: number, y: number, z: number, skillId: TargetedSkillId): void {
    const spec = TARGETED_SKILLS[skillId];
    this.feedbackDecals.push({
      id: `moba:cast-${++this.feedbackCounter}`,
      pattern: 'impact-ring',
      x,
      y,
      z,
      baseSize: 0.9,
      endSize: Math.min(3.4, Math.max(1.8, spec.radius * 0.95)),
      color: spec.color,
      emissiveIntensity: 2.5,
      lifetime: 0.4,
      age: 0,
    });
    if (this.feedbackDecals.length > 8) this.feedbackDecals.shift();
  }

  public update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.elapsed += safeDt;

    for (let i = this.feedbackDecals.length - 1; i >= 0; i--) {
      const d = this.feedbackDecals[i];
      if (!d) continue;
      d.age += safeDt;
      if (d.age >= d.lifetime) {
        this.feedbackDecals.splice(i, 1);
      }
    }

    if (this.beaconAge < this.beaconDuration) {
      this.beaconAge += safeDt;
      const t = clamp(this.beaconAge / this.beaconDuration, 0, 1);
      const dropEase = 1 - Math.pow(1 - Math.min(1, t * 2.1), 3);
      const shrink = 1 - clamp((t - 0.55) / 0.45, 0, 1);
      const yOff = 0.72 * (1 - dropEase) + 0.18 * shrink;
      const sx = this.beaconScale * (0.65 + 0.35 * dropEase) * shrink;
      const sy = this.beaconScale * (1.15 - 0.25 * dropEase) * shrink;
      this.moveBeaconNode.transform.setPosition(this.beaconX, this.beaconY + yOff, this.beaconZ);
      // Point cone apex cleanly downward into the clicked terrain spot + subtle crisp spin
      this.beaconSpinQuat.fromAxisAngle(Vector3.UP, t * Math.PI * 0.85);
      this.moveBeaconNode.transform.rotation.multiplyQuaternions(
        this.beaconSpinQuat,
        this.beaconFlipQuat,
      );
      this.moveBeaconNode.transform.setScale(sx, sy, sx);
      this.moveBeaconNode.transform.markDirty();
      if (t >= 1) {
        this.moveBeaconNode.setVisible(false);
      }
    }
  }

  public appendBillboardBatches(out: InstancedBillboardBatch[]): void {
    if (this.moveSparkEmitter.activeCount > 0) {
      out.push({
        id: 'arena:move-click-sparks-batch',
        instanceData: this.moveSparkEmitter.getActiveInstanceSlice(),
        instanceCount: this.moveSparkEmitter.activeCount,
        velocityData: this.moveSparkEmitter.getActiveVelocitySlice(),
        blendMode: 'additive',
        shadingMode: 'spark',
        stretchFactor: 0.2,
        time: this.elapsed,
        softFadeDistance: 0.3,
      });
    }
  }

  /** Merge existing scene decals with MOBA tactical ground indicators (zero per-frame array alloc). */
  public buildDecalList(
    baseDecals: readonly DecalDesc[],
    heroPos: Vec3Like,
    selectedEnemy: Vec3Like | null,
    hoveredEnemy: Vec3Like | null,
  ): readonly DecalDesc[] {
    const out = this.mergedDecals;
    out.length = 0;
    for (let i = 0; i < baseDecals.length; i++) {
      const d = baseDecals[i];
      if (d) out.push(d);
    }

    // 1. Subtle persistent Hero tactical ring
    out.push({
      id: 'moba:hero-feet-ring',
      position: { x: heroPos.x, y: heroPos.y + 0.04, z: heroPos.z },
      size: { x: 1.52, y: 1.8, z: 1.52 },
      pattern: 'target-ring',
      color: HERO_RING_COLOR,
      emissiveColor: { r: 0.24, g: 0.88, b: 1.0, a: 1 },
      emissiveIntensity: 1.35,
      opacity: 0.62,
      angleFade: 0.14,
      phase: this.elapsed * 0.45,
      layerOrder: 18,
    });

    // 2. Enemy hover & left-click selection ground rings
    if (
      hoveredEnemy &&
      (!selectedEnemy ||
        Math.hypot(hoveredEnemy.x - selectedEnemy.x, hoveredEnemy.z - selectedEnemy.z) > 0.2)
    ) {
      out.push({
        id: 'moba:enemy-hover-ring',
        position: { x: hoveredEnemy.x, y: hoveredEnemy.y + 0.04, z: hoveredEnemy.z },
        size: { x: 1.68, y: 1.8, z: 1.68 },
        pattern: 'target-ring',
        color: ENEMY_HOVER_COLOR,
        emissiveColor: { r: 1.0, g: 0.36, b: 0.42, a: 1 },
        emissiveIntensity: 1.55,
        opacity: 0.68,
        angleFade: 0.14,
        phase: -this.elapsed * 0.9,
        layerOrder: 19,
      });
    }
    if (selectedEnemy) {
      out.push({
        id: 'moba:enemy-select-ring',
        position: { x: selectedEnemy.x, y: selectedEnemy.y + 0.04, z: selectedEnemy.z },
        size: { x: 1.82, y: 2.0, z: 1.82 },
        pattern: 'target-ring',
        color: ENEMY_SELECT_COLOR,
        emissiveColor: { r: 1.0, g: 0.2, b: 0.32, a: 1 },
        emissiveIntensity: 2.15,
        opacity: 0.92,
        angleFade: 0.14,
        phase: -this.elapsed * 1.45,
        layerOrder: 20,
      });
    }

    // 3. Animated right-click converging chevrons & left-click cast confirmation rings
    for (let i = 0; i < this.feedbackDecals.length; i++) {
      const fd = this.feedbackDecals[i];
      if (!fd) continue;
      const t = clamp(fd.age / Math.max(0.05, fd.lifetime), 0, 1);
      const ease = 1 - Math.pow(1 - t, 2.5);
      const sz = fd.baseSize + (fd.endSize - fd.baseSize) * ease;
      out.push({
        id: fd.id,
        position: { x: fd.x, y: fd.y + 0.06, z: fd.z },
        size: { x: sz, y: 2.6, z: sz },
        pattern: fd.pattern,
        color: fd.color,
        emissiveColor: fd.color,
        emissiveIntensity: fd.emissiveIntensity,
        opacity: fd.pattern === 'move-click' ? 0.96 : 0.88 * (1 - t),
        angleFade: 0.12,
        phase: t,
        layerOrder: 22,
      });
    }

    // 4. Live MOBA Skill Aiming Ground Indicators (vertical span [-0.15, 2.95] covers river→high-ground while staying below tree canopies)
    const groundSpanCenterY = 1.4;
    const groundSpanHeight = 3.1;
    if (this.armedSkill) {
      const spec = TARGETED_SKILLS[this.armedSkill];
      const rangeDiam = spec.range * 2;
      out.push({
        id: 'moba:aim-range-ring',
        position: { x: heroPos.x, y: groundSpanCenterY, z: heroPos.z },
        size: { x: rangeDiam, y: groundSpanHeight, z: rangeDiam },
        pattern: 'target-ring',
        color: RANGE_RING_COLOR,
        emissiveColor: spec.color,
        emissiveIntensity: 0.62,
        opacity: 0.44,
        angleFade: 0.12,
        phase: this.elapsed * 0.35,
        layerOrder: 21,
      });

      if (this.cursorValid) {
        const resolved = this.resolveCastTarget(
          this.armedSkill,
          heroPos,
          this.cursorX,
          this.cursorZ,
        );
        if (spec.kind === 'line') {
          const len = spec.range;
          const midX = heroPos.x + Math.sin(resolved.yaw) * (len * 0.5 + 0.35);
          const midZ = heroPos.z + Math.cos(resolved.yaw) * (len * 0.5 + 0.35);
          this.lineRotQuat.fromAxisAngle(Vector3.UP, resolved.yaw);
          out.push({
            id: 'moba:aim-skillshot-line',
            position: { x: midX, y: groundSpanCenterY, z: midZ },
            rotation: this.lineRotQuat,
            size: { x: spec.width ?? 1.25, y: groundSpanHeight, z: len },
            pattern: 'skillshot-line',
            color: spec.color,
            emissiveColor: spec.color,
            emissiveIntensity: 1.05,
            opacity: 0.82,
            angleFade: 0.12,
            phase: this.elapsed,
            layerOrder: 23,
          });
        } else {
          // AoE or Ward ground reticle
          const diam = spec.radius * 2;
          out.push({
            id: 'moba:aim-aoe-reticle',
            position: { x: resolved.x, y: groundSpanCenterY, z: resolved.z },
            size: { x: diam, y: groundSpanHeight, z: diam },
            pattern: 'target-ring',
            color: { r: spec.color.r, g: spec.color.g, b: spec.color.b, a: 0.15 },
            emissiveColor: spec.color,
            emissiveIntensity: 1.15,
            opacity: 0.84,
            angleFade: 0.12,
            phase: this.elapsed * 1.25,
            layerOrder: 23,
          });
          if (spec.innerRadius) {
            const innerDiam = spec.innerRadius * 2;
            out.push({
              id: 'moba:aim-aoe-core',
              position: { x: resolved.x, y: groundSpanCenterY, z: resolved.z },
              size: { x: innerDiam, y: groundSpanHeight, z: innerDiam },
              pattern: 'target-ring',
              color: { r: 0.92, g: 0.48, b: 1.0, a: 0.18 },
              emissiveColor: { r: 0.95, g: 0.55, b: 1.0, a: 1 },
              emissiveIntensity: 1.25,
              opacity: 0.78,
              angleFade: 0.12,
              phase: -this.elapsed * 1.8,
              layerOrder: 24,
            });
          }
          if (spec.visionPreviewRadius) {
            const visDiam = spec.visionPreviewRadius * 2;
            out.push({
              id: 'moba:aim-ward-vision-preview',
              position: { x: resolved.x, y: groundSpanCenterY, z: resolved.z },
              size: { x: visDiam, y: groundSpanHeight, z: visDiam },
              pattern: 'target-ring',
              color: { r: spec.color.r, g: spec.color.g, b: spec.color.b, a: 0.02 },
              emissiveColor: spec.color,
              emissiveIntensity: 0.58,
              opacity: 0.36,
              angleFade: 0.12,
              phase: this.elapsed * 0.25,
              layerOrder: 20,
            });
          }
        }
      }
    }

    return out;
  }
}
