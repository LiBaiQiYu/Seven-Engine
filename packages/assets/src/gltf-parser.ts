import { EngineError } from '@ure/core';
import {
  Mesh,
  MeshPrimitive,
  type PrimitiveTopology,
  createExtendedVertexBuffer,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  type GltfAccessorJson,
  type GltfBufferViewJson,
  computeFallbackNormals,
  decodeBase64,
  readAccessorAsFloat32,
  readAccessorAsIndices,
} from './gltf-accessor';
import {
  type GltfAnimationJson,
  type GltfSkinJson,
  parseGltfAnimations,
  parseGltfSkins,
  parsePrimitiveSkinning,
} from './gltf-animation-parser';
import {
  type GltfImageJson,
  type GltfSamplerJson,
  type GltfTextureJson,
  parseGltfImagesAndTextures,
} from './gltf-texture-parser';
import type { GltfAsset, GltfMaterialAsset, GltfNodeAsset } from './types';

interface GltfPrimitiveJson {
  readonly attributes: Readonly<Record<string, number>>;
  readonly indices?: number | undefined;
  readonly material?: number | undefined;
  readonly mode?: number | undefined;
}

interface GltfMeshJson {
  readonly name?: string | undefined;
  readonly primitives: readonly GltfPrimitiveJson[];
}

interface GltfTextureInfoJson {
  readonly index: number;
  readonly extensions?: {
    readonly KHR_texture_transform?: {
      readonly offset?: readonly number[] | undefined;
      readonly scale?: readonly number[] | undefined;
    };
  };
}

interface GltfMaterialJson {
  readonly name?: string | undefined;
  readonly pbrMetallicRoughness?: {
    readonly baseColorFactor?: readonly number[] | undefined;
    readonly baseColorTexture?: GltfTextureInfoJson | undefined;
    readonly metallicFactor?: number | undefined;
    readonly roughnessFactor?: number | undefined;
    readonly metallicRoughnessTexture?: GltfTextureInfoJson | undefined;
  };
  readonly normalTexture?:
    (GltfTextureInfoJson & { readonly scale?: number | undefined }) | undefined;
  readonly occlusionTexture?:
    (GltfTextureInfoJson & { readonly strength?: number | undefined }) | undefined;
  readonly emissiveTexture?: GltfTextureInfoJson | undefined;
  readonly emissiveFactor?: readonly number[] | undefined;
  readonly alphaMode?: string | undefined;
  readonly alphaCutoff?: number | undefined;
  readonly doubleSided?: boolean | undefined;
  readonly extensions?: {
    readonly KHR_materials_unlit?: Record<string, unknown> | undefined;
    readonly KHR_materials_emissive_strength?: { readonly emissiveStrength?: number | undefined };
    readonly KHR_materials_clearcoat?: {
      readonly clearcoatFactor?: number | undefined;
      readonly clearcoatRoughnessFactor?: number | undefined;
    };
    readonly KHR_materials_ior?: { readonly ior?: number | undefined };
    readonly KHR_materials_transmission?: { readonly transmissionFactor?: number | undefined };
    readonly KHR_materials_sheen?: {
      readonly sheenColorFactor?: readonly number[] | undefined;
      readonly sheenRoughnessFactor?: number | undefined;
    };
    readonly KHR_materials_iridescence?: {
      readonly iridescenceFactor?: number | undefined;
      readonly iridescenceIor?: number | undefined;
    };
    readonly KHR_materials_anisotropy?: {
      readonly anisotropyStrength?: number | undefined;
      readonly anisotropyRotation?: number | undefined;
    };
  };
}

interface GltfNodeJson {
  readonly name?: string | undefined;
  readonly mesh?: number | undefined;
  readonly skin?: number | undefined;
  readonly children?: readonly number[] | undefined;
  readonly translation?: readonly number[] | undefined;
  readonly rotation?: readonly number[] | undefined;
  readonly scale?: readonly number[] | undefined;
  readonly matrix?: readonly number[] | undefined;
}

export interface GltfJsonDocument {
  readonly asset: { readonly version: string };
  readonly scene?: number | undefined;
  readonly scenes?: readonly { readonly nodes?: readonly number[] | undefined }[] | undefined;
  readonly nodes?: readonly GltfNodeJson[] | undefined;
  readonly meshes?: readonly GltfMeshJson[] | undefined;
  readonly materials?: readonly GltfMaterialJson[] | undefined;
  readonly textures?: readonly GltfTextureJson[] | undefined;
  readonly samplers?: readonly GltfSamplerJson[] | undefined;
  readonly images?: readonly GltfImageJson[] | undefined;
  readonly skins?: readonly GltfSkinJson[] | undefined;
  readonly animations?: readonly GltfAnimationJson[] | undefined;
  readonly accessors?: readonly GltfAccessorJson[] | undefined;
  readonly bufferViews?: readonly GltfBufferViewJson[] | undefined;
  readonly buffers?:
    readonly { readonly uri?: string | undefined; readonly byteLength: number }[] | undefined;
}

function toTopology(mode: number | undefined): PrimitiveTopology {
  switch (mode) {
    case 0:
      return 'points';
    case 1:
      return 'lines';
    case 3:
      return 'line-strip';
    case 4:
    default:
      return 'triangles';
  }
}

function toAlphaMode(raw: string | undefined): 'opaque' | 'mask' | 'blend' {
  if (raw === 'MASK') return 'mask';
  if (raw === 'BLEND') return 'blend';
  return 'opaque';
}

function resolveBuffers(
  json: GltfJsonDocument,
  externalBuffers: readonly Uint8Array[],
): Uint8Array[] {
  const out: Uint8Array[] = [];
  const list = json.buffers ?? [];
  for (let i = 0; i < list.length; i++) {
    const ext = externalBuffers[i];
    if (ext) {
      out.push(ext);
      continue;
    }
    const uri = list[i]?.uri;
    if (uri && uri.startsWith('data:')) {
      const commaIdx = uri.indexOf(',');
      if (commaIdx !== -1) {
        out.push(decodeBase64(uri.slice(commaIdx + 1)));
        continue;
      }
    }
    out.push(new Uint8Array(list[i]?.byteLength ?? 0));
  }
  return out;
}

/**
 * Parse a glTF 2.0 JSON document + resolved binary buffers into backend-agnostic `@ure/geometry`
 * meshes, materials, and node hierarchy.
 */
export function parseGltfJson(
  json: GltfJsonDocument,
  externalBuffers: readonly Uint8Array[] = [],
  assetId: string = 'gltf-asset',
): GltfAsset {
  if (!json.asset || !json.asset.version.startsWith('2.')) {
    throw new EngineError(
      `Unsupported glTF version "${json.asset?.version ?? 'unknown'}". Expected 2.x.`,
      {
        code: 'MODULE_SERVICE_ERROR',
        moduleName: 'assets',
      },
    );
  }

  const buffers = resolveBuffers(json, externalBuffers);
  const bufferViews = json.bufferViews ?? [];
  const accessors = json.accessors ?? [];

  const materials: GltfMaterialAsset[] = (json.materials ?? []).map((mat, idx) => {
    const pbr = mat.pbrMetallicRoughness;
    const bc = pbr?.baseColorFactor;
    const em = mat.emissiveFactor;
    const ext = mat.extensions;
    const tt =
      pbr?.baseColorTexture?.extensions?.KHR_texture_transform ??
      mat.normalTexture?.extensions?.KHR_texture_transform ??
      pbr?.metallicRoughnessTexture?.extensions?.KHR_texture_transform ??
      mat.emissiveTexture?.extensions?.KHR_texture_transform;
    const sc = ext?.KHR_materials_sheen?.sheenColorFactor;
    return {
      name: mat.name ?? `material-${idx}`,
      baseColor: [bc?.[0] ?? 1, bc?.[1] ?? 1, bc?.[2] ?? 1, bc?.[3] ?? 1],
      metallicFactor: pbr?.metallicFactor ?? 1.0,
      roughnessFactor: pbr?.roughnessFactor ?? 1.0,
      emissive: [em?.[0] ?? 0, em?.[1] ?? 0, em?.[2] ?? 0],
      alphaMode: toAlphaMode(mat.alphaMode),
      alphaCutoff: mat.alphaCutoff ?? 0.5,
      doubleSided: Boolean(mat.doubleSided),
      ...(ext?.KHR_materials_unlit ? { unlit: true } : {}),
      ...(ext?.KHR_materials_emissive_strength?.emissiveStrength !== undefined
        ? { emissiveStrength: ext.KHR_materials_emissive_strength.emissiveStrength }
        : {}),
      ...(mat.normalTexture?.scale !== undefined ? { normalScale: mat.normalTexture.scale } : {}),
      ...(mat.occlusionTexture?.strength !== undefined
        ? { occlusionStrength: mat.occlusionTexture.strength }
        : {}),
      ...(ext?.KHR_materials_clearcoat?.clearcoatFactor !== undefined
        ? { clearcoatFactor: ext.KHR_materials_clearcoat.clearcoatFactor }
        : {}),
      ...(ext?.KHR_materials_clearcoat?.clearcoatRoughnessFactor !== undefined
        ? { clearcoatRoughnessFactor: ext.KHR_materials_clearcoat.clearcoatRoughnessFactor }
        : {}),
      ...(ext?.KHR_materials_ior?.ior !== undefined ? { ior: ext.KHR_materials_ior.ior } : {}),
      ...(ext?.KHR_materials_transmission?.transmissionFactor !== undefined
        ? { transmissionFactor: ext.KHR_materials_transmission.transmissionFactor }
        : {}),
      ...(sc ? { sheenColorFactor: [sc[0] ?? 0, sc[1] ?? 0, sc[2] ?? 0] as const } : {}),
      ...(ext?.KHR_materials_sheen?.sheenRoughnessFactor !== undefined
        ? { sheenRoughnessFactor: ext.KHR_materials_sheen.sheenRoughnessFactor }
        : {}),
      ...(ext?.KHR_materials_iridescence?.iridescenceFactor !== undefined
        ? { iridescenceFactor: ext.KHR_materials_iridescence.iridescenceFactor }
        : {}),
      ...(ext?.KHR_materials_iridescence?.iridescenceIor !== undefined
        ? { iridescenceIor: ext.KHR_materials_iridescence.iridescenceIor }
        : {}),
      ...(ext?.KHR_materials_anisotropy?.anisotropyStrength !== undefined
        ? { anisotropyStrength: ext.KHR_materials_anisotropy.anisotropyStrength }
        : {}),
      ...(ext?.KHR_materials_anisotropy?.anisotropyRotation !== undefined
        ? { anisotropyRotation: ext.KHR_materials_anisotropy.anisotropyRotation }
        : {}),
      ...(tt?.offset ? { uvOffset: [tt.offset[0] ?? 0, tt.offset[1] ?? 0] as const } : {}),
      ...(tt?.scale ? { uvScale: [tt.scale[0] ?? 1, tt.scale[1] ?? 1] as const } : {}),
      baseColorTextureIndex: pbr?.baseColorTexture?.index,
      normalTextureIndex: mat.normalTexture?.index,
      metallicRoughnessTextureIndex: pbr?.metallicRoughnessTexture?.index,
      occlusionTextureIndex: mat.occlusionTexture?.index,
      emissiveTextureIndex: mat.emissiveTexture?.index,
    };
  });

  const meshes: Mesh[] = [];
  const meshPrimitiveMaterials: (number | undefined)[][] = [];

  for (let mIdx = 0; mIdx < (json.meshes?.length ?? 0); mIdx++) {
    const meshJson = json.meshes?.[mIdx];
    if (!meshJson) continue;
    const primitives: MeshPrimitive[] = [];
    const matIndices: (number | undefined)[] = [];

    for (let pIdx = 0; pIdx < meshJson.primitives.length; pIdx++) {
      const primJson = meshJson.primitives[pIdx];
      if (!primJson) continue;
      const posIdx = primJson.attributes['POSITION'];
      if (posIdx === undefined) continue;
      const posAccessor = accessors[posIdx];
      if (!posAccessor) continue;

      const positions = readAccessorAsFloat32(posAccessor, bufferViews, buffers);
      const vertexCount = Math.floor(positions.length / 3);
      const indices =
        primJson.indices !== undefined && accessors[primJson.indices]
          ? readAccessorAsIndices(
              accessors[primJson.indices] as GltfAccessorJson,
              bufferViews,
              buffers,
              vertexCount,
            )
          : undefined;

      const normIdx = primJson.attributes['NORMAL'];
      const normals =
        normIdx !== undefined && accessors[normIdx]
          ? readAccessorAsFloat32(accessors[normIdx] as GltfAccessorJson, bufferViews, buffers)
          : computeFallbackNormals(positions, indices);

      const uvIdx = primJson.attributes['TEXCOORD_0'];
      const uvs =
        uvIdx !== undefined && accessors[uvIdx]
          ? readAccessorAsFloat32(accessors[uvIdx] as GltfAccessorJson, bufferViews, buffers)
          : new Float32Array(vertexCount * 2);

      const tanIdx = primJson.attributes['TANGENT'];
      const tangents =
        tanIdx !== undefined && accessors[tanIdx]
          ? readAccessorAsFloat32(accessors[tanIdx] as GltfAccessorJson, bufferViews, buffers)
          : undefined;
      const colIdx = primJson.attributes['COLOR_0'];
      const colors =
        colIdx !== undefined && accessors[colIdx]
          ? readAccessorAsFloat32(accessors[colIdx] as GltfAccessorJson, bufferViews, buffers)
          : undefined;
      const uv1Idx = primJson.attributes['TEXCOORD_1'];
      const uv1 =
        uv1Idx !== undefined && accessors[uv1Idx]
          ? readAccessorAsFloat32(accessors[uv1Idx] as GltfAccessorJson, bufferViews, buffers)
          : undefined;

      const vertexBuf =
        tangents || colors || uv1
          ? createExtendedVertexBuffer({ positions, normals, uvs, tangents, colors, uv1 })
          : createInterleavedVertexBuffer(positions, normals, uvs);
      const skinning = parsePrimitiveSkinning(
        primJson.attributes,
        vertexCount,
        accessors,
        bufferViews,
        buffers,
      );
      primitives.push(
        new MeshPrimitive({
          id: `${assetId}:mesh${mIdx}:prim${pIdx}`,
          vertices: vertexBuf,
          indices,
          topology: toTopology(primJson.mode),
          skinning,
        }),
      );
      matIndices.push(primJson.material);
    }

    meshes.push(new Mesh(`${assetId}:mesh${mIdx}`, meshJson.name ?? `mesh-${mIdx}`, primitives));
    meshPrimitiveMaterials.push(matIndices);
  }

  const scratchMat = new Matrix4();
  const scratchPos = new Vector3();
  const scratchRot = new Quaternion();
  const scratchScale = new Vector3();

  const nodes: GltfNodeAsset[] = (json.nodes ?? []).map((nodeJson, idx) => {
    let translation: [number, number, number] = [0, 0, 0];
    let rotation: [number, number, number, number] = [0, 0, 0, 1];
    let scale: [number, number, number] = [1, 1, 1];

    if (nodeJson.matrix && nodeJson.matrix.length === 16) {
      scratchMat.fromArray(nodeJson.matrix);
      scratchMat.decompose(scratchPos, scratchRot, scratchScale);
      translation = [scratchPos.x, scratchPos.y, scratchPos.z];
      rotation = [scratchRot.x, scratchRot.y, scratchRot.z, scratchRot.w];
      scale = [scratchScale.x, scratchScale.y, scratchScale.z];
    } else {
      if (nodeJson.translation) {
        translation = [
          nodeJson.translation[0] ?? 0,
          nodeJson.translation[1] ?? 0,
          nodeJson.translation[2] ?? 0,
        ];
      }
      if (nodeJson.rotation) {
        rotation = [
          nodeJson.rotation[0] ?? 0,
          nodeJson.rotation[1] ?? 0,
          nodeJson.rotation[2] ?? 0,
          nodeJson.rotation[3] ?? 1,
        ];
      }
      if (nodeJson.scale) {
        scale = [nodeJson.scale[0] ?? 1, nodeJson.scale[1] ?? 1, nodeJson.scale[2] ?? 1];
      }
    }

    return {
      name: nodeJson.name ?? `node-${idx}`,
      meshIndex: nodeJson.mesh,
      skinIndex: nodeJson.skin,
      translation,
      rotation,
      scale,
      children: nodeJson.children ?? [],
    };
  });

  const activeSceneIdx = json.scene ?? 0;
  const activeScene = json.scenes?.[activeSceneIdx];
  const rootNodeIndices = activeScene?.nodes ?? nodes.map((_, i) => i);
  const { images, textures } = parseGltfImagesAndTextures(
    json.images,
    json.textures,
    json.samplers,
    bufferViews,
    buffers,
  );
  const skins = parseGltfSkins(json.skins, nodes, accessors, bufferViews, buffers);
  const animations = parseGltfAnimations(json.animations, accessors, bufferViews, buffers);

  return {
    id: assetId,
    meshes,
    meshPrimitiveMaterials,
    materials,
    images,
    textures,
    nodes,
    rootNodeIndices,
    skins,
    animations,
  };
}
