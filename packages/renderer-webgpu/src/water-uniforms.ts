import {
  toneMappingModeToInt,
  waterDebugViewToInt,
  type DrawPrimitiveCommand,
  type PostProcessUnderwaterInput,
  type WaterMaterialParams,
} from '@ure/renderer-core';
import { InverseVP, put, color } from './uniform-helpers';
export class WaterUniforms {
  private readonly inverse = new InverseVP();
  private readonly data = new Float32Array(288);
  public pack(
    cmd: DrawPrimitiveCommand,
    w: WaterMaterialParams,
    copy: boolean,
    depth: boolean,
    normal: boolean,
    field: boolean,
    hasShadow = false,
    flow = false,
  ) {
    const {
      camera,
      environment: { sky, sun, ambient, postProcess: post },
    } = cmd;
    const d = this.data,
      eye = camera.worldPosition,
      l = sun.direction;
    d.set(camera.viewProjectionMatrix.elements);
    d.set(cmd.modelMatrix.elements, 16);
    d.set(camera.viewMatrix.elements, 32);
    this.inverse.write(d, 48, camera);
    d.set(w.gerstnerWaves, 64);
    d.set(w.gerstnerParams, 80); // params[0].w is unused by wave evaluation.
    d[83] = cmd.material.ssrIntensity;
    d[87] = w.horizonFade ?? 0;
    d[91] = Math.max(0.0001, w.unitsPerMeter ?? 1);
    d[95] = w.submergedLightScatter;
    put(d, 96, eye.x, eye.y, eye.z, w.time);
    put(d, 100, l.x, l.y, l.z, sun.intensity);
    color(d, 104, sun.color, cmd.material.normalScale);
    color(d, 108, ambient.skyColor, ambient.intensity);
    color(d, 112, sky.zenithColor, w.shoreWaveDamping);
    color(d, 116, sky.horizonColor, w.foamNoiseScale);
    put(
      d,
      120,
      sky.cloudCoverage ?? 0.48,
      sky.cloudDensity ?? 0.95,
      (sky.cloudTime ?? 0) * (sky.cloudSpeed ?? 0.45),
      Number(sky.cloudsEnabled),
    );
    const mode = toneMappingModeToInt(post.toneMapping);
    put(
      d,
      124,
      cmd.applyOutputEncoding ? mode : -1,
      post.exposure,
      post.gamma,
      w.chromaticDispersion,
    );
    put(
      d,
      128,
      camera.near,
      camera.far,
      Number(Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4),
      cmd.sceneColorPyramidMaxMip ?? 0,
    );
    put(d, 132, Number(copy), Number(depth), Number(normal), Number(field));
    color(d, 136, w.shallowColor, w.ior);
    color(d, 140, w.deepColor, w.fresnelF0);
    color(d, 144, w.foamColor, w.fresnelPower);
    put(d, 148, w.absorptionRgb[0], w.absorptionRgb[1], w.absorptionRgb[2], w.refractionStrength);
    put(
      d,
      152,
      w.normalDetailScaleA,
      w.normalDetailScaleB,
      w.normalDetailStrength,
      Number(w.waterfallMode),
    );
    d.set(w.normalScrollA, 156);
    d.set(w.normalScrollB, 158);
    put(d, 160, w.causticsScale, w.causticsIntensity, w.causticsSpeed, w.causticsDepthFade);
    put(d, 164, w.foamCrestThreshold, w.foamCrestIntensity, w.foamShoreWidth, w.foamShoreIntensity);
    const bounds = w.interactionBounds;
    put(d, 168, bounds[0], bounds[1], 1 / Math.max(1e-3, bounds[2]), 1 / Math.max(1e-3, bounds[3]));
    put(
      d,
      172,
      cmd.viewportPhysicalWidth ?? 1,
      cmd.viewportPhysicalHeight ?? 1,
      w.waterfallFlowSpeed,
      w.waterfallFoamIntensity,
    );
    const cfg = cmd.environment.shadows;
    const csm = hasShadow && cmd.csm && cmd.csm.cascadeCount > 1 ? cmd.csm : null;
    const cascades = hasShadow ? (csm?.cascadeCount ?? 1) : 0;
    d.fill(0, 192, 268);
    if (csm) {
      d.set(csm.matrices, 192);
      d.set(csm.splitDepths, 260);
      const ve = camera.viewMatrix.elements;
      put(d, 264, ve[2] ?? 0, ve[6] ?? 0, ve[10] ?? -1, ve[14] ?? 0);
    } else if (hasShadow && cmd.lightViewProjection) {
      d.set(cmd.lightViewProjection.elements, 192);
    }
    put(d, 256, cascades, cfg.bias, cfg.normalBias, cfg.pcfEnabled ? 1 : 0);
    put(
      d,
      268,
      csm ? csm.blendFraction : 0,
      w.reflectionIntensity,
      w.shoreEdgeDarken,
      Number(flow),
    );
    color(d, 272, w.reflectionTint, w.shoreDarkenWidth);
    put(
      d,
      276,
      w.flowStrength,
      Math.max(0.5, w.flowCyclePeriod),
      w.canopyReflectionOcclusion,
      w.bedReliefDepthScale,
    );
    color(d, 280, w.canopyColor, w.specularRoughness);
    put(d, 284, w.sunGlitterIntensity, w.turbidity, waterDebugViewToInt(w.debugView), 0);
    return d;
  }
}
export function packUnderwater(
  d: Float32Array,
  inverse: InverseVP,
  { camera, sun, config: c }: PostProcessUnderwaterInput,
) {
  const eye = camera.worldPosition,
    l = sun.direction;
  inverse.write(d, 24, camera);
  put(d, 40, eye.x, eye.y, eye.z, c.time);
  put(d, 44, l.x, l.y, l.z, c.sunShaftIntensity);
  color(d, 48, sun.color, c.submersion);
  color(d, 52, c.fogColor, c.fogDensity);
  color(d, 56, c.deepColor, c.waterLevel);
  put(d, 60, c.absorptionRgb[0], c.absorptionRgb[1], c.absorptionRgb[2], c.vignette);
  put(d, 64, c.causticsIntensity, c.causticsScale, c.causticsSpeed, c.distortionStrength);
}
