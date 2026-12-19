import { describe, expect, it } from 'vitest';
import { Material, pipelineStatesEqual } from '../src/index';

describe('ADR-0098 material polygonOffset contract', () => {
  it('propagates polygonOffsetFactor and polygonOffsetUnits through Material and pipelineStatesEqual', () => {
    const plain = new Material({ id: 'plain' });
    const biased = new Material({
      id: 'biased',
      polygonOffsetFactor: -1.5,
      polygonOffsetUnits: -2,
    });
    const plainState = plain.getPipelineState();
    const biasedState = biased.getPipelineState();
    expect(plainState.polygonOffsetFactor).toBeUndefined();
    expect(biasedState.polygonOffsetFactor).toBe(-1.5);
    expect(biasedState.polygonOffsetUnits).toBe(-2);
    expect(pipelineStatesEqual(plainState, biasedState)).toBe(false);
    expect(pipelineStatesEqual(biasedState, { ...biasedState })).toBe(true);
  });
});
