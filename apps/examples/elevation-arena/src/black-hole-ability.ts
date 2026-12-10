import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { Vector3, clamp } from '@ure/math';
import { ParticleEmitter, type ParticleSystem } from '@ure/particles';
import {
  type IPhysicsWorld,
  RigidBody,
  SingularityField,
  createBoxShape,
  createSphereShape,
} from '@ure/physics';
import {
  type ForwardRenderer,
  Material,
  type PointLightData,
  createDissolveParams,
  createPointLight,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import type { ArenaMapData } from './arena-map';

interface DebrisEntry {
  readonly body: RigidBody;
  readonly node: SceneNode;
  ttl: number;
}

export interface BlackHolePullSample {
  /** Horizontal gravitational pull velocity `(vx, vz)` in m/s (grows sharply as distance shrinks). */
  readonly pullX: number;
  readonly pullZ: number;
  /** `true` inside the inner capture radius: unit is completely bound by gravity and cannot move. */
  readonly immobilized: boolean;
  /** Normalized gravitational intensity `[0, 1]`. */
  readonly intensity: number;
}

/**
 * Application-layer Gravitational Black Hole showcase combining:
 * 1. `@ure/physics` `SingularityField` (softened orbital gravity capturing rigid bodies)
 * 2. `@ure/particles` `ParticleEmitter.externalForceFn` (accretion sparks spiraling inward)
 * 3. `@ure/renderer-core` `shadingModel: 'distortion'` (`DistortionRenderPass` optical lensing + HDR Einstein ring)
 */
export class BlackHoleController {
  public readonly field: SingularityField;
  public readonly accretionEmitter: ParticleEmitter;
  /** Outer radius (m) where nearby characters feel inverse-distance gravitational pull. */
  public readonly outerPullRadius = 9.0;
  /** Inner control radius (m) where gravity completely immobilizes characters until collapse. */
  public readonly controlRadius = 2.6;

  private readonly scene: Scene;
  private readonly physics: IPhysicsWorld;
  private readonly map: ArenaMapData;

  private readonly lensNode: SceneNode;
  private readonly lensMat: Material;
  private readonly debrisMat: Material;
  private readonly light: PointLightData;
  private readonly debris: DebrisEntry[] = [];
  private readonly scratchPos = new Vector3();
  private readonly scratchVel = new Vector3();

  private activeRemaining = 0;
  private activeDuration = 7.0;
  private elapsedPhase = 0;
  private debrisCounter = 0;

  public constructor(
    scene: Scene,
    physics: IPhysicsWorld,
    renderer: ForwardRenderer,
    particles: ParticleSystem,
    map: ArenaMapData,
    materials: Map<string, Material>,
  ) {
    this.scene = scene;
    this.physics = physics;
    this.map = map;

    this.field = new SingularityField({
      id: 'arena:black-hole-singularity',
      center: { x: 0, y: 2.05, z: 0 },
      axis: Vector3.UP,
      radius: 10.8,
      coreRadius: 1.05,
      pullStrength: 54,
      swirlStrength: 34,
      equatorialPull: 26,
      damping: 2.3,
      falloffExponent: 1.32,
      maxAcceleration: 78,
    });
    this.field.enabled = false;
    physics.addForceField(this.field);

    // Enlarged 3D General-Relativistic Gravitational Lensing Proxy Sphere (radius 5.4m -> 10.8m distortion envelope!)
    const lensMesh = createSphereGeometry({
      radius: 5.4,
      widthSegments: 48,
      heightSegments: 32,
      id: 'arena:blackhole-lens',
    });
    renderer.uploadMesh(lensMesh);
    this.lensMat = new Material({
      id: 'mat:arena-blackhole-lens',
      shadingModel: 'distortion',
      cullMode: 'back',
      distortionStrength: 2.25,
      distortionSwirl: 3.4,
      distortionHorizonRadius: 0.2,
      distortionRingColor: { r: 1.0, g: 0.56, b: 0.2, a: 1 },
      distortionRingIntensity: 1.05,
      distortionChromatic: 0.06,
      distortionPhase: 0,
    });
    materials.set(this.lensMat.id, this.lensMat);

    this.lensNode = scene.createNode({
      id: 'arena-blackhole-lens',
      name: 'GravitationalSingularity',
      visible: false,
      renderable: {
        meshId: lensMesh.id,
        materialId: this.lensMat.id,
        localBounds: lensMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });

    // Shared debris meshes/materials pulled into orbital spiral around the black hole
    const debrisCube = createBoxGeometry({
      width: 0.52,
      height: 0.52,
      depth: 0.52,
      id: 'arena:bh-cube',
    });
    const debrisOrb = createSphereGeometry({
      radius: 0.28,
      widthSegments: 12,
      heightSegments: 10,
      id: 'arena:bh-orb',
    });
    renderer.uploadMesh(debrisCube);
    renderer.uploadMesh(debrisOrb);
    this.debrisMat = new Material({
      id: 'mat:arena-bh-debris',
      shadingModel: 'pbr',
      baseColor: { r: 0.34, g: 0.26, b: 0.22, a: 1 },
      emissiveColor: { r: 0.52, g: 0.24, b: 0.06, a: 1 },
      metallic: 0.65,
      roughness: 0.32,
      doubleSided: true,
      dissolve: createDissolveParams({
        progress: 0,
        edgeWidth: 0.11,
        edgeColor: { r: 1.0, g: 0.44, b: 0.08, a: 1 },
        edgeIntensity: 4.8,
        noiseScale: 3.1,
      }),
    });
    materials.set(this.debrisMat.id, this.debrisMat);

    // Warm relativistic accretion glow illuminating surrounding terrain & river
    this.light = createPointLight(
      { x: 0, y: 2.4, z: 0 },
      { r: 1.0, g: 0.68, b: 0.36, a: 1 },
      0,
      14,
      'arena-bh-light',
    );
    this.light.enabled = false;
    renderer.environment.pointLights.push(this.light);

    // Accretion disk GPU particle emitter sharing the EXACT SAME SingularityField via externalForceFn!
    this.accretionEmitter = new ParticleEmitter({
      id: 'arena:blackhole-accretion',
      maxParticles: 240,
      emissionRate: 0,
      minLifetime: 0.9,
      maxLifetime: 1.8,
      minSpeed: 1.8,
      maxSpeed: 3.8,
      minSize: 0.1,
      maxSize: 0.24,
      acceleration: { x: 0, y: 0, z: 0 },
      drag: 0.35,
      shape: { kind: 'sphere', radius: 5.4 },
      blendMode: 'additive',
      billboardMode: 'stretched',
      shadingMode: 'spark',
      stretchFactor: 0.24,
      colorOverLifetime: [
        { time: 0, color: { r: 1.0, g: 0.94, b: 0.82, a: 0.9 } },
        { time: 0.45, color: { r: 1.0, g: 0.62, b: 0.22, a: 0.88 } },
        { time: 0.85, color: { r: 0.85, g: 0.26, b: 0.08, a: 0.55 } },
        { time: 1, color: { r: 0.35, g: 0.08, b: 0.02, a: 0 } },
      ],
      externalForceFn: (px, py, pz, vx, vy, vz, outAcc) => {
        if (!this.field.enabled) return;
        this.scratchPos.set(px, py, pz);
        this.scratchVel.set(vx, vy, vz);
        this.field.sampleAcceleration(this.scratchPos, this.scratchVel, outAcc);
      },
    });
    particles.addEmitter(this.accretionEmitter);
  }

  public get isActive(): boolean {
    return this.activeRemaining > 0;
  }

  /**
   * Sample gravitational pull & immobilization for any character at `(worldX, worldZ)`:
   * - Beyond `outerPullRadius` (`9.0m`): unaffected (`null`).
   * - Between `controlRadius` (`2.6m`) and `outerPullRadius`: inverse-distance pull growing rapidly nearer the center.
   * - Inside `controlRadius` (`<= 2.6m`): `immobilized = true`, unit is completely bound and swirled tightly into the core.
   */
  public sampleCharacterPull(worldX: number, worldZ: number): BlackHolePullSample | null {
    if (this.activeRemaining <= 0) return null;
    const dx = this.field.center.x - worldX;
    const dz = this.field.center.z - worldZ;
    const dist = Math.hypot(dx, dz);
    if (dist >= this.outerPullRadius) return null;

    const fadeOut = clamp(this.activeRemaining / 0.35, 0, 1);
    const dirX = dist > 1e-4 ? dx / dist : 0;
    const dirZ = dist > 1e-4 ? dz / dist : 0;
    const tangX = -dirZ;
    const tangZ = dirX;

    if (dist <= this.controlRadius) {
      // Total gravitational capture: drag firmly toward a tight orbital core (r ≈ 0.38m) + slow swirl
      const radialSpeed = dist > 0.38 ? clamp((dist - 0.32) * 3.8, 0.8, 7.2) * fadeOut : 0;
      const swirlSpeed = 2.4 * fadeOut;
      return {
        pullX: dirX * radialSpeed + tangX * swirlSpeed,
        pullZ: dirZ * radialSpeed + tangZ * swirlSpeed,
        immobilized: true,
        intensity: 1.0,
      };
    }

    // Smooth inverse-distance pull: gentle tug at outer rim, fierce drag approaching control horizon
    const norm = clamp(
      1 - (dist - this.controlRadius) / (this.outerPullRadius - this.controlRadius),
      0,
      1,
    );
    const invFalloff = (norm * norm * 5.2 + norm * 0.7) * fadeOut;
    const swirl = norm * norm * 1.15 * fadeOut;
    return {
      pullX: dirX * invFalloff + tangX * swirl,
      pullZ: dirZ * invFalloff + tangZ * swirl,
      immobilized: false,
      intensity: norm,
    };
  }

  public castAt(worldX: number, worldZ: number, duration: number = 7.5): void {
    const limit = this.map.worldSize * 0.5 - 3.2;
    const cx = clamp(worldX, -limit, limit);
    const cz = clamp(worldZ, -limit, limit);
    const gy = this.map.heightmap.getHeightAt(cx, cz);
    const cy = gy + 2.35;

    this.activeDuration = duration;
    this.activeRemaining = duration;
    if (this.debrisMat.dissolve) {
      this.debrisMat.dissolve.progress = 0;
    }
    this.field.center.set(cx, cy, cz);
    this.field.enabled = true;

    this.lensNode.transform.setPosition(cx, cy, cz);
    this.lensNode.setVisible(true);

    this.light.position.set(cx, cy + 0.5, cz);
    this.light.enabled = true;
    this.light.intensity = 9.5;

    this.accretionEmitter.position.set(cx, cy, cz);
    this.accretionEmitter.emissionRate = 135;
    this.accretionEmitter.burst(72);

    // Spawn 6 physical debris bodies around the perimeter to spiral visibly into the singularity!
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + this.elapsedPhase;
      const dist = 2.8 + (i % 2) * 1.15;
      const dx = cx + Math.cos(ang) * dist;
      const dz = cz + Math.sin(ang) * dist;
      const dy = this.map.heightmap.getHeightAt(dx, dz) + 1.45 + (i % 3) * 0.35;
      const isOrb = i % 2 === 0;
      const id = `bh-debris:${++this.debrisCounter}`;

      const body = new RigidBody({
        id,
        type: 'dynamic',
        mass: 0.9,
        gravityScale: 0.35,
        position: new Vector3(dx, dy, dz),
        shape: isOrb ? createSphereShape(0.28) : createBoxShape(0.26, 0.26, 0.26),
        material: { friction: 0.25, restitution: 0.45 },
        linearDamping: 0.06,
      });
      // Give mild initial tangential kick for immediate graceful orbital swirl
      body.linearVelocity.set(-Math.sin(ang) * 4.5, 1.4, Math.cos(ang) * 4.5);
      this.physics.addBody(body);

      const node = this.scene.createNode({
        id,
        name: id,
        renderable: {
          meshId: isOrb ? 'arena:bh-orb' : 'arena:bh-cube',
          materialId: 'mat:arena-bh-debris',
          castShadow: true,
          receiveShadow: true,
        },
      });
      node.transform.setPosition(dx, dy, dz);
      // Keep debris solid during orbital pull AND post-collapse drop/bounce before final molten dissolve
      this.debris.push({ body, node, ttl: duration + 2.6 });
    }
  }

  public update(deltaTime: number): void {
    const dt = Math.min(0.05, Math.max(0, deltaTime));
    this.elapsedPhase += dt;

    if (this.activeRemaining > 0) {
      this.activeRemaining = Math.max(0, this.activeRemaining - dt);
      const elapsed = this.activeDuration - this.activeRemaining;
      const scaleIn = clamp(elapsed / 0.32, 0, 1);
      const scaleOut = clamp(this.activeRemaining / 0.45, 0, 1);
      const env = scaleIn * scaleOut;
      const pulse = 1 + Math.sin(this.elapsedPhase * 4.5) * 0.025;

      this.lensNode.transform.setScale(env * pulse, env * pulse, env * pulse);
      this.lensMat.distortionPhase = this.elapsedPhase;
      this.lensMat.distortionStrength = 2.25 * env;
      this.lensMat.distortionRingIntensity = (1.05 + Math.sin(this.elapsedPhase * 6) * 0.06) * env;
      this.light.intensity = 10.5 * env;

      if (this.activeRemaining <= 0) {
        this.field.enabled = false;
        this.lensNode.setVisible(false);
        this.light.enabled = false;
        this.accretionEmitter.emissionRate = 0;
      }
    }

    // Sync orbiting/falling debris transforms & expire old bodies cleanly
    let maxRemainingTtl = 0;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      if (!d) continue;
      d.ttl -= dt;
      d.node.transform.setPosition(d.body.position.x, d.body.position.y, d.body.position.z);
      d.node.transform.setRotation(d.body.rotation);
      if (d.ttl <= 0) {
        this.scene.destroyNode(d.node);
        this.physics.removeBody(d.body.id);
        this.debris.splice(i, 1);
      } else if (d.ttl > maxRemainingTtl) {
        maxRemainingTtl = d.ttl;
      }
    }

    // Keep crates 100% solid while orbiting & tumbling after Black Hole collapse;
    // dissolve crates + shadows together cleanly ONLY in the final 0.95s before cleanup.
    if (this.debrisMat.dissolve) {
      if (this.activeRemaining > 0 || this.debris.length === 0 || maxRemainingTtl >= 0.95) {
        this.debrisMat.dissolve.progress = 0;
      } else {
        this.debrisMat.dissolve.progress = clamp(1 - maxRemainingTtl / 0.95, 0, 1);
      }
    }
  }
}
