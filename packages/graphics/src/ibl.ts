import type { BakedHdrEnvironment } from '@ure/renderer-core/pipeline';
import type { SevenGraphics } from './session';

export { encodeHdr, parseHdr, type HdrImageData } from '@ure/assets';
export {
  type BakeHdrEnvironmentOptions,
  type BakedHdrEnvironment,
  type HdrEnvironmentSource,
  bakeHdrEnvironment,
  createCoastalHdr,
  createStudioHdr,
  createWhiteFurnaceHdr,
  evaluateIrradianceSh,
  generateBrdfLut,
} from '@ure/renderer-core/pipeline';
export {
  type AutoBakeHdrEnvironmentOptions,
  type AutoBakeHdrResult,
  bakeHdrEnvironmentAuto,
  bakeHdrEnvironmentWebGPU,
} from '@ure/renderer-webgpu';

/** Upload a baked HDR cubemap + BRDF LUT + L2 SH and bind it to a `SevenGraphics` instance. */
export function applyHdrEnvironment(
  gfx: SevenGraphics,
  baked: BakedHdrEnvironment,
  options?: { readonly intensity?: number | undefined; readonly rotation?: number | undefined },
): void {
  const envMap = gfx.uploadCubemap(baked.prefilteredCubemap);
  const brdfLut = gfx.uploadTexture(baked.brdfLut);
  gfx.environment.ambient.envMap = envMap;
  gfx.environment.ambient.brdfLut = brdfLut;
  gfx.environment.ambient.irradianceSh = baked.irradianceSh;
  gfx.environment.ambient.multiScatterEnabled = true;
  if (options?.intensity !== undefined) gfx.environment.ambient.iblIntensity = options.intensity;
  if (options?.rotation !== undefined) gfx.environment.ambient.envRotation = options.rotation;
}
