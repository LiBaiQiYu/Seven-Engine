import { BILLBOARD_INSTANCED_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { CAMERA_SPECS, gpuSamples } from './projection-model.ts';
import { glslLinearDepth, wgslLinearDepth } from './projection-source.ts';
import { readFragments } from './fragment-readback.mjs';

function buildGlslHarness() {
  const lines = [
    glslLinearDepth(BILLBOARD_INSTANCED_FRAGMENT_SHADER),
    'float evalDepthCase(int cIdx, float zBuf) {',
    '  vec2 nf = vec2(0.1, 200.0);',
    '  int isOrtho = 0;',
  ];
  for (const [i, spec] of CAMERA_SPECS.entries()) {
    const cond = i === 0 ? `if (cIdx == ${i})` : `else if (cIdx == ${i})`;
    lines.push(
      `  ${cond} { nf = vec2(${spec.near.toFixed(6)}, ${spec.far.toFixed(6)}); isOrtho = ${spec.isOrtho ? 1 : 0}; }`,
    );
  }
  lines.push('  return linearizeSceneDepth(zBuf, nf, isOrtho);', '}');
  return lines.join('\n');
}

function buildWgslHarness() {
  const lines = [
    wgslLinearDepth(WGSL_PBR_SHADER),
    'fn evalDepthCase(cIdx: i32, zBuf: f32) -> f32 {',
    '  var cam = vec3f(0.1, 200.0, 0.0);',
  ];
  for (const [i, spec] of CAMERA_SPECS.entries()) {
    const cond = i === 0 ? `if (cIdx == ${i})` : `else if (cIdx == ${i})`;
    lines.push(
      `  ${cond} { cam = vec3f(${spec.near.toFixed(6)}, ${spec.far.toFixed(6)}, ${spec.isOrtho ? '1.0' : '0.0'}); }`,
    );
  }
  lines.push('  return linearDepth(zBuf, cam);', '}');
  return lines.join('\n');
}

export async function capture() {
  return readFragments(gpuSamples().pairs, 'linear-view-depth', {
    webgl2: () => ({
      snippet: buildGlslHarness(),
      expression: 'evalDepthCase(int(p.x + 0.5), p.y)',
    }),
    webgpu: () => ({
      snippet: buildWgslHarness(),
      expression: 'evalDepthCase(i32(p.x + 0.5), p.y)',
    }),
  });
}
