import type { PerspectiveCamera } from '@ure/camera';
import type { QualityTier, ViewportInput } from '@ure/core';
import type { Mesh } from '@ure/geometry';
import {
  type CoreBackendCandidate,
  type CoreEnvironment,
  type CoreFrameStats,
  type CoreGraphicsSession,
  type CoreRenderItem,
  type CubemapDesc,
  type CubemapHandle,
  type MeshHandle,
  type TextureDesc,
  type TextureHandle,
  createCoreGraphicsSession,
} from '@ure/renderer-core';
import { type ColorInput, MeshObject, type Vec3Tuple, parseColor } from './helpers';
import { OrbitController, type OrbitOptions } from './orbit';

export interface GraphicsBaseOptions {
  readonly canvas: HTMLCanvasElement;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly maxDpr?: number | undefined;
  readonly quality?: QualityTier | undefined;
  /** Automatically observe canvas CSS resize (default `true` in browsers). */
  readonly autoResize?: boolean | undefined;
  readonly background?: ColorInput | undefined;
  readonly antialias?: boolean | undefined;
  readonly preserveDrawingBuffer?: boolean | undefined;
  readonly onValidationError?: ((message: string) => void) | undefined;
}

export interface LightOptions {
  readonly direction?: Vec3Tuple | undefined;
  readonly color?: ColorInput | undefined;
  readonly intensity?: number | undefined;
  readonly ambient?: number | undefined;
  readonly castShadow?: boolean | undefined;
}

function measureCanvas(
  canvas: HTMLCanvasElement,
  width?: number,
  height?: number,
  maxDpr: number = 2,
): ViewportInput {
  const rect =
    typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
  const logicalWidth = Math.max(1, Math.round(width ?? (rect?.width || canvas.width || 640)));
  const logicalHeight = Math.max(1, Math.round(height ?? (rect?.height || canvas.height || 360)));
  const rawDpr =
    typeof globalThis.devicePixelRatio === 'number' && globalThis.devicePixelRatio > 0
      ? globalThis.devicePixelRatio
      : 1;
  return { logicalWidth, logicalHeight, devicePixelRatio: Math.min(rawDpr, maxDpr) };
}

/**
 * High-level, JS & TS friendly graphics facade wrapping `CoreGraphicsSession`.
 */
export class SevenGraphics {
  public readonly session: CoreGraphicsSession;
  public readonly canvas: HTMLCanvasElement;

  private readonly maxDpr: number;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastTimeMs = 0;
  private readonly orbits = new Set<OrbitController>();
  private readonly renderBuffer: CoreRenderItem[] = [];
  private disposed = false;

  public constructor(
    session: CoreGraphicsSession,
    canvas: HTMLCanvasElement,
    maxDpr: number,
    autoResize: boolean,
  ) {
    this.session = session;
    this.canvas = canvas;
    this.maxDpr = maxDpr;

    if (autoResize && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.disposed) this.resize();
      });
      this.resizeObserver.observe(canvas);
    }
  }

  public get backendId(): string {
    return this.session.backendId;
  }

  public get deviceInfo(): string {
    return this.session.deviceInfo;
  }

  public get fallbackUsed(): boolean {
    return this.session.fallbackUsed;
  }

  public get environment(): CoreEnvironment {
    return this.session.environment;
  }

  public get width(): number {
    return this.session.viewport.logicalWidth;
  }

  public get height(): number {
    return this.session.viewport.logicalHeight;
  }

  public setBackground(color: ColorInput): this {
    const c = parseColor(color);
    Object.assign(this.session.environment.clearColor, c);
    return this;
  }

  public setLight(options: LightOptions): this {
    const env = this.session.environment;
    if (options.direction) {
      const [x, y, z] = options.direction;
      const len = Math.hypot(x, y, z) || 1;
      Object.assign(env.sun.direction, { x: x / len, y: y / len, z: z / len });
    }
    if (options.color !== undefined) {
      Object.assign(env.sun.color, parseColor(options.color));
    }
    if (options.intensity !== undefined) env.sun.intensity = options.intensity;
    if (options.ambient !== undefined) env.ambient.intensity = options.ambient;
    if (options.castShadow !== undefined) {
      env.sun.castShadow = options.castShadow;
      env.shadows.enabled = options.castShadow;
    }
    return this;
  }

  public uploadMesh(mesh: Mesh): MeshHandle {
    return this.session.uploadMesh(mesh);
  }

  public uploadTexture(desc: TextureDesc): TextureHandle {
    return this.session.uploadTexture(desc);
  }

  public uploadCubemap(desc: CubemapDesc): CubemapHandle {
    return this.session.uploadCubemap(desc);
  }

  public resize(width?: number, height?: number): void {
    const vp = measureCanvas(this.canvas, width, height, this.maxDpr);
    this.session.resize(vp);
  }

  public attachOrbit(camera: PerspectiveCamera, options?: OrbitOptions): OrbitController {
    const ctrl = new OrbitController(this.canvas, camera, options);
    this.orbits.add(ctrl);
    return ctrl;
  }

  public render(
    camera: PerspectiveCamera,
    items: readonly (MeshObject | CoreRenderItem)[],
  ): CoreFrameStats {
    camera.setClipDepth(this.session.clipDepth);
    camera.applyViewport(this.session.viewport);
    camera.updateMatrices();

    this.renderBuffer.length = 0;
    for (const item of items) {
      if (item instanceof MeshObject) {
        if (item.visible) this.renderBuffer.push(item.toRenderItem());
      } else {
        this.renderBuffer.push(item);
      }
    }
    return this.session.render({
      camera: camera.getViewSnapshot(),
      items: this.renderBuffer,
    });
  }

  public startLoop(onFrame: (dtSeconds: number, elapsedSeconds: number) => void): void {
    this.stopLoop();
    const startMs = performance.now();
    this.lastTimeMs = startMs;
    const tick = (nowMs: number) => {
      if (this.disposed || this.rafId === null) return;
      const dt = Math.min(Math.max((nowMs - this.lastTimeMs) / 1000, 0), 0.1);
      this.lastTimeMs = nowMs;
      onFrame(dt, (nowMs - startMs) / 1000);
      if (!this.disposed && this.rafId !== null) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    for (const ctrl of this.orbits) ctrl.dispose();
    this.orbits.clear();
    this.session.dispose();
  }
}

export async function createGraphicsWithBackends(
  options: GraphicsBaseOptions,
  backends: readonly CoreBackendCandidate[],
): Promise<SevenGraphics> {
  if (!options || !options.canvas) {
    throw new TypeError('createGraphics({ canvas }) requires a valid HTMLCanvasElement.');
  }
  const maxDpr = options.maxDpr ?? 2;
  const viewport = measureCanvas(options.canvas, options.width, options.height, maxDpr);
  const session = await createCoreGraphicsSession({
    backends,
    viewport,
    quality: options.quality ?? 'quality',
  });

  // Clean, ready-to-shoot studio PBR defaults (ACES + soft sky/ground ambient + directional sun)
  const env = session.environment;
  Object.assign(
    env.clearColor,
    options.background !== undefined
      ? parseColor(options.background)
      : { r: 0.05, g: 0.07, b: 0.1, a: 1 },
  );
  Object.assign(env.ambient.skyColor, { r: 0.55, g: 0.68, b: 0.88, a: 1 });
  Object.assign(env.ambient.groundColor, { r: 0.18, g: 0.16, b: 0.15, a: 1 });
  env.ambient.intensity = 0.35;
  env.ambient.iblIntensity = 0.8;
  Object.assign(env.sun.direction, { x: 0.5, y: 0.78, z: 0.38 });
  Object.assign(env.sun.color, { r: 1, g: 0.96, b: 0.9, a: 1 });
  env.sun.intensity = 2.4;
  env.postProcess.enabled = true;
  env.postProcess.toneMapping = 'aces';
  env.postProcess.exposure = 1.0;

  return new SevenGraphics(session, options.canvas, maxDpr, options.autoResize ?? true);
}
