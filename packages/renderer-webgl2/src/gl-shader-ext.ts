import type { BackendPrewarmPlan } from '@ure/renderer-core/contract';
import type { MaterialShaderExtension } from '@ure/renderer-core/material';
import { isFeatherMaterial } from '@ure/renderer-core/experimental';
import { bindLightsUboBlock } from './gl-lights-ubo';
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

export const GLSL_EXT_VS_HEADER_MARKER = '/*__URE_EXT_VS_HEADER__*/';
export const GLSL_EXT_VS_HOOK_MARKER = '/*__URE_EXT_VS_HOOK__*/';
export const GLSL_EXT_FS_HEADER_MARKER = '/*__URE_EXT_FS_HEADER__*/';
export const GLSL_EXT_FS_HOOK_MARKER = '/*__URE_EXT_FS_HOOK__*/';

/** Return whether an extension defines any GLSL vertex or fragment snippet. */
export function hasGlslExtensionChunks(ext: MaterialShaderExtension | null | undefined): boolean {
  const g = ext?.glsl;
  return Boolean(
    g && (g.vertexHeader || g.vertexTransform || g.fragmentHeader || g.fragmentSurface),
  );
}

/** Patch `SHARED_VERTEX_SHADER` with a user material extension's GLSL vertex hooks (ADR-0112). */
export function patchGlslVertexShader(baseSource: string, ext: MaterialShaderExtension): string {
  const g = ext.glsl;
  let code = baseSource.replace(GLSL_EXT_VS_HEADER_MARKER, g?.vertexHeader ?? '');
  code = code.replace(
    GLSL_EXT_VS_HOOK_MARKER,
    g?.vertexTransform
      ? [
          'vec2 extUv = a_texcoord * u_uvScale + u_uvOffset;',
          'vec3 extLocalPos = localPos.xyz;',
          'vec3 extLocalNormal = localNorm;',
          'vec3 extWorldPos = worldPos.xyz;',
          'mat4 extModel = u_model;',
          g.vertexTransform,
          'localPos.xyz = extLocalPos;',
          'localNorm = extLocalNormal;',
          'worldPos.xyz = extWorldPos;',
        ].join('\n')
      : '',
  );
  return code;
}

/** Patch `INSTANCED_MESH_VERTEX_SHADER` with a user extension's GLSL vertex hooks (ADR-0112). */
export function patchGlslInstancedVertexShader(
  baseSource: string,
  ext: MaterialShaderExtension,
): string {
  const g = ext.glsl;
  let code = baseSource.replace(GLSL_EXT_VS_HEADER_MARKER, g?.vertexHeader ?? '');
  code = code.replace(
    GLSL_EXT_VS_HOOK_MARKER,
    g?.vertexTransform
      ? [
          'vec2 extUv = a_texcoord * u_uvScale + u_uvOffset;',
          'vec3 extLocalPos = localPos.xyz;',
          'vec3 extLocalNormal = localNorm;',
          'vec3 extWorldPos = worldPos.xyz;',
          'mat4 extModel = instModel;',
          g.vertexTransform,
          'localPos.xyz = extLocalPos;',
          'localNorm = extLocalNormal;',
          'worldPos.xyz = extWorldPos;',
        ].join('\n')
      : '',
  );
  return code;
}

/** Patch `SHADOW_DEPTH_VERTEX_SHADER` with a user extension's GLSL vertex hooks (ADR-0112). */
export function patchGlslShadowVertexShader(
  baseSource: string,
  ext: MaterialShaderExtension,
): string {
  const g = ext.glsl;
  let code = baseSource.replace(GLSL_EXT_VS_HEADER_MARKER, g?.vertexHeader ?? '');
  code = code.replace(
    GLSL_EXT_VS_HOOK_MARKER,
    g?.vertexTransform
      ? [
          'vec2 extUv = a_texcoord * u_uvScale + u_uvOffset;',
          'vec3 extLocalPos = localPos.xyz;',
          'vec3 extLocalNormal = vec3(0.0, 1.0, 0.0);',
          'vec3 extWorldPos = worldPos.xyz;',
          'mat4 extModel = u_model;',
          g.vertexTransform,
          'localPos.xyz = extLocalPos;',
          'worldPos.xyz = extWorldPos;',
        ].join('\n')
      : '',
  );
  return code;
}

/** Patch `PBR_FRAGMENT_SHADER` with a user extension's GLSL surface hooks (ADR-0112). */
export function patchGlslFragmentShader(baseSource: string, ext: MaterialShaderExtension): string {
  const g = ext.glsl;
  let code = baseSource.replace(GLSL_EXT_FS_HEADER_MARKER, g?.fragmentHeader ?? '');
  code = code.replace(
    GLSL_EXT_FS_HOOK_MARKER,
    g?.fragmentSurface
      ? [
          'vec3 extWorldPos = v_worldPos;',
          'vec3 extViewDir = V;',
          'vec2 extUv = uv;',
          'float extLocalY = v_localY;',
          'vec3 extAlbedo = albedo.rgb;',
          'float extAlpha = albedo.a;',
          'float extRoughness = roughness;',
          'float extMetallic = metallic;',
          'vec3 extNormal = N;',
          g.fragmentSurface,
          'if (extAlpha < u_alphaCutoff) discard;',
          'albedo = vec4(extAlbedo, extAlpha);',
          'roughness = clamp(extRoughness, 0.04, 1.0);',
          'metallic = clamp(extMetallic, 0.0, 1.0);',
          'N = normalize(extNormal);',
          'F0 = mix(vec3(mix(0.04, 0.075, wetMask)), albedo.rgb, metallic);',
        ].join('\n')
      : '',
  );
  return code;
}

/** Patch `UNLIT_FRAGMENT_SHADER` with a user extension's GLSL surface hooks (ADR-0112). */
export function patchGlslUnlitFragmentShader(
  baseSource: string,
  ext: MaterialShaderExtension,
): string {
  const g = ext.glsl;
  let code = baseSource.replace(GLSL_EXT_FS_HEADER_MARKER, g?.fragmentHeader ?? '');
  code = code.replace(
    GLSL_EXT_FS_HOOK_MARKER,
    g?.fragmentSurface
      ? [
          'vec3 extWorldPos = v_worldPos;',
          'vec3 extViewDir = normalize(u_cameraPos - v_worldPos);',
          'vec2 extUv = v_uv;',
          'float extLocalY = v_localY;',
          'vec3 extAlbedo = color.rgb;',
          'float extAlpha = color.a;',
          'float extRoughness = 1.0;',
          'float extMetallic = 0.0;',
          'vec3 extNormal = normalize(v_worldNormal);',
          g.fragmentSurface,
          'if (u_alphaCutoff > 0.0 && extAlpha < u_alphaCutoff) discard;',
          'color = vec4(extAlbedo, extAlpha);',
        ].join('\n')
      : '',
  );
  return code;
}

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
    if (kind === 'pbr') bindLightsUboBlock(gl, prog.program);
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
    if (kind === 'pbr') bindLightsUboBlock(gl, prog.program);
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
      if (s.bindLightsUbo) bindLightsUboBlock(gl, prog.program);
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
            if (s.bindLightsUbo) bindLightsUboBlock(gl, prog.program);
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
          if (item.bindLightsUbo) bindLightsUboBlock(gl, prog.program);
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
    if (item.bindLightsUbo) bindLightsUboBlock(gl, prog.program);
    this.programs.set(key, prog);
    return prog;
  }
}
