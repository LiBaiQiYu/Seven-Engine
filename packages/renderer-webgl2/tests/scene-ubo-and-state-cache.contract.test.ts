import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import { ForwardRenderer, Material, type RenderCameraView } from '@ure/renderer-core';
import { SCENE_UBO_BINDING, WebGL2Backend } from '@ure/renderer-webgl2';

function createCamera(z = 10): RenderCameraView {
  const pos = new Vector3(0, 4, z);
  const view = new Matrix4().lookAt(pos, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(55), 16 / 9, 0.2, 80);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: pos,
    near: 0.2,
    far: 80,
  };
}

function createSpyGl() {
  const liveBuffers = new Set<object>();
  const sceneBlockBindings: number[] = [];
  let sceneUboUploads = 0;
  let activeTextureCalls = 0;
  let bindTextureCalls = 0;
  let uniform1iCalls = 0;
  let nextLoc = 1;
  const locNames = new Map<object, string>();
  let sceneBuf: object | null = null;

  const glStub = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    UNIFORM_BUFFER: 0x8a11,
    INVALID_INDEX: 0xffffffff,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
    UNSIGNED_BYTE: 0x1401,
    TRIANGLES: 0x0004,
    TEXTURE_2D: 0x0de1,
    TEXTURE_3D: 0x806f,
    TEXTURE_CUBE_MAP: 0x8513,
    TEXTURE_CUBE_MAP_POSITIVE_X: 0x8515,
    TEXTURE0: 0x84c0,
    TEXTURE5: 0x84c5,
    UNPACK_ALIGNMENT: 0x0cf5,
    RGBA8: 0x8058,
    R8: 0x8229,
    RGBA: 0x1908,
    RED: 0x1903,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_WRAP_R: 0x8072,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    REPEAT: 0x2901,
    FRAMEBUFFER: 0x8d40,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    BACK: 0x0405,
    CCW: 0x0901,
    LESS: 0x0201,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_COLOR_ATTACHMENTS: 0x8cdf,
    MAX_UNIFORM_BUFFER_BINDINGS: 0x8a2f,
    getParameter: (p: number) => (p === 0x0d33 ? 8192 : p === 0x8869 ? 16 : 24),
    getExtension: () => null,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: () => {},
    useProgram: () => {},
    getUniformBlockIndex: (_p: object, name: string) =>
      name === 'SceneBlock'
        ? 2
        : name === 'LightsBlock'
          ? 0
          : name === 'SkinPalette'
            ? 1
            : 0xffffffff,
    uniformBlockBinding: (_p: object, idx: number, binding: number) => {
      if (idx === 2) sceneBlockBindings.push(binding);
    },
    getUniformLocation: (_p: object, name: string) => {
      const loc = { id: nextLoc++ };
      locNames.set(loc, name);
      return loc;
    },
    uniform1i: () => {
      uniform1iCalls++;
    },
    uniform1f: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform3fv: () => {},
    uniform4f: () => {},
    uniform4fv: () => {},
    uniformMatrix3fv: () => {},
    uniformMatrix4fv: () => {},
    createBuffer: () => {
      const b = {};
      liveBuffers.add(b);
      return b;
    },
    deleteBuffer: (b: object) => {
      liveBuffers.delete(b);
    },
    bindBuffer: (_t: number, b: object | null) => {
      if (_t === 0x8a11) sceneBuf = b;
    },
    bindBufferBase: () => {},
    bufferData: () => {},
    bufferSubData: (_t: number, _off: number, data: Float32Array) => {
      if (_t === 0x8a11 && sceneBuf && data.length === 160) sceneUboUploads++;
    },
    createVertexArray: () => ({}),
    deleteVertexArray: () => {},
    bindVertexArray: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    createTexture: () => ({}),
    deleteTexture: () => {},
    activeTexture: () => {
      activeTextureCalls++;
    },
    bindTexture: () => {
      bindTextureCalls++;
    },
    texImage2D: () => {},
    texImage3D: () => {},
    texSubImage2D: () => {},
    texSubImage3D: () => {},
    texParameteri: () => {},
    pixelStorei: () => {},
    generateMipmap: () => {},
    bindFramebuffer: () => {},
    viewport: () => {},
    enable: () => {},
    disable: () => {},
    depthFunc: () => {},
    depthMask: () => {},
    cullFace: () => {},
    frontFace: () => {},
    blendFunc: () => {},
    colorMask: () => {},
    clearColor: () => {},
    clearDepth: () => {},
    clear: () => {},
    drawElements: () => {},
    drawArrays: () => {},
  };

  return {
    gl: glStub as unknown as WebGL2RenderingContext,
    stats: () => ({ sceneUboUploads, activeTextureCalls, bindTextureCalls, uniform1iCalls }),
    resetCounters: () => {
      sceneUboUploads = 0;
      activeTextureCalls = 0;
      bindTextureCalls = 0;
      uniform1iCalls = 0;
    },
    sceneBlockBindings,
    liveBuffers,
  };
}

describe('Contract: WebGL2 SceneBlock UBO & texture/sampler caching (ADR-0147)', () => {
  it('binds SceneBlock to binding 2, uploads once per frame across 16 draws, and dramatically cuts texture/sampler binds', () => {
    const spy = createSpyGl();
    const backend = new WebGL2Backend({ gl: spy.gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.postProcess.enabled = false;
    renderer.environment.sky.enabled = false;

    const box = renderer.uploadMesh(createBoxGeometry({ id: 'ubo-box' }));
    const tex = renderer.createCheckerTexture('ubo-tex', 4, 2);
    const mat = new Material({ id: 'ubo-mat', shadingModel: 'pbr', baseColorTexture: tex });
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 450, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const items = Array.from({ length: 16 }, (_, i) => ({
      mesh: box,
      material: mat,
      worldMatrix: new Matrix4().makeTranslation((i % 4) - 1.5, Math.floor(i / 4) - 1.5, 0),
    }));

    // Warm frame compiles program and sets one-time sampler units.
    renderer.renderFrame(createCamera(10), vp, items);
    expect(spy.sceneBlockBindings).toContain(SCENE_UBO_BINDING);

    spy.resetCounters();
    // Steady-state frame: 16 identical PBR draws -> 1 SceneBlock upload, minimal texture/sampler binds!
    renderer.renderFrame(createCamera(10), vp, items);
    const steady = spy.stats();
    expect(steady.sceneUboUploads).toBe(1);
    // Uncached baseline for 16 draws * ~10 texture units + ~12 sampler uniform1i would be ~160/160/192+.
    expect(steady.activeTextureCalls).toBeLessThan(20);
    expect(steady.bindTextureCalls).toBeLessThan(20);
    expect(steady.uniform1iCalls).toBeLessThan(120);

    // Changing camera re-uploads SceneBlock cleanly mid-frame / next frame.
    spy.resetCounters();
    renderer.renderFrame(createCamera(14), vp, items.slice(0, 2));
    expect(spy.stats().sceneUboUploads).toBe(1);

    // Destroy texture invalidates cache cleanly; dispose frees all GL buffers.
    renderer.destroyTexture('ubo-tex');
    renderer.renderFrame(createCamera(14), vp, items.slice(0, 2));

    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size).toBe(0);
  });
});
