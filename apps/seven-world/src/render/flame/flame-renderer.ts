import {
  MESH_INSTANCE_FLOATS,
  Material,
  packMeshInstanceTRS,
  type ForwardRenderer,
  type InstancedMeshBatch,
} from '@ure/renderer-core';
import { buildFlameBodyMesh } from './flame-geometry';
import {
  FLAME_LOD_FAR_METERS,
  FLAME_LOD_NEAR_METERS,
  flameHash01,
  type ResolvedFlameAnchor,
} from './flame-profile';
import { createFlameShaderExtension, writeFlameShaderUniforms } from './flame-shader';

export interface FlameRendererStats {
  readonly anchors: number;
  readonly chunks: number;
  readonly trianglesPerFlame: number;
  readonly totalTriangles: number;
}

const FLAME_CHUNK_WIDTH_METERS = 48;

/**
 * GPU-instanced procedural flame body renderer.
 *
 * All flames share one mesh (outer shell + inner core), one material and one compiled shader
 * extension. Anchors are statically bucketed into spatial chunks so renderer frustum culling can
 * skip off-screen sectors; per-frame CPU cost is limited to one 32-float uniform write.
 */
export class FlameRenderer {
  private readonly mesh = buildFlameBodyMesh('sw.flame.body', {
    radialSegments: 10,
    outerRings: 9,
    innerRings: 6,
    coreRadiusScale: 0.54,
    coreHeightScale: 0.72,
  });
  private readonly material: Material;
  private readonly uniforms: Float32Array;
  private readonly batches: InstancedMeshBatch[] = [];
  private readonly anchorCount: number;
  private readonly trianglesPerFlame: number;

  public constructor(renderer: ForwardRenderer, anchors: readonly ResolvedFlameAnchor[]) {
    const extension = createFlameShaderExtension();
    this.uniforms = extension.uniforms;
    this.material = new Material({
      id: 'sw.flame.body.mat',
      name: 'Seven World Procedural Flame',
      shadingModel: 'unlit',
      alphaMode: 'blend',
      blendMode: 'premultiplied',
      doubleSided: false,
      depthTest: true,
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
      baseColor: { r: 0, g: 0, b: 0, a: 0 },
      shaderExtension: extension,
    });
    this.trianglesPerFlame = this.mesh.totalTriangleCount;

    const enabled: ResolvedFlameAnchor[] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      if (!a || !a.enabled) continue;
      enabled.push(a);
      if (a.x < minX) minX = a.x;
      if (a.x > maxX) maxX = a.x;
    }
    this.anchorCount = enabled.length;
    this.updateUniforms(0, 0, 0, 0, 0);

    if (enabled.length === 0) {
      renderer.uploadMesh(this.mesh);
      return;
    }

    const worldMesh = renderer.uploadMesh(this.mesh);
    const chunkCount = Math.max(1, Math.floor((maxX - minX) / FLAME_CHUNK_WIDTH_METERS) + 1);
    const buckets: ResolvedFlameAnchor[][] = [];
    for (let c = 0; c < chunkCount; c++) buckets.push([]);
    for (let i = 0; i < enabled.length; i++) {
      const a = enabled[i];
      if (!a) continue;
      const bin = Math.max(
        0,
        Math.min(chunkCount - 1, Math.floor((a.x - minX) / FLAME_CHUNK_WIDTH_METERS)),
      );
      buckets[bin]?.push(a);
    }

    const position = { x: 0, y: 0, z: 0 };
    const tint = { r: 1, g: 1, b: 1, a: 1 };
    for (let c = 0; c < buckets.length; c++) {
      const list = buckets[c];
      if (!list || list.length === 0) continue;
      const data = new Float32Array(list.length * MESH_INSTANCE_FLOATS);
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (!a) continue;
        const variantA = flameHash01(a.phase * 1.371 + 0.17);
        const variantB = flameHash01(a.phase * 2.733 + 4.91);
        const scale = a.scale * (0.93 + variantA * 0.14);
        const width = a.profile.width * scale;
        const height = a.profile.height * a.scale * (0.92 + variantB * 0.16);
        position.x = a.x;
        position.y = a.y;
        position.z = a.z;
        tint.r = flameHash01(a.phase * 0.731 + 1.33);
        tint.g = a.profile.temperature * (0.96 + variantA * 0.08);
        tint.b = a.profile.turbulence * (0.92 + variantB * 0.16);
        tint.a = a.profile.brightness * (0.92 + variantA * 0.16);
        packMeshInstanceTRS(data, i, position, a.phase * 1.71, width, height, width, tint);
      }
      this.batches.push({
        id: `sw.flame.body.chunk.${c}`,
        mesh: worldMesh,
        material: this.material,
        instanceData: data,
        instanceCount: list.length,
        castShadow: false,
        version: 1,
      });
    }
  }

  public updateUniforms(
    timeSec: number,
    cameraX: number,
    cameraY: number,
    cameraZ: number,
    nightFactor: number,
  ): void {
    writeFlameShaderUniforms(
      this.uniforms,
      timeSec,
      1.0,
      1.0,
      1.15,
      cameraX,
      cameraY,
      cameraZ,
      FLAME_LOD_NEAR_METERS,
      FLAME_LOD_FAR_METERS,
      nightFactor,
    );
  }

  public getInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.batches;
  }

  public getStats(): FlameRendererStats {
    return {
      anchors: this.anchorCount,
      chunks: this.batches.length,
      trianglesPerFlame: this.trianglesPerFlame,
      totalTriangles: this.anchorCount * this.trianglesPerFlame,
    };
  }
}
