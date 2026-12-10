import { describe, expect, it } from 'vitest';
import {
  ANIMATION_TOKEN,
  AnimationClip,
  AnimationModule,
  AnimationPlayer,
  AnimationStateMachine,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';
import { PerspectiveCamera, TopDownCameraController } from '@ure/camera';
import { Engine, LogLevel, ManualClock, ManualFrameDriver } from '@ure/core';
import { ECS_TOKEN, EcsModule, defineComponent } from '@ure/ecs';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4, Vector3 } from '@ure/math';
import { PHYSICS_TOKEN, PhysicsModule, RigidBody, createHeightfieldShape } from '@ure/physics';
import {
  Material,
  MockRenderBackend,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  RendererModule,
} from '@ure/renderer-core';
import { Heightmap, HeightmapViewshedSolver } from '@ure/terrain';

const UnitComp = defineComponent<{ x: number; y: number; z: number; visible: boolean }>(
  'test.unit',
);

describe('Integration: High-Ground Viewshed + AnimationStateMachine + TopDownCamera + WorldOverlay', () => {
  it('runs a deterministic end-to-end elevation gameplay loop in headless Node', async () => {
    const clock = new ManualClock(0);
    const driver = new ManualFrameDriver();
    const backend = new MockRenderBackend();
    const engine = new Engine({
      clock,
      frameDriver: driver,
      config: {
        logLevel: LogLevel.Warn,
        initialViewport: { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      },
    });

    engine
      .registerModule(new EcsModule())
      .registerModule(new PhysicsModule())
      .registerModule(new AnimationModule({ updatePhase: 'update' }))
      .registerModule({
        name: 'mock-backend',
        provides: [RENDER_BACKEND_TOKEN],
        initialize: (ctx) => {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose: () => backend.dispose(),
      })
      .registerModule(new RendererModule());

    await engine.initialize();

    const ecs = engine.resolve(ECS_TOKEN);
    const physics = engine.resolve(PHYSICS_TOKEN);
    const animSys = engine.resolve(ANIMATION_TOKEN);
    const renderer = engine.resolve(RENDERER_TOKEN);

    // 1. Terraced 2-level heightmap (x <= 0: y=0, x >= 1: y=3)
    const n = 17;
    const heights = new Float32Array(n * n);
    for (let gz = 0; gz < n; gz++) {
      for (let gx = 0; gx < n; gx++) {
        const wx = -16 + (gx / (n - 1)) * 32;
        heights[gz * n + gx] = wx <= 0 ? 0 : wx >= 1 ? 3 : wx * 3;
      }
    }
    const hm = new Heightmap({
      widthSamples: n,
      depthSamples: n,
      worldWidth: 32,
      worldDepth: 32,
      heights,
    });
    physics.addBody(
      new RigidBody({
        id: 'terrain',
        shape: createHeightfieldShape({
          widthSamples: hm.widthSamples,
          depthSamples: hm.depthSamples,
          worldWidth: hm.worldWidth,
          worldDepth: hm.worldDepth,
          heights: hm.heights,
        }),
      }),
    );

    // 2. Dynamic world overlay texture + viewshed solver
    const grid = 32;
    const solver = new HeightmapViewshedSolver(hm, { gridWidth: grid, gridHeight: grid });
    const rgba = new Uint8Array(grid * grid * 4).fill(255);
    const overlayHandle = renderer.uploadTexture({
      id: 'overlay',
      width: grid,
      height: grid,
      format: 'rgba8',
      data: rgba,
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
    });
    renderer.environment.worldOverlay.enabled = true;
    renderer.environment.worldOverlay.texture = overlayHandle;

    // 3. AnimationStateMachine + TopDownCameraController
    const skel = new Skeleton('Hero', [{ name: 'Root', parentIndex: -1 }]);
    const player = new AnimationPlayer('hero', new SkeletonInstance(skel));
    const idle = new AnimationClip('Idle', 'Idle', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 1],
        values: [0, 0, 0, 0, 0.1, 0],
      }),
    ]);
    const walk = new AnimationClip('Walk', 'Walk', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 0.5],
        values: [0, 0, 0, 0, 0.3, 0],
      }),
    ]);
    player.addClip(idle).addClip(walk);
    animSys.register(player);

    const fsm = new AnimationStateMachine(player)
      .addState({ name: 'Idle', clipId: 'Idle' })
      .addState({ name: 'Walk', clipId: 'Walk' })
      .addTransition({ from: 'Idle', to: 'Walk', condition: (p) => p.getBool('moving') })
      .addTransition({ from: 'Walk', to: 'Idle', condition: (p) => !p.getBool('moving') })
      .start('Idle');

    const camera = new PerspectiveCamera();
    camera.applyViewport(engine.getViewport());
    const topDown = new TopDownCameraController({ target: { x: -4, y: 0, z: 0 } });

    // Enemy on high ground (5, 3, 0)
    const enemyEntity = ecs.createEntity();
    ecs.setComponent(enemyEntity, UnitComp, { x: 5, y: 3, z: 0, visible: false });

    const box = renderer.uploadMesh(createBoxGeometry({ id: 'hero-box' }));
    const mat = new Material({ id: 'hero-mat', shadingModel: 'pbr' });

    // Phase A: Hero stands on low ground (-4, 0) -> high-ground enemy is hidden, FSM Idle
    solver.evaluate([{ x: -4, z: 0, radius: 12, maxElevationGain: 1.0 }]);
    const enemyA = ecs.getComponent(enemyEntity, UnitComp);
    expect(enemyA).toBeDefined();
    if (!enemyA) throw new Error('Expected enemy component');
    enemyA.visible = solver.isVisible(enemyA.x, enemyA.z);
    expect(enemyA.visible).toBe(false);
    expect(fsm.currentState).toBe('Idle');

    // Phase B: Hero walks up onto high ground (3.5, 0) -> FSM transitions to Walk, overlay updates, enemy revealed!
    fsm.setBool('moving', true).update(1 / 60);
    expect(fsm.currentState).toBe('Walk');

    const vis = solver.evaluate([{ x: 3.5, z: 0, radius: 12, maxElevationGain: 1.0 }]);
    for (let i = 0; i < vis.length; i++) {
      rgba[i * 4] = Math.round((vis[i] ?? 0) * 255);
    }
    expect(renderer.updateTexture('overlay', rgba)).toBe(true);
    expect(backend.textureUpdates).toBe(1);

    enemyA.visible = solver.isVisible(enemyA.x, enemyA.z);
    expect(enemyA.visible).toBe(true);

    topDown.update(camera, {}, 1 / 60, { x: 3.5, y: 3, z: 0 }, true);
    const stats = renderer.renderFrame(camera.getViewSnapshot(), engine.getViewport(), [
      { mesh: box, material: mat, worldMatrix: new Matrix4().makeTranslation(3.5, 3, 0) },
    ]);
    expect(stats.opaqueCalls).toBe(1);

    // Context lost & restored keeps latest updated overlay texture registered cleanly
    backend.simulateContextLost();
    backend.simulateContextRestored();
    expect(backend.liveTextures.has('overlay')).toBe(true);
    expect(new Vector3(3.5, 3, 0).y).toBe(3);

    engine.dispose();
  });
});
