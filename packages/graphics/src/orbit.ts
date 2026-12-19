import type { PerspectiveCamera } from '@ure/camera';
import { Vector3, clamp } from '@ure/math';
import type { Vec3Tuple } from './helpers';
import { assertFiniteNumber, assertPlainObject, assertVec3, resolveCanvas } from './validate';

export interface OrbitOptions {
  readonly target?: Vec3Tuple | undefined;
  readonly minDistance?: number | undefined;
  readonly maxDistance?: number | undefined;
  readonly rotateSpeed?: number | undefined;
  readonly zoomSpeed?: number | undefined;
  readonly panSpeed?: number | undefined;
  readonly enableDamping?: boolean | undefined;
  readonly dampingFactor?: number | undefined;
}

/**
 * Orbit controller supporting mouse/touch drag rotation, right/middle/Shift pan,
 * two-finger pinch-to-zoom, wheel zoom, and optional inertia damping (ADR-0102).
 */
export class OrbitController {
  public yaw: number;
  public pitch: number;
  public distance: number;
  public readonly target: Vector3;

  private targetYaw: number;
  private targetPitch: number;
  private targetDistance: number;
  private readonly desiredTarget = new Vector3();
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: PerspectiveCamera;
  private readonly minDistance: number;
  private readonly maxDistance: number;
  private readonly rotateSpeed: number;
  private readonly zoomSpeed: number;
  private readonly panSpeed: number;
  private readonly enableDamping: boolean;
  private readonly dampingFactor: number;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;
  private panning = false;
  private disposed = false;

  public constructor(
    canvas: HTMLCanvasElement,
    camera: PerspectiveCamera,
    options: OrbitOptions = {},
  ) {
    this.canvas = resolveCanvas(canvas, 'new OrbitController(canvas, camera)');
    if (!camera || typeof camera.lookAt !== 'function') {
      throw new TypeError(
        'new OrbitController(canvas, camera): camera must be a valid PerspectiveCamera.',
      );
    }
    assertPlainObject(options, 'new OrbitController(..., options)', '{ target: [0, 0, 0] }');
    this.camera = camera;
    const t =
      options.target !== undefined ? assertVec3(options.target, 'OrbitOptions.target') : [0, 0, 0];
    this.target = new Vector3(t[0], t[1], t[2]);
    this.desiredTarget.copy(this.target);
    this.minDistance =
      options.minDistance !== undefined
        ? assertFiniteNumber(options.minDistance, 'OrbitOptions.minDistance', { gt: 0 })
        : 0.5;
    this.maxDistance =
      options.maxDistance !== undefined
        ? assertFiniteNumber(options.maxDistance, 'OrbitOptions.maxDistance', {
            min: this.minDistance,
          })
        : Math.max(100, this.minDistance);
    this.rotateSpeed =
      options.rotateSpeed !== undefined
        ? assertFiniteNumber(options.rotateSpeed, 'OrbitOptions.rotateSpeed', { gt: 0 })
        : 0.007;
    this.zoomSpeed =
      options.zoomSpeed !== undefined
        ? assertFiniteNumber(options.zoomSpeed, 'OrbitOptions.zoomSpeed', { gt: 0 })
        : 0.0012;
    this.panSpeed =
      options.panSpeed !== undefined
        ? assertFiniteNumber(options.panSpeed, 'OrbitOptions.panSpeed', { gt: 0 })
        : 0.0015;
    this.enableDamping = Boolean(options.enableDamping);
    this.dampingFactor = clamp(options.dampingFactor ?? 0.14, 0.02, 1);

    const dx = camera.position.x - this.target.x;
    const dy = camera.position.y - this.target.y;
    const dz = camera.position.z - this.target.z;
    this.distance = this.targetDistance = clamp(
      Math.hypot(dx, dy, dz) || 3.5,
      this.minDistance,
      this.maxDistance,
    );
    this.yaw = this.targetYaw = Math.atan2(dx, dz);
    this.pitch = this.targetPitch = clamp(
      Math.asin(clamp(dy / this.distance, -0.999, 0.999)),
      -1.45,
      1.45,
    );

    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', this.onUp);
    this.canvas.addEventListener('pointercancel', this.onUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContext);
    this.applyCamera();
  }

  public update(): void {
    if (this.disposed) return;
    if (this.enableDamping) {
      const k = this.dampingFactor;
      this.yaw += (this.targetYaw - this.yaw) * k;
      this.pitch += (this.targetPitch - this.pitch) * k;
      this.distance += (this.targetDistance - this.distance) * k;
      this.target.x += (this.desiredTarget.x - this.target.x) * k;
      this.target.y += (this.desiredTarget.y - this.target.y) * k;
      this.target.z += (this.desiredTarget.z - this.target.z) * k;
    } else {
      this.yaw = this.targetYaw;
      this.pitch = this.targetPitch;
      this.distance = this.targetDistance;
      this.target.copy(this.desiredTarget);
    }
    this.applyCamera();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pointers.clear();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContext);
  }

  private applyCamera(): void {
    const cp = Math.cos(this.pitch);
    const x = this.target.x + this.distance * cp * Math.sin(this.yaw);
    const y = this.target.y + this.distance * Math.sin(this.pitch);
    const z = this.target.z + this.distance * cp * Math.cos(this.yaw);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
    this.camera.updateMatrices();
  }

  private panBy(dx: number, dy: number): void {
    const scale = this.targetDistance * this.panSpeed;
    const cy = Math.cos(this.targetYaw);
    const sy = Math.sin(this.targetYaw);
    const sp = Math.sin(this.targetPitch);
    const cp = Math.cos(this.targetPitch);
    this.desiredTarget.x += (-dx * cy + dy * sy * sp) * scale;
    this.desiredTarget.y += dy * cp * scale;
    this.desiredTarget.z += (dx * sy + dy * cy * sp) * scale;
  }

  private readonly onContext = (e: Event): void => {
    e.preventDefault();
  };

  private readonly onDown = (e: PointerEvent): void => {
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.panning = e.button === 1 || e.button === 2 || e.shiftKey;
    if (this.pointers.size === 2) {
      const [a, b] = Array.from(this.pointers.values());
      if (a && b) this.lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
    }
    this.canvas.setPointerCapture?.(e.pointerId);
  };

  private readonly onMove = (e: PointerEvent): void => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;
    if (this.pointers.size === 2) {
      const [a, b] = Array.from(this.pointers.values());
      if (a && b) {
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        if (this.lastPinchDist > 4 && dist > 4) {
          this.targetDistance = clamp(
            (this.targetDistance * this.lastPinchDist) / dist,
            this.minDistance,
            this.maxDistance,
          );
        }
        this.lastPinchDist = dist;
        this.panBy(dx * 0.5, dy * 0.5);
      }
    } else if (this.panning || e.shiftKey) {
      this.panBy(dx, dy);
    } else {
      this.targetYaw -= dx * this.rotateSpeed;
      this.targetPitch = clamp(this.targetPitch + dy * this.rotateSpeed, -1.48, 1.48);
    }
    if (!this.enableDamping) this.update();
  };

  private readonly onUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.lastPinchDist = 0;
    if (this.pointers.size === 0) this.panning = false;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = Math.exp(e.deltaY * this.zoomSpeed);
    this.targetDistance = clamp(this.targetDistance * factor, this.minDistance, this.maxDistance);
    if (!this.enableDamping) this.update();
  };
}
