import { createSphereGeometry } from '@ure/geometry';
import { type Frustum, Matrix4, type Ray, type Vec3Like } from '@ure/math';
import {
  type ForwardRenderer,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import {
  Terrain,
  type TerrainHit,
  TerrainSplatMap,
  type TerrainUpdateStats,
  generateProceduralHeightmap,
} from '@ure/terrain';

/**
 * Decoupled Terrain <-> Renderer adapter for the Playground (ADR-0008).
 * Owns procedural alpine valley heightmap, SplatMap PBR textures, LOD chunk GPU mesh caching,
 * and interactive terrain raycast hit beacon.
 */
export class TerrainShowcaseAdapter {
  public readonly terrain: Terrain;
  public readonly splatMap: TerrainSplatMap;
  public readonly material: Material;
  public enabled = true;

  private readonly renderer: ForwardRenderer;
  private readonly chunkMeshHandles = new Map<string, MeshHandle>();
  private readonly identityMatrix = new Matrix4();
  private readonly beaconNode: SceneNode;

  public constructor(
    scene: Scene,
    renderer: ForwardRenderer,
    meshes: Map<string, MeshHandle>,
    materials: Map<string, Material>,
  ) {
    this.renderer = renderer;

    // 48x48 alpine valley with a smooth y=0 meadow plateau at center for Physics & Skinned Bot
    const heightmap = generateProceduralHeightmap({
      cellsX: 64,
      cellsZ: 64,
      worldWidth: 48,
      worldDepth: 48,
      minHeight: -0.4,
      maxHeight: 7.4,
      seed: 42,
      frequency: 0.095,
      octaves: 5,
      flatCenterRadius: 6.2,
      flatCenterBlend: 5.2,
      plateauHeight: 0,
    });

    this.terrain = new Terrain({
      id: 'playground-alpine',
      heightmap,
      chunkCells: 16,
      maxLod: 2,
      lodDistances: [14, 26],
      lodHysteresis: 1.5,
    });

    this.splatMap = new TerrainSplatMap(heightmap, {
      resolution: 256,
      sandMaxElevation: 0.14,
      snowMinElevation: 0.64,
      rockSlopeStart: 0.13,
      seed: 101,
    });
    const maps = this.splatMap.buildSurfaceMaps(307);

    const albedoTex = renderer.uploadTexture({
      id: 'tex.terrain.albedo',
      width: maps.width,
      height: maps.height,
      format: 'rgba8',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      data: maps.albedoRgba,
    });
    const normalTex = renderer.uploadTexture({
      id: 'tex.terrain.normal',
      width: maps.width,
      height: maps.height,
      format: 'rgba8',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      data: maps.normalRgba,
    });
    const mrTex = renderer.uploadTexture({
      id: 'tex.terrain.mr',
      width: maps.width,
      height: maps.height,
      format: 'rgba8',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      data: maps.metallicRoughnessRgba,
    });
    const aoTex = renderer.uploadTexture({
      id: 'tex.terrain.ao',
      width: maps.width,
      height: maps.height,
      format: 'rgba8',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      data: maps.occlusionRgba,
    });

    this.material = new Material({
      id: 'mat.terrain.alpine',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: albedoTex,
      normalTexture: normalTex,
      normalScale: 1.0,
      metallic: 0.0,
      roughness: 1.0,
      metallicRoughnessTexture: mrTex,
      occlusionTexture: aoTex,
      occlusionStrength: 0.85,
      castShadow: true,
      receiveShadow: true,
    });
    materials.set(this.material.id, this.material);

    // Glowing terrain raycast marker beacon (hidden until user clicks terrain)
    const beaconMesh = createSphereGeometry({
      radius: 0.18,
      widthSegments: 14,
      heightSegments: 10,
      id: 'mesh.terrain-beacon',
    });
    meshes.set(beaconMesh.id, renderer.uploadMesh(beaconMesh));
    const beaconMat = new Material({
      id: 'mat.terrain-beacon',
      shadingModel: 'unlit',
      baseColor: { r: 0.3, g: 0.95, b: 1.0, a: 1 },
      emissiveColor: { r: 0.4, g: 1.8, b: 2.2, a: 1 },
      castShadow: false,
      receiveShadow: false,
    });
    materials.set(beaconMat.id, beaconMat);
    this.beaconNode = scene.createNode({
      id: 'terrain-hit-beacon',
      name: 'Terrain Raycast Beacon',
      visible: false,
      renderable: {
        meshId: beaconMesh.id,
        materialId: beaconMat.id,
        localBounds: beaconMesh.bounds,
      },
    });
  }

  public updateAndAppendSubmissions(
    cameraPos: Vec3Like,
    frustum: Frustum,
    outSubmissions: RenderSubmissionItem[],
  ): Readonly<TerrainUpdateStats> {
    const stats = this.terrain.update(cameraPos, frustum);
    if (!this.enabled) return stats;

    for (const chunk of this.terrain.getVisibleChunks()) {
      const mesh = chunk.mesh;
      if (!mesh) continue;
      let handle = this.chunkMeshHandles.get(mesh.id);
      if (!handle) {
        handle = this.renderer.uploadMesh(mesh);
        this.chunkMeshHandles.set(mesh.id, handle);
      }
      outSubmissions.push({
        mesh: handle,
        material: this.material,
        worldMatrix: this.identityMatrix,
        worldBounds: chunk.bounds,
        castShadow: true,
      });
    }
    return stats;
  }

  /** Cast a ray against the terrain, place the glowing beacon on hit, and return biome label. */
  public pickTerrain(ray: Ray): { readonly hit: TerrainHit; readonly biome: string } | null {
    if (!this.enabled) return null;
    const hit = this.terrain.raycast(ray, 200);
    if (!hit) return null;

    this.beaconNode.setVisible(true);
    this.beaconNode.transform.setPosition(
      hit.point.x + hit.normal.x * 0.18,
      hit.point.y + hit.normal.y * 0.18,
      hit.point.z + hit.normal.z * 0.18,
    );

    const [wSand, wGrass, wRock, wSnow] = this.splatMap.getWeightsAt(hit.point.x, hit.point.z);
    const maxW = Math.max(wSand, wGrass, wRock, wSnow);
    const biome =
      maxW === wSnow ? 'Snow' : maxW === wRock ? 'Rock' : maxW === wSand ? 'Sand' : 'Grass';
    return { hit, biome };
  }

  public dispose(): void {
    for (const id of this.chunkMeshHandles.keys()) {
      this.renderer.destroyMesh(id);
    }
    this.chunkMeshHandles.clear();
    this.terrain.dispose();
  }
}
