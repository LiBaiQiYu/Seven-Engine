import { webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
import {
  type GraphicsBaseOptions,
  type SevenGraphics,
  createGraphicsWithBackends,
} from './session';
import { assertPlainObject, resolveCanvas } from './validate';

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
  type MeshObjectOptions,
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
  assertPlainObject(options, 'createWebGL2Graphics(options)', '{ canvas: "#app" }');
  const canvas = resolveCanvas(options.canvas, 'createWebGL2Graphics({ canvas })');
  return createGraphicsWithBackends({ ...options, canvas }, [
    webgl2CoreBackendCandidate({
      canvas,
      contextAttributes: {
        alpha: false,
        antialias: options.antialias ?? true,
        depth: true,
        preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
      },
    }),
  ]);
}
