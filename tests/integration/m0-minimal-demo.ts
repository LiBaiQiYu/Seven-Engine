import {
  Engine,
  type EngineContext,
  type EngineModule,
  LogLevel,
  ManualClock,
  ManualFrameDriver,
  type ViewportMetrics,
  createModuleToken,
} from '@ure/core';
import {
  AABB,
  Frustum,
  Matrix4,
  Quaternion,
  SeededRandom,
  Transform,
  Vector3,
  degToRad,
} from '@ure/math';

interface OrbitStateContract {
  readonly transform: Transform;
  getTickCount(): number;
}

const ORBIT_CONTRACT = createModuleToken<OrbitStateContract>('ure.demo.orbit');

class OrbitSimulationModule implements EngineModule {
  public readonly name = 'orbit-simulation';
  public readonly provides = [ORBIT_CONTRACT] as const;

  private readonly transform = new Transform({ x: 3, y: 0, z: 0 });
  private readonly rotation = new Quaternion();
  private readonly rng = new SeededRandom(7);
  private angle = 0;
  private ticks = 0;

  public initialize(context: EngineContext): void {
    context.registerService(ORBIT_CONTRACT, {
      transform: this.transform,
      getTickCount: () => this.ticks,
    });
    context.logger.info('Orbit simulation service published.');
  }

  public fixedUpdate(fixedDeltaTime: number): void {
    this.angle += fixedDeltaTime * (1.5 + this.rng.nextFloat() * 0.05);
    this.transform.setPosition(Math.cos(this.angle) * 3, 0.5, Math.sin(this.angle) * 3);
    this.rotation.fromAxisAngle(Vector3.UP, this.angle);
    this.transform.setRotation(this.rotation);
    this.ticks++;
  }

  public dispose(): void {
    // Cleanup simulation resources
  }
}

class HeadlessViewportCameraModule implements EngineModule {
  public readonly name = 'headless-viewport-camera';
  public readonly requires = [ORBIT_CONTRACT] as const;

  private orbit: OrbitStateContract | null = null;
  private readonly view = new Matrix4();
  private readonly proj = new Matrix4();
  private readonly vp = new Matrix4();
  private readonly frustum = new Frustum();
  private readonly bounds = new AABB();
  private unsubResize: (() => void) | null = null;
  private unsubQuality: (() => void) | null = null;
  private logger: EngineContext['logger'] | null = null;
  private visibleFrames = 0;

  public initialize(context: EngineContext): void {
    this.orbit = context.resolve(ORBIT_CONTRACT);
    this.logger = context.logger;
    this.view.lookAt({ x: 0, y: 4, z: 10 }, Vector3.ZERO, Vector3.UP);
    this.updateViewport(context.getViewport());

    this.unsubResize = context.events.on('display:resized', ({ viewport }) => {
      this.updateViewport(viewport);
    });
    this.unsubQuality = context.events.on('display:quality-changed', ({ viewport }) => {
      this.updateViewport(viewport);
    });
  }

  public render(_alpha: number): void {
    if (!this.orbit) return;
    const m = this.orbit.transform.getLocalMatrix();
    this.bounds
      .set({ x: -0.5, y: -0.5, z: -0.5 }, { x: 0.5, y: 0.5, z: 0.5 })
      .transformByMatrix4(m);
    if (this.frustum.intersectsAABB(this.bounds)) {
      this.visibleFrames++;
    }
  }

  public dispose(): void {
    this.unsubResize?.();
    this.unsubQuality?.();
    this.logger?.info(`Disposed after ${this.visibleFrames} visible rendered frame(s).`);
    this.orbit = null;
  }

  private updateViewport(vp: ViewportMetrics): void {
    this.proj.perspective(degToRad(60), vp.aspectRatio, 0.1, 100);
    this.vp.multiplyMatrices(this.proj, this.view);
    this.frustum.setFromViewProjection(this.vp);
    this.logger?.info(
      `Viewport adapted: ${vp.logicalWidth}x${vp.logicalHeight} (${vp.orientation}), effectiveDPR=${vp.effectiveDpr}, buffer=${vp.physicalWidth}x${vp.physicalHeight}`,
    );
  }
}

async function runDemo(): Promise<void> {
  const clock = new ManualClock(0);
  const driver = new ManualFrameDriver(0);

  const engine = new Engine({
    config: {
      logLevel: LogLevel.Info,
      fixedDeltaTime: 1 / 60,
      qualityTier: 'balanced',
      initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 2 },
    },
    clock,
    frameDriver: driver,
  });

  engine
    .registerModule(new HeadlessViewportCameraModule())
    .registerModule(new OrbitSimulationModule());

  await engine.initialize();
  engine.start();

  // Run 10 frames at 60Hz
  for (let i = 0; i < 10; i++) {
    clock.advance(1000 / 60);
    driver.stepTo(clock.now());
  }

  // Adapt to a portrait notched phone and lower quality tier
  engine.resizeViewport({
    logicalWidth: 390,
    logicalHeight: 844,
    devicePixelRatio: 3,
    safeArea: { top: 59, bottom: 34 },
  });
  engine.setQualityTier('performance');

  // Simulate a 10-second browser tab switch pause & safe resume
  engine.pause();
  clock.advance(10_000);
  driver.stepTo(clock.now());
  engine.resume();
  clock.advance(1000 / 60);
  driver.stepTo(clock.now());

  const finalState = engine.resolve(ORBIT_CONTRACT);
  const pos = finalState.transform.position;
  engine.logger.info(
    `Simulation summary: ticks=${finalState.getTickCount()}, simTime=${engine.time.simulationTime.toFixed(4)}s, pos=(${pos.x.toFixed(3)}, ${pos.y.toFixed(3)}, ${pos.z.toFixed(3)})`,
  );

  engine.dispose();
}

void runDemo();
