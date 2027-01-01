import {
  type DrawInstancedMeshCommand,
  type DrawInstancedShadowCommand,
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
} from '@ure/renderer-core';
import { uploadFoliageWindUniforms } from './foliage-wind-chunk';
import { setSamplerUnit } from './gl-frame-cache';
import { type GlLightsUbo, bindLocalShadowSampler } from './gl-lights-ubo';
import type { GlLightProbeAtlas } from './gl-probe-atlas';
import type { GlBuiltInResources } from './gl-programs';
import type { GlSceneUbo } from './gl-scene-ubo';
import { type GlShaderExtensionCache, hasGlslExtensionChunks } from './gl-shader-ext';
import type { GlStateAndResources } from './gl-state';
import { bindVoxelTexture3D } from './gl-texture3d';
import { type UniformUploadScratch, uploadDrawUniforms, uploadEnvIblUniforms } from './gl-uniforms';
import { getCachedUniformLocation } from './gl-utils';
import { uploadParallaxUniforms } from './parallax-chunk';
import { uploadStylizedUniforms } from './stylized-pbr-chunk';
import {
  uploadShadowDissolveUniforms,
  uploadShadowMaskUniforms,
  uploadSurfaceFxUniforms,
} from './surface-fx-chunk';

interface InstancedBatchGpu {
  buffer: WebGLBuffer;
  capacityFloats: number;
  lastVersion: number;
  emissiveBuffer: WebGLBuffer | null;
  emissiveCapacityFloats: number;
  lastEmissiveVersion: number;
  animBuffer: WebGLBuffer | null;
  animCapacityFloats: number;
  lastAnimVersion: number;
}

const INSTANCE_STRIDE_BYTES = MESH_INSTANCE_FLOATS * 4;
const VAT_TEX_UNIT = 16;

/**
 * Generic WebGL2 GPU Instanced Mesh & Instanced CSM Shadow renderer (ADR-0026).
 * Caches per-batch instance VBOs keyed by `batch.id`, skips GPU uploads when `batch.version`
 * is unchanged, and binds instanced attributes on locations `7..11` cleanly without polluting mesh VAOs.
 */
export class GlInstancedMeshRenderer {
  private readonly batches = new Map<string, InstancedBatchGpu>();

  public drawMain(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    builtIn: GlBuiltInResources,
    command: DrawInstancedMeshCommand,
    scratch: UniformUploadScratch,
    lightsUbo: GlLightsUbo,
    probeAtlas?: GlLightProbeAtlas,
    extCache?: GlShaderExtensionCache,
    sceneUbo?: GlSceneUbo,
  ): void {
    const { batch } = command;
    if (batch.instanceCount <= 0) return;
    const primIndex = batch.primitiveIndex ?? 0;
    const prim = store.meshes.get(batch.mesh.id)?.primitives[primIndex];
    if (!prim) return;
    const cache = store.frameCache;

    const instBuf = this.ensureBatchBuffer(gl, batch);
    if (!instBuf) return;

    const ext = batch.material.shaderExtension;
    const useExt = Boolean(extCache && ext && hasGlslExtensionChunks(ext));
    const isUnlit = batch.material.shadingModel === 'unlit';
    const useUnlitProg = useExt && isUnlit;
    if (!useUnlitProg)
      lightsUbo.ensureUploaded(gl, command.environment, command.camera.worldPosition);

    const prog =
      useExt && extCache && ext
        ? extCache.getInstancedMeshProgram(gl, isUnlit ? 'unlit' : 'pbr', ext)
        : builtIn.instancedPbrProgram;
    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }

    const shadowRec = command.shadowMap
      ? (store.shadowMaps.get(command.shadowMap.id) ?? null)
      : null;
    const syntheticCmd = {
      material: batch.material,
      camera: command.camera,
      environment: command.environment,
      shadowMap: command.shadowMap,
      lightViewProjection: command.lightViewProjection,
      csm: command.csm,
      applyOutputEncoding: command.applyOutputEncoding,
    };

    sceneUbo?.ensureUploaded(
      gl,
      command.camera,
      command.environment,
      command.csm,
      command.applyOutputEncoding,
      store.cubemaps,
      store.textures,
    );
    uploadDrawUniforms(
      gl,
      prog,
      syntheticCmd,
      false,
      store.textures,
      shadowRec,
      builtIn.fallbackWhiteTex,
      scratch,
      cache,
    );
    if (useExt && extCache && ext) {
      extCache.uploadUniforms(gl, prog, ext);
    }
    uploadFoliageWindUniforms(gl, prog, command.environment, batch.material);
    if (!useUnlitProg) {
      bindLocalShadowSampler(gl, prog, null, builtIn.fallbackWhiteTex, cache);
      const voxHandle = command.environment.iblShadows?.voxelTexture ?? null;
      const voxRec = voxHandle ? (store.textures3d.get(voxHandle.id) ?? null) : null;
      bindVoxelTexture3D(gl, prog, voxRec, builtIn.fallbackTexture3D, cache);
      if (probeAtlas) {
        probeAtlas.uploadUniforms(
          gl,
          prog,
          command.environment.gi,
          builtIn.fallbackWhiteTex,
          cache,
        );
      }
      uploadSurfaceFxUniforms(gl, prog, syntheticCmd);
      uploadParallaxUniforms(
        gl,
        prog,
        syntheticCmd,
        store.textures,
        builtIn.fallbackWhiteTex,
        cache,
      );
      uploadStylizedUniforms(gl, prog, syntheticCmd);
      uploadEnvIblUniforms(
        gl,
        prog,
        command.environment,
        store.textures,
        store.cubemaps,
        builtIn.fallbackWhiteTex,
        builtIn.fallbackCubemap,
        cache,
      );
    }

    const emBuf = this.ensureEmissiveBuffer(gl, batch);
    const vatTex =
      prim.hasSkinning && batch.vatTexture
        ? (store.textures.get(batch.vatTexture.id) ?? null)
        : null;
    const animBuf = vatTex ? this.ensureAnimBuffer(gl, batch) : null;
    const vatActive = Boolean(animBuf && vatTex);
    if (!useUnlitProg) {
      gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasInstEmissive'), emBuf ? 1 : 0);
    }
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasVatSkin'), vatActive ? 1 : 0);
    if (vatActive && vatTex) {
      if (cache) {
        cache.bindTexture2D(gl, VAT_TEX_UNIT, vatTex.texture);
      } else {
        gl.activeTexture(gl.TEXTURE0 + VAT_TEX_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, vatTex.texture);
      }
      setSamplerUnit(gl, prog, 'u_vatTex', VAT_TEX_UNIT);
    }
    this.drawPrimInstanced(gl, prim, instBuf, batch.instanceCount, true, emBuf, animBuf);
    if (vatActive) {
      if (cache) {
        cache.unbindTexture2D(gl, VAT_TEX_UNIT);
      } else {
        gl.activeTexture(gl.TEXTURE0 + VAT_TEX_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
    }
  }

  public drawShadow(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    builtIn: GlBuiltInResources,
    command: DrawInstancedShadowCommand,
  ): void {
    const { batch } = command;
    if (batch.instanceCount <= 0) return;
    if (batch.material.dissolve && batch.material.dissolve.progress >= 0.999) return;
    const primIndex = batch.primitiveIndex ?? 0;
    const prim = store.meshes.get(batch.mesh.id)?.primitives[primIndex];
    if (!prim) return;

    const instBuf = this.ensureBatchBuffer(gl, batch);
    if (!instBuf) return;

    const prog = builtIn.instancedShadowProgram;
    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }

    uploadFoliageWindUniforms(gl, prog, command.environment, batch.material);
    uploadShadowDissolveUniforms(gl, prog, {
      mesh: batch.mesh,
      primitiveIndex: primIndex,
      modelMatrix: command.lightViewProjection,
      lightViewProjection: command.lightViewProjection,
      material: batch.material,
      environment: command.environment,
    });
    uploadShadowMaskUniforms(gl, prog, batch.material, store.textures, builtIn.fallbackWhiteTex);
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_lightViewProjection'),
      false,
      command.lightViewProjection.elements,
    );

    const vatTex =
      prim.hasSkinning && batch.vatTexture
        ? (store.textures.get(batch.vatTexture.id) ?? null)
        : null;
    const animBuf = vatTex ? this.ensureAnimBuffer(gl, batch) : null;
    const vatActive = Boolean(animBuf && vatTex);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasVatSkin'), vatActive ? 1 : 0);
    if (vatActive && vatTex) {
      gl.activeTexture(gl.TEXTURE0 + VAT_TEX_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, vatTex.texture);
      gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_vatTex'), VAT_TEX_UNIT);
    }

    const disableCull = batch.material.cullMode === 'none';
    if (disableCull) gl.disable(gl.CULL_FACE);
    this.drawPrimInstanced(gl, prim, instBuf, batch.instanceCount, false, null, animBuf);
    if (disableCull) gl.enable(gl.CULL_FACE);
    if (vatActive) {
      gl.activeTexture(gl.TEXTURE0 + VAT_TEX_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    store.frameCache?.invalidateTextures();
  }

  public clearWithoutDelete(): void {
    this.batches.clear();
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      for (const entry of this.batches.values()) {
        gl.deleteBuffer(entry.buffer);
        if (entry.emissiveBuffer) gl.deleteBuffer(entry.emissiveBuffer);
        if (entry.animBuffer) gl.deleteBuffer(entry.animBuffer);
      }
    }
    this.batches.clear();
  }

  private ensureBatchBuffer(
    gl: WebGL2RenderingContext,
    batch: InstancedMeshBatch,
  ): WebGLBuffer | null {
    const requiredFloats = batch.instanceCount * MESH_INSTANCE_FLOATS;
    if (requiredFloats <= 0 || batch.instanceData.length < requiredFloats) return null;

    let entry = this.batches.get(batch.id);
    if (!entry) {
      const buf = gl.createBuffer();
      if (!buf) return null;
      const cap = Math.max(requiredFloats, MESH_INSTANCE_FLOATS * 16);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, cap * 4, gl.DYNAMIC_DRAW);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        batch.instanceData.length === requiredFloats
          ? batch.instanceData
          : batch.instanceData.subarray(0, requiredFloats),
      );
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      entry = {
        buffer: buf,
        capacityFloats: cap,
        lastVersion: batch.version ?? -1,
        emissiveBuffer: null,
        emissiveCapacityFloats: 0,
        lastEmissiveVersion: -1,
        animBuffer: null,
        animCapacityFloats: 0,
        lastAnimVersion: -1,
      };
      this.batches.set(batch.id, entry);
      return buf;
    }

    const needsRealloc = entry.capacityFloats < requiredFloats;
    const versionChanged = batch.version === undefined || batch.version !== entry.lastVersion;
    if (needsRealloc || versionChanged) {
      gl.bindBuffer(gl.ARRAY_BUFFER, entry.buffer);
      const view =
        batch.instanceData.length === requiredFloats
          ? batch.instanceData
          : batch.instanceData.subarray(0, requiredFloats);
      if (needsRealloc) {
        entry.capacityFloats = requiredFloats;
        gl.bufferData(gl.ARRAY_BUFFER, view, gl.DYNAMIC_DRAW);
      } else {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      if (batch.version !== undefined) entry.lastVersion = batch.version;
    }

    return entry.buffer;
  }

  private syncAuxBuffer(
    gl: WebGL2RenderingContext,
    batch: InstancedMeshBatch,
    data: Float32Array | undefined,
    kind: 'emissive' | 'anim',
  ): WebGLBuffer | null {
    const req = batch.instanceCount * 4;
    if (!data || req <= 0 || data.length < req) return null;
    const entry = this.batches.get(batch.id);
    if (!entry) return null;
    const view = data.length === req ? data : data.subarray(0, req);
    const isEm = kind === 'emissive';
    let buf = isEm ? entry.emissiveBuffer : entry.animBuffer;
    const cap = isEm ? entry.emissiveCapacityFloats : entry.animCapacityFloats;
    const lastVer = isEm ? entry.lastEmissiveVersion : entry.lastAnimVersion;
    if (!buf) {
      buf = gl.createBuffer();
      if (!buf) return null;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, view, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      if (isEm) {
        entry.emissiveBuffer = buf;
        entry.emissiveCapacityFloats = req;
        entry.lastEmissiveVersion = batch.version ?? -1;
      } else {
        entry.animBuffer = buf;
        entry.animCapacityFloats = req;
        entry.lastAnimVersion = batch.version ?? -1;
      }
      return buf;
    }
    const needRealloc = cap < req;
    const verChanged = batch.version === undefined || batch.version !== lastVer;
    if (needRealloc || verChanged) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      if (needRealloc) {
        gl.bufferData(gl.ARRAY_BUFFER, view, gl.DYNAMIC_DRAW);
        if (isEm) entry.emissiveCapacityFloats = req;
        else entry.animCapacityFloats = req;
      } else {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      if (batch.version !== undefined) {
        if (isEm) entry.lastEmissiveVersion = batch.version;
        else entry.lastAnimVersion = batch.version;
      }
    }
    return buf;
  }

  private ensureEmissiveBuffer(
    gl: WebGL2RenderingContext,
    b: InstancedMeshBatch,
  ): WebGLBuffer | null {
    return this.syncAuxBuffer(gl, b, b.emissiveData, 'emissive');
  }

  private ensureAnimBuffer(gl: WebGL2RenderingContext, b: InstancedMeshBatch): WebGLBuffer | null {
    return this.syncAuxBuffer(gl, b, b.animData, 'anim');
  }

  private drawPrimInstanced(
    gl: WebGL2RenderingContext,
    prim: {
      readonly vao: WebGLVertexArrayObject | null;
      readonly ibo: WebGLBuffer | null;
      readonly mode: number;
      readonly indexCount: number;
      readonly indexType: number;
      readonly vertexCount: number;
    },
    instBuf: WebGLBuffer,
    instanceCount: number,
    bindColorAttr: boolean,
    emissiveBuf: WebGLBuffer | null,
    animBuf: WebGLBuffer | null,
  ): void {
    gl.bindVertexArray(prim.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    const attrCount = bindColorAttr ? 5 : 4;
    for (let i = 0; i < attrCount; i++) {
      const loc = 7 + i;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, INSTANCE_STRIDE_BYTES, i * 16);
      gl.vertexAttribDivisor(loc, 1);
    }
    if (emissiveBuf && bindColorAttr) {
      gl.bindBuffer(gl.ARRAY_BUFFER, emissiveBuf);
      gl.enableVertexAttribArray(13);
      gl.vertexAttribPointer(13, 4, gl.FLOAT, false, 16, 0);
      gl.vertexAttribDivisor(13, 1);
    }
    if (animBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, animBuf);
      gl.enableVertexAttribArray(14);
      gl.vertexAttribPointer(14, 4, gl.FLOAT, false, 16, 0);
      gl.vertexAttribDivisor(14, 1);
    }

    if (prim.ibo && prim.indexCount > 0) {
      gl.drawElementsInstanced(prim.mode, prim.indexCount, prim.indexType, 0, instanceCount);
    } else {
      gl.drawArraysInstanced(prim.mode, 0, prim.vertexCount, instanceCount);
    }

    for (let i = 0; i < attrCount; i++) {
      const loc = 7 + i;
      gl.vertexAttribDivisor(loc, 0);
      gl.disableVertexAttribArray(loc);
    }
    if (emissiveBuf && bindColorAttr) {
      gl.vertexAttribDivisor(13, 0);
      gl.disableVertexAttribArray(13);
    }
    if (animBuf) {
      gl.vertexAttribDivisor(14, 0);
      gl.disableVertexAttribArray(14);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindVertexArray(null);
  }
}
