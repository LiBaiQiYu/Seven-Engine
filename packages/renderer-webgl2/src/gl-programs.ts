import {
  BLOOM_BLUR_FRAGMENT_SHADER,
  BLOOM_EXTRACT_FRAGMENT_SHADER,
  DEBUG_LINE_FRAGMENT_SHADER,
  DEBUG_LINE_VERTEX_SHADER,
  FXAA_FRAGMENT_SHADER,
} from './advanced-shaders';
import { DECAL_FRAGMENT_SHADER, DECAL_VERTEX_SHADER } from './decal-shader';
import {
  DISTORTION_FRAGMENT_SHADER,
  DISTORTION_RESOLVE_FRAGMENT_SHADER,
} from './distortion-shader';
import { HIZ_COPY_FRAGMENT_SHADER, HIZ_DOWNSAMPLE_FRAGMENT_SHADER } from './gl-hiz-pyramid';
import { GRASS_FRAGMENT_SHADER, GRASS_VERTEX_SHADER } from './grass-shader';
import {
  GTAO_BLUR_FRAGMENT_SHADER,
  GTAO_COMPOSITE_FRAGMENT_SHADER,
  GTAO_FRAGMENT_SHADER,
} from './gtao-shaders';
import { bindLightsUboBlock } from './gl-lights-ubo';
import {
  type GlCubemapRecord,
  type GlTextureRecord,
  createFallbackGlCubemap,
  createGlTexture,
  destroyGlCubemap,
  destroyGlTexture,
} from './gl-resources';
import { type CompiledGlProgram, compileGlProgram } from './gl-utils';
import {
  INSTANCED_MESH_VERTEX_SHADER,
  INSTANCED_SHADOW_VERTEX_SHADER,
} from './instanced-mesh-shader';
import { BILLBOARD_FX_FRAGMENT_SHADER, BILLBOARD_FX_VERTEX_SHADER } from './particle-fx-shader';
import { RIBBON_FRAGMENT_SHADER, RIBBON_VERTEX_SHADER } from './ribbon-shader';
import {
  POSTPROCESS_FRAGMENT_SHADER,
  POSTPROCESS_VERTEX_SHADER,
  SHADOW_DEPTH_FRAGMENT_SHADER,
  SHADOW_DEPTH_VERTEX_SHADER,
  SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
} from './postprocess-shaders';
import { DEPTH_PREPASS_FRAGMENT_SHADER, REFRACTION_FRAGMENT_SHADER } from './refraction-shader';
import {
  LIT_BASIC_FRAGMENT_SHADER,
  PBR_FRAGMENT_SHADER,
  SHARED_VERTEX_SHADER,
  UNLIT_FRAGMENT_SHADER,
} from './shaders';
import {
  SSR_BLUR_FRAGMENT_SHADER,
  SSR_COMPOSITE_FRAGMENT_SHADER,
  SSR_TEMPORAL_FRAGMENT_SHADER,
} from './ssr-resolve-shaders';
import { SSR_TRACE_FRAGMENT_SHADER } from './ssr-trace-shader';
import { DOF_BOKEH_FRAGMENT_SHADER, TAA_RESOLVE_FRAGMENT_SHADER } from './taa-dof-shaders';
import { TERRAIN_SPLAT_FRAGMENT_SHADER } from './terrain-splat-shader';
import { UNDERWATER_POST_FRAGMENT_SHADER } from './underwater-shader';
import {
  VOLUMETRIC_BLUR_FRAGMENT_SHADER,
  VOLUMETRIC_COMPOSITE_FRAGMENT_SHADER,
  VOLUMETRIC_DEPTH_HALF_FRAGMENT_SHADER,
  VOLUMETRIC_RAYMARCH_FRAGMENT_SHADER,
} from './volumetric-shaders';
import { WATER_FRAGMENT_SHADER } from './water-shader';
import { WATER_VERTEX_SHADER } from './water-vertex-shader';

/**
 * Owns compiled built-in WebGL2 shader programs, empty fullscreen triangle VAO,
 * and 1x1 fallback white texture for clean creation, context-restore, and disposal.
 */
export interface GlBuiltInResources {
  readonly unlitProgram: CompiledGlProgram;
  readonly litProgram: CompiledGlProgram;
  readonly pbrProgram: CompiledGlProgram;
  readonly instancedPbrProgram: CompiledGlProgram;
  readonly instancedShadowProgram: CompiledGlProgram;
  readonly terrainSplatProgram: CompiledGlProgram;
  readonly depthPrePassProgram: CompiledGlProgram;
  readonly refractionProgram: CompiledGlProgram;
  readonly waterProgram: CompiledGlProgram;
  readonly underwaterProgram: CompiledGlProgram;
  readonly distortionProgram: CompiledGlProgram;
  readonly distortionResolveProgram: CompiledGlProgram;
  readonly shadowProgram: CompiledGlProgram;
  readonly skyProgram: CompiledGlProgram;
  readonly billboardProgram: CompiledGlProgram;
  readonly ribbonProgram: CompiledGlProgram;
  readonly debugLineProgram: CompiledGlProgram;
  readonly bloomExtractProgram: CompiledGlProgram;
  readonly bloomBlurProgram: CompiledGlProgram;
  readonly postProcessProgram: CompiledGlProgram;
  readonly fxaaProgram: CompiledGlProgram;
  readonly hiZCopyProgram: CompiledGlProgram;
  readonly hiZDownsampleProgram: CompiledGlProgram;
  readonly ssrTraceProgram: CompiledGlProgram;
  readonly ssrBlurProgram: CompiledGlProgram;
  readonly ssrTemporalProgram: CompiledGlProgram;
  readonly ssrCompositeProgram: CompiledGlProgram;
  readonly volDepthHalfProgram: CompiledGlProgram;
  readonly volRaymarchProgram: CompiledGlProgram;
  readonly volBlurProgram: CompiledGlProgram;
  readonly volCompositeProgram: CompiledGlProgram;
  readonly decalProgram: CompiledGlProgram;
  readonly taaResolveProgram: CompiledGlProgram;
  readonly dofBokehProgram: CompiledGlProgram;
  readonly grassProgram: CompiledGlProgram;
  readonly gtaoProgram: CompiledGlProgram;
  readonly gtaoBlurProgram: CompiledGlProgram;
  readonly gtaoCompositeProgram: CompiledGlProgram;
  readonly fullscreenVao: WebGLVertexArrayObject | null;
  readonly fallbackWhiteTex: GlTextureRecord;
  readonly fallbackCubemap: GlCubemapRecord;
}

export function createBuiltInResources(gl: WebGL2RenderingContext): GlBuiltInResources {
  const unlitProgram = compileGlProgram(
    gl,
    'ure.unlit',
    SHARED_VERTEX_SHADER,
    UNLIT_FRAGMENT_SHADER,
  );
  const litProgram = compileGlProgram(
    gl,
    'ure.lit-basic',
    SHARED_VERTEX_SHADER,
    LIT_BASIC_FRAGMENT_SHADER,
  );
  const pbrProgram = compileGlProgram(gl, 'ure.pbr', SHARED_VERTEX_SHADER, PBR_FRAGMENT_SHADER);
  const instancedPbrProgram = compileGlProgram(
    gl,
    'ure.pbr-instanced',
    INSTANCED_MESH_VERTEX_SHADER,
    PBR_FRAGMENT_SHADER,
  );
  const instancedShadowProgram = compileGlProgram(
    gl,
    'ure.shadow-instanced',
    INSTANCED_SHADOW_VERTEX_SHADER,
    SHADOW_DEPTH_FRAGMENT_SHADER,
  );
  const terrainSplatProgram = compileGlProgram(
    gl,
    'ure.terrain-splat',
    SHARED_VERTEX_SHADER,
    TERRAIN_SPLAT_FRAGMENT_SHADER,
  );
  bindLightsUboBlock(gl, pbrProgram.program);
  bindLightsUboBlock(gl, instancedPbrProgram.program);
  bindLightsUboBlock(gl, terrainSplatProgram.program);
  const depthPrePassProgram = compileGlProgram(
    gl,
    'ure.depth-prepass',
    SHARED_VERTEX_SHADER,
    DEPTH_PREPASS_FRAGMENT_SHADER,
  );
  const refractionProgram = compileGlProgram(
    gl,
    'ure.refraction',
    SHARED_VERTEX_SHADER,
    REFRACTION_FRAGMENT_SHADER,
  );
  const waterProgram = compileGlProgram(
    gl,
    'ure.water',
    WATER_VERTEX_SHADER,
    WATER_FRAGMENT_SHADER,
  );
  const underwaterProgram = compileGlProgram(
    gl,
    'ure.underwater-post',
    POSTPROCESS_VERTEX_SHADER,
    UNDERWATER_POST_FRAGMENT_SHADER,
  );
  const distortionProgram = compileGlProgram(
    gl,
    'ure.distortion',
    SHARED_VERTEX_SHADER,
    DISTORTION_FRAGMENT_SHADER,
  );
  const distortionResolveProgram = compileGlProgram(
    gl,
    'ure.distortion-resolve',
    POSTPROCESS_VERTEX_SHADER,
    DISTORTION_RESOLVE_FRAGMENT_SHADER,
  );
  const shadowProgram = compileGlProgram(
    gl,
    'ure.shadow-depth',
    SHADOW_DEPTH_VERTEX_SHADER,
    SHADOW_DEPTH_FRAGMENT_SHADER,
  );
  const skyProgram = compileGlProgram(gl, 'ure.sky', SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER);
  const billboardProgram = compileGlProgram(
    gl,
    'ure.billboard-instanced',
    BILLBOARD_FX_VERTEX_SHADER,
    BILLBOARD_FX_FRAGMENT_SHADER,
  );
  const ribbonProgram = compileGlProgram(
    gl,
    'ure.ribbon-hdr',
    RIBBON_VERTEX_SHADER,
    RIBBON_FRAGMENT_SHADER,
  );
  const debugLineProgram = compileGlProgram(
    gl,
    'ure.debug-lines',
    DEBUG_LINE_VERTEX_SHADER,
    DEBUG_LINE_FRAGMENT_SHADER,
  );
  const bloomExtractProgram = compileGlProgram(
    gl,
    'ure.bloom-extract',
    POSTPROCESS_VERTEX_SHADER,
    BLOOM_EXTRACT_FRAGMENT_SHADER,
  );
  const bloomBlurProgram = compileGlProgram(
    gl,
    'ure.bloom-blur',
    POSTPROCESS_VERTEX_SHADER,
    BLOOM_BLUR_FRAGMENT_SHADER,
  );
  const postProcessProgram = compileGlProgram(
    gl,
    'ure.postprocess',
    POSTPROCESS_VERTEX_SHADER,
    POSTPROCESS_FRAGMENT_SHADER,
  );
  const fxaaProgram = compileGlProgram(
    gl,
    'ure.fxaa',
    POSTPROCESS_VERTEX_SHADER,
    FXAA_FRAGMENT_SHADER,
  );
  const hiZCopyProgram = compileGlProgram(
    gl,
    'ure.hiz-copy',
    POSTPROCESS_VERTEX_SHADER,
    HIZ_COPY_FRAGMENT_SHADER,
  );
  const hiZDownsampleProgram = compileGlProgram(
    gl,
    'ure.hiz-downsample',
    POSTPROCESS_VERTEX_SHADER,
    HIZ_DOWNSAMPLE_FRAGMENT_SHADER,
  );
  const ssrTraceProgram = compileGlProgram(
    gl,
    'ure.ssr-trace',
    POSTPROCESS_VERTEX_SHADER,
    SSR_TRACE_FRAGMENT_SHADER,
  );
  const ssrBlurProgram = compileGlProgram(
    gl,
    'ure.ssr-blur',
    POSTPROCESS_VERTEX_SHADER,
    SSR_BLUR_FRAGMENT_SHADER,
  );
  const ssrTemporalProgram = compileGlProgram(
    gl,
    'ure.ssr-temporal',
    POSTPROCESS_VERTEX_SHADER,
    SSR_TEMPORAL_FRAGMENT_SHADER,
  );
  const ssrCompositeProgram = compileGlProgram(
    gl,
    'ure.ssr-composite',
    POSTPROCESS_VERTEX_SHADER,
    SSR_COMPOSITE_FRAGMENT_SHADER,
  );
  const volDepthHalfProgram = compileGlProgram(
    gl,
    'ure.vol-depth-half',
    POSTPROCESS_VERTEX_SHADER,
    VOLUMETRIC_DEPTH_HALF_FRAGMENT_SHADER,
  );
  const volRaymarchProgram = compileGlProgram(
    gl,
    'ure.vol-raymarch',
    POSTPROCESS_VERTEX_SHADER,
    VOLUMETRIC_RAYMARCH_FRAGMENT_SHADER,
  );
  const volBlurProgram = compileGlProgram(
    gl,
    'ure.vol-blur',
    POSTPROCESS_VERTEX_SHADER,
    VOLUMETRIC_BLUR_FRAGMENT_SHADER,
  );
  const volCompositeProgram = compileGlProgram(
    gl,
    'ure.vol-composite',
    POSTPROCESS_VERTEX_SHADER,
    VOLUMETRIC_COMPOSITE_FRAGMENT_SHADER,
  );
  const decalProgram = compileGlProgram(
    gl,
    'ure.decal',
    DECAL_VERTEX_SHADER,
    DECAL_FRAGMENT_SHADER,
  );
  const taaResolveProgram = compileGlProgram(
    gl,
    'ure.taa-resolve',
    POSTPROCESS_VERTEX_SHADER,
    TAA_RESOLVE_FRAGMENT_SHADER,
  );
  const dofBokehProgram = compileGlProgram(
    gl,
    'ure.dof-bokeh',
    POSTPROCESS_VERTEX_SHADER,
    DOF_BOKEH_FRAGMENT_SHADER,
  );
  const grassProgram = compileGlProgram(
    gl,
    'ure.grass-instanced',
    GRASS_VERTEX_SHADER,
    GRASS_FRAGMENT_SHADER,
  );
  const gtaoProgram = compileGlProgram(
    gl,
    'ure.gtao',
    POSTPROCESS_VERTEX_SHADER,
    GTAO_FRAGMENT_SHADER,
  );
  const gtaoBlurProgram = compileGlProgram(
    gl,
    'ure.gtao-blur',
    POSTPROCESS_VERTEX_SHADER,
    GTAO_BLUR_FRAGMENT_SHADER,
  );
  const gtaoCompositeProgram = compileGlProgram(
    gl,
    'ure.gtao-composite',
    POSTPROCESS_VERTEX_SHADER,
    GTAO_COMPOSITE_FRAGMENT_SHADER,
  );
  const fullscreenVao = gl.createVertexArray();
  const fallbackWhiteTex = createGlTexture(gl, {
    id: '__ure_fallback_white__',
    width: 1,
    height: 1,
    format: 'rgba8',
    minFilter: 'nearest',
    magFilter: 'nearest',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data: new Uint8Array([255, 255, 255, 255]),
  });

  return {
    unlitProgram,
    litProgram,
    pbrProgram,
    instancedPbrProgram,
    instancedShadowProgram,
    terrainSplatProgram,
    depthPrePassProgram,
    refractionProgram,
    waterProgram,
    underwaterProgram,
    distortionProgram,
    distortionResolveProgram,
    shadowProgram,
    skyProgram,
    billboardProgram,
    debugLineProgram,
    bloomExtractProgram,
    bloomBlurProgram,
    postProcessProgram,
    fxaaProgram,
    hiZCopyProgram,
    hiZDownsampleProgram,
    ssrTraceProgram,
    ssrBlurProgram,
    ssrTemporalProgram,
    ssrCompositeProgram,
    volDepthHalfProgram,
    volRaymarchProgram,
    volBlurProgram,
    volCompositeProgram,
    decalProgram,
    taaResolveProgram,
    dofBokehProgram,
    grassProgram,
    ribbonProgram,
    gtaoProgram,
    gtaoBlurProgram,
    gtaoCompositeProgram,
    fullscreenVao,
    fallbackWhiteTex,
    fallbackCubemap: createFallbackGlCubemap(gl),
  };
}

export function disposeBuiltInResources(gl: WebGL2RenderingContext, res: GlBuiltInResources): void {
  destroyGlTexture(gl, res.fallbackWhiteTex);
  destroyGlCubemap(gl, res.fallbackCubemap);
  if (res.fullscreenVao) gl.deleteVertexArray(res.fullscreenVao);
  gl.deleteProgram(res.unlitProgram.program);
  gl.deleteProgram(res.litProgram.program);
  gl.deleteProgram(res.pbrProgram.program);
  gl.deleteProgram(res.instancedPbrProgram.program);
  gl.deleteProgram(res.instancedShadowProgram.program);
  gl.deleteProgram(res.terrainSplatProgram.program);
  gl.deleteProgram(res.depthPrePassProgram.program);
  gl.deleteProgram(res.refractionProgram.program);
  gl.deleteProgram(res.waterProgram.program);
  gl.deleteProgram(res.underwaterProgram.program);
  gl.deleteProgram(res.distortionProgram.program);
  gl.deleteProgram(res.distortionResolveProgram.program);
  gl.deleteProgram(res.shadowProgram.program);
  gl.deleteProgram(res.skyProgram.program);
  gl.deleteProgram(res.billboardProgram.program);
  gl.deleteProgram(res.ribbonProgram.program);
  gl.deleteProgram(res.debugLineProgram.program);
  gl.deleteProgram(res.bloomExtractProgram.program);
  gl.deleteProgram(res.bloomBlurProgram.program);
  gl.deleteProgram(res.postProcessProgram.program);
  gl.deleteProgram(res.fxaaProgram.program);
  gl.deleteProgram(res.hiZCopyProgram.program);
  gl.deleteProgram(res.hiZDownsampleProgram.program);
  gl.deleteProgram(res.ssrTraceProgram.program);
  gl.deleteProgram(res.ssrBlurProgram.program);
  gl.deleteProgram(res.ssrTemporalProgram.program);
  gl.deleteProgram(res.ssrCompositeProgram.program);
  gl.deleteProgram(res.volDepthHalfProgram.program);
  gl.deleteProgram(res.volRaymarchProgram.program);
  gl.deleteProgram(res.volBlurProgram.program);
  gl.deleteProgram(res.volCompositeProgram.program);
  gl.deleteProgram(res.decalProgram.program);
  gl.deleteProgram(res.taaResolveProgram.program);
  gl.deleteProgram(res.dofBokehProgram.program);
  gl.deleteProgram(res.grassProgram.program);
  gl.deleteProgram(res.gtaoProgram.program);
  gl.deleteProgram(res.gtaoBlurProgram.program);
  gl.deleteProgram(res.gtaoCompositeProgram.program);
}
