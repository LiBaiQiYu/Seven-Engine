import type { AABB } from '@ure/math';

/**
 * Backend-agnostic renderable descriptor attached to a `SceneNode`.
 * Holds only resource IDs and spatial bounds — never references WebGL2 or Renderer classes.
 */
export interface RenderableDescriptor {
  readonly meshId: string;
  readonly materialId: string;
  readonly castShadow?: boolean | undefined;
  readonly receiveShadow?: boolean | undefined;
  readonly renderOrder?: number | undefined;
  readonly localBounds?: AABB | undefined;
}
