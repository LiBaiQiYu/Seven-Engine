import { type Matrix4, clamp, degToRad } from '@ure/math';
import { CameraBase, type CameraBaseOptions, type CameraProjectionKind } from './camera-base';

/**
 * Multi-device FOV adaptation policy:
 * - `'vertical'`: keeps vertical FOV fixed across aspect ratios (standard desktop 3D).
 * - `'horizontal-min'`: automatically widens vertical FOV on narrow portrait screens so
 *   horizontal framing never crops below `referenceAspect`.
 */
export type PerspectiveFovFitMode = 'vertical' | 'horizontal-min';

export interface PerspectiveCameraOptions extends CameraBaseOptions {
  /** Vertical field-of-view in radians (default `60 deg`). */
  readonly fovY?: number | undefined;
  readonly fovFitMode?: PerspectiveFovFitMode | undefined;
  /** Reference aspect ratio used when `fovFitMode === 'horizontal-min'` (default `16 / 9`). */
  readonly referenceAspect?: number | undefined;
}

export class PerspectiveCamera extends CameraBase {
  public readonly projectionKind: CameraProjectionKind = 'perspective';

  private _fovY: number;
  private _fovFitMode: PerspectiveFovFitMode;
  private _referenceAspect: number;

  public constructor(options: PerspectiveCameraOptions = {}) {
    super(options);
    this._fovY = options.fovY ?? degToRad(60);
    this._fovFitMode = options.fovFitMode ?? 'vertical';
    this._referenceAspect = options.referenceAspect ?? 16 / 9;
  }

  public get fovY(): number {
    return this._fovY;
  }

  public get effectiveFovY(): number {
    if (this._fovFitMode === 'horizontal-min' && this._aspect < this._referenceAspect) {
      const tanHalfRef = Math.tan(this._fovY * 0.5);
      const adapted =
        2 * Math.atan((tanHalfRef * this._referenceAspect) / Math.max(0.1, this._aspect));
      return clamp(adapted, degToRad(10), degToRad(150));
    }
    return this._fovY;
  }

  public setFovY(fovYRadians: number): this {
    this._fovY = clamp(fovYRadians, degToRad(1), degToRad(175));
    this.projectionDirty = true;
    return this;
  }

  public setFovFitMode(mode: PerspectiveFovFitMode, referenceAspect?: number): this {
    this._fovFitMode = mode;
    if (referenceAspect !== undefined) {
      this._referenceAspect = referenceAspect;
    }
    this.projectionDirty = true;
    return this;
  }

  protected override buildProjectionMatrix(out: Matrix4): void {
    out.perspective(this.effectiveFovY, this._aspect, this._near, this._far, this._clipDepth);
  }
}

/**
 * Multi-device scaling strategy for 2D / 2.5D orthographic viewports:
 * - `'fixed-height'`: visible vertical span stays `2 * orthoSize / zoom`, width adapts to aspect.
 * - `'fixed-width'`: visible horizontal span stays `2 * orthoSize / zoom`, height adapts to aspect.
 * - `'contain'`: ensures at least `2 * orthoSize / zoom` is visible along the narrower axis.
 */
export type OrthoFitMode = 'fixed-height' | 'fixed-width' | 'contain';

export interface OrthographicCameraOptions extends CameraBaseOptions {
  /** Base half-extent in world units (default `5`). */
  readonly orthoSize?: number | undefined;
  readonly zoom?: number | undefined;
  readonly fitMode?: OrthoFitMode | undefined;
}

export class OrthographicCamera extends CameraBase {
  public readonly projectionKind: CameraProjectionKind = 'orthographic';

  private _orthoSize: number;
  private _zoom: number;
  private _fitMode: OrthoFitMode;

  public constructor(options: OrthographicCameraOptions = {}) {
    super(options);
    this._orthoSize = Math.max(1e-4, options.orthoSize ?? 5);
    this._zoom = Math.max(1e-4, options.zoom ?? 1);
    this._fitMode = options.fitMode ?? 'fixed-height';
  }

  public get orthoSize(): number {
    return this._orthoSize;
  }

  public get zoom(): number {
    return this._zoom;
  }

  public get fitMode(): OrthoFitMode {
    return this._fitMode;
  }

  public setOrthoSize(size: number): this {
    this._orthoSize = Math.max(1e-4, size);
    this.projectionDirty = true;
    return this;
  }

  public setZoom(zoom: number): this {
    this._zoom = Math.max(1e-4, zoom);
    this.projectionDirty = true;
    return this;
  }

  public setFitMode(mode: OrthoFitMode): this {
    this._fitMode = mode;
    this.projectionDirty = true;
    return this;
  }

  public getBounds(): {
    readonly left: number;
    readonly right: number;
    readonly bottom: number;
    readonly top: number;
  } {
    const baseHalf = this._orthoSize / this._zoom;
    let halfH: number;
    let halfW: number;

    switch (this._fitMode) {
      case 'fixed-width':
        halfW = baseHalf;
        halfH = baseHalf / Math.max(1e-4, this._aspect);
        break;
      case 'contain':
        if (this._aspect < 1) {
          halfW = baseHalf;
          halfH = baseHalf / Math.max(1e-4, this._aspect);
        } else {
          halfH = baseHalf;
          halfW = baseHalf * this._aspect;
        }
        break;
      case 'fixed-height':
      default:
        halfH = baseHalf;
        halfW = baseHalf * this._aspect;
        break;
    }

    return { left: -halfW, right: halfW, bottom: -halfH, top: halfH };
  }

  protected override buildProjectionMatrix(out: Matrix4): void {
    const { left, right, bottom, top } = this.getBounds();
    out.orthographic(left, right, bottom, top, this._near, this._far, this._clipDepth);
  }
}
