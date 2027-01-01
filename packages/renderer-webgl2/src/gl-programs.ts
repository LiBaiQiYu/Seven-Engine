import { EngineError } from '@ure/core';
import type { PrewarmAbortSignal } from '@ure/renderer-core';
import { bindProgramUbos } from './gl-scene-ubo';
import {
  GL_BUILT_IN_PROGRAM_SPECS,
  type GlBuiltInProgramKey,
  type GlBuiltInProgramSpec,
} from './gl-program-specs';
import {
  type GlCubemapRecord,
  type GlTextureRecord,
  createFallbackGlCubemap,
  createGlTexture,
} from './gl-resources';
import { type GlTexture3DRecord, createFallbackGlTexture3D } from './gl-texture3d';
import {
  type CompiledGlProgram,
  type PendingGlProgram,
  abandonPendingGlProgram,
  beginGlProgramCompile,
  completeGlProgram,
  compileGlProgram,
  isGlProgramComplete,
  probeParallelShaderCompile,
} from './gl-utils';

export interface GlBuiltInPrewarmResult {
  readonly compiled: number;
  readonly cached: number;
  readonly failed: number;
  readonly cancelled: boolean;
  readonly asyncSupported: boolean;
}

/**
 * Owns WebGL2 built-in shader programs (lazily compiled per access, ADR-0126), the empty
 * fullscreen triangle VAO, and 1x1 fallback textures for clean creation, context-restore,
 * parallel prewarming, and disposal.
 */
export interface GlBuiltInResources {
  readonly unlitProgram: CompiledGlProgram;
  readonly litProgram: CompiledGlProgram;
  readonly pbrProgram: CompiledGlProgram;
  readonly instancedPbrProgram: CompiledGlProgram;
  readonly instancedShadowProgram: CompiledGlProgram;
  readonly terrainSplatProgram: CompiledGlProgram;
  readonly featherProgram: CompiledGlProgram;
  readonly featherShadowProgram: CompiledGlProgram;
  readonly depthPrePassProgram: CompiledGlProgram;
  readonly refractionProgram: CompiledGlProgram;
  readonly waterProgram: CompiledGlProgram;
  readonly underwaterProgram: CompiledGlProgram;
  readonly distortionProgram: CompiledGlProgram;
  readonly distortionResolveProgram: CompiledGlProgram;
  readonly shadowProgram: CompiledGlProgram;
  readonly skyProgram: CompiledGlProgram;
  readonly billboardProgram: CompiledGlProgram;
  readonly ribbonProgram: CompiledGlProgram;
  readonly debugLineProgram: CompiledGlProgram;
  readonly bloomExtractProgram: CompiledGlProgram;
  readonly bloomDownsampleProgram: CompiledGlProgram;
  readonly bloomBlurProgram: CompiledGlProgram;
  readonly postProcessProgram: CompiledGlProgram;
  readonly fxaaProgram: CompiledGlProgram;
  readonly motionBlurProgram: CompiledGlProgram;
  readonly hiZCopyProgram: CompiledGlProgram;
  readonly hiZDownsampleProgram: CompiledGlProgram;
  readonly ssrTraceProgram: CompiledGlProgram;
  readonly ssrBlurProgram: CompiledGlProgram;
  readonly ssrTemporalProgram: CompiledGlProgram;
  readonly ssrCompositeProgram: CompiledGlProgram;
  readonly volDepthHalfProgram: CompiledGlProgram;
  readonly volRaymarchProgram: CompiledGlProgram;
  readonly volBlurProgram: CompiledGlProgram;
  readonly volCompositeProgram: CompiledGlProgram;
  readonly decalProgram: CompiledGlProgram;
  readonly taaResolveProgram: CompiledGlProgram;
  readonly dofBokehProgram: CompiledGlProgram;
  readonly grassProgram: CompiledGlProgram;
  readonly gtaoProgram: CompiledGlProgram;
  readonly gtaoBlurProgram: CompiledGlProgram;
  readonly gtaoCompositeProgram: CompiledGlProgram;
  readonly fullscreenVao: WebGLVertexArrayObject | null;
  readonly fallbackWhiteTex: GlTextureRecord;
  readonly fallbackCubemap: GlCubemapRecord;
  readonly fallbackTexture3D: GlTexture3DRecord;
  readonly prewarmBuiltIns?: (
    gl: WebGL2RenderingContext,
    signal?: PrewarmAbortSignal,
    isStale?: () => boolean,
    keys?: readonly GlBuiltInProgramKey[],
  ) => Promise<GlBuiltInPrewarmResult>;
  readonly disposeBuiltIns?: (gl: WebGL2RenderingContext) => void;
  readonly liveProgramCount?: () => number;
}

const PROGRAM_KEYS = Object.keys(GL_BUILT_IN_PROGRAM_SPECS) as GlBuiltInProgramKey[];

function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

class LazyGlBuiltInResources implements GlBuiltInResources {
  public readonly fullscreenVao: WebGLVertexArrayObject | null;
  public readonly fallbackWhiteTex: GlTextureRecord;
  public readonly fallbackCubemap: GlCubemapRecord;
  public readonly fallbackTexture3D: GlTexture3DRecord;
  private readonly programs = new Map<GlBuiltInProgramKey, CompiledGlProgram>();
  private readonly pending = new Map<GlBuiltInProgramKey, PendingGlProgram>();
  private disposed = false;

  public constructor(private readonly gl: WebGL2RenderingContext) {
    this.fullscreenVao = gl.createVertexArray();
    this.fallbackWhiteTex = createGlTexture(gl, {
      id: '__ure_fallback_white__',
      width: 1,
      height: 1,
      format: 'rgba8',
      minFilter: 'nearest',
      magFilter: 'nearest',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
      data: new Uint8Array([255, 255, 255, 255]),
    });
    this.fallbackCubemap = createFallbackGlCubemap(gl);
    this.fallbackTexture3D = createFallbackGlTexture3D(gl);
  }

  public get unlitProgram(): CompiledGlProgram {
    return this.program('unlitProgram');
  }
  public get litProgram(): CompiledGlProgram {
    return this.program('litProgram');
  }
  public get pbrProgram(): CompiledGlProgram {
    return this.program('pbrProgram');
  }
  public get instancedPbrProgram(): CompiledGlProgram {
    return this.program('instancedPbrProgram');
  }
  public get instancedShadowProgram(): CompiledGlProgram {
    return this.program('instancedShadowProgram');
  }
  public get terrainSplatProgram(): CompiledGlProgram {
    return this.program('terrainSplatProgram');
  }
  public get featherProgram(): CompiledGlProgram {
    return this.program('featherProgram');
  }
  public get featherShadowProgram(): CompiledGlProgram {
    return this.program('featherShadowProgram');
  }
  public get depthPrePassProgram(): CompiledGlProgram {
    return this.program('depthPrePassProgram');
  }
  public get refractionProgram(): CompiledGlProgram {
    return this.program('refractionProgram');
  }
  public get waterProgram(): CompiledGlProgram {
    return this.program('waterProgram');
  }
  public get underwaterProgram(): CompiledGlProgram {
    return this.program('underwaterProgram');
  }
  public get distortionProgram(): CompiledGlProgram {
    return this.program('distortionProgram');
  }
  public get distortionResolveProgram(): CompiledGlProgram {
    return this.program('distortionResolveProgram');
  }
  public get shadowProgram(): CompiledGlProgram {
    return this.program('shadowProgram');
  }
  public get skyProgram(): CompiledGlProgram {
    return this.program('skyProgram');
  }
  public get billboardProgram(): CompiledGlProgram {
    return this.program('billboardProgram');
  }
  public get ribbonProgram(): CompiledGlProgram {
    return this.program('ribbonProgram');
  }
  public get debugLineProgram(): CompiledGlProgram {
    return this.program('debugLineProgram');
  }
  public get bloomExtractProgram(): CompiledGlProgram {
    return this.program('bloomExtractProgram');
  }
  public get bloomDownsampleProgram(): CompiledGlProgram {
    return this.program('bloomDownsampleProgram');
  }
  public get bloomBlurProgram(): CompiledGlProgram {
    return this.program('bloomBlurProgram');
  }
  public get postProcessProgram(): CompiledGlProgram {
    return this.program('postProcessProgram');
  }
  public get fxaaProgram(): CompiledGlProgram {
    return this.program('fxaaProgram');
  }
  public get motionBlurProgram(): CompiledGlProgram {
    return this.program('motionBlurProgram');
  }
  public get hiZCopyProgram(): CompiledGlProgram {
    return this.program('hiZCopyProgram');
  }
  public get hiZDownsampleProgram(): CompiledGlProgram {
    return this.program('hiZDownsampleProgram');
  }
  public get ssrTraceProgram(): CompiledGlProgram {
    return this.program('ssrTraceProgram');
  }
  public get ssrBlurProgram(): CompiledGlProgram {
    return this.program('ssrBlurProgram');
  }
  public get ssrTemporalProgram(): CompiledGlProgram {
    return this.program('ssrTemporalProgram');
  }
  public get ssrCompositeProgram(): CompiledGlProgram {
    return this.program('ssrCompositeProgram');
  }
  public get volDepthHalfProgram(): CompiledGlProgram {
    return this.program('volDepthHalfProgram');
  }
  public get volRaymarchProgram(): CompiledGlProgram {
    return this.program('volRaymarchProgram');
  }
  public get volBlurProgram(): CompiledGlProgram {
    return this.program('volBlurProgram');
  }
  public get volCompositeProgram(): CompiledGlProgram {
    return this.program('volCompositeProgram');
  }
  public get decalProgram(): CompiledGlProgram {
    return this.program('decalProgram');
  }
  public get taaResolveProgram(): CompiledGlProgram {
    return this.program('taaResolveProgram');
  }
  public get dofBokehProgram(): CompiledGlProgram {
    return this.program('dofBokehProgram');
  }
  public get grassProgram(): CompiledGlProgram {
    return this.program('grassProgram');
  }
  public get gtaoProgram(): CompiledGlProgram {
    return this.program('gtaoProgram');
  }
  public get gtaoBlurProgram(): CompiledGlProgram {
    return this.program('gtaoBlurProgram');
  }
  public get gtaoCompositeProgram(): CompiledGlProgram {
    return this.program('gtaoCompositeProgram');
  }

  public async prewarmBuiltIns(
    gl: WebGL2RenderingContext,
    signal?: PrewarmAbortSignal,
    isStale?: () => boolean,
    keys?: readonly GlBuiltInProgramKey[],
  ): Promise<GlBuiltInPrewarmResult> {
    const stale = (): boolean => this.disposed || Boolean(signal?.aborted) || Boolean(isStale?.());
    const targetKeys = keys ?? PROGRAM_KEYS;
    let initialCached = 0;
    for (const key of targetKeys) {
      if (this.programs.has(key)) initialCached++;
    }
    if (this.disposed) {
      return {
        compiled: 0,
        cached: initialCached,
        failed: 0,
        cancelled: true,
        asyncSupported: false,
      };
    }
    const parallel = probeParallelShaderCompile(gl);
    if (!parallel) {
      let compiled = 0;
      let failed = 0;
      for (const key of targetKeys) {
        if (stale()) break;
        if (this.programs.has(key)) continue;
        try {
          const pending = this.pending.get(key);
          if (pending) {
            this.pending.delete(key);
            this.storeProgram(gl, key, completeGlProgram(gl, pending));
          } else {
            this.compileKey(gl, key);
          }
          compiled++;
        } catch {
          failed++;
        }
      }
      return {
        compiled,
        cached: initialCached,
        failed,
        cancelled: stale(),
        asyncSupported: false,
      };
    }

    let compiled = 0;
    let failed = 0;
    const pending = this.pending;
    const watched = new Set<GlBuiltInProgramKey>();
    for (const key of targetKeys) {
      if (stale()) break;
      if (this.programs.has(key)) continue;
      if (pending.has(key)) {
        watched.add(key);
        continue;
      }
      const s = GL_BUILT_IN_PROGRAM_SPECS[key];
      try {
        pending.set(key, beginGlProgramCompile(gl, s.id, s.vertexSource, s.fragmentSource, true));
        watched.add(key);
      } catch {
        failed++;
      }
    }
    while (watched.size > 0) {
      if (stale()) {
        for (const key of watched) {
          const p = pending.get(key);
          if (p) {
            pending.delete(key);
            abandonPendingGlProgram(gl, p);
          }
        }
        return { compiled, cached: initialCached, failed, cancelled: true, asyncSupported: true };
      }
      for (const key of watched) {
        if (this.programs.has(key)) {
          watched.delete(key);
          continue;
        }
        const p = pending.get(key);
        if (!p) {
          watched.delete(key);
          continue;
        }
        if (!isGlProgramComplete(gl, p, parallel)) continue;
        pending.delete(key);
        watched.delete(key);
        try {
          const prog = completeGlProgram(gl, p);
          this.storeProgram(gl, key, prog);
          compiled++;
        } catch {
          failed++;
        }
      }
      if (watched.size > 0) await nextTick();
    }
    return {
      compiled,
      cached: initialCached,
      failed,
      cancelled: stale(),
      asyncSupported: true,
    };
  }

  public disposeBuiltIns(gl: WebGL2RenderingContext): void {
    if (this.disposed) return;
    this.abandonPending(gl);
    for (const prog of this.programs.values()) gl.deleteProgram(prog.program);
    this.programs.clear();
    this.disposed = true;
  }

  public liveProgramCount(): number {
    return this.programs.size;
  }

  private program(key: GlBuiltInProgramKey): CompiledGlProgram {
    if (this.disposed) {
      throw new EngineError('WebGL2 built-in resources have been disposed.', {
        code: 'RESOURCE_DISPOSED',
        moduleName: 'renderer-webgl2',
      });
    }
    const existing = this.programs.get(key);
    if (existing) return existing;
    const pending = this.pending.get(key);
    if (pending) {
      this.pending.delete(key);
      const finalized = completeGlProgram(this.gl, pending);
      this.storeProgram(this.gl, key, finalized);
      return finalized;
    }
    return this.compileKey(this.gl, key);
  }

  private compileKey(gl: WebGL2RenderingContext, key: GlBuiltInProgramKey): CompiledGlProgram {
    const s: GlBuiltInProgramSpec = GL_BUILT_IN_PROGRAM_SPECS[key];
    const program = compileGlProgram(gl, s.id, s.vertexSource, s.fragmentSource);
    this.storeProgram(gl, key, program);
    return program;
  }

  private storeProgram(
    gl: WebGL2RenderingContext,
    key: GlBuiltInProgramKey,
    program: CompiledGlProgram,
  ): void {
    const s = GL_BUILT_IN_PROGRAM_SPECS[key];
    if (s.sceneUbo || s.lightsUbo) bindProgramUbos(gl, program.program, s.lightsUbo);
    this.programs.set(key, program);
  }

  private abandonPending(gl: WebGL2RenderingContext): void {
    for (const p of this.pending.values()) abandonPendingGlProgram(gl, p);
    this.pending.clear();
  }
}

export function createBuiltInResources(gl: WebGL2RenderingContext): GlBuiltInResources {
  return new LazyGlBuiltInResources(gl);
}
