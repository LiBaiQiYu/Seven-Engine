import type { MaterialShaderExtension } from '@ure/renderer-core/material';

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
          'vec4 extVertexColor = v_instanceColor;',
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
          'vec4 extVertexColor = v_instanceColor;',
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

/** Patch `REFRACTION_FRAGMENT_SHADER` with optical surface extension hooks (ADR-0149). */
export function patchGlslRefractionFragmentShader(
  baseSource: string,
  ext: MaterialShaderExtension,
): string {
  const g = ext.glsl;
  let code = baseSource.replace(GLSL_EXT_FS_HEADER_MARKER, g?.fragmentHeader ?? '');
  code = code.replace(
    GLSL_EXT_FS_HOOK_MARKER,
    g?.fragmentSurface
      ? [
          'vec3 extWorldPos = shadedWorldPos;',
          'vec3 extViewDir = normalize(u_cameraPos - shadedWorldPos);',
          'vec2 extUv = v_uv;',
          'float extLocalY = v_localY;',
          'vec4 extVertexColor = v_instanceColor;',
          'vec2 extScreenUv = screenUV;',
          'float extSceneDepth = bgLinear;',
          'float extFragDepth = fragLinear;',
          'vec3 extAlbedo = albedo;',
          'float extAlpha = effAlpha;',
          'float extRoughness = effRoughness;',
          'float extMetallic = effMetallic;',
          'vec3 extEmissive = emissive;',
          'vec3 extNormal = N;',
          'float extTransmission = effTransmission;',
          'float extThickness = effThickness;',
          g.fragmentSurface,
          'if (extAlpha <= 0.001) discard;',
          'shadedWorldPos = extWorldPos;',
          'albedo = extAlbedo;',
          'effAlpha = clamp(extAlpha, 0.0, 1.0);',
          'effRoughness = clamp(extRoughness, 0.04, 1.0);',
          'effMetallic = clamp(extMetallic, 0.0, 1.0);',
          'emissive = extEmissive;',
          'N = normalize(extNormal);',
          'effTransmission = clamp(extTransmission, 0.0, 1.0);',
          'effThickness = clamp(extThickness, 0.0, 4.0);',
        ].join('\n')
      : '',
  );
  return code;
}
