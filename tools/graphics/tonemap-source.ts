// Extract production Reinhard & ACES tone mapping functions from WebGL2 and WebGPU shaders.
// Fail closed if either backend removes or duplicates the named production implementation.
function unique(source: string, pattern: RegExp, label: string) {
  const matches = Array.from(source.matchAll(pattern));
  if (matches.length !== 1 || !matches[0]) {
    throw Error(`Expected exactly one production ${label}, found ${matches.length}`);
  }
  return matches[0][0];
}

export function glslTonemap(source: string) {
  const reinhard = unique(
    source,
    /vec3\s+toneMapReinhard\s*\([^()]*\)\s*\{[^{}]*\}/g,
    'GLSL toneMapReinhard',
  );
  const aces = unique(source, /vec3\s+toneMapAces\s*\([^()]*\)\s*\{[^{}]*\}/g, 'GLSL toneMapAces');
  return `${reinhard}\n${aces}`;
}

export function wgslTonemap(source: string) {
  const reinhard = unique(
    source,
    /fn\s+toneMapReinhard\s*\([^()]*\)\s*->\s*vec3f\s*\{[^{}]*\}/g,
    'WGSL toneMapReinhard',
  );
  const aces = unique(
    source,
    /fn\s+toneMapAces\s*\([^()]*\)\s*->\s*vec3f\s*\{[^{}]*\}/g,
    'WGSL toneMapAces',
  );
  return `${reinhard}\n${aces}`;
}
