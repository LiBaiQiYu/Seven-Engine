// Extract only the production D term. Fail closed if the shader structure changes.
function unique(source: string, pattern: RegExp) {
  const matches = Array.from(source.matchAll(pattern));
  if (matches.length !== 1 || !matches[0])
    throw Error('Expected exactly one production GGX block, found ' + matches.length);
  return matches[0][0];
}

export function glslD(source: string) {
  const pi = unique(source, /const\s+float\s+PI\s*=\s*[^;]+;/g);
  const fn = unique(source, /float\s+distributionGGX\s*\([^()]*\)\s*\{[^{}]*\}/g);
  unique(source, /float\s+D\s*=\s*distributionGGX\(NdotH,\s*roughness\);/g);
  return pi + '\n' + fn;
}

export function wgslD(source: string) {
  const brdf = unique(source, /fn\s+brdf\s*\([^()]*\)\s*->\s*vec3f\s*\{[\s\S]*?\n\}/g);
  unique(brdf, /let\s+d\s*=\s*distributionGGX\(nh,\s*r\);/g);
  return unique(source, /fn\s+distributionGGX\s*\([^()]*\)\s*->\s*f32\s*\{[^{}]*\}/g);
}
