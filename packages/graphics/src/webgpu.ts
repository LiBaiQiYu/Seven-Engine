import { webgpuCoreBackendCandidate } from '@ure/renderer-webgpu';
import {
  type GraphicsBaseOptions,
  type SevenGraphics,
  createGraphicsWithBackends,
} from './session';

export {
  createBoxGeometry as createBox,
  createCylinderGeometry as createCylinder,
  createPlaneGeometry as createPlane,
  createSphereGeometry as createSphere,
} from '@ure/geometry';
export { PerspectiveCamera } from '@ure/camera';
export { Matrix4, Quaternion, Vector3 } from '@ure/math';
export {
  type ColorInput,
  MeshObject,
  type SimpleCameraOptions,
  type SimpleMaterialOptions,
  type Vec3Tuple,
  createCamera,
  createMaterial,
  parseColor,
} from './helpers';
export { OrbitController, type OrbitOptions } from './orbit';
export { type GraphicsBaseOptions, type LightOptions, SevenGraphics } from './session';

/** Ultra-lightweight WebGPU-only entry (~27 KB gzip, zero WebGL2 code in bundle). */
export async function createWebGPUGraphics(options: GraphicsBaseOptions): Promise<SevenGraphics> {
  if (!options || !options.canvas) {
    throw new TypeError('createWebGPUGraphics({ canvas }) requires a valid HTMLCanvasElement.');
  }
  return createGraphicsWithBackends(options, [
    webgpuCoreBackendCandidate({
      canvas: options.canvas,
      onError: options.onValidationError,
    }),
  ]);
}
