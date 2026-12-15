import { bench, describe } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { AABB, Vector3 } from '@ure/math';
import { ParticleEmitter, ParticleSystem, createEmberFountainConfig } from '@ure/particles';
import { PhysicsWorld, createBoxShape, createPlaneShape, createSphereShape } from '@ure/physics';
import { Scene, type VisibleRenderableItem } from '@ure/scene';
import { STITCH_EAST, generateProceduralHeightmap, runTerrainChunkWorkerJob } from '@ure/terrain';

describe('M7 Stress & Mobile Optimization Benchmarks', () => {
  // 1. 1,000-node Scene Graph hierarchy transform propagation + frustum culling
  const scene = new Scene('stress-1000');
  const unitBounds = new AABB({ x: -0.5, y: -0.5, z: -0.5 }, { x: 0.5, y: 0.5, z: 0.5 });
  for (let i = 0; i < 1000; i++) {
    const x = (i % 40) * 1.5 - 30;
    const z = Math.floor(i / 40) * 1.5 - 20;
    const node = scene.createNode({
      id: `n-${i}`,
      name: `Node${i}`,
      renderable: { meshId: 'box', materialId: 'pbr', localBounds: unitBounds },
    });
    node.transform.setPosition(x, 0.5, z);
  }
  const vp = computeViewportMetrics(
    { logicalWidth: 390, logicalHeight: 844, devicePixelRatio: 2 },
    QUALITY_PRESETS.balanced,
  );
  const cam = new PerspectiveCamera({ position: { x: 0, y: 12, z: 24 } })
    .lookAt(Vector3.ZERO)
    .applyViewport(vp);
  const visBuf: VisibleRenderableItem[] = [];

  bench('Scene: 1,000 nodes transform + frustum cull', () => {
    scene.updateWorldMatrices();
    scene.collectVisibleRenderables(visBuf, cam.frustum);
  });

  // 2. 120 dynamic rigid bodies stress step
  // Preserved verbatim for historical URE-0005 comparison; separated active vs natural-sleep
  // 120-body workloads live in tests/performance/physics.bench.ts (URE-0012).
  const physics = new PhysicsWorld();
  physics.addBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) });
  for (let i = 0; i < 120; i++) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    physics.addBody({
      id: `b-${i}`,
      shape: i % 2 === 0 ? createBoxShape(0.4, 0.4, 0.4) : createSphereShape(0.4),
      position: { x: (col - 5) * 1.2, y: 1 + row * 1.1, z: (row - 6) * 1.2 },
      mass: 1,
    });
  }

  bench('Physics: 120 dynamic rigid bodies fixed step (1/60s)', () => {
    physics.step(1 / 60);
  });

  // 3. 4,000 GPU-instanced CPU-simulated particles
  const pSys = new ParticleSystem();
  pSys.applyQualityProfile(QUALITY_PRESETS.quality);
  const emitter = new ParticleEmitter({
    ...createEmberFountainConfig('stress-embers', { x: 0, y: 0, z: 0 }),
    maxParticles: 4000,
    emissionRate: 0,
  });
  pSys.addEmitter(emitter);
  emitter.burst(4000);

  bench('Particles: 4,000 active particles SoA update + pack', () => {
    pSys.update(1 / 60);
    if (emitter.activeCount < 3500) emitter.burst(4000 - emitter.activeCount);
  });

  // 4. Off-thread terrain chunk worker job (33x33 heightmap -> stitched 16x16 chunk)
  const hm = generateProceduralHeightmap({
    cellsX: 32,
    cellsZ: 32,
    worldWidth: 32,
    worldDepth: 32,
    seed: 42,
    maxHeight: 6,
  });

  bench('Worker Job: Stitched 16x16 TerrainChunk mesh generation', () => {
    runTerrainChunkWorkerJob({
      heights: hm.heights,
      widthSamples: hm.widthSamples,
      depthSamples: hm.depthSamples,
      worldWidth: hm.worldWidth,
      worldDepth: hm.worldDepth,
      chunkOptions: {
        id: 'bench-chunk',
        startCellX: 0,
        startCellZ: 0,
        cellsX: 16,
        cellsZ: 16,
        lod: 0,
        stitchMask: STITCH_EAST,
      },
    });
  });
});
