import { webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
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
export {
  type GraphicsBaseOptions,
  type LightOptions,
  SevenGraphics,
  createGraphicsWithBackends,
} from './session';

export interface CreateGraphicsOptions extends GraphicsBaseOptions {
  /** Backend preference: `'auto'` (WebGPU first, WebGL2 fallback), `'webgpu'`, or `'webgl2'`. */
  readonly backend?: 'auto' | 'webgpu' | 'webgl2' | undefined;
}

/**
 * Create a standalone Seven Graphics renderer (WebGPU-first with automatic WebGL2 fallback).
 * Works identically in plain JavaScript (ESM / `<script type="module">`) and TypeScript.
 */
export async function createGraphics(options: CreateGraphicsOptions): Promise<SevenGraphics> {
  if (!options || !options.canvas) {
    throw new TypeError('createGraphics({ canvas }) requires a valid HTMLCanvasElement.');
  }
  const mode = options.backend ?? 'auto';
  const gl2 = webgl2CoreBackendCandidate({
    canvas: options.canvas,
    contextAttributes: {
      alpha: false,
      antialias: options.antialias ?? true,
      depth: true,
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
    },
  });
  const gpu = webgpuCoreBackendCandidate({
    canvas: options.canvas,
    onError: options.onValidationError,
  });
  const backends = mode === 'webgl2' ? [gl2] : mode === 'webgpu' ? [gpu] : [gpu, gl2];
  return createGraphicsWithBackends(options, backends);
}
