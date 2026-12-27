import { describe, expect, it, vi } from 'vitest';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  createDefaultEnvironment,
  packMeshInstance,
  packMeshInstanceEmissive,
} from '@ure/renderer-core';
import { GlInstancedMeshRenderer } from '../src/gl-instanced-mesh';
import type { GlBuiltInResources } from '../src/gl-programs';
import type { GlStateAndResources } from '../src/gl-state';
import type * as GlLightsUboModule from '../src/gl-lights-ubo';
import type { GlLightsUbo } from '../src/gl-lights-ubo';
import type * as GlTexture3dModule from '../src/gl-texture3d';
import type * as FoliageWindChunkModule from '../src/foliage-wind-chunk';
import type * as SurfaceFxChunkModule from '../src/surface-fx-chunk';
import type * as ParallaxChunkModule from '../src/parallax-chunk';
import type * as StylizedPbrChunkModule from '../src/stylized-pbr-chunk';
import type { UniformUploadScratch } from '../src/gl-uniforms';

vi.mock('../src/gl-uniforms', () => ({
  uploadDrawUniforms: vi.fn(),
  uploadEnvIblUniforms: vi.fn(),
}));
vi.mock('../src/gl-lights-ubo', async (importOriginal) => ({
  ...(await importOriginal<typeof GlLightsUboModule>()),
  bindLocalShadowSampler: vi.fn(),
}));
vi.mock('../src/gl-texture3d', async (importOriginal) => ({
  ...(await importOriginal<typeof GlTexture3dModule>()),
  bindVoxelTexture3D: vi.fn(),
}));
vi.mock('../src/foliage-wind-chunk', async (importOriginal) => ({
  ...(await importOriginal<typeof FoliageWindChunkModule>()),
  uploadFoliageWindUniforms: vi.fn(),
}));
vi.mock('../src/surface-fx-chunk', async (importOriginal) => ({
  ...(await importOriginal<typeof SurfaceFxChunkModule>()),
  uploadShadowDissolveUniforms: vi.fn(),
  uploadShadowMaskUniforms: vi.fn(),
  uploadSurfaceFxUniforms: vi.fn(),
}));
vi.mock('../src/parallax-chunk', async (importOriginal) => ({
  ...(await importOriginal<typeof ParallaxChunkModule>()),
  uploadParallaxUniforms: vi.fn(),
}));
vi.mock('../src/stylized-pbr-chunk', async (importOriginal) => ({
  ...(await importOriginal<typeof StylizedPbrChunkModule>()),
  uploadStylizedUniforms: vi.fn(),
}));

describe('WebGL2 GlInstancedMeshRenderer per-instance emissive (ADR-0104 / URE-0039)', () => {
  it('binds location 13 (divisor 1) and u_hasInstEmissive = 1 when emissiveData is present, 0 otherwise', () => {
    const buffers: object[] = [];
    const uniform1i = vi.fn();
    const enableVertexAttribArray = vi.fn();
    const disableVertexAttribArray = vi.fn();
    const vertexAttribPointer = vi.fn();
    const vertexAttribDivisor = vi.fn();
    const deleteBuffer = vi.fn();
    const gl = {
      ARRAY_BUFFER: 0x8892,
      DYNAMIC_DRAW: 0x88e8,
      FLOAT: 0x1406,
      createBuffer: () => {
        const b = { id: buffers.length };
        buffers.push(b);
        return b;
      },
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      bufferSubData: vi.fn(),
      bindVertexArray: vi.fn(),
      enableVertexAttribArray,
      disableVertexAttribArray,
      vertexAttribPointer,
      vertexAttribDivisor,
      drawElementsInstanced: vi.fn(),
      drawArraysInstanced: vi.fn(),
      useProgram: vi.fn(),
      getUniformLocation: (_p: object, name: string) => ({ name }),
      uniform1i,
      deleteBuffer,
    } as unknown as WebGL2RenderingContext;

    const store = {
      activeProgramId: '',
      meshes: new Map([
        [
          'rock',
          {
            primitives: [
              { vao: {}, ibo: {}, mode: 4, indexCount: 36, indexType: 5123, vertexCount: 24 },
            ],
          },
        ],
      ]),
      textures: new Map(),
      textures3d: new Map(),
      cubemaps: new Map(),
      shadowMaps: new Map(),
    } as unknown as GlStateAndResources;

    const builtIn = {
      instancedPbrProgram: { id: 'pbr-inst', program: {}, uniforms: new Map() },
      fallbackWhiteTex: {},
      fallbackCubemap: {},
      fallbackTexture3D: {},
    } as unknown as GlBuiltInResources;
    const lightsUbo = { ensureUploaded: vi.fn() } as unknown as GlLightsUbo;
    const scratch = {} as UniformUploadScratch;

    const renderer = new GlInstancedMeshRenderer();
    const instanceData = new Float32Array(MESH_INSTANCE_FLOATS * 2);
    packMeshInstance(instanceData, 0, new Matrix4());
    packMeshInstance(instanceData, 1, new Matrix4().makeTranslation(2, 0, 0));
    const emissiveData = new Float32Array(8);
    packMeshInstanceEmissive(emissiveData, 0, 2, 0.4, 0.1, 3);
    packMeshInstanceEmissive(emissiveData, 1, 0, 0.5, 1, 1.5);
    expect(Array.from(emissiveData)).toEqual([2, 0.4, 0.1, 3, 0, 0.5, 1, 1.5].map(Math.fround));

    const env = createDefaultEnvironment();
    const vp = new Matrix4().perspective(1, 1, 0.1, 50);
    const camera = {
      viewMatrix: new Matrix4(),
      projectionMatrix: vp,
      viewProjectionMatrix: vp,
      near: 0.1,
      far: 50,
      worldPosition: Vector3.ZERO,
      frustum: new Frustum().setFromViewProjection(vp),
    };
    const material = new Material({ id: 'rock-mat' });

    renderer.drawMain(
      gl,
      store,
      builtIn,
      {
        batch: {
          id: 'rocks',
          mesh: { id: 'rock', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material,
          instanceData,
          emissiveData,
          instanceCount: 2,
          version: 1,
        },
        camera,
        environment: env,
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      },
      scratch,
      lightsUbo,
    );

    expect(uniform1i).toHaveBeenCalledWith({ name: 'u_hasInstEmissive' }, 1);
    expect(enableVertexAttribArray).toHaveBeenCalledWith(13);
    expect(vertexAttribPointer).toHaveBeenCalledWith(13, 4, 0x1406, false, 16, 0);
    expect(vertexAttribDivisor).toHaveBeenCalledWith(13, 1);
    expect(vertexAttribDivisor).toHaveBeenCalledWith(13, 0);
    expect(disableVertexAttribArray).toHaveBeenCalledWith(13);

    uniform1i.mockClear();
    enableVertexAttribArray.mockClear();
    renderer.drawMain(
      gl,
      store,
      builtIn,
      {
        batch: {
          id: 'rocks-plain',
          mesh: { id: 'rock', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material,
          instanceData,
          instanceCount: 2,
          version: 1,
        },
        camera,
        environment: env,
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      },
      scratch,
      lightsUbo,
    );
    expect(uniform1i).toHaveBeenCalledWith({ name: 'u_hasInstEmissive' }, 0);
    expect(enableVertexAttribArray).not.toHaveBeenCalledWith(13);

    // Unlit instanced fallback without shaderExtension still runs instancedPbrProgram, so it must upload PBR/vertex flags.
    uniform1i.mockClear();
    const unlitMat = new Material({ id: 'unlit-inst-mat', shadingModel: 'unlit' });
    renderer.drawMain(
      gl,
      store,
      builtIn,
      {
        batch: {
          id: 'rocks-unlit',
          mesh: { id: 'rock', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: unlitMat,
          instanceData,
          instanceCount: 2,
          version: 1,
        },
        camera,
        environment: env,
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      },
      scratch,
      lightsUbo,
    );
    expect(uniform1i).toHaveBeenCalledWith({ name: 'u_hasInstEmissive' }, 0);
    expect(uniform1i).toHaveBeenCalledWith({ name: 'u_hasVatSkin' }, 0);

    renderer.dispose(gl);
    // 3 instance VBOs + 1 emissive VBO
    expect(deleteBuffer).toHaveBeenCalledTimes(4);
  });
});
