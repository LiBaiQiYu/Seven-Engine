import { describe, expect, it } from 'vitest';
import { VERTEX_ATTRIBUTE_LOCATIONS, type VertexSemantic } from '@ure/geometry';

describe('custom vertex attribute semantics (ADR-0107)', () => {
  it('maps CUSTOM_0..CUSTOM_7 to dedicated locations without moving standard streams', () => {
    expect(VERTEX_ATTRIBUTE_LOCATIONS.POSITION).toBe(0);
    expect(VERTEX_ATTRIBUTE_LOCATIONS.NORMAL).toBe(1);
    expect(VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_0).toBe(2);
    expect(VERTEX_ATTRIBUTE_LOCATIONS.TANGENT).toBe(3);
    expect(VERTEX_ATTRIBUTE_LOCATIONS.COLOR_0).toBe(4);
    expect(VERTEX_ATTRIBUTE_LOCATIONS.JOINTS_0).toBe(5);
    expect(VERTEX_ATTRIBUTE_LOCATIONS.WEIGHTS_0).toBe(6);
    expect(VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_1).toBe(12);
    const customs: VertexSemantic[] = [
      'CUSTOM_0',
      'CUSTOM_1',
      'CUSTOM_2',
      'CUSTOM_3',
      'CUSTOM_4',
      'CUSTOM_5',
      'CUSTOM_6',
      'CUSTOM_7',
    ];
    expect(customs.map((s) => VERTEX_ATTRIBUTE_LOCATIONS[s])).toEqual([
      7, 8, 9, 10, 11, 13, 14, 15,
    ]);
    expect(new Set(Object.values(VERTEX_ATTRIBUTE_LOCATIONS)).size).toBe(
      Object.keys(VERTEX_ATTRIBUTE_LOCATIONS).length,
    );
  });
});
