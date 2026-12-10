import type { RenderPass, RenderPassContext } from './render-pass';

/**
 * Optical Refraction Pass (ADR-0014): snapshots background color (+ depth when available),
 * runs hardware depth pre-pass to prevent skeletal self-overdraw, then shades refractive/cloaked meshes.
 */
export class RefractionRenderPass implements RenderPass {
  public readonly name = 'refraction';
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
      sceneTarget,
      sceneCopyTarget,
      hasSceneDepthCopy,
      applyOutputEncodingInMainPass,
    } = ctx;

    const items = queue.refractionItems;
    if (items.length === 0 || !environment.refraction.enabled) return;

    if (sceneCopyTarget) {
      backend.copyFramebuffer(sceneTarget, sceneCopyTarget, {
        color: true,
        depth: hasSceneDepthCopy,
      });
      if (hasSceneDepthCopy) {
        ctx.sceneDepthCopyValid = true;
      }
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const mat = item.material;

      if (!scratchNormalMatrix.normalFromMatrix4(item.worldMatrix)) {
        scratchNormalMatrix.identity();
      }

      if (mat.refractionDepthPrePass) {
        backend.setPipelineState({
          depthTest: mat.depthTest,
          depthWrite: true,
          depthCompare: mat.depthCompare,
          cullMode: mat.cullMode,
          blend: false,
          colorWrite: false,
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
            shadowMap: null,
            lightViewProjection: null,
            applyOutputEncoding: false,
            jointMatrices: item.jointMatrices,
            depthOnly: true,
          });
          stats.drawCalls++;
        }
      }

      backend.setPipelineState({
        depthTest: mat.depthTest,
        depthWrite: false,
        depthCompare: mat.refractionDepthPrePass ? 'lequal' : mat.depthCompare,
        cullMode: mat.cullMode,
        blend: sceneCopyTarget === null,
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
          applyOutputEncoding: applyOutputEncodingInMainPass,
          jointMatrices: item.jointMatrices,
          sceneColorCopy: sceneCopyTarget,
          hasSceneDepthCopy,
          viewportPhysicalWidth: viewport.physicalWidth,
          viewportPhysicalHeight: viewport.physicalHeight,
        });
        stats.drawCalls++;
        stats.refractionCalls++;
      }

      stats.triangles += item.mesh.triangleCount;
      stats.vertices += item.mesh.vertexCount;
    }
  }
}
