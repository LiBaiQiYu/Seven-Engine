import { describe, expect, it } from 'vitest';
import {
  Material,
  createDefaultEnvironment,
  createVatTextureDesc,
  packMeshInstanceAnim,
  packMeshInstanceTRS,
  type InstancedMeshBatch,
} from '@ure/renderer-core';
import { Matrix4, Vector3, Frustum, degToRad } from '@ure/math';
import { GlInstancedMeshRenderer } from '../src/gl-instanced-mesh';
import { GlLightsUbo } from '../src/gl-lights-ubo';
import { disposeSkinningUbo } from '../src/gl-skinning-ubo';
import type { GlBuiltInResources } from '../src/gl-programs';
import type { GlStateAndResources } from '../src/gl-state';
import {
  INSTANCED_MESH_VERTEX_SHADER,
  INSTANCED_SHADOW_VERTEX_SHADER,
} from '../src/instanced-mesh-shader';

function createCamera() {
  const position = new Vector3(0, 5, 10);
  const viewMatrix = new Matrix4().lookAt(position, Vector3.ZERO, Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(50), 16 / 9, 0.1, 100);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
    worldPosition: position,
    near: 0.1,
    far: 100,
  };
}

describe('WebGL2 instanced VAT skinning (ADR-0130)', () => {
  it('binds VAT texture on unit 16 and per-instance animData on location 14 for main & shadow passes', () => {
    const liveBuffers = new Set<object>();
    const activeUnits: number[] = [];
    const boundDivisors: { loc: number; divisor: number }[] = [];
    const intUniforms: Record<string, number> = {};
    let instancedDraws = 0;

    const base: Record<string, unknown> = {
      ARRAY_BUFFER: 0x8892,
      DYNAMIC_DRAW: 0x88e8,
      TEXTURE_2D: 0x0de1,
      TEXTURE0: 0x84c0,
      FLOAT: 0x1406,
      CULL_FACE: 0x0b44,
      TRIANGLES: 4,
      createBuffer: () => {
        const b = {};
        liveBuffers.add(b);
        return b;
      },
      deleteBuffer: (b: object) => {
        liveBuffers.delete(b);
      },
      bindBuffer: () => {},
      bufferData: () => {},
      bufferSubData: () => {},
      bindVertexArray: () => {},
      enableVertexAttribArray: () => {},
      disableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      vertexAttribDivisor: (loc: number, divisor: number) => {
        boundDivisors.push({ loc, divisor });
      },
      activeTexture: (unit: number) => {
        activeUnits.push(unit - 0x84c0);
      },
      bindTexture: () => {},
      useProgram: () => {},
      uniform1i: (loc: { name: string }, value: number) => {
        intUniforms[loc.name] = value;
      },
      uniform1f: () => {},
      uniform2f: () => {},
      uniform3f: () => {},
      uniform4f: () => {},
      uniformMatrix3fv: () => {},
      uniformMatrix4fv: () => {},
      drawElementsInstanced: () => {
        instancedDraws++;
      },
      drawArraysInstanced: () => {
        instancedDraws++;
      },
      getUniformLocation: (_p: object, name: string) => ({ name }),
      getUniformBlockIndex: () => -1,
    };
    const gl = new Proxy(base, {
      get(target, prop) {
        if (typeof prop === 'string' && prop in target) return target[prop];
        if (typeof prop === 'string' && /^[A-Z0-9_]+$/.test(prop)) return 1;
        return () => {};
      },
    }) as unknown as WebGL2RenderingContext;

    const vatDesc = createVatTextureDesc('vat.creeps', 6, 4, new Uint16Array(6 * 4 * 4));
    expect(vatDesc).toMatchObject({
      format: 'rgba16f',
      minFilter: 'nearest',
      magFilter: 'nearest',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
    });

    const store = {
      activeProgramId: null,
      meshes: new Map([
        [
          'creep',
          {
            id: 'creep',
            primitives: [
              {
                vao: {},
                ibo: {},
                mode: 4,
                indexCount: 36,
                indexType: 0x1403,
                vertexCount: 24,
                hasSkinning: true,
              },
            ],
          },
        ],
      ]),
      textures: new Map([
        [
          'vat.creeps',
          {
            id: 'vat.creeps',
            texture: {},
            width: 6,
            height: 4,
            format: 'rgba16f',
            mipmapped: false,
            isSrgb: false,
          },
        ],
      ]),
      cubemaps: new Map(),
      shadowMaps: new Map(),
      textures3d: new Map(),
    } as unknown as GlStateAndResources;

    const builtIn = {
      instancedPbrProgram: { id: 'ipbr', program: {}, uniforms: new Map() },
      instancedShadowProgram: { id: 'ishadow', program: {}, uniforms: new Map() },
      fallbackWhiteTex: { texture: {} },
      fallbackCubemap: { texture: {} },
      fallbackTexture3D: { texture: {} },
    } as unknown as GlBuiltInResources;

    const instanceData = new Float32Array(2 * 20);
    packMeshInstanceTRS(instanceData, 0, { x: -1, y: 0, z: 0 }, 0, 1, 1, 1);
    packMeshInstanceTRS(instanceData, 1, { x: 1, y: 0, z: 0 }, 0.5, 1, 1, 1);
    const animData = new Float32Array(2 * 4);
    packMeshInstanceAnim(animData, 0, 0, 1, 0.25);
    packMeshInstanceAnim(animData, 1, 2, 3, 0.75);

    const batch: InstancedMeshBatch = {
      id: 'creeps-vat',
      mesh: { id: 'creep', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
      material: new Material({ id: 'creep.mat', shadingModel: 'pbr' }),
      instanceData,
      instanceCount: 2,
      vatTexture: { id: 'vat.creeps', width: 6, height: 4 },
      animData,
      version: 1,
    };

    const renderer = new GlInstancedMeshRenderer();
    const lightsUbo = new GlLightsUbo();
    const scratch = {
      identityMat4: new Float32Array(16),
      csmMats: new Float32Array(64),
      csmSplits: new Float32Array(4),
    } as unknown as Parameters<GlInstancedMeshRenderer['drawMain']>[4];
    const env = createDefaultEnvironment();
    const cam = createCamera();

    renderer.drawMain(
      gl,
      store,
      builtIn,
      {
        batch,
        camera: cam,
        environment: env,
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      },
      scratch,
      lightsUbo,
    );
    expect(instancedDraws).toBe(1);
    expect(intUniforms['u_hasVatSkin']).toBe(1);
    expect(intUniforms['u_vatTex']).toBe(16);
    expect(activeUnits).toContain(16);
    expect(boundDivisors.some((d) => d.loc === 14 && d.divisor === 1)).toBe(true);
    expect(boundDivisors.some((d) => d.loc === 14 && d.divisor === 0)).toBe(true);

    // Shadow pass also binds VAT skinning so animated crowds cast animated shadows.
    intUniforms['u_hasVatSkin'] = 0;
    renderer.drawShadow(gl, store, builtIn, {
      batch,
      lightViewProjection: cam.viewProjectionMatrix,
      environment: env,
    });
    expect(instancedDraws).toBe(2);
    expect(intUniforms['u_hasVatSkin']).toBe(1);
    expect(liveBuffers.size).toBe(3); // instance VBO + anim VBO + skinning UBO

    renderer.dispose(gl);
    lightsUbo.dispose(gl);
    disposeSkinningUbo(gl);
    expect(liveBuffers.size).toBe(0);

    expect(INSTANCED_MESH_VERTEX_SHADER).toContain('computeVatSkin');
    expect(INSTANCED_SHADOW_VERTEX_SHADER).toContain('computeVatSkin');
  });
});
