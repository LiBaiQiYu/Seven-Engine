export const SHADER_EXT_VEC4_COUNT = 8;
export const SHADER_EXT_UNIFORM_FLOATS = SHADER_EXT_VEC4_COUNT * 4;

/**
 * Explicit shader hook snippets for a single shading language (GLSL ES 3.00 or WGSL).
 *
 * Vertex / Shadow hook variables:
 * - `extLocalPos` (`vec3` / `vec3f`), `extLocalNormal` (`vec3` / `vec3f`),
 *   `extWorldPos` (`vec3` / `vec3f`), `extUv` (`vec2` / `vec2f`), `u_ext[0..7]` (`vec4` / `vec4f`).
 *
 * Fragment hook variables:
 * - `extAlbedo` (`vec3` / `vec3f`), `extAlpha` (`float` / `f32`),
 *   `extRoughness` (`float` / `f32`), `extMetallic` (`float` / `f32`),
 *   `extEmissive` (`vec3` / `vec3f`), `extNormal` (`vec3` / `vec3f`),
 *   `extWorldPos` (`vec3` / `vec3f`), `extViewDir` (`vec3` / `vec3f`),
 *   `extUv` (`vec2` / `vec2f`), `extLocalY` (`float` / `f32`),
 *   `extVertexColor` (`vec4` / `vec4f`, defaults to `(1, 1, 1, 1)`), `u_ext[0..7]`.
 *
 * Additional optical refraction fragment hook variables (`isRefractive`, ADR-0149):
 * - `extTransmission` (`float` / `f32`, mutable `[0, 1]`),
 *   `extThickness` (`float` / `f32`, mutable `[0, 4]`),
 *   `extSceneDepth` (`float` / `f32`, read-only linearized background depth),
 *   `extFragDepth` (`float` / `f32`, read-only linearized proxy fragment depth),
 *   `extScreenUv` (`vec2` / `vec2f`, read-only normalized screen UV).
 */
export interface ShaderLanguageChunks {
  readonly vertexHeader?: string | undefined;
  readonly vertexTransform?: string | undefined;
  readonly fragmentHeader?: string | undefined;
  readonly fragmentSurface?: string | undefined;
}

/** Backend-agnostic custom material shader extension with fixed 8×vec4 uniforms (ADR-0112). */
export interface MaterialShaderExtension {
  /** Stable cache key identifying the compiled shader source (never change after creation). */
  readonly id: string;
  readonly glsl?: ShaderLanguageChunks | undefined;
  readonly wgsl?: ShaderLanguageChunks | undefined;
  /** Apply `vertexTransform` in directional/CSM shadow depth passes (default `true`). */
  readonly affectsShadow?: boolean | undefined;
  /** Mutable contiguous `32`-float uniform block (`8 × vec4`), uploaded without recompiling. */
  readonly uniforms: Float32Array;
}

export interface MaterialShaderExtensionOptions {
  readonly id: string;
  readonly glsl?: ShaderLanguageChunks | undefined;
  readonly wgsl?: ShaderLanguageChunks | undefined;
  readonly affectsShadow?: boolean | undefined;
  readonly uniforms?: ArrayLike<number> | undefined;
}

/** Create a validated `MaterialShaderExtension` with a 32-float `Float32Array` uniform buffer. */
export function createShaderExtension(
  options: MaterialShaderExtensionOptions,
): MaterialShaderExtension {
  const id = options.id.trim();
  if (!id) throw new Error('MaterialShaderExtension requires a non-empty id.');
  const uniforms = new Float32Array(SHADER_EXT_UNIFORM_FLOATS);
  if (options.uniforms) {
    const n = Math.min(options.uniforms.length, SHADER_EXT_UNIFORM_FLOATS);
    for (let i = 0; i < n; i++) uniforms[i] = options.uniforms[i] ?? 0;
  }
  return {
    id,
    glsl: options.glsl,
    wgsl: options.wgsl,
    affectsShadow: options.affectsShadow ?? true,
    uniforms,
  };
}

/** Clone an extension with an independent `uniforms` buffer while sharing its shader cache `id`. */
export function cloneShaderExtension(ext: MaterialShaderExtension): MaterialShaderExtension {
  const uniforms = new Float32Array(SHADER_EXT_UNIFORM_FLOATS);
  const n = Math.min(ext.uniforms.length, SHADER_EXT_UNIFORM_FLOATS);
  for (let i = 0; i < n; i++) uniforms[i] = ext.uniforms[i] ?? 0;
  return {
    id: ext.id,
    glsl: ext.glsl,
    wgsl: ext.wgsl,
    affectsShadow: ext.affectsShadow ?? true,
    uniforms,
  };
}
