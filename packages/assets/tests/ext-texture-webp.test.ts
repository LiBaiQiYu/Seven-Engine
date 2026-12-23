import { describe, expect, it } from 'vitest';
import { parseGltfJson } from '../src/gltf-parser';

describe('glTF EXT_texture_webp texture resolution', () => {
  it('uses the EXT_texture_webp source when the core texture source is omitted', () => {
    const asset = parseGltfJson({
      asset: { version: '2.0' },
      images: [
        { name: 'webp', mimeType: 'image/webp', uri: 'data:image/webp;base64,AAAA' },
        { name: 'fallback', mimeType: 'image/png', uri: 'data:image/png;base64,AAAA' },
      ],
      samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
      textures: [{ extensions: { EXT_texture_webp: { source: 0 } }, sampler: 0 }, { source: 1 }],
      materials: [
        {
          name: 'webp-mat',
          pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
        },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    });
    expect(asset.textures).toHaveLength(2);
    expect(asset.textures[0]?.imageIndex).toBe(0);
    expect(asset.textures[1]?.imageIndex).toBe(1);
    expect(asset.materials[0]?.baseColorTextureIndex).toBe(0);
    expect(asset.images[0]?.mimeType).toBe('image/webp');
  });

  it('prefers EXT_texture_webp over a core fallback source', () => {
    const asset = parseGltfJson({
      asset: { version: '2.0' },
      images: [
        { name: 'png', mimeType: 'image/png', uri: 'data:image/png;base64,AAAA' },
        { name: 'webp', mimeType: 'image/webp', uri: 'data:image/webp;base64,AAAA' },
      ],
      textures: [{ source: 0, extensions: { EXT_texture_webp: { source: 1 } } }],
    });
    expect(asset.textures[0]?.imageIndex).toBe(1);
  });
});
