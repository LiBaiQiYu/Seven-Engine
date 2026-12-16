// Extract production Schlick Fresnel functions from WebGL2 and WebGPU shaders.
// Fail closed if either backend removes or duplicates the named production implementation.
function unique(source: string, pattern: RegExp, label: string) {
  const matches = Array.from(source.matchAll(pattern));
  if (matches.length !== 1 || !matches[0]) {
    throw Error(`Expected exactly one production ${label}, found ${matches.length}`);
  }
  return matches[0][0];
}

export function glslFresnel(source: string) {
  const fn = unique(
    source,
    /vec3\s+fresnelSchlick\s*\([^()]*\)\s*\{[^{}]*\}/g,
    'GLSL fresnelSchlick',
  );
  unique(source, /vec3\s+F\s*=\s*fresnelSchlick\(HdotV,\s*F0\);/g, 'GLSL fresnelSchlick call');
  return fn;
}

export function wgslFresnel(source: string) {
  const brdf = unique(source, /fn\s+brdf\s*\([^()]*\)\s*->\s*vec3f\s*\{[\s\S]*?\n\}/g, 'WGSL brdf');
  unique(brdf, /let\s+f\s*=\s*fresnelSchlick\([^;]+;/g, 'WGSL fresnelSchlick call in brdf');
  return unique(
    source,
    /fn\s+fresnelSchlick\s*\([^()]*\)\s*->\s*vec3f\s*\{[^{}]*\}/g,
    'WGSL fresnelSchlick',
  );
}
