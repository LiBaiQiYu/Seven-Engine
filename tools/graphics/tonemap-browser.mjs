import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { samples } from './tonemap-model.ts';
import { glslTonemap, wgslTonemap } from './tonemap-source.ts';
import { readFragments } from './fragment-readback.mjs';

export async function capture() {
  return readFragments(samples().pairs, 'tonemapped-linear', {
    webgl2: () => ({
      snippet: glslTonemap(PBR_FRAGMENT_SHADER),
      expression: '(p.y < 3.5 ? toneMapReinhard(vec3(p.x)).r : toneMapAces(vec3(p.x)).r)',
    }),
    webgpu: () => ({
      snippet: wgslTonemap(WGSL_PBR_SHADER),
      expression: 'select(toneMapAces(vec3f(p.x)).r, toneMapReinhard(vec3f(p.x)).r, p.y < 3.5)',
    }),
  });
}
