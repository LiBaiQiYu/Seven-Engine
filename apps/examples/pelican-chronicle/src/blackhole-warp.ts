import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { Vector3, clamp } from '@ure/math';
import { type IParticleSystem, ParticleEmitter } from '@ure/particles';
import {
  type IPhysicsWorld,
  type RigidBody,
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
import type { EraDefinition } from './eras';

interface OrbitalDebris {
  readonly body: RigidBody;
  readonly node: SceneNode;
  readonly mat: Material;
  readonly phase: number;
}

export interface ChronicleBlackHole {
  readonly light: PointLightData;
  readonly triggerWarp: (onMidpoint?: () => void) => void;
  readonly isWarping: () => boolean;
  readonly warpFactor: () => number;
  readonly update: (dt: number, time: number, era: EraDefinition, is3D: boolean) => void;
}

export function createChronicleBlackHole(
  scene: Scene,
  physics: IPhysicsWorld,
  renderer: ForwardRenderer,
  particles: IParticleSystem,
  materials: Map<string, Material>,
): ChronicleBlackHole {
  const field = new SingularityField({
    id: 'pelican:singularity-field',
    center: { x: 9.5, y: 4.2, z: -2.0 },
    axis: Vector3.UP,
    radius: 14.0,
    coreRadius: 1.4,
    pullStrength: 42,
    swirlStrength: 34,
    equatorialPull: 20,
    damping: 1.85,
    falloffExponent: 1.25,
    maxAcceleration: 65,
  });
  physics.addForceField(field);

  const lensMesh = createSphereGeometry({
    radius: 4.2,
    widthSegments: 48,
    heightSegments: 32,
    id: 'bh:lens',
  });
  renderer.uploadMesh(lensMesh);

  const lensMat = new Material({
    id: 'mat:chronicle-blackhole',
    shadingModel: 'distortion',
    cullMode: 'back',
    distortionStrength: 2.3,
    distortionSwirl: 3.6,
    distortionHorizonRadius: 0.21,
    distortionRingColor: { r: 1.0, g: 0.56, b: 0.18, a: 1 },
    distortionRingIntensity: 1.25,
    distortionChromatic: 0.07,
    distortionPhase: 0,
  });
  materials.set(lensMat.id, lensMat);

  const lensNode = scene.createNode({
    id: 'chronicle-blackhole-lens',
    name: 'ChronicleBlackHole',
    visible: true,
    renderable: {
      meshId: lensMesh.id,
      materialId: lensMat.id,
      localBounds: lensMesh.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });

  const shockMat = new Material({
    id: 'mat:chronicle-shockwave',
    shadingModel: 'distortion',
    distortionMode: 'shockwave',
    cullMode: 'back',
    distortionStrength: 1.2,
    distortionSwirl: 1.4,
    distortionHorizonRadius: 0,
    distortionRingColor: { r: 0.42, g: 0.85, b: 1.0, a: 1 },
    distortionRingIntensity: 1.5,
    distortionChromatic: 0.08,
    distortionPhase: 0,
  });
  materials.set(shockMat.id, shockMat);

  const shockNode = scene.createNode({
    id: 'chronicle-shockwave',
    name: 'WarpShockwave',
    visible: false,
    renderable: {
      meshId: lensMesh.id,
      materialId: shockMat.id,
      localBounds: lensMesh.bounds,
      castShadow: false,
      receiveShadow: false,
    },
  });

  const cubeM = createBoxGeometry({ width: 0.46, height: 0.46, depth: 0.46, id: 'bh:debris-cube' });
  const orbM = createSphereGeometry({
    radius: 0.26,
    widthSegments: 12,
    heightSegments: 10,
    id: 'bh:debris-orb',
  });
  renderer.uploadMesh(cubeM);
  renderer.uploadMesh(orbM);

  const debris: OrbitalDebris[] = [];
  for (let i = 0; i < 20; i++) {
    const angle = (i / 20) * Math.PI * 2;
    const rad = 3.8 + (i % 4) * 1.45;
    const isCube = i % 2 === 0;
    const mat = new Material({
      id: `mat:bh-debris-${i}`,
      shadingModel: 'pbr',
      baseColor: { r: 0.24, g: 0.26, b: 0.34, a: 1 },
      emissiveColor:
        i % 3 === 0 ? { r: 0.95, g: 0.45, b: 0.12, a: 1 } : { r: 0.16, g: 0.72, b: 1.0, a: 1 },
      metallic: 0.78,
      roughness: 0.24,
      doubleSided: true,
      dissolve: createDissolveParams({
        progress: 0.12,
        edgeWidth: 0.14,
        edgeColor: { r: 1.0, g: 0.52, b: 0.12, a: 1 },
        edgeIntensity: 4.5,
        noiseScale: 3.4,
      }),
    });
    materials.set(mat.id, mat);

    const startX = 9.5 + Math.cos(angle) * rad;
    const startY = 4.2 + ((i % 5) - 2) * 0.55;
    const startZ = -2.0 + Math.sin(angle) * rad;
    const body = physics.addBody({
      id: `bh-debris-body-${i}`,
      shape: isCube ? createBoxShape(0.24, 0.24, 0.24) : createSphereShape(0.26),
      position: { x: startX, y: startY, z: startZ },
      linearVelocity: { x: -Math.sin(angle) * 6.5, y: 0, z: Math.cos(angle) * 6.5 },
      mass: 0.9,
      linearDamping: 0.05,
      allowSleep: false,
    });
    const node = scene.createNode({
      id: `bh-debris-node-${i}`,
      name: `OrbitalDebris${i}`,
      visible: false,
      renderable: {
        meshId: isCube ? cubeM.id : orbM.id,
        materialId: mat.id,
        localBounds: isCube ? cubeM.bounds : orbM.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    debris.push({ body, node, mat, phase: i * 0.43 });
  }

  const scratchPos = new Vector3();
  const scratchVel = new Vector3();
  const accretionEmitter = new ParticleEmitter({
    id: 'pelican:bh-accretion',
    position: { x: 9.5, y: 4.2, z: -2.0 },
    shape: { kind: 'sphere', radius: 5.5 },
    maxParticles: 420,
    emissionRate: 135,
    minLifetime: 0.9,
    maxLifetime: 1.8,
    minSpeed: 1.2,
    maxSpeed: 3.2,
    acceleration: { x: 0, y: 0, z: 0 },
    drag: 0.45,
    blendMode: 'additive',
    shadingMode: 'spark',
    sizeOverLifetime: [
      { time: 0, value: 0.1 },
      { time: 0.45, value: 0.26 },
      { time: 1, value: 0.03 },
    ],
    colorOverLifetime: [
      { time: 0, color: { r: 0.45, g: 0.82, b: 1.0, a: 0.0 } },
      { time: 0.25, color: { r: 1.0, g: 0.76, b: 0.36, a: 0.95 } },
      { time: 0.72, color: { r: 1.0, g: 0.42, b: 0.12, a: 0.88 } },
      { time: 1, color: { r: 0.75, g: 0.16, b: 0.95, a: 0.0 } },
    ],
    externalForceFn: (px, py, pz, vx, vy, vz, out) => {
      scratchPos.set(px, py, pz);
      scratchVel.set(vx, vy, vz);
      field.sampleAcceleration(scratchPos, scratchVel, out);
    },
  });
  particles.addEmitter(accretionEmitter);

  const light = createPointLight(
    { x: 9.5, y: 4.2, z: -2.0 },
    { r: 1.0, g: 0.62, b: 0.25, a: 1 },
    18,
    34,
    'pelican:bh-light',
  );

  const WARP_DURATION = 1.75;
  let warpTimer = 0;
  let warpMidpointFired = false;
  let warpMidpointCb: (() => void) | null = null;

  const triggerWarp = (onMidpoint?: () => void): void => {
    warpTimer = WARP_DURATION;
    warpMidpointFired = false;
    warpMidpointCb = onMidpoint ?? null;
    accretionEmitter.burst(110);
  };

  return {
    light,
    triggerWarp,
    isWarping: () => warpTimer > 0,
    warpFactor: () => {
      if (warpTimer <= 0) return 0;
      const u = 1 - warpTimer / WARP_DURATION;
      return Math.sin(u * Math.PI);
    },
    update(dt, time, era, is3D) {
      if (warpTimer > 0) {
        warpTimer = Math.max(0, warpTimer - dt);
        const u = 1 - warpTimer / WARP_DURATION;
        if (u >= 0.48 && !warpMidpointFired) {
          warpMidpointFired = true;
          warpMidpointCb?.();
          warpMidpointCb = null;
        }
      }

      const warpPeak = warpTimer > 0 ? Math.sin((1 - warpTimer / WARP_DURATION) * Math.PI) : 0;
      const basePos = era.blackHolePos;
      const cx = basePos[0] * (1 - warpPeak * 0.85);
      const cy = is3D
        ? basePos[1] * (1 - warpPeak * 0.35) + warpPeak * 2.2
        : basePos[1] * (1 - warpPeak * 0.6);
      const cz = is3D ? basePos[2] * (1 - warpPeak * 0.5) : basePos[2] + warpPeak * 1.1;

      const targetScale = era.blackHoleBaseScale + warpPeak * (is3D ? 1.55 : 0.85);
      lensNode.transform.setPosition(cx, cy, cz);
      lensNode.transform.setScale(targetScale, targetScale, targetScale);
      lensNode.setVisible(true);

      lensMat.distortionPhase = time * 1.45;
      lensMat.distortionStrength = clamp(1.75 + era.id * 0.16 + warpPeak * 1.25, 0.8, 3.0);
      lensMat.distortionSwirl = clamp(2.8 + era.id * 0.28 + warpPeak * 4.2, 1.5, 9.0);
      lensMat.distortionRingIntensity = 1.05 + warpPeak * 1.45 + (era.id === 4 ? 0.45 : 0);

      if (era.id === 1) {
        lensMat.distortionRingColor.set(0.28, 0.92, 0.72, 1);
      } else {
        lensMat.distortionRingColor.set(1.0, 0.58, 0.18, 1);
      }

      if (warpTimer > 0) {
        const u = 1 - warpTimer / WARP_DURATION;
        const swScale = 0.6 + u * (is3D ? 4.4 : 2.6);
        shockNode.setVisible(true);
        shockNode.transform.setPosition(cx, cy, cz);
        shockNode.transform.setScale(swScale, swScale, swScale);
        shockMat.distortionPhase = time * 3.0;
        shockMat.distortionStrength = (1 - u) * 1.45;
      } else {
        shockNode.setVisible(false);
      }

      field.center.set(cx, cy, cz);
      field.enabled = is3D;
      accretionEmitter.position.set(cx, cy, cz);
      accretionEmitter.enabled = is3D || warpPeak > 0.1;
      light.position.set(cx, cy, cz);
      light.intensity = (era.id === 4 ? 26 : 12) + warpPeak * 28;

      const showDebris = is3D && (era.id === 4 || warpPeak > 0.25);
      for (let i = 0; i < debris.length; i++) {
        const entry = debris[i];
        if (!entry) continue;
        entry.node.setVisible(showDebris);
        if (!showDebris) continue;

        const dx = entry.body.position.x - cx;
        const dy = entry.body.position.y - cy;
        const dz = entry.body.position.z - cz;
        const dist = Math.hypot(dx, dy, dz);

        if (dist < 1.9 || dist > 13.5) {
          const ang = time * 1.3 + entry.phase * 2.1;
          const r = 5.4 + (i % 4) * 1.35;
          entry.body.position.set(
            cx + Math.cos(ang) * r,
            cy + Math.sin(entry.phase + time) * 1.1,
            cz + Math.sin(ang) * r,
          );
          entry.body.linearVelocity.set(-Math.sin(ang) * 7.2, 0, Math.cos(ang) * 7.2);
        }

        entry.node.transform.position.copy(entry.body.position);
        entry.node.transform.rotation.fromAxisAngle(Vector3.UNIT_Y, time * 1.8 + entry.phase);
        if (entry.mat.dissolve) {
          entry.mat.dissolve.progress = clamp(
            0.08 + (1 - clamp(dist / 7.5, 0, 1)) * 0.55,
            0.05,
            0.72,
          );
        }
      }
    },
  };
}
