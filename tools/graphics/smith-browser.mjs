import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { roughnessValues, samples, stride } from './smith-model.ts';
import {
  glslLegacyVisibility,
  glslSmithVisibility,
  wgslLegacyVisibility,
  wgslSmithVisibility,
} from './smith-source.ts';
import { readFragments } from './fragment-readback.mjs';

const rList = roughnessValues.map((r) => r.toFixed(2)).join(',');
const glslLookup = `float g003Roughness(){int idx=int(gl_FragCoord.y)*256+int(gl_FragCoord.x);int row=min(idx/${stride},${roughnessValues.length - 1});float arr[${roughnessValues.length}]=float[${roughnessValues.length}](${rList});return arr[row];}`;
const wgslLookup = `fn g003Roughness(pos:vec4f)->f32{let idx=u32(pos.y)*256u+u32(pos.x);let row=min(idx/${stride}u,${roughnessValues.length - 1}u);var arr=array<f32,${roughnessValues.length}>(${rList});return arr[row];}`;

export async function capture() {
  const legacy = new globalThis.URLSearchParams(globalThis.location.search).has('legacy');
  return readFragments(samples().pairs, 'smith-V', {
    webgl2: () => ({
      snippet:
        (legacy
          ? glslLegacyVisibility(PBR_FRAGMENT_SHADER)
          : glslSmithVisibility(PBR_FRAGMENT_SHADER)) +
        '\n' +
        glslLookup,
      expression: 'visibilitySmithGGX(p.x,p.y,g003Roughness())',
    }),
    webgpu: () => ({
      snippet:
        (legacy ? wgslLegacyVisibility(WGSL_PBR_SHADER) : wgslSmithVisibility(WGSL_PBR_SHADER)) +
        '\n' +
        wgslLookup,
      expression: 'visibilitySmithGGX(p.x,p.y,g003Roughness(pos))',
    }),
  });
}
