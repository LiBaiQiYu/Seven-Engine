import { describe, expect, it, vi } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { BILLBOARD_INSTANCE_FLOATS, ForwardRenderer } from '@ure/renderer-core';
import { WebGL2Backend } from '@ure/renderer-webgl2';

function createHalfResMockGl() {
  let idCounter = 1;
  const calls: string[] = [];
  const blitCalls: number[][] = [];
  const viewportCalls: number[][] = [];
  const programs = new Set<object>();

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_BYTE: 0x1401,
    HALF_FLOAT: 0x140b,
    TRIANGLES: 0x0004,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    RGBA16F: 0x881a,
    DEPTH_COMPONENT24: 0x81a6,
    DEPTH_COMPONENT: 0x1902,
    UNSIGNED_INT: 0x1405,
    LINEAR: 0x2601,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    RENDERBUFFER: 0x8d41,
    COLOR_ATTACHMENT0: 0x8ce0,
    COLOR_ATTACHMENT1: 0x8ce1,
    DEPTH_ATTACHMENT: 0x8d00,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    LESS: 0x0201,
    LEQUAL: 0x0203,
    BACK: 0x0405,
    ONE: 1,
    ZERO: 0,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    UNPACK_ALIGNMENT: 0x0cf5,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_COLOR_ATTACHMENTS: 0x8cdf,
    MAX_VERTEX_ATTRIBS: 0x8869,
    VERSION: 0x1f02,
    RENDERER: 0x1f01,
    VENDOR: 0x1f00,
    UNIFORM_BUFFER: 0x8a11,
    TEXTURE_CUBE_MAP: 0x8513,
    TEXTURE_CUBE_MAP_POSITIVE_X: 0x8515,
    TEXTURE_3D: 0x806f,
    TEXTURE_WRAP_R: 0x8072,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    getParameter: (p: number) =>
      p === 0x0d33 ? 4096 : p === 0x8cdf ? 8 : p === 0x8869 ? 16 : 'mock',
    getExtension: (name: string) => (name === 'EXT_color_buffer_float' ? {} : null),
    createShader: () => ({ id: idCounter++ }),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => {
      const p = { id: idCounter++ };
      programs.add(p);
      return p;
    },
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: (p: object) => {
      programs.delete(p);
    },
    useProgram: () => {},
    getUniformLocation: () => ({}),
    getUniformBlockIndex: () => 0xffffffff,
    uniformBlockBinding: () => {},
    uniform1i: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform4f: () => {},
    uniform3fv: () => {},
    uniformMatrix3fv: () => {},
    uniformMatrix4fv: () => {},
    createVertexArray: () => ({ id: idCounter++ }),
    bindVertexArray: () => {},
    deleteVertexArray: () => {},
    createBuffer: () => ({ id: idCounter++ }),
    bindBuffer: () => {},
    bindBufferBase: () => {},
    bufferData: () => {},
    bufferSubData: () => {},
    deleteBuffer: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribDivisor: () => {},
    createTexture: () => ({ id: idCounter++ }),
    activeTexture: () => {},
    bindTexture: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    texImage3D: () => {},
    pixelStorei: () => {},
    generateMipmap: () => {},
    deleteTexture: () => {},
    createFramebuffer: () => ({ id: idCounter++ }),
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    framebufferRenderbuffer: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    deleteFramebuffer: () => {},
    createRenderbuffer: () => ({ id: idCounter++ }),
    bindRenderbuffer: () => {},
    renderbufferStorage: () => {},
    deleteRenderbuffer: () => {},
    drawBuffers: () => {},
    viewport: (x: number, y: number, w: number, h: number) => {
      viewportCalls.push([x, y, w, h]);
    },
    clearColor: () => {},
    clearDepth: () => {},
    clear: () => {},
    enable: () => {},
    disable: () => {},
    depthFunc: () => {},
    depthMask: () => {},
    cullFace: () => {},
    blendFunc: () => {},
    blendFuncSeparate: () => {},
    blitFramebuffer: (
      sx0: number,
      sy0: number,
      sx1: number,
      sy1: number,
      dx0: number,
      dy0: number,
      dx1: number,
      dy1: number,
      mask: number,
    ) => {
      blitCalls.push([sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask]);
    },
    drawArrays: (_m: number, _f: number, count: number) => {
      calls.push(`drawArrays:${count}`);
    },
    drawElements: () => {
      calls.push('drawElements');
    },
    drawElementsInstanced: (_m: number, _c: number, _t: number, _o: number, instances: number) => {
      calls.push(`instanced:${instances}`);
    },
  };

  return {
    gl: gl as unknown as WebGL2RenderingContext,
    calls,
    blitCalls,
    viewportCalls,
    programs,
  };
}

describe('ADR-0097 WebGL2 lean standard particles and half-res pipeline', () => {
  it('blits depth, renders halfRes particles at 1/2 viewport, composites back, and cleans up programs', () => {
    const { gl, calls, blitCalls, viewportCalls, programs } = createHalfResMockGl();
    const canvas = {
      width: 640,
      height: 360,
      getContext: vi.fn(() => gl),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;

    const backend = new WebGL2Backend({ canvas });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.postProcess.enabled = true;

    const viewport = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const cam = {
      viewMatrix: new Matrix4(),
      projectionMatrix: new Matrix4(),
      viewProjectionMatrix: new Matrix4(),
      frustum: new Frustum(),
      worldPosition: new Vector3(0, 0, 5),
      near: 0.1,
      far: 100,
    };
    const data = new Float32Array(12 * BILLBOARD_INSTANCE_FLOATS);

    renderer.renderFrame(cam, viewport, [], undefined, undefined, [
      {
        id: 'corona-gl2-half',
        instanceData: data,
        instanceCount: 12,
        blendMode: 'additive',
        shadingMode: 'standard',
        halfRes: true,
      },
    ]);

    // Depth blitted from 640x360 -> 320x180
    expect(blitCalls).toContainEqual([0, 0, 640, 360, 0, 0, 320, 180, 0x0100]);
    // Half-res viewport used for particle draw
    expect(viewportCalls).toContainEqual([0, 0, 320, 180]);
    // Both instanced particle draw and 3-vertex fullscreen composite ran
    expect(calls).toContain('instanced:12');
    expect(calls).toContain('drawArrays:3');

    renderer.dispose();
    backend.dispose();
    expect(programs.size).toBe(0);
  });
});
