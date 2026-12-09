import type { ViewportMetrics } from '@ure/core';
import { type ClipSpaceDepth, Frustum, Matrix4, type Ray, type Vec3Like, Vector3 } from '@ure/math';

export type CameraProjectionKind = 'perspective' | 'orthographic';

/**
 * Backend-agnostic read-only camera snapshot consumed by renderers and culling systems.
 */
export interface CameraViewSnapshot {
  readonly projectionKind: CameraProjectionKind;
  readonly viewMatrix: Matrix4;
  readonly projectionMatrix: Matrix4;
  readonly viewProjectionMatrix: Matrix4;
  readonly inverseViewProjectionMatrix: Matrix4;
  readonly frustum: Frustum;
  readonly worldPosition: Vector3;
  readonly near: number;
  readonly far: number;
  readonly aspectRatio: number;
  readonly clipDepth: ClipSpaceDepth;
}

export interface CameraBaseOptions {
  readonly position?: Vec3Like | undefined;
  readonly target?: Vec3Like | undefined;
  readonly up?: Vec3Like | undefined;
  readonly near?: number | undefined;
  readonly far?: number | undefined;
  readonly aspect?: number | undefined;
  readonly clipDepth?: ClipSpaceDepth | undefined;
}

/**
 * Shared projection-agnostic camera base (1-level hierarchy per ADR-0003).
 * Handles view/projection/frustum caching and multi-device screen <-> world ray/point transforms.
 */
export abstract class CameraBase {
  public abstract readonly projectionKind: CameraProjectionKind;

  public readonly position: Vector3;
  public readonly target: Vector3;
  public readonly up: Vector3;

  protected _near: number;
  protected _far: number;
  protected _aspect: number;
  protected _clipDepth: ClipSpaceDepth;

  protected readonly _viewMatrix = new Matrix4();
  protected readonly _projectionMatrix = new Matrix4();
  protected readonly _viewProjectionMatrix = new Matrix4();
  protected readonly _inverseViewProjectionMatrix = new Matrix4();
  protected readonly _frustum = new Frustum();

  protected viewDirty = true;
  protected projectionDirty = true;

  private readonly scratchNear = new Vector3();
  private readonly scratchFar = new Vector3();

  protected constructor(options: CameraBaseOptions = {}) {
    this.position = new Vector3().copy(options.position ?? { x: 0, y: 0, z: 5 });
    this.target = new Vector3().copy(options.target ?? Vector3.ZERO);
    this.up = new Vector3().copy(options.up ?? Vector3.UP);
    this._near = options.near ?? 0.1;
    this._far = options.far ?? 1000;
    this._aspect = options.aspect ?? 16 / 9;
    this._clipDepth = options.clipDepth ?? 'minus-one-to-one';
  }

  public get near(): number {
    return this._near;
  }

  public get far(): number {
    return this._far;
  }

  public get aspectRatio(): number {
    return this._aspect;
  }

  public get clipDepth(): ClipSpaceDepth {
    return this._clipDepth;
  }

  public get viewMatrix(): Matrix4 {
    this.updateMatrices();
    return this._viewMatrix;
  }

  public get projectionMatrix(): Matrix4 {
    this.updateMatrices();
    return this._projectionMatrix;
  }

  public get viewProjectionMatrix(): Matrix4 {
    this.updateMatrices();
    return this._viewProjectionMatrix;
  }

  public get frustum(): Frustum {
    this.updateMatrices();
    return this._frustum;
  }

  public setPosition(x: number, y: number, z: number): this {
    this.position.set(x, y, z);
    this.viewDirty = true;
    return this;
  }

  public lookAt(target: Vec3Like, up?: Vec3Like): this {
    this.target.copy(target);
    if (up) {
      this.up.copy(up);
    }
    this.viewDirty = true;
    return this;
  }

  public setClipPlanes(near: number, far: number): this {
    this._near = near;
    this._far = far;
    this.projectionDirty = true;
    return this;
  }

  public setClipDepth(clipDepth: ClipSpaceDepth): this {
    if (this._clipDepth !== clipDepth) {
      this._clipDepth = clipDepth;
      this.projectionDirty = true;
    }
    return this;
  }

  /** Adapt camera projection aspect ratio to any device `ViewportMetrics`. */
  public applyViewport(viewport: ViewportMetrics): this {
    if (Math.abs(this._aspect - viewport.aspectRatio) > 1e-6) {
      this._aspect = viewport.aspectRatio;
      this.projectionDirty = true;
    }
    return this;
  }

  public markViewDirty(): void {
    this.viewDirty = true;
  }

  public markProjectionDirty(): void {
    this.projectionDirty = true;
  }

  /** Recompute view, projection, combined VP, inverse VP, and frustum planes if dirty. */
  public updateMatrices(force: boolean = false): void {
    const updateView = force || this.viewDirty;
    const updateProj = force || this.projectionDirty;

    if (updateView) {
      this._viewMatrix.lookAt(this.position, this.target, this.up);
      this.viewDirty = false;
    }
    if (updateProj) {
      this.buildProjectionMatrix(this._projectionMatrix);
      this.projectionDirty = false;
    }
    if (updateView || updateProj) {
      this._viewProjectionMatrix.multiplyMatrices(this._projectionMatrix, this._viewMatrix);
      this._inverseViewProjectionMatrix.copy(this._viewProjectionMatrix).invert();
      this._frustum.setFromViewProjection(this._viewProjectionMatrix, this._clipDepth);
    }
  }

  public getViewSnapshot(): CameraViewSnapshot {
    this.updateMatrices();
    return {
      projectionKind: this.projectionKind,
      viewMatrix: this._viewMatrix,
      projectionMatrix: this._projectionMatrix,
      viewProjectionMatrix: this._viewProjectionMatrix,
      inverseViewProjectionMatrix: this._inverseViewProjectionMatrix,
      frustum: this._frustum,
      worldPosition: this.position,
      near: this._near,
      far: this._far,
      aspectRatio: this._aspect,
      clipDepth: this._clipDepth,
    };
  }

  /**
   * Unproject logical screen pixel `(screenX, screenY)` (top-left origin) into a world-space `Ray`.
   * Works identically for Perspective and Orthographic cameras across all aspect ratios & clip depths.
   */
  public screenToRay(
    screenX: number,
    screenY: number,
    viewport: Pick<ViewportMetrics, 'logicalWidth' | 'logicalHeight'>,
    outRay: Ray,
  ): Ray {
    this.updateMatrices();
    const ndcX = (screenX / Math.max(1, viewport.logicalWidth)) * 2 - 1;
    const ndcY = 1 - (screenY / Math.max(1, viewport.logicalHeight)) * 2;
    const nearNdcZ = this._clipDepth === 'zero-to-one' ? 0 : -1;

    this._inverseViewProjectionMatrix.transformPoint(
      { x: ndcX, y: ndcY, z: nearNdcZ },
      this.scratchNear,
    );
    this._inverseViewProjectionMatrix.transformPoint({ x: ndcX, y: ndcY, z: 1 }, this.scratchFar);

    outRay.origin.copy(this.scratchNear);
    outRay.direction.subVectors(this.scratchFar, this.scratchNear).normalize();
    return outRay;
  }

  /**
   * Project world point `p` into logical screen coordinates `(x, y)` and NDC depth `z` in `out`.
   */
  public worldToScreen(
    worldPoint: Vec3Like,
    viewport: Pick<ViewportMetrics, 'logicalWidth' | 'logicalHeight'>,
    out: Vector3,
  ): Vector3 {
    this.updateMatrices();
    this._viewProjectionMatrix.transformPoint(worldPoint, out);
    out.x = (out.x * 0.5 + 0.5) * viewport.logicalWidth;
    out.y = (0.5 - out.y * 0.5) * viewport.logicalHeight;
    return out;
  }

  protected abstract buildProjectionMatrix(out: Matrix4): void;
}
