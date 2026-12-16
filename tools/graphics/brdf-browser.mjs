import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { BRDF_CASES, dirFromAngles, gpuSamples } from './brdf-model.ts';
import { glslDirectBrdf, wgslDirectBrdf } from './brdf-source.ts';
import { readFragments } from './fragment-readback.mjs';

function buildGlslHarness() {
  const lines = [
    'float evalBrdfCase(int idx, int slot) {',
    '  bool swapDir = slot >= 3;',
    '  int ch = slot % 3;',
    '  vec3 N = vec3(0.0, 1.0, 0.0);',
    '  vec3 V = vec3(0.0, 1.0, 0.0);',
    '  vec3 L = vec3(0.0, 1.0, 0.0);',
    '  vec3 base = vec3(0.0);',
    '  float metal = 0.0;',
    '  float rough = 0.5;',
  ];
  for (const [i, tc] of BRDF_CASES.entries()) {
    const V = dirFromAngles(tc.thetaV, tc.phiV);
    const L = dirFromAngles(tc.thetaL, tc.phiL);
    const cond = i === 0 ? `if (idx == ${i})` : `else if (idx == ${i})`;
    lines.push(
      `  ${cond} { V = vec3(${V[0]}, ${V[1]}, ${V[2]}); L = vec3(${L[0]}, ${L[1]}, ${L[2]}); base = vec3(${tc.base[0]}, ${tc.base[1]}, ${tc.base[2]}); metal = ${tc.metallic.toFixed(6)}; rough = ${tc.roughness.toFixed(6)}; }`,
    );
  }
  lines.push(
    '  if (swapDir) { vec3 tmp = V; V = L; L = tmp; }',
    '  vec3 F0 = mix(vec3(0.04), base, metal);',
    // Divide by N.L to read back pure BRDF f(V, L) in sr^-1 under unit radiance = (1,1,1).
    '  vec3 lo = evaluateDirectPbr(N, V, L, vec3(1.0), base, metal, rough, F0) / max(dot(N, L), 1e-6);',
    '  return ch == 0 ? lo.r : (ch == 1 ? lo.g : lo.b);',
    '}',
  );
  return lines.join('\n');
}

function buildWgslHarness() {
  const lines = [
    'fn evalBrdfCase(idx:i32, slot:i32)->f32 {',
    '  let swapDir = slot >= 3;',
    '  let ch = slot % 3;',
    '  let n = vec3f(0.0, 1.0, 0.0);',
    '  var v = vec3f(0.0, 1.0, 0.0);',
    '  var l = vec3f(0.0, 1.0, 0.0);',
    '  var base = vec3f(0.0);',
    '  var metal = 0.0;',
    '  var rough = 0.5;',
  ];
  for (const [i, tc] of BRDF_CASES.entries()) {
    const V = dirFromAngles(tc.thetaV, tc.phiV);
    const L = dirFromAngles(tc.thetaL, tc.phiL);
    const cond = i === 0 ? `if (idx == ${i})` : `else if (idx == ${i})`;
    lines.push(
      `  ${cond} { v = vec3f(${V[0]}, ${V[1]}, ${V[2]}); l = vec3f(${L[0]}, ${L[1]}, ${L[2]}); base = vec3f(${tc.base[0]}, ${tc.base[1]}, ${tc.base[2]}); metal = ${tc.metallic.toFixed(6)}; rough = ${tc.roughness.toFixed(6)}; }`,
    );
  }
  lines.push(
    '  if (swapDir) { let tmp = v; v = l; l = tmp; }',
    '  let f0 = mix(vec3f(0.04), base, metal);',
    '  let lo = brdf(n, v, l, base, metal, rough, vec3f(1.0), f0) / max(dot(n, l), 1e-6);',
    '  return select(select(lo.z, lo.y, ch == 1), lo.x, ch == 0);',
    '}',
  );
  return lines.join('\n');
}

export async function capture() {
  return readFragments(gpuSamples().pairs, 'brdf-rgb', {
    webgl2: () => ({
      snippet: glslDirectBrdf(PBR_FRAGMENT_SHADER) + '\n' + buildGlslHarness(),
      expression: 'evalBrdfCase(int(p.x + 0.5), int(p.y + 0.5))',
    }),
    webgpu: () => ({
      snippet: wgslDirectBrdf(WGSL_PBR_SHADER) + '\n' + buildWgslHarness(),
      expression: 'evalBrdfCase(i32(p.x + 0.5), i32(p.y + 0.5))',
    }),
  });
}
