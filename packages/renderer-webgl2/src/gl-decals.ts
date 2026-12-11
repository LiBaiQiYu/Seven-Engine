import type { DecalPattern, DrawDecalsCommand } from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import type { GlStateAndResources } from './gl-state';
import { invertColumnMajorMat4 } from './gl-underwater-uniforms';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

const sInvViewProj = new Float32Array(16);

// Unit cube [-0.5, 0.5]^3 (8 vertices, 12 CCW outward triangles)
const CUBE_POSITIONS = new Float32Array([
  -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5,
  0.5, 0.5, -0.5, -0.5, 0.5, -0.5,
]);

const CUBE_INDICES = new Uint16Array([
  0, 1, 2, 0, 2, 3, 1, 5, 6, 1, 6, 2, 5, 4, 7, 5, 7, 6, 4, 0, 3, 4, 3, 7, 3, 2, 6, 3, 6, 7, 4, 5, 1,
  4, 1, 0,
]);

function patternToInt(pattern: DecalPattern): number {
  if (pattern === 'rune-circle') return 1;
  if (pattern === 'scorch') return 2;
  if (pattern === 'crack') return 3;
  if (pattern === 'puddle') return 4;
  if (pattern === 'impact-ring') return 5;
  if (pattern === 'frost') return 6;
  if (pattern === 'move-click') return 7;
  if (pattern === 'target-ring') return 8;
  if (pattern === 'skillshot-line') return 9;
  return 0;
}

/**
 * WebGL2 Depth-Projected Box Decal renderer (ADR-0020).
 *
 * Uses front-face culling on unit projection boxes (`CULL_FACE` + `FRONT`) with depth testing off
 * so projected decals never clip when the camera enters the box and exhibit zero Z-fighting.
 */
export class GlDecalRenderer {
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;

  public initialize(gl: WebGL2RenderingContext): void {
    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    this.ibo = gl.createBuffer();
    if (!this.vao || !this.vbo || !this.ibo) return;

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, CUBE_POSITIONS, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, CUBE_INDICES, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  }

  public draw(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    prog: CompiledGlProgram,
    command: DrawDecalsCommand,
    fallbackWhiteTex: GlTextureRecord,
  ): void {
    if (!this.vao || command.decals.length === 0) return;
    const depthSnap = store.framebuffers.get(command.sceneDepthCopy.id);
    if (!depthSnap?.depthTexture) return;

    const activeFb = store.boundFramebufferId
      ? (store.framebuffers.get(store.boundFramebufferId) ?? null)
      : null;
    const hasMrt = (activeFb?.colorTextures.length ?? 0) >= 2;
    const canDrawBuffers = hasMrt && typeof gl.drawBuffers === 'function';

    invertColumnMajorMat4(command.camera.viewProjectionMatrix.elements, sInvViewProj);

    gl.useProgram(prog.program);
    store.activeProgramId = prog.id;
    store.activePipelineState = null;

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    gl.frontFace(gl.CCW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, depthSnap.depthTexture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneDepthCopy'), 0);

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_viewProjection'),
      false,
      command.camera.viewProjectionMatrix.elements,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_invViewProjection'),
      false,
      sInvViewProj,
    );
    gl.uniform2f(
      getCachedUniformLocation(gl, prog, 'u_viewportSize'),
      command.viewportPhysicalWidth,
      command.viewportPhysicalHeight,
    );

    const { sun, ambient, postProcess } = command.environment;
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_sunDir'),
      sun.direction.x,
      sun.direction.y,
      sun.direction.z,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_sunColor'),
      sun.color.r,
      sun.color.g,
      sun.color.b,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sunIntensity'), sun.intensity);
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_ambientSky'),
      ambient.skyColor.r,
      ambient.skyColor.g,
      ambient.skyColor.b,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_ambientGround'),
      ambient.groundColor.r,
      ambient.groundColor.g,
      ambient.groundColor.b,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_ambientIntensity'), ambient.intensity);
    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_applyOutputEncoding'),
      command.applyOutputEncoding ? 1 : 0,
    );
    const tmMode =
      postProcess.toneMapping === 'aces' ? 2 : postProcess.toneMapping === 'reinhard' ? 1 : 0;
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_toneMappingMode'), tmMode);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_exposure'), postProcess.exposure);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_gamma'), postProcess.gamma);

    gl.bindVertexArray(this.vao);

    // Pass A: Albedo + HDR Emissive onto COLOR_ATTACHMENT0 only (protects MRT normals/roughness)
    if (canDrawBuffers) {
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    }
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_surfacePass'), 0);

    let hasAnySurfaceOverride = false;
    for (let i = 0; i < command.decals.length; i++) {
      const d = command.decals[i];
      if (!d) continue;
      if (d.roughnessOverride >= 0 || d.wetnessBoost > 0.01) hasAnySurfaceOverride = true;
      this.uploadInstanceAndDraw(gl, store, prog, d, fallbackWhiteTex);
    }

    // Pass B: Optional puddle / glossy roughness & SSR wetness stamp into COLOR_ATTACHMENT1
    if (canDrawBuffers && hasAnySurfaceOverride) {
      gl.drawBuffers([gl.NONE, gl.COLOR_ATTACHMENT1]);
      gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_surfacePass'), 1);
      for (let i = 0; i < command.decals.length; i++) {
        const d = command.decals[i];
        if (!d || (d.roughnessOverride < 0 && d.wetnessBoost <= 0.01)) continue;
        const isPuddle = d.pattern === 'puddle' && d.wetnessBoost > 0.01;
        if (isPuddle) {
          gl.colorMask(true, true, true, true);
        } else if (d.wetnessBoost > 0.01) {
          gl.colorMask(false, false, true, true);
        } else {
          gl.colorMask(false, false, true, false);
        }
        if (
          typeof gl.blendColor === 'function' &&
          typeof gl.blendFuncSeparate === 'function' &&
          gl.CONSTANT_ALPHA !== undefined
        ) {
          gl.blendColor(0, 0, 0, d.wetnessBoost);
          gl.blendFuncSeparate(
            gl.SRC_ALPHA,
            gl.ONE_MINUS_SRC_ALPHA,
            gl.CONSTANT_ALPHA,
            gl.ONE_MINUS_SRC_ALPHA,
          );
        }
        this.uploadInstanceAndDraw(gl, store, prog, d, fallbackWhiteTex);
      }
      gl.colorMask(true, true, true, true);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }

    if (canDrawBuffers && activeFb) {
      const bufs: number[] = [];
      for (let i = 0; i < activeFb.colorTextures.length; i++) {
        bufs.push(gl.COLOR_ATTACHMENT0 + i);
      }
      gl.drawBuffers(bufs);
    }

    gl.cullFace(gl.BACK);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.ibo) gl.deleteBuffer(this.ibo);
    }
    this.vao = null;
    this.vbo = null;
    this.ibo = null;
  }

  private uploadInstanceAndDraw(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    prog: CompiledGlProgram,
    d: DrawDecalsCommand['decals'][number],
    fallbackWhiteTex: GlTextureRecord,
  ): void {
    const m = d.modelMatrix.elements;
    const ux = m[4] ?? 0;
    const uy = m[5] ?? 1;
    const uz = m[6] ?? 0;
    const uLen = Math.hypot(ux, uy, uz) || 1;

    gl.uniformMatrix4fv(getCachedUniformLocation(gl, prog, 'u_model'), false, m);
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_invModel'),
      false,
      d.invModelMatrix.elements,
    );
    gl.uniform3f(getCachedUniformLocation(gl, prog, 'u_projUp'), ux / uLen, uy / uLen, uz / uLen);
    gl.uniform4f(
      getCachedUniformLocation(gl, prog, 'u_color'),
      d.color.r,
      d.color.g,
      d.color.b,
      d.color.a,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_emissiveColor'),
      d.emissiveColor.r,
      d.emissiveColor.g,
      d.emissiveColor.b,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_emissiveIntensity'), d.emissiveIntensity);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_opacity'), d.opacity);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_pattern'), patternToInt(d.pattern));
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_angleFade'), d.angleFade);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_phase'), d.phase);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_roughnessOverride'), d.roughnessOverride);

    const texRec = d.albedoTexture ? (store.textures.get(d.albedoTexture.id) ?? null) : null;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texRec ? texRec.texture : fallbackWhiteTex.texture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_albedoMap'), 1);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasAlbedoMap'), texRec ? 1 : 0);

    gl.drawElements(gl.TRIANGLES, CUBE_INDICES.length, gl.UNSIGNED_SHORT, 0);
  }
}
