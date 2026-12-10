import type { RenderPass, RenderPassContext } from './render-pass';

/**
 * Half-Resolution Screen-Space Optical Distortion Pass (ADR-0015).
 * Renders `shadingModel: 'distortion'` 3D proxy meshes (gravitational lensing spheres,
 * shockwave rings, heat plumes) into an isolated `distortionTarget` while reading
 * `sceneTarget`'s depth texture for exact 3D foreground occlusion with zero feedback loop.
 */
export class DistortionRenderPass implements RenderPass {
  public readonly name = 'distortion';
  public readonly inputs = ['scene-depth'] as const;
  public readonly outputs = ['distortion-buffer'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    const {
      backend,
      camera,
      environment,
      queue,
      stats,
      scratchNormalMatrix,
      sceneTarget,
      distortionTarget,
    } = ctx;

    const items = queue.distortionItems;
    if (items.length === 0 || !distortionTarget || !environment.refraction.enabled) return;

    backend.bindFramebuffer(distortionTarget);
    backend.clearTarget({
      clearColor: true,
      clearDepth: false,
      color: { r: 0, g: 0, b: 0, a: 0 },
    });

    let ringColor = items[0]?.material.distortionRingColor ?? { r: 0.48, g: 0.34, b: 1.0, a: 1 };
    let maxRingIntensity = 0;
    let maxChromatic = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const mat = item.material;

      if (!scratchNormalMatrix.normalFromMatrix4(item.worldMatrix)) {
        scratchNormalMatrix.identity();
      }

      backend.setPipelineState({
        depthTest: false,
        depthWrite: false,
        depthCompare: 'always',
        cullMode: mat.cullMode,
        blend: true,
        blendMode: 'additive',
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
          shadowMap: null,
          lightViewProjection: null,
          applyOutputEncoding: false,
          jointMatrices: item.jointMatrices,
          sceneDepthSource: sceneTarget,
          viewportPhysicalWidth: distortionTarget.width,
          viewportPhysicalHeight: distortionTarget.height,
        });
        stats.drawCalls++;
        stats.distortionCalls++;
      }

      if (mat.distortionRingIntensity > maxRingIntensity) {
        maxRingIntensity = mat.distortionRingIntensity;
        ringColor = mat.distortionRingColor;
      }
      if (mat.distortionChromatic > maxChromatic) {
        maxChromatic = mat.distortionChromatic;
      }

      stats.triangles += item.mesh.triangleCount;
      stats.vertices += item.mesh.vertexCount;
    }

    ctx.activeDistortion = {
      target: distortionTarget,
      ringColor,
      ringIntensity: maxRingIntensity,
      chromatic: maxChromatic,
    };

    // Restore main scene target so subsequent DebugRenderPass draws onto sceneTarget cleanly
    backend.bindFramebuffer(sceneTarget);
  }
}
