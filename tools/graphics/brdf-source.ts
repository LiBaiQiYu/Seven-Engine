// Extract full direct Cook-Torrance + Lambert BRDF from WebGL2 and WebGPU production shaders.
function extractBlock(source: string, startPattern: RegExp, label: string) {
  const match = startPattern.exec(source);
  if (!match) throw Error('Missing production block: ' + label);
  const start = match.index;
  let depth = 0;
  let opened = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') {
      depth++;
      opened = true;
    } else if (ch === '}') {
      depth--;
      if (opened && depth === 0) return source.slice(start, i + 1);
    }
  }
  throw Error('Unterminated production block: ' + label);
}

export function glslDirectBrdf(source: string) {
  const piLine = source.match(/const\s+float\s+PI\s*=\s*[^;]+;/);
  if (!piLine) throw Error('Missing GLSL PI constant');
  return [
    piLine[0],
    extractBlock(source, /float\s+distributionGGX\(/, 'GLSL distributionGGX'),
    extractBlock(source, /float\s+visibilitySmithGGX\(/, 'GLSL visibilitySmithGGX'),
    extractBlock(source, /vec3\s+fresnelSchlick\(/, 'GLSL fresnelSchlick'),
    extractBlock(source, /vec3\s+evaluateDirectPbr\(/, 'GLSL evaluateDirectPbr'),
  ].join('\n');
}

export function wgslDirectBrdf(source: string) {
  return [
    extractBlock(source, /fn\s+visibilitySmithGGX\(/, 'WGSL visibilitySmithGGX'),
    extractBlock(source, /fn\s+distributionGGX\(/, 'WGSL distributionGGX'),
    extractBlock(source, /fn\s+fresnelSchlick\(/, 'WGSL fresnelSchlick'),
    extractBlock(source, /fn\s+brdf\(/, 'WGSL brdf'),
  ].join('\n');
}
