// Extract production depth linearization functions from WebGL2 and WebGPU shaders.
// Fail closed if either backend removes or duplicates the named production implementation.
function unique(source: string, pattern: RegExp, label: string) {
  const matches = Array.from(source.matchAll(pattern));
  if (matches.length !== 1 || !matches[0]) {
    throw Error(`Expected exactly one production ${label}, found ${matches.length}`);
  }
  return matches[0][0];
}

export function glslLinearDepth(source: string) {
  return unique(
    source,
    /float\s+linearizeSceneDepth\s*\([^()]*\)\s*\{[\s\S]*?\n\}/g,
    'GLSL linearizeSceneDepth',
  );
}

export function wgslLinearDepth(source: string) {
  return unique(
    source,
    /fn\s+linearDepth\s*\([^()]*\)\s*->\s*f32\s*\{[\s\S]*?\n\}/g,
    'WGSL linearDepth',
  );
}
