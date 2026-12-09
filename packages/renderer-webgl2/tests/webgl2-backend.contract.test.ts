import { describe, expect, it } from 'vitest';
import {
  CapabilityRegistry,
  Engine,
  LogLevel,
  ManualClock,
  QUALITY_PRESETS,
  computeViewportMetrics,
} from '@ure/core';
import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  DEBUG_LINE_FLOATS,
  ForwardRenderer,
  Material,
  RENDERER_TOKEN,
  type RenderCameraView,
  RendererModule,
  createPointLight,
} from '@ure/renderer-core';
import {
  TF_PARTICLE_STRIDE_FLOATS,
  WebGL2Backend,
  WebGL2BackendModule,
  WebGL2TransformFeedbackParticles,
} from '@ure/renderer-webgl2';

interface GlSpyMetrics {
  livePrograms: Set<object>;
  liveShaders: Set<object>;
  liveVaos: Set<object>;
  liveBuffers: Set<object>;
  liveTextures: Set<object>;
  liveFramebuffers: Set<object>;
  liveRenderbuffers: Set<object>;
  liveTransformFeedbacks: Set<object>;
  drawElementsCalls: number;
  drawElementsInstancedCalls: number;
  drawArraysCalls: number;
  tfBeginCalls: number;
  enableCalls: number;
  colorMaskHistory: boolean[];
  uniform3fvCount: number;
  matrixTransposeFlags: boolean[];
}

function createFakeWebGL2Context(): { gl: WebGL2RenderingContext; spy: GlSpyMetrics } {
  const spy: GlSpyMetrics = {
    livePrograms: new Set(),
    liveShaders: new Set(),
    liveVaos: new Set(),
    liveBuffers: new Set(),
    liveTextures: new Set(),
    liveFramebuffers: new Set(),
    liveRenderbuffers: new Set(),
    liveTransformFeedbacks: new Set(),
    drawElementsCalls: 0,
    drawElementsInstancedCalls: 0,
    drawArraysCalls: 0,
    tfBeginCalls: 0,
    enableCalls: 0,
    colorMaskHistory: [],
    uniform3fvCount: 0,
    matrixTransposeFlags: [],
  };

  const glStub = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    TRANSFORM_FEEDBACK_BUFFER: 0x8c8e,
    TRANSFORM_FEEDBACK: 0x8e22,
    INTERLEAVED_ATTRIBS: 0x8c8c,
    RASTERIZER_DISCARD: 0x8c89,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    DYNAMIC_COPY: 0x88ea,
    FLOAT: 0x1406,
    HALF_FLOAT: 0x140b,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
    UNSIGNED_BYTE: 0x1401,
    TRIANGLES: 0x0004,
    LINES: 0x0001,
    LINE_STRIP: 0x0003,
    POINTS: 0x0000,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE5: 0x84c5,
    UNPACK_ALIGNMENT: 0x0cf5,
    RGBA8: 0x8058,
    RGBA16F: 0x881a,
    RGB8: 0x8051,
    RGBA: 0x1908,
    RGB: 0x1907,
    DEPTH_COMPONENT: 0x1902,
    DEPTH_COMPONENT24: 0x81a6,
    NONE: 0,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_COMPARE_MODE: 0x884c,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    REPEAT: 0x2901,
    MIRRORED_REPEAT: 0x8370,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    RENDERBUFFER: 0x8d41,
    COLOR_ATTACHMENT0: 0x8ce0,
    DEPTH_ATTACHMENT: 0x8d00,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    POLYGON_OFFSET_FILL: 0x8037,
    FRONT: 0x0404,
    BACK: 0x0405,
    CCW: 0x0901,
    LESS: 0x0201,
    LEQUAL: 0x0203,
    ALWAYS: 0x0207,
    NEVER: 0x0200,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_COLOR_ATTACHMENTS: 0x8cdf,
    MAX_UNIFORM_BUFFER_BINDINGS: 0x8a2f,

    getParameter: (pname: number): number => {
      if (pname === 0x0d33) return 8192;
      if (pname === 0x8869) return 16;
      if (pname === 0x8cdf) return 8;
      return 24;
    },
    getExtension: () => ({}),
    createShader: () => {
      const obj = {};
      spy.liveShaders.add(obj);
      return obj;
    },
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: (s: object) => {
      spy.liveShaders.delete(s);
    },
    createProgram: () => {
      const obj = {};
      spy.livePrograms.add(obj);
      return obj;
    },
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: (p: object) => {
      spy.livePrograms.delete(p);
    },
    getUniformLocation: (_prog: object, name: string) => ({ name }),
    useProgram: () => {},

    createVertexArray: () => {
      const obj = {};
      spy.liveVaos.add(obj);
      return obj;
    },
    bindVertexArray: () => {},
    deleteVertexArray: (v: object) => {
      spy.liveVaos.delete(v);
    },
    createBuffer: () => {
      const obj = {};
      spy.liveBuffers.add(obj);
      return obj;
    },
    bindBuffer: () => {},
    bufferData: () => {},
    bufferSubData: () => {},
    deleteBuffer: (b: object) => {
      spy.liveBuffers.delete(b);
    },
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribDivisor: () => {},
    transformFeedbackVaryings: () => {},
    createTransformFeedback: () => {
      const obj = {};
      spy.liveTransformFeedbacks.add(obj);
      return obj;
    },
    bindTransformFeedback: () => {},
    deleteTransformFeedback: (tf: object) => {
      spy.liveTransformFeedbacks.delete(tf);
    },
    bindBufferBase: () => {},
    beginTransformFeedback: () => {
      spy.tfBeginCalls++;
    },
    endTransformFeedback: () => {},

    createTexture: () => {
      const obj = {};
      spy.liveTextures.add(obj);
      return obj;
    },
    activeTexture: () => {},
    bindTexture: () => {},
    pixelStorei: () => {},
    texImage2D: () => {},
    texParameteri: () => {},
    generateMipmap: () => {},
    deleteTexture: (t: object) => {
      spy.liveTextures.delete(t);
    },

    createFramebuffer: () => {
      const obj = {};
      spy.liveFramebuffers.add(obj);
      return obj;
    },
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    drawBuffers: () => {},
    readBuffer: () => {},
    deleteFramebuffer: (f: object) => {
      spy.liveFramebuffers.delete(f);
    },

    createRenderbuffer: () => {
      const obj = {};
      spy.liveRenderbuffers.add(obj);
      return obj;
    },
    bindRenderbuffer: () => {},
    renderbufferStorage: () => {},
    framebufferRenderbuffer: () => {},
    deleteRenderbuffer: (r: object) => {
      spy.liveRenderbuffers.delete(r);
    },

    viewport: () => {},
    clearColor: () => {},
    clearDepth: () => {},
    clear: () => {},
    colorMask: (r: boolean) => {
      spy.colorMaskHistory.push(r);
    },
    polygonOffset: () => {},
    depthMask: () => {},
    depthFunc: () => {},
    cullFace: () => {},
    frontFace: () => {},
    blendFunc: () => {},
    enable: () => {
      spy.enableCalls++;
    },
    disable: () => {},

    uniformMatrix4fv: (_loc: unknown, transpose: boolean) => {
      spy.matrixTransposeFlags.push(transpose);
    },
    uniformMatrix3fv: (_loc: unknown, transpose: boolean) => {
      spy.matrixTransposeFlags.push(transpose);
    },
    uniform1i: () => {},
    uniform1f: () => {},
    uniform1fv: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform3fv: () => {
      spy.uniform3fvCount++;
    },
    uniform4f: () => {},

    drawElements: () => {
      spy.drawElementsCalls++;
    },
    drawElementsInstanced: () => {
      spy.drawElementsInstancedCalls++;
    },
    drawArrays: () => {
      spy.drawArraysCalls++;
    },
  };

  return { gl: glStub as unknown as WebGL2RenderingContext, spy };
}

function createFakeCanvas(gl: WebGL2RenderingContext): {
  canvas: HTMLCanvasElement;
  emit: (type: string, ev: Event) => void;
} {
  const listeners = new Map<string, Set<(ev: Event) => void>>();
  const canvasStub = {
    width: 300,
    height: 150,
    getContext: (kind: string) => (kind === 'webgl2' ? gl : null),
    addEventListener: (type: string, fn: (ev: Event) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type: string, fn: (ev: Event) => void) => {
      listeners.get(type)?.delete(fn);
    },
  };
  return {
    canvas: canvasStub as unknown as HTMLCanvasElement,
    emit: (type: string, ev: Event) => {
      for (const fn of listeners.get(type) ?? []) fn(ev);
    },
  };
}

function createCameraView(): RenderCameraView {
  const pos = new Vector3(0, 2, 6);
  const view = new Matrix4().lookAt(pos, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 100);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: pos,
    near: 0.1,
    far: 100,
  };
}

describe('Contract: @ure/renderer-webgl2 M2 PBR, shadow pass, post-process, context recovery & zero leaks', () => {
  it('compiles all 5 programs, executes PBR + Shadow + PostProcess passes, and frees 100% of GL objects', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const { canvas, emit } = createFakeCanvas(gl);

    const caps = new CapabilityRegistry();
    const backend = new WebGL2Backend({ canvas });
    backend.initialize(caps);

    expect(caps.hasBackend('webgl2')).toBe(true);
    expect(caps.getLimit('webgl2', 'maxTextureSize')).toBe(8192);
    expect(spy.liveShaders.size).toBe(0);
    expect(spy.livePrograms.size).toBe(11); // unlit, lit, pbr, shadow, sky, billboard, debug-lines, bloom-extract, bloom-blur, postprocess, fxaa

    const renderer = new ForwardRenderer(backend);
    const box = renderer.uploadMesh(createBoxGeometry());
    const tex = renderer.createCheckerTexture('checker', 16, 4);
    const normalTex = renderer.createNormalMapTexture('bevel-norm', 16, 2, 1.5);
    const fbo = renderer.createFramebuffer({ id: 'fbo', width: 128, height: 128 });
    const pbrMat = new Material({
      id: 'pbr',
      shadingModel: 'pbr',
      metallic: 0.85,
      roughness: 0.2,
      baseColorTexture: tex,
      normalTexture: normalTex,
    });
    renderer.environment.pointLights.push(
      createPointLight({ x: 3, y: 2, z: 1 }, { r: 1, g: 0.6, b: 0.2, a: 1 }, 6, 10),
    );

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 2 },
      QUALITY_PRESETS.balanced,
    );
    backend.resize(vp.physicalWidth, vp.physicalHeight);
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);

    // Full M6 frame: 2 shadow casters + 2 PBR opaque + 1 sky + 1 instanced billboard batch + 1 debug line batch + Bloom (3) + Composite + FXAA
    renderer.environment.sky.enabled = true;
    renderer.environment.debugViewMode = 'normals';
    const particleData = new Float32Array(32 * BILLBOARD_INSTANCE_FLOATS);
    const debugLineVerts = new Float32Array(4 * DEBUG_LINE_FLOATS);
    const frameStats = renderer.renderFrame(
      createCameraView(),
      vp,
      [
        { mesh: box, material: pbrMat, worldMatrix: new Matrix4() },
        { mesh: box, material: pbrMat, worldMatrix: new Matrix4().makeTranslation(2, 0, 0) },
      ],
      undefined,
      0xffffffff,
      [{ id: 'embers', instanceData: particleData, instanceCount: 32, blendMode: 'additive' }],
      { vertices: debugLineVerts, vertexCount: 4, depthTest: true },
    );
    expect(frameStats.skyRendered).toBe(true);
    expect(frameStats.instancedBillboardCalls).toBe(1);
    expect(frameStats.geometryMemoryBytes).toBeGreaterThan(0);
    expect(frameStats.textureMemoryBytes).toBeGreaterThan(0);
    expect(spy.drawElementsCalls).toBe(4); // 2 shadow + 2 main PBR
    expect(spy.drawElementsInstancedCalls).toBe(1); // 1 GPU-instanced draw for 32 particles
    expect(spy.drawArraysCalls).toBe(7); // 1 sky + 1 debug lines + 3 bloom + 1 composite + 1 fxaa
    expect(spy.colorMaskHistory).toEqual([false, true]);
    expect(spy.uniform3fvCount).toBeGreaterThanOrEqual(4);
    expect(spy.matrixTransposeFlags.every((flag) => flag === false)).toBe(true);
    renderer.environment.debugViewMode = 'none';

    // State caching test with shadows/sky/postprocess off
    renderer.environment.shadows.enabled = false;
    renderer.environment.sky.enabled = false;
    renderer.environment.postProcess.enabled = false;
    const enableBefore = spy.enableCalls;
    renderer.renderFrame(createCameraView(), vp, [
      { mesh: box, material: pbrMat, worldMatrix: new Matrix4() },
      { mesh: box, material: pbrMat, worldMatrix: new Matrix4().makeTranslation(2, 0, 0) },
    ]);
    expect(spy.enableCalls - enableBefore).toBe(2); // DEPTH_TEST + CULL_FACE once, not twice

    // Simulate WebGL context lost & restored
    let prevented = false;
    emit('webglcontextlost', {
      preventDefault: () => {
        prevented = true;
      },
    } as unknown as Event);
    spy.livePrograms.clear();
    spy.liveVaos.clear();
    spy.liveBuffers.clear();
    spy.liveTextures.clear();
    spy.liveFramebuffers.clear();
    spy.liveRenderbuffers.clear();
    expect(prevented).toBe(true);
    expect(backend.isContextLost).toBe(true);

    emit('webglcontextrestored', {} as Event);
    expect(backend.isContextLost).toBe(false);
    renderer.environment.shadows.enabled = true;
    renderer.environment.postProcess.enabled = true;
    renderer.renderFrame(createCameraView(), vp, [
      { mesh: box, material: pbrMat, worldMatrix: new Matrix4() },
    ]);
    expect(spy.drawArraysCalls).toBe(12); // 7 prior + 5 postprocess (extract/H/V/composite/fxaa) after restore

    // Dispose everything and verify ZERO GPU resource leaks
    renderer.destroyFramebuffer(fbo.id);
    renderer.dispose();
    backend.dispose();

    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
  });

  it('integrates WebGL2BackendModule + RendererModule cleanly via Engine', async () => {
    const { gl } = createFakeWebGL2Context();
    const { canvas } = createFakeCanvas(gl);

    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });

    engine.registerModule(new RendererModule()).registerModule(new WebGL2BackendModule({ canvas }));
    await engine.initialize();

    expect(engine.getModuleInitializationOrder()).toEqual(['renderer-webgl2', 'renderer']);
    expect(engine.resolve(RENDERER_TOKEN).backend.backendId).toBe('webgl2');

    engine.dispose();
  });

  it('allocates skinning VBO, uploads GPU jointMatrices in shadow & main passes, and frees all GL buffers', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const { canvas } = createFakeCanvas(gl);
    const backend = new WebGL2Backend({ canvas });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const skinnedMesh = new Mesh('skinned', 'SkinnedTri', [
      new MeshPrimitive({
        id: 'skinned:0',
        vertices: createInterleavedVertexBuffer(
          new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
          new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
          new Float32Array([0, 0, 1, 0, 0, 1]),
        ),
        indices: new Uint16Array([0, 1, 2]),
        skinning: {
          joints: new Uint16Array([0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0]),
          weights: new Float32Array([1, 0, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0]),
        },
      }),
    ]);

    const handle = renderer.uploadMesh(skinnedMesh);
    // 3 mesh buffers (VBO + skinVBO + IBO) + 3 billboard buffers + 1 debug-line VBO
    expect(spy.liveBuffers.size).toBe(7);

    const jointMats = new Float32Array(32);
    jointMats.set(new Matrix4().identity().elements, 0);
    jointMats.set(new Matrix4().makeTranslation(0, 0.5, 0).elements, 16);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const stats = renderer.renderFrame(createCameraView(), vp, [
      {
        mesh: handle,
        material: new Material({ id: 'skin-pbr', shadingModel: 'pbr' }),
        worldMatrix: new Matrix4(),
        jointMatrices: jointMats,
      },
    ]);

    expect(stats.shadowDrawCalls).toBe(1);
    expect(stats.opaqueCalls).toBe(1);
    expect(spy.matrixTransposeFlags.every((f) => f === false)).toBe(true);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
  });

  it('runs WebGL2TransformFeedbackParticles Ping-Pong simulation and frees 100% of GPU objects', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const initial = new Float32Array(64 * TF_PARTICLE_STRIDE_FLOATS);
    const tfParticles = new WebGL2TransformFeedbackParticles(gl, initial);

    const bufBefore = tfParticles.getActiveBuffer();
    tfParticles.step({ deltaTime: 1 / 60 });
    const bufAfter = tfParticles.getActiveBuffer();
    expect(bufAfter).not.toBe(bufBefore);
    expect(spy.tfBeginCalls).toBe(1);

    tfParticles.dispose();
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveTransformFeedbacks.size).toBe(0);
  });
});
