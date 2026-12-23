import { Mesh } from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { GltfAsset, GltfImageAsset } from './types';
import type { GltfMaterialBuildInput } from './gltf-material-options';

export {
  type GltfMaterialBuildInput,
  type GltfMaterialOptionsLike,
  toGltfMaterialOptions,
} from './gltf-material-options';

export type GltfTextureColorSpace = 'srgb' | 'linear';

export interface DecodedGltfImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Optional runtime image decoder (e.g. browser `createImageBitmap` or Node decoder). */
export type GltfImageDecoder = (
  image: GltfImageAsset,
  colorSpace: GltfTextureColorSpace,
) => Promise<DecodedGltfImage | null> | DecodedGltfImage | null;

/** Structural match for `@ure/renderer-core` `TextureDesc` (keeps `@ure/assets` renderer-free). */
export interface GltfTextureUploadDesc {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly format: 'rgba8';
  readonly colorSpace?: GltfTextureColorSpace | undefined;
  readonly minFilter: 'nearest' | 'linear' | 'linear-mipmap-linear';
  readonly magFilter: 'nearest' | 'linear';
  readonly wrapS: 'clamp-to-edge' | 'repeat' | 'mirrored-repeat';
  readonly wrapT: 'clamp-to-edge' | 'repeat' | 'mirrored-repeat';
  readonly generateMipmaps: boolean;
  readonly maxAnisotropy?: number | undefined;
  readonly data: Uint8Array;
}

export interface GltfResourceTarget<TMesh, TTexture, TMaterial> {
  uploadMesh(mesh: Mesh): TMesh;
  uploadTexture(desc: GltfTextureUploadDesc): TTexture;
  createMaterial(input: GltfMaterialBuildInput<TTexture>): TMaterial;
  releaseMesh?(handle: TMesh): void;
  releaseTexture?(handle: TTexture): void;
}

export interface GltfSceneEntry<TMesh, TMaterial> {
  readonly name: string;
  readonly nodeIndex: number;
  readonly meshIndex: number;
  readonly primitiveIndex: number;
  readonly skinIndex: number | undefined;
  readonly mesh: Mesh;
  readonly meshHandle: TMesh;
  readonly material: TMaterial;
  readonly worldMatrix: Matrix4;
}

export interface GltfBuiltResources<TMesh, TTexture, TMaterial> {
  readonly asset: GltfAsset;
  readonly entries: readonly GltfSceneEntry<TMesh, TMaterial>[];
  readonly nodeWorldMatrices: readonly Matrix4[];
  readonly textures: readonly TTexture[];
  readonly materials: readonly TMaterial[];
  dispose(): void;
}

export interface BuildGltfResourcesOptions {
  /** Image byte decoder. When omitted, textures are skipped (safe in headless environments). */
  readonly decoder?: GltfImageDecoder | undefined;
  readonly maxAnisotropy?: number | undefined;
  /**
   * `'hardware'` (default) annotates `colorSpace: 'srgb'` on base/emissive maps and `'linear'` on
   * data maps; `'legacy'` omits `colorSpace` to match older shader-decode callers.
   */
  readonly colorSpaceMode?: 'hardware' | 'legacy' | undefined;
}

function computeNodeWorldMatrices(asset: GltfAsset): Matrix4[] {
  const worlds = asset.nodes.map(() => new Matrix4());
  const local = new Matrix4();
  const pos = new Vector3();
  const rot = new Quaternion();
  const scale = new Vector3();
  const visited = new Set<number>();

  const visit = (idx: number, parentWorld: Matrix4 | null): void => {
    if (visited.has(idx)) return;
    const node = asset.nodes[idx];
    const world = worlds[idx];
    if (!node || !world) return;
    visited.add(idx);
    pos.set(node.translation[0], node.translation[1], node.translation[2]);
    rot.set(node.rotation[0], node.rotation[1], node.rotation[2], node.rotation[3]);
    scale.set(node.scale[0], node.scale[1], node.scale[2]);
    local.compose(pos, rot, scale);
    if (parentWorld) world.multiplyMatrices(parentWorld, local);
    else world.copy(local);
    for (const childIdx of node.children) visit(childIdx, world);
  };

  for (const rootIdx of asset.rootNodeIndices) visit(rootIdx, null);
  for (let i = 0; i < asset.nodes.length; i++) {
    if (!visited.has(i)) visit(i, null);
  }
  return worlds;
}

/**
 * Build GPU meshes, deduplicated textures, materials, and flattened scene entries from a parsed
 * `GltfAsset`: supports multi-primitive splitting, hierarchical node transforms, color-space
 * tagging (`srgb` vs `linear`), and idempotent disposal (ADR-0115).
 */
export async function buildGltfResources<TMesh, TTexture, TMaterial>(
  asset: GltfAsset,
  target: GltfResourceTarget<TMesh, TTexture, TMaterial>,
  options: BuildGltfResourcesOptions = {},
): Promise<GltfBuiltResources<TMesh, TTexture, TMaterial>> {
  const decoder = options.decoder;
  const maxAnisotropy = options.maxAnisotropy ?? 8;
  const colorSpaceMode = options.colorSpaceMode ?? 'hardware';

  const textureColorSpaces = new Map<number, GltfTextureColorSpace>();
  const markSlot = (idx: number | undefined, cs: GltfTextureColorSpace): void => {
    if (idx === undefined) return;
    if (textureColorSpaces.get(idx) === 'srgb') return;
    textureColorSpaces.set(idx, cs);
  };
  for (const mat of asset.materials) {
    markSlot(mat.baseColorTextureIndex, 'srgb');
    markSlot(mat.emissiveTextureIndex, 'srgb');
    markSlot(mat.normalTextureIndex, 'linear');
    markSlot(mat.metallicRoughnessTextureIndex, 'linear');
    markSlot(mat.occlusionTextureIndex, 'linear');
  }

  const uploadedTextures: TTexture[] = [];
  const texBySlot = new Map<number, TTexture>();
  const texByKey = new Map<string, TTexture>();
  const decodedCache = new Map<string, DecodedGltfImage | null>();

  if (decoder) {
    for (let texIdx = 0; texIdx < asset.textures.length; texIdx++) {
      const tex = asset.textures[texIdx];
      if (!tex) continue;
      const cs: GltfTextureColorSpace = textureColorSpaces.get(texIdx) ?? 'linear';
      const s = tex.sampler;
      const key = `${tex.imageIndex}:${cs}:${s.minFilter}:${s.magFilter}:${s.wrapS}:${s.wrapT}`;
      const existing = texByKey.get(key);
      if (existing !== undefined) {
        texBySlot.set(texIdx, existing);
        continue;
      }
      const img = asset.images[tex.imageIndex];
      if (!img) continue;
      const decodeKey = `${tex.imageIndex}:${cs}`;
      let decoded = decodedCache.get(decodeKey);
      if (decoded === undefined) {
        decoded = await decoder(img, cs);
        decodedCache.set(decodeKey, decoded);
      }
      if (!decoded) continue;
      const handle = target.uploadTexture({
        id: `${asset.id}:tex:${texIdx}:img:${tex.imageIndex}`,
        width: decoded.width,
        height: decoded.height,
        format: 'rgba8',
        ...(colorSpaceMode === 'hardware' ? { colorSpace: cs } : {}),
        minFilter: s.minFilter,
        magFilter: s.magFilter,
        wrapS: s.wrapS,
        wrapT: s.wrapT,
        generateMipmaps: s.minFilter === 'linear-mipmap-linear',
        maxAnisotropy,
        data: decoded.data,
      });
      texByKey.set(key, handle);
      texBySlot.set(texIdx, handle);
      uploadedTextures.push(handle);
    }
  }

  const createdMaterials: TMaterial[] = [];
  const matCache = new Map<number, TMaterial>();
  const materialFor = (matIdx: number | undefined): TMaterial => {
    const key = matIdx ?? -1;
    const cached = matCache.get(key);
    if (cached !== undefined) return cached;
    const src = key >= 0 ? asset.materials[key] : undefined;
    const resolveTex = (idx: number | undefined): TTexture | null =>
      idx !== undefined ? (texBySlot.get(idx) ?? null) : null;
    const mat = target.createMaterial({
      id: `${asset.id}.mat.${key}.${src?.name ?? 'default'}`,
      index: key,
      source: src,
      baseColorTexture: resolveTex(src?.baseColorTextureIndex),
      metallicRoughnessTexture: resolveTex(src?.metallicRoughnessTextureIndex),
      normalTexture: resolveTex(src?.normalTextureIndex),
      occlusionTexture: resolveTex(src?.occlusionTextureIndex),
      emissiveTexture: resolveTex(src?.emissiveTextureIndex),
    });
    matCache.set(key, mat);
    createdMaterials.push(mat);
    return mat;
  };

  const uploadedMeshes: TMesh[] = [];
  const primCache = new Map<string, { mesh: Mesh; handle: TMesh }>();
  const nodeWorldMatrices = computeNodeWorldMatrices(asset);
  const entries: GltfSceneEntry<TMesh, TMaterial>[] = [];

  for (let nodeIndex = 0; nodeIndex < asset.nodes.length; nodeIndex++) {
    const node = asset.nodes[nodeIndex];
    if (!node || node.meshIndex === undefined) continue;
    const srcMesh = asset.meshes[node.meshIndex];
    const worldMatrix = nodeWorldMatrices[nodeIndex];
    if (!srcMesh || !worldMatrix) continue;
    const primMaterials = asset.meshPrimitiveMaterials[node.meshIndex] ?? [];
    const baseName = node.name || srcMesh.name || `node-${nodeIndex}`;

    for (let primIndex = 0; primIndex < srcMesh.primitives.length; primIndex++) {
      const prim = srcMesh.primitives[primIndex];
      if (!prim) continue;
      const cacheKey = `${node.meshIndex}:${primIndex}`;
      let entryMesh = primCache.get(cacheKey);
      if (!entryMesh) {
        const mesh =
          srcMesh.primitives.length === 1
            ? srcMesh
            : new Mesh(`${srcMesh.id}:prim${primIndex}`, `${baseName}:prim${primIndex}`, [prim]);
        const handle = target.uploadMesh(mesh);
        uploadedMeshes.push(handle);
        entryMesh = { mesh, handle };
        primCache.set(cacheKey, entryMesh);
      }
      entries.push({
        name: srcMesh.primitives.length === 1 ? baseName : `${baseName}:prim${primIndex}`,
        nodeIndex,
        meshIndex: node.meshIndex,
        primitiveIndex: primIndex,
        skinIndex: node.skinIndex,
        mesh: entryMesh.mesh,
        meshHandle: entryMesh.handle,
        material: materialFor(primMaterials[primIndex]),
        worldMatrix,
      });
    }
  }

  let disposed = false;
  return {
    asset,
    entries,
    nodeWorldMatrices,
    textures: uploadedTextures,
    materials: createdMaterials,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (target.releaseMesh) {
        for (const h of uploadedMeshes) target.releaseMesh(h);
      }
      if (target.releaseTexture) {
        for (const h of uploadedTextures) target.releaseTexture(h);
      }
    },
  };
}
