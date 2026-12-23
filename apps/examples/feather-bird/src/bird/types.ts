import type { Vector3 } from '@ure/math';
import type { Mesh } from '@ure/geometry';
import type { Material } from '@ure/renderer-core';

/** Food floating in the air: world position and velocity. */
export interface Food {
  id: number;
  position: Vector3;
  velocity: Vector3;
}

/** Where the perch is at a point along it, world space. */
export interface PerchFrame {
  /** top of the perch (where the grip point would sit) */
  point: Vector3;
  /** surface normal at the top, roughly up */
  up: Vector3;
  /** along the perch, toward +x */
  tangent: Vector3;
  /** perch radius there */
  radius: number;
}

export interface BirdMeshEntry {
  mesh: Mesh;
  material: Material;
  castShadow: boolean;
  /** Optional dynamic visibility predicate (wing blur, etc.). */
  isVisible?: (() => boolean) | undefined;
}
