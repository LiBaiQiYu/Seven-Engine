import { describe, expect, it } from 'vitest';
import { Material } from '../src';

describe('Material alphaMap & useVertexAlpha contract (ADR-0118)', () => {
  it('defaults safely and clones alphaMap and useVertexAlpha faithfully', () => {
    const tex = { id: 'alpha-mask', width: 4, height: 4 };
    const base = new Material({ id: 'base', shadingModel: 'unlit' });
    expect(base.alphaMap).toBeNull();
    expect(base.useVertexAlpha).toBe(false);

    const wing = new Material({
      id: 'wing-blur',
      shadingModel: 'unlit',
      alphaMode: 'blend',
      alphaMap: tex,
      useVertexAlpha: true,
    });
    expect(wing.alphaMap).toBe(tex);
    expect(wing.useVertexAlpha).toBe(true);

    const cloned = wing.clone('wing-blur-2');
    expect(cloned.alphaMap).toBe(tex);
    expect(cloned.useVertexAlpha).toBe(true);

    const cleared = wing.clone({ id: 'wing-blur-3', alphaMap: null, useVertexAlpha: false });
    expect(cleared.alphaMap).toBeNull();
    expect(cleared.useVertexAlpha).toBe(false);
  });
});
