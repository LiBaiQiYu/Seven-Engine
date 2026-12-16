import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { samples } from './fresnel-model.ts';
import { glslFresnel, wgslFresnel } from './fresnel-source.ts';
import { readFragments } from './fragment-readback.mjs';

export async function capture() {
  return readFragments(samples().pairs, 'schlick-F', {
    webgl2: () => ({
      snippet: glslFresnel(PBR_FRAGMENT_SHADER),
      expression: 'fresnelSchlick(p.y,vec3(p.x)).r',
    }),
    webgpu: () => ({
      snippet: wgslFresnel(WGSL_PBR_SHADER),
      expression: 'fresnelSchlick(p.y,vec3f(p.x)).r',
    }),
  });
}
