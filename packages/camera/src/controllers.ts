import { HALF_PI, type Vec3Like, Vector3, clamp } from '@ure/math';
import type { CameraBase } from './camera-base';
import type { OrthographicCamera } from './cameras';

/**
 * Pure platform-agnostic control snapshot fed into any camera controller (URE-TD-001 §8.3).
 * Completely decoupled from DOM events and `@ure/input`.
 */
export interface CameraControllerInput {
  readonly moveX?: number | undefined;
  readonly moveY?: number | undefined;
  readonly moveZ?: number | undefined;
  readonly lookDeltaX?: number | undefined;
  readonly lookDeltaY?: number | undefined;
  readonly panDeltaX?: number | undefined;
  readonly panDeltaY?: number | undefined;
  /** Positive zooms in (decreases orbit distance or increases ortho zoom). */
  readonly zoomDelta?: number | undefined;
}

export interface OrbitControllerOptions {
  readonly target?: Vec3Like | undefined;
  readonly yaw?: number | undefined;
  readonly pitch?: number | undefined;
  readonly distance?: number | undefined;
  readonly minDistance?: number | undefined;
  readonly maxDistance?: number | undefined;
  readonly minPitch?: number | undefined;
  readonly maxPitch?: number | undefined;
  readonly rotateSpeed?: number | undefined;
  readonly panSpeed?: number | undefined;
  readonly zoomSpeed?: number | undefined;
}

/** Spherical orbit camera controller (ideal for Playground, mobile touch, and 3D inspection). */
export class OrbitCameraController {
  public readonly target: Vector3;
  public yaw: number;
  public pitch: number;
  public distance: number;

  public minDistance: number;
  public maxDistance: number;
  public minPitch: number;
  public maxPitch: number;
  public rotateSpeed: number;
  public panSpeed: number;
  public zoomSpeed: number;

  private readonly scratchForward = new Vector3();
  private readonly scratchRight = new Vector3();
  private readonly scratchUp = new Vector3();

  public constructor(options: OrbitControllerOptions = {}) {
    this.target = new Vector3().copy(options.target ?? Vector3.ZERO);
    this.yaw = options.yaw ?? 0;
    this.pitch = options.pitch ?? 0.35;
    this.distance = options.distance ?? 6;
    this.minDistance = options.minDistance ?? 0.5;
    this.maxDistance = options.maxDistance ?? 200;
    this.minPitch = options.minPitch ?? -HALF_PI + 0.05;
    this.maxPitch = options.maxPitch ?? HALF_PI - 0.05;
    this.rotateSpeed = options.rotateSpeed ?? 0.005;
    this.panSpeed = options.panSpeed ?? 0.002;
    this.zoomSpeed = options.zoomSpeed ?? 0.1;
  }

  public update(camera: CameraBase, input: CameraControllerInput): void {
    if (input.lookDeltaX) this.yaw -= input.lookDeltaX * this.rotateSpeed;
    if (input.lookDeltaY) this.pitch += input.lookDeltaY * this.rotateSpeed;
    this.pitch = clamp(this.pitch, this.minPitch, this.maxPitch);

    if (input.zoomDelta) {
      const factor = Math.exp(-input.zoomDelta * this.zoomSpeed);
      this.distance = clamp(this.distance * factor, this.minDistance, this.maxDistance);
    }

    const cosPitch = Math.cos(this.pitch);
    const offsetX = Math.sin(this.yaw) * cosPitch * this.distance;
    const offsetY = Math.sin(this.pitch) * this.distance;
    const offsetZ = Math.cos(this.yaw) * cosPitch * this.distance;

    if (input.panDeltaX || input.panDeltaY) {
      this.scratchForward.set(-offsetX, -offsetY, -offsetZ).normalize();
      this.scratchRight.crossVectors(this.scratchForward, Vector3.UP).normalize();
      this.scratchUp.crossVectors(this.scratchRight, this.scratchForward).normalize();
      const scale = this.distance * this.panSpeed;
      if (input.panDeltaX) {
        this.target.addScaledVector(this.scratchRight, -input.panDeltaX * scale);
      }
      if (input.panDeltaY) {
        this.target.addScaledVector(this.scratchUp, input.panDeltaY * scale);
      }
    }

    camera.setPosition(this.target.x + offsetX, this.target.y + offsetY, this.target.z + offsetZ);
    camera.lookAt(this.target, Vector3.UP);
  }
}

export interface FlyControllerOptions {
  readonly yaw?: number | undefined;
  readonly pitch?: number | undefined;
  readonly moveSpeed?: number | undefined;
  readonly lookSpeed?: number | undefined;
}

/** 6-DoF free-fly camera controller. */
export class FlyCameraController {
  public yaw: number;
  public pitch: number;
  public moveSpeed: number;
  public lookSpeed: number;

  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private readonly lookTarget = new Vector3();

  public constructor(options: FlyControllerOptions = {}) {
    this.yaw = options.yaw ?? 0;
    this.pitch = options.pitch ?? 0;
    this.moveSpeed = options.moveSpeed ?? 8;
    this.lookSpeed = options.lookSpeed ?? 0.004;
  }

  public update(camera: CameraBase, input: CameraControllerInput, deltaTime: number): void {
    if (input.lookDeltaX) this.yaw -= input.lookDeltaX * this.lookSpeed;
    if (input.lookDeltaY) this.pitch -= input.lookDeltaY * this.lookSpeed;
    this.pitch = clamp(this.pitch, -HALF_PI + 0.02, HALF_PI - 0.02);

    const cosP = Math.cos(this.pitch);
    this.forward
      .set(-Math.sin(this.yaw) * cosP, Math.sin(this.pitch), -Math.cos(this.yaw) * cosP)
      .normalize();
    this.right.crossVectors(this.forward, Vector3.UP).normalize();

    const step = this.moveSpeed * deltaTime;
    if (input.moveZ) camera.position.addScaledVector(this.forward, input.moveZ * step);
    if (input.moveX) camera.position.addScaledVector(this.right, input.moveX * step);
    if (input.moveY) camera.position.y += input.moveY * step;

    this.lookTarget.addVectors(camera.position, this.forward);
    camera.markViewDirty();
    camera.lookAt(this.lookTarget, Vector3.UP);
  }
}

export interface FollowControllerOptions {
  readonly offset?: Vec3Like | undefined;
  /** Framerate-independent smoothing rate (higher = tighter follow; `0` = instant). */
  readonly damping?: number | undefined;
}

/** Smooth framerate-independent target-following controller (ARPG / MOBA / 3D action). */
export class FollowCameraController {
  public readonly offset: Vector3;
  public damping: number;
  private readonly desiredPos = new Vector3();

  public constructor(options: FollowControllerOptions = {}) {
    this.offset = new Vector3().copy(options.offset ?? { x: 0, y: 10, z: 10 });
    this.damping = options.damping ?? 8;
  }

  public update(camera: CameraBase, targetPosition: Vec3Like, deltaTime: number): void {
    this.desiredPos.set(
      targetPosition.x + this.offset.x,
      targetPosition.y + this.offset.y,
      targetPosition.z + this.offset.z,
    );
    if (this.damping <= 0) {
      camera.position.copy(this.desiredPos);
    } else {
      const t = 1 - Math.exp(-this.damping * Math.max(0, deltaTime));
      camera.position.lerp(this.desiredPos, t);
    }
    camera.markViewDirty();
    camera.lookAt(targetPosition, Vector3.UP);
  }
}

export interface OrthographicControllerOptions {
  readonly panSpeed?: number | undefined;
  readonly zoomSpeed?: number | undefined;
  readonly minZoom?: number | undefined;
  readonly maxZoom?: number | undefined;
}

/** 2D / 2.5D orthographic pan & zoom controller. */
export class OrthographicCameraController {
  public panSpeed: number;
  public zoomSpeed: number;
  public minZoom: number;
  public maxZoom: number;

  public constructor(options: OrthographicControllerOptions = {}) {
    this.panSpeed = options.panSpeed ?? 0.01;
    this.zoomSpeed = options.zoomSpeed ?? 0.1;
    this.minZoom = options.minZoom ?? 0.1;
    this.maxZoom = options.maxZoom ?? 20;
  }

  public update(camera: OrthographicCamera, input: CameraControllerInput): void {
    if (input.zoomDelta) {
      const nextZoom = clamp(
        camera.zoom * Math.exp(input.zoomDelta * this.zoomSpeed),
        this.minZoom,
        this.maxZoom,
      );
      camera.setZoom(nextZoom);
    }
    if (input.panDeltaX || input.panDeltaY) {
      const scale = this.panSpeed / camera.zoom;
      const dx = -(input.panDeltaX ?? 0) * scale;
      const dy = (input.panDeltaY ?? 0) * scale;
      camera.position.x += dx;
      camera.position.y += dy;
      camera.target.x += dx;
      camera.target.y += dy;
      camera.markViewDirty();
    }
  }
}
