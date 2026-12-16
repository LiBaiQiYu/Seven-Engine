// Extract production Smith visibility function from WebGL2 and WebGPU shaders.
function unique(source: string, pattern: RegExp, label: string) {
  const matches = Array.from(source.matchAll(pattern));
  if (matches.length !== 1 || !matches[0]) {
    throw Error(`Expected exactly one production ${label}, found ${matches.length}`);
  }
  return matches[0][0];
}

export function glslSmithVisibility(source: string) {
  const fn = unique(
    source,
    /float\s+visibilitySmithGGX\s*\([^()]*\)\s*\{[^{}]*\}/g,
    'GLSL visibilitySmithGGX',
  );
  unique(
    source,
    /float\s+vis\s*=\s*visibilitySmithGGX\(NdotV,\s*NdotL,\s*roughness\);/g,
    'GLSL visibilitySmithGGX call',
  );
  return fn;
}

export function wgslSmithVisibility(source: string) {
  const brdf = unique(source, /fn\s+brdf\s*\([^()]*\)\s*->\s*vec3f\s*\{[\s\S]*?\n\}/g, 'WGSL brdf');
  unique(
    brdf,
    /let\s+vis\s*=\s*visibilitySmithGGX\(nv,\s*nl,\s*r\);/g,
    'WGSL visibilitySmithGGX call',
  );
  return unique(
    source,
    /fn\s+visibilitySmithGGX\s*\([^()]*\)\s*->\s*f32\s*\{[^{}]*\}/g,
    'WGSL visibilitySmithGGX',
  );
}

// Legacy pre-fix separable Schlick-GGX extractors for capturing the historical counterexample.
export function glslLegacyVisibility(source: string) {
  const g1 = unique(
    source,
    /float\s+geometrySchlickGGX\s*\([^()]*\)\s*\{[^{}]*\}/g,
    'legacy GLSL geometrySchlickGGX',
  );
  const g2 = unique(
    source,
    /float\s+geometrySmith\s*\([^()]*\)\s*\{[^{}]*\}/g,
    'legacy GLSL geometrySmith',
  );
  return `${g1}\n${g2}\nfloat visibilitySmithGGX(float NdotV, float NdotL, float roughness) {\n  return geometrySmith(NdotV, NdotL, roughness) / max(4.0 * NdotV * NdotL, 0.001);\n}`;
}

export function wgslLegacyVisibility(source: string) {
  const g1 = unique(
    source,
    /fn\s+geometry\s*\([^()]*\)\s*->\s*f32\s*\{[^{}]*\}/g,
    'legacy WGSL geometry',
  );
  return `${g1}\nfn visibilitySmithGGX(nv:f32,nl:f32,r:f32)->f32{\n  let k=(r+1.0)*(r+1.0)/8.0;\n  return geometry(nv,k)*geometry(nl,k)/max(4.0*nv*nl,0.001);\n}`;
}
