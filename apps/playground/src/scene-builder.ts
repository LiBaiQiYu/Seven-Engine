import { type AssetManager, type GltfAsset, buildGlbFromMesh } from '@ure/assets';
import {
  createBoxGeometry,
  createCapsuleGeometry,
  createPlaneGeometry,
  createSphereGeometry,
  createSpriteQuadGeometry,
} from '@ure/geometry';
import { AABB, Vector3 } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type PointLightData,
  type RenderSubmissionItem,
  createPointLight,
} from '@ure/renderer-core';
import type { Scene, SceneNode, VisibleRenderableItem } from '@ure/scene';

export interface PlaygroundSceneHandles {
  readonly meshes: Map<string, MeshHandle>;
  readonly materials: Map<string, Material>;
  readonly animatedNodes: SceneNode[];
  readonly groundPlaneNode: SceneNode;
  readonly glbMaterial: Material;
  readonly orbitPointLight: PointLightData;
  readonly lightOrbNode: SceneNode;
  glbRootNode: SceneNode;
}

/** Generate a crisp translucent circular RGBA8 emblem texture for the 2D Sprite showcase. */
function createSpriteBadgeData(size: number = 64): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const half = size * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.hypot(dx, dy);
      const idx = (y * size + x) * 4;
      if (r <= 0.92) {
        const ring = r > 0.72 ? 1 : 0;
        const core = r < 0.35 ? 1 : 0;
        data[idx] = ring || core ? 245 : 56;
        data[idx + 1] = ring ? 248 : core ? 230 : 189;
        data[idx + 2] = 255;
        const edgeFade = r > 0.84 ? Math.max(0, 1 - (r - 0.84) / 0.08) : 1;
        data[idx + 3] = Math.round((ring || core ? 0.95 : 0.72) * edgeFade * 255);
      }
    }
  }
  return data;
}

/**
 * Populate the M2 PBR + Shadows + Point Light + GLB showcase scene.
 */
export function buildShowcaseScene(
  scene: Scene,
  renderer: ForwardRenderer,
  assets: AssetManager,
): PlaygroundSceneHandles {
  const meshes = new Map<string, MeshHandle>();
  const materials = new Map<string, Material>();
  const animatedNodes: SceneNode[] = [];

  // Studio alpine daylight environment with procedural Sky dome + front-right sunlight for character clarity
  const env = renderer.environment;
  Object.assign(env.clearColor, { r: 0.022, g: 0.032, b: 0.056, a: 1 });
  Object.assign(env.sun.direction, { x: 0.48, y: 0.68, z: 0.54 });
  env.sun.intensity = 2.65;
  env.sun.castShadow = true;
  env.shadows.orthoExtent = 14.5;
  env.shadows.far = 52;
  env.shadows.bias = 0.0014;
  env.shadows.normalBias = 0.032;
  env.sky.enabled = true;
  Object.assign(env.sky.zenithColor, { r: 0.1, g: 0.3, b: 0.78, a: 1 });
  Object.assign(env.sky.horizonColor, { r: 0.62, g: 0.78, b: 0.95, a: 1 });
  Object.assign(env.sky.groundColor, { r: 0.14, g: 0.17, b: 0.2, a: 1 });
  env.sky.intensity = 1.0;
  env.sky.sunDiscSize = 0.038;
  env.sky.sunHaloIntensity = 0.9;

  const orbitPointLight = createPointLight(
    { x: 2.8, y: 2.3, z: 2.2 },
    { r: 1.0, g: 0.64, b: 0.28, a: 1 },
    14,
    12,
    'orbit-warm',
  );
  env.pointLights.length = 0;
  env.pointLights.push(orbitPointLight);

  const checkerTex = renderer.createCheckerTexture('tex.checker', 128, 8);
  const bevelNormalTex = renderer.createNormalMapTexture('tex.bevel-normal', 128, 4, 2.4);
  const spriteTex = renderer.uploadTexture({
    id: 'tex.sprite-badge',
    width: 64,
    height: 64,
    format: 'rgba8',
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data: createSpriteBadgeData(64),
  });

  // 1. PBR Shadow-Receiving Ground Plane
  const planeMesh = createPlaneGeometry({ width: 15, depth: 15, id: 'mesh.plane' });
  meshes.set(planeMesh.id, renderer.uploadMesh(planeMesh));
  const groundMat = new Material({
    id: 'mat.ground',
    shadingModel: 'pbr',
    baseColor: { r: 0.54, g: 0.6, b: 0.7, a: 1 },
    baseColorTexture: checkerTex,
    metallic: 0.06,
    roughness: 0.72,
    castShadow: false,
    receiveShadow: true,
    uvScale: [6, 6],
  });
  materials.set(groundMat.id, groundMat);
  const groundPlaneNode = scene.createNode({
    id: 'ground-plane',
    name: 'PBR Ground Plane',
    visible: false,
    renderable: { meshId: planeMesh.id, materialId: groundMat.id, localBounds: planeMesh.bounds },
  });

  // 2. Normal-Mapped Beveled PBR Cube
  const boxMesh = createBoxGeometry({ width: 1.3, height: 1.3, depth: 1.3, id: 'mesh.box' });
  meshes.set(boxMesh.id, renderer.uploadMesh(boxMesh));
  const boxMat = new Material({
    id: 'mat.box',
    shadingModel: 'pbr',
    baseColor: { r: 0.92, g: 0.5, b: 0.18, a: 1 },
    baseColorTexture: checkerTex,
    normalTexture: bevelNormalTex,
    normalScale: 1.25,
    metallic: 0.22,
    roughness: 0.36,
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(boxMat.id, boxMat);
  const boxNode = scene.createNode({
    id: 'showcase-box',
    name: 'Normal-Mapped PBR Box',
    renderable: { meshId: boxMesh.id, materialId: boxMat.id, localBounds: boxMesh.bounds },
  });
  boxNode.transform.setPosition(-2.2, 0.95, 0);
  animatedNodes.push(boxNode);

  // 3. Polished Metallic Chrome-Emerald PBR Sphere (showcases GGX + Analytic IBL)
  const sphereMesh = createSphereGeometry({
    radius: 0.8,
    widthSegments: 32,
    heightSegments: 24,
    id: 'mesh.sphere',
  });
  meshes.set(sphereMesh.id, renderer.uploadMesh(sphereMesh));
  const sphereMat = new Material({
    id: 'mat.sphere',
    shadingModel: 'pbr',
    baseColor: { r: 0.32, g: 0.92, b: 0.76, a: 1 },
    metallic: 0.92,
    roughness: 0.16,
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(sphereMat.id, sphereMat);
  const sphereNode = scene.createNode({
    id: 'showcase-sphere',
    name: 'Metallic PBR Sphere',
    renderable: { meshId: sphereMesh.id, materialId: sphereMat.id, localBounds: sphereMesh.bounds },
  });
  sphereNode.transform.setPosition(2.2, 0.95, 0);

  // 4. Translucent 2D Sprite Quad
  const spriteMesh = createSpriteQuadGeometry({ width: 1.35, height: 1.35, id: 'mesh.sprite' });
  meshes.set(spriteMesh.id, renderer.uploadMesh(spriteMesh));
  const spriteMat = new Material({
    id: 'mat.sprite',
    shadingModel: 'unlit',
    alphaMode: 'blend',
    cullMode: 'none',
    baseColor: { r: 0.9, g: 0.96, b: 1, a: 0.9 },
    baseColorTexture: spriteTex,
    castShadow: false,
    receiveShadow: false,
  });
  materials.set(spriteMat.id, spriteMat);
  const spriteNode = scene.createNode({
    id: 'showcase-sprite',
    name: '2D Sprite Badge',
    renderable: { meshId: spriteMesh.id, materialId: spriteMat.id, localBounds: spriteMesh.bounds },
  });
  spriteNode.transform.setPosition(0, 2.8, 0);

  // 5. Glowing Orbit Point-Light Marker
  const orbMesh = createSphereGeometry({
    radius: 0.14,
    widthSegments: 16,
    heightSegments: 12,
    id: 'mesh.light-orb',
  });
  meshes.set(orbMesh.id, renderer.uploadMesh(orbMesh));
  const orbMat = new Material({
    id: 'mat.light-orb',
    shadingModel: 'unlit',
    baseColor: { r: 1, g: 0.85, b: 0.55, a: 1 },
    emissiveColor: { r: 2.2, g: 1.3, b: 0.45, a: 1 },
    castShadow: false,
    receiveShadow: false,
  });
  materials.set(orbMat.id, orbMat);
  const lightOrbNode = scene.createNode({
    id: 'point-light-orb',
    name: 'Orbit Point Light',
    renderable: { meshId: orbMesh.id, materialId: orbMat.id, localBounds: orbMesh.bounds },
  });
  lightOrbNode.transform.setPosition(
    orbitPointLight.position.x,
    orbitPointLight.position.y,
    orbitPointLight.position.z,
  );

  // 6. Embedded binary GLB model parsed live through @ure/assets AssetManager
  const glbMat = new Material({
    id: 'mat.glb',
    shadingModel: 'pbr',
    baseColor: { r: 0.25, g: 0.58, b: 1.0, a: 1 },
    metallic: 0.65,
    roughness: 0.28,
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(glbMat.id, glbMat);

  const sampleGlbBin = buildGlbFromMesh(
    createCapsuleGeometry({ radius: 0.55, length: 0.9, id: 'embedded.capsule' }),
    {
      name: 'GlbSampleMat',
      baseColor: [0.25, 0.58, 1.0, 1],
      metallicFactor: 0.65,
      roughnessFactor: 0.28,
    },
  );
  const sampleGltf = assets.loadGlbFromBuffer('embedded://capsule.glb', sampleGlbBin);
  const glbRootNode = mountGltfAsset(scene, renderer, meshes, glbMat, sampleGltf);
  glbRootNode.transform.setPosition(-1.55, 0.95, -2.05);
  animatedNodes.push(glbRootNode);

  return {
    meshes,
    materials,
    animatedNodes,
    groundPlaneNode,
    glbMaterial: glbMat,
    orbitPointLight,
    lightOrbNode,
    glbRootNode,
  };
}

/** Mount a parsed `GltfAsset` at stage center, auto-normalizing scale so any user `.glb` fits cleanly. */
export function mountGltfAsset(
  scene: Scene,
  renderer: ForwardRenderer,
  meshes: Map<string, MeshHandle>,
  sharedMaterial: Material,
  asset: GltfAsset,
  previousRoot?: SceneNode,
): SceneNode {
  if (previousRoot) {
    scene.destroyNode(previousRoot);
  }

  const root = scene.createNode({ name: `GLB: ${asset.id}` });
  const aggregateBounds = new AABB();

  for (const mesh of asset.meshes) {
    meshes.set(mesh.id, renderer.uploadMesh(mesh));
    if (!mesh.bounds.isEmpty()) {
      aggregateBounds.expandByAABB(mesh.bounds);
    }
  }

  const attachNode = (nodeIndex: number, parent: SceneNode): void => {
    const info = asset.nodes[nodeIndex];
    if (!info) return;
    const mesh = info.meshIndex !== undefined ? asset.meshes[info.meshIndex] : undefined;
    const node = scene.createNode(
      {
        name: info.name,
        renderable: mesh
          ? { meshId: mesh.id, materialId: sharedMaterial.id, localBounds: mesh.bounds }
          : undefined,
      },
      parent,
    );
    node.transform
      .setPosition(info.translation[0], info.translation[1], info.translation[2])
      .setRotation({
        x: info.rotation[0],
        y: info.rotation[1],
        z: info.rotation[2],
        w: info.rotation[3],
      })
      .setScale(info.scale[0], info.scale[1], info.scale[2]);
    for (const childIdx of info.children) {
      attachNode(childIdx, node);
    }
  };

  for (const idx of asset.rootNodeIndices) {
    attachNode(idx, root);
  }

  if (!aggregateBounds.isEmpty()) {
    const size = aggregateBounds.getSize(new Vector3());
    const center = aggregateBounds.getCenter(new Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 1e-3);
    const scale = 2.0 / maxDim;
    root.transform.setUniformScale(scale);
    root.transform.setPosition(
      -center.x * scale,
      -aggregateBounds.min.y * scale + 0.05,
      -center.z * scale,
    );
  } else {
    root.transform.setPosition(0, 1.0, 0);
  }

  return root;
}

/** Adapter converting `@ure/scene` visible nodes into `@ure/renderer-core` submission items. */
export function buildRenderSubmissions(
  visible: readonly VisibleRenderableItem[],
  meshes: ReadonlyMap<string, MeshHandle>,
  materials: ReadonlyMap<string, Material>,
  out: RenderSubmissionItem[],
  skinMatrixMap?: ReadonlyMap<string, Float32Array>,
): RenderSubmissionItem[] {
  out.length = 0;
  for (let i = 0; i < visible.length; i++) {
    const item = visible[i];
    if (!item) continue;
    const mesh = meshes.get(item.renderable.meshId);
    const material = materials.get(item.renderable.materialId);
    if (!mesh || !material) continue;
    out.push({
      mesh,
      material,
      worldMatrix: item.node.worldMatrix,
      worldBounds: item.node.worldBounds,
      renderOrder: item.renderable.renderOrder,
      layerMask: item.node.layerMask,
      jointMatrices: skinMatrixMap?.get(item.node.id) ?? null,
    });
  }
  return out;
}
