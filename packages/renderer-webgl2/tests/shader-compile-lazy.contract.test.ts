import { describe, expect, it } from 'vitest';
import {
  Material,
  createDefaultEnvironment,
  createShaderExtension,
  type BackendPrewarmPlan,
} from '@ure/renderer-core';
import { disposeBuiltInResources } from '../src/gl-programs-dispose';
import { createBuiltInResources } from '../src/gl-programs';
import { runWebGl2Prewarm } from '../src/gl-prewarm';
import { selectBuiltInProgramKeysForPlan } from '../src/gl-prewarm-plan';
import { GlShaderExtensionCache } from '../src/gl-shader-ext';
import { probeParallelShaderCompile } from '../src/gl-utils';

interface FakeGl {
  readonly gl: WebGL2RenderingContext;
  readonly livePrograms: Set<object>;
  readonly liveShaders: Set<object>;
  readonly linkCount: number;
  readonly completionQueries: number;
  completeAll(): void;
}

function createFakeGl(parallel: boolean): FakeGl {
  const livePrograms = new Set<object>();
  const liveShaders = new Set<object>();
  const uncompleted = new Set<object>();
  const completed = new Set<object>();
  let linkCount = 0;
  let completionQueries = 0;
  const base: Record<string, unknown> = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_COLOR_ATTACHMENTS: 0x8cdf,
    MAX_UNIFORM_BUFFER_BINDINGS: 0x8a2f,
    UNIFORM_BUFFER: 0x8a11,
    UNPACK_ALIGNMENT: 0x0cf5,
    TEXTURE_2D: 0x0de1,
    TEXTURE_3D: 0x806f,
    TEXTURE_CUBE_MAP: 0x8513,
    TEXTURE_CUBE_MAP_POSITIVE_X: 0x8515,
    TEXTURE0: 0x84c0,
    RGBA8: 0x8058,
    R8: 0x8229,
    RGBA: 0x1908,
    RED: 0x1903,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    REPEAT: 0x2901,
    MIRRORED_REPEAT: 0x8370,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_WRAP_R: 0x8072,
    TEXTURE_BASE_LEVEL: 0x813c,
    TEXTURE_MAX_LEVEL: 0x813d,
    getParameter: (pname: number) => (pname === 0x0cf5 ? 4 : 1024),
    getExtension: (name: string) =>
      parallel && name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: 0x91b1 } : null,
    createVertexArray: () => ({}),
    deleteVertexArray: () => {},
    createTexture: () => ({}),
    deleteTexture: () => {},
    bindTexture: () => {},
    activeTexture: () => {},
    pixelStorei: () => {},
    texImage2D: () => {},
    texImage3D: () => {},
    texParameteri: () => {},
    createShader: () => {
      const shader = {};
      liveShaders.add(shader);
      return shader;
    },
    deleteShader: (shader: object) => {
      liveShaders.delete(shader);
    },
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    createProgram: () => {
      const program = {};
      livePrograms.add(program);
      return program;
    },
    deleteProgram: (program: object) => {
      livePrograms.delete(program);
      uncompleted.delete(program);
      completed.delete(program);
    },
    attachShader: () => {},
    linkProgram: (program: object) => {
      linkCount++;
      if (parallel) {
        uncompleted.add(program);
      } else {
        completed.add(program);
      }
    },
    getProgramParameter: (program: object, pname: number) => {
      if (pname === 0x91b1) {
        completionQueries++;
        return completed.has(program);
      }
      return true;
    },
    getProgramInfoLog: () => '',
    getUniformLocation: () => null,
    uniformBlockBinding: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
  };
  const gl = new Proxy(base, {
    get(target, prop) {
      if (typeof prop === 'string' && prop in target) return target[prop];
      if (typeof prop === 'string' && /^[A-Z0-9_]+$/.test(prop)) return 1;
      return () => {};
    },
  }) as unknown as WebGL2RenderingContext;
  return {
    gl,
    livePrograms,
    liveShaders,
    get linkCount() {
      return linkCount;
    },
    get completionQueries() {
      return completionQueries;
    },
    completeAll: () => {
      for (const program of uncompleted) completed.add(program);
      uncompleted.clear();
    },
  };
}

describe('WebGL2 lazy shader compilation & KHR_parallel_shader_compile (ADR-0126)', () => {
  it('defers built-in program compilation until first access and caches it', () => {
    const fake = createFakeGl(false);
    const res = createBuiltInResources(fake.gl);
    expect(res.liveProgramCount?.()).toBe(0);
    expect(fake.livePrograms.size).toBe(0);
    expect(fake.liveShaders.size).toBe(0);

    const pbr = res.pbrProgram;
    expect(res.pbrProgram).toBe(pbr);
    expect(res.liveProgramCount?.()).toBe(1);
    expect(fake.livePrograms.size).toBe(1);
    expect(fake.liveShaders.size).toBe(0);
    expect(fake.linkCount).toBe(1);

    const unlit = res.unlitProgram;
    expect(unlit).not.toBe(pbr);
    expect(res.liveProgramCount?.()).toBe(2);
    expect(probeParallelShaderCompile(fake.gl)).toBeNull();

    disposeBuiltInResources(fake.gl, res);
    expect(fake.livePrograms.size).toBe(0);
    expect(fake.liveShaders.size).toBe(0);
  });

  it('prewarms only plan-selected built-ins synchronously, then reports cached hits', async () => {
    const fake = createFakeGl(false);
    const res = createBuiltInResources(fake.gl);
    const extCache = { prewarmPlan: () => 2 } as unknown as GlShaderExtensionCache;
    const emptyPlan: BackendPrewarmPlan = {
      meshes: [],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: createDefaultEnvironment(),
      useHdrSceneTarget: false,
      useSurfaceMrt: false,
      sampleCount: 1 as const,
      includeShadows: false,
      includePostProcess: false,
      includeSky: false,
    };

    // Empty plan does not eagerly compile unused built-ins.
    const emptyRes = await runWebGl2Prewarm(fake.gl, res, extCache, emptyPlan, () => false);
    expect(emptyRes).toMatchObject({
      compiledPipelines: 2,
      cachedPipelines: 0,
      failedPipelines: 0,
    });
    expect(fake.livePrograms.size).toBe(0);

    const env = createDefaultEnvironment();
    env.shadows.enabled = true;
    env.sky.enabled = true;
    env.postProcess.enabled = true;
    env.postProcess.bloomEnabled = true;
    env.postProcess.bloomIntensity = 0.5;
    env.postProcess.bloomLevels = 3;
    env.postProcess.fxaaEnabled = true;
    const plan: BackendPrewarmPlan = {
      ...emptyPlan,
      meshes: [
        {
          mesh: { id: 'm1', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: new Material({ id: 'pbr', shadingModel: 'pbr' }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: true,
        },
      ],
      environment: env,
      includeShadows: true,
      includePostProcess: true,
      includeSky: true,
    };
    const expectedKeys = selectBuiltInProgramKeysForPlan(plan);
    expect(expectedKeys).toContain('pbrProgram');
    expect(expectedKeys).toContain('shadowProgram');
    expect(expectedKeys).toContain('skyProgram');
    expect(expectedKeys).toContain('postProcessProgram');
    expect(expectedKeys).toContain('bloomExtractProgram');
    expect(expectedKeys).toContain('bloomDownsampleProgram');
    expect(expectedKeys).toContain('bloomBlurProgram');
    expect(expectedKeys).toContain('fxaaProgram');
    expect(expectedKeys).not.toContain('waterProgram');
    expect(expectedKeys).not.toContain('terrainSplatProgram');

    const first = await runWebGl2Prewarm(fake.gl, res, extCache, plan, () => false);
    expect(first).toMatchObject({
      compiledPipelines: expectedKeys.length + 2,
      cachedPipelines: 0,
      failedPipelines: 0,
      asyncSupported: false,
      cancelled: false,
    });
    expect(fake.livePrograms.size).toBe(expectedKeys.length);
    expect(fake.liveShaders.size).toBe(0);

    const second = await runWebGl2Prewarm(fake.gl, res, extCache, plan, () => false);
    expect(second).toMatchObject({
      compiledPipelines: 2,
      cachedPipelines: expectedKeys.length,
      failedPipelines: 0,
    });
    expect(fake.livePrograms.size).toBe(expectedKeys.length);
    disposeBuiltInResources(fake.gl, res);
  });

  it('uses KHR_parallel_shader_compile for built-ins and extensions, deduplicates sync access, and aborts cleanly', async () => {
    const fake = createFakeGl(true);
    const res = createBuiltInResources(fake.gl);
    expect(probeParallelShaderCompile(fake.gl)?.completionStatus).toBe(0x91b1);
    const extCache = new GlShaderExtensionCache();
    const ext = createShaderExtension({
      id: 'test.sway',
      glsl: { vertexTransform: 'extWorldPos.y += 0.01;' },
    });
    const env = createDefaultEnvironment();
    env.shadows.enabled = true;
    const plan: BackendPrewarmPlan = {
      meshes: [
        {
          mesh: { id: 'pbr', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: new Material({ id: 'pbr', shadingModel: 'pbr' }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: true,
        },
        {
          mesh: { id: 'sway', primitiveCount: 1, triangleCount: 12, vertexCount: 24 },
          material: new Material({ id: 'sway', shadingModel: 'pbr', shaderExtension: ext }),
          skinned: false,
          instanced: false,
          instancedEmissive: false,
          castShadow: true,
        },
      ],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: env,
      useHdrSceneTarget: false,
      useSurfaceMrt: false,
      sampleCount: 1 as const,
      includeShadows: true,
      includePostProcess: false,
      includeSky: false,
    };
    const task = runWebGl2Prewarm(fake.gl, res, extCache, plan, () => false);
    // 2 built-ins (pbr, shadow) + 2 extension programs (pbr:test.sway, shadow:test.sway).
    expect(fake.linkCount).toBe(4);
    expect(res.liveProgramCount?.()).toBe(0);
    expect(fake.completionQueries).toBeGreaterThan(0);

    // Synchronous access while pending must finalize the pending program without duplicate compile!
    const pbrNow = res.pbrProgram;
    expect(pbrNow.id).toBe('ure.pbr');
    expect(fake.linkCount).toBe(4);
    expect(res.liveProgramCount?.()).toBe(1);

    fake.completeAll();
    const result = await task;
    expect(result).toMatchObject({
      compiledPipelines: 3, // remaining 1 built-in + 2 ext programs
      cachedPipelines: 0,
      failedPipelines: 0,
      asyncSupported: true,
      cancelled: false,
    });
    expect(fake.livePrograms.size).toBe(4);
    expect(fake.liveShaders.size).toBe(0);
    extCache.dispose(fake.gl);
    disposeBuiltInResources(fake.gl, res);
    expect(fake.livePrograms.size).toBe(0);

    const cancelledFake = createFakeGl(true);
    const cancelledRes = createBuiltInResources(cancelledFake.gl);
    const cancelledExt = new GlShaderExtensionCache();
    const signal = { aborted: false };
    const cancelledTask = runWebGl2Prewarm(
      cancelledFake.gl,
      cancelledRes,
      cancelledExt,
      { ...plan, signal },
      () => false,
    );
    expect(cancelledFake.linkCount).toBe(4);
    signal.aborted = true;
    const cancelled = await cancelledTask;
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.compiledPipelines).toBe(0);
    expect(cancelledFake.livePrograms.size).toBe(0);
    expect(cancelledFake.liveShaders.size).toBe(0);
    cancelledExt.dispose(cancelledFake.gl);
    disposeBuiltInResources(cancelledFake.gl, cancelledRes);
  });
});
