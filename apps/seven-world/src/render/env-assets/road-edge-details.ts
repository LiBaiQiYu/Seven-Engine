import { createBoxGeometry, mergeMeshes, type Mesh, type MeshPrimitive } from '@ure/geometry';
import { Color, Matrix4, Quaternion, SeededRandom } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstanceTRS,
  type DecalDesc,
  type ForwardRenderer,
  type InstancedMeshBatch,
} from '@ure/renderer-core';
import type { CompiledMap } from '../../sim/map-compiler';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';
import type { BorderRubbleOrigin } from './road-border-system';
import { buildFernGroundcoverMesh, buildMediumShrubMesh } from './vegetation-asset-library';

interface EdgeTransform {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly tintHex?: number | undefined;
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

function reqPrim(mesh: Mesh): MeshPrimitive {
  const p = mesh.primitives[0];
  if (!p) throw new Error(`Missing primitive in ${mesh.id}`);
  return p;
}

function makeBatch(
  id: string,
  mesh: ReturnType<ForwardRenderer['uploadMesh']>,
  material: Material,
  transforms: readonly EdgeTransform[],
  castShadow: boolean,
): InstancedMeshBatch | null {
  if (transforms.length === 0) return null;
  const data = new Float32Array(transforms.length * MESH_INSTANCE_FLOATS);
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    if (!t) continue;
    packMeshInstanceTRS(
      data,
      i,
      { x: t.x, y: t.y, z: t.z },
      t.yaw,
      t.sx,
      t.sy,
      t.sz,
      t.tintHex !== undefined ? colorLin(t.tintHex) : undefined,
    );
  }
  return {
    id,
    mesh,
    material,
    instanceData: data,
    instanceCount: transforms.length,
    castShadow,
    version: 1,
  };
}

function buildRubbleCluster(id: string): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.62, height: 0.34, depth: 0.52 })),
      matrix: new Matrix4().compose(
        { x: 0, y: 0.14, z: 0 },
        new Quaternion().fromEuler(0.14, 0.35, -0.08),
        { x: 1, y: 1, z: 1 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.42, height: 0.24, depth: 0.38 })),
      matrix: new Matrix4().compose(
        { x: 0.46, y: 0.09, z: 0.22 },
        new Quaternion().fromEuler(-0.1, 1.15, 0.18),
        { x: 1, y: 1, z: 1 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.32, height: 0.2, depth: 0.28 })),
      matrix: new Matrix4().compose(
        { x: -0.36, y: 0.08, z: -0.24 },
        new Quaternion().fromEuler(0.22, -0.65, 0.12),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}

/**
 * Cleaned Road Edge Details & Environment Decals:
 * - Walls, corners, pillars & cliff rocks are now owned exclusively by `RoadBorderSystem`.
 * - Grounded broken masonry rubble spawns ONLY at `rubbleOrigins` adjacent to `Broken Segment` gaps.
 * - Low alpha-cutout ferns & moss shrubs form irregular natural pockets (zero uniform belts, zero random courtyard debris).
 * - Retains the 14 calibrated static depth-projected stone crack / damp puddle decals.
 */
export class RoadEdgeDetailsLayer {
  private readonly batches: InstancedMeshBatch[] = [];
  private readonly decals: DecalDesc[] = [];
  private readonly visibleDecals: DecalDesc[] = [];

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    bastionTex: UploadedPbrTextureSet,
    direRockTex: UploadedPbrTextureSet,
    mossTex?: UploadedPbrTextureSet,
    fernTex?: UploadedPbrTextureSet,
    rubbleOrigins: readonly BorderRubbleOrigin[] = [],
  ) {
    const rng = new SeededRandom(0x90ad3d9e);

    const rubbleMesh = renderer.uploadMesh(buildRubbleCluster('sw.p3.rubble'));
    const mossMesh = renderer.uploadMesh(buildMediumShrubMesh('sw.p3.mossEdge'));
    const edgeFernMesh = renderer.uploadMesh(buildFernGroundcoverMesh('sw.iter2.edgeFerns'));

    const radRubbleMat = new Material({
      id: 'sw.p3.mat.rubbleRad',
      shadingModel: 'pbr',
      baseColor: colorLin(0xa8a498),
      baseColorTexture: bastionTex.albedo,
      normalTexture: bastionTex.normal,
      normalScale: 1.2,
      metallicRoughnessTexture: bastionTex.mr,
      roughness: 0.9,
      metallic: 0.02,
      castShadow: false,
      receiveShadow: true,
    });
    const direRubbleMat = new Material({
      id: 'sw.p3.mat.rubbleDire',
      shadingModel: 'pbr',
      baseColor: colorLin(0x6c6e76),
      baseColorTexture: direRockTex.albedo,
      normalTexture: direRockTex.normal,
      normalScale: 1.2,
      metallicRoughnessTexture: direRockTex.mr,
      roughness: 0.88,
      metallic: 0.05,
      castShadow: false,
      receiveShadow: true,
    });
    const mossEdgeMat = new Material({
      id: 'sw.p3.mat.mossEdge',
      shadingModel: 'pbr',
      baseColor: mossTex ? { r: 1, g: 1, b: 1, a: 1 } : colorLin(0x4b5d31),
      baseColorTexture: mossTex?.albedo ?? null,
      normalTexture: mossTex?.normal ?? null,
      normalScale: 0.9,
      metallicRoughnessTexture: mossTex?.mr ?? null,
      ...(mossTex ? { alphaMode: 'mask' as const, alphaCutoff: 0.42, doubleSided: true } : {}),
      roughness: 0.88,
      metallic: 0,
      castShadow: false,
      receiveShadow: true,
    });
    const edgeFernMat = new Material({
      id: 'sw.iter2.mat.edgeFern',
      shadingModel: 'pbr',
      baseColor: fernTex ? { r: 1, g: 1, b: 1, a: 1 } : colorLin(0x4b5d31),
      baseColorTexture: fernTex?.albedo ?? mossTex?.albedo ?? null,
      normalTexture: fernTex?.normal ?? mossTex?.normal ?? null,
      normalScale: 0.85,
      metallicRoughnessTexture: fernTex?.mr ?? mossTex?.mr ?? null,
      ...(fernTex || mossTex
        ? { alphaMode: 'mask' as const, alphaCutoff: 0.42, doubleSided: true }
        : {}),
      roughness: 0.88,
      metallic: 0,
      castShadow: false,
      receiveShadow: true,
    });

    const radRubble: EdgeTransform[] = [];
    const direRubble: EdgeTransform[] = [];
    const mossClumps: EdgeTransform[] = [];
    const edgeFerns: EdgeTransform[] = [];

    // 1. Place broken stone rubble STRICTLY beside Broken Segment parapet breaches
    for (let i = 0; i < rubbleOrigins.length; i++) {
      const origin = rubbleOrigins[i];
      if (!origin) continue;
      if (map.isWalkable(origin.x, origin.z)) continue;
      const groundY = map.getHeightAt(origin.x, origin.z);
      const entry: EdgeTransform = {
        x: origin.x,
        y: groundY - 0.08,
        z: origin.z,
        yaw: rng.nextFloat() * Math.PI * 2,
        sx: 0.78 + rng.nextFloat() * 0.36,
        sy: 0.72 + rng.nextFloat() * 0.3,
        sz: 0.78 + rng.nextFloat() * 0.36,
      };
      if (origin.team === 'blue') radRubble.push(entry);
      else direRubble.push(entry);

      // Irregular moss/fern pocket creeping through the broken Radiant masonry gap
      if (origin.team === 'blue') {
        const count = 2 + (rng.nextFloat() < 0.5 ? 1 : 0);
        for (let k = 0; k < count; k++) {
          const fx = origin.x + (rng.nextFloat() - 0.5) * 2.2;
          const fz = origin.z + Math.sign(origin.z) * (0.25 + rng.nextFloat() * 0.9);
          if (map.isWalkable(fx, fz)) continue;
          const fy = map.getHeightAt(fx, fz);
          if (fy < -2.4) continue;
          const clump: EdgeTransform = {
            x: fx,
            y: fy - 0.1,
            z: fz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 0.8 + rng.nextFloat() * 0.45,
            sy: 0.65 + rng.nextFloat() * 0.38,
            sz: 0.8 + rng.nextFloat() * 0.45,
            tintHex: rng.nextFloat() > 0.5 ? 0xd2dcbe : 0xbbc9a0,
          };
          if (k % 2 === 0) edgeFerns.push(clump);
          else mossClumps.push(clump);
        }
      }
    }

    // 2. Irregular grouped botanical fern/moss pockets along Radiant base & lane outer shoulders
    const pocketAnchors: readonly [number, number, number][] = [
      [-136, -15.6, 3],
      [-122, 15.8, 4],
      [-104, -15.7, 3],
      [-94, 15.2, 3],
      [-74, -12.6, 3],
      [-56, 12.8, 4],
      [-39, -12.4, 3],
      [-23, 13.8, 3],
    ];
    for (const [ax, az, count] of pocketAnchors) {
      for (let i = 0; i < count; i++) {
        const fx = ax + (rng.nextFloat() - 0.5) * 4.8;
        const fz = az + Math.sign(az) * (rng.nextFloat() * 1.1 - 0.25);
        if (map.isWalkable(fx, fz)) continue;
        const fy = map.getHeightAt(fx, fz);
        if (fy < -2.4) continue;
        const clump: EdgeTransform = {
          x: fx,
          y: fy - 0.12,
          z: fz,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: 0.82 + rng.nextFloat() * 0.48,
          sy: 0.68 + rng.nextFloat() * 0.38,
          sz: 0.82 + rng.nextFloat() * 0.48,
          tintHex: rng.nextFloat() > 0.5 ? 0xd2dcbe : 0xbbc9a0,
        };
        if (rng.nextFloat() < 0.55) edgeFerns.push(clump);
        else mossClumps.push(clump);
      }
    }

    const push = (b: InstancedMeshBatch | null): void => {
      if (b) this.batches.push(b);
    };
    push(makeBatch('sw.p3.rubbleRad', rubbleMesh, radRubbleMat, radRubble, false));
    push(makeBatch('sw.p3.rubbleDire', rubbleMesh, direRubbleMat, direRubble, false));
    push(makeBatch('sw.p3.mossEdge', mossMesh, mossEdgeMat, mossClumps, false));
    push(makeBatch('sw.iter2.edgeFerns', edgeFernMesh, edgeFernMat, edgeFerns, false));

    // Static depth-projected environment decals (soft weathered cracks + subtle damp seepage puddles)
    const crackSpots: readonly [number, number, number][] = [
      [-122, -2.5, 4.4],
      [-114, 1.5, 3.8],
      [-104, 3.2, 4.8],
      [-80, 0.5, 4.2],
      [-64, -2.2, 3.9],
      [-52, -1.8, 4.6],
      [-24, 1.4, 4.0],
      [24, -1.4, 4.0],
      [52, 1.8, 4.6],
      [64, 2.2, 3.9],
      [106, -2.8, 4.8],
      [114, -1.5, 3.8],
    ];
    for (let i = 0; i < crackSpots.length; i++) {
      const sp = crackSpots[i];
      if (!sp) continue;
      const [dx, dz, size] = sp;
      this.decals.push({
        id: `sw.p3.crack.${i}`,
        position: { x: dx, y: map.getHeightAt(dx, dz), z: dz },
        size: { x: size, y: 2.2, z: size },
        pattern: 'crack',
        color: { r: 0.055, g: 0.06, b: 0.05, a: 1 },
        opacity: 0.28 + (i % 3) * 0.04,
        angleFade: 0.5,
        layerOrder: 1,
      });
    }

    const puddleSpots: readonly [number, number, number][] = [
      [-18.5, -8.5, 3.2],
      [-18.5, 8.5, 3.2],
      [-98.0, 9.8, 3.0],
      [-118.0, -9.2, 3.4],
      [18.5, -8.5, 3.2],
      [18.5, 8.5, 3.2],
    ];
    for (let i = 0; i < puddleSpots.length; i++) {
      const sp = puddleSpots[i];
      if (!sp) continue;
      const [px, pz, size] = sp;
      this.decals.push({
        id: `sw.p3.puddle.${i}`,
        position: { x: px, y: map.getHeightAt(px, pz), z: pz },
        size: { x: size, y: 2.0, z: size },
        pattern: 'puddle',
        color: { r: 0.055, g: 0.072, b: 0.068, a: 1 },
        opacity: 0.2 + (i % 2) * 0.04,
        roughnessOverride: 0.34,
        wetnessBoost: 0.16,
        angleFade: 0.55,
        layerOrder: 2,
      });
    }
  }

  public getInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.batches;
  }

  public getEnvironmentDecals(): readonly DecalDesc[] {
    return this.decals;
  }

  public getVisibleEnvironmentDecals(
    camTargetX: number,
    enabled: boolean,
    maxHalfSpan = 58,
  ): readonly DecalDesc[] {
    const out = this.visibleDecals;
    out.length = 0;
    if (!enabled) return out;
    for (let i = 0; i < this.decals.length; i++) {
      const d = this.decals[i];
      if (!d) continue;
      if (Math.abs(d.position.x - camTargetX) <= maxHalfSpan) {
        out.push(d);
      }
    }
    return out;
  }
}
