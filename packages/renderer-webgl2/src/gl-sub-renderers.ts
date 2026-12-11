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
  public readonly instancedMeshes = new GlInstancedMeshRenderer();
  public readonly lightsUbo = new GlLightsUbo();
  public readonly probeAtlas = new GlLightProbeAtlas();
  public readonly postProcess = new GlPostProcessPipeline();
  public readonly gpuTimer = new GlGpuTimer();

  public initialize(gl: WebGL2RenderingContext): void {
    this.billboards.initialize(gl);
    this.ribbons.initialize(gl);
    this.debugLines.initialize(gl);
    this.decals.initialize(gl);
    this.lightsUbo.initialize(gl);
    this.gpuTimer.initialize(gl);
  }

  public clearOnContextLost(): void {
    this.billboards.dispose(null);
    this.ribbons.dispose(null);
    this.debugLines.dispose(null);
    this.decals.dispose(null);
    this.grass.dispose(null);
    this.instancedMeshes.clearWithoutDelete();
    this.lightsUbo.clearWithoutDelete();
    this.probeAtlas.clearWithoutDelete();
    this.postProcess.clearWithoutDelete();
    this.gpuTimer.clearWithoutDelete();
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    this.billboards.dispose(gl);
    this.ribbons.dispose(gl);
    this.debugLines.dispose(gl);
    this.decals.dispose(gl);
    this.grass.dispose(gl);
    this.instancedMeshes.dispose(gl);
    this.lightsUbo.dispose(gl);
    if (gl) {
      this.probeAtlas.dispose(gl);
      this.postProcess.dispose(gl);
      this.gpuTimer.dispose(gl);
    } else {
      this.probeAtlas.clearWithoutDelete();
      this.postProcess.clearWithoutDelete();
      this.gpuTimer.clearWithoutDelete();
    }
  }
}
