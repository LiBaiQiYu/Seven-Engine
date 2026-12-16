// Extract production Linear <-> sRGB functions from WebGL2 and WebGPU shaders.
// Fail closed if either backend removes or duplicates the named production implementation.
function unique(source: string, pattern: RegExp, label: string) {
  const matches = Array.from(source.matchAll(pattern));
  if (matches.length !== 1 || !matches[0]) {
    throw Error(`Expected exactly one production ${label}, found ${matches.length}`);
  }
  return matches[0][0];
}

export function glslSrgb(source: string) {
  const enc = unique(source, /vec3\s+linearToSrgb\s*\([^()]*\)\s*\{[^{}]*\}/g, 'GLSL linearToSrgb');
  const dec = unique(source, /vec3\s+srgbToLinear\s*\([^()]*\)\s*\{[^{}]*\}/g, 'GLSL srgbToLinear');
  unique(source, /return\s+linearToSrgb\s*\(\s*mapped\s*\)\s*;/g, 'GLSL linearToSrgb call');
  return `${enc}\n${dec}`;
}

export function wgslSrgb(source: string) {
  const enc = unique(
    source,
    /fn\s+linearToSrgb\s*\([^()]*\)\s*->\s*vec3f\s*\{[^{}]*\}/g,
    'WGSL linearToSrgb',
  );
  const dec = unique(
    source,
    /fn\s+srgbToLinear\s*\([^()]*\)\s*->\s*vec3f\s*\{[^{}]*\}/g,
    'WGSL srgbToLinear',
  );
  unique(source, /return\s+linearToSrgb\s*\(\s*x\s*\)\s*;/g, 'WGSL linearToSrgb call');
  return `${enc}\n${dec}`;
}

export function legacyGlslSrgb() {
  return `
vec3 linearToSrgb(vec3 c) {
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
vec3 srgbToLinear(vec3 s) {
  return pow(clamp(s, 0.0, 1.0), vec3(2.2));
}`;
}

export function legacyWgslSrgb() {
  return `
fn linearToSrgb(c: vec3f) -> vec3f {
  return pow(saturate(c), vec3f(1.0 / 2.2));
}
fn srgbToLinear(s: vec3f) -> vec3f {
  return pow(saturate(s), vec3f(2.2));
}`;
}
