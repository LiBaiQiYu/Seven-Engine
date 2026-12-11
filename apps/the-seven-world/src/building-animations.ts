import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Quaternion, Vector3, clamp } from '@ure/math';
import { type IParticleSystem, ParticleEmitter } from '@ure/particles';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
  type TextureDesc,
  type TextureHandle,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import type { BuildingInstanceRecord } from './glb-loader';

export interface BuildingAnimationSystem {
  readonly update: (time: number) => void;
  readonly appendBillboards: (out: InstancedBillboardBatch[]) => void;
}

interface AnimatedCrystalEntry {
  readonly node: SceneNode;
  readonly spinSpeed: number;
  readonly bobAmp: number;
  readonly bobSpeed: number;
  readonly phase: number;
}

interface OrbitingHaloEntry {
  readonly node: SceneNode;
  readonly spinSpeed: number;
  readonly tiltAxis: Vector3;
  readonly tiltAngle: number;
  readonly baseY: number;
  readonly bobAmp: number;
  readonly phase: number;
}

interface OrbitingShardEntry {
  readonly node: SceneNode;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly radius: number;
  readonly speed: number;
  readonly bobAmp: number;
  readonly phase: number;
}

function createArcaneSparkTexture(): TextureDesc {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const core = clamp(1 - r, 0, 1);
      const star =
        Math.pow(core, 2.2) +
        Math.exp(-(dx * dx * 28 + dy * dy * 3.5)) * 0.45 * core +
        Math.exp(-(dy * dy * 28 + dx * dx * 3.5)) * 0.45 * core;
      const a = clamp(star, 0, 1);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(a * 255);
    }
  }
  return {
    id: 'sw:arcane-spark',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  };
}

/** Build a true hollow 3D ring ribbon (innerR..outerR) so the center stays 100% open around crystals. */
function createHollowRingMesh(
  id: string,
  innerRadius: number = 0.89,
  outerRadius: number = 1.0,
  segments: number = 32,
): Mesh {
  const seg = Math.max(12, segments);
  const vertCount = (seg + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  let pi = 0;
  let ui = 0;
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const a = t * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);

    positions[pi] = ca * innerRadius;
    positions[pi + 1] = 0;
    positions[pi + 2] = sa * innerRadius;
    normals[pi] = 0;
    normals[pi + 1] = 1;
    normals[pi + 2] = 0;
    pi += 3;
    uvs[ui++] = t;
    uvs[ui++] = 0;

    positions[pi] = ca * outerRadius;
    positions[pi + 1] = 0;
    positions[pi + 2] = sa * outerRadius;
    normals[pi] = 0;
    normals[pi + 1] = 1;
    normals[pi + 2] = 0;
    pi += 3;
    uvs[ui++] = t;
    uvs[ui++] = 1;
  }

  for (let i = 0; i < seg; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(positions, normals, uvs),
      indices: createIndexArray(indices, vertCount),
    }),
  ]);
}

export function buildBuildingAnimations(
  records: readonly BuildingInstanceRecord[],
  scene: Scene,
  renderer: ForwardRenderer,
  particles: IParticleSystem,
  materials: Map<string, Material>,
): BuildingAnimationSystem {
  const animatedCrystals: AnimatedCrystalEntry[] = [];
  const halos: OrbitingHaloEntry[] = [];
  const shards: OrbitingShardEntry[] = [];
  const emitters: ParticleEmitter[] = [];

  // Shared procedural geometric accents (true hollow arcane rings & diamond crystal shards)
  const haloMesh = createHollowRingMesh('sw:fx-arcane-halo', 0.9, 1.0, 32);
  const shardMesh = createBoxGeometry({
    id: 'sw:fx-arcane-shard',
    width: 0.24,
    height: 0.68,
    depth: 0.24,
  });
  renderer.uploadMesh(haloMesh);
  renderer.uploadMesh(shardMesh);

  const blueHaloMat = new Material({
    id: 'mat:sw-fx-halo-blue',
    shadingModel: 'unlit',
    alphaMode: 'blend',
    blendMode: 'additive',
    doubleSided: true,
    depthWrite: false,
    baseColor: { r: 0.28, g: 0.74, b: 1.0, a: 0.56 },
    emissiveColor: { r: 0.22, g: 0.68, b: 1.15, a: 1 },
    castShadow: false,
    receiveShadow: false,
  });
  const redHaloMat = new Material({
    id: 'mat:sw-fx-halo-red',
    shadingModel: 'unlit',
    alphaMode: 'blend',
    blendMode: 'additive',
    doubleSided: true,
    depthWrite: false,
    baseColor: { r: 1.0, g: 0.3, b: 0.34, a: 0.56 },
    emissiveColor: { r: 1.15, g: 0.26, b: 0.3, a: 1 },
    castShadow: false,
    receiveShadow: false,
  });
  const blueShardMat = new Material({
    id: 'mat:sw-fx-shard-blue',
    shadingModel: 'pbr',
    baseColor: { r: 0.38, g: 0.82, b: 1.0, a: 1 },
    emissiveColor: { r: 0.28, g: 0.78, b: 1.25, a: 1 },
    metallic: 0.15,
    roughness: 0.2,
    castShadow: false,
    receiveShadow: false,
  });
  const redShardMat = new Material({
    id: 'mat:sw-fx-shard-red',
    shadingModel: 'pbr',
    baseColor: { r: 1.0, g: 0.36, b: 0.4, a: 1 },
    emissiveColor: { r: 1.2, g: 0.3, b: 0.34, a: 1 },
    metallic: 0.15,
    roughness: 0.2,
    castShadow: false,
    receiveShadow: false,
  });
  materials.set(blueHaloMat.id, blueHaloMat);
  materials.set(redHaloMat.id, redHaloMat);
  materials.set(blueShardMat.id, blueShardMat);
  materials.set(redShardMat.id, redShardMat);

  const sparkTex: TextureHandle = renderer.uploadTexture(createArcaneSparkTexture());

  records.forEach((rec, idx) => {
    const bld = rec.placement;
    if (bld.team === 'neutral' || bld.role === 'wall') return;

    const isBlue = bld.team === 'blue';
    const haloMatId = isBlue ? blueHaloMat.id : redHaloMat.id;
    const shardMatId = isBlue ? blueShardMat.id : redShardMat.id;
    const phase = idx * 1.37;
    const fx = bld.sockets['fx'];
    const cx = fx ? fx[0] : bld.pos[0];
    const cy = fx ? fx[1] : bld.pos[1] + 4.0;
    const cz = fx ? fx[2] : bld.pos[2];

    // 1. Spin & levitate the actual GLB mat_crystal sub-meshes!
    for (const cNode of rec.crystalNodes) {
      const isMajor = bld.role === 'nexus' || bld.role === 'crystal';
      animatedCrystals.push({
        node: cNode,
        spinSpeed: isMajor ? (isBlue ? 0.68 : -0.68) : isBlue ? 1.15 : -1.15,
        bobAmp: isMajor ? 0.16 : 0.08,
        bobSpeed: isMajor ? 1.85 : 2.35,
        phase,
      });
    }

    // 2. Orbiting Arcane Rings & Floating Shards tailored by building role
    if (bld.role === 'nexus' || bld.role === 'crystal') {
      const ringCount = bld.role === 'nexus' ? 2 : 1;
      const baseRadius = bld.role === 'nexus' ? 2.55 : 1.75;
      for (let r = 0; r < ringCount; r++) {
        const ringNode = scene.createNode({
          id: `sw:fx:halo:${bld.id}:${r}`,
          name: `Halo_${bld.id}_${r}`,
          renderable: {
            meshId: haloMesh.id,
            materialId: haloMatId,
            localBounds: haloMesh.bounds,
            castShadow: false,
            receiveShadow: false,
          },
        });
        const radius = baseRadius + r * 0.65;
        ringNode.transform.setPosition(cx, cy, cz);
        ringNode.transform.setScale(radius, 1, radius);
        ringNode.transform.markDirty();
        halos.push({
          node: ringNode,
          spinSpeed: (r % 2 === 0 ? 1 : -1) * (0.9 + r * 0.35),
          tiltAxis: new Vector3(r === 0 ? 1 : 0.6, 0, r === 0 ? 0.35 : -0.8).normalize(),
          tiltAngle: r === 0 ? 0.36 : -0.48,
          baseY: cy,
          bobAmp: 0.12,
          phase: phase + r * 1.6,
        });
      }

      const shardCount = bld.role === 'nexus' ? 4 : 3;
      const orbitR = bld.role === 'nexus' ? 2.85 : 1.95;
      for (let s = 0; s < shardCount; s++) {
        const sNode = scene.createNode({
          id: `sw:fx:shard:${bld.id}:${s}`,
          name: `Shard_${bld.id}_${s}`,
          renderable: {
            meshId: shardMesh.id,
            materialId: shardMatId,
            localBounds: shardMesh.bounds,
            castShadow: false,
            receiveShadow: false,
          },
        });
        const sc = bld.role === 'nexus' ? 1.15 : 0.85;
        sNode.transform.setScale(sc, sc, sc);
        shards.push({
          node: sNode,
          cx,
          cy,
          cz,
          radius: orbitR,
          speed: isBlue ? 0.85 : -0.85,
          bobAmp: 0.24,
          phase: phase + (s / shardCount) * Math.PI * 2,
        });
      }
    } else if (bld.role === 'tower_base' || bld.role === 'tower_outer') {
      const ringNode = scene.createNode({
        id: `sw:fx:halo:${bld.id}`,
        name: `Halo_${bld.id}`,
        renderable: {
          meshId: haloMesh.id,
          materialId: haloMatId,
          localBounds: haloMesh.bounds,
          castShadow: false,
          receiveShadow: false,
        },
      });
      const radius = bld.role === 'tower_base' ? 1.38 : 1.18;
      ringNode.transform.setPosition(cx, cy - 0.15, cz);
      ringNode.transform.setScale(radius, 0.8, radius);
      ringNode.transform.markDirty();
      halos.push({
        node: ringNode,
        spinSpeed: isBlue ? 1.25 : -1.25,
        tiltAxis: new Vector3(1, 0, 0.25).normalize(),
        tiltAngle: 0.28,
        baseY: cy - 0.15,
        bobAmp: 0.07,
        phase,
      });
    } else if (bld.role === 'spawn') {
      const ringNode = scene.createNode({
        id: `sw:fx:halo:${bld.id}`,
        name: `Halo_${bld.id}`,
        renderable: {
          meshId: haloMesh.id,
          materialId: haloMatId,
          localBounds: haloMesh.bounds,
          castShadow: false,
          receiveShadow: false,
        },
      });
      ringNode.transform.setPosition(cx, cy - 0.2, cz);
      ringNode.transform.setScale(1.65, 0.7, 1.65);
      ringNode.transform.markDirty();
      halos.push({
        node: ringNode,
        spinSpeed: 0.75,
        tiltAxis: new Vector3(0, 0, 1),
        tiltAngle: 0.08,
        baseY: cy - 0.2,
        bobAmp: 0.09,
        phase,
      });
    }

    // 3. Ambient rising arcane spark particles around every active structure
    const isMajor = bld.role === 'nexus' || bld.role === 'crystal';
    const emitter = new ParticleEmitter({
      id: `sw:fx:sparks:${bld.id}`,
      maxParticles: isMajor ? 36 : 18,
      position: { x: cx, y: cy - 0.3, z: cz },
      emissionRate: isMajor ? 14 : 7,
      minLifetime: 1.2,
      maxLifetime: 2.4,
      minSpeed: 0.65,
      maxSpeed: 1.6,
      velocityDirection: { x: 0, y: 1, z: 0 },
      velocitySpread: 0.35,
      acceleration: { x: 0, y: 0.25, z: 0 },
      drag: 0.25,
      minSize: isMajor ? 0.24 : 0.16,
      maxSize: isMajor ? 0.56 : 0.38,
      shape: { kind: 'sphere', radius: isMajor ? 2.1 : 0.95 },
      blendMode: 'additive',
      colorOverLifetime: isBlue
        ? [
            { time: 0, color: { r: 0.32, g: 0.78, b: 1.0, a: 0 } },
            { time: 0.25, color: { r: 0.48, g: 0.88, b: 1.0, a: 0.9 } },
            { time: 0.78, color: { r: 0.25, g: 0.65, b: 1.0, a: 0.55 } },
            { time: 1, color: { r: 0.18, g: 0.45, b: 1.0, a: 0 } },
          ]
        : [
            { time: 0, color: { r: 1.0, g: 0.35, b: 0.32, a: 0 } },
            { time: 0.25, color: { r: 1.0, g: 0.48, b: 0.38, a: 0.9 } },
            { time: 0.78, color: { r: 1.0, g: 0.24, b: 0.28, a: 0.55 } },
            { time: 1, color: { r: 0.85, g: 0.15, b: 0.2, a: 0 } },
          ],
    });
    particles.addEmitter(emitter);
    emitters.push(emitter);
  });

  const qSpin = new Quaternion();
  const qTilt = new Quaternion();

  return {
    update: (time: number) => {
      for (let i = 0; i < animatedCrystals.length; i++) {
        const c = animatedCrystals[i];
        if (!c) continue;
        c.node.transform.position.y = Math.sin(time * c.bobSpeed + c.phase) * c.bobAmp;
        c.node.transform.rotation.fromAxisAngle(Vector3.UP, time * c.spinSpeed + c.phase);
        c.node.transform.markDirty();
      }

      for (let i = 0; i < halos.length; i++) {
        const h = halos[i];
        if (!h) continue;
        h.node.transform.position.y = h.baseY + Math.sin(time * 1.9 + h.phase) * h.bobAmp;
        qTilt.fromAxisAngle(h.tiltAxis, h.tiltAngle + Math.sin(time * 0.9 + h.phase) * 0.08);
        qSpin.fromAxisAngle(Vector3.UP, time * h.spinSpeed + h.phase);
        h.node.transform.rotation.multiplyQuaternions(qTilt, qSpin);
        h.node.transform.markDirty();
      }

      for (let i = 0; i < shards.length; i++) {
        const s = shards[i];
        if (!s) continue;
        const a = time * s.speed + s.phase;
        s.node.transform.setPosition(
          s.cx + Math.cos(a) * s.radius,
          s.cy + Math.sin(time * 2.2 + s.phase * 1.7) * s.bobAmp,
          s.cz + Math.sin(a) * s.radius,
        );
        s.node.transform.rotation.fromAxisAngle(Vector3.UP, -a * 2.0);
        s.node.transform.markDirty();
      }
    },
    appendBillboards: (out: InstancedBillboardBatch[]) => {
      for (let i = 0; i < emitters.length; i++) {
        const em = emitters[i];
        if (!em || em.activeCount <= 0) continue;
        out.push({
          id: em.id,
          instanceData: em.getActiveInstanceSlice(),
          instanceCount: em.activeCount,
          texture: sparkTex,
          blendMode: 'additive',
          softFadeDistance: 0.75,
        });
      }
    },
  };
}
