import {
  createBoxGeometry,
  createConeGeometry,
  createCylinderGeometry,
  mergeMeshes,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, SeededRandom, Vector3 } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstanceTRS,
  type ForwardRenderer,
  type InstancedMeshBatch,
  type ProceduralMaterialPreset,
} from '@ure/renderer-core';
import type { CompiledMap } from '../sim/map-compiler';
import { buildDireCharredTreeMesh } from './env-assets/dire-vegetation-library';
import {
  buildCrimsonOrnamentalMapleMesh,
  buildMediumShrubMesh,
  createBotanicalLeafCardPbr,
} from './env-assets/vegetation-asset-library';
import { Stage1PbrTextureCache, type UploadedPbrTextureSet } from './stage1-pbr-cache';

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

export interface LandmarkLightAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface TransformEntry {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly tintHex?: number | undefined;
}

function makeBatch(
  id: string,
  mesh: ReturnType<ForwardRenderer['uploadMesh']>,
  material: Material,
  transforms: readonly TransformEntry[],
  castShadow = true,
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

function requirePrim(mesh: ReturnType<typeof createBoxGeometry>) {
  const p = mesh.primitives[0];
  if (!p) throw new Error(`Missing primitive in ${mesh.id}`);
  return p;
}

/**
 * Cleaned Radiant & Dire faction landmarks (zero road-overlapping lava patches,
 * zero duplicate walls colliding with `RoadBorderSystem`, zero walkable-road ribcages):
 * - Radiant: sculpted crimson focal maples, autumn shrubs, cyan crystal shrines, flush bronze floor inlays.
 * - Dire: off-road bone relics near deadwood roots, off-road mushroom clusters, extra charred dead trees,
 *   plus 2 subtle cliffside ember glow anchors paired with `Stage3CliffDetailsLayer` rock fractures.
 */
export class Stage1FactionLandmarks {
  private readonly batches: InstancedMeshBatch[] = [];
  private readonly cyanShrineAnchors: LandmarkLightAnchor[] = [];
  private readonly emberFissureAnchors: LandmarkLightAnchor[] = [];
  private readonly shrineCoreBatch: InstancedMeshBatch;
  private readonly shrineCoreData: Float32Array;
  private readonly shrineTransforms: TransformEntry[] = [];
  private animVersion = 1;

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    pbrCache?: Stage1PbrTextureCache,
    prebakedLeaves?: Partial<Record<'crimson-maple' | 'olive-shrub', UploadedPbrTextureSet>>,
  ) {
    const cache = pbrCache ?? new Stage1PbrTextureCache(renderer);
    const rng = new SeededRandom(0x5e7e11d);
    const zAxis = new Vector3(0, 0, 1);
    const xAxis = new Vector3(1, 0, 0);
    const unitScale = new Vector3(1, 1, 1);

    const crimsonMaple = buildCrimsonOrnamentalMapleMesh('sw.lm.crimsonMaple');
    const extraDeadTree = buildDireCharredTreeMesh('sw.lm.direCharred');
    const sakuraTrunkMesh = renderer.uploadMesh(crimsonMaple.trunk);
    const sakuraCanopyMesh = renderer.uploadMesh(crimsonMaple.canopy);
    const extraDeadMesh = renderer.uploadMesh(extraDeadTree.trunk);
    const autumnBushMesh = renderer.uploadMesh(buildMediumShrubMesh('sw.lm.autumnBush'));

    // Cyan crystal shrine cluster (Radiant rim landmark, well clear of modular parapet).
    const crystalBaseMesh = renderer.uploadMesh(
      mergeMeshes('sw.lm.crystalBase', 'sw.lm.crystalBase', [
        {
          primitive: requirePrim(
            createCylinderGeometry({
              radiusTop: 0.88,
              radiusBottom: 1.18,
              height: 0.34,
              radialSegments: 8,
            }),
          ),
          matrix: new Matrix4().makeTranslation(0, 0.17, 0),
        },
      ]),
    );
    const crystalCoreMesh = renderer.uploadMesh(
      mergeMeshes('sw.lm.crystalCore', 'sw.lm.crystalCore', [
        {
          primitive: requirePrim(
            createConeGeometry({ radius: 0.4, height: 2.25, radialSegments: 6 }),
          ),
          matrix: new Matrix4().compose(
            new Vector3(0, 1.24, 0),
            new Quaternion().fromAxisAngle(zAxis, 0.08),
            unitScale,
          ),
        },
        {
          primitive: requirePrim(
            createConeGeometry({ radius: 0.3, height: 1.55, radialSegments: 6 }),
          ),
          matrix: new Matrix4().compose(
            new Vector3(0.46, 0.88, 0.2),
            new Quaternion().fromAxisAngle(zAxis, -0.34),
            unitScale,
          ),
        },
        {
          primitive: requirePrim(
            createConeGeometry({ radius: 0.28, height: 1.38, radialSegments: 6 }),
          ),
          matrix: new Matrix4().compose(
            new Vector3(-0.42, 0.78, -0.22),
            new Quaternion().fromAxisAngle(xAxis, 0.28),
            unitScale,
          ),
        },
        {
          primitive: requirePrim(
            createConeGeometry({ radius: 0.22, height: 0.98, radialSegments: 5 }),
          ),
          matrix: new Matrix4().compose(
            new Vector3(0.18, 0.62, -0.45),
            new Quaternion().fromAxisAngle(xAxis, -0.36),
            unitScale,
          ),
        },
      ]),
    );

    // Flush sunken bronze/jade Radiant floor sun-crest medallion.
    const medalDiscMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 1.88,
        radiusBottom: 1.94,
        height: 0.04,
        radialSegments: 28,
        id: 'sw.lm.medalDisc',
      }),
    );

    // Off-road bleached skeletal relic near Dire charred deadwood trees.
    const ribParts: { primitive: ReturnType<typeof requirePrim>; matrix: Matrix4 }[] = [
      {
        primitive: requirePrim(createBoxGeometry({ width: 1.8, height: 0.11, depth: 0.12 })),
        matrix: new Matrix4().makeTranslation(0, 0.06, 0),
      },
    ];
    for (let r = -2; r <= 2; r++) {
      const rx = r * 0.32;
      for (const side of [-1, 1]) {
        ribParts.push({
          primitive: requirePrim(createBoxGeometry({ width: 0.08, height: 0.52, depth: 0.09 })),
          matrix: new Matrix4().compose(
            new Vector3(rx, 0.24, side * 0.32),
            new Quaternion().fromAxisAngle(xAxis, side * 0.52),
            unitScale,
          ),
        });
      }
    }
    const ribcageMesh = renderer.uploadMesh(
      mergeMeshes('sw.lm.ribcage', 'sw.lm.ribcage', ribParts),
    );

    const mushroomMesh = renderer.uploadMesh(
      mergeMeshes('sw.lm.mushroom', 'sw.lm.mushroom', [
        {
          primitive: requirePrim(
            createCylinderGeometry({
              radiusTop: 0.05,
              radiusBottom: 0.07,
              height: 0.34,
              radialSegments: 6,
            }),
          ),
          matrix: new Matrix4().makeTranslation(0, 0.17, 0),
        },
        {
          primitive: requirePrim(
            createConeGeometry({ radius: 0.26, height: 0.16, radialSegments: 8 }),
          ),
          matrix: new Matrix4().makeTranslation(0, 0.38, 0),
        },
        {
          primitive: requirePrim(
            createCylinderGeometry({
              radiusTop: 0.035,
              radiusBottom: 0.05,
              height: 0.24,
              radialSegments: 6,
            }),
          ),
          matrix: new Matrix4().makeTranslation(0.24, 0.12, 0.16),
        },
        {
          primitive: requirePrim(
            createConeGeometry({ radius: 0.18, height: 0.12, radialSegments: 7 }),
          ),
          matrix: new Matrix4().makeTranslation(0.24, 0.28, 0.16),
        },
      ]),
    );

    const uploadPbr = (id: string, preset: ProceduralMaterialPreset, size = 256) =>
      cache.getOrUpload(id, preset, size);
    const limestoneTex = uploadPbr('sw.lm.limestone', 'carved-sanctuary-limestone');
    const medalTex = uploadPbr('sw.lm.medal', 'verdigris-sun-inlay');
    const crimsonTex =
      prebakedLeaves?.['crimson-maple'] ??
      createBotanicalLeafCardPbr(renderer, 'sw.p2.crimsonMaple', 'crimson-maple', 256);
    const autumnShrubTex =
      prebakedLeaves?.['olive-shrub'] ??
      createBotanicalLeafCardPbr(renderer, 'sw.p2.autumnShrub', 'olive-shrub', 256);
    const deadwoodTex = uploadPbr('sw.lm.deadwood', 'charred-deadwood-bark');

    const sakuraBarkMat = new Material({
      id: 'sw.lm.mat.sakuraBark',
      shadingModel: 'pbr',
      baseColor: colorLin(0x3e322b),
      roughness: 0.94,
      metallic: 0,
    });
    const sakuraCanopyMat = new Material({
      id: 'sw.lm.mat.sakuraCanopy',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: crimsonTex.albedo,
      normalTexture: crimsonTex.normal,
      normalScale: 1.0,
      metallicRoughnessTexture: crimsonTex.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.86,
      metallic: 0,
      subsurface: { strength: 0.5, color: colorLin(0xc44828), power: 3.0, distortion: 0.4 },
      foliageWind: {
        trunkStrength: 0.08,
        branchStrength: 0.1,
        flutterStrength: 0.08,
        treeHeight: 6.0,
        phaseOffset: 1.3,
      },
    });
    const autumnBushMat = new Material({
      id: 'sw.lm.mat.autumnBush',
      shadingModel: 'pbr',
      baseColor: colorLin(0xc67848),
      baseColorTexture: autumnShrubTex.albedo,
      normalTexture: autumnShrubTex.normal,
      normalScale: 0.95,
      metallicRoughnessTexture: autumnShrubTex.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.86,
      metallic: 0,
      castShadow: false,
    });
    const crystalBaseMat = new Material({
      id: 'sw.lm.mat.crystalBase',
      shadingModel: 'pbr',
      baseColor: colorLin(0x88a4a6),
      baseColorTexture: limestoneTex.albedo,
      normalTexture: limestoneTex.normal,
      normalScale: 0.95,
      roughness: 0.82,
      metallic: 0.08,
    });
    const crystalCoreMat = new Material({
      id: 'sw.lm.mat.crystalCore',
      shadingModel: 'unlit',
      baseColor: colorLin(0x52e0fa),
      castShadow: false,
      receiveShadow: false,
    });
    const medalDiscMat = new Material({
      id: 'sw.lm.mat.medalDisc',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: medalTex.albedo,
      normalTexture: medalTex.normal,
      normalScale: 1.15,
      metallicRoughnessTexture: medalTex.mr,
      roughness: 0.7,
      metallic: 0.45,
      castShadow: false,
    });
    const boneMat = new Material({
      id: 'sw.lm.mat.bone',
      shadingModel: 'pbr',
      baseColor: colorLin(0xc2b59e),
      roughness: 0.88,
      metallic: 0,
    });
    const mushroomMat = new Material({
      id: 'sw.lm.mat.mushroom',
      shadingModel: 'pbr',
      baseColor: colorLin(0xa8647c),
      roughness: 0.78,
      metallic: 0,
    });
    const direBarkMat = new Material({
      id: 'sw.lm.mat.direBark',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: deadwoodTex.albedo,
      normalTexture: deadwoodTex.normal,
      normalScale: 1.2,
      metallicRoughnessTexture: deadwoodTex.mr,
      roughness: 0.92,
      metallic: 0.02,
    });

    const sakuras: TransformEntry[] = [];
    const sakuraTints = [0xffffff, 0xe8d0c8, 0xd8b8ae] as const;
    const autumnBushes: TransformEntry[] = [];
    const shrineBases: TransformEntry[] = [];
    const medallions: TransformEntry[] = [];
    const ribcages: TransformEntry[] = [];
    const mushrooms: TransformEntry[] = [];
    const extraDeads: TransformEntry[] = [];

    // Sparse focal crimson ornamental maples framing Radiant rim overlooks (well outside parapet)
    const mapleSpots: readonly [number, number][] = [
      [-24.5, 16.5],
      [-48.0, -16.8],
      [-89.5, -13.6],
      [-102.5, -16.8],
      [-114.0, 17.6],
    ];
    for (let i = 0; i < mapleSpots.length; i++) {
      const sp = mapleSpots[i];
      if (!sp) continue;
      const [sx, sz] = sp;
      if (map.isWalkable(sx, sz)) continue;
      const sy = map.getHeightAt(sx, sz);
      if (sy < -3.8) continue;
      const sc = 0.92 + rng.nextFloat() * 0.28;
      sakuras.push({
        x: sx,
        y: sy - 0.1,
        z: sz,
        yaw: rng.nextFloat() * Math.PI * 2,
        sx: sc,
        sy: sc,
        sz: sc,
        tintHex: sakuraTints[i % sakuraTints.length],
      });
    }

    for (const side of [-1, 1]) {
      // Muted rust/olive autumn bushes clustered near Radiant focal maples/pines (off-road)
      for (const bx of [-24.5, -47.5]) {
        const bz = side * (16.2 + rng.nextFloat() * 1.4);
        if (map.isWalkable(bx, bz)) continue;
        const by = map.getHeightAt(bx, bz);
        if (by < -3.4) continue;
        autumnBushes.push({
          x: bx,
          y: by - 0.04,
          z: bz,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: 0.95,
          sy: 0.88,
          sz: 0.95,
          tintHex: rng.nextFloat() < 0.5 ? 0x7a4228 : 0x556433,
        });
      }

      // Glowing cyan crystal shrines flanking Radiant's river terrace (clear of RoadBorderSystem)
      const sx = -22.5;
      const sz = side * 15.2;
      if (!map.isWalkable(sx, sz)) {
        const sy = map.getHeightAt(sx, sz);
        shrineBases.push({ x: sx, y: sy - 0.16, z: sz, yaw: side * 0.4, sx: 1, sy: 1, sz: 1 });
        this.shrineTransforms.push({
          x: sx,
          y: sy - 0.16,
          z: sz,
          yaw: side * 0.4,
          sx: 1,
          sy: 1,
          sz: 1,
        });
        this.cyanShrineAnchors.push({ x: sx, y: sy + 1.25, z: sz });
      }

      // Extra crooked charred dead trees framing Dire's slate rim (strictly off-road)
      for (const dx of [24.0, 48.0, 64.0]) {
        const dz = side * (16.8 + rng.nextFloat() * 1.8);
        if (map.isWalkable(dx, dz)) continue;
        const dy = map.getHeightAt(dx, dz);
        if (dy < -4.2) continue;
        const sc = 0.88 + rng.nextFloat() * 0.42;
        extraDeads.push({
          x: dx,
          y: dy - 0.12,
          z: dz,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: sc,
          sy: sc * 1.08,
          sz: sc,
        });

        // Organic mushroom clusters tucked beside Dire deadwood roots (strictly off-road)
        for (let k = 0; k < 2; k++) {
          const mx = dx + (rng.nextFloat() - 0.5) * 2.2;
          const mz = dz + (rng.nextFloat() - 0.5) * 1.8;
          if (map.isWalkable(mx, mz)) continue;
          const my = map.getHeightAt(mx, mz);
          if (my < -1.8) continue;
          mushrooms.push({
            x: mx,
            y: my - 0.04,
            z: mz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 0.85 + rng.nextFloat() * 0.45,
            sy: 0.8 + rng.nextFloat() * 0.4,
            sz: 0.85 + rng.nextFloat() * 0.45,
            tintHex: rng.nextFloat() < 0.5 ? 0x8e5668 : 0xb8768c,
          });
        }
      }
    }

    // 2 subtle weathered bone/root relics strictly off-road next to charred Dire deadwood
    for (const [bx, bz, byaw] of [
      [31.5, -16.2, 0.42],
      [60.5, 16.4, -0.55],
    ] as const) {
      if (map.isWalkable(bx, bz)) continue;
      const by = map.getHeightAt(bx, bz);
      if (by < -3.6) continue;
      ribcages.push({ x: bx, y: by - 0.06, z: bz, yaw: byaw, sx: 0.92, sy: 0.92, sz: 0.92 });
    }

    // Flush sunken bronze Radiant floor medallions.
    for (const [mx, mz] of [
      [-19.5, 0],
      [-52.0, 0],
      [-94.0, -6.2],
      [-94.0, 6.2],
    ] as const) {
      medallions.push({
        x: mx,
        y: map.getHeightAt(mx, mz) + 0.045,
        z: mz,
        yaw: 0,
        sx: 1,
        sy: 1,
        sz: 1,
      });
    }

    // Subtle warm cliffside ember glow anchors tied to Dire cliff fracture pockets (off-road!)
    this.emberFissureAnchors.push({ x: 30.0, y: -5.5, z: -17.5 }, { x: 58.0, y: -5.5, z: 17.5 });

    const push = (b: InstancedMeshBatch | null): void => {
      if (b) this.batches.push(b);
    };
    push(makeBatch('sw.lm.sakuraTrunk', sakuraTrunkMesh, sakuraBarkMat, sakuras));
    push(makeBatch('sw.lm.sakuraCanopy', sakuraCanopyMesh, sakuraCanopyMat, sakuras, false));
    push(makeBatch('sw.lm.autumnBushes', autumnBushMesh, autumnBushMat, autumnBushes, false));
    push(makeBatch('sw.lm.shrineBases', crystalBaseMesh, crystalBaseMat, shrineBases, false));
    push(makeBatch('sw.lm.medalDiscs', medalDiscMesh, medalDiscMat, medallions, false));
    push(makeBatch('sw.lm.ribcages', ribcageMesh, boneMat, ribcages, false));
    push(makeBatch('sw.lm.mushrooms', mushroomMesh, mushroomMat, mushrooms, false));
    push(makeBatch('sw.lm.extraDeads', extraDeadMesh, direBarkMat, extraDeads, false));

    this.shrineCoreData = new Float32Array(this.shrineTransforms.length * MESH_INSTANCE_FLOATS);
    this.shrineCoreBatch = {
      id: 'sw.lm.shrineCores',
      mesh: crystalCoreMesh,
      material: crystalCoreMat,
      instanceData: this.shrineCoreData,
      instanceCount: this.shrineTransforms.length,
      castShadow: false,
      version: 1,
    };
    this.updatePulse(0);
    if (this.shrineTransforms.length > 0) this.batches.push(this.shrineCoreBatch);
  }

  public getCyanShrineAnchors(): readonly LandmarkLightAnchor[] {
    return this.cyanShrineAnchors;
  }

  public getEmberFissureAnchors(): readonly LandmarkLightAnchor[] {
    return this.emberFissureAnchors;
  }

  public getInstancedBatches(simTimeSec: number): readonly InstancedMeshBatch[] {
    this.updatePulse(simTimeSec);
    return this.batches;
  }

  private updatePulse(t: number): void {
    this.animVersion++;
    for (let i = 0; i < this.shrineTransforms.length; i++) {
      const s = this.shrineTransforms[i];
      if (!s) continue;
      const pulse = 0.98 + Math.sin(t * 2.2 + i * 1.4) * 0.035;
      packMeshInstanceTRS(
        this.shrineCoreData,
        i,
        { x: s.x, y: s.y, z: s.z },
        s.yaw,
        s.sx * pulse,
        s.sy * (1 + (pulse - 1) * 0.7),
        s.sz * pulse,
      );
    }
    this.shrineCoreBatch.version = this.animVersion;
  }
}
