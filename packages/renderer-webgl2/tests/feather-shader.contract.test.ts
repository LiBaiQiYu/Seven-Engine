import { describe, expect, it } from 'vitest';
import { FEATHER_FRAGMENT_SHADER } from '../src/feather-fragment-shader';

describe('WebGL2 feather fragment shader contracts (ADR-0107)', () => {
  it('unifies fuzz lighting with structural colour, avoids double PI division on SH, and includes extra directional glints', () => {
    // Fuzz must share the vane structural colour / glint path rather than returning early with base-only flash.
    expect(FEATHER_FRAGMENT_SHADER).not.toContain('vec3 flashF =');
    expect(FEATHER_FRAGMENT_SHADER).not.toContain('* 0.0;');
    // SH irradiance baked by ibl-bake.ts is already pre-divided by PI.
    expect(FEATHER_FRAGMENT_SHADER).toContain(
      'vec3 ambientRadiance = (u_hasEnvMap == 1 && u_hasIrradianceSh == 1)\n    ? ambientIrr\n    : ambientIrr / PI;',
    );
    // Extra directional fill/rim lights must contribute iridescent glints.
    expect(FEATHER_FRAGMENT_SHADER).toContain('u_extraDirMeta.x');
    expect(FEATHER_FRAGMENT_SHADER).toContain('u_extraDirDirs[di]');
    expect(FEATHER_FRAGMENT_SHADER).toContain('u_extraDirColors[di]');
    expect(FEATHER_FRAGMENT_SHADER).toContain(
      'if (alphaAC < (fFuzz > 0.5 ? 0.03 : 0.02)) discard;',
    );
  });
});
