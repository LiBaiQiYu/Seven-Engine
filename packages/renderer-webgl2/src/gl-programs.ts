import {
  BILLBOARD_INSTANCED_FRAGMENT_SHADER,
  BILLBOARD_INSTANCED_VERTEX_SHADER,
  BLOOM_BLUR_FRAGMENT_SHADER,
  BLOOM_EXTRACT_FRAGMENT_SHADER,
  DEBUG_LINE_FRAGMENT_SHADER,
  DEBUG_LINE_VERTEX_SHADER,
  FXAA_FRAGMENT_SHADER,
} from './advanced-shaders';
import { type GlTextureRecord, createGlTexture, destroyGlTexture } from './gl-resources';
import { type CompiledGlProgram, compileGlProgram } from './gl-utils';
import {
  POSTPROCESS_FRAGMENT_SHADER,
  POSTPROCESS_VERTEX_SHADER,
  SHADOW_DEPTH_FRAGMENT_SHADER,
  SHADOW_DEPTH_VERTEX_SHADER,
  SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
} from './postprocess-shaders';
import {
  LIT_BASIC_FRAGMENT_SHADER,
  PBR_FRAGMENT_SHADER,
  SHARED_VERTEX_SHADER,
  UNLIT_FRAGMENT_SHADER,
} from './shaders';

/**
 * Owns compiled built-in WebGL2 shader programs, empty fullscreen triangle VAO,
 * and 1x1 fallback white texture for clean creation, context-restore, and disposal.
 */
export interface GlBuiltInResources {
  readonly unlitProgram: CompiledGlProgram;
  readonly litProgram: CompiledGlProgram;
  readonly pbrProgram: CompiledGlProgram;
  readonly shadowProgram: CompiledGlProgram;
  readonly skyProgram: CompiledGlProgram;
  readonly billboardProgram: CompiledGlProgram;
  readonly debugLineProgram: CompiledGlProgram;
  readonly bloomExtractProgram: CompiledGlProgram;
  readonly bloomBlurProgram: CompiledGlProgram;
  readonly postProcessProgram: CompiledGlProgram;
  readonly fxaaProgram: CompiledGlProgram;
  readonly fullscreenVao: WebGLVertexArrayObject | null;
  readonly fallbackWhiteTex: GlTextureRecord;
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
    BILLBOARD_INSTANCED_VERTEX_SHADER,
    BILLBOARD_INSTANCED_FRAGMENT_SHADER,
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
    shadowProgram,
    skyProgram,
    billboardProgram,
    debugLineProgram,
    bloomExtractProgram,
    bloomBlurProgram,
    postProcessProgram,
    fxaaProgram,
    fullscreenVao,
    fallbackWhiteTex,
  };
}

export function disposeBuiltInResources(gl: WebGL2RenderingContext, res: GlBuiltInResources): void {
  destroyGlTexture(gl, res.fallbackWhiteTex);
  if (res.fullscreenVao) gl.deleteVertexArray(res.fullscreenVao);
  gl.deleteProgram(res.unlitProgram.program);
  gl.deleteProgram(res.litProgram.program);
  gl.deleteProgram(res.pbrProgram.program);
  gl.deleteProgram(res.shadowProgram.program);
  gl.deleteProgram(res.skyProgram.program);
  gl.deleteProgram(res.billboardProgram.program);
  gl.deleteProgram(res.debugLineProgram.program);
  gl.deleteProgram(res.bloomExtractProgram.program);
  gl.deleteProgram(res.bloomBlurProgram.program);
  gl.deleteProgram(res.postProcessProgram.program);
  gl.deleteProgram(res.fxaaProgram.program);
}
