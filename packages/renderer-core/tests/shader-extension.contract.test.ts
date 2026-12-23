import { describe, expect, it } from 'vitest';
import {
  Material,
  SHADER_EXT_UNIFORM_FLOATS,
  SHADER_EXT_VEC4_COUNT,
  cloneShaderExtension,
  createShaderExtension,
} from '../src';

describe('MaterialShaderExtension contract (ADR-0112)', () => {
  it('allocates a 32-float (8xvec4) uniform buffer and rejects empty ids', () => {
    expect(SHADER_EXT_VEC4_COUNT).toBe(8);
    expect(SHADER_EXT_UNIFORM_FLOATS).toBe(32);

    expect(() => createShaderExtension({ id: '' })).toThrow(/non-empty id/);
    expect(() => createShaderExtension({ id: '   ' })).toThrow(/non-empty id/);

    const ext = createShaderExtension({
      id: '  demo.shell-fur  ',
      uniforms: [1, 2, 3, 4, 5],
      glsl: { vertexTransform: 'extWorldPos.y += u_ext[0].x;' },
      wgsl: { vertexTransform: 'extWorldPos.y += u_ext[0].x;' },
    });
    expect(ext.id).toBe('demo.shell-fur');
    expect(ext.affectsShadow).toBe(true);
    expect(ext.uniforms).toBeInstanceOf(Float32Array);
    expect(ext.uniforms.length).toBe(32);
    expect(Array.from(ext.uniforms.slice(0, 6))).toEqual([1, 2, 3, 4, 5, 0]);
  });

  it('deep-clones uniforms while sharing shader cache id on cloneShaderExtension and Material.clone', () => {
    const ext = createShaderExtension({
      id: 'demo.sway',
      affectsShadow: false,
      uniforms: [0.25, 0.5, 0.75, 1.0],
    });
    const clonedExt = cloneShaderExtension(ext);
    expect(clonedExt.id).toBe(ext.id);
    expect(clonedExt.affectsShadow).toBe(false);
    expect(clonedExt.uniforms).not.toBe(ext.uniforms);
    clonedExt.uniforms[0] = 9.0;
    expect(ext.uniforms[0]).toBe(0.25);

    const mat = new Material({
      id: 'branch.mat',
      shadingModel: 'pbr',
      shaderExtension: ext,
    });
    const matClone = mat.clone();
    expect(matClone.shaderExtension).toBeDefined();
    expect(matClone.shaderExtension?.id).toBe('demo.sway');
    expect(matClone.shaderExtension?.affectsShadow).toBe(false);
    expect(matClone.shaderExtension?.uniforms).not.toBe(ext.uniforms);
    if (matClone.shaderExtension) {
      matClone.shaderExtension.uniforms[1] = -3.0;
    }
    expect(ext.uniforms[1]).toBe(0.5);
  });
});
