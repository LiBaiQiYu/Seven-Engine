import { describe, expect, it } from 'vitest';
import {
  type GltfMaterialBuildInput,
  type GltfTextureUploadDesc,
  buildGltfResources,
  parseGltfJson,
  toGltfMaterialOptions,
} from '@ure/assets';

function makeTriangleBuffer(): Uint8Array {
  const f32 = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  return new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
}

describe('@ure/assets buildGltfResources (ADR-0115)', () => {
  it('splits multi-primitive meshes, resolves hierarchy, deduplicates textures, tags color spaces, and disposes idempotently', async () => {
    const posBytes = makeTriangleBuffer();
    const asset = parseGltfJson(
      {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        buffers: [{ byteLength: posBytes.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        images: [
          { mimeType: 'image/png', uri: 'data:image/png;base64,AQID' },
          { mimeType: 'image/png', uri: 'data:image/png;base64,BAUG' },
        ],
        samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
        textures: [
          { source: 0, sampler: 0 },
          { source: 0, sampler: 0 }, // duplicate image + sampler -> deduped
          { source: 1, sampler: 0 }, // normal map -> linear
        ],
        materials: [
          {
            name: 'bark',
            pbrMetallicRoughness: {
              baseColorFactor: [0.8, 0.7, 0.6, 1],
              metallicFactor: 0.1,
              roughnessFactor: 0.75,
              baseColorTexture: {
                index: 0,
                extensions: { KHR_texture_transform: { offset: [0.25, 0.5], scale: [2, 3] } },
              },
            },
            normalTexture: { index: 2, scale: 0.6 },
            occlusionTexture: { index: 2, strength: 0.8 },
            emissiveFactor: [0.5, 0.25, 0],
            extensions: {
              KHR_materials_emissive_strength: { emissiveStrength: 2 },
              KHR_materials_sheen: {
                sheenColorFactor: [0.2, 0.4, 0.6],
                sheenRoughnessFactor: 0.35,
              },
              KHR_materials_clearcoat: { clearcoatFactor: 0.7, clearcoatRoughnessFactor: 0.2 },
            },
          },
          {
            name: 'unlit-sign',
            pbrMetallicRoughness: { baseColorTexture: { index: 1 } },
            extensions: { KHR_materials_unlit: {} },
          },
        ],
        meshes: [
          {
            name: 'branch-multi',
            primitives: [
              { attributes: { POSITION: 0 }, material: 0 },
              { attributes: { POSITION: 0 }, material: 1 },
            ],
          },
        ],
        nodes: [
          { name: 'root', translation: [1, 2, 3], children: [1] },
          { name: 'child', mesh: 0, translation: [0, 5, 0] },
        ],
      },
      [posBytes],
      'test-gltf',
    );

    const uploadedTex: GltfTextureUploadDesc[] = [];
    const uploadedMeshes: string[] = [];
    const releasedMeshes: string[] = [];
    const releasedTex: string[] = [];
    let decodeCalls = 0;

    const built = await buildGltfResources(
      asset,
      {
        uploadMesh: (mesh) => {
          uploadedMeshes.push(mesh.id);
          return mesh.id;
        },
        uploadTexture: (desc) => {
          uploadedTex.push(desc);
          return desc.id;
        },
        createMaterial: (input: GltfMaterialBuildInput<string>) => toGltfMaterialOptions(input),
        releaseMesh: (h) => releasedMeshes.push(h),
        releaseTexture: (h) => releasedTex.push(h),
      },
      {
        decoder: () => {
          decodeCalls++;
          return { width: 2, height: 2, data: new Uint8Array(16) };
        },
      },
    );

    // Multi-primitive split into 2 entries with distinct materials.
    expect(built.entries).toHaveLength(2);
    expect(built.entries[0]?.name).toBe('child:prim0');
    expect(built.entries[1]?.name).toBe('child:prim1');
    expect(uploadedMeshes).toHaveLength(2);

    // Parent + child world matrix translation = (1, 7, 3).
    const e = built.entries[0]?.worldMatrix.elements;
    expect(e?.[12]).toBeCloseTo(1, 5);
    expect(e?.[13]).toBeCloseTo(7, 5);
    expect(e?.[14]).toBeCloseTo(3, 5);

    // Texture deduplication: slots 0 and 1 share one decoded/uploaded sRGB texture; slot 2 is linear.
    expect(decodeCalls).toBe(2);
    expect(uploadedTex).toHaveLength(2);
    expect(uploadedTex[0]?.colorSpace).toBe('srgb');
    expect(uploadedTex[1]?.colorSpace).toBe('linear');

    // Extended material options mapped faithfully.
    const mat0 = built.entries[0]?.material;
    const mat1 = built.entries[1]?.material;
    expect(mat0?.shadingModel).toBe('pbr');
    expect(mat0?.normalScale).toBeCloseTo(0.6, 5);
    expect(mat0?.occlusionStrength).toBeCloseTo(0.8, 5);
    expect(mat0?.emissiveColor).toEqual({ r: 1, g: 0.5, b: 0, a: 1 });
    expect(mat0?.uvOffset).toEqual([0.25, 0.5]);
    expect(mat0?.uvScale).toEqual([2, 3]);
    expect(mat0?.sheenColor).toEqual({ r: 0.2, g: 0.4, b: 0.6, a: 1 });
    expect(mat0?.sheenRoughness).toBeCloseTo(0.35, 5);
    expect(asset.materials[0]?.clearcoatFactor).toBeCloseTo(0.7, 5);
    expect(asset.materials[0]?.clearcoatRoughnessFactor).toBeCloseTo(0.2, 5);
    expect(mat1?.shadingModel).toBe('unlit');
    expect(mat1?.baseColorTexture).toBe(mat0?.baseColorTexture);

    // Idempotent disposal frees every uploaded mesh & texture exactly once.
    built.dispose();
    built.dispose();
    expect(releasedMeshes).toHaveLength(2);
    expect(releasedTex).toHaveLength(2);
  });
});
