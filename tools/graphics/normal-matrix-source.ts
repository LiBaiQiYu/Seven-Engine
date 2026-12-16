// Extract production instanced normal-matrix transform from WebGL2 and WebGPU shaders.
// Fail closed if either backend removes or duplicates the named production implementation.
function unique(source: string, pattern: RegExp, label: string) {
  const matches = Array.from(source.matchAll(pattern));
  if (matches.length !== 1 || !matches[0]) {
    throw Error(`Expected exactly one production ${label}, found ${matches.length}`);
  }
  return matches[0][0];
}

export function glslNormalMatrix(source: string) {
  const fn = unique(
    source,
    /mat3\s+normalMatrixFromMat3\s*\([^()]*\)\s*\{[^{}]*\}/g,
    'GLSL normalMatrixFromMat3',
  );
  unique(
    source,
    /vec3\s+wn\s*=\s*normalize\s*\(\s*normalMatrixFromMat3\s*\(\s*mat3\s*\(\s*instModel\s*\)\s*\)\s*\*\s*a_normal\s*\)\s*;/g,
    'GLSL normalMatrixFromMat3 call',
  );
  return fn;
}

export function wgslNormalMatrix(source: string) {
  const fn = unique(
    source,
    /fn\s+normalMatrixFromMat3\s*\([^()]*\)\s*->\s*mat3x3f\s*\{[\s\S]*?\n\}/g,
    'WGSL normalMatrixFromMat3',
  );
  unique(
    source,
    /let\s+n\s*=\s*normalize\s*\(\s*normalMatrixFromMat3\s*\(\s*m\s*\)\s*\*\s*normal\s*\)\s*;/g,
    'WGSL normalMatrixFromMat3 call',
  );
  return fn;
}

export function legacyGlslNormalMatrix() {
  return `
vec3 transformLegacyNormal(mat3 m3, vec3 a_normal) {
  vec3 scaleSq = vec3(dot(m3[0], m3[0]), dot(m3[1], m3[1]), dot(m3[2], m3[2]));
  return normalize(m3 * (a_normal / max(scaleSq, vec3(1e-6))));
}`;
}

export function legacyWgslNormalMatrix() {
  return `
fn transformLegacyNormal(m: mat3x3f, normal: vec3f) -> vec3f {
  let scaleSq = vec3f(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
  return normalize(m * (normal / max(scaleSq, vec3f(1e-6))));
}`;
}
