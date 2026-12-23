import { webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
import { webgpuCoreBackendCandidate } from '@ure/renderer-webgpu';
import {
  type GraphicsBaseOptions,
  type SevenGraphics,
  createGraphicsWithBackends,
} from './session';
import { assertEnum, assertPlainObject, resolveCanvas } from './validate';

const BACKEND_MODES = ['auto', 'webgpu', 'webgl2'] as const;

export {
  buildMeshBVH,
  createBoxGeometry as createBox,
  createCapsuleGeometry as createCapsule,
  createConeGeometry as createCone,
  createCylinderGeometry as createCylinder,
  createLatheGeometry as createLathe,
  createLoftGeometry as createLoft,
  createPlaneGeometry as createPlane,
  createRoundedBoxGeometry as createRoundedBox,
  createSphereGeometry as createSphere,
  createTorusGeometry as createTorus,
  createTubeGeometry as createTube,
  extrudeShape2D,
  intersectMeshBVH,
  mergeMeshes,
  sampleCatmullRom3,
  sampleFilletPolyline,
} from '@ure/geometry';
export { OrthographicCamera, PerspectiveCamera } from '@ure/camera';
export { Matrix4, Quaternion, Vector3 } from '@ure/math';
export {
  type ColorInput,
  MeshObject,
  type MeshObjectOptions,
  type NodeOptions,
  SceneGroup,
  type SimpleCameraOptions,
  type SimpleMaterialOptions,
  type Vec3Tuple,
  createCamera,
  createMaterial,
  parseColor,
} from './helpers';
export { OrbitController, type OrbitOptions } from './orbit';
export {
  type BuildGlbResourcesOptions,
  buildGlbResources,
  createBrowserGltfImageDecoder,
  loadGlbResources,
} from './gltf';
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
  assertPlainObject(options, 'createGraphics(options)', '{ canvas: "#app" }');
  const canvas = resolveCanvas(options.canvas, 'createGraphics({ canvas })');
  const mode =
    options.backend !== undefined
      ? assertEnum(options.backend, BACKEND_MODES, 'createGraphics.backend')
      : 'auto';
  const gl2 = webgl2CoreBackendCandidate({
    canvas,
    contextAttributes: {
      alpha: false,
      antialias: options.antialias ?? true,
      depth: true,
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
    },
  });
  const gpu = webgpuCoreBackendCandidate({
    canvas,
    onError: options.onValidationError,
  });
  const backends = mode === 'webgl2' ? [gl2] : mode === 'webgpu' ? [gpu] : [gpu, gl2];
  return createGraphicsWithBackends({ ...options, canvas }, backends);
}
