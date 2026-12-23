import { describe, expect, it } from 'vitest';
import {
  createDefaultEnvironment,
  invertMat4ToArray,
  type RenderCameraView,
} from '@ure/renderer-core';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import { GlMotionBlurPass } from '../src/gl-motion-blur-pass';
import { MOTION_BLUR_FRAGMENT_SHADER } from '../src/gl-motion-blur-shaders';
import type { GlBuiltInResources } from '../src/gl-programs';

function cameraView(z = 6): RenderCameraView {
  const position = new Vector3(0, 0.5, z);
  const viewMatrix = new Matrix4().lookAt(position, Vector3.ZERO, Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 100);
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

interface FakeGlSpy {
  draws: number;
  liveTextures: Set<object>;
  matrixUpdates: { name: unknown; data: number[] }[];
  floatUniforms: Record<string, number>;
}

function createFakeGl(): { gl: WebGL2RenderingContext; spy: FakeGlSpy } {
  const spy: FakeGlSpy = {
    draws: 0,
    liveTextures: new Set(),
    matrixUpdates: [],
    floatUniforms: {},
  };
  const base: Record<string, unknown> = {
    FRAMEBUFFER: 0x8d40,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TRIANGLES: 4,
    COLOR_ATTACHMENT0: 0x8ce0,
    RGBA16F: 0x881a,
    HALF_FLOAT: 0x140b,
    RGBA8: 0x8058,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    MAX_COLOR_ATTACHMENTS: 0x8cdf,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    getParameter: () => 8,
    getExtension: () => ({}),
    createFramebuffer: () => ({}),
    bindFramebuffer: () => {},
    deleteFramebuffer: () => {},
    createTexture: () => {
      const texture = {};
      spy.liveTextures.add(texture);
      return texture;
    },
    deleteTexture: (texture: object) => {
      spy.liveTextures.delete(texture);
    },
    bindTexture: () => {},
    texImage2D: () => {},
    texParameteri: () => {},
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    drawBuffers: () => {},
    viewport: () => {},
    useProgram: () => {},
    activeTexture: () => {},
    uniform1i: () => {},
    uniform1f: (loc: { name: string }, value: number) => {
      spy.floatUniforms[loc.name] = value;
    },
    uniformMatrix4fv: (loc: { name: string }, _transpose: boolean, data: Float32Array) => {
      spy.matrixUpdates.push({ name: loc.name, data: Array.from(data) });
    },
    bindVertexArray: () => {},
    drawArrays: () => {
      spy.draws++;
    },
    getUniformLocation: (_p: object, name: string) => ({ name }),
  };
  const gl = new Proxy(base, {
    get(target, prop) {
      if (typeof prop === 'string' && prop in target) return target[prop];
      if (typeof prop === 'string' && /^[A-Z0-9_]+$/.test(prop)) return 1;
      return () => {};
    },
  }) as unknown as WebGL2RenderingContext;
  return { gl, spy };
}

function stubBuiltIn(): GlBuiltInResources {
  return {
    fullscreenVao: {},
    motionBlurProgram: { id: 'motion', program: {}, uniforms: new Map() },
  } as unknown as GlBuiltInResources;
}

describe('WebGL2 camera motion blur pass (ADR-0129)', () => {
  it('reprojects depth with previous/current matrices, respects shutter/samples, and frees targets', () => {
    const { gl, spy } = createFakeGl();
    const builtIn = stubBuiltIn();
    const pass = new GlMotionBlurPass();
    const config = {
      ...createDefaultEnvironment().postProcess,
      motionBlur: 0.75,
      motionBlurSamples: 11,
    };
    const camera = cameraView();
    const prev = new Matrix4().makeTranslation(0.2, 0, 0);
    const result = pass.execute(
      gl,
      builtIn,
      {} as WebGLTexture,
      {} as WebGLTexture,
      640,
      360,
      true,
      config,
      camera,
      prev,
    );
    expect(result.texture).not.toBeNull();
    expect(result.targetSwitches).toBe(1);
    expect(spy.draws).toBe(1);
    expect(spy.liveTextures.size).toBe(1);
    expect(spy.floatUniforms['u_shutter']).toBeCloseTo(0.75);
    expect(spy.floatUniforms['u_samples']).toBe(11);
    expect(spy.floatUniforms['u_maxVelocity']).toBeCloseTo(0.12);
    const invUpdate = spy.matrixUpdates.find((u) => u.name === 'u_invViewProjection');
    const prevUpdate = spy.matrixUpdates.find((u) => u.name === 'u_prevViewProjection');
    expect(invUpdate).toBeDefined();
    expect(prevUpdate?.data).toEqual(Array.from(prev.elements));
    const expectedInv = new Float32Array(16);
    expect(invertMat4ToArray(camera.viewProjectionMatrix.elements, expectedInv)).toBe(true);
    expect(invUpdate?.data).toEqual(Array.from(expectedInv));

    // Same-size execute reuses its target.
    const again = pass.execute(
      gl,
      builtIn,
      {} as WebGLTexture,
      {} as WebGLTexture,
      640,
      360,
      true,
      config,
      camera,
      prev,
    );
    expect(again.texture).toBe(result.texture);
    // Resize swaps the target.
    const resized = pass.execute(
      gl,
      builtIn,
      {} as WebGLTexture,
      {} as WebGLTexture,
      800,
      450,
      true,
      config,
      camera,
      prev,
    );
    expect(resized.texture).not.toBe(result.texture);
    expect(spy.liveTextures.size).toBe(1);

    // Disabled shutter short-circuits and releases its full-res HDR target immediately.
    const off = pass.execute(
      gl,
      builtIn,
      {} as WebGLTexture,
      {} as WebGLTexture,
      800,
      450,
      true,
      { ...config, motionBlur: 0 },
      camera,
      prev,
    );
    expect(off.texture).toBeNull();
    expect(spy.liveTextures.size).toBe(0);

    // Shader uses IGN jitter and reprojects far-plane/sky pixels instead of hard cutout.
    expect(MOTION_BLUR_FRAGMENT_SHADER).toContain('52.9829189');
    expect(MOTION_BLUR_FRAGMENT_SHADER).not.toContain('depth >= 0.9998');

    // Singular camera matrix is rejected safely.
    const singular = cameraView();
    singular.viewProjectionMatrix.elements.fill(0);
    expect(
      pass.execute(
        gl,
        builtIn,
        {} as WebGLTexture,
        {} as WebGLTexture,
        800,
        450,
        true,
        config,
        singular,
        prev,
      ).texture,
    ).toBeNull();

    pass.dispose(gl);
    expect(spy.liveTextures.size).toBe(0);
  });
});
