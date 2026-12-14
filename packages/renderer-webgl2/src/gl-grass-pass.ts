import {
  type DrawInstancedGrassCommand,
  GRASS_INSTANCE_FLOATS,
  MAX_GRASS_INTERACTORS,
} from '@ure/renderer-core';
import type { GlLightProbeAtlas } from './gl-probe-atlas';
import type { GlTextureRecord } from './gl-resources';
import type { GlStateAndResources } from './gl-state';
import { toneMappingToInt } from './gl-uniforms';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

interface CachedGrassBatchGpu {
  readonly bladeMeshId: string;
  readonly vao: WebGLVertexArrayObject;
  readonly instanceVbo: WebGLBuffer;
  uploadedVersion: number;
  capacityFloats: number;
}

/**
 * WebGL2 GPU-Instanced Interactive Grass Pass (`GlGrassPass`, ADR-0023).
 *
 * Caches static per-batch instance VBOs & VAOs (zero per-frame uploads unless `instanceVersion`
 * changes) and renders 15,000–25,000 grass blades in a single `gl.drawElementsInstanced` call
 * with full CSM shadows, world cloud shadows, L2 SH GI, backlit SSS, and interactive trampling.
 */
export class GlGrassPass {
  private readonly batches = new Map<string, CachedGrassBatchGpu>();
  private readonly interactorBuf = new Float32Array(MAX_GRASS_INTERACTORS * 4);
  private readonly impulsePosBuf = new Float32Array(8);
  private readonly impulseDataBuf = new Float32Array(4);

  public draw(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    prog: CompiledGlProgram,
    command: DrawInstancedGrassCommand,
    fallbackWhiteTex: GlTextureRecord,
    probeAtlas?: GlLightProbeAtlas,
  ): void {
    const { batch, camera, environment, shadowMap, lightViewProjection, csm } = command;
    if (batch.instanceCount <= 0) return;

    const bladeRec = store.meshes.get(batch.bladeMesh.id)?.primitives[0];
    if (!bladeRec) return;

    let cached = this.batches.get(batch.id);
    if (cached && cached.bladeMeshId !== batch.bladeMesh.id) {
      gl.deleteVertexArray(cached.vao);
      gl.deleteBuffer(cached.instanceVbo);
      this.batches.delete(batch.id);
      cached = undefined;
    }

    if (!cached) {
      const vao = gl.createVertexArray();
      const instanceVbo = gl.createBuffer();
      if (!vao || !instanceVbo) return;

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, bladeRec.vbo);
      // Interleaved blade vertex stride: 8 floats = 32 bytes (pos3, norm3, uv2)
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
      if (bladeRec.ibo) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bladeRec.ibo);
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);
      const instStrideBytes = GRASS_INSTANCE_FLOATS * 4;
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, instStrideBytes, 0);
      gl.vertexAttribDivisor(3, 1);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 4, gl.FLOAT, false, instStrideBytes, 16);
      gl.vertexAttribDivisor(4, 1);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);

      cached = {
        bladeMeshId: batch.bladeMesh.id,
        vao,
        instanceVbo,
        uploadedVersion: -1,
        capacityFloats: 0,
      };
      this.batches.set(batch.id, cached);
    }

    // Upload static meadow instance buffer ONLY when version changes or capacity grows
    const targetVersion = batch.instanceVersion ?? 0;
    const neededFloats = batch.instanceCount * GRASS_INSTANCE_FLOATS;
    if (cached.uploadedVersion !== targetVersion || neededFloats > cached.capacityFloats) {
      const view =
        batch.instanceData.length === neededFloats
          ? batch.instanceData
          : batch.instanceData.subarray(0, neededFloats);
      gl.bindBuffer(gl.ARRAY_BUFFER, cached.instanceVbo);
      gl.bufferData(gl.ARRAY_BUFFER, view, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      cached.uploadedVersion = targetVersion;
      cached.capacityFloats = neededFloats;
    }

    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }

    // Double-sided opaque depth-tested grass rendering
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    store.activePipelineState = null;

    // Camera & shadow matrices
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_viewProjection'),
      false,
      camera.viewProjectionMatrix.elements,
    );
    if (lightViewProjection) {
      gl.uniformMatrix4fv(
        getCachedUniformLocation(gl, prog, 'u_lightViewProjection'),
        false,
        lightViewProjection.elements,
      );
    }
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_cameraPos'),
      camera.worldPosition.x,
      camera.worldPosition.y,
      camera.worldPosition.z,
    );

    // Wind & radial shockwave impulses
    const wind = environment.wind;
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_windDir'),
      wind.direction.x,
      wind.direction.y,
      wind.direction.z,
    );
    gl.uniform4f(
      getCachedUniformLocation(gl, prog, 'u_windParams'),
      wind.enabled ? wind.speed : 0,
      wind.gustStrength,
      wind.gustFrequency,
      wind.time,
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_grassWindStrength'),
      batch.windStrength ?? 1.0,
    );

    this.impulsePosBuf.fill(0);
    this.impulseDataBuf.fill(0);
    const impCount = wind.enabled ? Math.min(2, wind.impulses.length) : 0;
    for (let i = 0; i < impCount; i++) {
      const imp = wind.impulses[i];
      if (!imp) continue;
      this.impulsePosBuf[i * 4] = imp.x;
      this.impulsePosBuf[i * 4 + 1] = imp.y;
      this.impulsePosBuf[i * 4 + 2] = imp.z;
      this.impulsePosBuf[i * 4 + 3] = imp.radius;
      this.impulseDataBuf[i * 2] = imp.strength;
      this.impulseDataBuf[i * 2 + 1] = imp.progress;
    }
    gl.uniform4fv(getCachedUniformLocation(gl, prog, 'u_windImpulses'), this.impulsePosBuf);
    gl.uniform2fv(getCachedUniformLocation(gl, prog, 'u_windImpData'), this.impulseDataBuf);

    // Live interactive trample / parting spheres
    const inters = batch.interactors ?? [];
    const interCount = Math.min(MAX_GRASS_INTERACTORS, inters.length);
    this.interactorBuf.fill(0);
    for (let i = 0; i < interCount; i++) {
      const it = inters[i];
      if (!it) continue;
      this.interactorBuf[i * 4] = it.x;
      this.interactorBuf[i * 4 + 1] = it.y;
      this.interactorBuf[i * 4 + 2] = it.z;
      this.interactorBuf[i * 4 + 3] = it.radius;
    }
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_interactorCount'), interCount);
    gl.uniform4fv(getCachedUniformLocation(gl, prog, 'u_interactors'), this.interactorBuf);

    // Botanical shading colors & SSS
    const sssCol = batch.subsurfaceColor ?? { r: 0.72, g: 0.96, b: 0.24, a: 1 };
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_grassBaseColor'),
      batch.baseColor.r,
      batch.baseColor.g,
      batch.baseColor.b,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_grassTipColor'),
      batch.tipColor.r,
      batch.tipColor.g,
      batch.tipColor.b,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_grassSssColor'),
      sssCol.r,
      sssCol.g,
      sssCol.b,
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_grassSssStrength'),
      batch.subsurfaceStrength ?? 1.25,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_grassRoughness'), batch.roughness ?? 0.48);

    // Lighting, CSM shadows, World Cloud Shadows, GI & WorldOverlay
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_ambientSky'),
      environment.ambient.skyColor.r,
      environment.ambient.skyColor.g,
      environment.ambient.skyColor.b,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_ambientGround'),
      environment.ambient.groundColor.r,
      environment.ambient.groundColor.g,
      environment.ambient.groundColor.b,
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_ambientIntensity'),
      environment.ambient.intensity,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_sunDir'),
      environment.sun.direction.x,
      environment.sun.direction.y,
      environment.sun.direction.z,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_sunColor'),
      environment.sun.color.r,
      environment.sun.color.g,
      environment.sun.color.b,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sunIntensity'), environment.sun.intensity);

    const shadowRec = shadowMap ? (store.shadowMaps.get(shadowMap.id) ?? null) : null;
    const shadowOn = Boolean(environment.shadows.enabled && shadowRec);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowEnabled'), shadowOn ? 1 : 0);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shadowBias'), environment.shadows.bias);
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_shadowNormalBias'),
      environment.shadows.normalBias,
    );
    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_shadowPcf'),
      environment.shadows.pcfEnabled ? 1 : 0,
    );
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, shadowRec ? shadowRec.depthTexture : fallbackWhiteTex.texture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowMap'), 5);

    const cCount = shadowOn && csm && csm.cascadeCount > 1 ? Math.min(4, csm.cascadeCount) : 1;
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_csmCascadeCount'), cCount);
    if (cCount > 1 && csm) {
      gl.uniformMatrix4fv(getCachedUniformLocation(gl, prog, 'u_csmMatrices'), false, csm.matrices);
      gl.uniform4fv(getCachedUniformLocation(gl, prog, 'u_csmSplits'), csm.splitDepths);
      gl.uniform1f(
        getCachedUniformLocation(gl, prog, 'u_csmBlendFraction'),
        environment.shadows.csmBlendFraction ?? 0.14,
      );
      const ve = camera.viewMatrix.elements;
      gl.uniform4f(
        getCachedUniformLocation(gl, prog, 'u_viewRow2'),
        ve[2] ?? 0,
        ve[6] ?? 0,
        ve[10] ?? -1,
        ve[14] ?? 0,
      );
    }

    // Cloud shadows
    const sky = environment.sky;
    const csOn = Boolean(sky.cloudsEnabled && (sky.cloudShadowStrength ?? 0) > 0.001);
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_cloudShadowStrength'),
      csOn ? (sky.cloudShadowStrength ?? 0) : 0,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudCoverage'), sky.cloudCoverage ?? 0.48);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudTime'), sky.cloudTime ?? 0);

    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudSpeed'), sky.cloudSpeed ?? 0.45);
    // WorldOverlay (Fog of War)
    const ov = environment.worldOverlay;
    const ovTex = ov.enabled && ov.texture ? store.textures.get(ov.texture.id) : undefined;
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_worldOverlayEnabled'), ovTex ? 1 : 0);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, ovTex ? ovTex.texture : fallbackWhiteTex.texture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_worldOverlayMap'), 6);
    if (ovTex) {
      gl.uniform4f(
        getCachedUniformLocation(gl, prog, 'u_worldOverlayBounds'),
        ov.minX,
        ov.minZ,
        1 / Math.max(1e-4, ov.sizeX),
        1 / Math.max(1e-4, ov.sizeZ),
      );
      gl.uniform1f(
        getCachedUniformLocation(gl, prog, 'u_worldOverlayMinBrightness'),
        ov.minBrightness,
      );
      gl.uniform1f(
        getCachedUniformLocation(gl, prog, 'u_worldOverlayDesaturation'),
        ov.desaturation,
      );
      gl.uniform3f(
        getCachedUniformLocation(gl, prog, 'u_worldOverlayUnseenTint'),
        ov.unseenTint.r,
        ov.unseenTint.g,
        ov.unseenTint.b,
      );
      gl.uniform3f(
        getCachedUniformLocation(gl, prog, 'u_worldOverlayHighlightColor'),
        ov.highlightColor.r,
        ov.highlightColor.g,
        ov.highlightColor.b,
      );
      gl.uniform3f(
        getCachedUniformLocation(gl, prog, 'u_worldOverlayAccentColor'),
        ov.accentColor.r,
        ov.accentColor.g,
        ov.accentColor.b,
      );
    }

    if (probeAtlas) {
      probeAtlas.uploadUniforms(gl, prog, environment.gi, fallbackWhiteTex);
    }

    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_applyOutputEncoding'),
      command.applyOutputEncoding ? 1 : 0,
    );
    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_toneMappingMode'),
      toneMappingToInt(environment.postProcess.toneMapping),
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_exposure'),
      environment.postProcess.exposure,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_gamma'), environment.postProcess.gamma);

    gl.bindVertexArray(cached.vao);
    if (bladeRec.ibo && bladeRec.indexCount > 0) {
      gl.drawElementsInstanced(
        bladeRec.mode,
        bladeRec.indexCount,
        bladeRec.indexType,
        0,
        batch.instanceCount,
      );
    } else {
      gl.drawArraysInstanced(bladeRec.mode, 0, bladeRec.vertexCount, batch.instanceCount);
    }
    gl.bindVertexArray(null);
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      for (const b of this.batches.values()) {
        gl.deleteVertexArray(b.vao);
        gl.deleteBuffer(b.instanceVbo);
      }
    }
    this.batches.clear();
  }
}
