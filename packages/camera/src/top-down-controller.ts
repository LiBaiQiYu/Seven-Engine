import { type Vec3Like, Vector3, clamp } from '@ure/math';
import type { CameraBase } from './camera-base';
import type { CameraControllerInput } from './controllers';

export interface TopDownBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface TopDownControllerOptions {
  readonly target?: Vec3Like | undefined;
  readonly yaw?: number | undefined;
  readonly pitch?: number | undefined;
  readonly minPitch?: number | undefined;
  readonly maxPitch?: number | undefined;
  readonly distance?: number | undefined;
  readonly minDistance?: number | undefined;
  readonly maxDistance?: number | undefined;
  readonly panSpeed?: number | undefined;
  readonly dragPanSpeed?: number | undefined;
  readonly zoomSpeed?: number | undefined;
  readonly followDamping?: number | undefined;
  readonly bounds?: TopDownBounds | undefined;
}

/**
 * Tactical top-down / isometric camera controller with XZ-plane panning, world bounds clamping,
 * smooth zoom-linked pitch adjustment, and optional target follow lock (URE-TD-001 §8.3, ADR-0013).
 */
export class TopDownCameraController {
  public readonly target: Vector3;
  public yaw: number;
  public pitch: number;
  public minPitch: number;
  public maxPitch: number;
  public distance: number;
  public minDistance: number;
  public maxDistance: number;
  public panSpeed: number;
  public dragPanSpeed: number;
  public zoomSpeed: number;
  public followDamping: number;
  public bounds: TopDownBounds | null;

  public constructor(options: TopDownControllerOptions = {}) {
    this.target = new Vector3().copy(options.target ?? Vector3.ZERO);
    this.yaw = options.yaw ?? 0;
    this.pitch = options.pitch ?? 0.96;
    this.minPitch = options.minPitch ?? 0.55;
    this.maxPitch = options.maxPitch ?? 1.32;
    this.distance = options.distance ?? 15;
    this.minDistance = options.minDistance ?? 6;
    this.maxDistance = options.maxDistance ?? 34;
    this.panSpeed = options.panSpeed ?? 14;
    this.dragPanSpeed = options.dragPanSpeed ?? 0.0022;
    this.zoomSpeed = options.zoomSpeed ?? 0.12;
    this.followDamping = options.followDamping ?? 10;
    this.bounds = options.bounds ?? null;
  }

  public focusOn(position: Vec3Like): void {
    this.target.copy(position);
    this.clampTarget();
  }

  public update(
    camera: CameraBase,
    input: CameraControllerInput,
    deltaTime: number,
    followTarget?: Vec3Like | null,
    lockFollow: boolean = false,
  ): void {
    if (input.zoomDelta) {
      const factor = Math.exp(-input.zoomDelta * this.zoomSpeed);
      this.distance = clamp(this.distance * factor, this.minDistance, this.maxDistance);
    }

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const rightX = cosY;
    const rightZ = -sinY;
    const forwardX = -sinY;
    const forwardZ = -cosY;

    const dt = Math.max(0, deltaTime);
    const hasManualPan =
      Boolean(input.moveX) ||
      Boolean(input.moveZ) ||
      Boolean(input.panDeltaX) ||
      Boolean(input.panDeltaY);

    if (lockFollow && followTarget) {
      if (this.followDamping <= 0) {
        this.target.copy(followTarget);
      } else {
        const alpha = 1 - Math.exp(-this.followDamping * dt);
        this.target.lerp(followTarget, alpha);
      }
    } else if (hasManualPan) {
      if (input.moveX) {
        const s = input.moveX * this.panSpeed * dt;
        this.target.x += rightX * s;
        this.target.z += rightZ * s;
      }
      if (input.moveZ) {
        const s = input.moveZ * this.panSpeed * dt;
        this.target.x += forwardX * s;
        this.target.z += forwardZ * s;
      }
      if (input.panDeltaX) {
        const s = -input.panDeltaX * this.distance * this.dragPanSpeed;
        this.target.x += rightX * s;
        this.target.z += rightZ * s;
      }
      if (input.panDeltaY) {
        const s = -input.panDeltaY * this.distance * this.dragPanSpeed;
        this.target.x += forwardX * s;
        this.target.z += forwardZ * s;
      }
    }

    this.clampTarget();

    const distSpan = Math.max(1e-3, this.maxDistance - this.minDistance);
    const distNorm = clamp((this.distance - this.minDistance) / distSpan, 0, 1);
    const effectivePitch = clamp(
      this.pitch + (distNorm - 0.5) * 0.22,
      this.minPitch,
      this.maxPitch,
    );

    const cosP = Math.cos(effectivePitch);
    const offsetX = sinY * cosP * this.distance;
    const offsetY = Math.sin(effectivePitch) * this.distance;
    const offsetZ = cosY * cosP * this.distance;

    camera.setPosition(this.target.x + offsetX, this.target.y + offsetY, this.target.z + offsetZ);
    camera.lookAt(this.target, Vector3.UP);
  }

  private clampTarget(): void {
    if (!this.bounds) return;
    this.target.x = clamp(this.target.x, this.bounds.minX, this.bounds.maxX);
    this.target.z = clamp(this.target.z, this.bounds.minZ, this.bounds.maxZ);
  }
}
