import { describe, expect, it } from 'vitest';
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

interface SimulationStateContract {
  readonly transform: Transform;
  readonly previousPosition: Vector3;
  getTicks(): number;
}

const SIMULATION_TOKEN = createModuleToken<SimulationStateContract>('ure.test.simulation');

class OrbitSimulationModule implements EngineModule {
  public readonly name = 'orbit-simulation';
  public readonly provides = [SIMULATION_TOKEN] as const;

  private readonly transform = new Transform({ x: 2, y: 0, z: 0 });
  private readonly previousPosition = new Vector3(2, 0, 0);
  private readonly stepQuat = new Quaternion();
  private readonly rng = new SeededRandom(2026);
  private angle = 0;
  private tickCount = 0;
  public disposedOrder: string[];

  public constructor(disposedOrder: string[]) {
    this.disposedOrder = disposedOrder;
  }

  public initialize(context: EngineContext): void {
    context.registerService(SIMULATION_TOKEN, {
      transform: this.transform,
      previousPosition: this.previousPosition,
      getTicks: () => this.tickCount,
    });
  }

  public fixedUpdate(fixedDeltaTime: number): void {
    this.previousPosition.copy(this.transform.position);
    this.angle += fixedDeltaTime * (1 + this.rng.nextFloat() * 0.01);
    this.transform.setPosition(Math.cos(this.angle) * 2, 0, Math.sin(this.angle) * 2);
    this.stepQuat.fromAxisAngle(Vector3.UP, this.angle);
    this.transform.setRotation(this.stepQuat);
    this.tickCount++;
  }

  public dispose(): void {
    this.disposedOrder.push(this.name);
  }
}

class ResponsiveViewModule implements EngineModule {
  public readonly name = 'responsive-view';
  public readonly requires = [SIMULATION_TOKEN] as const;

  private sim: SimulationStateContract | null = null;
  private readonly viewMatrix = new Matrix4();
  private readonly projMatrix = new Matrix4();
  private readonly vpMatrix = new Matrix4();
  private readonly frustum = new Frustum();
  private readonly interpolatedPos = new Vector3();
  private readonly targetBounds = new AABB();
  private unsubResize: (() => void) | null = null;
  private unsubQuality: (() => void) | null = null;

  public lastViewport: ViewportMetrics | null = null;
  public lastTargetVisible = false;
  public renderFrames = 0;
  public disposedOrder: string[];

  public constructor(disposedOrder: string[]) {
    this.disposedOrder = disposedOrder;
  }

  public initialize(context: EngineContext): void {
    this.sim = context.resolve(SIMULATION_TOKEN);
    this.viewMatrix.lookAt({ x: 0, y: 3, z: 8 }, Vector3.ZERO, Vector3.UP);
    this.applyViewport(context.getViewport());

    this.unsubResize = context.events.on('display:resized', ({ viewport }) => {
      this.applyViewport(viewport);
    });
    this.unsubQuality = context.events.on('display:quality-changed', ({ viewport }) => {
      this.applyViewport(viewport);
    });
  }

  public render(alpha: number): void {
    if (!this.sim) return;
    this.interpolatedPos.lerpVectors(this.sim.previousPosition, this.sim.transform.position, alpha);
    this.targetBounds.setFromCenterAndHalfExtents(this.interpolatedPos, { x: 0.5, y: 0.5, z: 0.5 });
    this.lastTargetVisible = this.frustum.intersectsAABB(this.targetBounds);
    this.renderFrames++;
  }

  public dispose(): void {
    this.unsubResize?.();
    this.unsubQuality?.();
    this.sim = null;
    this.disposedOrder.push(this.name);
  }

  private applyViewport(viewport: ViewportMetrics): void {
    this.lastViewport = viewport;
    this.projMatrix.perspective(degToRad(60), viewport.aspectRatio, 0.1, 100, 'minus-one-to-one');
    this.vpMatrix.multiplyMatrices(this.projMatrix, this.viewMatrix);
    this.frustum.setFromViewProjection(this.vpMatrix, 'minus-one-to-one');
  }
}

describe('Integration: Engine lifecycle + @ure/math + responsive multi-device viewport', () => {
  it('runs end-to-end simulation, tab-switch pause/resume recovery, device resize, and reverse disposal', async () => {
    const disposedOrder: string[] = [];
    const clock = new ManualClock(0);
    const driver = new ManualFrameDriver(0);

    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        fixedDeltaTime: 1 / 60,
        maxFrameDelta: 0.1,
        maxFixedStepsPerFrame: 4,
        qualityTier: 'balanced',
        initialViewport: { logicalWidth: 1920, logicalHeight: 1080, devicePixelRatio: 2 },
      },
      clock,
      frameDriver: driver,
    });

    const simMod = new OrbitSimulationModule(disposedOrder);
    const viewMod = new ResponsiveViewModule(disposedOrder);

    // Register dependent view module BEFORE simulation module to verify token resolution
    engine.registerModule(viewMod).registerModule(simMod);
    await engine.initialize();
    expect(engine.getModuleInitializationOrder()).toEqual(['orbit-simulation', 'responsive-view']);

    engine.start();

    // Advance 6 frames at 16.67ms each (~6 fixed steps)
    for (let i = 0; i < 6; i++) {
      clock.advance(1000 / 60);
      driver.stepTo(clock.now());
    }
    expect(engine.resolve(SIMULATION_TOKEN).getTicks()).toBeGreaterThanOrEqual(5);
    expect(viewMod.lastTargetVisible).toBe(true);
    expect(viewMod.renderFrames).toBe(6);

    // Simulate mobile portrait screen with notch + switching to performance tier
    engine.resizeViewport({
      logicalWidth: 390,
      logicalHeight: 844,
      devicePixelRatio: 3,
      safeArea: { top: 59, bottom: 34 },
    });
    expect(viewMod.lastViewport?.orientation).toBe('portrait');
    expect(viewMod.lastViewport?.effectiveDpr).toBe(2); // balanced maxDpr = 2

    engine.setQualityTier('performance');
    expect(viewMod.lastViewport?.effectiveDpr).toBe(1.5); // performance maxDpr = 1.5

    // Simulate browser tab pause for 15 seconds then resume -> zero spike
    const ticksBeforePause = engine.time.fixedTickCount;
    engine.pause();
    clock.advance(15_000);
    driver.stepTo(clock.now());
    expect(engine.time.fixedTickCount).toBe(ticksBeforePause);

    engine.resume();
    clock.advance(1000 / 60);
    driver.stepTo(clock.now());
    expect(engine.time.fixedTickCount).toBe(ticksBeforePause + 1);

    // Clean disposal in reverse dependency order
    engine.dispose();
    expect(engine.state).toBe('disposed');
    expect(disposedOrder).toEqual(['responsive-view', 'orbit-simulation']);
  });
});
