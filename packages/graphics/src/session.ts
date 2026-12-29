import type { PerspectiveCamera } from '@ure/camera';
import type { QualityTier } from '@ure/core';
import type { Mesh } from '@ure/geometry';
import type {
  CubemapDesc,
  CubemapHandle,
  MeshHandle,
  TextureDesc,
  TextureHandle,
} from '@ure/renderer-core/contract';
import {
  type CoreBackendCandidate,
  type CoreEnvironment,
  type CoreFrameStats,
  type CoreGraphicsSession,
  type CoreMaterial,
  type CoreRenderItem,
  createCoreGraphicsSession,
} from '@ure/renderer-core/session';
import {
  type ColorInput,
  type MeshObjectOptions,
  type NodeOptions,
  MeshObject,
  SceneGroup,
  type Vec3Tuple,
  parseColor,
} from './helpers';
import { OrbitController, type OrbitOptions } from './orbit';
import {
  assertEnum,
  assertFiniteNumber,
  assertPlainObject,
  assertVec3,
  measureCanvas,
  resolveCanvas,
} from './validate';

const QUALITY_TIERS = ['performance', 'balanced', 'quality'] as const;

export interface GraphicsBaseOptions {
  /** Target `<canvas>` element or CSS selector string (e.g. `'#app'`). */
  readonly canvas: HTMLCanvasElement | string;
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

  private assertAlive(method: string): void {
    if (this.disposed) {
      throw new Error(`SevenGraphics.${method}(): instance has been disposed.`);
    }
  }

  public setBackground(color: ColorInput): this {
    this.assertAlive('setBackground');
    const c = parseColor(color);
    Object.assign(this.session.environment.clearColor, c);
    return this;
  }

  public setLight(options: LightOptions): this {
    this.assertAlive('setLight');
    assertPlainObject(
      options,
      'gfx.setLight(options)',
      '{ direction: [0.5, 0.8, 0.4], intensity: 2.4 }',
    );
    const env = this.session.environment;
    if (options.direction !== undefined) {
      const [x, y, z] = assertVec3(options.direction, 'setLight.direction');
      const len = Math.hypot(x, y, z);
      if (len === 0) {
        throw new RangeError('setLight.direction must be a non-zero vector.');
      }
      Object.assign(env.sun.direction, { x: x / len, y: y / len, z: z / len });
    }
    if (options.color !== undefined) {
      Object.assign(env.sun.color, parseColor(options.color));
    }
    if (options.intensity !== undefined) {
      env.sun.intensity = assertFiniteNumber(options.intensity, 'setLight.intensity', { min: 0 });
    }
    if (options.ambient !== undefined) {
      env.ambient.intensity = assertFiniteNumber(options.ambient, 'setLight.ambient', { min: 0 });
    }
    if (options.castShadow !== undefined) {
      env.sun.castShadow = Boolean(options.castShadow);
      env.shadows.enabled = Boolean(options.castShadow);
    }
    return this;
  }

  public uploadMesh(mesh: Mesh): MeshHandle {
    this.assertAlive('uploadMesh');
    if (!mesh || typeof mesh !== 'object') {
      throw new TypeError(
        'gfx.uploadMesh(mesh) requires a valid geometry Mesh (e.g. from createBox/createSphere).',
      );
    }
    return this.session.uploadMesh(mesh);
  }

  /** Convenience one-liner: upload geometry and wrap it in a positioned `MeshObject`. */
  public createMesh(mesh: Mesh, material: CoreMaterial, options?: MeshObjectOptions): MeshObject {
    const handle = this.uploadMesh(mesh);
    return new MeshObject(handle, material, options);
  }

  public createGroup(options?: NodeOptions): SceneGroup {
    this.assertAlive('createGroup');
    return new SceneGroup(options);
  }

  public setMsaa(samples: 1 | 4): this {
    this.assertAlive('setMsaa');
    this.session.environment.postProcess.msaaSamples = samples >= 4 ? 4 : 1;
    return this;
  }

  public destroyMesh(id: string): void {
    this.assertAlive('destroyMesh');
    this.session.destroyMesh(id);
  }

  public updateMeshVertices(id: string, primitiveIndex: number, vertexData: Float32Array): boolean {
    this.assertAlive('updateMeshVertices');
    return this.session.updateMeshVertices(id, primitiveIndex, vertexData);
  }

  public uploadTexture(desc: TextureDesc): TextureHandle {
    this.assertAlive('uploadTexture');
    assertPlainObject(desc, 'gfx.uploadTexture(desc)');
    return this.session.uploadTexture(desc);
  }

  public updateTexture(id: string, data: Uint8Array): boolean {
    this.assertAlive('updateTexture');
    return this.session.updateTexture(id, data);
  }

  public destroyTexture(id: string): void {
    this.assertAlive('destroyTexture');
    this.session.destroyTexture(id);
  }

  public uploadCubemap(desc: CubemapDesc): CubemapHandle {
    this.assertAlive('uploadCubemap');
    assertPlainObject(desc, 'gfx.uploadCubemap(desc)');
    return this.session.uploadCubemap(desc);
  }

  public destroyCubemap(id: string): void {
    this.assertAlive('destroyCubemap');
    this.session.destroyCubemap(id);
  }

  public resize(width?: number, height?: number): void {
    this.assertAlive('resize');
    if (width !== undefined) assertFiniteNumber(width, 'gfx.resize.width', { gt: 0 });
    if (height !== undefined) assertFiniteNumber(height, 'gfx.resize.height', { gt: 0 });
    const vp = measureCanvas(this.canvas, width, height, this.maxDpr);
    this.session.resize(vp);
  }

  public attachOrbit(camera: PerspectiveCamera, options?: OrbitOptions): OrbitController {
    this.assertAlive('attachOrbit');
    const ctrl = new OrbitController(this.canvas, camera, options);
    this.orbits.add(ctrl);
    return ctrl;
  }

  public render(
    camera: PerspectiveCamera,
    items: readonly (SceneGroup | CoreRenderItem)[],
  ): CoreFrameStats {
    this.assertAlive('render');
    if (!camera || typeof camera.getViewSnapshot !== 'function') {
      throw new TypeError(
        'gfx.render(camera, items): camera must be created with createCamera() or PerspectiveCamera.',
      );
    }
    if (!Array.isArray(items)) {
      throw new TypeError(
        'gfx.render(camera, items): items must be an array, e.g. gfx.render(camera, [mesh]).',
      );
    }
    camera.setClipDepth(this.session.clipDepth);
    camera.applyViewport(this.session.viewport);
    camera.updateMatrices();

    this.renderBuffer.length = 0;
    for (const item of items) {
      if (item instanceof SceneGroup) {
        item.collectRenderItems(this.renderBuffer);
      } else if (item && typeof item === 'object') {
        this.renderBuffer.push(item);
      } else {
        throw new TypeError(
          'gfx.render(camera, items): each item must be a MeshObject, SceneGroup, or CoreRenderItem.',
        );
      }
    }
    return this.session.render({
      camera: camera.getViewSnapshot(),
      items: this.renderBuffer,
    });
  }

  public startLoop(onFrame: (dtSeconds: number, elapsedSeconds: number) => void): void {
    this.assertAlive('startLoop');
    if (typeof onFrame !== 'function') {
      throw new TypeError('gfx.startLoop(onFrame): onFrame must be a callback function.');
    }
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
  assertPlainObject(options, 'createGraphics(options)', '{ canvas: "#app" }');
  const canvas = resolveCanvas(options.canvas);
  if (options.width !== undefined) {
    assertFiniteNumber(options.width, 'createGraphics.width', { gt: 0 });
  }
  if (options.height !== undefined) {
    assertFiniteNumber(options.height, 'createGraphics.height', { gt: 0 });
  }
  const maxDpr =
    options.maxDpr !== undefined
      ? assertFiniteNumber(options.maxDpr, 'createGraphics.maxDpr', { gt: 0 })
      : 2;
  const quality =
    options.quality !== undefined
      ? assertEnum(options.quality, QUALITY_TIERS, 'createGraphics.quality')
      : 'quality';
  const viewport = measureCanvas(canvas, options.width, options.height, maxDpr);

  let session: CoreGraphicsSession;
  try {
    session = await createCoreGraphicsSession({
      backends,
      viewport,
      quality,
    });
  } catch (err) {
    const names = backends.map((b) => b.id).join(', ') || 'none';
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to initialize Seven Graphics (tried backends: ${names}). ` +
        `Ensure WebGPU or WebGL2 is enabled in this browser/device. Details: ${detail}`,
    );
  }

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

  return new SevenGraphics(session, canvas, maxDpr, options.autoResize ?? true);
}
