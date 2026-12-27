import type { RenderPass, RenderPassContext } from './render-pass';

/**
 * Fluid & Ocean Water Render Pass (ADR-0017).
 * Snapshots opaque scene color + depth into `sceneCopyTarget`, then renders `shadingModel: 'water'`
 * meshes with GPU Gerstner wave displacement, multi-scale normal blending, screen-space refraction,
 * RGB Beer-Lambert depth absorption, world-space seabed caustics, Fresnel reflection / underwater
 * Snell's Window, and dual-source wave/shore foam.
 */
export class WaterRenderPass implements RenderPass {
  public readonly name = 'water';
  public readonly inputs = ['scene-color', 'scene-depth', 'shadow-map'] as const;
  public readonly outputs = ['scene-color', 'scene-depth'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    const {
      backend,
      camera,
      viewport,
      environment,
      queue,
      stats,
      scratchNormalMatrix,
      shadowMap,
      lightViewProjection,
      csm,
      screenSpace,
      applyOutputEncodingInMainPass,
    } = ctx;

    const items = queue.waterItems;
    if (items.length === 0) return;

    const snap = screenSpace.acquireColorSnapshot({
      needColor: true,
      needDepth: true,
      needColorPyramid: true,
    });
    if (snap.hasDepthCopy) {
      ctx.sceneDepthCopyValid = true;
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const mat = item.material;

      if (!scratchNormalMatrix.normalFromMatrix4(item.worldMatrix)) {
        scratchNormalMatrix.identity();
      }

      // Render double-sided (`cullMode: 'none'`) so above-water top & underwater Snell's Window underside both shade
      backend.setPipelineState({
        depthTest: mat.depthTest,
        depthWrite: true,
        depthCompare: mat.depthCompare,
        cullMode: 'none',
        blend: snap.target === null,
        blendMode: 'alpha',
        colorWrite: true,
      });

      for (let p = 0; p < item.mesh.primitiveCount; p++) {
        backend.drawMeshPrimitive({
          mesh: item.mesh,
          primitiveIndex: p,
          material: mat,
          modelMatrix: item.worldMatrix,
          normalMatrix: scratchNormalMatrix,
          camera,
          environment,
          shadowMap: mat.receiveShadow ? shadowMap : null,
          lightViewProjection: mat.receiveShadow ? lightViewProjection : null,
          csm: mat.receiveShadow ? csm : null,
          localShadowMap: mat.receiveShadow ? ctx.localShadowMap : null,
          localShadows: mat.receiveShadow ? ctx.localShadows : null,
          applyOutputEncoding: applyOutputEncodingInMainPass,
          jointMatrices: null,
          sceneColorCopy: snap.target,
          hasSceneDepthCopy: snap.hasDepthCopy,
          sceneColorPyramidMaxMip: snap.pyramidMaxMip,
          viewportPhysicalWidth: viewport.physicalWidth,
          viewportPhysicalHeight: viewport.physicalHeight,
        });
        stats.drawCalls++;
        stats.waterCalls++;
      }

      stats.triangles += item.mesh.triangleCount;
      stats.vertices += item.mesh.vertexCount;
    }

    // Water modifies scene color; keep opaque seabed depth snapshot valid for soft spray particles
    screenSpace.markSceneColorDirty();
    ctx.waterRendered = true;
  }
}
