import { describe, expect, it } from 'vitest';
import {
  LIT_BASIC_FRAGMENT_SHADER,
  PBR_FRAGMENT_SHADER,
  UNLIT_FRAGMENT_SHADER,
} from '../src/shaders';

describe('WebGL2 alphaMap & useVertexAlpha shaders (ADR-0118)', () => {
  it('samples alphaMap.g and optional vertex alpha across unlit, lit-basic, and pbr', () => {
    expect(UNLIT_FRAGMENT_SHADER).toContain('uniform sampler2D u_alphaMap;');
    expect(UNLIT_FRAGMENT_SHADER).toContain(
      'if (u_hasAlphaMap == 1) color.a *= texture(u_alphaMap, v_uv).g;',
    );
    expect(UNLIT_FRAGMENT_SHADER).toContain(
      'if (u_useVertexAlpha == 1) color.a *= v_instanceColor.a;',
    );

    expect(LIT_BASIC_FRAGMENT_SHADER).toContain(
      'if (u_hasAlphaMap == 1) albedo.a *= texture(u_alphaMap, v_uv).g;',
    );
    expect(LIT_BASIC_FRAGMENT_SHADER).toContain(
      'if (u_useVertexAlpha == 1) albedo.a *= v_instanceColor.a;',
    );

    expect(PBR_FRAGMENT_SHADER).toContain('uniform sampler2D u_alphaMap;');
    expect(PBR_FRAGMENT_SHADER).toContain('texture(u_alphaMap, uv).g');
    // PBR already multiplies v_instanceColor into albedo; never double-multiply vertex alpha.
    expect(PBR_FRAGMENT_SHADER).not.toContain('u_useVertexAlpha');
  });
});
