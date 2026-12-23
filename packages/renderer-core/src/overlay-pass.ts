import type { PostProcessOverlayInput } from './handles';
import type { Material } from './material';
import { resolveTransformPipelineState } from './pipeline-state';
import type { RenderPass, RenderPassContext } from './render-pass';
import type { RenderSubmissionItem } from './render-queue';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export interface SceneOverlayOptions {
  readonly name?: string | undefined;
  /** Initial reveal factor `0..1` (`0` = full overlay/sheet, `1` = bypass overlay). */
  readonly reveal?: number | undefined;
  readonly paperGrid?: boolean | undefined;
  readonly paperColor?: readonly [number, number, number] | undefined;
  readonly gridColor?: readonly [number, number, number] | undefined;
  readonly inkColor?: readonly [number, number, number] | undefined;
  readonly inkOpacity?: number | undefined;
  /** Optional material replacing each submitted item's material inside the overlay pass. */
  readonly overrideMaterial?: Material | null | undefined;
  /** Populate `out` with overlay submissions for the current frame (array is cleared first). */
  readonly collectItems: (ctx: RenderPassContext, out: RenderSubmissionItem[]) => void;
}

/**
 * Reusable offscreen secondary-scene overlay pass (ADR-0111).
 * Renders live overlay/wireframe geometry into a transparent transient target (matching main MSAA)
 * and publishes `ctx.activeOverlay` for the post-process composite pass to blend via `reveal`.
 */
export class SceneOverlayRenderPass implements RenderPass {
  public readonly name: string;
  public readonly inputs = [] as const;
  public readonly outputs = ['overlay-color'] as const;
  public enabled = true;
  public reveal: number;
  public paperGrid: boolean;
  public paperColor?: readonly [number, number, number] | undefined;
  public gridColor?: readonly [number, number, number] | undefined;
  public inkColor?: readonly [number, number, number] | undefined;
  public inkOpacity: number;
  public overrideMaterial: Material | null;

  private readonly collectItems: (ctx: RenderPassContext, out: RenderSubmissionItem[]) => void;
  private readonly items: RenderSubmissionItem[] = [];

  public constructor(options: SceneOverlayOptions) {
    this.name = options.name ?? 'scene-overlay';
    this.reveal = clamp01(options.reveal ?? 0);
    this.paperGrid = Boolean(options.paperGrid);
    this.paperColor = options.paperColor;
    this.gridColor = options.gridColor;
    this.inkColor = options.inkColor;
    this.inkOpacity = options.inkOpacity ?? 0.85;
    this.overrideMaterial = options.overrideMaterial ?? null;
    this.collectItems = options.collectItems;
  }

  public execute(ctx: RenderPassContext): void {
    const r = clamp01(this.reveal);
    if (!ctx.sceneTarget || r >= 0.9999) {
      ctx.activeOverlay = null;
      return;
    }

    this.items.length = 0;
    this.collectItems(ctx, this.items);

    const sampleCount: 1 | 4 = (ctx.environment.postProcess.msaaSamples ?? 1) >= 4 ? 4 : 1;
    const target = ctx.acquireTransientTarget({
      width: ctx.viewport.physicalWidth,
      height: ctx.viewport.physicalHeight,
      colorAttachments: 1,
      depthAttachment: true,
      sampleCount,
      label: 'overlay',
    });

    const { backend, camera, environment, scratchNormalMatrix, stats } = ctx;
    backend.bindFramebuffer(target);
    backend.clearTarget({
      clearColor: true,
      clearDepth: true,
      color: { r: 0, g: 0, b: 0, a: 0 },
      depth: 1,
    });

    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (!item) continue;
      const mat = this.overrideMaterial ?? item.material;
      if (!scratchNormalMatrix.normalFromMatrix4(item.worldMatrix)) {
        scratchNormalMatrix.identity();
      }
      backend.setPipelineState(
        resolveTransformPipelineState(mat.getPipelineState(), item.worldMatrix.elements),
      );
      const drawMesh =
        mat.wireframe && ctx.resolveWireframeMesh ? ctx.resolveWireframeMesh(item.mesh) : item.mesh;
      for (let p = 0; p < drawMesh.primitiveCount; p++) {
        backend.drawMeshPrimitive({
          mesh: drawMesh,
          primitiveIndex: p,
          material: mat,
          modelMatrix: item.worldMatrix,
          normalMatrix: scratchNormalMatrix,
          camera,
          environment,
          shadowMap: null,
          lightViewProjection: null,
          applyOutputEncoding: false,
          jointMatrices: item.jointMatrices ?? null,
          viewportPhysicalWidth: target.width,
          viewportPhysicalHeight: target.height,
        });
        stats.drawCalls++;
      }
      stats.triangles += drawMesh.triangleCount;
      stats.lines += ctx.getMeshLineCount?.(drawMesh.id) ?? 0;
      stats.vertices += drawMesh.vertexCount;
    }

    const overlay: PostProcessOverlayInput = {
      target,
      reveal: r,
      paperGrid: this.paperGrid,
      gridDpr: ctx.viewport.effectiveDpr,
      paperColor: this.paperColor,
      gridColor: this.gridColor,
      inkColor: this.inkColor,
      inkOpacity: this.inkOpacity,
    };
    ctx.activeOverlay = overlay;
    backend.bindFramebuffer(ctx.sceneTarget);
  }
}
