import { webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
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

/** Ultra-lightweight WebGL2-only entry (~24 KB gzip, zero WebGPU code in bundle). */
export async function createWebGL2Graphics(options: GraphicsBaseOptions): Promise<SevenGraphics> {
  if (!options || !options.canvas) {
    throw new TypeError('createWebGL2Graphics({ canvas }) requires a valid HTMLCanvasElement.');
  }
  return createGraphicsWithBackends(options, [
    webgl2CoreBackendCandidate({
      canvas: options.canvas,
      contextAttributes: {
        alpha: false,
        antialias: options.antialias ?? true,
        depth: true,
        preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
      },
    }),
  ]);
}
