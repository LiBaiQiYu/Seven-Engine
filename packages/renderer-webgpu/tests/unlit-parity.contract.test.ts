import { describe, expect, it } from 'vitest';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';

describe('WebGPU unlit parity with WebGL2', () => {
  it('keeps unlit output independent of vertex COLOR_0 tint', () => {
    const start = WGSL_PBR_SHADER.indexOf('if(u.emission.w>0.5){');
    const end = WGSL_PBR_SHADER.indexOf('var alpha=u.base.a*tex.a', start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const unlitBranch = WGSL_PBR_SHADER.slice(start, end);
    expect(unlitBranch).toContain('unlitAlbedo=u.base.rgb*tex.rgb');
    expect(unlitBranch).toContain('unlitAlpha=u.base.a*tex.a');
    expect(unlitBranch).not.toContain('input.tint');
  });
});
