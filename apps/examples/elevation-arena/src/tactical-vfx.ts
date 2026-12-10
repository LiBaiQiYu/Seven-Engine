import { createSphereGeometry } from '@ure/geometry';
import { type Vec3Like, clamp } from '@ure/math';
import { ParticleEmitter, type ParticleSystem } from '@ure/particles';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
  type PointLightData,
  type TextureHandle,
  createPointLight,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import type { ArenaMapData } from './arena-map';

/**
 * Application-layer showcase for ADR-0016 optical surfaces & VFX:
 * 1. `[G]` Optical Energy Shield Bubble (`refractionStyle: 'shield'` + hex honeycomb + HDR depth-intersection seam)
 * 2. `[H]` Fiery Thermal Heatwave (`distortionMode: 'heatwave'` + expanding `'shockwave'` + depth-softened fire/smoke)
 * 3. Continuous Soft River Mist (`softFadeDistance: 1.25` zero-seam shoreline fog wisps)
 */
export class TacticalVfxController {
  private readonly map: ArenaMapData;

  private readonly shieldNode: SceneNode;
  private readonly shieldMat: Material;
  private readonly shieldLight: PointLightData;
  private shieldActive = false;
  private shieldPulse = 0;

  private readonly heatPlumeNode: SceneNode;
  private readonly heatPlumeMat: Material;
  private readonly shockwaveNode: SceneNode;
  private readonly shockwaveMat: Material;
  private readonly heatLight: PointLightData;
  private readonly fireEmitter: ParticleEmitter;
  private readonly smokeEmitter: ParticleEmitter;
  private readonly riverMistEmitter: ParticleEmitter;

  private heatRemaining = 0;
  private heatDuration = 7.5;
  private shockAge = 99;
  private elapsed = 0;

  public constructor(
    scene: Scene,
    renderer: ForwardRenderer,
    particles: ParticleSystem,
    map: ArenaMapData,
    materials: Map<string, Material>,
  ) {
    this.map = map;

    // 1. Optical Energy Shield Bubble wrapping the hero & intersecting ground/stairs/pillars
    const shieldMesh = createSphereGeometry({
      radius: 1.55,
      widthSegments: 36,
      heightSegments: 24,
      id: 'arena:energy-shield-dome',
    });
    renderer.uploadMesh(shieldMesh);
    this.shieldMat = new Material({
      id: 'mat:arena-energy-shield',
      shadingModel: 'pbr',
      baseColor: { r: 0.16, g: 0.72, b: 0.96, a: 1 },
      emissiveColor: { r: 0.03, g: 0.12, b: 0.2, a: 1 },
      roughness: 0.1,
      cullMode: 'back',
      transmission: 0.9,
      ior: 1.2,
      refractionThickness: 0.56,
      chromaticDispersion: 0.36,
      refractionStyle: 'shield',
      refractionWaveScale: 1.1,
      refractionWaveStrength: 0.45,
      fresnelRimColor: { r: 0.28, g: 0.92, b: 1.5, a: 1 },
      fresnelRimIntensity: 1.45,
      fresnelPower: 2.4,
      refractionTint: { r: 0.92, g: 0.98, b: 1.0, a: 1 },
      intersectionEdgeWidth: 0.72,
      intersectionEdgeColor: { r: 0.4, g: 1.38, b: 2.0, a: 1 },
      intersectionEdgeIntensity: 2.25,
      refractionDepthPrePass: false,
      castShadow: false,
      receiveShadow: false,
    });
    materials.set(this.shieldMat.id, this.shieldMat);
    this.shieldNode = scene.createNode({
      id: 'arena-energy-shield',
      name: 'EnergyShieldBubble',
      visible: false,
      renderable: {
        meshId: shieldMesh.id,
        materialId: this.shieldMat.id,
        localBounds: shieldMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    this.shieldLight = createPointLight(
      { x: 0, y: 1.2, z: 0 },
      { r: 0.28, g: 0.85, b: 1.0, a: 1 },
      0,
      6.5,
      'arena-shield-light',
    );
    this.shieldLight.enabled = false;
    renderer.environment.pointLights.push(this.shieldLight);

    // 2. Fiery Thermal Convection Heatwave Column + Initial Pressure Shockwave
    const plumeMesh = createSphereGeometry({
      radius: 2.35,
      widthSegments: 32,
      heightSegments: 22,
      id: 'arena:heatwave-plume',
    });
    renderer.uploadMesh(plumeMesh);
    this.heatPlumeMat = new Material({
      id: 'mat:arena-heatwave-plume',
      shadingModel: 'distortion',
      distortionMode: 'heatwave',
      distortionNoiseScale: 1.5,
      distortionStrength: 2.35,
      distortionChromatic: 0.55,
      distortionRingColor: { r: 1.2, g: 0.52, b: 0.14, a: 1 },
      distortionRingIntensity: 0,
      cullMode: 'back',
    });
    materials.set(this.heatPlumeMat.id, this.heatPlumeMat);
    this.heatPlumeNode = scene.createNode({
      id: 'arena-heatwave-plume',
      name: 'ThermalHeatwave',
      visible: false,
      renderable: {
        meshId: plumeMesh.id,
        materialId: this.heatPlumeMat.id,
        localBounds: plumeMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });

    const shockMesh = createSphereGeometry({
      radius: 1.0,
      widthSegments: 28,
      heightSegments: 20,
      id: 'arena:heatwave-shock',
    });
    renderer.uploadMesh(shockMesh);
    this.shockwaveMat = new Material({
      id: 'mat:arena-heatwave-shock',
      shadingModel: 'distortion',
      distortionMode: 'shockwave',
      distortionStrength: 1.75,
      distortionRingColor: { r: 1.45, g: 0.56, b: 0.14, a: 1 },
      distortionRingIntensity: 1.45,
      distortionChromatic: 0.45,
      cullMode: 'back',
    });
    materials.set(this.shockwaveMat.id, this.shockwaveMat);
    this.shockwaveNode = scene.createNode({
      id: 'arena-heatwave-shock',
      name: 'ThermalShockwave',
      visible: false,
      renderable: {
        meshId: shockMesh.id,
        materialId: this.shockwaveMat.id,
        localBounds: shockMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });

    this.heatLight = createPointLight(
      { x: 0, y: 1.8, z: 0 },
      { r: 1.0, g: 0.48, b: 0.14, a: 1 },
      0,
      10.5,
      'arena-heatwave-light',
    );
    this.heatLight.enabled = false;
    renderer.environment.pointLights.push(this.heatLight);

    // 3. Depth-Softened Fire, Heat-Smoke & Continuous Atmospheric River Mist Particles
    this.fireEmitter = new ParticleEmitter({
      id: 'arena:heatwave-fire',
      maxParticles: 160,
      emissionRate: 0,
      minLifetime: 0.55,
      maxLifetime: 1.15,
      minSpeed: 1.6,
      maxSpeed: 3.4,
      velocityDirection: { x: 0, y: 1, z: 0 },
      velocitySpread: 0.45,
      acceleration: { x: 0, y: 2.2, z: 0 },
      drag: 0.45,
      minSize: 0.72,
      maxSize: 1.55,
      shape: { kind: 'cone', radius: 1.35, angle: 0.35 },
      blendMode: 'premultiplied',
      shadingMode: 'fire',
      curlNoiseStrength: 2.8,
      curlNoiseFrequency: 1.35,
      colorOverLifetime: [
        { time: 0, color: { r: 1.0, g: 0.92, b: 0.55, a: 0.95 } },
        { time: 0.38, color: { r: 1.0, g: 0.46, b: 0.1, a: 0.9 } },
        { time: 0.78, color: { r: 0.85, g: 0.14, b: 0.04, a: 0.55 } },
        { time: 1, color: { r: 0.25, g: 0.04, b: 0.02, a: 0 } },
      ],
      sizeOverLifetime: [
        { time: 0, value: 0.75 },
        { time: 0.45, value: 1.25 },
        { time: 1, value: 0.35 },
      ],
    });
    this.smokeEmitter = new ParticleEmitter({
      id: 'arena:heatwave-smoke',
      maxParticles: 80,
      emissionRate: 0,
      minLifetime: 1.1,
      maxLifetime: 2.1,
      minSpeed: 0.9,
      maxSpeed: 2.1,
      velocityDirection: { x: 0, y: 1, z: 0 },
      velocitySpread: 0.6,
      acceleration: { x: 0.35, y: 0.8, z: -0.2 },
      drag: 0.6,
      minSize: 1.15,
      maxSize: 2.1,
      shape: { kind: 'sphere', radius: 1.2 },
      blendMode: 'alpha',
      shadingMode: 'smoke',
      curlNoiseStrength: 1.85,
      curlNoiseFrequency: 0.95,
      colorOverLifetime: [
        { time: 0, color: { r: 0.45, g: 0.24, b: 0.14, a: 0 } },
        { time: 0.25, color: { r: 0.32, g: 0.22, b: 0.18, a: 0.34 } },
        { time: 0.75, color: { r: 0.18, g: 0.16, b: 0.17, a: 0.2 } },
        { time: 1, color: { r: 0.12, g: 0.12, b: 0.14, a: 0 } },
      ],
    });
    this.riverMistEmitter = new ParticleEmitter({
      id: 'arena:river-soft-mist',
      maxParticles: 48,
      position: { x: 0, y: 0.42, z: 0 },
      emissionRate: 12,
      minLifetime: 2.6,
      maxLifetime: 4.2,
      minSpeed: 0.25,
      maxSpeed: 0.65,
      velocityDirection: { x: 0.7, y: 0.12, z: 0.7 },
      velocitySpread: 0.55,
      acceleration: { x: 0.08, y: 0.04, z: 0.08 },
      drag: 0.2,
      minSize: 1.8,
      maxSize: 3.1,
      shape: { kind: 'box', halfExtents: { x: 4.4, y: 0.22, z: 4.4 } },
      blendMode: 'alpha',
      shadingMode: 'smoke',
      curlNoiseStrength: 0.32,
      curlNoiseFrequency: 0.55,
      colorOverLifetime: [
        { time: 0, color: { r: 0.68, g: 0.88, b: 0.96, a: 0 } },
        { time: 0.35, color: { r: 0.74, g: 0.92, b: 0.98, a: 0.22 } },
        { time: 0.75, color: { r: 0.72, g: 0.88, b: 0.96, a: 0.14 } },
        { time: 1, color: { r: 0.65, g: 0.82, b: 0.92, a: 0 } },
      ],
    });

    particles.addEmitter(this.fireEmitter);
    particles.addEmitter(this.smokeEmitter);
    particles.addEmitter(this.riverMistEmitter);
  }

  public get isShieldActive(): boolean {
    return this.shieldActive;
  }

  public get isHeatwaveActive(): boolean {
    return this.heatRemaining > 0;
  }

  public toggleShield(): boolean {
    this.shieldActive = !this.shieldActive;
    this.shieldNode.setVisible(this.shieldActive);
    this.shieldLight.enabled = this.shieldActive;
    if (this.shieldActive) {
      this.shieldPulse = 1.0;
    }
    return this.shieldActive;
  }

  public castHeatwaveAt(worldX: number, worldZ: number, duration: number = 7.5): void {
    const limit = this.map.worldSize * 0.5 - 3.0;
    const cx = clamp(worldX, -limit, limit);
    const cz = clamp(worldZ, -limit, limit);
    const gy = this.map.heightmap.getHeightAt(cx, cz);

    this.heatDuration = duration;
    this.heatRemaining = duration;
    this.shockAge = 0;

    this.heatPlumeNode.transform.setPosition(cx, gy + 1.45, cz);
    this.heatPlumeNode.setVisible(true);

    this.shockwaveNode.transform.setPosition(cx, gy + 0.9, cz);
    this.shockwaveNode.setVisible(true);

    this.heatLight.position.set(cx, gy + 1.65, cz);
    this.heatLight.enabled = true;
    this.heatLight.intensity = 9.0;

    this.fireEmitter.position.set(cx, gy + 0.18, cz);
    this.fireEmitter.emissionRate = 95;
    this.fireEmitter.burst(42);

    this.smokeEmitter.position.set(cx, gy + 0.85, cz);
    this.smokeEmitter.emissionRate = 28;
    this.smokeEmitter.burst(16);
  }

  public update(deltaTime: number, heroPosition: Vec3Like): void {
    const dt = Math.min(0.05, Math.max(0, deltaTime));
    this.elapsed += dt;

    if (this.shieldActive) {
      this.shieldPulse = Math.max(0, this.shieldPulse - dt * 2.2);
      const sx = heroPosition.x;
      const sy = heroPosition.y + 0.85;
      const sz = heroPosition.z;
      const breath = 1.0 + Math.sin(this.elapsed * 3.2) * 0.018 + this.shieldPulse * 0.08;
      this.shieldNode.transform.setPosition(sx, sy, sz);
      this.shieldNode.transform.setScale(breath, breath, breath);
      this.shieldMat.refractionPhase = this.elapsed;
      this.shieldMat.intersectionEdgeIntensity = 2.15 + this.shieldPulse * 1.4;
      this.shieldLight.position.set(sx, sy + 0.25, sz);
      this.shieldLight.intensity =
        3.2 + Math.sin(this.elapsed * 5.0) * 0.4 + this.shieldPulse * 2.5;
    }

    if (this.heatRemaining > 0) {
      this.heatRemaining = Math.max(0, this.heatRemaining - dt);
      const elapsedHeat = this.heatDuration - this.heatRemaining;
      const fadeIn = clamp(elapsedHeat / 0.25, 0, 1);
      const fadeOut = clamp(this.heatRemaining / 0.65, 0, 1);
      const env = fadeIn * fadeOut;

      this.heatPlumeMat.distortionPhase = this.elapsed;
      this.heatPlumeMat.distortionStrength = 2.35 * env;
      const sway = 1.0 + Math.sin(this.elapsed * 7.5) * 0.04;
      this.heatPlumeNode.transform.setScale(1.08 * sway * env, 1.48 * env, 1.08 * sway * env);
      this.heatLight.intensity = (8.2 + Math.sin(this.elapsed * 19.0) * 1.4) * env;

      if (this.heatRemaining <= 0) {
        this.heatPlumeNode.setVisible(false);
        this.heatLight.enabled = false;
        this.fireEmitter.emissionRate = 0;
        this.smokeEmitter.emissionRate = 0;
      }
    }

    if (this.shockAge < 0.85) {
      this.shockAge += dt;
      const t = clamp(this.shockAge / 0.85, 0, 1);
      const radius = 0.85 + t * 4.2;
      const fade = (1 - t) * (1 - t);
      this.shockwaveNode.transform.setScale(radius, radius * 0.65, radius);
      this.shockwaveMat.distortionPhase = this.elapsed;
      this.shockwaveMat.distortionStrength = 1.75 * fade;
      this.shockwaveMat.distortionRingIntensity = 1.5 * fade;
      if (this.shockAge >= 0.85) {
        this.shockwaveNode.setVisible(false);
      }
    }
  }

  public appendBillboardBatches(
    out: InstancedBillboardBatch[],
    particleTex: TextureHandle | null,
  ): void {
    if (this.riverMistEmitter.activeCount > 0) {
      out.push({
        id: 'arena:river-soft-mist-batch',
        instanceData: this.riverMistEmitter.getActiveInstanceSlice(),
        instanceCount: this.riverMistEmitter.activeCount,
        texture: particleTex,
        blendMode: 'alpha',
        shadingMode: 'smoke',
        time: this.elapsed,
        softFadeDistance: 1.25,
      });
    }
    if (this.smokeEmitter.activeCount > 0) {
      out.push({
        id: 'arena:heatwave-smoke-batch',
        instanceData: this.smokeEmitter.getActiveInstanceSlice(),
        instanceCount: this.smokeEmitter.activeCount,
        texture: particleTex,
        blendMode: 'alpha',
        shadingMode: 'smoke',
        time: this.elapsed,
        softFadeDistance: 1.25,
      });
    }
    if (this.fireEmitter.activeCount > 0) {
      out.push({
        id: 'arena:heatwave-fire-batch',
        instanceData: this.fireEmitter.getActiveInstanceSlice(),
        instanceCount: this.fireEmitter.activeCount,
        texture: particleTex,
        blendMode: 'premultiplied',
        shadingMode: 'fire',
        time: this.elapsed,
        softFadeDistance: 1.05,
      });
    }
  }
}
