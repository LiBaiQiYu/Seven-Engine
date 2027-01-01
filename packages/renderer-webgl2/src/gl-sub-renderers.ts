import { GlBillboardInstancedRenderer } from './gl-billboards';
import { GlDebugLineRenderer } from './gl-debug-lines';
import { GlDecalRenderer } from './gl-decals';
import { GlGpuTimer } from './gl-gpu-timer';
import { GlGrassPass } from './gl-grass-pass';
import { GlInstancedMeshRenderer } from './gl-instanced-mesh';
import { GlLightsUbo } from './gl-lights-ubo';
import { GlPostProcessPipeline } from './gl-postprocess';
import { GlLightProbeAtlas } from './gl-probe-atlas';
import { GlRibbonRenderer } from './gl-ribbon';
import { GlSceneUbo } from './gl-scene-ubo';
import { executeSkyPass } from './gl-sky-pass';
import { GlSurfaceStrandsPass } from './gl-surface-strands';
import { GlShaderExtensionCache } from './gl-shader-ext';
import { executeDrawMeshPrimitive, executeDrawShadowCaster } from './gl-passes';
import type { UniformUploadScratch } from './gl-uniforms';
import type { GlBuiltInResources } from './gl-programs';
import type { GlStateAndResources } from './gl-state';
import type { ViewportMetrics } from '@ure/core';
import type {
  DrawDebugLinesCommand,
  DrawDecalsCommand,
  DrawInstancedBillboardsCommand,
  DrawInstancedGrassCommand,
  DrawInstancedMeshCommand,
  DrawPrimitiveCommand,
  DrawRibbonsCommand,
  DrawShadowCasterCommand,
  DrawSkyCommand,
  DrawSurfaceStrandsCommand,
  FramebufferHandle,
  PostProcessConfig,
  PostProcessDistortionInput,
  PostProcessOverlayInput,
  PostProcessSsrInput,
  PostProcessTaaInput,
  PostProcessUnderwaterInput,
  PostProcessVolumetricInput,
} from '@ure/renderer-core';

/**
 * Lifecycle bundle owning all auxiliary WebGL2 sub-renderers (billboards, ribbons, decals,
 * grass, generic instanced meshes, 32-light UBO, GI probe atlas, post-process, GPU timers)
 * so initialization, context-lost cleanup, context-restored rebuild, and disposal stay in sync.
 */
export class GlSubRenderers {
  public readonly billboards = new GlBillboardInstancedRenderer();
  public readonly ribbons = new GlRibbonRenderer();
  public readonly debugLines = new GlDebugLineRenderer();
  public readonly decals = new GlDecalRenderer();
  public readonly grass = new GlGrassPass();
  public readonly surfaceStrands = new GlSurfaceStrandsPass();
  public readonly instancedMeshes = new GlInstancedMeshRenderer();
  public readonly lightsUbo = new GlLightsUbo();
  public readonly sceneUbo = new GlSceneUbo();
  public readonly probeAtlas = new GlLightProbeAtlas();
  public readonly postProcess = new GlPostProcessPipeline();
  public readonly gpuTimer = new GlGpuTimer();
  public readonly extCache = new GlShaderExtensionCache();

  public initialize(gl: WebGL2RenderingContext): void {
    this.billboards.initialize(gl);
    this.ribbons.initialize(gl);
    this.debugLines.initialize(gl);
    this.decals.initialize(gl);
    this.lightsUbo.initialize(gl);
    this.sceneUbo.initialize(gl);
    this.gpuTimer.initialize(gl);
  }

  public clearOnContextLost(): void {
    this.billboards.dispose(null);
    this.ribbons.dispose(null);
    this.debugLines.dispose(null);
    this.decals.dispose(null);
    this.grass.dispose(null);
    this.surfaceStrands.clearWithoutDelete();
    this.instancedMeshes.clearWithoutDelete();
    this.lightsUbo.clearWithoutDelete();
    this.sceneUbo.clearWithoutDelete();
    this.probeAtlas.clearWithoutDelete();
    this.postProcess.clearWithoutDelete();
    this.gpuTimer.clearWithoutDelete();
    this.extCache.clearWithoutDelete();
  }

  public drawShadowCaster(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    builtIn: GlBuiltInResources,
    command: DrawShadowCasterCommand,
    scratch: UniformUploadScratch,
  ): void {
    executeDrawShadowCaster(gl, store, builtIn, command, this.extCache, scratch);
    store.frameCache.invalidateTextures();
  }

  public drawMeshPrimitive(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    builtIn: GlBuiltInResources,
    command: DrawPrimitiveCommand,
    scratch: UniformUploadScratch,
    hasFloatColorBuffer: boolean,
  ): void {
    executeDrawMeshPrimitive(
      gl,
      store,
      builtIn,
      command,
      scratch,
      hasFloatColorBuffer,
      this.probeAtlas,
      this.lightsUbo,
      this.extCache,
      this.sceneUbo,
    );
  }

  public drawInstancedMesh(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    builtIn: GlBuiltInResources,
    command: DrawInstancedMeshCommand,
    scratch: UniformUploadScratch,
  ): void {
    this.instancedMeshes.drawMain(
      gl,
      store,
      builtIn,
      command,
      scratch,
      this.lightsUbo,
      this.probeAtlas,
      this.extCache,
      this.sceneUbo,
    );
  }

  public drawAux(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    builtIn: GlBuiltInResources,
    kind: 'billboards' | 'ribbons' | 'debugLines' | 'decals' | 'grass' | 'strands' | 'sky',
    cmd: unknown,
    scratch: UniformUploadScratch,
  ): void {
    if (kind === 'billboards') {
      this.billboards.draw(
        gl,
        store,
        builtIn.billboardProgram,
        cmd as DrawInstancedBillboardsCommand,
        builtIn.fallbackWhiteTex,
      );
    } else if (kind === 'ribbons') {
      this.ribbons.draw(
        gl,
        store,
        builtIn.ribbonProgram,
        cmd as DrawRibbonsCommand,
        builtIn.fallbackWhiteTex,
      );
    } else if (kind === 'debugLines') {
      this.debugLines.draw(gl, store, builtIn.debugLineProgram, cmd as DrawDebugLinesCommand);
    } else if (kind === 'decals') {
      this.decals.draw(
        gl,
        store,
        builtIn.decalProgram,
        cmd as DrawDecalsCommand,
        builtIn.fallbackWhiteTex,
      );
    } else if (kind === 'grass') {
      this.grass.draw(
        gl,
        store,
        builtIn.grassProgram,
        cmd as DrawInstancedGrassCommand,
        builtIn.fallbackWhiteTex,
        this.probeAtlas,
      );
    } else if (kind === 'strands') {
      this.surfaceStrands.draw(
        gl,
        store,
        cmd as DrawSurfaceStrandsCommand,
        builtIn.fallbackWhiteTex,
      );
    } else {
      executeSkyPass(gl, store, builtIn, cmd as DrawSkyCommand, scratch);
    }
    store.frameCache.invalidateTextures();
  }

  public executePostProcess(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    builtIn: GlBuiltInResources,
    sourceTarget: FramebufferHandle,
    viewport: ViewportMetrics,
    config: PostProcessConfig,
    hasFloatColorBuffer: boolean,
    inputs: readonly [
      PostProcessDistortionInput | null | undefined,
      PostProcessUnderwaterInput | null | undefined,
      PostProcessSsrInput | null | undefined,
      PostProcessVolumetricInput | null | undefined,
      PostProcessTaaInput | null | undefined,
      PostProcessOverlayInput | null | undefined,
    ],
  ): void {
    this.postProcess.execute(
      gl,
      store,
      builtIn,
      sourceTarget,
      viewport,
      config,
      hasFloatColorBuffer,
      ...inputs,
    );
    store.frameCache.invalidateTextures();
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    this.billboards.dispose(gl);
    this.ribbons.dispose(gl);
    this.debugLines.dispose(gl);
    this.decals.dispose(gl);
    this.grass.dispose(gl);
    this.surfaceStrands.dispose(gl);
    this.instancedMeshes.dispose(gl);
    this.lightsUbo.dispose(gl);
    this.sceneUbo.dispose(gl);
    if (gl) {
      this.probeAtlas.dispose(gl);
      this.postProcess.dispose(gl);
      this.gpuTimer.dispose(gl);
      this.extCache.dispose(gl);
    } else {
      this.probeAtlas.clearWithoutDelete();
      this.postProcess.clearWithoutDelete();
      this.gpuTimer.clearWithoutDelete();
      this.extCache.clearWithoutDelete();
    }
  }
}
