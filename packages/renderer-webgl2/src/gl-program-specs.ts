import {
  BLOOM_BLUR_FRAGMENT_SHADER,
  BLOOM_DOWNSAMPLE_FRAGMENT_SHADER,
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
import {
  FEATHER_FRAGMENT_SHADER,
  FEATHER_SHADOW_VERTEX_SHADER,
  FEATHER_VERTEX_SHADER,
} from './feather-shader';
import { GRASS_FRAGMENT_SHADER, GRASS_VERTEX_SHADER } from './grass-shader';
import { HIZ_COPY_FRAGMENT_SHADER, HIZ_DOWNSAMPLE_FRAGMENT_SHADER } from './gl-hiz-pyramid';
import { MOTION_BLUR_FRAGMENT_SHADER } from './gl-motion-blur-shaders';
import {
  GTAO_BLUR_FRAGMENT_SHADER,
  GTAO_COMPOSITE_FRAGMENT_SHADER,
  GTAO_FRAGMENT_SHADER,
} from './gtao-shaders';
import {
  INSTANCED_MESH_VERTEX_SHADER,
  INSTANCED_SHADOW_VERTEX_SHADER,
} from './instanced-mesh-shader';
import { BILLBOARD_FX_FRAGMENT_SHADER, BILLBOARD_FX_VERTEX_SHADER } from './particle-fx-shader';
import {
  POSTPROCESS_FRAGMENT_SHADER,
  POSTPROCESS_VERTEX_SHADER,
  SHADOW_DEPTH_FRAGMENT_SHADER,
  SHADOW_DEPTH_VERTEX_SHADER,
  SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
} from './postprocess-shaders';
import { DEPTH_PREPASS_FRAGMENT_SHADER, REFRACTION_FRAGMENT_SHADER } from './refraction-shader';
import { RIBBON_FRAGMENT_SHADER, RIBBON_VERTEX_SHADER } from './ribbon-shader';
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

/** Property names exposed by `GlBuiltInResources` for lazily compiled built-in programs. */
export type GlBuiltInProgramKey =
  | 'unlitProgram'
  | 'litProgram'
  | 'pbrProgram'
  | 'instancedPbrProgram'
  | 'instancedShadowProgram'
  | 'terrainSplatProgram'
  | 'featherProgram'
  | 'featherShadowProgram'
  | 'depthPrePassProgram'
  | 'refractionProgram'
  | 'waterProgram'
  | 'underwaterProgram'
  | 'distortionProgram'
  | 'distortionResolveProgram'
  | 'shadowProgram'
  | 'skyProgram'
  | 'billboardProgram'
  | 'ribbonProgram'
  | 'debugLineProgram'
  | 'bloomExtractProgram'
  | 'bloomDownsampleProgram'
  | 'bloomBlurProgram'
  | 'postProcessProgram'
  | 'fxaaProgram'
  | 'motionBlurProgram'
  | 'hiZCopyProgram'
  | 'hiZDownsampleProgram'
  | 'ssrTraceProgram'
  | 'ssrBlurProgram'
  | 'ssrTemporalProgram'
  | 'ssrCompositeProgram'
  | 'volDepthHalfProgram'
  | 'volRaymarchProgram'
  | 'volBlurProgram'
  | 'volCompositeProgram'
  | 'decalProgram'
  | 'taaResolveProgram'
  | 'dofBokehProgram'
  | 'grassProgram'
  | 'gtaoProgram'
  | 'gtaoBlurProgram'
  | 'gtaoCompositeProgram';

export interface GlBuiltInProgramSpec {
  readonly id: string;
  readonly vertexSource: string;
  readonly fragmentSource: string;
  /** Bind the shared 32-light + extensions std140 UBO block before linking. */
  readonly lightsUbo: boolean;
  /** Bind the shared per-frame `SceneBlock` std140 UBO block before linking (ADR-0147). */
  readonly sceneUbo: boolean;
}

function spec(
  id: string,
  vertexSource: string,
  fragmentSource: string,
  lightsUbo = false,
  sceneUbo = false,
): GlBuiltInProgramSpec {
  return { id, vertexSource, fragmentSource, lightsUbo, sceneUbo };
}

/**
 * Complete built-in WebGL2 shader table. Programs are compiled on first use (or all at once by
 * `prewarmPipelines`), which keeps `initialize()` free of unused Full-pipeline shader compiles
 * and lets `KHR_parallel_shader_compile` compile them concurrently (ADR-0126).
 */
export const GL_BUILT_IN_PROGRAM_SPECS: Readonly<
  Record<GlBuiltInProgramKey, GlBuiltInProgramSpec>
> = {
  unlitProgram: spec('ure.unlit', SHARED_VERTEX_SHADER, UNLIT_FRAGMENT_SHADER, false, true),
  litProgram: spec('ure.lit-basic', SHARED_VERTEX_SHADER, LIT_BASIC_FRAGMENT_SHADER, false, true),
  pbrProgram: spec('ure.pbr', SHARED_VERTEX_SHADER, PBR_FRAGMENT_SHADER, true, true),
  instancedPbrProgram: spec(
    'ure.pbr-instanced',
    INSTANCED_MESH_VERTEX_SHADER,
    PBR_FRAGMENT_SHADER,
    true,
    true,
  ),
  instancedShadowProgram: spec(
    'ure.shadow-instanced',
    INSTANCED_SHADOW_VERTEX_SHADER,
    SHADOW_DEPTH_FRAGMENT_SHADER,
  ),
  terrainSplatProgram: spec(
    'ure.terrain-splat',
    SHARED_VERTEX_SHADER,
    TERRAIN_SPLAT_FRAGMENT_SHADER,
    true,
    true,
  ),
  featherProgram: spec('ure.feather', FEATHER_VERTEX_SHADER, FEATHER_FRAGMENT_SHADER, true, true),
  featherShadowProgram: spec(
    'ure.feather-shadow',
    FEATHER_SHADOW_VERTEX_SHADER,
    SHADOW_DEPTH_FRAGMENT_SHADER,
  ),
  depthPrePassProgram: spec(
    'ure.depth-prepass',
    SHARED_VERTEX_SHADER,
    DEPTH_PREPASS_FRAGMENT_SHADER,
    false,
    true,
  ),
  refractionProgram: spec(
    'ure.refraction',
    SHARED_VERTEX_SHADER,
    REFRACTION_FRAGMENT_SHADER,
    false,
    true,
  ),
  waterProgram: spec('ure.water', WATER_VERTEX_SHADER, WATER_FRAGMENT_SHADER, true),
  underwaterProgram: spec(
    'ure.underwater-post',
    POSTPROCESS_VERTEX_SHADER,
    UNDERWATER_POST_FRAGMENT_SHADER,
  ),
  distortionProgram: spec(
    'ure.distortion',
    SHARED_VERTEX_SHADER,
    DISTORTION_FRAGMENT_SHADER,
    false,
    true,
  ),
  distortionResolveProgram: spec(
    'ure.distortion-resolve',
    POSTPROCESS_VERTEX_SHADER,
    DISTORTION_RESOLVE_FRAGMENT_SHADER,
  ),
  shadowProgram: spec('ure.shadow-depth', SHADOW_DEPTH_VERTEX_SHADER, SHADOW_DEPTH_FRAGMENT_SHADER),
  skyProgram: spec('ure.sky', SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER),
  billboardProgram: spec(
    'ure.billboard-instanced',
    BILLBOARD_FX_VERTEX_SHADER,
    BILLBOARD_FX_FRAGMENT_SHADER,
  ),
  ribbonProgram: spec('ure.ribbon-hdr', RIBBON_VERTEX_SHADER, RIBBON_FRAGMENT_SHADER),
  debugLineProgram: spec('ure.debug-lines', DEBUG_LINE_VERTEX_SHADER, DEBUG_LINE_FRAGMENT_SHADER),
  bloomExtractProgram: spec(
    'ure.bloom-extract',
    POSTPROCESS_VERTEX_SHADER,
    BLOOM_EXTRACT_FRAGMENT_SHADER,
  ),
  bloomDownsampleProgram: spec(
    'ure.bloom-downsample',
    POSTPROCESS_VERTEX_SHADER,
    BLOOM_DOWNSAMPLE_FRAGMENT_SHADER,
  ),
  bloomBlurProgram: spec('ure.bloom-blur', POSTPROCESS_VERTEX_SHADER, BLOOM_BLUR_FRAGMENT_SHADER),
  postProcessProgram: spec(
    'ure.postprocess',
    POSTPROCESS_VERTEX_SHADER,
    POSTPROCESS_FRAGMENT_SHADER,
  ),
  fxaaProgram: spec('ure.fxaa', POSTPROCESS_VERTEX_SHADER, FXAA_FRAGMENT_SHADER),
  motionBlurProgram: spec(
    'ure.motion-blur',
    POSTPROCESS_VERTEX_SHADER,
    MOTION_BLUR_FRAGMENT_SHADER,
  ),
  hiZCopyProgram: spec('ure.hiz-copy', POSTPROCESS_VERTEX_SHADER, HIZ_COPY_FRAGMENT_SHADER),
  hiZDownsampleProgram: spec(
    'ure.hiz-downsample',
    POSTPROCESS_VERTEX_SHADER,
    HIZ_DOWNSAMPLE_FRAGMENT_SHADER,
  ),
  ssrTraceProgram: spec('ure.ssr-trace', POSTPROCESS_VERTEX_SHADER, SSR_TRACE_FRAGMENT_SHADER),
  ssrBlurProgram: spec('ure.ssr-blur', POSTPROCESS_VERTEX_SHADER, SSR_BLUR_FRAGMENT_SHADER),
  ssrTemporalProgram: spec(
    'ure.ssr-temporal',
    POSTPROCESS_VERTEX_SHADER,
    SSR_TEMPORAL_FRAGMENT_SHADER,
  ),
  ssrCompositeProgram: spec(
    'ure.ssr-composite',
    POSTPROCESS_VERTEX_SHADER,
    SSR_COMPOSITE_FRAGMENT_SHADER,
  ),
  volDepthHalfProgram: spec(
    'ure.vol-depth-half',
    POSTPROCESS_VERTEX_SHADER,
    VOLUMETRIC_DEPTH_HALF_FRAGMENT_SHADER,
  ),
  volRaymarchProgram: spec(
    'ure.vol-raymarch',
    POSTPROCESS_VERTEX_SHADER,
    VOLUMETRIC_RAYMARCH_FRAGMENT_SHADER,
  ),
  volBlurProgram: spec('ure.vol-blur', POSTPROCESS_VERTEX_SHADER, VOLUMETRIC_BLUR_FRAGMENT_SHADER),
  volCompositeProgram: spec(
    'ure.vol-composite',
    POSTPROCESS_VERTEX_SHADER,
    VOLUMETRIC_COMPOSITE_FRAGMENT_SHADER,
  ),
  decalProgram: spec('ure.decal', DECAL_VERTEX_SHADER, DECAL_FRAGMENT_SHADER),
  taaResolveProgram: spec(
    'ure.taa-resolve',
    POSTPROCESS_VERTEX_SHADER,
    TAA_RESOLVE_FRAGMENT_SHADER,
  ),
  dofBokehProgram: spec('ure.dof-bokeh', POSTPROCESS_VERTEX_SHADER, DOF_BOKEH_FRAGMENT_SHADER),
  grassProgram: spec('ure.grass-instanced', GRASS_VERTEX_SHADER, GRASS_FRAGMENT_SHADER),
  gtaoProgram: spec('ure.gtao', POSTPROCESS_VERTEX_SHADER, GTAO_FRAGMENT_SHADER),
  gtaoBlurProgram: spec('ure.gtao-blur', POSTPROCESS_VERTEX_SHADER, GTAO_BLUR_FRAGMENT_SHADER),
  gtaoCompositeProgram: spec(
    'ure.gtao-composite',
    POSTPROCESS_VERTEX_SHADER,
    GTAO_COMPOSITE_FRAGMENT_SHADER,
  ),
};
