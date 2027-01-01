import type { BackendPrewarmPlan } from '@ure/renderer-core/contract';
import type { MaterialShaderExtension } from '@ure/renderer-core/material';
import { isFeatherMaterial } from '@ure/renderer-core/experimental';
import { bindProgramUbos } from './gl-scene-ubo';
import {
  type CompiledGlProgram,
  type PendingGlProgram,
  abandonPendingGlProgram,
  beginGlProgramCompile,
  completeGlProgram,
  compileGlProgram,
  getCachedUniformLocation,
  isGlProgramComplete,
  probeParallelShaderCompile,
} from './gl-utils';
import { INSTANCED_MESH_VERTEX_SHADER } from './instanced-mesh-shader';
import { PBR_FRAGMENT_SHADER, SHARED_VERTEX_SHADER, UNLIT_FRAGMENT_SHADER } from './shaders';
import { SHADOW_DEPTH_FRAGMENT_SHADER, SHADOW_DEPTH_VERTEX_SHADER } from './postprocess-shaders';
import { DEPTH_PREPASS_FRAGMENT_SHADER, REFRACTION_FRAGMENT_SHADER } from './refraction-shader';
import {
  GLSL_EXT_FS_HEADER_MARKER,
  GLSL_EXT_FS_HOOK_MARKER,
  GLSL_EXT_VS_HEADER_MARKER,
  GLSL_EXT_VS_HOOK_MARKER,
  hasGlslExtensionChunks,
  patchGlslFragmentShader,
  patchGlslInstancedVertexShader,
  patchGlslRefractionFragmentShader,
  patchGlslShadowVertexShader,
  patchGlslUnlitFragmentShader,
  patchGlslVertexShader,
} from './gl-shader-ext-patch';

export {
  GLSL_EXT_FS_HEADER_MARKER,
  GLSL_EXT_FS_HOOK_MARKER,
  GLSL_EXT_VS_HEADER_MARKER,
  GLSL_EXT_VS_HOOK_MARKER,
  hasGlslExtensionChunks,
  patchGlslFragmentShader,
  patchGlslInstancedVertexShader,
  patchGlslRefractionFragmentShader,
  patchGlslShadowVertexShader,
  patchGlslUnlitFragmentShader,
  patchGlslVertexShader,
};

export interface GlExtPrewarmResult {
  readonly compiled: number;
  readonly cached: number;
  readonly failed: number;
  readonly cancelled: boolean;
  readonly asyncSupported: boolean;
}

interface ExtPrewarmSpec {
  readonly key: string;
  readonly id: string;
  readonly vert: string;
  readonly frag: string;
  readonly bindLightsUbo: boolean;
}

function collectExtSpecs(plan: BackendPrewarmPlan): ExtPrewarmSpec[] {
  const seen = new Set<string>();
  const specs: ExtPrewarmSpec[] = [];
  for (const entry of plan.meshes) {
    const mat = entry.material;
    const ext = mat.shaderExtension;
    if (!ext || !hasGlslExtensionChunks(ext)) continue;
    const instanced = Boolean(entry.instanced);
    if (!instanced && mat.isRefractive) {
      const rKey = `refraction:${ext.id}`;
      if (!seen.has(rKey)) {
        seen.add(rKey);
        specs.push({
          key: rKey,
          id: `ure.refraction.ext:${ext.id}`,
          vert: patchGlslVertexShader(SHARED_VERTEX_SHADER, ext),
          frag: patchGlslRefractionFragmentShader(REFRACTION_FRAGMENT_SHADER, ext),
          bindLightsUbo: false,
        });
      }
      if (mat.refractionDepthPrePass && ext.glsl?.vertexTransform) {
        const dKey = `depth-prepass:${ext.id}`;
        if (!seen.has(dKey)) {
          seen.add(dKey);
          specs.push({
            key: dKey,
            id: `ure.depth-prepass.ext:${ext.id}`,
            vert: patchGlslVertexShader(SHARED_VERTEX_SHADER, ext),
            frag: DEPTH_PREPASS_FRAGMENT_SHADER,
            bindLightsUbo: false,
          });
        }
      }
      continue;
    }
    if (mat.shadingModel === 'unlit') {
      const key = `${instanced ? 'instanced-unlit' : 'unlit'}:${ext.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        specs.push({
          key,
          id: `ure.${instanced ? 'instanced-unlit' : 'unlit'}.ext:${ext.id}`,
          vert: instanced
            ? patchGlslInstancedVertexShader(INSTANCED_MESH_VERTEX_SHADER, ext)
            : patchGlslVertexShader(SHARED_VERTEX_SHADER, ext),
          frag: patchGlslUnlitFragmentShader(UNLIT_FRAGMENT_SHADER, ext),
          bindLightsUbo: false,
        });
      }
    } else if (mat.shadingModel === 'pbr' && !mat.isTerrainSplat && !isFeatherMaterial(mat)) {
      const key = `${instanced ? 'instanced-pbr' : 'pbr'}:${ext.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        specs.push({
          key,
          id: `ure.${instanced ? 'instanced-pbr' : 'pbr'}.ext:${ext.id}`,
          vert: instanced
            ? patchGlslInstancedVertexShader(INSTANCED_MESH_VERTEX_SHADER, ext)
            : patchGlslVertexShader(SHARED_VERTEX_SHADER, ext),
          frag: patchGlslFragmentShader(PBR_FRAGMENT_SHADER, ext),
          bindLightsUbo: true,
        });
      }
    }
    if (
      !entry.instanced &&
      plan.includeShadows &&
      entry.castShadow &&
      ext.affectsShadow !== false &&
      ext.glsl?.vertexTransform
    ) {
      const sKey = `shadow:${ext.id}`;
      if (!seen.has(sKey)) {
        seen.add(sKey);
        specs.push({
          key: sKey,
          id: `ure.shadow.ext:${ext.id}`,
          vert: patchGlslShadowVertexShader(SHADOW_DEPTH_VERTEX_SHADER, ext),
          frag: SHADOW_DEPTH_FRAGMENT_SHADER,
          bindLightsUbo: false,
        });
      }
    }
  }
  return specs;
}

/**
 * Per-backend cache of compiled GLSL programs for `MaterialShaderExtension` instances.
 * Programs are keyed by `${kind}:${ext.id}` so uniform updates never trigger recompilation.
 */
export class GlShaderExtensionCache {
  private readonly programs = new Map<string, CompiledGlProgram>();
  private readonly pending = new Map<
    string,
    { pending: PendingGlProgram; bindLightsUbo: boolean }
  >();

  public getMeshProgram(
    gl: WebGL2RenderingContext,
    kind: 'pbr' | 'unlit',
    baseVert: string,
    baseFrag: string,
    ext: MaterialShaderExtension,
  ): CompiledGlProgram {
    const key = `${kind}:${ext.id}`;
    const cached = this.finalizePending(gl, key) ?? this.programs.get(key);
    if (cached) return cached;
    const vert = patchGlslVertexShader(baseVert, ext);
    const frag =
      kind === 'pbr'
        ? patchGlslFragmentShader(baseFrag, ext)
        : patchGlslUnlitFragmentShader(baseFrag, ext);
    const prog = compileGlProgram(gl, `ure.${kind}.ext:${ext.id}`, vert, frag);
    bindProgramUbos(gl, prog.program, kind === 'pbr');
    this.programs.set(key, prog);
    return prog;
  }

  public getRefractionProgram(
    gl: WebGL2RenderingContext,
    ext: MaterialShaderExtension,
  ): CompiledGlProgram {
    const key = `refraction:${ext.id}`;
    const cached = this.finalizePending(gl, key) ?? this.programs.get(key);
    if (cached) return cached;
    const vert = patchGlslVertexShader(SHARED_VERTEX_SHADER, ext);
    const frag = patchGlslRefractionFragmentShader(REFRACTION_FRAGMENT_SHADER, ext);
    const prog = compileGlProgram(gl, `ure.refraction.ext:${ext.id}`, vert, frag);
    bindProgramUbos(gl, prog.program, false);
    this.programs.set(key, prog);
    return prog;
  }

  public getDepthPrePassProgram(
    gl: WebGL2RenderingContext,
    ext: MaterialShaderExtension,
  ): CompiledGlProgram {
    const key = `depth-prepass:${ext.id}`;
    const cached = this.finalizePending(gl, key) ?? this.programs.get(key);
    if (cached) return cached;
    const vert = patchGlslVertexShader(SHARED_VERTEX_SHADER, ext);
    const prog = compileGlProgram(
      gl,
      `ure.depth-prepass.ext:${ext.id}`,
      vert,
      DEPTH_PREPASS_FRAGMENT_SHADER,
    );
    bindProgramUbos(gl, prog.program, false);
    this.programs.set(key, prog);
    return prog;
  }

  public getInstancedMeshProgram(
    gl: WebGL2RenderingContext,
    kind: 'pbr' | 'unlit',
    ext: MaterialShaderExtension,
  ): CompiledGlProgram {
    const key = `instanced-${kind}:${ext.id}`;
    const cached = this.finalizePending(gl, key) ?? this.programs.get(key);
    if (cached) return cached;
    const vert = patchGlslInstancedVertexShader(INSTANCED_MESH_VERTEX_SHADER, ext);
    const frag =
      kind === 'pbr'
        ? patchGlslFragmentShader(PBR_FRAGMENT_SHADER, ext)
        : patchGlslUnlitFragmentShader(UNLIT_FRAGMENT_SHADER, ext);
    const prog = compileGlProgram(gl, `ure.instanced-${kind}.ext:${ext.id}`, vert, frag);
    bindProgramUbos(gl, prog.program, kind === 'pbr');
    this.programs.set(key, prog);
    return prog;
  }

  public getShadowProgram(
    gl: WebGL2RenderingContext,
    baseVert: string,
    baseFrag: string,
    ext: MaterialShaderExtension,
  ): CompiledGlProgram {
    const key = `shadow:${ext.id}`;
    const cached = this.finalizePending(gl, key) ?? this.programs.get(key);
    if (cached) return cached;
    const vert = patchGlslShadowVertexShader(baseVert, ext);
    const prog = compileGlProgram(gl, `ure.shadow.ext:${ext.id}`, vert, baseFrag);
    this.programs.set(key, prog);
    return prog;
  }

  public uploadUniforms(
    gl: WebGL2RenderingContext,
    prog: CompiledGlProgram,
    ext: MaterialShaderExtension,
  ): void {
    const loc = getCachedUniformLocation(gl, prog, 'u_ext[0]');
    if (loc) gl.uniform4fv(loc, ext.uniforms);
  }

  public prewarmPlan(gl: WebGL2RenderingContext, plan: BackendPrewarmPlan): number {
    let compiled = 0;
    for (const s of collectExtSpecs(plan)) {
      if (plan.signal?.aborted) break;
      if (this.programs.has(s.key)) continue;
      if (this.finalizePending(gl, s.key)) {
        compiled++;
        continue;
      }
      const prog = compileGlProgram(gl, s.id, s.vert, s.frag);
      if (!s.key.startsWith('shadow:')) bindProgramUbos(gl, prog.program, s.bindLightsUbo);
      this.programs.set(s.key, prog);
      compiled++;
    }
    return compiled;
  }

  public async prewarmPlanAsync(
    gl: WebGL2RenderingContext,
    plan: BackendPrewarmPlan,
    isStale: () => boolean,
  ): Promise<GlExtPrewarmResult> {
    const specs = collectExtSpecs(plan);
    const stale = (): boolean => isStale() || Boolean(plan.signal?.aborted);
    let cached = 0;
    for (const s of specs) {
      if (this.programs.has(s.key)) cached++;
    }
    if (specs.length === 0 || stale()) {
      return { compiled: 0, cached, failed: 0, cancelled: stale(), asyncSupported: false };
    }
    const parallel = probeParallelShaderCompile(gl);
    if (!parallel) {
      let compiled = 0;
      let failed = 0;
      for (const s of specs) {
        if (stale()) break;
        if (this.programs.has(s.key)) continue;
        try {
          if (!this.finalizePending(gl, s.key)) {
            const prog = compileGlProgram(gl, s.id, s.vert, s.frag);
            if (!s.key.startsWith('shadow:')) bindProgramUbos(gl, prog.program, s.bindLightsUbo);
            this.programs.set(s.key, prog);
          }
          compiled++;
        } catch {
          failed++;
        }
      }
      return { compiled, cached, failed, cancelled: stale(), asyncSupported: false };
    }

    let compiled = 0;
    let failed = 0;
    const watched = new Set<string>();
    for (const s of specs) {
      if (stale()) break;
      if (this.programs.has(s.key)) continue;
      if (this.pending.has(s.key)) {
        watched.add(s.key);
        continue;
      }
      try {
        const pending = beginGlProgramCompile(gl, s.id, s.vert, s.frag, true);
        this.pending.set(s.key, { pending, bindLightsUbo: s.bindLightsUbo });
        watched.add(s.key);
      } catch {
        failed++;
      }
    }
    while (watched.size > 0) {
      if (stale()) {
        for (const key of watched) {
          const item = this.pending.get(key);
          if (item) {
            this.pending.delete(key);
            abandonPendingGlProgram(gl, item.pending);
          }
        }
        return { compiled, cached, failed, cancelled: true, asyncSupported: true };
      }
      for (const key of watched) {
        if (this.programs.has(key)) {
          watched.delete(key);
          continue;
        }
        const item = this.pending.get(key);
        if (!item) {
          watched.delete(key);
          continue;
        }
        if (!isGlProgramComplete(gl, item.pending, parallel)) continue;
        this.pending.delete(key);
        watched.delete(key);
        try {
          const prog = completeGlProgram(gl, item.pending);
          if (!key.startsWith('shadow:')) bindProgramUbos(gl, prog.program, item.bindLightsUbo);
          this.programs.set(key, prog);
          compiled++;
        } catch {
          failed++;
        }
      }
      if (watched.size > 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return { compiled, cached, failed, cancelled: stale(), asyncSupported: true };
  }

  public clearWithoutDelete(): void {
    this.pending.clear();
    this.programs.clear();
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      for (const item of this.pending.values()) abandonPendingGlProgram(gl, item.pending);
      for (const prog of this.programs.values()) gl.deleteProgram(prog.program);
    }
    this.pending.clear();
    this.programs.clear();
  }

  private finalizePending(gl: WebGL2RenderingContext, key: string): CompiledGlProgram | null {
    const item = this.pending.get(key);
    if (!item) return null;
    this.pending.delete(key);
    const prog = completeGlProgram(gl, item.pending);
    if (!key.startsWith('shadow:')) bindProgramUbos(gl, prog.program, item.bindLightsUbo);
    this.programs.set(key, prog);
    return prog;
  }
}
