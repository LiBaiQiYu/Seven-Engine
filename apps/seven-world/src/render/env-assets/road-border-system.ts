import {
  createBoxGeometry,
  createConeGeometry,
  createCylinderGeometry,
  mergeMeshes,
  type Mesh,
  type MeshPrimitive,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, SeededRandom } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstanceTRS,
  type ForwardRenderer,
  type InstancedMeshBatch,
} from '@ure/renderer-core';
import type { CompiledMap } from '../../sim/map-compiler';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';

export type BorderModuleKind = 'straight' | 'corner' | 'end' | 'pillar' | 'broken' | 'cliff-edge';

export interface BorderBrazierAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly team: 'blue' | 'red';
}

export interface BorderBannerAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly team: 'blue' | 'red';
}

export interface BorderRubbleOrigin {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly team: 'blue' | 'red';
}

export interface PlacedBorderModuleInfo {
  readonly x: number;
  readonly z: number;
  readonly kind: BorderModuleKind;
}

interface ModuleTransform {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly tintHex?: number | undefined;
}

interface OccupancyDisc {
  readonly x: number;
  readonly z: number;
  readonly r: number;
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
  transforms: readonly ModuleTransform[],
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

/** 1. Straight carved ashlar parapet (`3.4m` wide, `0.78m` above grade + `-1.4m` deep footing). */
export function buildStraightBorderSegment(id: string): Mesh {
  return mergeMeshes(id, id, [
    // Deep subterranean stone foundation skirt (prevents floating on curved cliff rims)
    {
      primitive: reqPrim(createBoxGeometry({ width: 3.4, height: 1.4, depth: 0.72 })),
      matrix: new Matrix4().makeTranslation(0, -0.7, 0),
    },
    // Main low carved parapet wall
    {
      primitive: reqPrim(createBoxGeometry({ width: 3.4, height: 0.72, depth: 0.68 })),
      matrix: new Matrix4().makeTranslation(0, 0.36, 0),
    },
    // Overhanging molded coping slab
    {
      primitive: reqPrim(createBoxGeometry({ width: 3.46, height: 0.14, depth: 0.8 })),
      matrix: new Matrix4().makeTranslation(0, 0.79, 0),
    },
  ]);
}

/** 2. L-shaped chamfered corner stone elbow joining perpendicular/angled runs (`-1.5m` footing). */
export function buildCornerBorderSegment(id: string): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.6, height: 1.5, depth: 1.6 })),
      matrix: new Matrix4().makeTranslation(0, -0.75, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.56, height: 0.82, depth: 1.56 })),
      matrix: new Matrix4().makeTranslation(0, 0.41, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.72, height: 0.16, depth: 1.72 })),
      matrix: new Matrix4().makeTranslation(0, 0.89, 0),
    },
  ]);
}

/** 3. Stepped tapered stone terminal curb ending runs cleanly before ramps/water/cliffs. */
export function buildEndBorderSegment(id: string): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.8, height: 1.4, depth: 0.7 })),
      matrix: new Matrix4().makeTranslation(0, -0.7, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.96, height: 0.78, depth: 0.68 })),
      matrix: new Matrix4().makeTranslation(-0.42, 0.39, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.04, height: 0.12, depth: 0.78 })),
      matrix: new Matrix4().makeTranslation(-0.4, 0.82, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.88, height: 0.34, depth: 0.66 })),
      matrix: new Matrix4().makeTranslation(0.46, 0.17, 0),
    },
  ]);
}

/** 4. Monumental square stone brazier pilaster (`1.26m` wide, cornice top at `y=+1.52m`, `-1.8m` base). */
export function buildPillarBorderSegment(id: string): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.38, height: 1.8, depth: 1.38 })),
      matrix: new Matrix4().makeTranslation(0, -0.9, 0),
    },
    // Stepped plinth collar
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.42, height: 0.24, depth: 1.42 })),
      matrix: new Matrix4().makeTranslation(0, 0.12, 0),
    },
    // Carved main shaft
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.18, height: 1.14, depth: 1.18 })),
      matrix: new Matrix4().makeTranslation(0, 0.8, 0),
    },
    // Wide cornice cap supporting braziers solidly flush
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.48, height: 0.2, depth: 1.48 })),
      matrix: new Matrix4().makeTranslation(0, 1.42, 0),
    },
  ]);
}

/** 5. Weathered crumbled parapet (`3.2m` wide, stepped middle breach down to `0.24m`, `-1.4m` footing). */
export function buildBrokenBorderSegment(id: string): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createBoxGeometry({ width: 3.2, height: 1.4, depth: 0.7 })),
      matrix: new Matrix4().makeTranslation(0, -0.7, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.92, height: 0.74, depth: 0.68 })),
      matrix: new Matrix4().makeTranslation(-1.14, 0.37, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.98, height: 0.13, depth: 0.78 })),
      matrix: new Matrix4().makeTranslation(-1.12, 0.78, 0),
    },
    // Crumbled low middle core
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.42, height: 0.24, depth: 0.62 })),
      matrix: new Matrix4().makeTranslation(0, 0.12, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.86, height: 0.6, depth: 0.66 })),
      matrix: new Matrix4().makeTranslation(1.16, 0.3, 0),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.64, height: 0.16, depth: 0.7 })),
      matrix: new Matrix4().compose(
        { x: 1.06, y: 0.64, z: 0.04 },
        new Quaternion().fromEuler(0, 0, -0.14),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}

/** 6. Sculpted angular natural cliff-rim rock outcrop rooted `-1.8m` into the cliff brow. */
export function buildCliffEdgeRockModule(id: string): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(
        createCylinderGeometry({
          radiusTop: 0.85,
          radiusBottom: 1.38,
          height: 2.35,
          radialSegments: 6,
        }),
      ),
      matrix: new Matrix4().compose(
        { x: -0.25, y: -0.62, z: 0.05 },
        new Quaternion().fromEuler(0.12, 0.35, -0.08),
        { x: 1.12, y: 1.0, z: 0.86 },
      ),
    },
    {
      primitive: reqPrim(createConeGeometry({ radius: 0.92, height: 1.9, radialSegments: 5 })),
      matrix: new Matrix4().compose(
        { x: 0.65, y: -0.58, z: -0.1 },
        new Quaternion().fromEuler(-0.18, 1.15, 0.12),
        { x: 1.0, y: 1.0, z: 0.78 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 1.9, height: 1.1, depth: 1.35 })),
      matrix: new Matrix4().makeTranslation(0.1, -1.25, 0),
    },
  ]);
}

function traceBoundaryRim(
  map: CompiledMap,
  x: number,
  side: -1 | 1,
  zMin: number,
  zMax: number,
): number | null {
  for (let z = zMin; z <= zMax; z += 0.25) {
    if (!map.isWalkable(x, side * z)) return z;
  }
  return null;
}

/**
 * Terrain-following modular road border engine (zero simulation coupling):
 * - Replaces ad-hoc floating walls and duplicate corner blocks with 6 grounded modules
 * - Automatically falls back to `cliff-edge` natural rock outcrops on steep/curved terrain
 * - Guarantees spatial non-overlap and `!map.isWalkable(x, z)` placement across all modules
 */
export class RoadBorderSystem {
  private readonly batches: InstancedMeshBatch[] = [];
  private readonly brazierAnchors: BorderBrazierAnchor[] = [];
  private readonly bannerAnchors: BorderBannerAnchor[] = [];
  private readonly rubbleOrigins: BorderRubbleOrigin[] = [];
  private readonly placedModules: PlacedBorderModuleInfo[] = [];
  private readonly occupancy: OccupancyDisc[] = [];

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    bastionTex: UploadedPbrTextureSet,
    direRockTex: UploadedPbrTextureSet,
    canyonRockTex?: UploadedPbrTextureSet,
  ) {
    const rng = new SeededRandom(0xb07de202);
    const straightMesh = renderer.uploadMesh(buildStraightBorderSegment('sw.brd.straight'));
    const cornerMesh = renderer.uploadMesh(buildCornerBorderSegment('sw.brd.corner'));
    const endMesh = renderer.uploadMesh(buildEndBorderSegment('sw.brd.end'));
    const pillarMesh = renderer.uploadMesh(buildPillarBorderSegment('sw.brd.pillar'));
    const brokenMesh = renderer.uploadMesh(buildBrokenBorderSegment('sw.brd.broken'));
    const cliffRockMesh = renderer.uploadMesh(buildCliffEdgeRockModule('sw.brd.cliffEdge'));

    const radMat = new Material({
      id: 'sw.brd.mat.rad',
      shadingModel: 'pbr',
      baseColor: colorLin(0xb8b5aa),
      baseColorTexture: bastionTex.albedo,
      normalTexture: bastionTex.normal,
      normalScale: 1.35,
      metallicRoughnessTexture: bastionTex.mr,
      uvScale: [1.5, 1.0],
      roughness: 0.86,
      metallic: 0.03,
      castShadow: true,
      receiveShadow: true,
    });
    const direMat = new Material({
      id: 'sw.brd.mat.dire',
      shadingModel: 'pbr',
      baseColor: colorLin(0x6e7078),
      baseColorTexture: direRockTex.albedo,
      normalTexture: direRockTex.normal,
      normalScale: 1.4,
      metallicRoughnessTexture: direRockTex.mr,
      uvScale: [1.4, 1.0],
      roughness: 0.86,
      metallic: 0.06,
      castShadow: true,
      receiveShadow: true,
    });
    const cliffRockTex = canyonRockTex ?? direRockTex;
    const stoneTintMat = new Material({
      id: 'sw.brd.mat.stoneTint',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: bastionTex.albedo,
      normalTexture: bastionTex.normal,
      normalScale: 1.35,
      metallicRoughnessTexture: bastionTex.mr,
      uvScale: [1.5, 1.0],
      roughness: 0.86,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: true,
    });
    const cliffRockTintMat = new Material({
      id: 'sw.brd.mat.cliffRockTint',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: cliffRockTex.albedo,
      normalTexture: cliffRockTex.normal,
      normalScale: 1.35,
      metallicRoughnessTexture: cliffRockTex.mr,
      uvScale: [1.2, 1.2],
      roughness: 0.89,
      metallic: 0.03,
      castShadow: false,
      receiveShadow: true,
    });

    const lists: Record<'blue' | 'red', Record<BorderModuleKind, ModuleTransform[]>> = {
      blue: { straight: [], corner: [], end: [], pillar: [], broken: [], 'cliff-edge': [] },
      red: { straight: [], corner: [], end: [], pillar: [], broken: [], 'cliff-edge': [] },
    };

    const tryOccupy = (x: number, z: number, r: number): boolean => {
      for (let i = 0; i < this.occupancy.length; i++) {
        const d = this.occupancy[i];
        if (!d) continue;
        if (Math.hypot(x - d.x, z - d.z) < d.r + r) return false;
      }
      this.occupancy.push({ x, z, r });
      return true;
    };

    const pushModule = (
      team: 'blue' | 'red',
      kind: BorderModuleKind,
      x: number,
      y: number,
      z: number,
      yaw: number,
      sx = 1,
      sy = 1,
      sz = 1,
      occRadius = 0.55,
      tintHex?: number,
    ): boolean => {
      if (map.isWalkable(x, z)) return false;
      if (!tryOccupy(x, z, occRadius)) return false;
      lists[team][kind].push({ x, y, z, yaw, sx, sy, sz, tintHex });
      this.placedModules.push({ x, z, kind });
      return true;
    };

    // 1. Bridgehead corner brazier pilasters capping `buildCenterBridgeMeshes` at x=±10.2, z=±5.56
    for (const xSign of [-1, 1] as const) {
      const team: 'blue' | 'red' = xSign < 0 ? 'blue' : 'red';
      for (const zSign of [-1, 1] as const) {
        const px = xSign * 10.2;
        const pz = zSign * 5.56;
        const py = 0.0; // Flush with bridge deck (deep -1.8m footing anchors firmly into river bed)
        if (pushModule(team, 'pillar', px, py, pz, 0, 1.0, 1.0, 1.0, 0.7)) {
          this.brazierAnchors.push({ x: px, y: py + 1.52, z: pz, team });
          // Ground banner pole base solidly inside wingwall step 1 masonry (x=±11.4, z=±5.56, top y=+0.635)
          this.bannerAnchors.push({
            x: xSign * 11.4,
            y: py + 0.05,
            z: pz,
            yaw: zSign < 0 ? Math.PI : 0,
            team,
          });
        }
      }
    }

    // 2. Outer river-cliff retaining curbs flanking the waterfall lip (leaving ramps & spillway open)
    for (const xSign of [-1, 1] as const) {
      const team: 'blue' | 'red' = xSign < 0 ? 'blue' : 'red';
      for (const zSign of [-1, 1] as const) {
        const rx = xSign * 7.8;
        const rz = zSign * 17.85;
        const ry = map.getHeightAt(rx, rz);
        if (!map.isWalkable(rx, rz)) {
          pushModule(
            team,
            'cliff-edge',
            rx,
            Math.max(-1.6, ry + 0.15),
            rz,
            xSign * 0.4,
            0.95,
            0.85,
            0.85,
            0.75,
          );
        }
      }
    }

    // 3. Main Lane terrain-following borders (|x| in [20.5, 79.5])
    const laneSpan = 3.4;
    for (const xSign of [-1, 1] as const) {
      const team: 'blue' | 'red' = xSign < 0 ? 'blue' : 'red';
      for (const zSign of [-1, 1] as const) {
        let spanIdx = 0;
        for (let ax = 20.5; ax <= 79.5; ax += laneSpan) {
          const x = xSign * ax;
          const xPrev = xSign * Math.max(19.0, ax - laneSpan * 0.5);
          const xNext = xSign * Math.min(81.0, ax + laneSpan * 0.5);
          const rPrev = traceBoundaryRim(map, xPrev, zSign, 8.0, 18.0);
          const rCurr = traceBoundaryRim(map, x, zSign, 8.0, 18.0);
          const rNext = traceBoundaryRim(map, xNext, zSign, 8.0, 18.0);
          if (rCurr === null || rPrev === null || rNext === null) {
            spanIdx++;
            continue;
          }
          const rimZ = zSign * (rCurr + 0.22);
          const zPrev = zSign * (rPrev + 0.22);
          const zNext = zSign * (rNext + 0.22);
          const yPrev = map.getHeightAt(xPrev, zPrev);
          const yCurr = map.getHeightAt(x, rimZ);
          const yNext = map.getHeightAt(xNext, zNext);
          const deckY = map.getHeightAt(x, zSign * Math.max(4.0, rCurr - 0.75));
          const placeY = Math.max(yCurr, deckY - 0.14);
          const dx = xNext - xPrev;
          const dz = zNext - zPrev;
          const slopeDZ = Math.abs(dz / Math.max(0.1, Math.abs(dx)));
          const slopeDY = Math.abs(yNext - yPrev);
          const yaw = Math.atan2(-dz, dx);
          const segLen = Math.hypot(dx, dz);

          // Automatic fallback to natural cliff-edge rock on steep/curving slopes or low drop-offs
          if (slopeDY > 0.65 || slopeDZ > 0.65 || deckY < -1.2) {
            pushModule(team, 'cliff-edge', x, yCurr + 0.15, rimZ, yaw + 0.2, 1.0, 0.92, 0.92, 0.8);
          } else if (ax <= 23.0 || ax >= 77.0) {
            const endYaw = ax <= 23.0 ? yaw : yaw + Math.PI;
            pushModule(team, 'end', x, placeY, rimZ, endYaw, 1.0, 1.0, 1.0, 0.65);
          } else if (spanIdx > 0 && spanIdx % 4 === 0) {
            if (pushModule(team, 'pillar', x, placeY, rimZ, yaw, 1.0, 1.0, 1.0, 0.62)) {
              // Mount braziers on alternate lane pilasters for warm framing
              if (ax >= 32 && ax <= 68 && (spanIdx / 4) % 2 === 1) {
                this.brazierAnchors.push({ x, y: placeY + 1.52, z: rimZ, team });
              }
            }
          } else if (rng.nextFloat() < 0.15) {
            if (pushModule(team, 'broken', x, placeY, rimZ, yaw, 1.0, 1.0, 1.0, 0.9)) {
              this.rubbleOrigins.push({
                x: x + (rng.nextFloat() - 0.5) * 0.8,
                y: placeY,
                z: zSign * (rCurr + 0.18),
                team,
              });
            }
          } else {
            const sx = Math.min(1.18, Math.max(0.88, segLen / laneSpan));
            pushModule(team, 'straight', x, placeY, rimZ, yaw, sx, 1.0, 1.0, 0.85);
          }
          spanIdx++;
        }
      }
    }

    // 4. Base Ramp Approaches (|x| in [81.5, 92.5], climbing 0.0 -> +2.4m: pillars + stepped cliff rocks)
    for (const xSign of [-1, 1] as const) {
      const team: 'blue' | 'red' = xSign < 0 ? 'blue' : 'red';
      for (const zSign of [-1, 1] as const) {
        // Foot pillar (strictly outside ramp walkable edge z=7.0)
        const footX = xSign * 83.2;
        const footZ = zSign * 8.1;
        const footY = map.getHeightAt(footX, footZ);
        if (
          pushModule(team, 'pillar', footX, Math.max(0.0, footY), footZ, 0, 1.0, 1.0, 1.0, 0.65)
        ) {
          this.brazierAnchors.push({ x: footX, y: Math.max(0.0, footY) + 1.52, z: footZ, team });
          this.bannerAnchors.push({
            x: footX,
            y: Math.max(0.0, footY) - 0.15,
            z: footZ + zSign * 0.9,
            yaw: zSign < 0 ? Math.PI : 0,
            team,
          });
        }
        // Crest pillar framing top of ramp
        const crestX = xSign * 91.2;
        const crestZ = zSign * 8.1;
        const crestY = Math.max(2.0, map.getHeightAt(crestX, crestZ));
        if (pushModule(team, 'pillar', crestX, crestY, crestZ, 0, 1.0, 1.0, 1.0, 0.65)) {
          this.brazierAnchors.push({ x: crestX, y: crestY + 1.52, z: crestZ, team });
        }
        // Stepped natural rock transitions flanking the climbing ramp (no floating straight beams)
        for (const rx of [85.8, 88.6]) {
          const wx = xSign * rx;
          const wz = zSign * 8.4;
          const wy = map.getHeightAt(wx, wz);
          pushModule(team, 'cliff-edge', wx, wy + 0.18, wz, xSign * 0.2, 0.96, 0.95, 0.92, 0.72);
        }
      }
    }

    // 5. Base Highground Perimeter (|x| in [94.8, 140.5] + rear wall x = ±144.6 + rounded corners)
    for (const xSign of [-1, 1] as const) {
      const team: 'blue' | 'red' = xSign < 0 ? 'blue' : 'red';
      for (const zSign of [-1, 1] as const) {
        // Rounded front & rear corner bastion pilasters (holding corner braziers)
        for (const [cx, cz] of [
          [93.2, 13.85],
          [143.1, 14.05],
        ] as const) {
          const px = xSign * cx;
          const pz = zSign * cz;
          const py = Math.max(2.25, map.getHeightAt(px, pz) + 0.4);
          if (pushModule(team, 'pillar', px, py, pz, 0.785, 1.15, 1.05, 1.15, 0.75)) {
            this.brazierAnchors.push({ x: px, y: py + 1.59, z: pz, team });
          }
        }
        // Front vertical cheek wall curving beside base ramp (x ≈ ±91.6, |z| ∈ [9.8, 12.2])
        const chkX = xSign * 91.6;
        const chkZ = zSign * 11.2;
        pushModule(
          team,
          'corner',
          chkX,
          Math.max(1.5, map.getHeightAt(chkX, chkZ) + 0.35),
          chkZ,
          0,
          1,
          1,
          1,
          0.72,
        );

        // Long straight base north/south rim run
        let spanIdx = 0;
        for (let ax = 98.2; ax <= 139.0; ax += laneSpan) {
          const x = xSign * ax;
          const rCurr = traceBoundaryRim(map, x, zSign, 11.5, 17.5);
          if (rCurr === null) {
            spanIdx++;
            continue;
          }
          const rimZ = zSign * (rCurr + 0.22);
          const yCurr = map.getHeightAt(x, rimZ);
          const deckY = map.getHeightAt(x, zSign * Math.max(4.0, rCurr - 0.75));
          const placeY = Math.max(yCurr, deckY - 0.14);
          const yaw = xSign < 0 ? 0 : Math.PI;
          if (deckY < 0.8) {
            pushModule(team, 'cliff-edge', x, yCurr + 0.25, rimZ, yaw, 1.0, 0.9, 0.9, 0.75);
          } else if (spanIdx > 0 && spanIdx % 4 === 0) {
            if (pushModule(team, 'pillar', x, placeY, rimZ, yaw, 1.0, 1.0, 1.0, 0.65)) {
              if (spanIdx === 4 || spanIdx === 8) {
                this.bannerAnchors.push({
                  x,
                  y: placeY - 0.12,
                  z: rimZ + zSign * 0.85,
                  yaw: zSign < 0 ? Math.PI : 0,
                  team,
                });
              }
            }
          } else if (rng.nextFloat() < 0.14) {
            if (pushModule(team, 'broken', x, placeY, rimZ, yaw, 1.0, 1.0, 1.0, 0.88)) {
              this.rubbleOrigins.push({
                x: x + (rng.nextFloat() - 0.5) * 0.7,
                y: placeY,
                z: zSign * (rCurr + 0.18),
                team,
              });
            }
          } else {
            pushModule(team, 'straight', x, placeY, rimZ, yaw, 1.02, 1.0, 1.0, 0.82);
          }
          spanIdx++;
        }
      }

      // Rear end wall behind fountain courtyard
      const endX = xSign * 144.6;
      for (const rz of [-9.2, -5.8, -2.4, 2.4, 5.8, 9.2]) {
        const y = map.getHeightAt(endX, rz);
        if (y < 0.8) continue;
        const kind: BorderModuleKind = Math.abs(rz) === 2.4 ? 'pillar' : 'straight';
        pushModule(team, kind, endX, y, rz, Math.PI * 0.5, 1.0, 1.0, 1.0, 0.65);
      }
    }

    const push = (b: InstancedMeshBatch | null): void => {
      if (b) this.batches.push(b);
    };
    const tintJoin = (
      radList: readonly ModuleTransform[],
      direList: readonly ModuleTransform[],
      radTint: number,
      direTint: number,
    ): ModuleTransform[] => [
      ...radList.map((t) => ({ ...t, tintHex: radTint })),
      ...direList.map((t) => ({ ...t, tintHex: direTint })),
    ];
    push(makeBatch('sw.brd.radStraight', straightMesh, radMat, lists.blue.straight, true));
    push(makeBatch('sw.brd.direStraight', straightMesh, direMat, lists.red.straight, true));
    push(makeBatch('sw.brd.radPillar', pillarMesh, radMat, lists.blue.pillar, true));
    push(makeBatch('sw.brd.direPillar', pillarMesh, direMat, lists.red.pillar, true));
    push(
      makeBatch(
        'sw.brd.corner',
        cornerMesh,
        stoneTintMat,
        tintJoin(lists.blue.corner, lists.red.corner, 0xb8b5aa, 0x5e626c),
        false,
      ),
    );
    push(
      makeBatch(
        'sw.brd.end',
        endMesh,
        stoneTintMat,
        tintJoin(lists.blue.end, lists.red.end, 0xb8b5aa, 0x5e626c),
        false,
      ),
    );
    push(
      makeBatch(
        'sw.brd.broken',
        brokenMesh,
        stoneTintMat,
        tintJoin(lists.blue.broken, lists.red.broken, 0xb8b5aa, 0x5e626c),
        false,
      ),
    );
    push(
      makeBatch(
        'sw.brd.cliffEdge',
        cliffRockMesh,
        cliffRockTintMat,
        tintJoin(lists.blue['cliff-edge'], lists.red['cliff-edge'], 0x9aa092, 0x525664),
        false,
      ),
    );
  }

  public getInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.batches;
  }

  public getBrazierAnchors(): readonly BorderBrazierAnchor[] {
    return this.brazierAnchors;
  }

  public getBannerAnchors(): readonly BorderBannerAnchor[] {
    return this.bannerAnchors;
  }

  public getRubbleOrigins(): readonly BorderRubbleOrigin[] {
    return this.rubbleOrigins;
  }

  public getPlacedModulePositions(): readonly PlacedBorderModuleInfo[] {
    return this.placedModules;
  }
}
