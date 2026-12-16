import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { samples } from './srgb-model.ts';
import { glslSrgb, legacyGlslSrgb, legacyWgslSrgb, wgslSrgb } from './srgb-source.ts';
import { readFragments } from './fragment-readback.mjs';

export async function capture(legacy = false) {
  return readFragments(samples().pairs, 'iec-srgb', {
    webgl2: () => ({
      snippet: legacy ? legacyGlslSrgb() : glslSrgb(PBR_FRAGMENT_SHADER),
      expression:
        '(p.y < 0.5 ? linearToSrgb(vec3(p.x)).r : (p.y < 1.5 ? srgbToLinear(vec3(p.x)).r : srgbToLinear(linearToSrgb(vec3(p.x))).r))',
    }),
    webgpu: () => ({
      snippet: legacy ? legacyWgslSrgb() : wgslSrgb(WGSL_PBR_SHADER),
      expression:
        'select(select(srgbToLinear(linearToSrgb(vec3f(p.x))).r, srgbToLinear(vec3f(p.x)).r, p.y < 1.5), linearToSrgb(vec3f(p.x)).r, p.y < 0.5)',
    }),
  });
}
