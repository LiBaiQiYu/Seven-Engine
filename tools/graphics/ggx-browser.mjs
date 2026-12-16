import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { samples } from './ggx-model.ts';
import { glslD, wgslD } from './ggx-source.ts';
import { readFragments } from './fragment-readback.mjs';

export async function capture() {
  return readFragments(samples().pairs, 'linear-D', {
    webgl2: () => ({ snippet: glslD(PBR_FRAGMENT_SHADER), expression: 'distributionGGX(p.y,p.x)' }),
    webgpu: () => ({ snippet: wgslD(WGSL_PBR_SHADER), expression: 'distributionGGX(p.y,p.x)' }),
  });
}
