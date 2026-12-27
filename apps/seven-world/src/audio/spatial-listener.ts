import { type AudioSystem, type MobaListenerPoseOutput, computeMobaListenerPose } from '@ure/audio';
import { Vector3 } from '@ure/math';
import type { CompiledMap } from '../sim/map-compiler';

export interface CameraAudioPose {
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ: number;
  readonly yaw: number;
  readonly distance: number;
}

/**
 * Maintains a screen-aligned MOBA audio listener anchored strictly to the camera:
 * - Follows `TopDownCameraController` target (the camera's map position) and yaw rotation
 *   (`lol-45` `-45°` & `flat-0` `0°`), never blending toward the hero or any unit
 * - Keeps the listening frame decoupled from raw world axes so screen-left/right pan stays exact
 * - Keeps listener near battlefield height so zooming out doesn't bury combat audio
 */
export class SevenWorldSpatialListener {
  private readonly poseOut: MobaListenerPoseOutput = {
    position: new Vector3(),
    forward: new Vector3(0, 0, -1),
    up: new Vector3(0, 1, 0),
    right: new Vector3(1, 0, 0),
  };
  private readonly prevPos = new Vector3();
  private readonly velocity = new Vector3();
  private hasPrev = false;

  public constructor(private readonly map: CompiledMap) {}

  public update(audio: AudioSystem, cameraPose: CameraAudioPose, dt: number): void {
    const groundY = this.map.getHeightAt(cameraPose.targetX, cameraPose.targetZ);
    computeMobaListenerPose(
      {
        cameraTarget: { x: cameraPose.targetX, y: cameraPose.targetY, z: cameraPose.targetZ },
        cameraYawRad: cameraPose.yaw,
        groundY: Math.max(-2, groundY),
        heroPosition: null,
        heroBlend: 0,
        elevationOffset: 3.6,
        zoomDistance: cameraPose.distance,
      },
      this.poseOut,
    );

    if (this.hasPrev && dt > 1e-4) {
      this.velocity.subVectors(this.poseOut.position, this.prevPos).scale(1 / dt);
      if (this.velocity.lengthSq() > 1600) {
        this.velocity.set(0, 0, 0);
      }
    } else {
      this.velocity.set(0, 0, 0);
      this.hasPrev = true;
    }
    this.prevPos.copy(this.poseOut.position);

    audio.setListenerTransform(
      this.poseOut.position,
      this.poseOut.forward,
      this.poseOut.up,
      this.velocity,
    );
  }
}
