import type { GlBuiltInResources } from './gl-programs';
import { destroyGlCubemap, destroyGlTexture } from './gl-resources';
import { destroyGlTexture3D } from './gl-texture3d';

export function disposeBuiltInResources(gl: WebGL2RenderingContext, res: GlBuiltInResources): void {
  destroyGlTexture(gl, res.fallbackWhiteTex);
  destroyGlCubemap(gl, res.fallbackCubemap);
  destroyGlTexture3D(gl, res.fallbackTexture3D);
  if (res.fullscreenVao) gl.deleteVertexArray(res.fullscreenVao);
  if (res.disposeBuiltIns) {
    res.disposeBuiltIns(gl);
    return;
  }
  gl.deleteProgram(res.unlitProgram.program);
  gl.deleteProgram(res.litProgram.program);
  gl.deleteProgram(res.pbrProgram.program);
  gl.deleteProgram(res.instancedPbrProgram.program);
  gl.deleteProgram(res.instancedShadowProgram.program);
  gl.deleteProgram(res.terrainSplatProgram.program);
  gl.deleteProgram(res.featherProgram.program);
  gl.deleteProgram(res.featherShadowProgram.program);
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
  gl.deleteProgram(res.bloomDownsampleProgram.program);
  gl.deleteProgram(res.bloomBlurProgram.program);
  gl.deleteProgram(res.postProcessProgram.program);
  gl.deleteProgram(res.fxaaProgram.program);
  gl.deleteProgram(res.motionBlurProgram.program);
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
