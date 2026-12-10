import { type PreparedDecalInstance, prepareDecalBatch } from './decal';
import type { RenderPass, RenderPassContext } from './render-pass';

/**
 * Depth-Projected Box Decal Render Pass (ADR-0020).
 *
 * Runs immediately after `OpaqueRenderPass` (before `WaterRenderPass` & `RefractionRenderPass`)
 * so ground runes, scorch craters, cracks, and rain puddles naturally sit beneath water refraction
 * and contribute to Hi-Z SSR reflections. Uses Phase 1 `ScreenSpaceDataPipeline` for read-only
 * `sceneDepthCopy` world reconstruction with zero geometry Z-fighting.
 */
export class DecalRenderPass implements RenderPass {
  public readonly name = 'decals';
  public readonly inputs = ['scene-color', 'scene-depth'] as const;
  public readonly outputs = ['scene-color', 'scene-surface'] as const;
  public enabled = true;

  private readonly prepared: PreparedDecalInstance[] = [];

  public execute(ctx: RenderPassContext): void {
    const {
      backend,
      camera,
      viewport,
      environment,
      decals,
      screenSpace,
      applyOutputEncodingInMainPass,
      stats,
    } = ctx;

    if (!decals || decals.length === 0 || !backend.drawDecals) return;
    const batch = prepareDecalBatch(decals, this.prepared);
    if (batch.length === 0) return;

    const snap = screenSpace.acquireColorSnapshot({
      needColor: false,
      needDepth: true,
      needColorPyramid: false,
    });
    if (!snap.target || !snap.hasDepthCopy) return;
    ctx.sceneDepthCopyValid = true;

    backend.drawDecals({
      decals: batch,
      camera,
      environment,
      sceneDepthCopy: snap.target,
      viewportPhysicalWidth: viewport.physicalWidth,
      viewportPhysicalHeight: viewport.physicalHeight,
      applyOutputEncoding: applyOutputEncodingInMainPass,
    });

    stats.drawCalls += batch.length;
    stats.decalCalls += batch.length;
    stats.triangles += batch.length * 12;
    stats.vertices += batch.length * 8;

    // Decals modified sceneColor (and optional puddle wetness in sceneSurface); invalidate color copy
    screenSpace.markSceneColorDirty();
  }
}
