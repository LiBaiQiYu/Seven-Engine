import { SKY_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { readFragments } from './fragment-readback.mjs';

function shader(source, pattern) {
  const matches = source.match(pattern);
  if (matches?.length !== 1) throw Error('Expected one production lattice hash');
  return { snippet: matches[0], expression: 'latticeHash(p)' };
}

export function capture() {
  const pairs = new Float32Array(256 * 256 * 2);
  for (let i = 0; i < pairs.length / 2; i++) {
    pairs[2 * i] = (i & 255) - 128;
    pairs[2 * i + 1] = (i >> 8) - 128;
  }
  return readFragments(pairs, 'lattice-hash', {
    webgl2: () => shader(SKY_FRAGMENT_SHADER, /float latticeHash\([^}]+\}/g),
    webgpu: () => shader(WGSL_PBR_SHADER, /fn latticeHash\([^}]+\}/g),
  });
}
