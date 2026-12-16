import { INSTANCED_MESH_VERTEX_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { NORMAL_CASES, TEST_FRAMES, gpuSamples } from './normal-matrix-model.ts';
import {
  glslNormalMatrix,
  legacyGlslNormalMatrix,
  legacyWgslNormalMatrix,
  wgslNormalMatrix,
} from './normal-matrix-source.ts';
import { readFragments } from './fragment-readback.mjs';

function buildGlslHarness(legacy) {
  const lines = [
    legacy ? legacyGlslNormalMatrix() : glslNormalMatrix(INSTANCED_MESH_VERTEX_SHADER),
    'float evalNormalCase(int cIdx, int slot) {',
    '  int fIdx = slot / 3;',
    '  int ch = slot % 3;',
    '  mat3 m = mat3(1.0);',
  ];
  for (const [i, tc] of NORMAL_CASES.entries()) {
    const cond = i === 0 ? `if (cIdx == ${i})` : `else if (cIdx == ${i})`;
    lines.push(`  ${cond} { m = mat3(${tc.m.map((v) => v.toFixed(9)).join(', ')}); }`);
  }
  lines.push('  vec3 n = vec3(0.0, 1.0, 0.0);');
  for (const [i, frame] of TEST_FRAMES.entries()) {
    const cond = i === 0 ? `if (fIdx == ${i})` : `else if (fIdx == ${i})`;
    lines.push(`  ${cond} { n = vec3(${frame.normal.map((v) => v.toFixed(9)).join(', ')}); }`);
  }
  lines.push(
    legacy
      ? '  vec3 wn = transformLegacyNormal(m, n);'
      : '  vec3 wn = normalize(normalMatrixFromMat3(m) * n);',
    '  return ch == 0 ? wn.x : (ch == 1 ? wn.y : wn.z);',
    '}',
  );
  return lines.join('\n');
}

function buildWgslHarness(legacy) {
  const lines = [
    legacy ? legacyWgslNormalMatrix() : wgslNormalMatrix(WGSL_PBR_SHADER),
    'fn evalNormalCase(cIdx: i32, slot: i32) -> f32 {',
    '  let fIdx = slot / 3;',
    '  let ch = slot % 3;',
    '  var m = mat3x3f(vec3f(1,0,0), vec3f(0,1,0), vec3f(0,0,1));',
  ];
  for (const [i, tc] of NORMAL_CASES.entries()) {
    const cond = i === 0 ? `if (cIdx == ${i})` : `else if (cIdx == ${i})`;
    const e = tc.m.map((v) => v.toFixed(9));
    lines.push(
      `  ${cond} { m = mat3x3f(vec3f(${e[0]},${e[1]},${e[2]}), vec3f(${e[3]},${e[4]},${e[5]}), vec3f(${e[6]},${e[7]},${e[8]})); }`,
    );
  }
  lines.push('  var n = vec3f(0.0, 1.0, 0.0);');
  for (const [i, frame] of TEST_FRAMES.entries()) {
    const cond = i === 0 ? `if (fIdx == ${i})` : `else if (fIdx == ${i})`;
    lines.push(`  ${cond} { n = vec3f(${frame.normal.map((v) => v.toFixed(9)).join(', ')}); }`);
  }
  lines.push(
    legacy
      ? '  let wn = transformLegacyNormal(m, n);'
      : '  let wn = normalize(normalMatrixFromMat3(m) * n);',
    '  if (ch == 0) { return wn.x; }',
    '  if (ch == 1) { return wn.y; }',
    '  return wn.z;',
    '}',
  );
  return lines.join('\n');
}

export async function capture(legacy = false) {
  return readFragments(gpuSamples().pairs, 'world-unit-normal', {
    webgl2: () => ({
      snippet: buildGlslHarness(legacy),
      expression: 'evalNormalCase(int(p.x + 0.5), int(p.y + 0.5))',
    }),
    webgpu: () => ({
      snippet: buildWgslHarness(legacy),
      expression: 'evalNormalCase(i32(p.x + 0.5), i32(p.y + 0.5))',
    }),
  });
}
