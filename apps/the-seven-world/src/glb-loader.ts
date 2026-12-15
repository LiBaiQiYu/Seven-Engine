import { type GltfAsset, type GltfImageAsset, inspectGltfAsset, parseGlb } from '@ure/assets';
import { Mesh } from '@ure/geometry';
import { DEG_TO_RAD, Vector3 } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type TextureHandle,
} from '@ure/renderer-core';
import type { RenderableDescriptor, Scene, SceneNode } from '@ure/scene';
import { type BuildingPlacement, type TeamId, parseHexColor } from './scene-schema';

export interface LoadedBuildingAsset {
  readonly assetPath: string;
  readonly gltf: GltfAsset;
  /** Per glTF mesh index, per primitive: uploaded single-primitive MeshHandle + bounds + materialIndex. */
  readonly meshPrimitives: readonly (readonly {
    readonly handle: MeshHandle;
    readonly bounds: Mesh['bounds'];
    readonly materialIndex: number;
  }[])[];
  readonly textures: readonly TextureHandle[];
  readonly auditWarnings: number;
}

export interface BuildingInstanceRecord {
  readonly placement: BuildingPlacement;
  readonly rootNode: SceneNode;
  readonly crystalNodes: readonly SceneNode[];
  readonly worldCenter: Vector3;
}

export interface UnitInstanceRecord {
  readonly rootNode: SceneNode;
  readonly namedNodes: ReadonlyMap<string, SceneNode>;
  readonly restPositions: ReadonlyMap<string, readonly [number, number, number]>;
}

async function decodeImageToRgba8(
  image: GltfImageAsset,
): Promise<{ width: number; height: number; data: Uint8Array }> {
  const bytes = new Uint8Array(image.data.byteLength);
  bytes.set(image.data);
  const blob = new Blob([bytes], { type: image.mimeType || 'image/png' });
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Failed to create 2D canvas context for GLB texture decoding.');
  }
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return {
    width: imgData.width,
    height: imgData.height,
    data: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
  };
}

/**
 * Fetch, parse, audit, and upload a GLB asset with optional cross-asset texture deduplication
 * (so shared 1024² atlases like `LANE_atlas` upload to the GPU only once across all 6 unit/brush GLBs).
 */
export async function loadBuildingGlb(
  signal: AbortSignal,
  assetPath: string,
  renderer: ForwardRenderer,
  sharedTextureCache?: Map<string, TextureHandle>,
): Promise<LoadedBuildingAsset> {
  const res = await fetch(`/${assetPath}`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch GLB asset "/${assetPath}" (HTTP ${res.status}).`);
  }
  const buffer = await res.arrayBuffer();
  signal.throwIfAborted();
  const gltf = parseGlb(buffer, `sw:${assetPath}`);
  const audit = inspectGltfAsset(gltf);

  const decodedImages = await Promise.all(
    gltf.images.map(async (img, idx) => {
      const dedupKey = img.name ? `tex:${img.name}:${img.data.byteLength}` : null;
      const existingTex = dedupKey ? sharedTextureCache?.get(dedupKey) : undefined;
      if (existingTex) {
        return { cached: existingTex, decoded: null, dedupKey, idx };
      }
      const decoded = await decodeImageToRgba8(img);
      return { cached: null, decoded, dedupKey, idx };
    }),
  );

  signal.throwIfAborted();
  const textures: TextureHandle[] = [];
  for (let i = 0; i < gltf.textures.length; i++) {
    const tex = gltf.textures[i];
    if (!tex) continue;
    const entry = decodedImages[tex.imageIndex];
    if (!entry) continue;
    if (entry.cached) {
      textures[i] = entry.cached;
      continue;
    }
    if (!entry.decoded) continue;
    const handle = renderer.uploadTexture({
      id: entry.dedupKey ?? `sw:${assetPath}:tex:${i}`,
      width: entry.decoded.width,
      height: entry.decoded.height,
      format: 'rgba8',
      data: entry.decoded.data,
      minFilter: tex.sampler.minFilter,
      magFilter: tex.sampler.magFilter,
      wrapS: tex.sampler.wrapS,
      wrapT: tex.sampler.wrapT,
      generateMipmaps: true,
    });
    if (entry.dedupKey && sharedTextureCache) {
      sharedTextureCache.set(entry.dedupKey, handle);
    }
    textures[i] = handle;
  }

  // Split every multi-primitive glTF mesh into individual single-primitive MeshHandles so every
  // sub-material (mat_stone / mat_atlas / mat_team / mat_crystal / mat_brush) renders cleanly.
  const meshPrimitives: {
    readonly handle: MeshHandle;
    readonly bounds: Mesh['bounds'];
    readonly materialIndex: number;
  }[][] = [];

  for (let m = 0; m < gltf.meshes.length; m++) {
    const mesh = gltf.meshes[m];
    const primList: {
      readonly handle: MeshHandle;
      readonly bounds: Mesh['bounds'];
      readonly materialIndex: number;
    }[] = [];
    if (mesh) {
      for (let p = 0; p < mesh.primitives.length; p++) {
        const prim = mesh.primitives[p];
        if (!prim) continue;
        const singleMesh = new Mesh(`sw:${assetPath}:m${m}:p${p}`, `${mesh.name}_p${p}`, [prim]);
        const handle = renderer.uploadMesh(singleMesh);
        const matIdx = gltf.meshPrimitiveMaterials[m]?.[p] ?? 0;
        primList.push({ handle, bounds: singleMesh.bounds, materialIndex: matIdx });
      }
    }
    meshPrimitives.push(primList);
  }

  return {
    assetPath,
    gltf,
    meshPrimitives,
    textures,
    auditWarnings: audit.issues.length,
  };
}

export function resolveMaterialForTeam(
  loaded: LoadedBuildingAsset,
  materialIndex: number,
  team: TeamId,
  teamColorSlots: readonly string[],
  teamColors: { readonly blue: string; readonly red: string },
  materials: Map<string, Material>,
): Material {
  const matKey = `sw:${loaded.assetPath}:mat:${materialIndex}:${team}`;
  const cached = materials.get(matKey);
  if (cached) return cached;

  const src = loaded.gltf.materials[materialIndex];
  const matName = src?.name ?? `mat_${materialIndex}`;
  const isTeamSlot =
    team !== 'neutral' &&
    (teamColorSlots.includes(matName) || matName.toLowerCase().includes('_team'));
  const isCrystal = matName.toLowerCase().includes('crystal');
  const isBrush = matName.toLowerCase().includes('brush');

  let baseColor = src
    ? { r: src.baseColor[0], g: src.baseColor[1], b: src.baseColor[2], a: src.baseColor[3] }
    : { r: 0.78, g: 0.78, b: 0.8, a: 1 };
  let emissiveColor = src
    ? { r: src.emissive[0], g: src.emissive[1], b: src.emissive[2], a: 1 }
    : { r: 0, g: 0, b: 0, a: 1 };

  if (isTeamSlot) {
    const hex = team === 'blue' ? teamColors.blue : teamColors.red;
    baseColor = parseHexColor(hex, 1);
    emissiveColor = {
      r: baseColor.r * 0.22,
      g: baseColor.g * 0.22,
      b: baseColor.b * 0.22,
      a: 1,
    };
  } else if (isCrystal && team !== 'neutral') {
    const tint = parseHexColor(team === 'blue' ? '#58C4FF' : '#FF5B6B', 1);
    baseColor = {
      r: baseColor.r * 0.45 + tint.r * 0.55,
      g: baseColor.g * 0.45 + tint.g * 0.55,
      b: baseColor.b * 0.45 + tint.b * 0.55,
      a: 1,
    };
    emissiveColor = {
      r: tint.r * 1.45,
      g: tint.g * 1.45,
      b: tint.b * 1.45,
      a: 1,
    };
  }

  const getTex = (idx: number | undefined): TextureHandle | null =>
    idx !== undefined ? (loaded.textures[idx] ?? null) : null;

  const mat = new Material({
    id: matKey,
    name: `${matName}_${team}`,
    shadingModel: 'pbr',
    baseColor,
    emissiveColor,
    metallic: src?.metallicFactor ?? 0.05,
    roughness: isBrush ? 0.86 : (src?.roughnessFactor ?? 0.72),
    alphaMode: isBrush ? 'mask' : (src?.alphaMode ?? 'opaque'),
    alphaCutoff: src?.alphaCutoff ?? 0.5,
    doubleSided: src?.doubleSided ?? false,
    baseColorTexture: getTex(src?.baseColorTextureIndex),
    normalTexture: getTex(src?.normalTextureIndex),
    normalScale: isBrush ? 0.65 : 1.0,
    metallicRoughnessTexture: getTex(src?.metallicRoughnessTextureIndex),
    occlusionTexture: getTex(src?.occlusionTextureIndex),
    occlusionStrength: 0.85,
    emissiveTexture: getTex(src?.emissiveTextureIndex),
    stylized: isBrush
      ? {
          gradientStrength: 0.36,
          gradientMinY: 0,
          gradientMaxY: 1.6,
          gradientBottomColor: { r: 0.64, g: 0.72, b: 0.58, a: 1 },
          gradientTopColor: { r: 1.18, g: 1.2, b: 1.05, a: 1 },
          rimColor: { r: 0.68, g: 0.94, b: 0.52, a: 1 },
          rimIntensity: 0.24,
          rimPower: 3.2,
          rimSkyBias: 0.8,
        }
      : team === 'neutral'
        ? undefined
        : {
            rimIntensity: isCrystal ? 0.65 : 0.26,
            rimPower: 3.2,
            rimColor: parseHexColor(team === 'blue' ? '#70B8FF' : '#FF7A80', 1),
            gradientStrength: 0.16,
          },
    castShadow: !isBrush,
    receiveShadow: true,
  });
  materials.set(matKey, mat);
  return mat;
}

/** Instantiate a parsed GLB building at its `scene.json` placement with full node hierarchy. */
export function instantiateBuildingPlacement(
  placement: BuildingPlacement,
  loaded: LoadedBuildingAsset,
  scene: Scene,
  teamColors: { readonly blue: string; readonly red: string },
  materials: Map<string, Material>,
): BuildingInstanceRecord {
  const rootNode = scene.createNode({
    id: `bld:${placement.id}`,
    name: placement.id,
  });
  rootNode.transform.setPosition(placement.pos[0], placement.pos[1], placement.pos[2]);
  rootNode.transform.rotation.fromAxisAngle(Vector3.UP, placement.rotY * DEG_TO_RAD);
  rootNode.transform.setScale(placement.scale, placement.scale, placement.scale);
  rootNode.transform.markDirty();

  const crystalNodes: SceneNode[] = [];
  attachGltfHierarchy(
    `bld:${placement.id}`,
    rootNode,
    loaded,
    placement.team,
    placement.teamColorSlots,
    teamColors,
    scene,
    materials,
    crystalNodes,
  );

  const fx = placement.sockets['fx'];
  const worldCenter = fx
    ? new Vector3(fx[0], fx[1], fx[2])
    : new Vector3(placement.pos[0], placement.pos[1] + 4.5, placement.pos[2]);

  return { placement, rootNode, crystalNodes, worldCenter };
}

/** Instantiate an articulated unit GLB (`UNIT_minion_melee`, `UNIT_minion_ranged`, `UNIT_siege`). */
export function instantiateUnitAsset(
  instanceId: string,
  loaded: LoadedBuildingAsset,
  team: TeamId,
  teamColorSlots: readonly string[],
  teamColors: { readonly blue: string; readonly red: string },
  scene: Scene,
  materials: Map<string, Material>,
): UnitInstanceRecord {
  const rootNode = scene.createNode({ id: `unit:${instanceId}`, name: instanceId });
  const namedNodes = new Map<string, SceneNode>();
  const restPositions = new Map<string, readonly [number, number, number]>();
  attachGltfHierarchy(
    `unit:${instanceId}`,
    rootNode,
    loaded,
    team,
    teamColorSlots,
    teamColors,
    scene,
    materials,
    undefined,
    namedNodes,
    restPositions,
  );
  return { rootNode, namedNodes, restPositions };
}

function attachGltfHierarchy(
  prefix: string,
  rootNode: SceneNode,
  loaded: LoadedBuildingAsset,
  team: TeamId,
  teamColorSlots: readonly string[],
  teamColors: { readonly blue: string; readonly red: string },
  scene: Scene,
  materials: Map<string, Material>,
  crystalNodesOut?: SceneNode[],
  namedNodesOut?: Map<string, SceneNode>,
  restPositionsOut?: Map<string, readonly [number, number, number]>,
): void {
  const gltf = loaded.gltf;
  const createdNodes: SceneNode[] = [];

  for (let i = 0; i < gltf.nodes.length; i++) {
    const gNode = gltf.nodes[i];
    if (!gNode) continue;

    const prims =
      gNode.meshIndex !== undefined ? (loaded.meshPrimitives[gNode.meshIndex] ?? []) : [];
    const firstPrim = prims.length === 1 ? prims[0] : undefined;
    let renderable: RenderableDescriptor | undefined;
    if (firstPrim) {
      const mat = resolveMaterialForTeam(
        loaded,
        firstPrim.materialIndex,
        team,
        teamColorSlots,
        teamColors,
        materials,
      );
      renderable = {
        meshId: firstPrim.handle.id,
        materialId: mat.id,
        localBounds: firstPrim.bounds,
        castShadow: mat.castShadow,
        receiveShadow: true,
      };
    }

    const node = scene.createNode({
      id: `${prefix}:n${i}`,
      name: gNode.name,
      renderable,
    });

    node.transform.setPosition(gNode.translation[0], gNode.translation[1], gNode.translation[2]);
    node.transform.rotation.set(
      gNode.rotation[0],
      gNode.rotation[1],
      gNode.rotation[2],
      gNode.rotation[3],
    );
    node.transform.setScale(gNode.scale[0], gNode.scale[1], gNode.scale[2]);
    node.transform.markDirty();
    createdNodes[i] = node;

    if (gNode.name && namedNodesOut) {
      namedNodesOut.set(gNode.name, node);
      restPositionsOut?.set(gNode.name, [
        node.transform.position.x,
        node.transform.position.y,
        node.transform.position.z,
      ]);
    }

    const isCrystalNode = gNode.name.toLowerCase().includes('crystal');
    if (isCrystalNode && crystalNodesOut) crystalNodesOut.push(node);

    if (prims.length > 1) {
      for (let p = 0; p < prims.length; p++) {
        const prim = prims[p];
        if (!prim) continue;
        const mat = resolveMaterialForTeam(
          loaded,
          prim.materialIndex,
          team,
          teamColorSlots,
          teamColors,
          materials,
        );
        const child = scene.createNode(
          {
            id: `${prefix}:n${i}:p${p}`,
            name: `${gNode.name}_p${p}`,
            renderable: {
              meshId: prim.handle.id,
              materialId: mat.id,
              localBounds: prim.bounds,
              castShadow: mat.castShadow,
              receiveShadow: true,
            },
          },
          node,
        );
        const srcMatName = loaded.gltf.materials[prim.materialIndex]?.name ?? '';
        if (srcMatName.toLowerCase().includes('crystal') && !isCrystalNode && crystalNodesOut) {
          crystalNodesOut.push(child);
        }
      }
    }
  }

  const hasParent = new Uint8Array(gltf.nodes.length);
  for (let i = 0; i < gltf.nodes.length; i++) {
    const gNode = gltf.nodes[i];
    const parentNode = createdNodes[i];
    if (!gNode || !parentNode) continue;
    for (const childIdx of gNode.children) {
      const childNode = createdNodes[childIdx];
      if (childNode) {
        parentNode.addChild(childNode);
        hasParent[childIdx] = 1;
      }
    }
  }

  for (let i = 0; i < createdNodes.length; i++) {
    const node = createdNodes[i];
    if (node && !hasParent[i]) {
      rootNode.addChild(node);
    }
  }
}
