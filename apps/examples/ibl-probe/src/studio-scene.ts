import {
  createBoxGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  createSphereGeometry,
} from '@ure/geometry';
import { Vector3 } from '@ure/math';
import { Material, type ForwardRenderer, type VoxelMeshInput } from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';

/**
 * Studio "product shot" stage used by the IBL probe.
 *
 * The reference demo (Babylon `IblShadowsRenderPipeline`) puts one imported glTF helmet on an
 * infinite-looking ground, lit *only* by an HDR cubemap. No engine change is allowed here, so the
 * stage is rebuilt from primitives and lit with the analytic hemisphere IBL + directional sun +
 * contact shadows + GTAO + Hi-Z SSR shared by the WebGL2 and WebGPU backends.
 */
export interface StudioSceneHandle {
  readonly groundMaterial: Material;
  readonly coreMaterial: Material;
  readonly ringMaterial: Material;
  readonly pedestalMaterial: Material;
  readonly shardMaterial: Material;
  readonly voxelMeshes: readonly VoxelMeshInput[];
  /** Drives the slow gyroscope / shard motion that keeps TAA + SSR history alive. */
  update(elapsed: number): void;
}

/** Height of the levitating core, in world units. */
const CORE_Y = 0.78;

export function buildStudioScene(
  scene: Scene,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
): StudioSceneHandle {
  const register = (material: Material): Material => {
    materials.set(material.id, material);
    return material;
  };

  // ------------------------------------------------------------------ materials
  const groundMaterial = register(
    new Material({
      id: 'mat:probe-ground',
      name: 'Studio Floor',
      shadingModel: 'pbr',
      baseColor: { r: 0.016, g: 0.018, b: 0.023, a: 1 },
      metallic: 0.0,
      roughness: 0.22,
      ssrIntensity: 1.25,
      castShadow: false,
      receiveShadow: true,
    }),
  );

  const pedestalMaterial = register(
    new Material({
      id: 'mat:probe-pedestal',
      name: 'Basalt Pedestal',
      shadingModel: 'pbr',
      baseColor: { r: 0.042, g: 0.046, b: 0.055, a: 1 },
      metallic: 0.25,
      roughness: 0.34,
      ssrIntensity: 0.85,
    }),
  );

  const coreMaterial = register(
    new Material({
      id: 'mat:probe-core',
      name: 'Chrome Core',
      shadingModel: 'pbr',
      baseColor: { r: 0.95, g: 0.965, b: 1.0, a: 1 },
      metallic: 1.0,
      roughness: 0.06,
      ssrIntensity: 1.0,
    }),
  );

  const ringMaterial = register(
    new Material({
      id: 'mat:probe-ring',
      name: 'Brass Ring',
      shadingModel: 'pbr',
      baseColor: { r: 0.92, g: 0.71, b: 0.38, a: 1 },
      metallic: 1.0,
      roughness: 0.26,
      ssrIntensity: 1.0,
    }),
  );

  const shardMaterial = register(
    new Material({
      id: 'mat:probe-shard',
      name: 'Emissive Shard',
      shadingModel: 'pbr',
      baseColor: { r: 0.3, g: 0.78, b: 1.0, a: 1 },
      emissiveColor: { r: 0.55, g: 3.1, b: 4.2, a: 1 },
      metallic: 0.1,
      roughness: 0.3,
      ssrIntensity: 0.0,
    }),
  );

  // --------------------------------------------------------------------- meshes
  // 400 x 400 plane: the far haze (volumetric fog `farHazeDensity`) dissolves the edge into the
  // sky gradient, which is how this stage fakes the reference demo's infinite ground projection.
  const groundMesh = createPlaneGeometry({
    id: 'mesh:probe-ground',
    width: 400,
    depth: 400,
    facing: 'up',
  });
  const pedestalMesh = createCylinderGeometry({
    id: 'mesh:probe-pedestal',
    radiusTop: 0.92,
    radiusBottom: 1.02,
    height: 0.14,
    radialSegments: 72,
  });
  const coreMesh = createSphereGeometry({
    id: 'mesh:probe-core',
    radius: 0.42,
    widthSegments: 64,
    heightSegments: 40,
  });
  const ringMesh = createCylinderGeometry({
    id: 'mesh:probe-ring',
    radiusTop: 0.66,
    radiusBottom: 0.66,
    height: 0.024,
    radialSegments: 128,
    openEnded: true,
  });
  const shardMesh = createBoxGeometry({
    id: 'mesh:probe-shard',
    width: 0.075,
    height: 0.075,
    depth: 0.075,
  });

  renderer.uploadMesh(groundMesh);
  renderer.uploadMesh(pedestalMesh);
  renderer.uploadMesh(coreMesh);
  renderer.uploadMesh(ringMesh);
  renderer.uploadMesh(shardMesh);

  const addNode = (
    id: string,
    meshId: string,
    materialId: string,
    bounds: typeof groundMesh.bounds,
    castShadow: boolean,
  ): SceneNode =>
    scene.createNode({
      id,
      renderable: {
        meshId,
        materialId,
        castShadow,
        receiveShadow: true,
        localBounds: bounds,
      },
    });

  addNode(
    'node:probe-ground',
    groundMesh.id,
    groundMaterial.id,
    groundMesh.bounds,
    false,
  ).transform.setPosition(0, 0, 0);

  const pedestalNode = addNode(
    'node:probe-pedestal',
    pedestalMesh.id,
    pedestalMaterial.id,
    pedestalMesh.bounds,
    true,
  );
  pedestalNode.transform.setPosition(0, 0.07, 0);

  const coreNode = addNode('node:probe-core', coreMesh.id, coreMaterial.id, coreMesh.bounds, true);
  coreNode.transform.setPosition(0, CORE_Y, 0);

  const ringA = addNode('node:probe-ring-a', ringMesh.id, ringMaterial.id, ringMesh.bounds, true);
  ringA.transform.setPosition(0, CORE_Y, 0);

  const ringB = addNode('node:probe-ring-b', ringMesh.id, ringMaterial.id, ringMesh.bounds, true);
  ringB.transform.setPosition(0, CORE_Y, 0);

  const shards: SceneNode[] = [];
  for (let i = 0; i < 7; i++) {
    const shard = addNode(
      `node:probe-shard-${i}`,
      shardMesh.id,
      shardMaterial.id,
      shardMesh.bounds,
      true,
    );
    shard.transform.setPosition(1.05, CORE_Y, 0);
    shards.push(shard);
  }

  const update = (elapsed: number): void => {
    // Two tilted hoops whose tilt oscillates: reads as a gyroscope and keeps motion vectors busy.
    ringA.transform.rotation.fromAxisAngle(Vector3.UNIT_X, 1.16 + Math.sin(elapsed * 0.34) * 0.24);
    ringB.transform.rotation.fromAxisAngle(Vector3.UNIT_Z, 1.16 + Math.cos(elapsed * 0.27) * 0.24);

    ringA.transform.markDirty();
    ringB.transform.markDirty();
    for (let i = 0; i < shards.length; i++) {
      const shard = shards[i];
      if (!shard) continue;
      const phase = (i / shards.length) * Math.PI * 2;
      const orbit = elapsed * 0.36 + phase;
      const radius = 1.02 + Math.sin(elapsed * 0.5 + phase) * 0.06;
      shard.transform.setPosition(
        Math.cos(orbit) * radius,
        CORE_Y + Math.sin(elapsed * 0.9 + phase) * 0.13,
        Math.sin(orbit) * radius,
      );
    }
  };

  scene.updateWorldMatrices();
  const voxelMeshes: readonly VoxelMeshInput[] = [
    { mesh: pedestalMesh, worldMatrix: pedestalNode.worldMatrix.clone() },
    { mesh: coreMesh, worldMatrix: coreNode.worldMatrix.clone() },
    { mesh: ringMesh, worldMatrix: ringA.worldMatrix.clone() },
    { mesh: ringMesh, worldMatrix: ringB.worldMatrix.clone() },
  ];

  return {
    groundMaterial,
    coreMaterial,
    ringMaterial,
    pedestalMaterial,
    shardMaterial,
    voxelMeshes,
    update,
  };
}
