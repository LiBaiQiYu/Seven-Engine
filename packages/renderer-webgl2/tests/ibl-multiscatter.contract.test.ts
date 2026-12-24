import { describe, expect, it } from 'vitest';
import { CORE_PBR_FRAGMENT_SHADER } from '../src/core-shaders';
import { FEATHER_FRAGMENT_SHADER } from '../src/feather-fragment-shader';
import { PBR_FRAGMENT_SHADER } from '../src/pbr-shader';

describe('WebGL2 IBL multi-scatter & dominant direction contracts', () => {
  it('uses Fdez-Aguera Fss*Favg against irradiance and specular dominant direction in all GLSL shaders', () => {
    const shaders = [
      ['pbr', PBR_FRAGMENT_SHADER],
      ['core', CORE_PBR_FRAGMENT_SHADER],
      ['feather', FEATHER_FRAGMENT_SHADER],
    ] as const;
    for (const [name, src] of shaders) {
      expect(src, `${name} must not use Ess*Favg`).not.toMatch(/Ess\s*\*\s*Favg/);
      expect(src, `${name} must use Fss*Favg`).toMatch(/Fss\s*\*\s*Favg/);
      expect(src, `${name} must apply multiIrr * FmsEms`).toMatch(/multiIrr\s*\*\s*FmsEms/);
      expect(src, `${name} must use specularDominantDir`).toContain('specularDominantDir(');
    }
  });
});
