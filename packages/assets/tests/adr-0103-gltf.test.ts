import { describe, expect, it } from 'vitest';
import { parseGltfJson } from '../src/gltf-parser';

describe('ADR-0103 glTF extended attributes & KHR materials', () => {
  it('parses TANGENT, COLOR_0, TEXCOORD_1 and KHR_materials_* / KHR_texture_transform', () => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const uv0 = new Float32Array([0, 0, 1, 0, 0, 1]);
    const uv1 = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
    const tan = new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1]);
    const col = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
    const parts = [pos, nrm, uv0, uv1, tan, col];
    const total = parts.reduce((s, a) => s + a.byteLength, 0);
    const bin = new Uint8Array(total);
    let off = 0;
    const offsets: number[] = [];
    for (const p of parts) {
      offsets.push(off);
      bin.set(new Uint8Array(p.buffer), off);
      off += p.byteLength;
    }

    const asset = parseGltfJson(
      {
        asset: { version: '2.0' },
        buffers: [{ byteLength: total }],
        bufferViews: parts.map((p, i) => ({
          buffer: 0,
          byteOffset: offsets[i] ?? 0,
          byteLength: p.byteLength,
        })),
        accessors: [
          { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
          { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
          { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
          { bufferView: 3, componentType: 5126, count: 3, type: 'VEC2' },
          { bufferView: 4, componentType: 5126, count: 3, type: 'VEC4' },
          { bufferView: 5, componentType: 5126, count: 3, type: 'VEC4' },
        ],
        materials: [
          {
            name: 'silk',
            pbrMetallicRoughness: {
              baseColorTexture: {
                index: 0,
                extensions: { KHR_texture_transform: { offset: [0.25, 0.5], scale: [2, 3] } },
              },
            },
            extensions: {
              KHR_materials_emissive_strength: { emissiveStrength: 4 },
              KHR_materials_ior: { ior: 1.52 },
              KHR_materials_transmission: { transmissionFactor: 0.3 },
              KHR_materials_sheen: { sheenColorFactor: [0.9, 0.7, 0.8], sheenRoughnessFactor: 0.4 },
              KHR_materials_iridescence: { iridescenceFactor: 0.6, iridescenceIor: 1.4 },
              KHR_materials_anisotropy: { anisotropyStrength: 0.5, anisotropyRotation: 0.25 },
            },
          },
        ],
        meshes: [
          {
            primitives: [
              {
                material: 0,
                attributes: {
                  POSITION: 0,
                  NORMAL: 1,
                  TEXCOORD_0: 2,
                  TEXCOORD_1: 3,
                  TANGENT: 4,
                  COLOR_0: 5,
                },
              },
            ],
          },
        ],
      },
      [bin],
    );

    const prim = asset.meshes[0]?.primitives[0];
    expect(prim?.vertices.attributes.map((a) => a.semantic)).toEqual([
      'POSITION',
      'NORMAL',
      'TEXCOORD_0',
      'TANGENT',
      'COLOR_0',
      'TEXCOORD_1',
    ]);
    const mat = asset.materials[0];
    expect(mat?.emissiveStrength).toBe(4);
    expect(mat?.ior).toBeCloseTo(1.52);
    expect(mat?.transmissionFactor).toBeCloseTo(0.3);
    expect(mat?.sheenColorFactor).toEqual([0.9, 0.7, 0.8]);
    expect(mat?.iridescenceFactor).toBeCloseTo(0.6);
    expect(mat?.anisotropyStrength).toBeCloseTo(0.5);
    expect(mat?.uvOffset).toEqual([0.25, 0.5]);
    expect(mat?.uvScale).toEqual([2, 3]);
  });
});
