import { describe, expect, it, vi } from 'vitest';
import { Frustum, Matrix4 } from '@ure/math';
import { createDefaultEnvironment, createShaderExtension } from '@ure/renderer-core';
import { GlBillboardInstancedRenderer } from '../src/gl-billboards';
import { patchGlslUnlitFragmentShader } from '../src/gl-shader-ext';
import { GlStateAndResources } from '../src/gl-state';
import {
  BILLBOARD_FX_FRAGMENT_SHADER,
  BILLBOARD_FX_VERTEX_SHADER,
  BILLBOARD_STANDARD_FRAGMENT_SHADER,
} from '../src/particle-fx-shader';
import { UNLIT_FRAGMENT_SHADER } from '../src/shaders';

describe('WebGL2 billboard DOF bokeh, depthWrite & unlit shader ext (ADR-0121)', () => {
  it('patches unlit fragment shaders with fragmentHeader and fragmentSurface hooks', () => {
    const ext = createShaderExtension({
      id: 'test.unlit-backdrop',
      glsl: {
        fragmentHeader: 'float helperFn(float x) { return x * 0.5; }',
        fragmentSurface: 'extAlbedo = vec3(helperFn(extViewDir.y)); extEmissive = vec3(0.0);',
      },
    });
    const patched = patchGlslUnlitFragmentShader(UNLIT_FRAGMENT_SHADER, ext);
    expect(patched).toContain('float helperFn(float x)');
    expect(patched).toContain('extViewDir = normalize(u_cameraPos - v_worldPos)');
    expect(patched).toContain('color = vec4(extAlbedo, extAlpha)');
    expect(patched).not.toContain('/*__URE_EXT_FS_HOOK__*/');
  });

  it('includes DOF bokeh CoC math and alphaCutoff in billboard shaders and toggles depthMask', () => {
    expect(BILLBOARD_FX_VERTEX_SHADER).toContain('uniform vec4 u_dofParams;');
    expect(BILLBOARD_FX_VERTEX_SHADER).toContain('uniform vec4 u_viewRow2;');
    expect(BILLBOARD_FX_VERTEX_SHADER).toContain('uniform vec4 u_dofScale;');
    expect(BILLBOARD_STANDARD_FRAGMENT_SHADER).toContain(
      'if (u_dofScale.y > 0.0 && alpha < u_dofScale.y) discard;',
    );
    expect(BILLBOARD_FX_FRAGMENT_SHADER).toContain(
      'if (alpha < max(0.004, u_dofScale.y)) discard;',
    );

    const depthMask = vi.fn();
    const uniform4f = vi.fn();
    const gl = {
      ARRAY_BUFFER: 0x8892,
      ELEMENT_ARRAY_BUFFER: 0x8893,
      STATIC_DRAW: 0x88e4,
      DYNAMIC_DRAW: 0x88e8,
      FLOAT: 0x1406,
      DEPTH_TEST: 0x0b71,
      LESS: 0x0201,
      CULL_FACE: 0x0b44,
      BLEND: 0x0be2,
      SRC_ALPHA: 0x0302,
      ONE_MINUS_SRC_ALPHA: 0x0303,
      ONE: 1,
      TEXTURE0: 0x84c0,
      TEXTURE_2D: 0x0de1,
      TRIANGLES: 4,
      UNSIGNED_SHORT: 0x1403,
      createVertexArray: () => ({}),
      createBuffer: () => ({}),
      bindVertexArray: vi.fn(),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      bufferSubData: vi.fn(),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      vertexAttribDivisor: vi.fn(),
      enable: vi.fn(),
      disable: vi.fn(),
      depthFunc: vi.fn(),
      depthMask,
      blendFunc: vi.fn(),
      useProgram: vi.fn(),
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      uniform1i: vi.fn(),
      uniform1f: vi.fn(),
      uniform2f: vi.fn(),
      uniform3f: vi.fn(),
      uniform4f,
      uniformMatrix4fv: vi.fn(),
      getUniformLocation: (_p: unknown, name: string) => ({ name }),
      drawElementsInstanced: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const renderer = new GlBillboardInstancedRenderer();
    renderer.initialize(gl);
    const store = new GlStateAndResources();
    const prog = {
      id: '1',
      program: {} as WebGLProgram,
      uniforms: new Map(),
      samplerUnits: new Map(),
      lastOverlayFrameId: -1,
      lastSkinEnabled: -1,
    };
    const env = createDefaultEnvironment();
    env.postProcess.dofEnabled = true;
    env.postProcess.dofFocusDistance = 3.3;
    env.postProcess.dofFocusRange = 0.5;
    env.postProcess.dofMaxBlur = 12;

    renderer.draw(
      gl,
      store,
      prog,
      {
        batch: {
          id: 'down',
          instanceData: new Float32Array(12),
          instanceCount: 1,
          blendMode: 'alpha',
          depthWrite: true,
          alphaCutoff: 0.15,
          bokeh: true,
          bokehMinPixels: 1.4,
        },
        camera: {
          viewMatrix: new Matrix4(),
          projectionMatrix: new Matrix4(),
          viewProjectionMatrix: new Matrix4(),
          frustum: new Frustum(),
          worldPosition: { x: 0, y: 0, z: 3 },
          near: 0.1,
          far: 100,
        },
        environment: env,
        applyOutputEncoding: false,
        viewportPhysicalWidth: 800,
        viewportPhysicalHeight: 600,
      },
      {
        id: 'w',
        texture: {} as WebGLTexture,
        width: 1,
        height: 1,
        format: 'rgba8',
        mipmapped: false,
        isSrgb: false,
      },
    );

    expect(depthMask).toHaveBeenNthCalledWith(1, true);
    expect(depthMask).toHaveBeenLastCalledWith(true);
    expect(uniform4f).toHaveBeenCalledWith({ name: 'u_dofParams' }, 3.3, 0.5, 12, 1.4);
    expect(uniform4f).toHaveBeenCalledWith({ name: 'u_dofScale' }, 300, 0.15, 1, 0);
  });
});
