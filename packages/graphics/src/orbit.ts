import type { PerspectiveCamera } from '@ure/camera';
import { Vector3, clamp } from '@ure/math';
import type { Vec3Tuple } from './helpers';

export interface OrbitOptions {
  readonly target?: Vec3Tuple | undefined;
  readonly minDistance?: number | undefined;
  readonly maxDistance?: number | undefined;
  readonly rotateSpeed?: number | undefined;
  readonly zoomSpeed?: number | undefined;
}

/**
 * Lightweight pointer-drag & wheel-zoom orbit controller (~1 KB) for browser canvases.
 */
export class OrbitController {
  public yaw: number;
  public pitch: number;
  public distance: number;
  public readonly target: Vector3;

  private readonly canvas: HTMLCanvasElement;
  private readonly camera: PerspectiveCamera;
  private readonly minDistance: number;
  private readonly maxDistance: number;
  private readonly rotateSpeed: number;
  private readonly zoomSpeed: number;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private disposed = false;

  public constructor(
    canvas: HTMLCanvasElement,
    camera: PerspectiveCamera,
    options: OrbitOptions = {},
  ) {
    this.canvas = canvas;
    this.camera = camera;
    const t = options.target ?? [0, 0, 0];
    this.target = new Vector3(t[0], t[1], t[2]);
    this.minDistance = options.minDistance ?? 0.5;
    this.maxDistance = options.maxDistance ?? 100;
    this.rotateSpeed = options.rotateSpeed ?? 0.007;
    this.zoomSpeed = options.zoomSpeed ?? 0.0012;

    const dx = camera.position.x - this.target.x;
    const dy = camera.position.y - this.target.y;
    const dz = camera.position.z - this.target.z;
    this.distance = clamp(Math.hypot(dx, dy, dz) || 3.5, this.minDistance, this.maxDistance);
    this.yaw = Math.atan2(dx, dz);
    this.pitch = clamp(Math.asin(clamp(dy / this.distance, -0.999, 0.999)), -1.45, 1.45);

    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', this.onUp);
    this.canvas.addEventListener('pointercancel', this.onUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.update();
  }

  public update(): void {
    if (this.disposed) return;
    const cp = Math.cos(this.pitch);
    const x = this.target.x + this.distance * cp * Math.sin(this.yaw);
    const y = this.target.y + this.distance * Math.sin(this.pitch);
    const z = this.target.z + this.distance * cp * Math.cos(this.yaw);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
    this.camera.updateMatrices();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  private readonly onDown = (e: PointerEvent): void => {
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.canvas.setPointerCapture?.(e.pointerId);
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.yaw -= dx * this.rotateSpeed;
    this.pitch = clamp(this.pitch + dy * this.rotateSpeed, -1.48, 1.48);
    this.update();
  };

  private readonly onUp = (): void => {
    this.dragging = false;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = Math.exp(e.deltaY * this.zoomSpeed);
    this.distance = clamp(this.distance * factor, this.minDistance, this.maxDistance);
    this.update();
  };
}
