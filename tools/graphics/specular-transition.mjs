import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { readFragments } from './fragment-readback.mjs';

// Isolate the production transition from screen derivatives. The moving spheres
// separately exercise the derivative estimate and final display encoding.
export async function checkTransition() {
  const pairs = [];
  const expected = [];
  for (const r of [0.04, 0.042, 0.1, 0.2, 0.31, 0.44, 0.5, 1]) {
    const a = r * r;
    const join = a / 2;
    const floors = [0, 1e-8, ...Array.from({ length: 101 }, (_, i) => i / 1000)];
    if (join < 0.1) floors.push(join - 1e-7, join, join + 1e-7);
    for (const f of floors) {
      pairs.push(r, f);
      expected.push(a >= 2 * f ? r : Math.sqrt(f + (a * a) / (4 * f)));
    }
  }
  function select(source) {
    const blocks = source.match(/(?:float|fn) filterDirectRoughness\([^}]+\}/g);
    if (blocks?.length !== 1) throw Error('Missing or ambiguous specular filter');
    return { snippet: blocks[0], expression: 'filterDirectRoughness(p.x,p.y)' };
  }
  const { results } = await readFragments(new Float32Array(pairs), 'direct-roughness', {
    webgl2: () => select(PBR_FRAGMENT_SHADER),
    webgpu: () => select(WGSL_PBR_SHADER),
  });
  return results.map(({ requested, actual, device, fallback, bits, error }) => {
    if (
      error ||
      requested !== actual ||
      fallback ||
      !device ||
      /unknown|software|swiftshader|llvmpipe|warp|basic render/i.test(device)
    )
      throw Error(error ?? 'Missing hardware: ' + device);
    const values = new Float32Array(Uint32Array.from(bits).buffer);
    let maxError = 0;
    for (const [i, target] of expected.entries()) {
      const diff = Math.abs(values[i] - target);
      if (!(diff < 1e-6))
        throw Error(actual + ' filter mismatch at ' + pairs.slice(2 * i, 2 * i + 2));
      maxError = Math.max(maxError, diff);
    }
    return { actual, device, count: values.length, maxError };
  });
}
