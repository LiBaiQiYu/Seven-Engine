import { EngineError } from '@ure/core';
import type { Mesh } from '@ure/geometry';
import { type GltfAccessorJson, type GltfBufferViewJson, encodeUtf8 } from './gltf-accessor';
import type { GltfMaterialAsset } from './types';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const GLB_JSON_CHUNK = 0x4e4f534a; // 'JSON'
const GLB_BIN_CHUNK = 0x004e4942; // 'BIN\0'

/**
 * Pack a `@ure/geometry` `Mesh` into a spec-compliant GLB 2.0 binary `ArrayBuffer`.
 * Useful for round-trip testing and embedding self-contained sample GLB assets.
 */
export function buildGlbFromMesh(
  mesh: Mesh,
  material?: Partial<
    Pick<
      GltfMaterialAsset,
      'name' | 'baseColor' | 'metallicFactor' | 'roughnessFactor' | 'alphaMode' | 'doubleSided'
    >
  >,
): ArrayBuffer {
  const prim = mesh.primitives[0];
  if (!prim) {
    throw new EngineError('Cannot build GLB from empty Mesh.', {
      code: 'CONFIGURATION_INVALID',
      moduleName: 'assets',
    });
  }

  const vCount = prim.vertexCount;
  const stride = prim.vertices.strideBytes / 4;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);

  for (let i = 0; i < vCount; i++) {
    const src = i * stride;
    positions[i * 3] = prim.vertices.data[src] ?? 0;
    positions[i * 3 + 1] = prim.vertices.data[src + 1] ?? 0;
    positions[i * 3 + 2] = prim.vertices.data[src + 2] ?? 0;
    normals[i * 3] = prim.vertices.data[src + 3] ?? 0;
    normals[i * 3 + 1] = prim.vertices.data[src + 4] ?? 1;
    normals[i * 3 + 2] = prim.vertices.data[src + 5] ?? 0;
    uvs[i * 2] = prim.vertices.data[src + 6] ?? 0;
    uvs[i * 2 + 1] = prim.vertices.data[src + 7] ?? 0;
  }

  const indices = prim.indices;
  const posBytes = new Uint8Array(positions.buffer);
  const normBytes = new Uint8Array(normals.buffer);
  const uvBytes = new Uint8Array(uvs.buffer);
  const idxBytes = indices
    ? new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength)
    : null;

  const pad4 = (n: number): number => (n + 3) & ~3;
  const posOffset = 0;
  const normOffset = pad4(posOffset + posBytes.byteLength);
  const uvOffset = pad4(normOffset + normBytes.byteLength);
  const idxOffset = pad4(uvOffset + uvBytes.byteLength);
  const binByteLength = pad4(idxOffset + (idxBytes ? idxBytes.byteLength : 0));

  const binData = new Uint8Array(binByteLength);
  binData.set(posBytes, posOffset);
  binData.set(normBytes, normOffset);
  binData.set(uvBytes, uvOffset);
  if (idxBytes) binData.set(idxBytes, idxOffset);

  const bufferViews: GltfBufferViewJson[] = [
    { buffer: 0, byteOffset: posOffset, byteLength: posBytes.byteLength },
    { buffer: 0, byteOffset: normOffset, byteLength: normBytes.byteLength },
    { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes.byteLength },
  ];
  const accessors: GltfAccessorJson[] = [
    { bufferView: 0, componentType: 5126, count: vCount, type: 'VEC3' },
    { bufferView: 1, componentType: 5126, count: vCount, type: 'VEC3' },
    { bufferView: 2, componentType: 5126, count: vCount, type: 'VEC2' },
  ];

  const primObj: {
    attributes: Record<string, number>;
    material: number;
    indices?: number;
  } = {
    attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
    material: 0,
  };

  if (indices && idxBytes) {
    bufferViews.push({ buffer: 0, byteOffset: idxOffset, byteLength: idxBytes.byteLength });
    accessors.push({
      bufferView: 3,
      componentType: indices instanceof Uint32Array ? 5125 : 5123,
      count: indices.length,
      type: 'SCALAR',
    });
    primObj.indices = 3;
  }

  const alphaModeRaw =
    material?.alphaMode === 'blend' ? 'BLEND' : material?.alphaMode === 'mask' ? 'MASK' : 'OPAQUE';

  const gltfDoc = {
    asset: { version: '2.0', generator: '@ure/assets' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: mesh.name, mesh: 0 }],
    meshes: [{ name: mesh.name, primitives: [primObj] }],
    materials: [
      {
        name: material?.name ?? `${mesh.name}:material`,
        pbrMetallicRoughness: {
          baseColorFactor: material?.baseColor ?? [1, 1, 1, 1],
          metallicFactor: material?.metallicFactor ?? 0.35,
          roughnessFactor: material?.roughnessFactor ?? 0.45,
        },
        alphaMode: alphaModeRaw,
        doubleSided: material?.doubleSided ?? false,
      },
    ],
    bufferViews,
    accessors,
    buffers: [{ byteLength: binByteLength }],
  };

  const jsonRaw = encodeUtf8(JSON.stringify(gltfDoc));
  const jsonPaddedLen = pad4(jsonRaw.byteLength);
  const totalLength = 12 + 8 + jsonPaddedLen + 8 + binByteLength;
  const out = new ArrayBuffer(totalLength);
  const view = new DataView(out);
  const outBytes = new Uint8Array(out);

  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);

  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, GLB_JSON_CHUNK, true);
  outBytes.set(jsonRaw, 20);
  for (let i = jsonRaw.byteLength; i < jsonPaddedLen; i++) {
    outBytes[20 + i] = 0x20;
  }

  const binChunkStart = 20 + jsonPaddedLen;
  view.setUint32(binChunkStart, binByteLength, true);
  view.setUint32(binChunkStart + 4, GLB_BIN_CHUNK, true);
  outBytes.set(binData, binChunkStart + 8);

  return out;
}
