import { Frustum } from '@ure/math';
import { getCascadeAtlasViewport } from './csm';
import { getLocalShadowTileViewport } from './local-shadows';
import type { DrawInstancedShadowCommand, DrawShadowCasterCommand } from './render-backend';
import type { RenderPass, RenderPassContext } from './render-pass';

/**
 * Directional light depth shadow pass rendering shadow-casting opaque geometry.
 * Performs per-cascade / per-local-tile frustum culling and reuses scratch command objects (ADR-0145).
 */
export class ShadowRenderPass implements RenderPass {
  public readonly name = 'shadow';
  public readonly outputs = ['shadow-map'] as const;
  public enabled = true;

  private readonly cascadeFrustum = new Frustum();
  private readonly shadowCmd: {
    mesh: DrawShadowCasterCommand['mesh'];
    primitiveIndex: number;
    modelMatrix: DrawShadowCasterCommand['modelMatrix'];
    lightViewProjection: DrawShadowCasterCommand['lightViewProjection'];
    jointMatrices: DrawShadowCasterCommand['jointMatrices'];
    material: DrawShadowCasterCommand['material'];
    environment: DrawShadowCasterCommand['environment'];
  } = {
    mesh: null as unknown as DrawShadowCasterCommand['mesh'],
    primitiveIndex: 0,
    modelMatrix: null as unknown as DrawShadowCasterCommand['modelMatrix'],
    lightViewProjection: null as unknown as DrawShadowCasterCommand['lightViewProjection'],
    jointMatrices: null,
    material: undefined,
    environment: undefined,
  };
  private readonly instShadowCmd: {
    batch: DrawInstancedShadowCommand['batch'];
    lightViewProjection: DrawInstancedShadowCommand['lightViewProjection'];
    environment: DrawInstancedShadowCommand['environment'];
  } = {
    batch: null as unknown as DrawInstancedShadowCommand['batch'],
    lightViewProjection: null as unknown as DrawInstancedShadowCommand['lightViewProjection'],
    environment: null as unknown as DrawInstancedShadowCommand['environment'],
  };

  public execute(ctx: RenderPassContext): void {
    const { backend, environment, queue, shadowMap, lightViewProjection, csm, stats } = ctx;
    if (!environment.shadows.enabled) return;
    const items = queue.opaqueItems;
    const instanced = ctx.instancedMeshBatches;
    const instBounds = ctx.instancedMeshBounds;

    if (environment.sun.castShadow && shadowMap && (lightViewProjection || csm)) {
      const cascadeCount = csm && csm.cascadeCount > 1 ? csm.cascadeCount : 1;
      for (let c = 0; c < cascadeCount; c++) {
        const vpMat = csm && cascadeCount > 1 ? csm.cascadeMatrices[c] : lightViewProjection;
        if (!vpMat) continue;
        // Shadow matrices in csm.ts / local-shadows.ts / lighting.ts use minus-one-to-one depth.
        this.cascadeFrustum.setFromViewProjection(vpMat, 'minus-one-to-one');
        const rect =
          cascadeCount > 1
            ? getCascadeAtlasViewport(c, shadowMap.resolution, cascadeCount)
            : undefined;
        backend.beginShadowPass(shadowMap, rect);
        this.shadowCmd.lightViewProjection = vpMat;
        this.shadowCmd.environment = environment;
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (!item || !item.castShadow) continue;
          if (item.hasWorldBounds && !this.cascadeFrustum.intersectsAABB(item.worldBounds)) {
            continue;
          }
          this.shadowCmd.mesh = item.mesh;
          this.shadowCmd.modelMatrix = item.worldMatrix;
          this.shadowCmd.jointMatrices = item.jointMatrices;
          this.shadowCmd.material = item.material;
          for (let p = 0; p < item.mesh.primitiveCount; p++) {
            this.shadowCmd.primitiveIndex = p;
            backend.drawShadowCaster(this.shadowCmd);
            stats.shadowDrawCalls++;
            stats.drawCalls++;
          }
        }
        if (backend.drawInstancedShadowCasters && instanced.length > 0) {
          this.instShadowCmd.lightViewProjection = vpMat;
          this.instShadowCmd.environment = environment;
          for (let i = 0; i < instanced.length; i++) {
            const batch = instanced[i];
            if (!batch || batch.instanceCount <= 0) continue;
            const casts =
              batch.castShadow ?? (!batch.material.isTransparent && batch.material.castShadow);
            if (!casts) continue;
            const b = instBounds?.[i];
            if (b && !b.isEmpty() && !this.cascadeFrustum.intersectsAABB(b)) continue;
            this.instShadowCmd.batch = batch;
            backend.drawInstancedShadowCasters(this.instShadowCmd);
            stats.shadowDrawCalls++;
            stats.drawCalls++;
          }
        }
        backend.endShadowPass();
      }
      stats.shadowResolution = shadowMap.resolution;
      stats.shadowCascades = cascadeCount;
    }

    const localMap = ctx.localShadowMap;
    const local = ctx.localShadows;
    if (localMap && local && local.tileCount > 0) {
      this.shadowCmd.environment = environment;
      for (let t = 0; t < local.tileCount; t++) {
        const tile = local.tiles[t];
        if (!tile) continue;
        this.cascadeFrustum.setFromViewProjection(tile.viewProjection, 'minus-one-to-one');
        const rect = getLocalShadowTileViewport(t, localMap.resolution);
        backend.beginShadowPass(localMap, rect);
        this.shadowCmd.lightViewProjection = tile.viewProjection;
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (!item || !item.castShadow) continue;
          if (item.hasWorldBounds && !this.cascadeFrustum.intersectsAABB(item.worldBounds)) {
            continue;
          }
          this.shadowCmd.mesh = item.mesh;
          this.shadowCmd.modelMatrix = item.worldMatrix;
          this.shadowCmd.jointMatrices = item.jointMatrices;
          this.shadowCmd.material = item.material;
          for (let p = 0; p < item.mesh.primitiveCount; p++) {
            this.shadowCmd.primitiveIndex = p;
            backend.drawShadowCaster(this.shadowCmd);
            stats.shadowDrawCalls++;
            stats.drawCalls++;
          }
        }
        backend.endShadowPass();
      }
    }
  }
}
