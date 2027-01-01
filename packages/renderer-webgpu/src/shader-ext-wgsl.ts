import { SHADER_EXT_UNIFORM_FLOATS, type MaterialShaderExtension } from '@ure/renderer-core';
import type { GpuDeviceLike, GpuShaderModuleLike } from './gpu-types';

export const WGSL_EXT_VS_HEADER_MARKER = '/*__URE_EXT_VS_HEADER__*/';
export const WGSL_EXT_VS_HOOK_MARKER = '/*__URE_EXT_VS_HOOK__*/';
export const WGSL_EXT_FS_HEADER_MARKER = '/*__URE_EXT_FS_HEADER__*/';
export const WGSL_EXT_FS_HOOK_MARKER = '/*__URE_EXT_FS_HOOK__*/';
export const WGSL_EXT_UNLIT_FS_HOOK_MARKER = '/*__URE_EXT_UNLIT_FS_HOOK__*/';
export const WGSL_EXT_LENS_FS_HOOK_MARKER = '/*__URE_EXT_LENS_FS_HOOK__*/';

function hasAnyWgslChunk(ext: MaterialShaderExtension | null | undefined): boolean {
  const w = ext?.wgsl;
  return Boolean(
    w && (w.vertexHeader || w.vertexTransform || w.fragmentHeader || w.fragmentSurface),
  );
}

/** Patch `WGSL_PBR_SHADER` with a user material extension's WGSL hook snippets (ADR-0112, ADR-0149). */
export function patchWgslPbrShader(
  baseSource: string,
  ext: MaterialShaderExtension,
  lens = false,
): string {
  const w = ext.wgsl;
  let code = baseSource;
  code = code.replace(WGSL_EXT_VS_HEADER_MARKER, w?.vertexHeader ?? '');
  code = code.replace(
    WGSL_EXT_VS_HOOK_MARKER,
    w?.vertexTransform
      ? `let u_ext=u.ext;\nlet extUv=uv;\nvar extLocalPos=localPos;\nvar extLocalNormal=localNormal;\nvar extWorldPos=worldPos;\nlet extModel=model;\n${w.vertexTransform}\nextOut=ExtVert(extWorldPos,extLocalNormal);`
      : '',
  );
  code = code.replace(WGSL_EXT_FS_HEADER_MARKER, w?.fragmentHeader ?? '');
  code = code.replace(
    WGSL_EXT_FS_HOOK_MARKER,
    !lens && w?.fragmentSurface
      ? `let u_ext=u.ext;\nlet extWorldPos=input.world;\nlet extViewDir=normalize(view);\nlet extUv=hit.uv;\nlet extLocalY=input.localY;\nlet extVertexColor=input.tint;\nvar extAlbedo=base;\nvar extAlpha=alpha;\nvar extRoughness=rough;\nvar extMetallic=metal;\nvar extEmissive=emissive;\nvar extNormal=shadedNormal;\n${w.fragmentSurface}\nif(extAlpha<u.params.w){discard;}\nbase=extAlbedo;\nalpha=extAlpha;\nrough=clamp(extRoughness,0.04,1.0);\nmetal=clamp(extMetallic,0.0,1.0);\nemissive=extEmissive;\nshadedNormal=normalize(extNormal);`
      : '',
  );
  code = code.replace(
    WGSL_EXT_UNLIT_FS_HOOK_MARKER,
    !lens && w?.fragmentSurface
      ? `let u_ext=u.ext;\nlet extWorldPos=input.world;\nlet extViewDir=normalize(u.camera.xyz-input.world);\nlet extUv=hit.uv;\nlet extLocalY=input.localY;\nlet extVertexColor=input.tint;\nvar extAlbedo=unlitAlbedo;\nvar extAlpha=unlitAlpha;\nvar extRoughness=1.0;\nvar extMetallic=0.0;\nvar extEmissive=unlitEmissive;\nvar extNormal=n;\n${w.fragmentSurface}\nif(extAlpha<u.params.w){discard;}\nunlitAlbedo=extAlbedo;\nunlitAlpha=extAlpha;\nunlitEmissive=extEmissive;`
      : '',
  );
  code = code.replace(
    WGSL_EXT_LENS_FS_HOOK_MARKER,
    lens && w?.fragmentSurface
      ? `let u_ext=u.ext;\nvar extWorldPos=shadedWorld;\nlet extViewDir=normalize(u.camera.xyz-shadedWorld);\nlet extUv=input.uv;\nlet extLocalY=input.localY;\nlet extVertexColor=input.tint;\nlet extScreenUv=screen;\nlet extSceneDepth=bgLinear;\nlet extFragDepth=fragLinear;\nvar extAlbedo=effAlbedo;\nvar extAlpha=effAlpha;\nvar extRoughness=effRough;\nvar extMetallic=effMetal;\nvar extEmissive=effEmissive;\nvar extNormal=n;\nvar extTransmission=effTrans;\nvar extThickness=effThick;\n${w.fragmentSurface}\nif(extAlpha<=0.001){discard;}\nshadedWorld=extWorldPos;\neffAlbedo=extAlbedo;\neffAlpha=clamp(extAlpha,0.0,1.0);\neffRough=clamp(extRoughness,0.04,1.0);\neffMetal=clamp(extMetallic,0.0,1.0);\neffEmissive=extEmissive;\nn=normalize(extNormal);\neffTrans=clamp(extTransmission,0.0,1.0);\neffThick=clamp(extThickness,0.0,4.0);`
      : '',
  );
  return code;
}

/** Patch `WGSL_SHADOW_DEPTH_SHADER` with a user material extension's vertex hooks (ADR-0112). */
export function patchWgslShadowShader(baseSource: string, ext: MaterialShaderExtension): string {
  const w = ext.wgsl;
  let code = baseSource;
  code = code.replace(WGSL_EXT_VS_HEADER_MARKER, w?.vertexHeader ?? '');
  code = code.replace(
    WGSL_EXT_VS_HOOK_MARKER,
    w?.vertexTransform
      ? `let u_ext=shadowU.ext;\nlet extUv=uv;\nvar extLocalPos=localPos;\nvar extLocalNormal=vec3f(0.0,1.0,0.0);\nvar extWorldPos=worldPos;\nlet extModel=model;\n${w.vertexTransform}\nextOut=extWorldPos;`
      : '',
  );
  return code;
}

/** Resolve or cache a patched WGSL mesh shader module keyed by `ext.id` (namespaced for `lens`). */
export function resolveWgslMeshModule(
  device: GpuDeviceLike,
  defaultShader: GpuShaderModuleLike,
  cache: Map<string, GpuShaderModuleLike>,
  baseSource: string,
  ext: MaterialShaderExtension | null | undefined,
  lens = false,
): { module: GpuShaderModuleLike; extKey: string } {
  if (!ext || !hasAnyWgslChunk(ext)) return { module: defaultShader, extKey: '' };
  const cacheKey = lens ? `lens:${ext.id}` : ext.id;
  let mod = cache.get(cacheKey);
  if (!mod) {
    mod = device.createShaderModule({
      label: lens ? `ure.wgsl.lens.ext:${ext.id}` : `ure.wgsl.pbr.ext:${ext.id}`,
      code: patchWgslPbrShader(baseSource, ext, lens),
    });
    cache.set(cacheKey, mod);
  }
  return { module: mod, extKey: cacheKey };
}

/** Resolve or cache a patched WGSL shadow shader module keyed by `ext.id`. */
export function resolveWgslShadowModule(
  device: GpuDeviceLike,
  defaultShader: GpuShaderModuleLike,
  cache: Map<string, GpuShaderModuleLike>,
  baseSource: string,
  ext: MaterialShaderExtension | null | undefined,
): { module: GpuShaderModuleLike; extKey: string } {
  if (!ext || ext.affectsShadow === false || !ext.wgsl?.vertexTransform) {
    return { module: defaultShader, extKey: '' };
  }
  let mod = cache.get(ext.id);
  if (!mod) {
    mod = device.createShaderModule({
      label: `ure.wgsl.shadow.ext:${ext.id}`,
      code: patchWgslShadowShader(baseSource, ext),
    });
    cache.set(ext.id, mod);
  }
  return { module: mod, extKey: ext.id };
}

/** Copy up to 32 floats from `ext.uniforms` into `dst` at `offset` (zero-padding remainder). */
export function packShaderExtUniforms(
  dst: Float32Array,
  offset: number,
  ext: MaterialShaderExtension | null | undefined,
): void {
  const src = ext?.uniforms;
  const n = src ? Math.min(src.length, SHADER_EXT_UNIFORM_FLOATS) : 0;
  for (let i = 0; i < n; i++) dst[offset + i] = src?.[i] ?? 0;
  for (let i = n; i < SHADER_EXT_UNIFORM_FLOATS; i++) dst[offset + i] = 0;
}
