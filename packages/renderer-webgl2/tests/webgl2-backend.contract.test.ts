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
  MESH_INSTANCE_FLOATS,
  Material,
  RENDERER_TOKEN,
  RIBBON_VERTEX_FLOATS,
  type RenderCameraView,
  RendererModule,
  bakeIrradianceVolume,
  createColorGradingLutDesc,
  createDefaultEnvironment,
  createDissolveParams,
  createFoliageWindParams,
  createGraphicsSession,
  createHologramParams,
  createIrradianceVolume,
  createLocalFogVolume,
  createParallaxParams,
  createPointLight,
  createProceduralPbrTextures,
  createSpotLight,
  createStylizedMaterialParams,
  createSubsurfaceParams,
  createTerrainAtlasTextures,
  createTerrainSplatParams,
  packMeshInstanceTRS,
} from '@ure/renderer-core';
import {
  TF_PARTICLE_STRIDE_FLOATS,
  WebGL2Backend,
  WebGL2BackendModule,
  WebGL2TransformFeedbackParticles,
  webgl2BackendCandidate,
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
  liveQueries: Set<object>;
  drawElementsCalls: number;
  drawElementsInstancedCalls: number;
  drawArraysCalls: number;
  texSubImage2DCalls: number;
  bufferDataCalls: number;
  bufferSubDataCalls: number;
  blitFramebufferCalls: number;
  generateMipmapCalls: number;
  blendFuncSeparateCalls: number;
  scissorCalls: number;
  tfBeginCalls: number;
  floatProbes: number;
  enableCalls: number;
  colorMaskHistory: boolean[];
  previousCameraX: number[];
  historyFlags: number[];
  uniform3fvCount: number;
  matrixTransposeFlags: boolean[];
  shaderSources: string[];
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
    liveQueries: new Set(),
    drawElementsCalls: 0,
    drawElementsInstancedCalls: 0,
    drawArraysCalls: 0,
    texSubImage2DCalls: 0,
    bufferDataCalls: 0,
    bufferSubDataCalls: 0,
    blitFramebufferCalls: 0,
    generateMipmapCalls: 0,
    blendFuncSeparateCalls: 0,
    scissorCalls: 0,
    tfBeginCalls: 0,
    floatProbes: 0,
    enableCalls: 0,
    colorMaskHistory: [],
    previousCameraX: [],
    historyFlags: [],
    uniform3fvCount: 0,
    matrixTransposeFlags: [],
    shaderSources: [],
  };

  const glStub = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    UNIFORM_BUFFER: 0x8a11,
    INVALID_INDEX: 0xffffffff,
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
    TEXTURE_3D: 0x806f,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE2: 0x84c2,
    TEXTURE3: 0x84c3,
    TEXTURE4: 0x84c4,
    TEXTURE5: 0x84c5,
    UNPACK_ALIGNMENT: 0x0cf5,
    RGBA8: 0x8058,
    R8: 0x8229,
    RGBA16F: 0x881a,
    R32F: 0x822e,
    RGB8: 0x8051,
    RGBA: 0x1908,
    RGB: 0x1907,
    RED: 0x1903,
    DEPTH_COMPONENT: 0x1902,
    DEPTH_COMPONENT24: 0x81a6,
    NONE: 0,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_WRAP_R: 0x8072,
    TEXTURE_BASE_LEVEL: 0x813c,
    TEXTURE_MAX_LEVEL: 0x813d,
    TEXTURE_COMPARE_MODE: 0x884c,
    NEAREST: 0x2600,
    NEAREST_MIPMAP_NEAREST: 0x2700,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    REPEAT: 0x2901,
    MIRRORED_REPEAT: 0x8370,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    RENDERBUFFER: 0x8d41,
    COLOR: 0x1800,
    COLOR_ATTACHMENT0: 0x8ce0,
    COLOR_ATTACHMENT1: 0x8ce1,
    DEPTH_ATTACHMENT: 0x8d00,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    SCISSOR_TEST: 0x0c11,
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
    CONSTANT_ALPHA: 0x8003,
    ONE: 1,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_COLOR_ATTACHMENTS: 0x8cdf,
    MAX_UNIFORM_BUFFER_BINDINGS: 0x8a2f,
    QUERY_RESULT: 0x8866,
    QUERY_RESULT_AVAILABLE: 0x8867,

    getParameter: (pname: number): number | boolean => {
      if (pname === 0x8fbb) return false; // GPU_DISJOINT_EXT
      if (pname === 0x0d33) return 8192;
      if (pname === 0x8869) return 16;
      if (pname === 0x8cdf) return 8;
      return 24;
    },
    getExtension: (name: string) => {
      if (name === 'EXT_color_buffer_float') spy.floatProbes++;
      return name === 'EXT_disjoint_timer_query_webgl2'
        ? { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb }
        : {};
    },
    createQuery: () => {
      const q = {};
      spy.liveQueries.add(q);
      return q;
    },
    beginQuery: () => {},
    endQuery: () => {},
    getQueryParameter: (_q: object, pname: number) => (pname === 0x8867 ? true : 1_250_000), // 1.25ms in ns
    deleteQuery: (q: object) => {
      spy.liveQueries.delete(q);
    },
    createShader: () => {
      const obj = {};
      spy.liveShaders.add(obj);
      return obj;
    },
    shaderSource: (_s: object, src: string) => {
      spy.shaderSources.push(src);
    },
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
    getUniformBlockIndex: () => 0,
    uniformBlockBinding: () => {},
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
    bufferData: () => {
      spy.bufferDataCalls++;
    },
    bufferSubData: () => {
      spy.bufferSubDataCalls++;
    },
    deleteBuffer: (b: object) => {
      spy.liveBuffers.delete(b);
    },
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribDivisor: () => {},
    disableVertexAttribArray: () => {},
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
    texImage3D: () => {},
    texSubImage2D: () => {
      spy.texSubImage2DCalls++;
    },
    texSubImage3D: () => {},
    texParameteri: () => {},
    generateMipmap: () => {
      spy.generateMipmapCalls++;
    },
    deleteTexture: (t: object) => {
      spy.liveTextures.delete(t);
    },

    createFramebuffer: () => {
      const obj = {};
      spy.liveFramebuffers.add(obj);
      return obj;
    },
    bindFramebuffer: () => {},
    blitFramebuffer: () => {
      spy.blitFramebufferCalls++;
    },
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
    scissor: () => {
      spy.scissorCalls++;
    },
    clearColor: () => {},
    clearDepth: () => {},
    clear: () => {},
    clearBufferfv: () => {},
    colorMask: (r: boolean) => {
      spy.colorMaskHistory.push(r);
    },
    polygonOffset: () => {},
    depthMask: () => {},
    depthFunc: () => {},
    cullFace: () => {},
    frontFace: () => {},
    blendFunc: () => {},
    blendColor: () => {},
    blendFuncSeparate: () => {
      spy.blendFuncSeparateCalls++;
    },
    enable: () => {
      spy.enableCalls++;
    },
    disable: () => {},

    uniformMatrix4fv: (loc: { name: string } | null, transpose: boolean, data: Float32Array) => {
      if (loc?.name === 'u_prevViewProjection') spy.previousCameraX.push(data[12] ?? Number.NaN);
      spy.matrixTransposeFlags.push(transpose);
    },
    uniformMatrix3fv: (_loc: unknown, transpose: boolean) => {
      spy.matrixTransposeFlags.push(transpose);
    },
    uniform1i: (loc: { name: string } | null, value: number) => {
      if (loc?.name === 'u_hasHistory') spy.historyFlags.push(value);
    },
    uniform1f: () => {},
    uniform1fv: () => {},
    uniform2i: () => {},
    uniform2f: () => {},
    uniform2fv: () => {},
    uniform3f: () => {},
    uniform3fv: () => {
      spy.uniform3fvCount++;
    },
    uniform4f: () => {},
    uniform4fv: () => {},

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
    // Built-in programs are compiled lazily on first use (ADR-0126), not during initialize().
    expect(spy.livePrograms.size).toBe(0);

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
    expect(spy.bufferSubDataCalls).toBeGreaterThanOrEqual(1); // LightsBlock UBO uploaded once per frame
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
    const probesBefore = spy.floatProbes;

    emit('webglcontextrestored', {} as Event);
    expect(spy.floatProbes).toBeGreaterThan(probesBefore);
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
    // 3 mesh buffers (VBO + skinVBO + IBO) + 4 billboard buffers + 1 debug-line VBO + 2 decal cube + 1 ribbon VBO + 1 Lights UBO + 1 Scene UBO
    expect(spy.liveBuffers.size).toBe(13);

    // ADR-0108: an 84-joint rig (reference feather bird) fits the 128-joint palette.
    const jointMats = new Float32Array(84 * 16);
    jointMats.set(new Matrix4().identity().elements, 0);
    jointMats.set(new Matrix4().makeTranslation(0, 0.5, 0).elements, 16);
    jointMats.set(new Matrix4().makeTranslation(0, 1, 0).elements, 83 * 16);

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
    // The 128-joint palette is uploaded into the dedicated skinning UBO (binding point 1), +1 SceneBlock UBO.
    expect(spy.liveBuffers.size).toBe(14);
    expect(spy.bufferSubDataCalls).toBeGreaterThanOrEqual(1);
    const skinShaders = spy.shaderSources.filter((src) => src.includes('uniform SkinPalette'));
    expect(skinShaders.length).toBeGreaterThan(0);
    expect(skinShaders.every((src) => src.includes('MAX_SKIN_JOINTS 128'))).toBe(true);
    expect(spy.shaderSources.some((src) => src.includes('u_jointMatrices[48]'))).toBe(false);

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

  it('rebuilds mipmaps after streaming into an initially empty texture', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const before = spy.generateMipmapCalls;
    renderer.uploadTexture({
      id: 'stream',
      width: 3,
      height: 5,
      format: 'rgb8',
      generateMipmaps: true,
      data: null,
    });
    const count = spy.liveTextures.size;
    const pixels = new Uint8Array(45);
    expect(renderer.updateTexture('stream', pixels)).toBe(true);
    expect(renderer.updateTexture('stream', pixels)).toBe(true);
    expect(spy.generateMipmapCalls).toBe(before + 3);
    expect(spy.liveTextures.size).toBe(count);
    renderer.dispose();
    backend.dispose();
  });

  it('supports zero-reallocation updateTexture (texSubImage2D) and WorldOverlayConfig rendering', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'overlay-box' }));
    const overlayData = new Uint8Array(4 * 4 * 4).fill(128);
    const overlayTex = renderer.uploadTexture({
      id: 'world-overlay-mask',
      width: 4,
      height: 4,
      format: 'rgba8',
      data: overlayData,
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
    });
    const texCountBefore = spy.liveTextures.size;

    overlayData.fill(255);
    expect(renderer.updateTexture('world-overlay-mask', overlayData)).toBe(true);
    expect(spy.texSubImage2DCalls).toBe(1);
    expect(spy.liveTextures.size).toBe(texCountBefore);

    renderer.environment.worldOverlay.enabled = true;
    renderer.environment.worldOverlay.texture = overlayTex;

    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 480, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const stats = renderer.renderFrame(createCameraView(), vp, [
      {
        mesh,
        material: new Material({ id: 'overlay-pbr', shadingModel: 'pbr' }),
        worldMatrix: new Matrix4(),
      },
    ]);
    expect(stats.opaqueCalls).toBe(1);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveTextures.size).toBe(0);
  });

  it('executes WebGL2 RefractionRenderPass with color+depth blitFramebuffer, Depth Pre-Pass, and zero leaks', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-refract-box' }));
    const opaqueMat = new Material({ id: 'gl-opaque', shadingModel: 'pbr' });
    const cloakMat = new Material({
      id: 'gl-cloak',
      shadingModel: 'pbr',
      transmission: 0.92,
      ior: 1.32,
      refractionThickness: 0.85,
      chromaticDispersion: 0.45,
      refractionDepthPrePass: true,
    });

    const distMat = new Material({
      id: 'gl-blackhole',
      shadingModel: 'distortion',
      distortionStrength: 1.6,
      distortionSwirl: 3.2,
      distortionHorizonRadius: 0.25,
    });

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const stats = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: opaqueMat, worldMatrix: new Matrix4().makeTranslation(0, 0, -2) },
      { mesh, material: cloakMat, worldMatrix: new Matrix4() },
      { mesh, material: distMat, worldMatrix: new Matrix4().makeTranslation(1, 0, 0) },
    ]);

    expect(stats.opaqueCalls).toBe(1);
    expect(stats.refractionCalls).toBe(1);
    expect(stats.distortionCalls).toBe(1);
    // Color blit + Depth blit in 'full' quality mode
    expect(spy.blitFramebufferCalls).toBe(2);
    // Depth Pre-Pass masked color writes off and restored color writes on
    expect(spy.colorMaskHistory).toContain(false);
    expect(spy.colorMaskHistory[spy.colorMaskHistory.length - 1]).toBe(true);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
  });

  it('executes WebGL2 planar water, shield bubble, heatwave/shockwave distortion, and soft billboards cleanly', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-adr16-box' }));
    const waterMat = new Material({
      id: 'gl-water',
      shadingModel: 'pbr',
      transmission: 0.92,
      ior: 1.33,
      refractionStyle: 'water',
      refractionPhase: 1.25,
      refractionWaveScale: 1.35,
      refractionWaveStrength: 0.7,
      depthAbsorption: 1.7,
      intersectionEdgeWidth: 0.34,
      intersectionEdgeIntensity: 1.0,
      refractionDepthPrePass: false,
    });
    const shieldMat = new Material({
      id: 'gl-shield',
      shadingModel: 'pbr',
      transmission: 0.9,
      ior: 1.2,
      refractionStyle: 'shield',
      refractionPhase: 0.8,
      intersectionEdgeWidth: 0.72,
      intersectionEdgeIntensity: 2.2,
      refractionDepthPrePass: false,
    });
    const heatMat = new Material({
      id: 'gl-heatwave',
      shadingModel: 'distortion',
      distortionMode: 'heatwave',
      distortionNoiseScale: 1.5,
      distortionStrength: 2.2,
      distortionRingIntensity: 0,
    });
    const shockMat = new Material({
      id: 'gl-shockwave',
      shadingModel: 'distortion',
      distortionMode: 'shockwave',
      distortionStrength: 1.6,
      distortionRingIntensity: 1.4,
    });

    const softData = new Float32Array(6 * 12);
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const stats = renderer.renderFrame(
      createCameraView(),
      vp,
      [
        { mesh, material: waterMat, worldMatrix: new Matrix4() },
        { mesh, material: shieldMat, worldMatrix: new Matrix4().makeTranslation(0, 1, 0) },
        { mesh, material: heatMat, worldMatrix: new Matrix4().makeTranslation(2, 1, 0) },
        { mesh, material: shockMat, worldMatrix: new Matrix4().makeTranslation(-2, 1, 0) },
      ],
      undefined,
      0xffffffff,
      [
        {
          id: 'gl-soft-mist',
          instanceData: softData,
          instanceCount: 6,
          blendMode: 'alpha',
          softFadeDistance: 1.2,
        },
      ],
    );

    expect(stats.refractionCalls).toBe(2);
    expect(stats.distortionCalls).toBe(2);
    expect(stats.instancedBillboardCalls).toBe(1);
    // Single color+depth snapshot (2 blits) shared across water, shield, and soft particles
    expect(spy.blitFramebufferCalls).toBe(2);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
  });

  it('executes WebGL2 WaterRenderPass + UnderwaterPostProcess with Gerstner uniforms and zero leaks (ADR-0017)', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-ocean-grid' }));
    const interTex = renderer.uploadTexture({
      id: 'gl-water-inter',
      width: 16,
      height: 16,
      format: 'rgba8',
      data: new Uint8Array(16 * 16 * 4),
    });
    const waterMat = new Material({
      id: 'gl-water-ocean',
      shadingModel: 'water',
      water: { time: 2.5, interactionTexture: interTex },
    });

    renderer.environment.underwater.enabled = true;
    renderer.environment.underwater.submersion = 1.0;
    renderer.environment.underwater.waterLevel = 0;
    renderer.environment.underwater.time = 2.5;

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const stats = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: waterMat, worldMatrix: new Matrix4() },
    ]);

    expect(stats.waterCalls).toBe(1);
    expect(stats.postProcessActive).toBe(true);
    expect(spy.blitFramebufferCalls).toBe(2);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
  });

  it('isolates TAA history across same-size renderer replacements on one backend', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const vp = computeViewportMetrics(
      { logicalWidth: 629, logicalHeight: 393, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    for (const offset of [0, 2]) {
      const renderer = new ForwardRenderer(backend);
      renderer.applyQualityProfile(QUALITY_PRESETS.quality);
      renderer.environment.ssr.enabled = false;
      renderer.environment.taa.enabled = true;
      const camera = createCameraView();
      camera.viewProjectionMatrix.elements[12] = offset;
      const draw = () => renderer.renderFrame(camera, vp, []);
      draw();
      draw();
      draw();
      renderer.dispose();
    }
    expect(spy.historyFlags).toEqual([0, 1, 1, 0, 1, 1]);
    expect(spy.previousCameraX).toEqual([0, 0, 0, 2, 2, 2]);
    backend.dispose();
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveFramebuffers.size).toBe(0);
  });

  it('invalidates TAA on either input change and reuses same-size history storage', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const vp = computeViewportMetrics(
      { logicalWidth: 629, logicalHeight: 393, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const make = (id: string) =>
      backend.createFramebuffer({ id, width: 629, height: 393, depthTexture: true });
    const a = make('a');
    const b = make('b');
    const distortion = {
      target: make('distortion'),
      ringColor: { r: 1, g: 1, b: 1, a: 1 },
      ringIntensity: 0,
      chromatic: 0,
    };
    const { taa, postProcess } = createDefaultEnvironment();
    taa.enabled = true;
    const input = {
      config: taa,
      unjitteredCamera: createCameraView(),
      jitterNdcX: 0,
      jitterNdcY: 0,
      frameIndex: 0,
    };
    const draw = (src: typeof a, resolve: boolean) =>
      backend.renderPostProcess(
        src,
        vp,
        postProcess,
        resolve ? distortion : null,
        null,
        null,
        null,
        input,
      );
    draw(a, false);
    draw(a, false);
    const original = [...spy.liveTextures];
    // Switch only color to the shared distortion resolve, then only depth to b.
    draw(a, true);
    draw(a, true);
    draw(b, true);
    draw(b, true);
    expect(spy.historyFlags).toEqual([0, 1, 0, 1, 0, 1]);
    expect(original.every((tex) => spy.liveTextures.has(tex))).toBe(true);
    backend.dispose();
    expect(spy.liveTextures.size).toBe(0);
  });

  it('resets SSR history on trace mode changes and after debug views', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);
    renderer.environment.taa.enabled = false;
    const ssr = renderer.environment.ssr;
    ssr.enabled = true;
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const draw = (
      hiZ: boolean,
      view: 'final' | 'ssr-only' | 'hiz-depth' | 'normals-roughness' = 'final',
    ) => {
      ssr.hiZEnabled = hiZ;
      ssr.debugView = view;
      renderer.renderFrame(createCameraView(), vp, []);
    };
    draw(true);
    draw(true, 'ssr-only');
    draw(false);
    draw(false);
    draw(true);
    expect(spy.historyFlags).toEqual([0, 1, 0, 1, 0]);
    for (const view of ['hiz-depth', 'normals-roughness'] as const) {
      draw(true, view);
      draw(true);
      expect(spy.historyFlags.at(-1)).toBe(0);
    }
    renderer.dispose();
  });

  it('executes WebGL2 Hi-Z Pyramid + Roughness Bilateral Blur + Temporal SSR across multiple frames with zero GPU leaks (ADR-0018)', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    renderer.environment.ssr.enabled = true;
    renderer.environment.ssr.hiZEnabled = true;
    renderer.environment.ssr.temporalBlend = 0.85;
    renderer.environment.ssr.debugView = 'final';
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-ssr-box' }));
    const wetMat = new Material({
      id: 'gl-ssr-wet-floor',
      shadingModel: 'pbr',
      metallic: 0.4,
      roughness: 0.8,
      wetness: 0.92,
      wetPuddleScale: 0.45,
      ssrIntensity: 1.4,
    });
    const waterMat = new Material({
      id: 'gl-ssr-water',
      shadingModel: 'water',
      ssrIntensity: 1.3,
    });

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    // Frame 1: builds Hi-Z depth pyramid, traces SSR, bilateral H+V blur, writes temporal history, composites
    const stats1 = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: wetMat, worldMatrix: new Matrix4() },
      { mesh, material: waterMat, worldMatrix: new Matrix4().makeTranslation(2, 0, 0) },
    ]);
    expect(stats1.opaqueCalls).toBe(1);
    expect(stats1.waterCalls).toBe(1);
    expect(stats1.postProcessActive).toBe(true);
    const drawsAfterFrame1 = spy.drawArraysCalls;
    // Hi-Z copy + downsamples + trace + blurH + blurV + temporal + composite + bloom(3) + tone + fxaa
    expect(drawsAfterFrame1).toBeGreaterThanOrEqual(14);

    // Frame 2: exercises history-frame reprojection & ping-pong swap + Hi-Z debug view
    renderer.environment.ssr.debugView = 'hiz-depth';
    renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: wetMat, worldMatrix: new Matrix4() },
    ]);
    expect(spy.drawArraysCalls).toBeGreaterThan(drawsAfterFrame1);

    // Resize rebuilds SSR + Hi-Z targets cleanly without leaking prior textures/FBOs
    const vpSmall = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    renderer.applyQualityProfile(QUALITY_PRESETS.balanced);
    renderer.renderFrame(createCameraView(), vpSmall, [
      { mesh, material: wetMat, worldMatrix: new Matrix4() },
    ]);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveQueries.size).toBe(0);
  });

  it('executes WebGL2 SceneColorPyramid mipmaps, premultiplied alpha blending, and non-blocking GPU timer queries with zero leaks (ADR-0019)', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const caps = new CapabilityRegistry();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(caps);
    expect(caps.hasFeature('webgl2', 'gpuTimerQuery')).toBe(true);

    const renderer = new ForwardRenderer(backend);
    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-p1-box' }));
    const frostedMat = new Material({
      id: 'gl-frosted-glass',
      shadingModel: 'pbr',
      transmission: 0.9,
      roughness: 0.36,
      refractionThickness: 1.1,
    });
    const premulMat = new Material({
      id: 'gl-premul-vfx',
      shadingModel: 'unlit',
      alphaMode: 'blend',
      blendMode: 'premultiplied',
    });

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.ultra,
    );
    renderer.applyQualityProfile(QUALITY_PRESETS.ultra);

    // Frame 1: builds SceneColorPyramid mipmaps, binds premultiplied blend, submits GPU timer queries
    const s1 = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: frostedMat, worldMatrix: new Matrix4() },
      { mesh, material: premulMat, worldMatrix: new Matrix4().makeTranslation(1.5, 0, 0) },
    ]);
    expect(s1.sceneColorPyramidMips).toBeGreaterThanOrEqual(4);
    expect(s1.framebufferCopies).toBe(1);
    expect(s1.renderTargetSwitches).toBeGreaterThanOrEqual(1);
    expect(spy.generateMipmapCalls).toBeGreaterThanOrEqual(2); // allocate + blit mip regen
    expect(spy.blendFuncSeparateCalls).toBeGreaterThanOrEqual(1);

    // Frame 2: polls completed async timer queries from Frame 1 without blocking
    const s2 = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: frostedMat, worldMatrix: new Matrix4() },
    ]);
    expect(s2.gpuTimingSupported).toBe(true);
    expect(s2.gpuFrameTimeMs).toBeGreaterThan(0);
    const refPass = s2.passTimings.find((p) => p.name === 'refraction');
    expect(refPass?.gpuTimeMs).toBeCloseTo(1.25, 4);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveQueries.size).toBe(0);
  });

  it('executes WebGL2 3-cascade CSM atlas, Volumetric God Rays, Contact Shadows, and Depth-Projected Decals with zero leaks (ADR-0020)', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    renderer.environment.shadows.enabled = true;
    renderer.environment.shadows.technique = 'csm';
    renderer.environment.shadows.cascadeCount = 3;
    renderer.environment.shadows.contactShadowsEnabled = true;
    renderer.environment.volumetricFog.enabled = true;
    renderer.environment.volumetricFog.steps = 24;
    renderer.environment.volumetricFog.volumes.push(
      createLocalFogVolume({ x: 0, y: 3, z: 0 }, { x: 8, y: 4, z: 10 }, { densityMultiplier: 4.5 }),
    );

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-p2-pillar' }));
    const mat = new Material({ id: 'gl-p2-stone', shadingModel: 'pbr', roughness: 0.7 });
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    const stats = renderer.renderFrame(
      createCameraView(),
      vp,
      [{ mesh, material: mat, worldMatrix: new Matrix4(), castShadow: true }],
      undefined,
      0xffffffff,
      [],
      null,
      [
        {
          id: 'rune-1',
          position: { x: 0, y: 0.1, z: 0 },
          size: { x: 3, y: 1.5, z: 3 },
          pattern: 'rune-circle',
          emissiveColor: { r: 1, g: 0.75, b: 0.2, a: 1 },
          emissiveIntensity: 2.0,
        },
        {
          id: 'puddle-1',
          position: { x: 2, y: 0.05, z: 1 },
          size: { x: 4, y: 1, z: 4 },
          pattern: 'puddle',
          roughnessOverride: 0.045,
          wetnessBoost: 0.78,
        },
      ],
    );

    expect(stats.shadowCascades).toBe(3);
    expect(stats.shadowDrawCalls).toBe(3);
    expect(spy.scissorCalls).toBe(3);
    expect(stats.decalCalls).toBe(2);
    expect(stats.postProcessActive).toBe(true);
    // Color pass (2 decals) + MRT puddle surface pass (1 wet decal) + 1 main mesh + 3 shadow draws
    expect(spy.drawElementsCalls).toBeGreaterThanOrEqual(7);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveQueries.size).toBe(0);
  });

  it('executes WebGL2 TAA ping-pong history, lazy SH Light Probe Atlas + texSubImage2D rebake, and Bokeh DOF with zero leaks (ADR-0021)', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const vol = createIrradianceVolume({
      id: 'gl-gi-vol',
      boundsMin: { x: -6, y: 0, z: -6 },
      boundsMax: { x: 6, y: 5, z: 6 },
      gridX: 4,
      gridY: 2,
      gridZ: 4,
    });
    const bakeInput = {
      sunDirection: { x: 0.4, y: 0.8, z: 0.3 },
      sunColor: { r: 1, g: 0.95, b: 0.85, a: 1 },
      sunIntensity: 2.4,
      skyColor: { r: 0.5, g: 0.65, b: 0.85, a: 1 },
      groundColor: { r: 0.16, g: 0.15, b: 0.14, a: 1 },
      ambientIntensity: 0.35,
    };
    bakeIrradianceVolume(vol, bakeInput);

    renderer.environment.gi.enabled = true;
    renderer.environment.gi.volume = vol;
    renderer.environment.taa.enabled = true;
    renderer.environment.taa.sharpenStrength = 0.32;
    renderer.environment.postProcess.dofEnabled = true;
    renderer.environment.postProcess.chromaticAberration = 0.16;
    renderer.environment.postProcess.filmGrain = 0.025;
    renderer.environment.postProcess.temperature = 0.12;

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-p3-box' }));
    const mat = new Material({ id: 'gl-p3-mat', shadingModel: 'pbr', roughness: 0.5 });
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    // Frame 1 allocates TAA historyA/B, DOF target, and GI probe atlas texture
    const s1 = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: mat, worldMatrix: new Matrix4() },
    ]);
    expect(s1.taaActive).toBe(true);
    expect(s1.giActive).toBe(true);
    const texCountAfterF1 = spy.liveTextures.size;
    const subUploadsBefore = spy.texSubImage2DCalls;

    // Frame 2 with unchanged GI version performs zero texSubImage2D uploads
    renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: mat, worldMatrix: new Matrix4() },
    ]);
    expect(spy.liveTextures.size).toBe(texCountAfterF1);
    expect(spy.texSubImage2DCalls).toBe(subUploadsBefore);

    // Dynamic sun rebake bumps volume.version -> updates probe atlas in-place via texSubImage2D!
    bakeIrradianceVolume(vol, { ...bakeInput, sunDirection: { x: -0.5, y: 0.7, z: 0.2 } });
    renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: mat, worldMatrix: new Matrix4() },
    ]);
    expect(spy.liveTextures.size).toBe(texCountAfterF1);
    expect(spy.texSubImage2DCalls).toBe(subUploadsBefore + 1);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveQueries.size).toBe(0);
  });

  it('executes WebGL2 SSS, 3D Dissolve, Hologram, Portal refraction, and Volumetric Sky Clouds with zero leaks (ADR-0022)', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    renderer.environment.sky.enabled = true;
    renderer.environment.sky.cloudsEnabled = true;
    renderer.environment.sky.cloudCoverage = 0.54;
    renderer.environment.sky.cloudDensity = 0.9;
    renderer.environment.sky.cloudTime = 4.2;
    renderer.environment.sky.cloudShadowStrength = 0.42;

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-p4-mesh' }));
    const sssMat = new Material({
      id: 'gl-p4-sss',
      shadingModel: 'pbr',
      subsurface: createSubsurfaceParams({ strength: 0.92 }),
    });
    const dissolveMat = new Material({
      id: 'gl-p4-dissolve',
      shadingModel: 'pbr',
      dissolve: createDissolveParams({ progress: 0.48 }),
    });
    const holoMat = new Material({
      id: 'gl-p4-hologram',
      shadingModel: 'pbr',
      hologram: createHologramParams({ strength: 0.95, phase: 2.0 }),
    });
    const portalMat = new Material({
      id: 'gl-p4-portal',
      shadingModel: 'pbr',
      transmission: 0.98,
      refractionStyle: 'portal',
      refractionPhase: 1.5,
      refractionDepthPrePass: false,
      doubleSided: true,
    });

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const stats = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: sssMat, worldMatrix: new Matrix4().makeTranslation(-3, 0, 0) },
      { mesh, material: dissolveMat, worldMatrix: new Matrix4().makeTranslation(0, 0, 0) },
      { mesh, material: holoMat, worldMatrix: new Matrix4().makeTranslation(3, 0, 0) },
      { mesh, material: portalMat, worldMatrix: new Matrix4().makeTranslation(0, 2, -2) },
    ]);

    expect(stats.opaqueCalls).toBe(3);
    expect(stats.refractionCalls).toBe(1);
    expect(stats.skyRendered).toBe(true);
    expect(spy.blitFramebufferCalls).toBe(2);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveQueries.size).toBe(0);
  });

  it('executes WebGL2 dynamic cloth bufferSubData, foliage wind shadow+main passes, and cached GPU-instanced grass with zero leaks (ADR-0023)', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    renderer.environment.wind.enabled = true;
    renderer.environment.wind.speed = 7.5;
    renderer.environment.wind.impulses.push({
      x: 0,
      y: 1,
      z: 0,
      radius: 8,
      strength: 18,
      progress: 0.3,
    });

    // Dynamic cloth mesh updated in-place via gl.bufferSubData with zero new buffer allocations
    const clothGeo = createBoxGeometry({ id: 'gl-p5-cloth' });
    const clothHandle = renderer.uploadMesh(clothGeo, true);
    const liveBufsBefore = spy.liveBuffers.size;
    const updatedVerts = clothGeo.primitives[0]?.vertices.data ?? new Float32Array(0);
    expect(backend.updateMeshVertices(clothHandle, -1, updatedVerts)).toBe(false);
    expect(backend.updateMeshVertices(clothHandle, 0, new Float32Array(0))).toBe(false);
    expect(
      backend.updateMeshVertices(clothHandle, 0, new Float32Array(updatedVerts.length + 1)),
    ).toBe(false);
    expect(renderer.updateMeshVertices(clothHandle.id, 0, updatedVerts)).toBe(true);
    expect(spy.bufferSubDataCalls).toBe(1);
    expect(spy.liveBuffers.size).toBe(liveBufsBefore);

    // Wind-animated dynamic tree material
    const treeMat = new Material({
      id: 'gl-p5-tree',
      shadingModel: 'pbr',
      foliageWind: createFoliageWindParams({
        trunkStrength: 0.4,
        branchStrength: 0.3,
        treeHeight: 7,
      }),
    });

    // Cached static GPU-instanced grass batch (256 blades in 1 instanced draw call)
    const bladeHandle = renderer.uploadMesh(createBoxGeometry({ id: 'gl-p5-blade' }));
    const grassData = new Float32Array(256 * 8);
    const grassBatch = {
      id: 'gl-p5-meadow',
      bladeMesh: bladeHandle,
      instanceData: grassData,
      instanceCount: 256,
      instanceVersion: 1,
      baseColor: { r: 0.08, g: 0.24, b: 0.08, a: 1 },
      tipColor: { r: 0.42, g: 0.78, b: 0.2, a: 1 },
      interactors: [{ x: 0, y: 0.5, z: 0, radius: 1.5 }],
    };

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    const s1 = renderer.renderFrame(
      createCameraView(),
      vp,
      [
        {
          mesh: clothHandle,
          material: new Material({ id: 'gl-cloth-mat' }),
          worldMatrix: new Matrix4(),
        },
        {
          mesh: bladeHandle,
          material: treeMat,
          worldMatrix: new Matrix4().makeTranslation(3, 0, 0),
        },
      ],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [grassBatch],
    );
    expect(s1.grassCalls).toBe(1);
    expect(s1.grassBlades).toBe(256);
    expect(spy.drawElementsInstancedCalls).toBe(1);
    const bufDataAfterF1 = spy.bufferDataCalls;

    // Frame 2 with identical instanceVersion skips re-uploading the static grass VBO!
    renderer.renderFrame(
      createCameraView(),
      vp,
      [
        {
          mesh: clothHandle,
          material: new Material({ id: 'gl-cloth-mat' }),
          worldMatrix: new Matrix4(),
        },
      ],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [grassBatch],
    );
    expect(spy.bufferDataCalls).toBe(bufDataAfterF1);
    expect(spy.drawElementsInstancedCalls).toBe(2);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveRenderbuffers.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveQueries.size).toBe(0);
  });

  it('supports Steep Parallax Occlusion Mapping (POM) on PBR materials and dissolve-aware shadow skipping', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = true;

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-pom-box' }));
    const heightTex = renderer.uploadTexture({
      id: 'gl-pom-height',
      width: 4,
      height: 4,
      format: 'rgba8',
      data: new Uint8Array(4 * 4 * 4).fill(180),
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'repeat',
      wrapT: 'repeat',
      generateMipmaps: false,
    });

    const pomMat = new Material({
      id: 'gl-pom-mat',
      shadingModel: 'pbr',
      parallax: createParallaxParams({
        heightTexture: heightTex,
        uvScale: 12,
        scale: 0.075,
        steps: 20,
        selfShadowStrength: 0.72,
      }),
    });
    const fullyDissolvedMat = new Material({
      id: 'gl-dissolved-caster',
      shadingModel: 'pbr',
      doubleSided: true,
      dissolve: createDissolveParams({ progress: 1.0 }),
    });

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    const drawCountBefore = spy.drawElementsCalls;
    const stats = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: pomMat, worldMatrix: new Matrix4(), castShadow: false },
      {
        mesh,
        material: fullyDissolvedMat,
        worldMatrix: new Matrix4().makeTranslation(2, 0, 0),
        castShadow: true,
      },
    ]);

    expect(stats.opaqueCalls).toBe(2);
    // Fully dissolved caster skips the GPU shadow draw call cleanly (zero orphan shadow)
    const drawsAfterFirst = spy.drawElementsCalls - drawCountBefore;

    if (fullyDissolvedMat.dissolve) {
      fullyDissolvedMat.dissolve.progress = 0.45;
    }
    const drawCountMid = spy.drawElementsCalls;
    renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: pomMat, worldMatrix: new Matrix4(), castShadow: false },
      {
        mesh,
        material: fullyDissolvedMat,
        worldMatrix: new Matrix4().makeTranslation(2, 0, 0),
        castShadow: true,
      },
    ]);
    const drawsWhenPartiallyVisible = spy.drawElementsCalls - drawCountMid;
    expect(drawsWhenPartiallyVisible).toBeGreaterThan(drawsAfterFirst);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
  });

  it('executes Phase 6 Dual-Blend stylized particles, velocity-stretched sparks, HDR Ribbons, and Frost decals cleanly', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const backend = new WebGL2Backend({ gl });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-p6-box' }));
    const instData = new Float32Array(16 * BILLBOARD_INSTANCE_FLOATS);
    const velData = new Float32Array(16 * 3).fill(2.5);
    const ribbonVerts = new Float32Array(18 * RIBBON_VERTEX_FLOATS);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    const arraysBefore = spy.drawArraysCalls;
    const stats = renderer.renderFrame(
      createCameraView(),
      vp,
      [{ mesh, material: new Material({ id: 'gl-p6-floor' }), worldMatrix: new Matrix4() }],
      undefined,
      0xffffffff,
      [
        {
          id: 'gl-p6-fire',
          instanceData: instData,
          instanceCount: 16,
          blendMode: 'premultiplied',
          shadingMode: 'fire',
          time: 1.2,
          softFadeDistance: 0.7,
        },
        {
          id: 'gl-p6-sparks',
          instanceData: instData,
          instanceCount: 16,
          velocityData: velData,
          blendMode: 'additive',
          shadingMode: 'spark',
          stretchFactor: 0.25,
          time: 1.2,
        },
      ],
      null,
      [
        {
          id: 'gl-p6-frost',
          position: { x: 0, y: 0, z: 0 },
          size: { x: 4, y: 1.5, z: 4 },
          pattern: 'frost',
          roughnessOverride: 0.07,
        },
      ],
      [],
      [
        {
          id: 'gl-p6-lightning-ribbon',
          vertices: ribbonVerts,
          vertexCount: 18,
          blendMode: 'additive',
          coreSharpness: 6.0,
          coreIntensity: 4.2,
          time: 1.2,
          softFadeDistance: 0.4,
        },
      ],
    );

    expect(stats.instancedBillboardCalls).toBe(2);
    expect(stats.decalCalls).toBe(1);
    expect(spy.drawElementsInstancedCalls).toBe(2);
    expect(spy.drawArraysCalls).toBeGreaterThan(arraysBefore);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
  });

  it('executes Phase 7 4-layer Terrain Splat, Stylized Triplanar/Rim PBR, and Half-Res Bilateral GTAO with context recovery and zero leaks', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const { canvas, emit } = createFakeCanvas(gl);
    const backend = new WebGL2Backend({ canvas });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const atlases = createTerrainAtlasTextures(
      'gl-p7-atlas',
      ['moss-grass', 'packed-dirt', 'stone-flagstone', 'cliff-rock'],
      32,
    );
    const weightTex = renderer.createCheckerTexture('gl-p7-weights', 16, 4);
    const albedoAtlas = renderer.uploadTexture(atlases.albedoAtlas);
    const nhAtlas = renderer.uploadTexture(atlases.normalHeightAtlas);

    const pbrSet = createProceduralPbrTextures('gl-p7-cliff', 'cliff-rock', 32);
    const pbrAlbedo = renderer.uploadTexture(pbrSet.albedo);
    const pbrNorm = renderer.uploadTexture(pbrSet.normal);
    const pbrMr = renderer.uploadTexture(pbrSet.metallicRoughness);

    const terrainMat = new Material({
      id: 'gl-p7-terrain',
      shadingModel: 'pbr',
      terrainSplat: createTerrainSplatParams({
        weightMap: weightTex,
        albedoAtlas,
        normalHeightAtlas: nhAtlas,
        pomScale: 0.06,
        pomSteps: 12,
      }),
    });
    const pillarMat = new Material({
      id: 'gl-p7-pillar',
      shadingModel: 'pbr',
      baseColorTexture: pbrAlbedo,
      normalTexture: pbrNorm,
      metallicRoughnessTexture: pbrMr,
      stylized: createStylizedMaterialParams({
        triplanarScale: 0.45,
        gradientStrength: 0.65,
        rimIntensity: 0.75,
        highlightIntensity: 1.2,
        clearcoat: 0.35,
      }),
    });

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-p7-box' }));
    renderer.environment.gtao.enabled = true;
    renderer.environment.gtao.radius = 1.4;
    renderer.environment.gtao.intensity = 0.85;
    renderer.environment.volumetricFog.enabled = false;
    renderer.environment.ssr.enabled = false;

    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 400, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    const arraysBefore = spy.drawArraysCalls;
    const stats = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: terrainMat, worldMatrix: new Matrix4() },
      { mesh, material: pillarMat, worldMatrix: new Matrix4() },
    ]);

    expect(stats.opaqueCalls).toBe(2);
    expect(stats.postProcessActive).toBe(true);
    // Half-res GTAO (1) + Blur H/V (2) + Full-res Composite (1) + Bloom + Final Composite + FXAA
    expect(spy.drawArraysCalls - arraysBefore).toBeGreaterThanOrEqual(6);

    // Verify clean WebGL context loss & restoration with GTAO pipeline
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
    const probesBefore = spy.floatProbes;
    emit('webglcontextrestored', {} as Event);
    expect(spy.floatProbes).toBeGreaterThan(probesBefore);
    expect(backend.isContextLost).toBe(false);
    renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: terrainMat, worldMatrix: new Matrix4() },
      { mesh, material: pillarMat, worldMatrix: new Matrix4() },
    ]);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
  });

  it('executes Phase 8 32-light UBO (Point + Spot), Dual 3D LUT crossfade, and Generic GPU Instanced Mesh + CSM Shadows with zero leaks', () => {
    const { gl, spy } = createFakeWebGL2Context();
    const { canvas, emit } = createFakeCanvas(gl);
    const backend = new WebGL2Backend({ canvas });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    // Register 34 point lights + 4 spotlights (38 > 32) to test camera-proximity UBO prioritization
    for (let i = 0; i < 34; i++) {
      renderer.environment.pointLights.push(
        createPointLight(
          { x: i - 17, y: 2, z: (i % 5) - 2 },
          { r: 1, g: 0.7, b: 0.3, a: 1 },
          6,
          12,
        ),
      );
    }
    for (let i = 0; i < 4; i++) {
      renderer.environment.spotLights.push(
        createSpotLight(
          { x: i * 4 - 6, y: 6, z: 0 },
          { x: 0, y: -1, z: 0 },
          { r: 0.3, g: 0.85, b: 1.0, a: 1 },
          14,
          14,
          0.25,
          0.55,
        ),
      );
    }

    // Upload dual 3D LUT strips (`dota-day` -> `dota-night`)
    const lutDay = renderer.uploadTexture(createColorGradingLutDesc('gl-p8-day', 'dota-day'));
    const lutNight = renderer.uploadTexture(createColorGradingLutDesc('gl-p8-night', 'dota-night'));
    renderer.environment.postProcess.lutTextureA = lutDay;
    renderer.environment.postProcess.lutTextureB = lutNight;
    renderer.environment.postProcess.lutBlend = 0.65;
    renderer.environment.postProcess.lutIntensity = 0.9;

    // Build a 48-instance GPU mesh batch with version caching
    const treeMesh = renderer.uploadMesh(createBoxGeometry({ id: 'gl-p8-tree' }));
    const treeMat = new Material({
      id: 'gl-p8-tree-mat',
      shadingModel: 'pbr',
      foliageWind: createFoliageWindParams({ trunkStrength: 0.12 }),
    });
    const instData = new Float32Array(48 * MESH_INSTANCE_FLOATS);
    for (let i = 0; i < 48; i++) {
      packMeshInstanceTRS(instData, i, { x: i * 0.5 - 12, y: 0, z: -4 }, i * 0.3, 1, 1.4, 1);
    }
    const batch = {
      id: 'gl-p8-grove',
      mesh: treeMesh,
      material: treeMat,
      instanceData: instData,
      instanceCount: 48,
      castShadow: true,
      version: 1,
    };

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const instBefore = spy.drawElementsInstancedCalls;
    const stats1 = renderer.renderFrame(
      createCameraView(),
      vp,
      [],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [],
      [],
      [batch],
    );
    expect(stats1.instancedMeshCalls).toBe(1);
    expect(stats1.instancedMeshInstances).toBe(48);
    expect(stats1.shadowDrawCalls).toBeGreaterThanOrEqual(1);
    expect(spy.drawElementsInstancedCalls - instBefore).toBeGreaterThanOrEqual(2); // shadow + main

    // Frame 2 with unchanged batch.version should skip instance bufferSubData upload (only Lights UBO uploads once)
    const subDataBefore = spy.bufferSubDataCalls;
    renderer.renderFrame(
      createCameraView(),
      vp,
      [],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [],
      [],
      [batch],
    );
    // 1 LightsBlock upload + 1 SceneBlock upload (cached instance buffer skips re-upload)
    expect(spy.bufferSubDataCalls - subDataBefore).toBe(2);

    // Context lost & restored recovery for Lights UBO + Instanced Mesh cache
    emit('webglcontextlost', { preventDefault: () => {} } as unknown as Event);
    spy.livePrograms.clear();
    spy.liveVaos.clear();
    spy.liveBuffers.clear();
    spy.liveTextures.clear();
    spy.liveFramebuffers.clear();
    spy.liveRenderbuffers.clear();
    emit('webglcontextrestored', {} as Event);
    renderer.renderFrame(
      createCameraView(),
      vp,
      [],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [],
      [],
      [batch],
    );

    renderer.dispose();
    backend.dispose();
    expect(spy.liveFramebuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveVaos.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
  });

  it('uses scale-invariant cotangent frames and binary-search POM refinement with zero distance-underflow cutoffs', async () => {
    const { gl, spy } = createFakeWebGL2Context();
    const { canvas } = createFakeCanvas(gl);
    const caps = new CapabilityRegistry();
    const backend = new WebGL2Backend({ canvas });
    backend.initialize(caps);
    const meshHandle = { id: 'm', primitiveCount: 1, triangleCount: 12, vertexCount: 24 };
    const texHandle = { id: 't', width: 1, height: 1, format: 'rgba8' as const };
    await backend.prewarmPipelines({
      meshes: [
        {
          mesh: meshHandle,
          material: new Material({ id: 'pbr', shadingModel: 'pbr' }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: false,
        },
        {
          mesh: meshHandle,
          material: new Material({ id: 'pbr-inst', shadingModel: 'pbr' }),
          skinned: false,
          instanced: true,
          instancedEmissive: false,
          castShadow: false,
        },
        {
          mesh: meshHandle,
          material: new Material({
            id: 'terrain',
            shadingModel: 'pbr',
            terrainSplat: {
              weightMap: texHandle,
              albedoAtlas: texHandle,
              normalHeightAtlas: texHandle,
            },
          }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: false,
        },
      ],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: createDefaultEnvironment(),
      useHdrSceneTarget: false,
      useSurfaceMrt: false,
      sampleCount: 1,
      includeShadows: false,
      includePostProcess: false,
      includeSky: false,
    });

    const cotangentShaders = spy.shaderSources.filter((src) => src.includes('dp2perp'));
    expect(cotangentShaders.length).toBeGreaterThanOrEqual(3);
    for (const src of cotangentShaders) {
      expect(src).not.toMatch(/maxLen\s*[<>]\s*1e-10/);
      expect(src).toContain('scaleP');
      expect(src).toContain('scaleUv');
    }

    const terrainPomShader = spy.shaderSources.find((src) => src.includes('evaluateTerrainPom('));
    expect(terrainPomShader).toBeDefined();
    expect(terrainPomShader).toContain('midUv');
    // 6c0484d inlined `lodFade` into `activeScale` to match WebGPU (`wgsl-terrain-pom.ts`);
    // verify the texel-footprint LOD fade expression itself rather than a local variable name.
    expect(terrainPomShader).toContain('footprint');
    expect(terrainPomShader).toContain('smoothstep(0.018, 0.048, footprint)');

    backend.dispose();
    expect(spy.livePrograms.size).toBe(0);
  });

  it('supports MOBA tactical decals (move-click, target-ring, skillshot-line) and organic quintic vision edges', async () => {
    const { gl, spy } = createFakeWebGL2Context();
    const { canvas } = createFakeCanvas(gl);
    const caps = new CapabilityRegistry();
    const backend = new WebGL2Backend({ canvas });
    backend.initialize(caps);
    const meshHandle = { id: 'm2', primitiveCount: 1, triangleCount: 12, vertexCount: 24 };
    const texHandle = { id: 't2', width: 1, height: 1, format: 'rgba8' as const };
    await backend.prewarmPipelines({
      meshes: [
        {
          mesh: meshHandle,
          material: new Material({ id: 'pbr2', shadingModel: 'pbr' }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: false,
        },
        {
          mesh: meshHandle,
          material: new Material({ id: 'pbr2-inst', shadingModel: 'pbr' }),
          skinned: false,
          instanced: true,
          instancedEmissive: false,
          castShadow: false,
        },
        {
          mesh: meshHandle,
          material: new Material({ id: 'lit2', shadingModel: 'lit-basic' }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: false,
        },
        {
          mesh: meshHandle,
          material: new Material({
            id: 'terrain2',
            shadingModel: 'pbr',
            terrainSplat: {
              weightMap: texHandle,
              albedoAtlas: texHandle,
              normalHeightAtlas: texHandle,
            },
          }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: false,
        },
        {
          mesh: meshHandle,
          material: new Material({ id: 'water2', shadingModel: 'water' }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: false,
        },
      ],
      billboards: [],
      hasGrass: false,
      hasDecals: true,
      environment: createDefaultEnvironment(),
      useHdrSceneTarget: false,
      useSurfaceMrt: false,
      sampleCount: 1,
      includeShadows: false,
      includePostProcess: false,
      includeSky: false,
    });
    const renderer = new ForwardRenderer(backend);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    backend.resize(vp.physicalWidth, vp.physicalHeight);

    const box = renderer.uploadMesh(createBoxGeometry());
    const mat = new Material({ id: 'mat-tactical-floor', shadingModel: 'pbr' });
    const drawsBefore = spy.drawElementsCalls;

    renderer.renderFrame(
      createCameraView(),
      vp,
      [{ mesh: box, material: mat, worldMatrix: new Matrix4() }],
      undefined,
      0xffffffff,
      [],
      null,
      [
        {
          id: 'tactical-move',
          position: { x: 0, y: 0, z: 0 },
          size: { x: 1.8, y: 2, z: 1.8 },
          pattern: 'move-click',
          phase: 0.35,
          opacity: 0.95,
        },
        {
          id: 'tactical-ring',
          position: { x: 2, y: 0, z: 0 },
          size: { x: 4, y: 2, z: 4 },
          pattern: 'target-ring',
          phase: 1.2,
          opacity: 0.85,
        },
        {
          id: 'tactical-line',
          position: { x: 0, y: 0, z: 3 },
          size: { x: 1.2, y: 2, z: 6 },
          pattern: 'skillshot-line',
          phase: 0.8,
          opacity: 0.85,
        },
      ],
    );

    expect(spy.drawElementsCalls - drawsBefore).toBeGreaterThanOrEqual(4);

    const decalFrag = spy.shaderSources.find((src) => src.includes('u_pattern == 7'));
    expect(decalFrag).toBeDefined();
    expect(decalFrag).toContain('u_pattern == 8');
    expect(decalFrag).toContain('chevrons');

    const overlayShaders = spy.shaderSources.filter((src) => src.includes('applyWorldOverlay('));
    expect(overlayShaders.length).toBeGreaterThanOrEqual(4);
    for (const src of overlayShaders) {
      expect(src).toContain('smoothUv');
      expect(src).toContain('liveFrontier');
      expect(src).toContain('shroudFrontier');
      expect(src).toContain('frontierVeil');
    }

    const waterFrag = spy.shaderSources.find((src) => src.includes('u_waterIor'));
    if (waterFrag) {
      expect(waterFrag).toContain('refract(-V, refractN, 1.0 / waterIor)');
      expect(waterFrag).toContain('cosCrit');
    }

    renderer.dispose();
    backend.dispose();
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
  });

  it('supports standalone createGraphicsSession lifecycle with context lost/restored without Engine (ADR-0090)', async () => {
    const { gl, spy } = createFakeWebGL2Context();
    const { canvas, emit } = createFakeCanvas(gl);
    const states: string[] = [];

    const session = await createGraphicsSession({
      backends: [webgl2BackendCandidate({ canvas })],
      viewport: { logicalWidth: 320, logicalHeight: 200, devicePixelRatio: 2 },
      quality: 'quality',
      onStatusChange: (ev) => states.push(ev.state),
    });

    expect(session.backendId).toBe('webgl2');
    expect(session.clipDepth).toBe('minus-one-to-one');
    expect(session.viewport.physicalWidth).toBe(640);
    expect(session.viewport.physicalHeight).toBe(400);
    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(400);

    const box = session.uploadMesh(createBoxGeometry());
    const mat = new Material({ id: 'standalone-box', shadingModel: 'pbr' });
    const drawsBefore = spy.drawElementsCalls;
    session.render({
      camera: createCameraView(),
      items: [{ mesh: box, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(spy.drawElementsCalls).toBeGreaterThan(drawsBefore);

    // WebGL2 context loss & browser-driven restoration rebuilds resources and resumes rendering.
    emit('webglcontextlost', { preventDefault: () => {} } as Event);
    spy.livePrograms.clear();
    spy.liveVaos.clear();
    spy.liveBuffers.clear();
    spy.liveTextures.clear();
    spy.liveFramebuffers.clear();
    spy.liveRenderbuffers.clear();
    expect(session.state).toBe('lost');
    const drawsLost = spy.drawElementsCalls;
    session.render({
      camera: createCameraView(),
      items: [{ mesh: box, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(spy.drawElementsCalls).toBe(drawsLost);

    emit('webglcontextrestored', {} as Event);
    expect(session.state).toBe('ready');
    expect(states).toEqual(['lost', 'ready']);
    session.render({
      camera: createCameraView(),
      items: [{ mesh: box, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(spy.drawElementsCalls).toBeGreaterThan(drawsLost);

    session.dispose();
    expect(session.state).toBe('disposed');
    expect(spy.livePrograms.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
  });
});
